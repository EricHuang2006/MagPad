# MagPad user guide

MagPad tracks a magnet sliding over a pad above an STM32L475 board, using the board's LIS3MDL magnetometer, and uses the position to control games. This guide covers the PC side. Build, flash and wire-format details are in the [firmware guide](firmware/README.md).

**Video:** [MagPad on YouTube](https://www.youtube.com/watch?v=M-3jxor4IAM)

Run the commands below from this directory (`main`). Connect the board through its ST-LINK USB connector. The examples use `/dev/ttyACM0` on Linux and `COM5` on Windows. Only one program can use the board's port at a time, so close the viewer or disconnect it in Arcade before starting another tool.

## Which firmware to flash

| Image | Flash with | What it sends | Use it for |
| --- | --- | --- | --- |
| Live (USB) | `./firmware/flash.sh live` | Position estimated on the board with the selected calibration, plus raw `Bx`, `By`, `Bz` | Arcade, calibration, `live_trace.py --board`, `grid_check.py`. The normal choice. |
| Live (BLE) | `./firmware/flash.sh live-ble` | The same, over USB and Bluetooth | Playing without a cable |
| Raw | `./firmware/flash.sh raw` | Raw `Bx`, `By`, `Bz` only | `live_field.py`, and `live_trace.py` without `--board` |
| Benchmark | `./firmware/flash.sh benchmark` | Estimator timing report | `firmware/measure.py` (which can also time the Live USB stream) |

Build all images with `./firmware/build.sh` first. The BLE image also needs ST's BLE library; see the [firmware guide](firmware/README.md).

## Launch MagPad Arcade

Arcade is the main interface: a game lobby, the live trace, and the calibration workbench, served by a small local Python host.

**Windows**

```powershell
py -m pip install -r requirements-arcade.txt
py -m uvicorn arcade_host:app --host 127.0.0.1 --port 8766 --ws websockets-sansio
```

**Linux (NixOS)**

```sh
nix-shell -p "python3.withPackages (ps: [ ps.fastapi ps.uvicorn ps.bleak ps.pyserial ps.websockets ])" \
  --run "python3 -m uvicorn arcade_host:app --host 127.0.0.1 --port 8766 --ws websockets-sansio"
```

On other Linux systems, install `requirements-arcade.txt` into a virtual environment and run the same `uvicorn` command.

Then open [http://127.0.0.1:8766/](http://127.0.0.1:8766/) in a desktop browser. Use `127.0.0.1` or `localhost`: the host refuses other addresses. Stop it with Ctrl+C.

### Players and inputs

Assign an input to **P1**, **P2**, or **P3** in the lobby. Each MagPad needs its own board. P1 starts with the mouse.

- **使用滑鼠** assigns the mouse and arrow keys to one player. Assigning the mouse to another player moves it to that slot.
- **USB** uses the ST-LINK virtual COM port. Close any other serial reader before connecting.
- **藍牙 BLE** uses the PC's Bluetooth adapter directly. Flash the BLE firmware, turn on Bluetooth, choose **藍牙 BLE**, click **掃描**, select **MagPad**, and click **連接手把**. On Windows 11, Arcade requests a shorter connection interval while the controller is connected.

Move the magnet away before measuring background, then return it to the pad. Each player's cursor has a colored label. Move a cursor near a side of the game shelf to scroll. Hold the cursor over a game or menu link to select it. The host keeps connections open across pages, and a game can start or resume from any tracked position.

### Controller page: live trace and calibration

Open **手把** from the lobby, or go to [http://127.0.0.1:8766/controller/](http://127.0.0.1:8766/controller/). The page has three views.

- **即時追蹤 (live trace)** shows the selected player's position on the pad grid. Under the coordinates, **定位運算** says whether the STM32 or the PC is computing the position, and **離板指標** shows the live lift reading against the profile's threshold (see below). Turn on **顯示軌跡** to draw a trail and choose how long it stays with **保留**. With Live or raw firmware connected, the page also shows the raw field (`Bx`, `By`, `Bz` in mG). Click **測量背景** with the magnet away to measure the background. The motion smoothing switch and the 50–200% sensitivity slider apply to MagPad input in menus and games, and the browser remembers both. Sensitivity defaults to 100%, and adjusting it keeps the center and edges of the calibrated area reachable.
- **N×N 校正 (calibration)** plots the calibration points of the profile's grid over the pad. Capture each point live (20 samples, moving to the next point automatically), re-capture or edit single points, record a whole new grid, or, if the first background reading was noisy, switch to the second pass's background in one click.
- **驗證 (validation)** plots the held-out test points at the center of each grid cell (16 for a 5×5 grid, 49 for 8×8), with each point's error and an arrow from the true position to the estimate. You can also clear the validation data.

Calibrations are saved as named profiles under **定位校正檔**. You can import and export CSV files and choose a profile per player. Profiles work with both Live and raw firmware, over USB or BLE, without reflashing, because both send the raw field. The views and profiles are available before a controller connects; capture buttons enable once one does. The host saves profiles and each player's selection in `.magpad/`.

Use **磁鐵翻面** for a profile when the magnet faces the sensor with the opposite polarity from the one used at the calibration marks. Arcade reverses the background-corrected field before estimating position and saves the toggle with that profile.

Turn on **偶極模型內插** for a profile to estimate positions between its marks with a model of the magnet, instead of straight lines between the marks. Recording a grid is unchanged. Arcade fits a point dipole to the recorded marks: the magnet's height, where the sensor sits under the grid, the magnet's strength and tilt, and how the sensor is turned. It interpolates what the model misses at each mark, then samples the result on a 12×12 grid over the same area. Positions on the PC and on the board both come from that grid, and so do the test-point errors and the lift threshold. Under the switch, the page shows where the fit puts the sensor, the magnet's height, and how far the model is from the marks. If the marks are more than 15% away from any dipole, the page says so and the profile keeps using its recorded marks. The setting is saved with the profile and is off by default.

On the recorded 8×8 capture, a calibration from every other mark (4×4) places the skipped marks with a median error of 1.0 mm from the marks alone and 0.5 mm through the model. It does not help with placing the magnet differently from one pass to the next. The model also knows where the sensor's Z axis reaches the end of its ±4 G range, which happens at the marks nearest the sensor in two of the recorded captures.

### Where the position is computed

With current Live firmware (USB or BLE), Arcade uploads the selected profile to the board, and the STM32 estimates the position with it. The board keeps the upload in flash, so it survives power cycles and is still there for `live_trace.py --board`. Arcade checks once a second which calibration the board holds and uploads again only when the player's profile, its 磁鐵翻面 or 偶極模型內插 setting, or its points change. A 5×5 upload is under 200 bytes and an 8×8 is 424. With 偶極模型內插 on, every upload is a 12×12 grid of 920 bytes.

Until the board confirms the upload, and whenever the board cannot take it, Arcade computes the position on the PC from the raw field instead. This also applies with the raw firmware and with Live firmware built before this feature. The Controller page shows which one is in use.

### Lifting the magnet

The board reports a magnet lifted off the pad as its own state (**磁鐵已抬起**). While lifted, the reported position stays where the magnet was last clearly on the pad, instead of drifting with the weaker field. Menus stop counting a hover while the magnet is lifted.

Detection compares each reading with the calibrated surface. The lift reading is how far the reading lies from that surface, as a fraction of the field strength. On the pad it stays low; lifting the magnet raises it. A profile with recorded test points gets a threshold just above its own test points' readings (between 0.10 and 0.60). Without test points the threshold is 0.25. Recording the test points of a calibration therefore makes lift detection more sensitive. In simulation at the platform's height, 0.25 corresponds to roughly a 7 mm lift. A noisy calibration can only detect larger lifts. Moving the magnet past the edge of the calibrated area also counts as lifted.

Turn on **懸空定位** for a profile to also estimate where a lifted magnet is. The mesh only knows the pad's surface, so it cannot say. The dipole fitted to the profile's marks can: a reading has three components, and a level magnet has three unknowns, which are its spot over the pad and its height. The PC solves for them from the raw field on every sample while the magnet is lifted. This works with any firmware that sends the raw field and changes nothing on the board. The Controller page moves the marker to the estimate and shows it with the height under the coordinates. The reported `x` and `y` still stay where the magnet left the pad, so games that use a lift as a gesture behave as before; the estimate is sent beside them as `hover`.

- The magnet has to stay level. Leaning it 5° moves the estimate by 2 to 3 mm, and 10° by 4 to 6 mm, in simulation.
- The profile's marks have to be within 8% of a dipole, or the page says the position cannot be estimated.
- A reading with an axis at the end of the sensor's ±4 G range gives no estimate.
- With 偶極模型內插 also on, the estimate on the pad and the one in the air come from the same model, so they meet when the magnet lands.

On the recorded 8×8 capture, fitted to every other mark, the solve places the skipped marks within 1.7 mm (median 0.6 mm) and reports their height as 0.2 ± 0.6 mm above the pad (3.2 mm at worst). No capture has the magnet off the pad, so accuracy in the air has only been simulated.

A game reads the estimate with `pad.hover(now)`, which gives `{x, y, height}` in mm or `null`. Setting `pad.followHover = true` makes `pad.position(now)` follow it while the magnet is lifted.

### Games

**Brick Rink** takes the first two assigned players in P1, P2, P3 order. With one player assigned, the CPU takes the second side. Move your magnet or mouse to position your striker.

**River Run** uses the controller or mouse that selects **Launch boat**. The same player keeps control if the race is paused and resumed. Move left or right to steer and up or down to control speed. Lift the magnet, click the water, or press Space to jump over rocks. With 懸空定位 on for the player's profile, the boat keeps steering by the magnet's position during the jump and does not snap sideways when the magnet lands. Three log jams block the whole river and are too tall for one jump: set the magnet down and lift it again while the boat is in the air to double jump.

![River Run gameplay showing the boat dodging rocks and passing under the timber bridge](experiments/river-run/gameplay.gif)

**Core Defense** is a cooperative survival game for one to three assigned players. Each player uses their assigned mouse or MagPad to choose their own role before the round. Move the mouse or MagPad magnet to steer. The shield soldier bashes enemies and reflects shots from the front. Lifting the magnet, clicking, or pressing Space makes them lunge forward and knock enemies back, with a 2.5-second recharge. The gunner fires in the direction they face every 0.45 seconds. The assassin dashes in the direction they face when the player lifts the magnet, clicks, or presses Space, then stays where they land. The dash recharges in 1.5 seconds, and a full ring around the assassin shows it is ready. During the dash, they are immune to damage, damage crossed enemies, and heal crossed teammates. Every fifth wave brings a boss. The standalone game page also supports the mouse and arrow keys.

**Mag Curling** is a 3D turn-based curling game for one to three players (solo play faces a computer opponent). On your turn, move your assigned MagPad magnet or mouse into the lower launch zone to grip the stone, then push forward across the hog line to launch with your push speed and angle. While the stone glides slowly down the ice, scrub left and right rapidly to sweep and extend distance, or sweep slightly to the left or right of center to curl its trajectory. A corner mini-map shows live house distances. Each match runs three ends (with sudden-death draw to the button on ties); the standalone page also supports mouse and keyboard (`Arrow`/`WASD` + `Space`).

**Quiet Cove** is a single-player fishing game. Move the float towards a fish shadow and wait for the float to dip. Lift the magnet, click, or press Space to set the hook. Each round lasts 60 seconds.

**Arcane Rampart** is a first-person wizard tower defence for the first assigned player. You stand on top of the castle wall and the pad is a map of the battlefield below: slide the magnet left or right to aim across the field and push it away from you to aim farther out. Your staff casts by itself every two seconds at the spot you are aiming at. Slaying monsters earns experience, and each level offers three cards to choose from: a new spell, a stronger rank of one you know, or an upgrade to your basic attack or the gate. Hold the pointer over a card to take it. Spells cast themselves when their cooldown ends; aimed ones wait until a monster is in range of your aim. A dragon arrives on wave 5 and a giant on wave 10. See the [game guide](experiments/arcane-rampart/README.md) for the spells and the boss fight.

### Opening a game without the host

To try a game without running the host, serve the `experiments` folder statically:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory experiments
```

Then open a game, such as [http://127.0.0.1:8765/brick-rink/](http://127.0.0.1:8765/brick-rink/). Every game works with the mouse and keyboard this way. Brick Rink and River Run can also connect a MagPad over USB from the page itself in desktop Chrome or Edge. The lobby, the Controller page and calibration profiles need the Arcade host.

## Desktop trace viewer

`live_trace.py` is a lightweight GTK viewer for checking tracking without Arcade. Start it as `./live_trace.py`, not `python3 live_trace.py`: its first line asks Nix for GTK and its Python bindings.

```sh
./live_trace.py --board                  # Live firmware over USB: the board's estimate
./live_trace.py --ble AA:BB:CC:DD:EE:FF  # Live BLE firmware
./live_trace.py --estimator mesh         # raw firmware: the PC estimates position
```

Without `--board` or `--ble`, the PC estimates position from raw readings using `--calibration` (default `calibration/grid-5x5-run1.csv`) and `--estimator` (default `knn`).

Move the magnet well away, click **Measure background**, and keep it away until the GUI says **Background measured**. Slide it across the grid at the same height and orientation used for calibration. The dot is the estimated position in millimeters. **Clear trail** erases the path and keeps the current background.

## When the position looks wrong

1. **Remeasure the background first.** Move the magnet away and click **Measure background** again. The board replaces its baseline with the average of 20 fresh readings. This takes about a quarter second at 80 Hz and requires no reflash. Then check the center and a marked point near an edge.
2. **Check the physical setup.** Align the grid origin over the magnetometer and check the spacer height, magnet face, and board orientation. Restoring the original geometry lets you keep using its calibration.
3. **Recalibrate the grid** if you changed the magnet or mounting geometry, or the error persists at known points. The background is a single three-axis offset. The grid is a map of field readings to positions, stored as an Arcade profile or built into the firmware. Updating that map uses the workflow below.

## Record a new calibration

### Choose a grid

A calibration grid has N points per side (3 to 12), spread evenly from −R to +R mm on both axes and centered on the magnetometer. The default R is 30 mm, the area the games use. Each CSV and profile carries its own grid, so 5×5 and 8×8 calibrations can be used side by side.

| Grid | Range | Spacing | Calibration points | Test points |
| --- | --- | --- | --- | --- |
| 5×5 | ±30 mm | 15 mm | 25 | 16 |
| 8×8 | ±30 mm | 8.571 mm | 64 | 49 |
| 8×8 | ±35 mm | 10 mm | 64 | 49 |

A denser grid follows the field more closely between marks, but takes longer to record and needs marks printed at the exact positions. A range wider than ±30 mm keeps the edge of the play area inside the grid. The games still use ±30 mm.

Keep the board fixed and the magnet at the same height and orientation for the whole run, including between the calibration and validation passes. The project targets are a median error below 5 mm and a 90th-percentile error below 10 mm.

**In Arcade (easiest).** Connect the board running Live or raw firmware and open the Controller page. Click **新建網格**, choose **每邊點數** and **範圍 ±** (these lock once the first point is recorded), then record the calibration points in the **校正** view and the cell centers in the **驗證** view. The profile is saved in Arcade and can be exported as a CSV.

**From the terminal.** `grid_check.py` works with Live or raw firmware over USB. Close Arcade or the viewer first, and use a new CSV filename for each run. `--grid N` sets the points per side and `--half-range` the range (default 30). Add `--skip-validation` to record the calibration points only.

```sh
python3 grid_check.py --grid 8 --estimator mesh /dev/ttyACM0 calibration/grid-8x8-my-capture.csv
```

```powershell
py -m pip install pyserial
py grid_check.py --grid 8 --estimator mesh COM5 calibration\grid-8x8-my-capture.csv
```

Press Enter at each prompt and hold the magnet still while 20 samples are averaged: first a background with the magnet away, then the calibration marks row by row from the top-left (−R, +R) to the bottom-right (+R, −R), then a second background and the cell centers. Each prompt prints the exact coordinates. The script reports the median and 90th-percentile error. If it warns that a reading is near the ±4 G range limit, use a weaker magnet or more height, and start a fresh run so every point uses the same geometry.

### Use the new map

- **In Arcade:** import the CSV under **定位校正檔** on the Controller page (or keep the profile you recorded there) and select it for the player. With current Live firmware, Arcade uploads it to the board, and the board keeps it.
- **As the firmware's built-in map**, the one the board uses when nothing has been uploaded:

```sh
export MAGPAD_CALIBRATION="$PWD/calibration/grid-8x8-my-capture.csv"
./firmware/build.sh && ./firmware/flash.sh live
```

Measure the background once more after flashing. A calibration uploaded from Arcade takes priority over the built-in map until Arcade selects the built-in one again. In a new shell, set `MAGPAD_CALIBRATION` again before future builds to keep using this CSV. The build default is `calibration/grid-5x5-run1.csv`.

### Recorded calibrations

| File | Setup |
| --- | --- |
| `calibration/grid-5x5-run1.csv` | Original 5×5 map, the firmware default |
| `calibration/grid-5x5-new.csv` | 雙層小磁鐵_紅色盒子. Unusable: the magnet was flipped between the calibration and test passes. |
| `calibration/grid-5x5-new-2.csv` | 大磁鐵_紅色盒子. Unusable: the first background was taken with the magnet nearby. |
| `calibration/grid-5x5-new-magnet.csv` | Single small magnet |
| `calibration/grid-8x8-stm32-box.csv` | 8×8 at ±30 mm, magnet on the STM32 box (December 17). No test points yet. |
| `calibration/grid-30mm-run1.csv` | Earlier 3×3 feasibility run (±30 mm) |

## Compare mesh, dipole and KNN accuracy

Run the estimators offline on the same capture, of any grid size. `dipole` is the mesh on the 12×12 grid that 偶極模型內插 builds from the marks. Use the bundled run below or substitute your new CSV.

```sh
python3 compare_estimators.py calibration/grid-5x5-run1.csv
```

The first comparison uses all calibration marks and scores the separately recorded cell centers. The bundled 5×5 run contains one of its 16 centers. The second comparison uses just nine calibration marks (both ends and the middle of each axis) and tests the remaining marks from the same pass. Each error is the distance in millimeters between a marked location and the estimate from its mean background-corrected field.

## File reference

| File | What it does |
| --- | --- |
| [arcade_host.py](arcade_host.py) | Arcade host: serves the pages, manages players and USB/BLE connections, and streams input to the browser. |
| [arcade_calibration.py](arcade_calibration.py) | Calibration profiles, grid editing and position tracking used by Arcade. |
| [experiments/](experiments/) | Arcade pages: the lobby, the Controller page, and the games. |
| [live_trace.py](live_trace.py) | GTK trace viewer. `--board` for Live USB firmware, `--ble ADDRESS` for BLE, no option for raw firmware with PC-side estimation. |
| [live_field.py](live_field.py) | Shows raw Bx, By, and Bz in the terminal with the raw firmware. Use it to check magnet orientation and range. |
| [grid_check.py](grid_check.py) | Records calibration grids. `--grid N` (4 to 12) records an N×N calibration map and measures error at cell centers; the default 3×3 test checks repeatability. |
| [compare_estimators.py](compare_estimators.py) | Compares mesh, dipole and KNN accuracy on a recorded grid. |
| [dipole_model.py](dipole_model.py) | Fits a point dipole to recorded marks, resamples them on a 12×12 grid (偶極模型內插), and solves a lifted magnet's position and height (懸空定位). `python3 test_dipole_model.py` runs its checks. |
| [calibration_data.py](calibration_data.py), [field_mesh.py](field_mesh.py) | Calibration CSV loader and the Python reference mesh estimator. The on-board C version is in [estimator.c](firmware/estimator.c). |
| [magpad_board.py](magpad_board.py) | Calibration upload format, command frames, board status, and lift detection, matching the firmware. |
| [magpad_serial.py](magpad_serial.py), [magpad_ble.py](magpad_ble.py) | USB serial and Bluetooth helpers used by the desktop tools. |
| [calibration/](calibration/) | Recorded calibration CSVs (see above). |
| [mechanical/](mechanical/raised-platform/README.md) | Raised platform designs: a 3D-printed stand and laser-cut acrylic frames. |
| [firmware guide](firmware/README.md) | Build and flash commands, USB and BLE setup, benchmark timing, and wire formats. |
| [firmware plan](firmware/firmware-plan.md) | Design of the Acquire, Estimate, Filter, and Comms threads. |
