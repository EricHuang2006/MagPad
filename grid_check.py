"""Check a 3x3 grid, or calibrate on an N×N grid and validate at cell centers."""

from __future__ import annotations

import argparse
from collections.abc import Iterator
from contextlib import contextmanager
import csv
import math
import os
import select
import statistics
import time
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING

from calibration_data import (MAX_GRID_SIZE, PLAY_HALF_RANGE_MM, SAMPLES, Grid, format_mm,
                              mean_field)
from field_mesh import FieldMesh

if TYPE_CHECKING:
    from serial import Serial

CAPTURE_ERRORS = (OSError, RuntimeError, EOFError)
if os.name != "nt":
    import termios
    from magpad_serial import open_port

    CAPTURE_ERRORS += (termios.error,)


POINTS = [(x, y) for y in (30, 0, -30) for x in (-30, 0, 30)]
NEAR_LIMIT_MG = 3800  # Early warning at 95% of the configured +/-4 G range.


@contextmanager
def open_capture_port(path: str) -> Iterator[int | Serial]:
    if os.name != "nt":
        with open_port(path) as port:
            yield port
        return

    if path.startswith("/dev/"):
        raise RuntimeError("Use the Windows ST-LINK COM port, such as COM5, instead of a /dev path.")
    try:
        from serial import Serial, SerialException
    except ImportError as exc:
        raise RuntimeError("Install pyserial with 'py -m pip install pyserial' for Windows USB capture.") from exc
    try:
        port = Serial(path, 115200, timeout=0.1)
    except SerialException as exc:
        raise RuntimeError(f"Could not open {path}. Close Arcade or any serial viewer using the port. {exc}") from exc
    with port:
        yield port


def read_samples(port: int | Serial, count: int) -> list[tuple[int, int, int, int]]:
    if isinstance(port, int):
        termios.tcflush(port, termios.TCIFLUSH)
    else:
        port.reset_input_buffer()
    deadline = time.monotonic() + 8
    buffer = b""
    rows: list[tuple[int, int, int, int]] = []
    discard_partial = True
    diagnostic = "no complete CSV readings"
    while len(rows) < count:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        if isinstance(port, int):
            if not select.select([port], [], [], remaining)[0]:
                break
            chunk = os.read(port, 4096)
            if not chunk:
                raise RuntimeError("Serial port disconnected")
        else:
            chunk = port.read(min(port.in_waiting, 4096) or 1)
            if not chunk:
                continue
        lines = (buffer + chunk).split(b"\n")
        buffer = lines.pop()
        for line in lines:
            if discard_partial:
                discard_partial = False
                continue
            if line.startswith(b"P,"):
                parts = line.split(b",")
                if len(parts) == 9:
                    raise RuntimeError("The board is running legacy MagPad Live firmware without raw fields. Reflash unified Live or raw firmware.")
                if len(parts) == 12:
                    try:
                        values = list(map(int, parts[1:]))
                    except ValueError:
                        diagnostic = line.decode(errors="replace").strip()
                        continue
                    rows.append((values[1], values[8], values[9], values[10]))
                    if len(rows) == count:
                        break
                    continue
            try:
                tick, x, y, z = map(int, line.split(b","))
            except ValueError:
                diagnostic = line.decode(errors="replace").strip()
                continue
            rows.append((tick, x, y, z))
            if len(rows) == count:
                break
    if len(rows) != count:
        raise RuntimeError(f"Received {len(rows)}/{count} samples: {diagnostic}")
    return rows


def capture(port: int | Serial, prompt: str) -> list[tuple[int, int, int, int]]:
    input(f"{prompt}. Hold still and press Enter. ")
    return read_samples(port, SAMPLES)


def collect_pass(port, output, trial, points, position_label="grid"):
    writer = csv.writer(output)
    fields = {}
    near_limit = 0
    for index, point in enumerate([None, *points]):
        if point is None:
            prompt = "Move the magnet well away for the background reading"
            label = ("background", "", "")
        else:
            x, y = map(format_mm, point)
            prompt = f"Point {index}/{len(points)}: place the magnet at ({x}, {y}) mm"
            label = (position_label, x, y)
        rows = capture(port, prompt)
        writer.writerows((trial, *label, *row) for row in rows)
        output.flush()
        field = mean_field([row[1:] for row in rows])
        peak = max(abs(v) for row in rows for v in row[1:])
        print(f"  Peak absolute axis reading: {peak} mG")
        if peak >= NEAR_LIMIT_MG:
            near_limit += 1
            print("  Near the +/-4 G range limit. Check magnet strength or spacing.")
        if point is None:
            background = field
        else:
            fields[point] = tuple(v - b for v, b in zip(field, background))
    return fields, near_limit


