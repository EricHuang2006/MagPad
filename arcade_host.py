"""Serve the local arcade and keep player inputs assigned across pages."""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import ExitStack, asynccontextmanager
from dataclasses import dataclass
import logging
from pathlib import Path
from struct import Struct
import sys
import time
from typing import Any, Literal

from bleak import BleakClient, BleakScanner
from bleak.backends.characteristic import BleakGATTCharacteristic
from bleak.backends.device import BLEDevice
from bleak.exc import BleakError
from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from serial import Serial, SerialException
from serial.tools import list_ports
from starlette.websockets import WebSocketState

from arcade_calibration import (
    CalibrationLibrary,
    CalibrationProfile,
    NEAR_LIMIT_MG,
    RawTracker,
    evaluate_grid_validation,
    parse_raw_frame,
)
from calibration_data import (MAX_GRID_SIZE, MIN_GRID_SIZE, PLAY_HALF_RANGE_MM, Field as MagField, Grid,
                              Point as GridPoint, SAMPLES, mean_field)
from magpad_board import BoardStatus, calibration_frame, parse_status_bytes, parse_status_line

ROOT = Path(__file__).resolve().parent
BLE_SERVICE = "41b00000-9235-4fe6-b605-2651fe3625a1"
BLE_STREAM = "41b00001-9235-4fe6-b605-2651fe3625a1"
BLE_CONTROL = "41b00002-9235-4fe6-b605-2651fe3625a1"
BLE_STATUS = "41b00003-9235-4fe6-b605-2651fe3625a1"
BLE_WRITE_BYTES = 20
BOARD_REPLY_SECONDS = 4
BOARD_RETRY_SECONDS = 10
LIFTED = 5
BLE_PACKET = Struct("<IIBBhhIH")
BLE_UNIFIED_PACKET = Struct("<IIBBhhhhh")
BOARD_SAMPLE_HZ = 80
Player = Literal["P1", "P2", "P3"]
Transport = Literal["usb", "ble", "mouse"]
ControllerState = dict[str, Any]
LobbyState = dict[str, Any]
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Frame:
    token: int
    state: int
    x: float
    y: float
    raw: tuple[int, int, int] | None = None
    tick: int | None = None


def parse_frame(line: bytes) -> Frame | None:
    fields = line.strip().split(b",")
    if len(fields) not in (9, 12) or fields[0] != b"P":
        return None
    try:
        values = list(map(int, fields[1:]))
    except ValueError:
        return None
    _, tick, token, state, x, y = values[:6]
    if not (0 <= token <= 255 and 0 <= state <= LIFTED and -32768 <= x <= 32767 and -32768 <= y <= 32767):
        return None
    if len(values) == 11:
        bx, by, bz = values[8:11]
        if any(not -32768 <= v <= 32767 for v in (bx, by, bz)):
            return None
        return Frame(token, state, x / 100, y / 100, (bx, by, bz), tick)
    return Frame(token, state, x / 100, y / 100)


def parse_ble_frame(data: bytearray) -> Frame | None:
    if len(data) != BLE_PACKET.size:
        return None
    _, tick, token, raw_state, x, y, _, _ = BLE_PACKET.unpack(data)
    if raw_state & 0x80:
        state = raw_state & 0x07
        if state > LIFTED:
            return None
        _, _, _, _, _, _, bx, by, bz = BLE_UNIFIED_PACKET.unpack(data)
        return Frame(token, state, x / 100, y / 100, (bx, by, bz), tick)
    return Frame(token, raw_state, x / 100, y / 100) if raw_state <= 4 else None


async def close_ble(client: BleakClient) -> None:
    try:
        await asyncio.wait_for(client.disconnect(), 6)
    except (BleakError, OSError, TimeoutError) as error:
        logger.warning("Could not release BLE controller %s: %s", client.address, error)


async def request_fast_ble(address: str) -> ExitStack | None:
    if sys.platform != "win32" or sys.getwindowsversion().build < 22000:
        return None
    try:
        from winrt.windows.devices.bluetooth import (
            BluetoothConnectionStatus,
            BluetoothLEDevice,
            BluetoothLEPreferredConnectionParameters,
            BluetoothLEPreferredConnectionParametersRequestStatus,
        )

        with ExitStack() as resources:
            numeric_address = int(address.replace(":", ""), 16)
            device = await asyncio.wait_for(BluetoothLEDevice.from_bluetooth_address_async(numeric_address), 2)
            if device is None:
                logger.warning("Windows could not find the connected BLE controller %s", address)
                return None
            resources.callback(device.close)
            if device.connection_status != BluetoothConnectionStatus.CONNECTED:
                logger.warning("Windows reported BLE controller %s disconnected before tuning", address)
                return None

            request = device.request_preferred_connection_parameters(
                BluetoothLEPreferredConnectionParameters.throughput_optimized
            )
            resources.callback(request.close)
            if request.status != BluetoothLEPreferredConnectionParametersRequestStatus.SUCCESS:
                logger.warning("Windows declined the faster BLE profile for %s: %s", address, request.status)
                return None
            # Windows holds the preference while both handles remain open.
            return resources.pop_all()
    except (ImportError, AttributeError, OSError, ValueError, TimeoutError) as error:
        logger.warning("Could not request a faster BLE connection for %s: %s", address, error)
        return None


