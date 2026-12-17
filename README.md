# MagPad user guide

Run the commands below from this directory (`main`). Connect the board through its ST-LINK USB connector. The examples use `/dev/ttyACM0`. Close the viewer before starting another program that reads the same port.

## Daily use

With the USB live firmware installed, start the trace viewer:

```sh
./live_trace.py --board
```

Move the magnet well away, click **Measure background**, and keep it away until the GUI says **Background measured**. Slide it across the grid at the same height and orientation used for calibration. The dot is the STM32’s estimated position in millimeters. **Clear trail** erases the path and keeps the current background.

## Local MagPad Arcade

Run the local arcade host from the repository root on Windows.

```powershell
py -m pip install -r requirements-arcade.txt
py -m uvicorn arcade_host:app --host 127.0.0.1 --port 8766 --ws websockets-sansio
```

Open [MagPad Arcade](http://127.0.0.1:8766/). Assign an input to **P1**, **P2**, or **P3** in the lobby. Each MagPad needs its own board. P1 starts with the mouse.

- **使用滑鼠** assigns the mouse and arrow keys to one player. Assigning the mouse to another player moves it to that slot.
- **USB** uses the ST-LINK virtual COM port. Close any other serial reader before connecting.
- **藍牙 BLE** uses the Windows PC's Bluetooth adapter directly. Run the [BLE firmware](firmware/README.md#trace-over-ble), turn on Bluetooth in Windows, choose **藍牙 BLE**, click **掃描**, select **MagPad**, and click **連接手把**. On Windows 11, Arcade requests a shorter connection interval while the controller is connected.

Move the magnet away before measuring background, then return it to the pad. Each player's cursor has a colored label. Move a cursor near a side of the game shelf to scroll. Move the magnet, then hold the cursor over a game or menu link to select it. The host keeps connections open across pages, and a game can start or resume from any tracked position.

Brick Rink takes the first two assigned players in P1, P2, P3 order. With one player assigned, the CPU takes the second side. Move your magnet or mouse to position your striker.

**River Run** uses the controller or mouse that selects **Launch boat**. The same player keeps control if the race is paused and resumed. Move left or right to steer and up or down to control speed.

![River Run gameplay showing the boat dodging rocks and passing under the timber bridge](experiments/river-run/gameplay.gif)

**Core Defense** is a cooperative survival game for one to three assigned players. Each player uses their assigned mouse or MagPad to choose their own role before the round. Move the mouse or MagPad magnet to steer. The shield soldier bashes enemies and reflects shots from the front. The gunner fires in the direction they face every 0.45 seconds. The assassin dashes in the direction they face every 1.5 seconds, then stays where they land. During the dash, they are immune to damage, damage crossed enemies, and heal crossed teammates. Every fifth wave brings a boss. The standalone game page also supports the mouse and arrow keys.

**Lantern Maze** is a first-person 3D tag game for one to three players. The ghost has 60 seconds to catch every runner by getting close and facing them. Solo play supplies a computer runner. Players share a split screen in multiplayer, and the ghost can be changed before starting. Move the MagPad magnet left or right to turn and forward or back to walk. Small sideways movements turn slowly, and returning to center stops the turn. With the mouse assigned, hold and drag or use the arrow keys or WASD. Step on mint plates to speed up and amber plates to slow down.

**Mag Curling** is a 3D turn-based curling game for one to three players (solo play faces a computer opponent). On your turn, move your assigned MagPad magnet or mouse into the lower launch zone to grip the stone, then push forward across the hog line to launch with your push speed and angle. While the stone glides slowly down the ice, scrub left and right rapidly to sweep and extend distance, or sweep slightly to the left or right of center to curl its trajectory. A corner mini-map shows live house distances. Each match runs three ends (with sudden-death draw to the button on ties); the standalone page also supports mouse and keyboard (`Arrow`/`WASD` + `Space`).

**Arcane Rampart** is a first-person wizard tower defence for the first assigned player. You stand on top of the castle wall and the pad is a map of the battlefield below: slide the magnet left or right to aim across the field and push it away from you to aim farther out. Your staff casts by itself every two seconds at the spot you are aiming at. Slaying monsters earns experience, and each level offers three cards to choose from: a new spell, a stronger rank of one you know, or an upgrade to your basic attack or the gate. Hold the pointer over a card to take it. Spells cast themselves when their cooldown ends; aimed ones wait until a monster is in range of your aim. A dragon arrives on wave 5 and a giant on wave 10. See the [game guide](experiments/arcane-rampart/README.md) for the spells and the boss fight.

The Controller page shows the selected player's live coordinates and (when connected with unified or raw firmware) live raw magnetic field (`Bx`, `By`, `Bz` in mG). The motion smoothing switch and 50–200% sensitivity slider apply to MagPad input in menus and games. The browser remembers both settings. Sensitivity defaults to 100%, and adjusting it keeps the center and edges of the calibrated area reachable.

Both the unified **Live** (`live.elf` / `live-ble.elf`) and legacy raw (`magnetometer_test.elf`) firmware work with Arcade's calibration profiles without reflashing: USB frames include raw `Bx/By/Bz`, and BLE notifications pack both estimated position and raw `Bx/By/Bz` in the 20-byte ATT payload. On `/controller/`'s unified workbench, **定位校正檔** and the view tabs (**即時追蹤** / **5×5 校正** / **4×4 驗證**) are always accessible even before connecting a MagPad controller so you can inspect profiles, view 4×4 error readouts and vectors, manually adjust coordinates, or import/export CSV files anytime. When a live raw/unified controller connects, live `Bx/By/Bz` telemetry appears and 20-sample live capture buttons enable automatically. Switch to **5×5 校正** or **4×4 驗證** to interact directly with the 25 calibration nodes or 16 held-out validation points (`±22.5, ±7.5 mm`) plotted over the pad grid, fix high pass-1 background noise in one click, capture or edit individual points with auto-advance, record new grids, or clear validation data. The host saves named profiles and each player's selection locally.

Use **磁鐵翻面** for a profile when the magnet faces the sensor with the opposite polarity from the one used at the calibration marks. Arcade reverses the background-corrected field before estimating position and saves the toggle with that profile.

### Standalone browser controller setup

Serve `experiments` with `python3 -m http.server 8765 --bind 127.0.0.1 --directory experiments`, then open [Controller setup](http://127.0.0.1:8765/controller/) in desktop Chrome. Connect to the ST-LINK serial port to see the board's estimated X and Y in millimeters. Use the background button with the magnet away from the pad. Disconnect before opening the serial port in a game.

## When the position looks wrong

1. **Remeasure the background first.** Move the magnet away and click **Measure background** again. The board replaces its baseline with the average of 20 fresh readings. This takes about a quarter second at 80 Hz and requires no reflash. Then check the center and a marked point near an edge.
2. **Check the physical setup.** Align the grid origin over the magnetometer and check the spacer height, magnet face, and board orientation. Restoring the original geometry lets you keep using its calibration.
3. **Recalibrate the grid** if you changed the magnet or mounting geometry, or the error persists at known points. The background is a single three-axis offset in RAM. The grid is a map of field readings to positions stored in firmware flash. Updating that map uses the workflow below.

## Record and install a new grid

**1. Use unified Live firmware (recommended) or flash the raw sensor firmware.** With the unified `live` / `live-ble` firmware already installed, you can record and validate 5×5 + 4×4 grids directly in `/controller/` or via `grid_check.py` without reflashing. If you still want the standalone `raw` image (`firmware/build/magnetometer_test.elf`), close the GUI and run:

```sh
./firmware/build.sh raw
./firmware/flash.sh raw
```

The build produces `firmware/build/magnetometer_test.elf`. On Windows, you can open that file in STM32CubeProgrammer and download it over ST-LINK.

**2. Capture and validate.** Mark −30, −15, 0, +15, and +30 mm on both axes. Keep the board fixed and the magnet in its slider. Use a fresh CSV filename for each run.

```sh
python3 grid_check.py --grid 5 --estimator mesh /dev/ttyACM0 calibration/grid-5x5-my-capture.csv
```

On Windows PowerShell, close the viewer or disconnect the USB controller in Arcade to release its ST-LINK port. Use the board's COM port and a new output filename.

```powershell
py -m pip install pyserial
py grid_check.py --grid 5 --estimator mesh COM5 calibration\grid-5x5-my-capture.csv
```

Follow the printed coordinates through 25 calibration marks, then 16 cell centers for an independent accuracy check. The project targets are median error below 5 mm and 90th-percentile error below 10 mm. If a range warning leads you to change the magnet or spacer, start a fresh run so every point uses the same geometry.

**3. Use the new map.** For quick switching in Arcade, close the grid recorder, then connect the raw USB controller and import the CSV on the Controller page. To install the map in the MagPad Live firmware instead, use the same CSV filename you recorded above.

The recorded CSVs are also available to import from this repository.

- `calibration/grid-5x5-new.csv` — 雙層小磁鐵_紅色盒子
- `calibration/grid-5x5-new-2.csv` — 大磁鐵_紅色盒子

```sh
export MAGPAD_CALIBRATION="$PWD/calibration/grid-5x5-my-capture.csv"
./firmware/build.sh && ./firmware/flash.sh live
./live_trace.py --board
```

Measure the background once more after flashing. The new map stays on the board across power cycles. In a new shell, set `MAGPAD_CALIBRATION` again before future builds to keep using this CSV. The build default is `calibration/grid-5x5-run1.csv`.

## Compare mesh and KNN accuracy

Run both estimators offline on the same 5×5 capture. Use the bundled run below or substitute your new CSV.

```sh
python3 compare_estimators.py calibration/grid-5x5-run1.csv
```

The first comparison uses all 25 calibration marks and scores the separately recorded cell centers. The bundled run contains one of the 16 centers. The second comparison uses just nine calibration marks and tests the other 16 marks from the same pass. Each error is the distance in millimeters between a marked location and the estimate from its mean background-corrected field.

## File reference

| File | What it does |
| --- | --- |
| [live_trace.py](live_trace.py) | Displays the trace. Use `--board` for live USB firmware or `--ble ADDRESS` for BLE firmware. Running without either option uses raw firmware and estimates on the PC. |
| [live_field.py](live_field.py) | Shows raw Bx, By, and Bz with the sensor-test firmware. Use it to check magnet orientation and range. |
| [grid_check.py](grid_check.py) | Records labeled raw samples. The default 3×3 test checks repeatability. `--grid 5` records a calibration map and measures position error at cell centers. |
| [field_mesh.py](field_mesh.py) | Python reference implementation of the mesh estimator. The on-board C implementation is in [estimator.c](firmware/estimator.c). |
| [magpad_serial.py](magpad_serial.py), [magpad_ble.py](magpad_ble.py) | USB serial and Bluetooth helpers used by the PC tools. |
| [calibration/](calibration/) | Recorded calibration CSVs. [grid-5x5-run1.csv](calibration/grid-5x5-run1.csv) is the original 5×5 map used by the default build. `grid-30mm-run1.csv` is an earlier 3×3 feasibility run. |
| [firmware guide](firmware/README.md) | Build and flash commands, USB and BLE setup, benchmark timing, and wire formats. |
| [firmware plan](firmware-plan.md) | Design of the Acquire, Estimate, Filter, and Comms threads. |
