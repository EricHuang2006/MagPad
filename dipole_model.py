"""Interpolate a recorded calibration grid with a point-dipole model of the magnet.

Away from the magnet its field is close to a dipole's, so nine numbers describe the whole map from pad
position to sensor reading: where the sensor sits under the grid and how far below the magnet (3), the
magnet's moment (3), and how the sensor's axes are turned against the grid's (3). They are fitted to the
recorded marks. What the model misses at each mark is interpolated linearly between the marks, and the sum
is sampled on a denser grid that FieldMesh and the board use like any recorded calibration.

The same model also says what the sensor reads with the magnet held above the pad. One reading has three
components, and a magnet that stays level has three unknowns: where it is over the pad and how high.
Surface.locate solves for them, which the mesh cannot do because it only knows the pad's own surface.
"""

import itertools
import math
from bisect import bisect_right
from dataclasses import dataclass
from functools import lru_cache
from statistics import median

from calibration_data import MAX_GRID_SIZE, Field, Point, mm

SENSOR_LIMIT_MG = 4587  # The int16 limit at the firmware's 0.14 mG per count (±4 G range).
MAX_RELATIVE_RESIDUAL = 0.15  # Above this the magnet is not dipole-like enough to trust the model.
MAX_HOVER_RESIDUAL = 0.08  # Solving for the height as well needs a closer fit than interpolating on the pad.
MIN_MAGNET_HEIGHT_MM = 5.0  # Above the sensor. A dipole reads the same from the mirrored spot below it.
HOVER_TOLERANCE_MG = 0.05  # A height solve this close to the reading is finished.
START_HEIGHTS_MM = (25.0, 40.0, 60.0, 90.0)
STARTS = 3
MAX_ITERATIONS = 60
# Finite-difference steps: sensor position and height in mm, moment in units of its first estimate, rotation in rad.
STEPS = (1e-4,) * 3 + (1e-6,) * 6

Matrix = tuple[tuple[float, float, float], ...]
IDENTITY: Matrix = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))


def _matmul(a: Matrix, b: Matrix) -> Matrix:
    return tuple(tuple(sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)) for i in range(3))


def _rotation(a: float, b: float, c: float) -> Matrix:
    """Rotation by the angle |(a, b, c)| about that axis."""
    angle = math.sqrt(a * a + b * b + c * c)
    if angle < 1e-9:
        return ((1.0, -c, b), (c, 1.0, -a), (-b, a, 1.0))
    s, t = math.sin(angle) / angle, (1 - math.cos(angle)) / (angle * angle)
    k: Matrix = ((0.0, -c, b), (c, 0.0, -a), (-b, a, 0.0))
    kk = _matmul(k, k)
    return tuple(tuple(IDENTITY[i][j] + s * k[i][j] + t * kk[i][j] for j in range(3)) for i in range(3))


