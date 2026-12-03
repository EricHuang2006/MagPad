"""Named calibration profiles and position tracking for raw USB firmware."""

import csv
import io
import json
import logging
import tempfile
from collections import deque
from dataclasses import dataclass, replace
from pathlib import Path
from statistics import median
from uuid import uuid4

from calibration_data import Field, Point, SAMPLES, background_profile, read_calibration
from field_mesh import FieldMesh

DEFAULT_PROFILE = "default"
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class CalibrationProfile:
    id: str
    name: str
    csv_data: str
    estimate: FieldMesh
    flipped: bool = False

    def summary(self) -> dict[str, str | bool]:
        return {"id": self.id, "name": self.name, "flipped": self.flipped}


def build_profile(profile_id: str, name: str, csv_data: str) -> CalibrationProfile:
    try:
        estimate = FieldMesh(read_calibration(io.StringIO(csv_data.lstrip("\ufeff"))))
    except (KeyError, TypeError, ValueError, csv.Error) as error:
        raise ValueError("請匯入完整的 5×5 校正 CSV，包含背景及 25 個校正點各 20 筆資料。") from error
    if not estimate.triangles:
        raise ValueError("這份校正的磁場資料無法建立定位網格。")
    return CalibrationProfile(profile_id, name, csv_data, estimate)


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
            profiles = {DEFAULT_PROFILE: replace(default, flipped=DEFAULT_PROFILE in flipped)}
            for entry in saved["profiles"]:
                profile_id, name, csv_data = entry["id"], entry["name"], entry["csv"]
                if (not all(isinstance(value, str) for value in (profile_id, name, csv_data))
                        or profile_id in profiles):
                    raise ValueError("Invalid saved calibration profile")
                profiles[profile_id] = replace(build_profile(profile_id, name, csv_data), flipped=profile_id in flipped)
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

    def add(self, name: str, csv_data: str) -> CalibrationProfile:
        name = name.strip()
        if not 1 <= len(name) <= 50:
            raise ValueError("校正檔名稱需為 1 到 50 個字元。")
        if any(profile.name.casefold() == name.casefold() for profile in self.profiles.values()):
            raise ValueError("已有同名的校正檔，請換一個名稱。")
        profile = build_profile(uuid4().hex, name, csv_data)
        self.save({**self.profiles, profile.id: profile}, self.selections)
        return profile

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
    def __init__(self) -> None:
        self.token = 0
        self.tick: int | None = None
        self.sample: Field | None = None
        self.background: Field | None = None
        self.noise = 0.0
        self.measuring: list[Field] | None = None
        self.positions: deque[Point] = deque(maxlen=3)

    def measure(self, token: int) -> None:
        self.token = token
        self.measuring = []
        self.background = None
        self.positions.clear()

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

    def position(self, profile: CalibrationProfile) -> tuple[int, float, float]:
        if self.measuring is not None:
            return 1, 0, 0
        if self.background is None or self.sample is None:
            return 0, 0, 0
        fx, fy, fz = (a - b for a, b in zip(self.sample, self.background))
        if (fx * fx + fy * fy + fz * fz) <= self.noise * self.noise:
            self.positions.clear()
            return 2, 0, 0
        field = (-fx, -fy, -fz) if profile.flipped else (fx, fy, fz)
        x, y = profile.estimate(field)
        self.positions.append((x, y))
        if len(self.positions) == 3:
            x = median(point[0] for point in self.positions)
            y = median(point[1] for point in self.positions)
        return 3, x, y
