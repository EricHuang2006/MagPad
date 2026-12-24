"""Checks for the dipole interpolation and the lifted-magnet solve. Run `python test_dipole_model.py`, or use pytest."""

import math
import random
import tempfile
from pathlib import Path

import io

import dipole_model
import magpad_board
from arcade_calibration import DIPOLE, MESH, CalibrationLibrary, RawTracker, build_csv_from_grid, build_profile
from calibration_data import SAMPLES, Grid, read_background, read_calibration
from field_mesh import FieldMesh

ROOT = Path(__file__).resolve().parent
RECORDED = ROOT / "calibration" / "grid-8x8-stm32-box.csv"
DEFAULT = ROOT / "calibration" / "grid-5x5-run1.csv"
NEW_MAGNET = ROOT / "calibration" / "grid-5x5-new-magnet.csv"
LOOSE_FIT = ROOT / "calibration" / "grid-5x5-test.csv"  # A dipole misses these marks by about 14%.
LIFTED = 5  # The tracker's state for a magnet off the pad.


def magnet(strength: float = 4.0e8, background=None) -> dipole_model.DipoleModel:
    """A tilted magnet over an off-centre sensor whose axes are turned against the grid's."""
    tilt = math.radians(12)
    moment = (strength * math.sin(tilt), 0.0, strength * math.cos(tilt))
    rotation = dipole_model._matmul(dipole_model.AXIS_ROTATIONS[7], dipole_model._rotation(0.05, -0.08, 0.4))
    low = high = None
    if background is not None:
        low = tuple(-dipole_model.SENSOR_LIMIT_MG - b for b in background)
        high = tuple(dipole_model.SENSOR_LIMIT_MG - b for b in background)
    return dipole_model.DipoleModel((-9.0, 12.0), 45.0, moment, rotation, low, high, 0.0, 0.0)


def marks(truth: dipole_model.DipoleModel, size: int) -> dict:
    return {point: truth.field(*point) for point in Grid.regular(size).points()}


def errors(mesh: FieldMesh, truth: dipole_model.DipoleModel) -> list[float]:
    rng = random.Random(1)
    places = [(rng.uniform(-29, 29), rng.uniform(-29, 29)) for _ in range(200)]
    return sorted(math.dist(mesh(truth.field(*place)), place) for place in places)


