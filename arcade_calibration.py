"""Named calibration profiles, N×N grid editing, and position tracking for MagPad."""

from __future__ import annotations

import csv
import io
import json
import logging
import math
import statistics
import tempfile
from collections import defaultdict, deque
from dataclasses import dataclass, field as dataclass_field, replace
from functools import cached_property
from pathlib import Path
from statistics import median
from typing import Any
from uuid import uuid4

from calibration_data import (Field, Grid, Point, SAMPLES, background_profile, format_mm, mean_field, mm,
                              read_background, read_calibration, read_validation)
import dipole_model
from field_mesh import FieldMesh
import magpad_board

DEFAULT_PROFILE = "default"
NEAR_LIMIT_MG = 3800
HIGH_BG_MG = 1000
CSV_HEADERS = ("pass", "position", "x_mm", "y_mm", "time_ms", "Bx_mG", "By_mG", "Bz_mG")
# How positions between the recorded marks are found: straight from the marks, or through a dipole model.
MESH, DIPOLE = "mesh", "dipole"
INTERPOLATIONS = (MESH, DIPOLE)
# A lifted magnet's position is accepted when the model comes this close to the reading (as a share of the
# field), lands within this many half-ranges of the pad's center, and is no higher than this many times the
# magnet's height on the pad.
HOVER_MAX_MISS = 0.05
HOVER_REACH = 1.5
HOVER_CEILING = 2.0
HOVER_START_MM = 10.0
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class CalibrationProfile:
    id: str
    name: str
    csv_data: str
    estimate: FieldMesh
    grid: Grid
    marks: tuple[tuple[Point, Field], ...] = dataclass_field(default=(), compare=False, repr=False)
    lift_on: float = magpad_board.DEFAULT_LIFT_ON
    lift_off: float = magpad_board.DEFAULT_LIFT_OFF
    flipped: bool = False
    interpolation: str = MESH
    # The fitted magnet when the dipole model is in use. `marks` and `estimate` then hold the denser grid
    # sampled through it, while `grid` stays the recorded one.
    dipole: dipole_model.DipoleModel | None = dataclass_field(default=None, compare=False, repr=False)
    # Whether to estimate where a lifted magnet is, and the fitted magnet that does it. None when the marks
    # are not close enough to a dipole. Only the PC uses it, so it does not change what the board holds.
    hover: bool = False
    surface: dipole_model.Surface | None = dataclass_field(default=None, compare=False, repr=False)

    @property
    def matches_builtin(self) -> bool:
        """Whether firmware built with the default CSV already holds these marks."""
        return self.id == DEFAULT_PROFILE and not self.flipped and self.dipole is None

    @cached_property
    def board_blob(self) -> bytes:
        """This profile as the board stores it, with the magnet orientation applied."""
        return magpad_board.encode_calibration(dict(self.marks), self.lift_on, self.lift_off, self.flipped)

    @cached_property
    def board_crc(self) -> int:
        return magpad_board.crc32(self.board_blob)

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "flipped": self.flipped,
            "editable": self.id != DEFAULT_PROFILE,
            "gridSize": self.grid.size,
            "interpolation": self.interpolation,
            "dipole": self.dipole.describe() if self.dipole else None,
            "hover": self.hover,
            "hoverModel": self.surface.model.describe() if self.surface else None,
        }


def position_marks(calibration: dict[Point, Field], background: Field | None,
                   interpolation: str) -> tuple[dict[Point, Field], dipole_model.DipoleModel | None]:
    """The marks positions are estimated from. The recorded ones when a dipole does not fit them."""
    if interpolation not in INTERPOLATIONS:
        raise ValueError("Unknown interpolation method")
    refined = dipole_model.interpolate(calibration, background) if interpolation == DIPOLE else None
    return refined if refined is not None else (calibration, None)


def hover_surface(calibration: dict[Point, Field], background: Field | None) -> dipole_model.Surface | None:
    """The fitted magnet for locating a lifted magnet; None when the marks are not close enough to a dipole."""
    surface = dipole_model.surface(calibration, background)
    return surface if surface is not None and surface.model.relative <= dipole_model.MAX_HOVER_RESIDUAL else None


