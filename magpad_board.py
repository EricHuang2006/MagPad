"""Calibration upload, command frames and lift detection shared with the MagPad firmware.

The layouts here must match firmware/estimator.h (calibration blob), firmware/link.h (frames)
and firmware/tracker.c (lift detection). firmware/build.sh replays both sides against each other.
"""

from dataclasses import dataclass
import math
import struct
import zlib

from calibration_data import Field, Grid, Point

BLOB_VERSION = 1
HEADER = struct.Struct("<BBBB4x")
QUARTER_MG = 4
INT16 = (-32768, 32767)

SYNC, MAGIC = 0x00, 0x4D
QUERY, CALIBRATION, RESET = 1, 2, 3
SAVE_TO_FLASH = 1
MAX_PAYLOAD = 1 + HEADER.size + 4 * 12 + 6 * 12 * 12

# Relative residual (distance to the calibrated surface / field strength).
DEFAULT_LIFT_ON, DEFAULT_LIFT_OFF = 0.25, 0.15
MIN_LIFT_ON, MAX_LIFT_ON = 0.10, 0.60
LIFT_ENTER_SAMPLES, LIFT_EXIT_SAMPLES = 2, 3

SOURCES = ("builtin", "saved", "ram")
RESULTS = ("ok", "frame", "invalid", "busy", "flash")
STATUS = struct.Struct("<BBBBII")


def quantize(value: float) -> int:
    return max(INT16[0], min(INT16[1], round(value * QUARTER_MG)))


def encode_calibration(calibration: dict[Point, Field], lift_on: float, lift_off: float,
                       flipped: bool = False) -> bytes:
    """Background-corrected marks as the board stores them. A flipped magnet negates every mark."""
    grid = Grid.from_points(calibration)
    sign = -1 if flipped else 1
    by_point = {(round(x, 3), round(y, 3)): field for (x, y), field in calibration.items()}
    blob = bytearray(HEADER.pack(BLOB_VERSION, grid.size, percent(lift_on), percent(lift_off)))
    blob += struct.pack(f"<{grid.size}f", *grid.axis)
    for y in grid.axis:
        for x in grid.axis:
            field = by_point[round(x, 3), round(y, 3)]
            blob += struct.pack("<3h", *(quantize(sign * value) for value in field))
    return bytes(blob)


def decode_calibration(blob: bytes) -> tuple[dict[Point, Field], float, float]:
    version, size, lift_on, lift_off = HEADER.unpack_from(blob)
    if version != BLOB_VERSION or len(blob) != HEADER.size + 4 * size + 6 * size * size:
        raise ValueError("Not a version 1 MagPad calibration blob")
    axis = struct.unpack_from(f"<{size}f", blob, HEADER.size)
    values = struct.unpack_from(f"<{3 * size * size}h", blob, HEADER.size + 4 * size)
    calibration = {}
    for j, y in enumerate(axis):
        for i, x in enumerate(axis):
            k = 3 * (j * size + i)
            calibration[x, y] = tuple(v / QUARTER_MG for v in values[k:k + 3])
    return calibration, lift_on / 100, lift_off / 100


def percent(value: float) -> int:
    return max(0, min(255, round(value * 100)))


def crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF


def frame(command: int, payload: bytes = b"") -> bytes:
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("Command payload is too large for the board")
    body = struct.pack("<BH", command, len(payload)) + payload
    return bytes((SYNC, MAGIC)) + body + struct.pack("<I", crc32(body))


def calibration_frame(blob: bytes, save: bool = True) -> bytes:
    return frame(CALIBRATION, bytes((SAVE_TO_FLASH if save else 0,)) + blob)


def lift_thresholds(mesh, validation_fields: list[Field]) -> tuple[float, float]:
    """Thresholds above how far this calibration's own test points sit from its surface."""
    relative = sorted(mesh.locate(f)[1] / math.hypot(*f) for f in validation_fields if any(f))
    if not relative:
        return DEFAULT_LIFT_ON, DEFAULT_LIFT_OFF
    p95 = relative[min(len(relative) - 1, int(0.95 * len(relative)))]
    lift_on = min(MAX_LIFT_ON, max(MIN_LIFT_ON, 1.6 * p95 + 0.04))
    return round(lift_on, 2), round(0.6 * lift_on, 2)


@dataclass(frozen=True)
class BoardStatus:
    size: int
    source: str
    crc: int
    result: str
    counter: int


def parse_status_line(line: bytes) -> BoardStatus | None:
    """USB status line: C,version,size,source,crc_hex,result,counter."""
    fields = line.strip().split(b",")
    if len(fields) != 7 or fields[0] != b"C" or fields[1] != b"1":
        return None
    try:
        source, result = fields[3].decode(), fields[5].decode()
        status = BoardStatus(int(fields[2]), source, int(fields[4], 16), result, int(fields[6]))
    except (ValueError, UnicodeDecodeError):
        return None
    return status if source in SOURCES and result in RESULTS else None


def parse_status_bytes(data: bytes) -> BoardStatus | None:
    """BLE status characteristic: version, size, source, result, crc, counter."""
    if len(data) != STATUS.size:
        return None
    version, size, source, result, crc, counter = STATUS.unpack(data)
    if version != 1 or source >= len(SOURCES) or result >= len(RESULTS):
        return None
    return BoardStatus(size, SOURCES[source], crc, RESULTS[result], counter)


class LiftDetector:
    """Python twin of update_lift() in firmware/tracker.c."""

    def __init__(self, lift_on: float, lift_off: float) -> None:
        self.lift_on, self.lift_off = lift_on, lift_off
        self.reset()

    def reset(self) -> None:
        self.above = self.below = 0
        self.lifted = False
        self.anchor: Point | None = None

    def update(self, lift: float, xy: Point) -> tuple[bool, Point]:
        if self.lift_on <= 0:
            return False, xy
        if lift > self.lift_on:
            self.below = 0
            self.above += 1
            if self.above >= LIFT_ENTER_SAMPLES:
                self.lifted = True
        elif lift < self.lift_off:
            self.above = 0
            if self.lifted:
                self.below += 1
                if self.below >= LIFT_EXIT_SAMPLES:
                    self.lifted = False
            if not self.lifted:
                self.anchor = xy
        else:
            self.above = self.below = 0
        if self.lifted:
            return True, self.anchor if self.anchor is not None else xy
        return False, xy
