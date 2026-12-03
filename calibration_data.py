"""Load the 5x5 calibration CSV used by both the firmware and Arcade."""

import csv
import math
from collections import defaultdict
from collections.abc import Sequence
from pathlib import Path
from statistics import mean
from typing import TextIO

Field = tuple[float, float, float]
Point = tuple[float, float]
SAMPLES = 20
AXIS = (-30, -15, 0, 15, 30)
AXES = ("Bx_mG", "By_mG", "Bz_mG")


def mean_field(rows: Sequence[Sequence[float]]) -> tuple[float, ...]:
    return tuple(mean(column) for column in zip(*rows))


def background_profile(samples: Sequence[Field]) -> tuple[Field, float]:
    x, y, z = mean_field(samples)
    center = (x, y, z)
    return center, max(math.dist(sample, center) for sample in samples)


def read_calibration(stream: TextIO) -> dict[Point, Field]:
    rows = csv.DictReader(stream)
    if not {"pass", "position", "x_mm", "y_mm", *AXES}.issubset(rows.fieldnames or ()):
        raise ValueError("The calibration CSV is missing its column headers")
    samples: dict[Point | None, list[Field]] = defaultdict(list)
    for row in rows:
        if row["pass"] != "1" or row["position"] not in ("background", "calibration"):
            continue
        point = None if row["position"] == "background" else (float(row["x_mm"]), float(row["y_mm"]))
        bx, by, bz = (int(row[key]) for key in AXES)
        if any(not -32768 <= value <= 32767 for value in (bx, by, bz)):
            raise ValueError("A magnetic reading in the calibration is out of range")
        samples[point].append((bx, by, bz))
    expected = {(x, y) for x in AXIS for y in AXIS} | {None}
    if samples.keys() != expected or any(len(rows) != SAMPLES for rows in samples.values()):
        raise ValueError("Expected a complete 5x5 calibration with its first background capture")

    bx, by, bz = mean_field(samples.pop(None))
    calibration = {}
    for point, measurements in samples.items():
        if point is not None:
            x, y, z = mean_field(measurements)
            calibration[point] = (x - bx, y - by, z - bz)
    return calibration


def load_calibration(path: str | Path) -> dict[Point, Field]:
    with Path(path).open(encoding="utf-8-sig", newline="") as stream:
        return read_calibration(stream)