def build_profile(profile_id: str, name: str, csv_data: str, flipped: bool = False,
                  interpolation: str = MESH, hover: bool = False) -> CalibrationProfile:
    try:
        calibration = read_calibration(io.StringIO(csv_data.lstrip("\ufeff")))
        background = read_background(io.StringIO(csv_data.lstrip("\ufeff")))
        marks, dipole = position_marks(calibration, background, interpolation)
        estimate = FieldMesh(marks)
        surface = hover_surface(calibration, background) if hover else None
    except (KeyError, TypeError, ValueError, csv.Error) as error:
        raise ValueError("請匯入完整的 N×N 校正 CSV（每邊 3 到 12 點），包含背景及每個校正點各 20 筆資料。") from error
    if not estimate.triangles:
        raise ValueError("這份校正的磁場資料無法建立定位網格。")
    validation = list(read_validation(io.StringIO(csv_data.lstrip("\ufeff"))).values())
    lift_on, lift_off = magpad_board.lift_thresholds(estimate, validation)
    return CalibrationProfile(profile_id, name, csv_data, estimate, Grid.from_points(calibration),
                              tuple(marks.items()), lift_on, lift_off, flipped=flipped,
                              interpolation=interpolation, dipole=dipole, hover=hover, surface=surface)


def _canonical(points: dict[Point, Field]) -> dict[Point, Field]:
    return {(mm(x), mm(y)): field for (x, y), field in points.items()}


def _grid_of(points: dict[Point, Field]) -> Grid:
    try:
        return Grid.from_points(points)
    except ValueError as error:
        raise ValueError(f"校正點不是完整的方形網格：{error}") from error


def _round_field(field: Field) -> list[float]:
    return [round(float(field[0]), 2), round(float(field[1]), 2), round(float(field[2]), 2)]


def _validate_field_ints(field: Field) -> tuple[int, int, int]:
    values = tuple(int(round(float(v))) for v in field)
    if any(not -32768 <= value <= 32767 for value in values):
        raise ValueError("磁場數值超出感測器範圍 (-32768..32767 mG)。")
    return values  # type: ignore[return-value]


def evaluate_grid_validation(
    background: Field,
    cal_points: dict[Point, Field],
    val_background: Field,
    val_points: dict[Point, Field],
    interpolation: str = MESH,
) -> dict[str, Any]:
    """Evaluate held-out Pass 2 points at the cell centers against the grid's position estimator."""
    cal_points, val_points = _canonical(cal_points), _canonical(val_points)
    grid = _grid_of(cal_points)
    expected_cal = set(grid.points())
    if not val_points:
        raise ValueError("至少需要 1 個驗證點。")
    if not set(val_points.keys()).issubset(grid.validation_points()):
        raise ValueError("驗證點必須位於校正網格的格子中心。")

    cal_deltas = {pt: tuple(m - b for m, b in zip(cal_points[pt], background)) for pt in expected_cal}
    mesh = FieldMesh(position_marks(cal_deltas, background, interpolation)[0])
    bg2_cal_deltas = {pt: tuple(m - b for m, b in zip(cal_points[pt], val_background)) for pt in expected_cal}
    bg2_mesh = FieldMesh(position_marks(bg2_cal_deltas, val_background, interpolation)[0])

    per_point: list[dict[str, float]] = []
    errs: list[float] = []
    flipped_errs: list[float] = []
    bg2_errs: list[float] = []

    for pt in grid.validation_points():
        x_mm, y_mm = pt
        if pt not in val_points:
            continue
        raw_v = val_points[pt]
        d = (raw_v[0] - val_background[0], raw_v[1] - val_background[1], raw_v[2] - val_background[2])
        est_x, est_y = mesh(d)
        err = math.dist((est_x, est_y), pt)
        f_est_x, f_est_y = mesh((-d[0], -d[1], -d[2]))
        f_err = math.dist((f_est_x, f_est_y), pt)
        bg2_err = math.dist(bg2_mesh(d), pt)

        errs.append(err)
        flipped_errs.append(f_err)
        bg2_errs.append(bg2_err)
        per_point.append({
            "x": x_mm,
            "y": y_mm,
            "estX": round(est_x, 2),
            "estY": round(est_y, 2),
            "errorMm": round(err, 2),
            "flippedErrorMm": round(f_err, 2),
        })

    p90 = statistics.quantiles(errs, n=10, method="inclusive")[8] if len(errs) > 1 else errs[0]
    return {
        "count": len(errs),
        "medianMm": round(statistics.median(errs), 2),
        "p90Mm": round(p90, 2),
        "maxMm": round(max(errs), 2),
        "flippedMedianMm": round(statistics.median(flipped_errs), 2),
        "bg2MedianMm": round(statistics.median(bg2_errs), 2),
        "perPoint": per_point,
    }