def read_available(device: Serial) -> bytes:
    return device.read(min(device.in_waiting, 512) or 1)


def available_ports() -> list[dict[str, Any]]:
    ports = sorted(list_ports.comports(), key=lambda port: (port.vid != 0x0483, port.device))
    return [
        {"device": port.device, "label": port.description or port.device, "preferred": port.vid == 0x0483}
        for port in ports
    ]


class ArcadeController:
    def __init__(self, player: Player, profile: CalibrationProfile, mouse: bool = False) -> None:
        self.player = player
        self.profile = profile
        self.raw: RawTracker | None = None
        self.unified = False
        self.latest_raw: tuple[int, int, int] | None = None
        self.latest_raw_at = float("-inf")
        self._capture_samples: list[tuple[int, int, int]] | None = None
        self._capture_target = 0
        self._capture_event: asyncio.Event | None = None
        self._capture_loop: asyncio.AbstractEventLoop | None = None
        self.mouse = mouse
        self.device: Serial | None = None
        self.reader: asyncio.Task[None] | None = None
        self.ble: BleakClient | None = None
        self.ble_preference: ExitStack | None = None
        self.ble_label: str | None = None
        self.lock = asyncio.Lock()
        self.frame: Frame | None = None
        self.last_received = float("-inf")
        self.last_token: int | None = None
        self.pending_token: int | None = None
        self.deadline = 0.0
        self.error: str | None = None
        # Calibration on the board: its last status, or None for firmware without uploads.
        self.board: BoardStatus | None = None
        self.board_reply: asyncio.Event | None = None
        self.board_sync: asyncio.Task[None] | None = None
        self.board_failed: tuple[int, float] | None = None

    def reset_frames(self) -> None:
        self.raw = None
        self.unified = False
        self.latest_raw = None
        self.latest_raw_at = float("-inf")
        self.frame = None
        self.last_received = float("-inf")
        self.last_token = None
        self.pending_token = None
        self.board = None
        self.board_failed = None

    @property
    def board_in_sync(self) -> bool:
        return self.board is not None and self.board.crc == self.profile.board_crc

    def board_status(self, status: BoardStatus) -> None:
        self.board = status
        if self.board_reply is not None:
            self.board_reply.set()
        self.schedule_board_sync()

    def schedule_board_sync(self) -> None:
        """Upload the selected profile when the board holds a different one."""
        if self.board is None or self.board_in_sync or (self.board_sync and not self.board_sync.done()):
            return
        if self.board_failed and self.board_failed[0] == self.profile.board_crc and time.monotonic() < self.board_failed[1]:
            return
        self.board_sync = asyncio.get_running_loop().create_task(self.sync_board())

    async def sync_board(self) -> None:
        profile = self.profile
        data = calibration_frame(profile.board_blob)
        device, client, before = self.device, self.ble, self.board
        reply = self.board_reply = asyncio.Event()
        try:
            async with self.lock:
                if device is not None and device is self.device:
                    await asyncio.to_thread(device.write, data)
                elif client is not None and client is self.ble:
                    for start in range(0, len(data), BLE_WRITE_BYTES):
                        chunk = data[start:start + BLE_WRITE_BYTES]
                        await asyncio.wait_for(client.write_gatt_char(BLE_CONTROL, chunk, response=True), 3)
                else:
                    return
            deadline = time.monotonic() + BOARD_REPLY_SECONDS
            while time.monotonic() < deadline:
                if client is not None:
                    status = parse_status_bytes(bytes(await asyncio.wait_for(client.read_gatt_char(BLE_STATUS), 2)))
                    if status is not None:
                        self.board = status
                    await asyncio.sleep(0.15)
                else:
                    reply.clear()
                    try:
                        await asyncio.wait_for(reply.wait(), max(0.05, deadline - time.monotonic()))
                    except TimeoutError:
                        break
                status = self.board
                if status is None or before is None or status.counter == before.counter:
                    continue
                if status.crc == profile.board_crc:
                    if status.result != "ok":
                        logger.warning("%s: board runs the calibration but could not save it (%s)", self.player, status.result)
                    self.board_failed = None
                    return
                logger.warning("%s: board refused the calibration upload (%s)", self.player, status.result)
                break
            else:
                logger.warning("%s: board did not confirm the calibration upload", self.player)
        except (BleakError, SerialException, OSError, TimeoutError) as error:
            logger.warning("%s: calibration upload failed: %s", self.player, error)
        finally:
            if self.board_reply is reply:
                self.board_reply = None
        self.board_failed = (profile.board_crc, time.monotonic() + BOARD_RETRY_SECONDS)

    async def read_board_status(self, client: BleakClient) -> None:
        if client.services.get_characteristic(BLE_STATUS) is None:
            return
        try:
            status = parse_status_bytes(bytes(await asyncio.wait_for(client.read_gatt_char(BLE_STATUS), 3)))
        except (BleakError, OSError, TimeoutError) as error:
            logger.warning("Could not read the MagPad calibration status: %s", error)
            return
        if status is not None and client is self.ble:
            self.board_status(status)

    async def connect(self, port: str) -> None:
        async with self.lock:
            if self.ble is not None:
                raise HTTPException(409, "請先中斷目前的手把連線。")
            if self.device is not None:
                if self.device.port == port:
                    return
                raise HTTPException(409, "請先中斷目前的手把連線。")
            if not any(item["device"] == port for item in await asyncio.to_thread(available_ports)):
                raise HTTPException(404, "找不到這個序列埠。")
            try:
                self.device = await asyncio.to_thread(Serial, port, 115200, timeout=0.05, write_timeout=0.5)
            except SerialException as error:
                raise HTTPException(409, f"無法開啟 {port}。請先關閉佔用序列埠的頁面或程式。") from error
            self.reset_frames()
            self.error = None
            self.mouse = False
            self.reader = asyncio.create_task(self.read(self.device))

    async def connect_ble(self, device: BLEDevice, label: str) -> None:
        async with self.lock:
            if self.device is not None or self.ble is not None:
                if self.ble is not None and self.ble.address == device.address:
                    return
                raise HTTPException(409, "請先中斷目前的手把連線。")
            client = BleakClient(device, disconnected_callback=self.ble_dropped)

            def on_frame(_characteristic: BleakGATTCharacteristic, data: bytearray) -> None:
                if client is self.ble:
                    frame = parse_ble_frame(data)
                    if frame is not None:
                        self.accept_frame(frame)

            try:
                await asyncio.wait_for(client.connect(), 12)
                self.reset_frames()
                self.error = None
                self.ble = client
                self.ble_label = label
                await asyncio.wait_for(client.start_notify(BLE_STREAM, on_frame), 6)
                self.ble_preference = await request_fast_ble(client.address)
                if self.ble is not client or not client.is_connected:
                    raise BleakError("MagPad disconnected during subscription")
                await self.read_board_status(client)
            except (BleakError, OSError, TimeoutError, asyncio.CancelledError) as error:
                self.detach_ble()
                self.reset_frames()
                await close_ble(client)
                if isinstance(error, asyncio.CancelledError):
                    raise
                logger.warning("MagPad BLE connection failed: %s", error)
                raise HTTPException(409, "無法讀取 MagPad 藍牙資料。請確認板子已燒錄 BLE 韌體並重新掃描。") from error
            self.mouse = False

    def detach_ble(self) -> BleakClient | None:
        client, self.ble = self.ble, None
        preference, self.ble_preference = self.ble_preference, None
        self.ble_label = None
        if preference is not None:
            try:
                preference.close()
            except OSError as error:
                logger.warning("Could not release the faster BLE connection preference: %s", error)
        return client

    def ble_dropped(self, client: BleakClient) -> None:
        if client is self.ble:
            self.detach_ble()
            self.reset_frames()
            self.error = "藍牙手把已中斷。請重新掃描並連線。"

    async def disconnect(self) -> None:
        async with self.lock:
            self.mouse = False
            client = self.detach_ble()
            self.device = None
            if self.reader is not None:
                await self.reader
                self.reader = None
            if client is not None:
                await close_ble(client)
            self.reset_frames()
            self.error = None

    async def read(self, device: Serial) -> None:
        tail = b""
        try:
            while device is self.device:
                chunk = await asyncio.to_thread(read_available, device)
                if device is not self.device:
                    break
                lines = (tail + chunk).split(b"\n")
                tail = lines.pop()
                if len(tail) > 128:
                    tail = b""
                for line in lines:
                    self.receive_usb_line(line)
        except (SerialException, OSError):
            self.error = "USB 手把已中斷。請重新選擇序列埠。"
        finally:
            try:
                await asyncio.to_thread(device.close)
            finally:
                if device is self.device:
                    self.device = None
                    self.reset_frames()

    def _record_raw_sample(self, sample: tuple[int, int, int]) -> None:
        self.latest_raw = sample
        self.latest_raw_at = time.monotonic()
        if self._capture_samples is not None:
            self._capture_samples.append(sample)
            if len(self._capture_samples) >= self._capture_target and self._capture_event is not None:
                if self._capture_loop is not None:
                    self._capture_loop.call_soon_threadsafe(self._capture_event.set)
                else:
                    self._capture_event.set()

    def receive_usb_line(self, line: bytes) -> None:
        if line.startswith(b"C,"):
            status = parse_status_line(line)
            if status is not None:
                self.board_status(status)
            return
        frame = parse_frame(line)
        if frame is not None:
            if frame.raw is None and self.raw is not None:
                self.reset_frames()
            self.accept_frame(frame)
            return

        reading = parse_raw_frame(line)
        if reading is None:
            return
        tick, sample = reading
        int_sample = (int(sample[0]), int(sample[1]), int(sample[2]))
        self._record_raw_sample(int_sample)
        if self.raw is None or self.unified or (self.raw.tick is not None and tick < self.raw.tick):
            self.reset_frames()
            self.raw = RawTracker()
        if tick != self.raw.tick:
            self.accept_frame(Frame(self.raw.token, *self.raw.update(tick, sample, self.profile), raw=int_sample, tick=tick))

    def select_profile(self, profile: CalibrationProfile) -> None:
        if self.profile is profile:
            return
        self.profile = profile
        self.board_failed = None
        if self.board is not None:
            self.schedule_board_sync()
        if self.raw is not None:
            self.raw.use_profile(profile)
            if self.raw.background is not None:
                state, x, y = self.raw.position(profile)
                token = self.frame.token if self.frame else self.raw.token
                self.frame = Frame(token, state, x, y, self.latest_raw)
            elif self.unified and not profile.matches_builtin:
                token = self.frame.token if self.frame else 0
                self.frame = Frame(token, 0, 0, 0, self.latest_raw)

    def accept_frame(self, frame: Frame) -> None:
        self.expire_measurement()
        self.last_received = time.monotonic()
        self.last_token = frame.token

        if frame.raw is not None and not (self.raw is not None and not self.unified and frame.tick == self.raw.tick):
            # Unified Live + Raw frame (USB or BLE)
            self.unified = True
            self._record_raw_sample(frame.raw)
            if self.raw is None or (frame.tick is not None and self.raw.tick is not None and frame.tick < self.raw.tick):
                self.raw = RawTracker()
            if frame.tick is None or frame.tick != self.raw.tick:
                tick_val = frame.tick if frame.tick is not None else int(time.monotonic() * 1000) & 0xFFFFFFFF
                host_state, host_x, host_y = self.raw.update(tick_val, frame.raw, self.profile)
                if not self.board_in_sync and (self.board is not None or not self.profile.matches_builtin):
                    if self.raw.background is not None or self.raw.measuring is not None:
                        frame = Frame(frame.token, host_state, host_x, host_y, frame.raw, frame.tick)
                    else:
                        frame = Frame(frame.token, 0, 0, 0, frame.raw, frame.tick)

        if self.pending_token is not None:
            if frame.token != self.pending_token:
                return
            self.pending_token = None
        self.frame = frame

    def expire_measurement(self) -> None:
        if self.pending_token is not None and time.monotonic() >= self.deadline:
            self.pending_token = None
            self.error = "背景測量未收到板子回應。"

    async def measure(self) -> None:
        async with self.lock:
            device = self.device
            client = self.ble
            if (device is None and client is None) or self.last_token is None or not self.snapshot()["fresh"]:
                raise HTTPException(409, "請先確認板子已送出資料。")
            if self.pending_token is not None or (self.frame is not None and self.frame.state == 1):
                raise HTTPException(409, "背景測量正在進行。")
            token = self.last_token % 255 + 1
            self.error = None
            self.pending_token = token
            self.deadline = time.monotonic() + 2
            try:
                if self.unified:
                    if self.raw is None:
                        self.raw = RawTracker()
                    self.raw.measure(token)
                if device is not None and self.raw is not None and not self.unified:
                    self.raw.measure(token)
                elif device is not None:
                    await asyncio.to_thread(device.write, bytes([token]))
                elif client is not None:
                    await asyncio.wait_for(client.write_gatt_char(BLE_CONTROL, bytes([token]), response=True), 2)
            except (BleakError, SerialException, OSError, TimeoutError) as error:
                self.pending_token = None
                raise HTTPException(409, "無法送出背景測量指令。") from error

    async def capture_samples(self, count: int = SAMPLES) -> dict[str, Any]:
        if count < 1 or count > 100:
            raise HTTPException(422, "取樣數需為 1 到 100 筆。")
        async with self.lock:
            snap = self.snapshot()
            if (self.device is None and self.ble is None) or not snap["fresh"]:
                raise HTTPException(409, "請先連接 MagPad 並確認正在接收資料。")
            if not snap["rawAvailable"]:
                raise HTTPException(409, "目前韌體沒有輸出原始 Bx/By/Bz 磁場。請燒錄最新版 live / live-ble 或 raw 韌體。")
            event = asyncio.Event()
            self._capture_samples = []
            self._capture_target = count
            self._capture_event = event
            self._capture_loop = asyncio.get_running_loop()
            try:
                await asyncio.wait_for(event.wait(), 2.5)
                samples = list(self._capture_samples[:count])
            except TimeoutError as error:
                raise HTTPException(504, "錄製原始磁場逾時，請確認手把連線穩定。") from error
            finally:
                self._capture_samples = None
                self._capture_target = 0
                self._capture_event = None
                self._capture_loop = None

        mean = [round(v, 1) for v in mean_field(samples)]
        saturated = any(abs(v) >= NEAR_LIMIT_MG for v in mean)
        return {"count": len(samples), "mean": mean, "saturated": saturated}

    def calibration_location(self) -> str | None:
        """Where positions are computed: 'board', 'syncing' (upload in progress) or 'host'."""
        if self.device is None and self.ble is None:
            return None
        if self.board_in_sync:
            return "board"
        if self.board is not None:
            return "syncing" if self.board_sync is not None and not self.board_sync.done() else "host"
        if self.unified and self.profile.matches_builtin:
            return "board"
        return "host"

    @property
    def port(self) -> str | None:
        return self.device.port if self.device else self.ble.address if self.ble else None

    def snapshot(self) -> ControllerState:
        self.expire_measurement()
        frame = self.frame
        state = frame.state if frame else 0
        fresh = time.monotonic() - self.last_received < 0.35
        calibrating = self.pending_token is not None or state == 1
        raw_fresh = self.latest_raw is not None and (time.monotonic() - self.latest_raw_at) < 0.5
        raw_vals = self.latest_raw if raw_fresh and self.latest_raw is not None else None
        hover = self.raw.hover if self.raw is not None else None
        return {
            "version": 1,
            "player": self.player,
            "port": self.port,
            "transport": "usb" if self.device else "ble" if self.ble else "mouse" if self.mouse else None,
            "firmwareMode": "unified" if self.unified else "raw" if self.raw is not None else "live" if frame is not None else None,
            "rawAvailable": raw_fresh,
            "rawBx": raw_vals[0] if raw_vals is not None else None,
            "rawBy": raw_vals[1] if raw_vals is not None else None,
            "rawBz": raw_vals[2] if raw_vals is not None else None,
            "profileId": self.profile.id,
            "profileFlipped": self.profile.flipped,
            "profileInterpolation": self.profile.interpolation,
            "profileDipole": self.profile.dipole.describe() if self.profile.dipole else None,
            "profileHover": self.profile.hover,
            "profileHoverModel": self.profile.surface.model.describe() if self.profile.surface else None,
            "label": self.device.port if self.device else self.ble_label,
            "state": state,
            "hasFrame": self.last_token is not None,
            "fresh": fresh,
            "tracking": fresh and state in (3, LIFTED) and not calibrating,
            "lifted": fresh and state == LIFTED and not calibrating,
            # While lifted, x and y stay at the spot the magnet left. This is where it is now, when known.
            "hover": {"x": round(hover[0], 2), "y": round(hover[1], 2), "height": round(hover[2], 1)}
            if hover is not None and fresh and state == LIFTED and not calibrating else None,
            "lift": round(self.raw.lift, 3) if self.raw is not None and self.raw.lift is not None else None,
            "liftThreshold": self.profile.lift_on,
            "calibrationOn": self.calibration_location(),
            "boardCalibration": {"size": self.board.size, "source": self.board.source, "result": self.board.result,
                                 "inSync": self.board_in_sync} if self.board is not None else None,
            "calibrating": calibrating,
            "x": frame.x if frame else 0,
            "y": frame.y if frame else 0,
            "error": self.error,
        }


