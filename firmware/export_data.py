"""Build the built-in calibration and host test vectors from the same Python code the arcade uses."""
import csv
import math
import random
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from calibration_data import Grid, load_calibration, mean_field, read_validation
from field_mesh import FieldMesh
from grid_check import estimate_xy
import magpad_board as board


def initializer(item):
    if isinstance(item, (tuple, list)):
        return "{" + ", ".join(map(initializer, item)) + "}"
    if isinstance(item, int):
        return str(item)
    return float(item).hex() + "f"


def table(file, declaration, rows):
    print(f"static const {declaration}[] = {{", file=file)
    for row in rows:
        print("    " + initializer(row) + ",", file=file)
    print("};", file=file)


def byte_array(file, name, data):
    print(f"static const uint8_t {name}[] = {{", file=file)
    for start in range(0, len(data), 16):
        print("    " + ", ".join(f"0x{b:02x}" for b in data[start:start + 16]) + ",", file=file)
    print("};", file=file)


def dipole(x, y, height=60.0, moment=3.2e8):
    r = math.sqrt(x * x + y * y + height * height)
    along = moment * height / r
    return tuple((3 * along * c / r - (moment if i == 2 else 0)) / r ** 3 for i, c in enumerate((x, y, height)))


def builtin_blob(path):
    calibration = load_calibration(path)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        validation = list(read_validation(stream).values())
    lift_on, lift_off = board.lift_thresholds(FieldMesh(calibration), validation)
    return board.encode_calibration(calibration, lift_on, lift_off)


def replay_samples(path, mesh, calibration):
    with path.open() as f:
        rows = list(csv.DictReader(f))
    def field(row):
        return tuple(int(row[k]) for k in ("Bx_mG", "By_mG", "Bz_mG"))
    backgrounds = defaultdict(list)
    for row in rows:
        if row["position"] == "background":
            backgrounds[row["pass"]].append(field(row))
    centers = {key: mean_field(values) for key, values in backgrounds.items()}
    for row in rows:
        if row["position"] in ("calibration", "validation"):
            corrected = tuple(a - b for a, b in zip(field(row), centers[row["pass"]]))
            xy, residual = mesh.locate(corrected)
            yield corrected, estimate_xy(corrected, calibration), xy, residual


def link_cases(blob):
    """Byte streams for the frame parser and the events it must report: (kind, value, length, crc)."""
    TOKEN, FRAME, BAD = 1, 2, 3
    upload = board.calibration_frame(blob)
    payload = upload[5:-4]
    corrupt = bytearray(upload)
    corrupt[40] ^= 0x10
    return [
        (bytes([5]), [(TOKEN, 5, 0, 0)]),
        (board.frame(board.QUERY), [(FRAME, board.QUERY, 0, board.crc32(b""))]),
        (upload + bytes([7]), [(FRAME, board.CALIBRATION, len(payload), board.crc32(payload)), (TOKEN, 7, 0, 0)]),
        (bytes(corrupt) + bytes([9]), [(BAD, 0, 0, 0), (TOKEN, 9, 0, 0)]),
        (bytes([0, 0, 9]), [(TOKEN, 9, 0, 0)]),
        (bytes([0, board.MAGIC, board.CALIBRATION, 0xff, 0xff]), [(BAD, 0, 0, 0)]),
        (board.frame(board.RESET), [(FRAME, board.RESET, 0, board.crc32(b""))]),
    ]


def blob_cases(blob):
    """Blobs for calibration_load and the result code each must give."""
    wide = board.encode_calibration({p: dipole(*p) for p in Grid.regular(12, 35).points()}, 0.2, 0.12)
    wrong_version = bytes([2]) + blob[1:]
    bad_axis = bytearray(blob)
    bad_axis[8:12], bad_axis[12:16] = bad_axis[12:16], bad_axis[8:12]
    flat = bytearray(blob)
    start = board.HEADER.size + 4 * blob[1]
    flat[start:] = bytes(len(flat) - start)
    return [(blob, 0), (wide, 0), (wrong_version, 1), (blob[:-1], 3), (bytes(bad_axis), 4), (bytes(flat), 5)]