def parse_profile_grid(csv_data: str, interpolation: str = MESH) -> dict[str, Any]:
    rows = list(csv.DictReader(io.StringIO(csv_data.lstrip("\ufeff"))))
    bg1_samples: list[Field] = []
    bg2_samples: list[Field] = []
    cal_samples: dict[Point, list[Field]] = defaultdict(list)
    val_samples: dict[Point, list[Field]] = defaultdict(list)

    for row in rows:
        pos = row.get("position", "")
        pass_id = row.get("pass", "")
        try:
            field: Field = (int(row["Bx_mG"]), int(row["By_mG"]), int(row["Bz_mG"]))
        except (KeyError, TypeError, ValueError):
            continue
        if pass_id == "1" and pos == "background":
            bg1_samples.append(field)
        elif pass_id == "2" and pos == "background":
            bg2_samples.append(field)
        elif pass_id == "1" and pos == "calibration":
            pt = (mm(row["x_mm"]), mm(row["y_mm"]))
            cal_samples[pt].append(field)
        elif pass_id == "2" and pos == "validation":
            pt = (mm(row["x_mm"]), mm(row["y_mm"]))
            val_samples[pt].append(field)

    grid = Grid.from_points(cal_samples)
    bg1 = mean_field(bg1_samples) if bg1_samples else (0.0, 0.0, 0.0)
    bg2 = mean_field(bg2_samples) if bg2_samples else None

    cal_means: dict[Point, Field] = {}
    points: list[dict[str, Any]] = []
    for pt in grid.points():
        x_mm, y_mm = pt
        samples = cal_samples.get(pt, [])
        raw_mean = mean_field(samples) if samples else bg1
        cal_means[pt] = raw_mean
        delta = (raw_mean[0] - bg1[0], raw_mean[1] - bg1[1], raw_mean[2] - bg1[2])
        saturated = any(abs(v) >= NEAR_LIMIT_MG for v in raw_mean)
        points.append({
            "x": x_mm,
            "y": y_mm,
            "raw": [round(v, 1) for v in raw_mean],
            "delta": [round(v, 1) for v in delta],
            "saturated": saturated,
            "count": len(samples),
        })

    val_means: dict[Point, Field] = {
        pt: mean_field(samples) for pt, samples in val_samples.items() if samples
    }
    validation: dict[str, Any] | None = None
    per_point_map: dict[Point, dict[str, float]] = {}
    if val_means and bg2 is not None and len(cal_samples) == grid.size * grid.size:
        validation = evaluate_grid_validation(bg1, cal_means, bg2, val_means, interpolation)
        per_point_map = {(item["x"], item["y"]): item for item in validation["perPoint"]}

    validation_points: list[dict[str, Any]] = []
    for pt in grid.validation_points():
        x_mm, y_mm = pt
        samples = val_samples.get(pt, [])
        recorded = bool(samples)
        raw_mean = val_means[pt] if recorded else (bg2 if bg2 is not None else (0.0, 0.0, 0.0))
        delta = (
            [round(raw_mean[0] - bg2[0], 1), round(raw_mean[1] - bg2[1], 1), round(raw_mean[2] - bg2[2], 1)]
            if recorded and bg2 is not None
            else None
        )
        eval_item = per_point_map.get(pt)
        validation_points.append({
            "x": x_mm,
            "y": y_mm,
            "raw": [round(v, 1) for v in raw_mean] if recorded else [0, 0, 0],
            "delta": delta,
            "recorded": recorded,
            "saturated": recorded and any(abs(v) >= NEAR_LIMIT_MG for v in raw_mean),
            "count": len(samples),
            "estX": eval_item["estX"] if eval_item else None,
            "estY": eval_item["estY"] if eval_item else None,
            "errorMm": eval_item["errorMm"] if eval_item else None,
        })

    return {
        "grid": grid.describe(),
        "background": _round_field(bg1),
        "highBackground": math.hypot(*bg1) > HIGH_BG_MG,
        "pass2Background": _round_field(bg2) if bg2 is not None else None,
        "points": points,
        "validationPoints": validation_points,
        "validation": validation,
    }