def test_recovers_a_dipole_between_marks():
    truth = magnet()
    recorded = marks(truth, 5)
    dense, model = dipole_model.interpolate(recorded)
    assert Grid.from_points(dense).size == 12
    assert Grid.from_points(dense).axis[0] == -30 and Grid.from_points(dense).axis[-1] == 30
    assert math.dist(model.sensor, truth.sensor) < 0.1 and abs(model.height - truth.height) < 0.1
    assert model.relative < 0.001
    plain, refined = errors(FieldMesh(recorded), truth), errors(FieldMesh(dense), truth)
    assert refined[len(refined) // 2] < 0.2 and refined[-1] < 1.0
    assert refined[len(refined) // 2] < plain[len(plain) // 2] / 5


def test_range_limit_does_not_bend_the_fit():
    background = (-350.0, 450.0, -650.0)
    truth = magnet(strength=9.0e8, background=background)
    recorded = marks(truth, 5)
    pinned = sum(any(abs(v + b) >= dipole_model.SENSOR_LIMIT_MG - 1 for v, b in zip(field, background))
                 for field in recorded.values())
    assert pinned >= 3, "the test magnet should push some marks to the sensor's limit"
    _, aware = dipole_model.interpolate(recorded, background)
    assert abs(aware.height - truth.height) < 0.5 and aware.relative < 0.005
    unaware = dipole_model.fit(recorded)
    assert unaware.relative > 5 * aware.relative


def test_wider_sensor_range_is_not_clipped():
    truth = magnet(strength=9.0e8)
    recorded = marks(truth, 5)
    assert max(abs(v) for field in recorded.values() for v in field) > dipole_model.SENSOR_LIMIT_MG + 100
    _, model = dipole_model.interpolate(recorded, (0.0, 0.0, 0.0))
    assert model.low is None and model.relative < 0.001


def test_marks_that_are_not_a_dipole_keep_the_recorded_grid():
    rng = random.Random(3)
    points = {point: tuple(rng.randint(-2000, 2000) for _ in range(3)) for point in Grid.regular(5).points()}
    csv_data = build_csv_from_grid((0, 0, 0), points)
    assert dipole_model.interpolate(points, (0.0, 0.0, 0.0)) is None
    profile = build_profile("random", "random", csv_data, interpolation=DIPOLE)
    assert profile.interpolation == DIPOLE and profile.dipole is None
    assert len(profile.marks) == 25 and profile.summary()["dipole"] is None


def test_full_size_grid_is_returned_as_recorded():
    recorded = marks(magnet(), 12)
    dense, _ = dipole_model.interpolate(recorded)
    assert dense == recorded


def test_profile_uploads_the_dense_grid():
    csv_data = RECORDED.read_text(encoding="utf-8-sig")
    plain = build_profile("p", "8x8", csv_data)
    refined = build_profile("p", "8x8", csv_data, interpolation=DIPOLE)
    assert plain.dipole is None and len(plain.marks) == 64
    assert refined.grid.size == 8 and len(refined.marks) == 144
    assert refined.dipole is not None and refined.dipole.relative < 0.05
    assert refined.board_crc != plain.board_crc
    decoded, lift_on, lift_off = magpad_board.decode_calibration(refined.board_blob)
    assert len(decoded) == 144 and (lift_on, lift_off) == (refined.lift_on, refined.lift_off)
    assert len(magpad_board.calibration_frame(refined.board_blob)) == 9 + 1 + len(refined.board_blob)
    flipped = build_profile("p", "8x8", csv_data, flipped=True, interpolation=DIPOLE)
    reversed_marks, _, _ = magpad_board.decode_calibration(flipped.board_blob)
    assert all(reversed_marks[point] == tuple(-v for v in field) for point, field in decoded.items())
    described = refined.summary()
    assert described["interpolation"] == DIPOLE and described["gridSize"] == 8
    assert set(described["dipole"]) == {"sensorX", "sensorY", "heightMm", "tiltDeg", "residualPercent"}


def test_recorded_marks_between_marks():
    """Every other mark of the recorded 8×8 grid predicts the marks it skipped better through the model."""
    full = dict(build_profile("p", "8x8", RECORDED.read_text(encoding="utf-8-sig")).marks)
    axis = Grid.from_points(full).axis
    kept = {axis[i] for i in (0, 2, 4, 6)}
    coarse = {p: f for p, f in full.items() if p[0] in kept and p[1] in kept}
    held = [(p, f) for p, f in full.items() if p not in coarse and max(p) <= axis[6]]
    dense, _ = dipole_model.interpolate(coarse)
    plain = sorted(math.dist(FieldMesh(coarse)(f), p) for p, f in held)
    refined = sorted(math.dist(FieldMesh(dense)(f), p) for p, f in held)
    assert refined[len(refined) // 2] < 0.7 * plain[len(plain) // 2]


def test_library_remembers_the_method():
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "calibrations.json"
        library = CalibrationLibrary(path, DEFAULT)
        added = library.add("box", RECORDED.read_text(encoding="utf-8-sig"))
        assert added.interpolation == MESH and library.profiles["default"].matches_builtin
        assert library.set_interpolation(added.id, DIPOLE).dipole is not None
        assert not library.set_interpolation("default", DIPOLE).matches_builtin
        reloaded = CalibrationLibrary(path, DEFAULT)
        assert reloaded.profiles[added.id].interpolation == DIPOLE and len(reloaded.profiles[added.id].marks) == 144
        assert reloaded.profiles["default"].interpolation == DIPOLE
        renamed = reloaded.update(added.id, name="box 2")
        assert renamed.interpolation == DIPOLE and renamed.dipole is not None
        assert reloaded.set_interpolation(added.id, MESH).dipole is None
        assert len(CalibrationLibrary(path, DEFAULT).profiles[added.id].marks) == 64


def test_locates_a_lifted_magnet():
    truth = magnet()
    fitted = dipole_model.surface(marks(truth, 5))
    rng = random.Random(2)
    for _ in range(40):
        place = (rng.uniform(-28, 28), rng.uniform(-28, 28), rng.uniform(0, 40))
        found, miss = fitted.locate(truth.field(*place, limited=False), (0.0, 0.0, 10.0))
        assert math.dist(found, place) < 0.05 and miss < 0.1, (place, found, miss)


def test_recorded_marks_come_back_at_pad_height():
    """Marks left out of the fit are found on the pad, not above or below it."""
    text = RECORDED.read_text(encoding="utf-8-sig")
    recorded = read_calibration(io.StringIO(text))
    axis = Grid.from_points(recorded).axis
    sparse = {(x, y): recorded[x, y] for x in axis[::2] for y in axis[::2]}
    fitted = dipole_model.surface(sparse, read_background(io.StringIO(text)))
    found = {place: fitted.locate(field, (0.0, 0.0, 10.0))[0] for place, field in recorded.items() if place not in sparse}
    sideways = sorted(math.dist(spot[:2], place) for place, spot in found.items())
    heights = [spot[2] for spot in found.values()]
    assert sideways[len(sideways) // 2] < 1.0 and sideways[-1] < 2.5, sideways[-1]
    assert abs(sum(heights) / len(heights)) < 0.5 and max(map(abs, heights)) < 4.0, heights


def lifted_tracker(profile, background=(100.0, -200.0, 300.0)):
    """A tracker that has measured its background and followed the magnet resting at one spot."""
    tracker, sign = RawTracker(), -1 if profile.flipped else 1

    def reading(x, y, lift):
        return tuple(round(b + sign * v) for b, v in zip(background, profile.surface.field(x, y, lift)))

    tracker.measure(1)
    for tick in range(SAMPLES):
        tracker.update(tick, background, profile)
    for tick in range(SAMPLES, SAMPLES + 5):
        state, x, y = tracker.update(tick, reading(8, 6, 0), profile)
    assert state == 3 and math.dist((x, y), (8, 6)) < 1.0 and tracker.hover is None
    return tracker, reading


def test_tracker_reports_where_a_lifted_magnet_is():
    text = NEW_MAGNET.read_text(encoding="utf-8-sig")
    for flipped in (False, True):
        # With dipole interpolation too, the pad's own estimate and the lifted one share a field model.
        profile = build_profile("p", "new magnet", text, flipped, DIPOLE, hover=True)
        tracker, reading = lifted_tracker(profile)
        for tick in range(100, 110):
            state, x, y = tracker.update(tick, reading(14, -2, 15), profile)
        assert state == LIFTED and math.dist((x, y), (8, 6)) < 1.0  # x, y stay where it left the pad
        assert math.dist(tracker.hover, (14, -2, 15)) < 0.3, tracker.hover
        pinned = reading(14, -2, 15)[:2] + (dipole_model.SENSOR_LIMIT_MG,)
        tracker.update(110, pinned, profile)
        assert tracker.hover is None  # a component at the sensor's limit leaves the height open
        for tick in range(111, 120):
            state, x, y = tracker.update(tick, reading(18, 4, 0), profile)
        assert state == 3 and tracker.hover is None and math.dist((x, y), (18, 4)) < 1.0

    off = build_profile("p", "new magnet", text, interpolation=DIPOLE)
    on = build_profile("p", "new magnet", text, interpolation=DIPOLE, hover=True)
    tracker, reading = lifted_tracker(on)
    for tick in range(100, 110):
        state, _, _ = tracker.update(tick, reading(14, -2, 15), off)
    assert state == LIFTED and tracker.hover is None
    assert off.board_crc == on.board_crc  # The option is for the PC; the board holds the same calibration.


def test_loose_fit_has_no_hover():
    text = LOOSE_FIT.read_text(encoding="utf-8-sig")
    profile = build_profile("p", "test", text, hover=True)
    model = dipole_model.fit(read_calibration(io.StringIO(text)), read_background(io.StringIO(text)))
    assert dipole_model.MAX_HOVER_RESIDUAL < model.relative < dipole_model.MAX_RELATIVE_RESIDUAL
    assert profile.hover and profile.surface is None and profile.summary()["hoverModel"] is None


def test_library_remembers_hover():
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "calibrations.json"
        library = CalibrationLibrary(path, DEFAULT)
        added = library.add("box", RECORDED.read_text(encoding="utf-8-sig"))
        assert not added.hover and added.surface is None
        assert library.set_hover(added.id, True).surface is not None
        assert library.set_hover("default", True).matches_builtin
        reloaded = CalibrationLibrary(path, DEFAULT)
        assert reloaded.profiles[added.id].surface is not None and reloaded.profiles["default"].hover
        assert reloaded.set_interpolation(added.id, DIPOLE).surface is not None
        assert reloaded.update(added.id, name="box 2").surface is not None
        assert reloaded.set_hover(added.id, False).surface is None
        assert not CalibrationLibrary(path, DEFAULT).profiles[added.id].hover


if __name__ == "__main__":
    for name, check in sorted(globals().items()):
        if name.startswith("test_"):
            check()
            print("ok  ", name)