class PortSelection(BaseModel):
    port: str


class BleSelection(BaseModel):
    address: str


class InputSelection(BaseModel):
    transport: Transport
    device: str | None = None


class NewCalibration(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    csv: str = Field(min_length=1, max_length=262144)


class CalibrationSelection(BaseModel):
    profileId: str = Field(min_length=1, max_length=40)


class CalibrationOrientation(BaseModel):
    flipped: bool


class CalibrationInterpolation(BaseModel):
    interpolation: Literal["mesh", "dipole"]


class CalibrationHover(BaseModel):
    hover: bool


class GridPointInput(BaseModel):
    x: float
    y: float
    raw: tuple[float, float, float]


class GridCalibrationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=50)
    flipped: bool | None = None
    background: tuple[float, float, float] | None = None
    points: list[GridPointInput] | None = None
    usePass2Bg: bool = False
    validationBackground: tuple[float, float, float] | None = None
    validationPoints: list[GridPointInput] | None = None
    clearValidation: bool = False


class NewGridCalibration(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    flipped: bool = False
    interpolation: Literal["mesh", "dipole"] = "mesh"
    background: tuple[float, float, float]
    points: list[GridPointInput]
    validationBackground: tuple[float, float, float] | None = None
    validationPoints: list[GridPointInput] | None = None


class EvaluateValidationRequest(BaseModel):
    background: tuple[float, float, float]
    points: list[GridPointInput]
    validationBackground: tuple[float, float, float]
    validationPoints: list[GridPointInput]
    interpolation: Literal["mesh", "dipole"] = "mesh"


class CaptureRequest(BaseModel):
    count: int = Field(default=SAMPLES, ge=1, le=100)


class ArcadeLobby:
    def __init__(self, calibrations: CalibrationLibrary) -> None:
        self.calibrations = calibrations
        self.players: dict[Player, ArcadeController] = {
            "P1": ArcadeController("P1", calibrations.selected("P1"), mouse=True),
            "P2": ArcadeController("P2", calibrations.selected("P2")),
            "P3": ArcadeController("P3", calibrations.selected("P3")),
        }
        self.discovered: dict[str, tuple[BLEDevice, str]] = {}
        self.lock = asyncio.Lock()
        self.scan_lock = asyncio.Lock()

    def snapshot(self) -> LobbyState:
        players = [player.snapshot() for player in self.players.values()]
        return {**players[0], "players": players}

    async def scan_ble(self) -> list[dict[str, str]]:
        async with self.scan_lock:
            try:
                results = await asyncio.wait_for(BleakScanner.discover(timeout=4, return_adv=True), 10)
            except (BleakError, OSError, TimeoutError) as error:
                logger.warning("MagPad BLE scan failed: %s", error)
                raise HTTPException(503, "無法掃描藍牙。請確認電腦的藍牙已開啟。") from error

            found = []
            for device, advertisement in results.values():
                name = advertisement.local_name or device.name or ""
                if name.casefold() == "magpad" or BLE_SERVICE in advertisement.service_uuids:
                    label = name or "MagPad"
                    self.discovered[device.address.casefold()] = (device, label)
                    found.append({"address": device.address, "label": label})
            return found

    async def connect(self, player: Player, transport: Transport, device: str | None) -> None:
        async with self.lock:
            seat = self.players[player]
            if transport == "mouse":
                if seat.port:
                    raise HTTPException(409, "請先中斷目前的手把連線。")
                for other in self.players.values():
                    other.mouse = other is seat
                seat.error = None
                return
            if not device:
                raise HTTPException(422, "請先選擇手把。")
            key = device.casefold()
            for other in self.players.values():
                if other is not seat and other.port and other.port.casefold() == key:
                    raise HTTPException(409, f"這個手把已分配給 {other.player}。")
            if transport == "usb":
                await seat.connect(device)
            else:
                found = self.discovered.get(key)
                if found is None:
                    raise HTTPException(404, "請先掃描並選擇 MagPad 藍牙手把。")
                await seat.connect_ble(*found)

    async def disconnect(self, player: Player) -> None:
        async with self.lock:
            await self.players[player].disconnect()


lobby = ArcadeLobby(CalibrationLibrary(ROOT / ".magpad" / "calibrations.json", ROOT / "calibration" / "grid-5x5-run1.csv"))


@asynccontextmanager
async def lifespan(_application: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        await asyncio.gather(*(player.disconnect() for player in lobby.players.values()))


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


@app.middleware("http")
async def add_no_cache_header(
    request: Request, call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    response = await call_next(request)
    if request.url.path.endswith(("/", ".html", ".css", ".js")):
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


def is_local_origin(headers: dict[str, str]) -> bool:
    origin = headers.get("origin")
    return origin is None or origin == f"http://{headers.get('host')}"


def require_local_origin(request: Request) -> None:
    if not is_local_origin(dict(request.headers)):
        raise HTTPException(403, "請從本機 MagPad 首頁操作。")


@app.get("/api/controller")
async def controller_state() -> LobbyState:
    return lobby.snapshot()


@app.get("/api/ports")
async def get_ports() -> list[dict[str, Any]]:
    return await asyncio.to_thread(available_ports)


@app.get("/api/calibrations")
async def get_calibrations() -> list[dict[str, Any]]:
    return [profile.summary() for profile in lobby.calibrations.profiles.values()]


@app.get("/api/calibrations/layout")
async def calibration_layout(
    size: int = Query(ge=MIN_GRID_SIZE, le=MAX_GRID_SIZE),
    halfRange: float = Query(PLAY_HALF_RANGE_MM, ge=1, le=100),  # noqa: N803 (query name used by the page)
) -> dict[str, Any]:
    """Grid coordinates for a new N×N recording, computed here so the page and the CSV always agree."""
    return {**Grid.regular(size, halfRange).describe(), "playHalfRange": PLAY_HALF_RANGE_MM}


@app.post("/api/calibrations", status_code=201)
async def add_calibration(request: Request, calibration: NewCalibration) -> dict[str, Any]:
    require_local_origin(request)
    async with lobby.lock:
        try:
            return lobby.calibrations.add(calibration.name, calibration.csv).summary()
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        except OSError as error:
            logger.error("Could not save calibration: %s", error)
            raise HTTPException(500, "無法儲存校正檔。") from error


@app.post("/api/players/{player}/calibration")
async def select_calibration(request: Request, player: Player, selection: CalibrationSelection) -> dict[str, Any]:
    require_local_origin(request)
    async with lobby.lock:
        try:
            profile = lobby.calibrations.select(player, selection.profileId)
        except KeyError as error:
            raise HTTPException(404, "找不到這個校正檔。") from error
        except OSError as error:
            logger.error("Could not save calibration selection: %s", error)
            raise HTTPException(500, "無法儲存校正檔選擇。") from error
        lobby.players[player].select_profile(profile)
        return profile.summary()


@app.post("/api/calibrations/{profile_id}/orientation")
async def set_calibration_orientation(
    request: Request, profile_id: str, orientation: CalibrationOrientation,
) -> dict[str, Any]:
    require_local_origin(request)
    async with lobby.lock:
        try:
            profile = lobby.calibrations.set_orientation(profile_id, orientation.flipped)
        except KeyError as error:
            raise HTTPException(404, "找不到這個校正檔。") from error
        except OSError as error:
            logger.error("Could not save calibration orientation: %s", error)
            raise HTTPException(500, "無法儲存翻面設定。") from error
        for seat in lobby.players.values():
            if seat.profile.id == profile_id:
                seat.select_profile(profile)
        return profile.summary()


@app.post("/api/calibrations/{profile_id}/interpolation")
async def set_calibration_interpolation(
    request: Request, profile_id: str, body: CalibrationInterpolation,
) -> dict[str, Any]:
    require_local_origin(request)
    async with lobby.lock:
        try:
            profile = lobby.calibrations.set_interpolation(profile_id, body.interpolation)
        except KeyError as error:
            raise HTTPException(404, "找不到這個校正檔。") from error
        except OSError as error:
            logger.error("Could not save calibration interpolation: %s", error)
            raise HTTPException(500, "無法儲存內插方式。") from error
        for seat in lobby.players.values():
            if seat.profile.id == profile_id:
                seat.select_profile(profile)
        return profile.summary()


@app.post("/api/calibrations/{profile_id}/hover")
async def set_calibration_hover(request: Request, profile_id: str, body: CalibrationHover) -> dict[str, Any]:
    require_local_origin(request)
    async with lobby.lock:
        try:
            profile = lobby.calibrations.set_hover(profile_id, body.hover)
        except KeyError as error:
            raise HTTPException(404, "找不到這個校正檔。") from error
        except OSError as error:
            logger.error("Could not save calibration hover setting: %s", error)
            raise HTTPException(500, "無法儲存懸空定位設定。") from error
        for seat in lobby.players.values():
            if seat.profile.id == profile_id:
                seat.select_profile(profile)
        return profile.summary()


@app.post("/api/calibrations/evaluate")
async def evaluate_calibration_validation(request: Request, body: EvaluateValidationRequest) -> dict[str, Any]:
    require_local_origin(request)
    cal_points: dict[GridPoint, MagField] = {(float(p.x), float(p.y)): p.raw for p in body.points}
    val_points: dict[GridPoint, MagField] = {(float(p.x), float(p.y)): p.raw for p in body.validationPoints}
    try:
        return evaluate_grid_validation(body.background, cal_points, body.validationBackground, val_points,
                                        body.interpolation)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/api/calibrations/grid", status_code=201)
async def add_grid_calibration(request: Request, body: NewGridCalibration) -> dict[str, Any]:
    require_local_origin(request)
    points: dict[GridPoint, MagField] = {(float(p.x), float(p.y)): p.raw for p in body.points}
    val_points: dict[GridPoint, MagField] | None = (
        {(float(p.x), float(p.y)): p.raw for p in body.validationPoints}
        if body.validationPoints is not None
        else None
    )
    async with lobby.lock:
        try:
            profile = lobby.calibrations.add_from_grid(
                body.name,
                body.background,
                points,
                flipped=body.flipped,
                val_background=body.validationBackground,
                val_points=val_points,
                interpolation=body.interpolation,
            )
            return lobby.calibrations.get_detail(profile.id)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        except OSError as error:
            logger.error("Could not save grid calibration: %s", error)
            raise HTTPException(500, "無法儲存校正檔。") from error


@app.get("/api/calibrations/{profile_id}")
async def get_calibration_detail(profile_id: str) -> dict[str, Any]:
    try:
        return lobby.calibrations.get_detail(profile_id)
    except KeyError as error:
        raise HTTPException(404, "找不到這個校正檔。") from error


@app.put("/api/calibrations/{profile_id}")
async def update_calibration(
    request: Request, profile_id: str, body: GridCalibrationUpdate,
) -> dict[str, Any]:
    require_local_origin(request)
    points: dict[GridPoint, MagField] | None = (
        {(float(p.x), float(p.y)): p.raw for p in body.points}
        if body.points is not None
        else None
    )
    val_points: dict[GridPoint, MagField] | None = (
        {(float(p.x), float(p.y)): p.raw for p in body.validationPoints}
        if body.validationPoints is not None
        else None
    )
    async with lobby.lock:
        try:
            profile = lobby.calibrations.update(
                profile_id,
                name=body.name,
                flipped=body.flipped,
                background=body.background,
                points=points,
                use_pass2_bg=body.usePass2Bg,
                val_background=body.validationBackground,
                val_points=val_points,
                clear_validation=body.clearValidation,
            )
            detail = lobby.calibrations.get_detail(profile.id)
        except KeyError as error:
            raise HTTPException(404, "找不到這個校正檔。") from error
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        except OSError as error:
            logger.error("Could not update calibration: %s", error)
            raise HTTPException(500, "無法更新校正檔。") from error
        for seat in lobby.players.values():
            if seat.profile.id == profile_id:
                seat.select_profile(profile)
        return detail


@app.delete("/api/calibrations/{profile_id}")
async def delete_calibration(request: Request, profile_id: str) -> dict[str, list[str]]:
    require_local_origin(request)
    async with lobby.lock:
        try:
            affected = lobby.calibrations.delete(profile_id)
        except KeyError as error:
            raise HTTPException(404, "找不到這個校正檔。") from error
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        except OSError as error:
            logger.error("Could not delete calibration: %s", error)
            raise HTTPException(500, "無法刪除校正檔。") from error
        for player in affected:
            lobby.players[player].select_profile(lobby.calibrations.selected(player))
        return {"affectedPlayers": affected}


@app.post("/api/players/{player}/capture")
async def capture_player_samples(
    request: Request, player: Player, body: CaptureRequest | None = None,
) -> dict[str, Any]:
    require_local_origin(request)
    count = body.count if body is not None else SAMPLES
    return await lobby.players[player].capture_samples(count)

@app.post("/api/controller/connect")
async def connect(request: Request, selection: PortSelection) -> None:
    require_local_origin(request)
    await lobby.connect("P1", "usb", selection.port)


@app.post("/api/ble/scan")
async def scan_ble(request: Request) -> list[dict[str, str]]:
    require_local_origin(request)
    return await lobby.scan_ble()


@app.post("/api/ble/connect")
async def connect_ble(request: Request, selection: BleSelection) -> None:
    require_local_origin(request)
    await lobby.connect("P1", "ble", selection.address)


@app.post("/api/controller/disconnect")
async def disconnect(request: Request) -> None:
    require_local_origin(request)
    await lobby.disconnect("P1")


@app.post("/api/controller/measure")
async def measure(request: Request) -> None:
    require_local_origin(request)
    await lobby.players["P1"].measure()


@app.post("/api/players/{player}/connect")
async def connect_player(request: Request, player: Player, selection: InputSelection) -> None:
    require_local_origin(request)
    await lobby.connect(player, selection.transport, selection.device)


@app.post("/api/players/{player}/disconnect")
async def disconnect_player(request: Request, player: Player) -> None:
    require_local_origin(request)
    await lobby.disconnect(player)


@app.post("/api/players/{player}/measure")
async def measure_player(request: Request, player: Player) -> None:
    require_local_origin(request)
    await lobby.players[player].measure()


@app.websocket("/api/controller/stream")
async def controller_stream(socket: WebSocket) -> None:
    if not is_local_origin(dict(socket.headers)):
        await socket.close(code=1008)
        return
    await socket.accept()
    try:
        while socket.client_state == WebSocketState.CONNECTED:
            await socket.send_json(lobby.snapshot())
            # Windows' asyncio clock can wake early at intervals shorter than its resolution.
            await asyncio.to_thread(time.sleep, 1 / BOARD_SAMPLE_HZ)
    except (WebSocketDisconnect, RuntimeError, OSError):
        return


app.mount("/", StaticFiles(directory=Path(__file__).resolve().parent / "experiments", html=True), name="arcade")