def _format_rows(
    pass_id: str,
    position: str,
    x_mm: str,
    y_mm: str,
    start_ms: int,
    field: tuple[int, int, int],
) -> list[list[str]]:
    return [
        [pass_id, position, x_mm, y_mm, str(start_ms + i * 13), str(field[0]), str(field[1]), str(field[2])]
        for i in range(SAMPLES)
    ]


def _write_sample_block(
    writer: Any,
    existing_rows: list[dict[str, str]],
    pass_id: str,
    position: str,
    x_label: str,
    y_label: str,
    target_field: tuple[int, int, int],
    fallback_t: int,
    *,
    force_replace: bool = False,
) -> None:
    existing_mean = (
        mean_field([(int(r["Bx_mG"]), int(r["By_mG"]), int(r["Bz_mG"])) for r in existing_rows])
        if existing_rows else None
    )
    keep = (
        not force_replace
        and existing_mean is not None
        and len(existing_rows) == SAMPLES
        and all(abs(a - b) <= 0.6 for a, b in zip(existing_mean, target_field))
    )
    if keep:
        for r in existing_rows:
            writer.writerow([r[h] for h in CSV_HEADERS])
    else:
        t0 = int(existing_rows[0]["time_ms"]) if existing_rows else fallback_t
        for row in _format_rows(pass_id, position, x_label, y_label, t0, target_field):
            writer.writerow(row)


def build_csv_from_grid(
    background: Field,
    points: dict[Point, Field],
    existing_csv: str | None = None,
    use_pass2_bg: bool = False,
    val_background: Field | None = None,
    val_points: dict[Point, Field] | None = None,
    clear_validation: bool = False,
) -> str:
    points = _canonical(points)
    grid = _grid_of(points)
    clean_val_points: dict[Point, tuple[int, int, int]] | None = None
    if val_points is not None:
        val_points = _canonical(val_points)
        if not set(val_points.keys()).issubset(grid.validation_points()):
            raise ValueError("驗證點必須位於校正網格的格子中心。")
        clean_val_points = {pt: _validate_field_ints(field) for pt, field in val_points.items()}
    clean_val_bg = _validate_field_ints(val_background) if val_background is not None else None

    clean_points = {pt: _validate_field_ints(field) for pt, field in points.items()}
    clean_bg = _validate_field_ints(background)

    orig_bg1: list[dict[str, str]] = []
    orig_bg2: list[dict[str, str]] = []
    orig_cal: dict[Point, list[dict[str, str]]] = defaultdict(list)
    orig_val: dict[Point, list[dict[str, str]]] = defaultdict(list)

    if existing_csv is not None:
        for row in csv.DictReader(io.StringIO(existing_csv.lstrip("\ufeff"))):
            p = row.get("pass", "")
            pos = row.get("position", "")
            if p == "1" and pos == "background":
                orig_bg1.append(row)
            elif p == "2" and pos == "background":
                orig_bg2.append(row)
            elif p == "1" and pos == "calibration":
                orig_cal[(mm(row["x_mm"]), mm(row["y_mm"]))].append(row)
            elif p == "2" and pos == "validation":
                orig_val[(mm(row["x_mm"]), mm(row["y_mm"]))].append(row)

    if use_pass2_bg and orig_bg2:
        bg2_fields: list[Field] = [(int(r["Bx_mG"]), int(r["By_mG"]), int(r["Bz_mG"])) for r in orig_bg2]
        clean_bg = _validate_field_ints(mean_field(bg2_fields))

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_HEADERS)

    _write_sample_block(writer, orig_bg1, "1", "background", "", "", clean_bg, 1000, force_replace=use_pass2_bg)

    fallback_t = 11000
    for pt in grid.points():
        _write_sample_block(
            writer, orig_cal.get(pt, []), "1", "calibration", format_mm(pt[0]), format_mm(pt[1]),
            clean_points[pt], fallback_t,
        )
        fallback_t += 2000

    if not clear_validation:
        if clean_val_points is not None:
            if clean_val_points:
                effective_val_bg = clean_val_bg
                if effective_val_bg is None:
                    effective_val_bg = (
                        _validate_field_ints(mean_field([(int(r["Bx_mG"]), int(r["By_mG"]), int(r["Bz_mG"])) for r in orig_bg2]))
                        if orig_bg2 else clean_bg
                    )
                _write_sample_block(writer, orig_bg2, "2", "background", "", "", effective_val_bg, fallback_t)
                fallback_t += 2000
                for pt in grid.validation_points():
                    if pt in clean_val_points:
                        _write_sample_block(
                            writer, orig_val.get(pt, []), "2", "validation",
                            format_mm(pt[0]), format_mm(pt[1]), clean_val_points[pt], fallback_t,
                        )
                        fallback_t += 2000
        else:
            for r in orig_bg2:
                writer.writerow([r[h] for h in CSV_HEADERS])
            for pt in grid.validation_points():
                for r in orig_val.get(pt, []):
                    writer.writerow([r[h] for h in CSV_HEADERS])

    return buf.getvalue()