def _axis_rotations() -> list[Matrix]:
    """The 24 ways to turn the sensor's axes onto the grid's. A mirrored sensor is the same as a reversed magnet."""
    found = []
    for order in itertools.permutations(range(3)):
        for signs in itertools.product((1.0, -1.0), repeat=3):
            m = tuple(tuple(signs[i] if order[i] == j else 0.0 for j in range(3)) for i in range(3))
            det = (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
                   + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
            if det > 0:
                found.append(m)
    return found


AXIS_ROTATIONS = _axis_rotations()


def _solve(matrix: list[list[float]], rhs: list[float]) -> list[float] | None:
    """Gaussian elimination with partial pivoting; None when the system is singular."""
    n = len(rhs)
    rows = [row[:] + [value] for row, value in zip(matrix, rhs)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(rows[r][col]))
        if abs(rows[pivot][col]) < 1e-300:
            return None
        rows[col], rows[pivot] = rows[pivot], rows[col]
        for r in range(col + 1, n):
            factor = rows[r][col] / rows[col][col]
            if factor:
                for c in range(col, n + 1):
                    rows[r][c] -= factor * rows[col][c]
    solution = [0.0] * n
    for r in reversed(range(n)):
        solution[r] = (rows[r][n] - sum(rows[r][c] * solution[c] for c in range(r + 1, n))) / rows[r][r]
    return solution


@dataclass(frozen=True)
class DipoleModel:
    """A fitted magnet and sensor. Positions are pad coordinates in mm, fields background-corrected mG."""

    sensor: Point  # Where the sensor sits under the grid.
    height: float  # Magnet above the sensor.
    moment: Field  # mG·mm³, in pad axes.
    rotation: Matrix  # Pad axes to sensor axes.
    low: Field | None  # Readings the sensor cannot go below or above, once the background is removed;
    high: Field | None  # None when it has range to spare.
    rms: float  # Fit residual in mG.
    relative: float  # The residual as a fraction of the median field strength at the marks.

    def field(self, x: float, y: float, lift: float = 0.0, limited: bool = True) -> Field:
        """The reading with the magnet `lift` mm above the spot (x, y) on the pad.

        `limited` keeps it inside the sensor's range, as a real reading is.
        """
        dx, dy, h = x - self.sensor[0], y - self.sensor[1], self.height + lift
        mx, my, mz = self.moment
        d2 = dx * dx + dy * dy + h * h
        inv3 = d2 ** -1.5
        k = 3 * (mx * dx + my * dy + mz * h) / d2 * inv3
        pad = (k * dx - mx * inv3, k * dy - my * inv3, k * h - mz * inv3)
        reading = tuple(row[0] * pad[0] + row[1] * pad[1] + row[2] * pad[2] for row in self.rotation)
        if not limited or self.low is None or self.high is None:
            return reading
        return tuple(min(hi, max(lo, v)) for v, lo, hi in zip(reading, self.low, self.high))

    @property
    def tilt(self) -> float:
        """Degrees between the magnet's axis and the pad's vertical."""
        return math.degrees(math.acos(min(1.0, abs(self.moment[2]) / math.hypot(*self.moment))))

    def describe(self) -> dict[str, float]:
        return {
            "sensorX": round(self.sensor[0], 1),
            "sensorY": round(self.sensor[1], 1),
            "heightMm": round(self.height, 1),
            "tiltDeg": round(self.tilt, 1),
            "residualPercent": round(100 * self.relative, 1),
        }


def _model(params: list[float], base: Matrix, scale: float, low: Field | None, high: Field | None) -> DipoleModel:
    return DipoleModel((params[0], params[1]), params[2], (params[3] * scale, params[4] * scale, params[5] * scale),
                       _matmul(base, _rotation(*params[6:9])), low, high, 0.0, 0.0)


def _range_limits(fields: list[Field], background: Field | None) -> tuple[Field | None, Field | None, list[bool]]:
    """Clip bounds for background-corrected readings, and which marks sit on them."""
    unclipped = [False] * len(fields)
    if background is None:
        return None, None, unclipped
    raw = [tuple(v + b for v, b in zip(field, background)) for field in fields]
    if any(abs(v) > SENSOR_LIMIT_MG + 1 for reading in raw for v in reading):
        return None, None, unclipped  # Readings beyond the ±4 G limit: this sensor is set to a wider range.
    low = tuple(-SENSOR_LIMIT_MG - b for b in background)
    high = tuple(SENSOR_LIMIT_MG - b for b in background)
    return low, high, [any(abs(v) >= SENSOR_LIMIT_MG - 2 for v in reading) for reading in raw]


def _starts(points: list[Point], fields: list[Field], clipped: list[bool]) -> list[tuple[float, list[float], Matrix]]:
    """Promising first guesses as (cost, parameters without rotation or scale, axis rotation).

    With the geometry and the axis rotation fixed, the field is linear in the moment, so each guess costs one
    3×3 solve. The sensor is assumed under the strongest mark; the fit moves it from there.
    """
    strongest = max(range(len(points)), key=lambda i: math.hypot(*fields[i]))
    x0, y0 = points[strongest]
    use = [i for i in range(len(points)) if not clipped[i]]
    if len(use) < 5:
        use = list(range(len(points)))
    total = sum(v * v for i in use for v in fields[i])
    best: dict[Matrix, tuple[float, list[float]]] = {}
    for h in START_HEIGHTS_MM:
        gram = [[0.0] * 3 for _ in range(3)]  # Sum of G·G over the marks, G being the dipole's 3×3 response.
        mixed = [[[0.0] * 3 for _ in range(3)] for _ in range(3)]  # Sum of G[a][c] · field[d].
        for i in use:
            r = (points[i][0] - x0, points[i][1] - y0, h)
            d2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2]
            inv3, inv5 = d2 ** -1.5, d2 ** -2.5
            g = [[3 * r[a] * r[c] * inv5 - (inv3 if a == c else 0.0) for c in range(3)] for a in range(3)]
            for a in range(3):
                for c in range(3):
                    gram[a][c] += sum(g[a][k] * g[k][c] for k in range(3))
                    for d in range(3):
                        mixed[a][c][d] += g[a][c] * fields[i][d]
        for rotation in AXIS_ROTATIONS:
            rhs = [sum(rotation[d][c] * mixed[a][c][d] for c in range(3) for d in range(3)) for a in range(3)]
            moment = _solve(gram, rhs)
            if moment is None:
                continue
            cost = total - sum(a * b for a, b in zip(rhs, moment))
            if rotation not in best or cost < best[rotation][0]:
                best[rotation] = cost, [x0, y0, h, *moment]
    ranked = sorted(((cost, params, rotation) for rotation, (cost, params) in best.items()), key=lambda item: item[0])
    return ranked[:STARTS]