def mesh_cases(blob):
    """Fields between and beyond the marks of the 12x12 blob, with the Python mesh result."""
    calibration, _, _ = board.decode_calibration(blob)
    mesh = FieldMesh(calibration)
    rng = random.Random(4)
    for _ in range(60):
        x, y = rng.uniform(-40, 40), rng.uniform(-40, 40)
        field = tuple(v + rng.uniform(-30, 30) for v in dipole(x, y, 60 + rng.uniform(0, 10)))
        xy, residual = mesh.locate(field)
        yield field, xy, residual


def lift_cases(blob):
    """A tracker run on the built-in map: background, on-plane moves, lifts, and a lost magnet."""
    calibration, lift_on, lift_off = board.decode_calibration(blob)
    mesh = FieldMesh(calibration)
    detector = board.LiftDetector(lift_on, lift_off)
    rng = random.Random(7)
    background = (120.0, -340.0, 410.0)
    steps = [(0.0, 0.0, 0.0)] * 20  # background capture

    def on_plane():
        a, b, c = (calibration[p] for p in rng.choice(mesh.triangles)[:3])
        u, v = sorted((rng.random(), rng.random()))
        return tuple(p * u + q * (v - u) + r * (1 - v) for p, q, r in zip(a, b, c))

    def lifted():
        while True:
            field = on_plane()
            strength = math.hypot(*field)
            kick = [rng.uniform(-1, 1) for _ in range(3)]
            norm = math.hypot(*kick)
            field = tuple(v * 0.6 + 0.8 * strength * k / norm for v, k in zip(field, kick))
            if mesh.locate(field)[1] / math.hypot(*field) > lift_on + 0.05:
                return field

    def clear(field):
        relative = mesh.locate(field)[1] / math.hypot(*field)
        return all(abs(relative - level) > 0.02 for level in (lift_on, lift_off))

    plan = "PPPPPPLLLLPPPPPPLPPLLPPPPZPPPLLLPPPP"
    for kind in plan:
        if kind == "Z":
            steps.append((0.0, 0.0, 0.0))
            continue
        while True:
            field = lifted() if kind == "L" else on_plane()
            if clear(field):
                break
        steps.append(field)

    cases = []
    for i, field in enumerate(steps):
        sample = tuple(b + f for b, f in zip(background, field))
        if i < 19:
            cases.append((sample, 1, (0.0, 0.0)))
        elif i == 19:
            cases.append((sample, 2, (0.0, 0.0)))
        elif not any(field):
            detector.reset()
            cases.append((sample, 2, (0.0, 0.0)))
        else:
            xy, residual = mesh.locate(field)
            lifted_now, shown = detector.update(residual / math.hypot(*field), xy)
            cases.append((sample, 5 if lifted_now else 3, shown))
    return cases


def export(path, dest):
    blob = builtin_blob(path)
    calibration, _, _ = board.decode_calibration(blob)
    mesh = FieldMesh(calibration)
    with (dest / "tables.h").open("w") as f:
        print(f"// Built-in calibration from {path.name}, CRC-32 {board.crc32(blob):08x}.", file=f)
        byte_array(f, "builtin_calibration", blob)
    with (dest / "samples.h").open("w") as f:
        table(f, "Sample samples", replay_samples(path, mesh, calibration))

    wide = blob_cases(blob)[1][0]
    with (dest / "host_cases.h").open("w") as f:
        for i, (stream, events) in enumerate(link_cases(blob)):
            byte_array(f, f"link_stream_{i}", stream)
            table(f, f"LinkExpect link_expect_{i}", events)
        count = len(link_cases(blob))
        print("static const LinkCase link_cases[] = {", file=f)
        for i in range(count):
            print(f"    {{link_stream_{i}, sizeof link_stream_{i}, link_expect_{i}, "
                  f"sizeof link_expect_{i} / sizeof link_expect_{i}[0]}},", file=f)
        print("};", file=f)
        for i, (data, _) in enumerate(blob_cases(blob)):
            byte_array(f, f"blob_{i}", data)
        print("static const BlobCase blob_cases[] = {", file=f)
        for i, (data, result) in enumerate(blob_cases(blob)):
            print(f"    {{blob_{i}, sizeof blob_{i}, {result}, 0x{board.crc32(data):08x}u}},", file=f)
        print("};", file=f)
        table(f, "MeshCase wide_mesh_cases", mesh_cases(wide))
        table(f, "LiftCase lift_cases", lift_cases(blob))


if __name__ == "__main__":
    export(Path(sys.argv[1]), Path(sys.argv[2]))