class CalibrationLibrary:
    def __init__(self, path: Path, default_csv: Path) -> None:
        self.path = path
        default = build_profile(DEFAULT_PROFILE, "預設 5×5", default_csv.read_text(encoding="utf-8-sig"))
        self.profiles = {DEFAULT_PROFILE: default}
        self.selections: dict[str, str] = {}
        self.load_failed = False
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
            flipped = set(saved.get("flipped", []))
            dipole = set(saved.get("dipole", []))
            hover = set(saved.get("hover", []))

            def method(profile_id: str) -> str:
                return DIPOLE if profile_id in dipole else MESH

            profiles = {DEFAULT_PROFILE: build_profile(DEFAULT_PROFILE, default.name, default.csv_data,
                                                       DEFAULT_PROFILE in flipped, method(DEFAULT_PROFILE),
                                                       DEFAULT_PROFILE in hover)}
            for entry in saved["profiles"]:
                profile_id, name, csv_data = entry["id"], entry["name"], entry["csv"]
                if (not all(isinstance(value, str) for value in (profile_id, name, csv_data))
                        or profile_id in profiles):
                    raise ValueError("Invalid saved calibration profile")
                profiles[profile_id] = build_profile(profile_id, name, csv_data, profile_id in flipped,
                                                     method(profile_id), profile_id in hover)
            selections = {player: profile_id for player, profile_id in saved["selections"].items()
                          if player in ("P1", "P2", "P3") and profile_id in profiles}
            self.profiles, self.selections = profiles, selections
        except FileNotFoundError:
            pass
        except (OSError, AttributeError, KeyError, TypeError, ValueError) as error:
            logger.error("Could not load calibration profiles from %s: %s", path, error)
            self.load_failed = True

    def save(self, profiles: dict[str, CalibrationProfile], selections: dict[str, str]) -> None:
        if self.load_failed:
            raise OSError("Existing calibration data could not be loaded")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        state = {
            "profiles": [{"id": profile.id, "name": profile.name, "csv": profile.csv_data}
                         for profile in profiles.values() if profile.id != DEFAULT_PROFILE],
            "selections": selections,
            "flipped": [profile.id for profile in profiles.values() if profile.flipped],
            "dipole": [profile.id for profile in profiles.values() if profile.interpolation == DIPOLE],
            "hover": [profile.id for profile in profiles.values() if profile.hover],
        }
        temp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.path.parent, delete=False) as stream:
                temp_path = Path(stream.name)
                json.dump(state, stream, ensure_ascii=False)
            temp_path.replace(self.path)
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)
        self.profiles, self.selections = profiles, selections

    def _validate_name(self, name: str, ignore_id: str | None = None) -> str:
        clean = name.strip()
        if not 1 <= len(clean) <= 50:
            raise ValueError("校正檔名稱需為 1 到 50 個字元。")
        if any(p.id != ignore_id and p.name.casefold() == clean.casefold() for p in self.profiles.values()):
            raise ValueError("已有同名的校正檔，請換一個名稱。")
        return clean

    def add(self, name: str, csv_data: str) -> CalibrationProfile:
        clean_name = self._validate_name(name)
        profile = build_profile(uuid4().hex, clean_name, csv_data)
        self.save({**self.profiles, profile.id: profile}, self.selections)
        return profile

    def add_from_grid(
        self,
        name: str,
        background: Field,
        points: dict[Point, Field],
        flipped: bool = False,
        val_background: Field | None = None,
        val_points: dict[Point, Field] | None = None,
        interpolation: str = MESH,
    ) -> CalibrationProfile:
        clean_name = self._validate_name(name)
        csv_data = build_csv_from_grid(
            background,
            points,
            val_background=val_background,
            val_points=val_points,
        )
        profile = build_profile(uuid4().hex, clean_name, csv_data, flipped, interpolation)
        self.save({**self.profiles, profile.id: profile}, self.selections)
        return profile

    def get_detail(self, profile_id: str) -> dict[str, Any]:
        profile = self.profiles[profile_id]
        return {
            **profile.summary(),
            "csv": profile.csv_data,
            **parse_profile_grid(profile.csv_data, profile.interpolation),
        }

    def update(
        self,
        profile_id: str,
        *,
        name: str | None = None,
        flipped: bool | None = None,
        background: Field | None = None,
        points: dict[Point, Field] | None = None,
        use_pass2_bg: bool = False,
        val_background: Field | None = None,
        val_points: dict[Point, Field] | None = None,
        clear_validation: bool = False,
    ) -> CalibrationProfile:
        current = self.profiles[profile_id]
        needs_csv_edit = (
            background is not None
            or points is not None
            or use_pass2_bg
            or val_background is not None
            or val_points is not None
            or clear_validation
        )
        if profile_id == DEFAULT_PROFILE and (name is not None or needs_csv_edit):
            raise ValueError("內建預設校正檔不可修改點位，請另存為新的校正檔。")

        next_name = self._validate_name(name, ignore_id=profile_id) if name is not None else current.name
        next_flipped = current.flipped if flipped is None else bool(flipped)

        if needs_csv_edit:
            parsed = parse_profile_grid(current.csv_data)
            bg_field: Field = background if background is not None else tuple(parsed["background"])  # type: ignore[assignment]
            pt_map: dict[Point, Field] = (
                points
                if points is not None
                else {(float(p["x"]), float(p["y"])): tuple(p["raw"]) for p in parsed["points"]}  # type: ignore[misc]
            )
            next_csv = build_csv_from_grid(
                bg_field,
                pt_map,
                existing_csv=current.csv_data,
                use_pass2_bg=use_pass2_bg,
                val_background=val_background,
                val_points=val_points,
                clear_validation=clear_validation,
            )
            updated = build_profile(profile_id, next_name, next_csv, next_flipped, current.interpolation,
                                    current.hover)
        else:
            updated = replace(current, name=next_name, flipped=next_flipped)

        self.save({**self.profiles, profile_id: updated}, self.selections)
        return updated

    def delete(self, profile_id: str) -> list[str]:
        if profile_id not in self.profiles:
            raise KeyError(profile_id)
        if profile_id == DEFAULT_PROFILE:
            raise ValueError("內建預設校正檔無法刪除。")
        next_profiles = {pid: p for pid, p in self.profiles.items() if pid != profile_id}
        affected = [player for player, pid in self.selections.items() if pid == profile_id]
        next_selections = {
            player: (DEFAULT_PROFILE if pid == profile_id else pid)
            for player, pid in self.selections.items()
        }
        self.save(next_profiles, next_selections)
        return affected

    def selected(self, player: str) -> CalibrationProfile:
        return self.profiles[self.selections.get(player, DEFAULT_PROFILE)]

    def select(self, player: str, profile_id: str) -> CalibrationProfile:
        profile = self.profiles[profile_id]
        if profile is not self.selected(player):
            self.save(self.profiles, {**self.selections, player: profile_id})
        return profile

    def set_orientation(self, profile_id: str, flipped: bool) -> CalibrationProfile:
        profile = self.profiles[profile_id]
        if profile.flipped != flipped:
            profile = replace(profile, flipped=flipped)
            self.save({**self.profiles, profile_id: profile}, self.selections)
        return profile

    def set_interpolation(self, profile_id: str, interpolation: str) -> CalibrationProfile:
        profile = self.profiles[profile_id]
        if profile.interpolation != interpolation:
            profile = build_profile(profile.id, profile.name, profile.csv_data, profile.flipped, interpolation,
                                    profile.hover)
            self.save({**self.profiles, profile_id: profile}, self.selections)
        return profile

    def set_hover(self, profile_id: str, hover: bool) -> CalibrationProfile:
        profile = self.profiles[profile_id]
        if profile.hover != hover:
            profile = build_profile(profile.id, profile.name, profile.csv_data, profile.flipped,
                                    profile.interpolation, hover)
            self.save({**self.profiles, profile_id: profile}, self.selections)
        return profile