def _least_squares(residuals, start: list[float], enough: float = 0.0) -> tuple[list[float], float]:
    """Levenberg-Marquardt with a finite-difference Jacobian. Returns the parameters and the sum of squares.

    Stops early once the sum of squares is down to `enough`.
    """
    params, current = list(start), residuals(start)
    cost = sum(v * v for v in current)
    count, damping = len(params), 1e-3
    for _ in range(MAX_ITERATIONS):
        if cost <= enough:
            break
        columns = []
        for i, step in enumerate(STEPS[:count]):
            moved = params[:]
            moved[i] += step
            columns.append([(b - a) / step for a, b in zip(current, residuals(moved))])
        normal = [[sum(a * b for a, b in zip(columns[i], columns[j])) for j in range(count)] for i in range(count)]
        gradient = [sum(a * b for a, b in zip(columns[i], current)) for i in range(count)]
        gain = None
        while damping < 1e12:
            damped = [row[:] for row in normal]
            for i in range(count):
                damped[i][i] += damping * (normal[i][i] or 1e-12)
            delta = _solve(damped, [-g for g in gradient])
            if delta is not None:
                trial = [p + d for p, d in zip(params, delta)]
                moved = residuals(trial)
                trial_cost = sum(v * v for v in moved)
                if trial_cost < cost:
                    gain = cost - trial_cost
                    params, current, cost = trial, moved, trial_cost
                    damping = max(damping / 10, 1e-9)
                    break
            damping *= 10
        if gain is None or gain <= 1e-9 * cost:
            break
    return params, cost


def fit(calibration: dict[Point, Field], background: Field | None = None) -> DipoleModel | None:
    """The dipole that best explains background-corrected marks; None when no fit can be made.

    `background` is the raw background the marks were corrected with. With it the model knows where the
    sensor reaches the end of its range, so marks pinned at the limit do not bend the fit.
    """
    points = sorted(calibration)
    fields = [tuple(float(v) for v in calibration[p]) for p in points]
    if len(points) < 9:
        return None
    low, high, clipped = _range_limits(fields, background)
    typical = median(math.hypot(*field) for field in fields)
    best: tuple[float, DipoleModel] | None = None
    for _, guess, base in _starts(points, fields, clipped):
        scale = math.hypot(*guess[3:6])
        if not scale:
            continue

        def residuals(params: list[float]) -> list[float]:
            if params[2] < 1:  # The magnet stays above the sensor.
                return [1e9] * (3 * len(points))
            model = _model(params, base, scale, low, high)
            return [a - b for point, field in zip(points, fields) for a, b in zip(model.field(*point), field)]

        start = [guess[0], guess[1], guess[2], guess[3] / scale, guess[4] / scale, guess[5] / scale, 0.0, 0.0, 0.0]
        params, cost = _least_squares(residuals, start)
        if best is None or cost < best[0]:
            best = cost, _model(params, base, scale, low, high)
    if best is None or not typical:
        return None
    cost, model = best
    rms = math.sqrt(cost / (3 * len(points)))
    return DipoleModel(model.sensor, model.height, model.moment, model.rotation, low, high, rms, rms / typical)


def _dense_axis(axis: tuple[float, ...], size: int) -> tuple[float, ...]:
    return tuple(mm(axis[0] + i * (axis[-1] - axis[0]) / (size - 1)) for i in range(size))