def run_feasibility(port, output):
    prints = {}
    near_limit = 0
    for trial in range(1, 4):
        print(f"\nPass {trial}/3")
        points = POINTS if trial != 2 else list(reversed(POINTS))
        fields, warnings = collect_pass(port, output, trial, points)
        prints.update({(trial, point): field for point, field in fields.items()})
        near_limit += warnings

    correct = 0
    for (trial, point), field in prints.items():
        distances = {}
        for candidate in POINTS:
            reference = mean_field([prints[t, candidate] for t in range(1, 4) if t != trial])
            distances[candidate] = math.dist(field, reference)
        closest = min(distances.values())
        matches = [p for p, d in distances.items() if d == closest]
        if matches == [point]:
            correct += 1
        else:
            print(f"  Pass {trial}, {point} mm: nearest reference(s) {matches}")
    print(f"Held-out placements identified: {correct}/{len(prints)}")
    print(f"Captures near the sensor range limit: {near_limit}/30 (includes backgrounds)")


def estimate_xy(field, calibration):
    neighbors = sorted((math.dist(field, ref), point) for point, ref in calibration.items())
    exact = [point for distance, point in neighbors if distance == 0]
    if exact:
        return mean_field(exact)
    # Include all ties at the fourth neighbor's distance.
    weights = [(1 / d, point) for d, point in neighbors if d <= neighbors[3][0]]
    total = sum(w for w, _ in weights)
    return tuple(sum(w * point[i] for w, point in weights) / total for i in (0, 1))


def position_estimator(calibration, method):
    if method == "mesh":
        return FieldMesh(calibration)
    return partial(estimate_xy, calibration=calibration)


def run_calibration(port, output, grid, method="knn", validate=True):
    print(f"Calibration: {grid.size * grid.size} marks ({grid.label}) spaced {format_mm(grid.spacing)} mm apart, "
          f"covering ±{format_mm(grid.half_range)} mm.")
    references, warnings = collect_pass(port, output, 1, grid.points(), "calibration")
    if not validate:
        print(f"Captures near the sensor range limit: {warnings}/{grid.size * grid.size + 1} (includes background)")
        return
    print("Validation: place the magnet at the center of each square.")
    estimate = position_estimator(references, method)
    validation, more_warnings = collect_pass(port, output, 2, grid.validation_points(), "validation")
    errors = []
    for point, field in validation.items():
        x, y = estimate(field)
        error = math.dist((x, y), point)
        errors.append(error)
        print(f"  {point} mm: estimated ({x:.1f}, {y:.1f}) mm, error {error:.1f} mm")
    p90 = statistics.quantiles(errors, n=10, method="inclusive")[8]
    print(f"{len(errors)} held-out positions: median {statistics.median(errors):.1f} mm, P90 {p90:.1f} mm")
    total = len(references) + len(validation) + 2
    print(f"Captures near the sensor range limit: {warnings + more_warnings}/{total} (includes backgrounds)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", help="ST-LINK serial port, e.g. COM5 on Windows or /dev/ttyACM0 on Linux")
    parser.add_argument("output", type=Path, help="new CSV path for raw readings")
    parser.add_argument("--grid", type=int, default=3, metavar="N",
                        help=f"3 for the repeatability check (default); 4 to {MAX_GRID_SIZE} to record "
                             "an N×N calibration and validate at the cell centers")
    parser.add_argument("--half-range", type=float, default=PLAY_HALF_RANGE_MM, metavar="MM",
                        help=f"calibrate from -MM to +MM on both axes (default {PLAY_HALF_RANGE_MM}, the play area)")
    parser.add_argument("--skip-validation", action="store_true",
                        help="record the calibration marks only, without the cell-center pass")
    parser.add_argument("--estimator", choices=("knn", "mesh"), default="knn",
                        help="position estimator for validation (default: knn)")
    args = parser.parse_args()
    grid = None
    if args.grid != 3:
        try:
            if args.grid < 4:
                raise ValueError(f"Use --grid 4 to {MAX_GRID_SIZE} for a calibration grid")
            grid = Grid.regular(args.grid, args.half_range)
        except ValueError as exc:
            parser.error(str(exc))
    try:
        if args.output.exists():
            raise FileExistsError(args.output)
        with open_capture_port(args.port) as port:
            read_samples(port, 1)
            with args.output.open("x", newline="") as output:
                csv.writer(output).writerow(("pass", "position", "x_mm", "y_mm", "time_ms", "Bx_mG", "By_mG", "Bz_mG"))
                if grid is not None:
                    run_calibration(port, output, grid, args.estimator, not args.skip_validation)
                else:
                    run_feasibility(port, output)
    except FileExistsError as exc:
        parser.exit(1, f"Grid capture stopped: {exc.filename or exc} already exists. Choose a new CSV path.\n")
    except CAPTURE_ERRORS as exc:
        parser.exit(1, f"Grid capture stopped: {exc}\n")


if __name__ == "__main__":
    main()