def parse_raw_frame(line: bytes) -> tuple[int, Field] | None:
    fields = line.strip().split(b",")
    if len(fields) != 4:
        return None
    try:
        tick, bx, by, bz = (int(part) for part in fields)
    except ValueError:
        return None
    if not 0 <= tick <= 0xffffffff or any(not -32768 <= value <= 32767 for value in (bx, by, bz)):
        return None
    return tick, (bx, by, bz)


class RawTracker:
    """Host twin of the firmware tracker, used when the board is not running the selected profile."""

    def __init__(self) -> None:
        self.token = 0
        self.tick: int | None = None
        self.sample: Field | None = None
        self.background: Field | None = None
        self.noise = 0.0
        self.measuring: list[Field] | None = None
        self.positions: deque[Point] = deque(maxlen=3)
        self.lift: float | None = None
        # Where a lifted magnet is over the pad and how high (x, y, height in mm), when the profile can tell.
        self.hover: tuple[float, float, float] | None = None
        self.hover_start: tuple[float, float, float] | None = None
        self.detector = magpad_board.LiftDetector(magpad_board.DEFAULT_LIFT_ON, magpad_board.DEFAULT_LIFT_OFF)

    def measure(self, token: int) -> None:
        self.token = token
        self.measuring = []
        self.background = None
        self.positions.clear()
        self.detector.reset()
        self.lift = None
        self.hover = self.hover_start = None

    def update(self, tick: int, sample: Field, profile: CalibrationProfile) -> tuple[int, float, float]:
        self.tick, self.sample = tick, sample
        if self.measuring is not None:
            self.measuring.append(sample)
            if len(self.measuring) < SAMPLES:
                return 1, 0, 0
            self.background, self.noise = background_profile(self.measuring)
            self.measuring = None
            return 2, 0, 0
        return self.position(profile)

    def use_profile(self, profile: CalibrationProfile) -> None:
        self.positions.clear()
        self.hover = self.hover_start = None
        self.detector = magpad_board.LiftDetector(profile.lift_on, profile.lift_off)

    def locate_hover(self, profile: CalibrationProfile, field: Field, strength: float,
                     located: Point) -> tuple[float, float, float] | None:
        """Solve a lifted magnet's position and height, starting from the last solution while it stays lifted."""
        surface = profile.surface
        if (surface is None or self.sample is None
                or any(abs(value) >= dipole_model.SENSOR_LIMIT_MG - 1 for value in self.sample)):
            self.hover_start = None  # A component at the sensor's limit leaves the height open.
            return None
        (x, y, height), miss = surface.locate(field, self.hover_start or (*located, HOVER_START_MM))
        reach = HOVER_REACH * profile.grid.half_range
        if (miss > HOVER_MAX_MISS * strength or abs(x) > reach or abs(y) > reach
                or height > HOVER_CEILING * surface.model.height):
            self.hover_start = None
            return None
        self.hover_start = (x, y, height)
        return x, y, max(0.0, height)

    def position(self, profile: CalibrationProfile) -> tuple[int, float, float]:
        self.lift = self.hover = None
        if self.measuring is not None:
            return 1, 0, 0
        if self.background is None or self.sample is None:
            return 0, 0, 0
        fx, fy, fz = (a - b for a, b in zip(self.sample, self.background))
        strength = math.sqrt(fx * fx + fy * fy + fz * fz)
        if strength <= self.noise:
            self.positions.clear()
            self.detector.reset()
            self.hover_start = None
            return 2, 0, 0
        if (self.detector.lift_on, self.detector.lift_off) != (profile.lift_on, profile.lift_off):
            self.use_profile(profile)
        field = (-fx, -fy, -fz) if profile.flipped else (fx, fy, fz)
        (x, y), residual = profile.estimate.locate(field)
        self.lift = residual / strength
        located = (x, y)
        lifted, (x, y) = self.detector.update(self.lift, located)
        if lifted:
            self.positions.clear()
            self.hover = self.locate_hover(profile, field, strength, located)
            return 5, x, y
        self.hover_start = None
        self.positions.append((x, y))
        if len(self.positions) == 3:
            x = median(point[0] for point in self.positions)
            y = median(point[1] for point in self.positions)
        return 3, x, y