@dataclass(frozen=True, eq=False)
class Surface:
    """A fitted magnet, and what the model misses at each recorded mark."""

    model: DipoleModel
    axis: tuple[float, ...]
    missed: dict[Point, Field]

    def correction(self, x: float, y: float) -> Field:
        """What the model misses at a spot on the pad, from the four marks around it. Held at the grid's edges."""
        axis, cells = self.axis, []
        for value in (x, y):
            i = min(len(axis) - 2, max(0, bisect_right(axis, value) - 1))
            cells.append((i, min(1.0, max(0.0, (value - axis[i]) / (axis[i + 1] - axis[i])))))
        (i, u), (j, v) = cells
        corners = ((axis[i], axis[j], (1 - u) * (1 - v)), (axis[i + 1], axis[j], u * (1 - v)),
                   (axis[i], axis[j + 1], (1 - u) * v), (axis[i + 1], axis[j + 1], u * v))
        return tuple(sum(weight * self.missed[cx, cy][c] for cx, cy, weight in corners) for c in range(3))

    def field(self, x: float, y: float, lift: float = 0.0) -> Field:
        """The field with the magnet `lift` mm above the spot (x, y), as a sensor without a range limit reads it."""
        model = self.model
        fade = (model.height / (model.height + lift)) ** 3  # What the model misses weakens with height as the field does.
        return tuple(a + fade * b for a, b in zip(model.field(x, y, lift, limited=False), self.correction(x, y)))

    def locate(self, field: Field, start: tuple[float, float, float]) -> tuple[tuple[float, float, float], float]:
        """The spot the magnet is over, its height above the pad, and how far in mG the model stays from the reading.

        The magnet has to be level, as it was on the pad: a tilted one reads as a shifted position.
        A reading with a component at the sensor's limit cannot be solved.
        """
        floor = MIN_MAGNET_HEIGHT_MM - self.model.height

        def residuals(params: list[float]) -> list[float]:
            if params[2] < floor:
                return [1e9] * 3
            return [a - b for a, b in zip(self.field(*params), field)]

        params, cost = _least_squares(residuals, [start[0], start[1], max(start[2], floor)], HOVER_TOLERANCE_MG ** 2)
        return (params[0], params[1], params[2]), math.sqrt(cost)


@lru_cache(maxsize=32)
def _surface(marks: tuple[tuple[Point, Field], ...], background: Field | None) -> Surface | None:
    calibration = dict(marks)
    axis = tuple(sorted({x for x, _ in calibration}))
    if axis != tuple(sorted({y for _, y in calibration})) or len(calibration) != len(axis) ** 2 or len(axis) < 3:
        return None  # Not a complete square grid. The marks may be unevenly spaced.
    try:
        model = fit(calibration, background)
    except ArithmeticError:
        return None
    if model is None or model.relative > MAX_RELATIVE_RESIDUAL:
        return None
    missed = {point: tuple(a - b for a, b in zip(field, model.field(*point))) for point, field in calibration.items()}
    return Surface(model, axis, missed)


def _key(calibration: dict[Point, Field], background: Field | None):
    marks = tuple(sorted(((mm(x), mm(y)), tuple(float(v) for v in field)) for (x, y), field in calibration.items()))
    return marks, None if background is None else tuple(float(v) for v in background)


def surface(calibration: dict[Point, Field], background: Field | None = None) -> Surface | None:
    """The fitted magnet for these marks; None when a dipole does not describe them well enough."""
    return _surface(*_key(calibration, background))


@lru_cache(maxsize=32)
def _interpolate(marks: tuple[tuple[Point, Field], ...], background: Field | None,
                 size: int) -> tuple[tuple[tuple[Point, Field], ...], DipoleModel] | None:
    fitted = _surface(marks, background)
    if fitted is None:
        return None
    model, axis = fitted.model, fitted.axis
    if len(axis) >= size:
        return marks, model
    dense = tuple(((x, y), tuple(a + b for a, b in zip(model.field(x, y), fitted.correction(x, y))))
                  for y in _dense_axis(axis, size) for x in _dense_axis(axis, size))
    return dense, model


def interpolate(calibration: dict[Point, Field], background: Field | None = None,
                size: int = MAX_GRID_SIZE) -> tuple[dict[Point, Field], DipoleModel] | None:
    """Recorded marks resampled on a `size`×`size` grid over the same area, and the fitted model.

    Returns None when a dipole does not describe the marks well enough; use the recorded marks then.
    A grid that already has `size` points per side is returned as recorded.
    """
    result = _interpolate(*_key(calibration, background), size)
    if result is None:
        return None
    marks, model = result
    return dict(marks), model
