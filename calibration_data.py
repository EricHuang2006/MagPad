"""Load the N×N calibration CSV used by both the firmware and Arcade."""

import csv
import math
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from statistics import mean
from typing import TextIO

Field = tuple[float, float, float]
Point = tuple[float, float]
SAMPLES = 20
AXES = ("Bx_mG", "By_mG", "Bz_mG")
PLAY_HALF_RANGE_MM = 30  # Games map ±30 mm to the screen, whatever grid was calibrated.
MIN_GRID_SIZE = 3
MAX_GRID_SIZE = 12
SPACING_TOLERANCE_MM = 0.002  # Coordinates are stored to 0.001 mm.


def mm(value: float) -> float:
    """Canonical coordinate: rounded to 0.001 mm, never -0.0."""
    return round(float(value), 3) + 0.0


def format_mm(value: float) -> str:
    return f"{mm(value):g}"


@dataclass(frozen=True)
class Grid:
    """A square calibration grid; validation points sit at the cell centers."""

    axis: tuple[float, ...]

    @classmethod
    def regular(cls, size: int, half_range: float = PLAY_HALF_RANGE_MM) -> "Grid":
        if not MIN_GRID_SIZE <= size <= MAX_GRID_SIZE:
            raise ValueError(f"Grid size must be {MIN_GRID_SIZE} to {MAX_GRID_SIZE} points per side")
        if not 1 <= half_range <= 100:
            raise ValueError("Grid half-range must be 1 to 100 mm")
        step = 2 * half_range / (size - 1)
        return cls(tuple(mm(-half_range + i * step) for i in range(size)))

    @classmethod
    def from_points(cls, points: Iterable[Point]) -> "Grid":
        points = {(mm(x), mm(y)) for x, y in points}
        xs = sorted({x for x, _ in points})
        ys = sorted({y for _, y in points})
        size = len(xs)
        if xs != ys:
            raise ValueError("Calibration points must form a square grid with the same X and Y positions")
        if not MIN_GRID_SIZE <= size <= MAX_GRID_SIZE:
            raise ValueError(f"Calibration grid must have {MIN_GRID_SIZE} to {MAX_GRID_SIZE} points per side")
        if len(points) != size * size:
            raise ValueError(f"Calibration grid is incomplete: {len(points)} of {size * size} points")
        steps = [b - a for a, b in zip(xs, xs[1:])]
        if max(steps) - min(steps) > SPACING_TOLERANCE_MM:
            raise ValueError("Calibration points must be evenly spaced")
        return cls(tuple(xs))

    @property
    def size(self) -> int:
        return len(self.axis)

    @property
    def spacing(self) -> float:
        return mm((self.axis[-1] - self.axis[0]) / (self.size - 1))

    @property
    def half_range(self) -> float:
        return max(abs(self.axis[0]), abs(self.axis[-1]))

    @property
    def validation_axis(self) -> tuple[float, ...]:
        return tuple(mm((a + b) / 2) for a, b in zip(self.axis, self.axis[1:]))

    @property
    def label(self) -> str:
        return f"{self.size}×{self.size}"

    def points(self) -> list[Point]:
        """Calibration marks in recording order: top row first, left to right."""
        return [(x, y) for y in reversed(self.axis) for x in self.axis]

    def validation_points(self) -> list[Point]:
        axis = self.validation_axis
        return [(x, y) for y in reversed(axis) for x in axis]

    def describe(self) -> dict[str, object]:
        return {
            "size": self.size,
            "spacing": self.spacing,
            "halfRange": self.half_range,
            "axis": list(self.axis),
            "validationAxis": list(self.validation_axis),
        }


DEFAULT_GRID = Grid.regular(5)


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
    background: list[Field] = []
    samples: dict[Point, list[Field]] = defaultdict(list)
    for row in rows:
        if row["pass"] != "1" or row["position"] not in ("background", "calibration"):
            continue
        bx, by, bz = (int(row[key]) for key in AXES)
        if any(not -32768 <= value <= 32767 for value in (bx, by, bz)):
            raise ValueError("A magnetic reading in the calibration is out of range")
        if row["position"] == "background":
            background.append((bx, by, bz))
        else:
            samples[mm(row["x_mm"]), mm(row["y_mm"])].append((bx, by, bz))
    if len(background) != SAMPLES:
        raise ValueError("Expected a first background capture of 20 samples")
    Grid.from_points(samples)
    if any(len(rows) != SAMPLES for rows in samples.values()):
        raise ValueError("Expected 20 samples at every calibration point")

    bx, by, bz = mean_field(background)
    calibration = {}
    for point, measurements in samples.items():
        x, y, z = mean_field(measurements)
        calibration[point] = (x - bx, y - by, z - bz)
    return calibration


def read_background(stream: TextIO) -> Field | None:
    """Mean raw field of the pass-1 background capture, which the calibration marks are corrected with."""
    samples = []
    for row in csv.DictReader(stream):
        if row.get("pass") == "1" and row.get("position") == "background":
            try:
                samples.append(tuple(int(row[key]) for key in AXES))
            except (KeyError, TypeError, ValueError):
                continue
    return mean_field(samples) if samples else None


def read_validation(stream: TextIO) -> dict[Point, Field]:
    """Mean pass-2 test fields corrected by the pass-2 background; empty when none were recorded."""
    background: list[Field] = []
    samples: dict[Point, list[Field]] = defaultdict(list)
    for row in csv.DictReader(stream):
        if row.get("pass") != "2":
            continue
        try:
            field = tuple(int(row[key]) for key in AXES)
            if row["position"] == "background":
                background.append(field)
            elif row["position"] == "validation":
                samples[mm(row["x_mm"]), mm(row["y_mm"])].append(field)
        except (KeyError, TypeError, ValueError):
            continue
    if not background:
        return {}
    bx, by, bz = mean_field(background)
    return {point: tuple(a - b for a, b in zip(mean_field(rows), (bx, by, bz))) for point, rows in samples.items()}


def load_calibration(path: str | Path) -> dict[Point, Field]:
    with Path(path).open(encoding="utf-8-sig", newline="") as stream:
        return read_calibration(stream)
