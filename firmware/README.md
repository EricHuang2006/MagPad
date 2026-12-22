# MagPad firmware

Run the following commands from the repository root. Building uses the installed CubeL4 v1.18.2 SDK, Arm GCC, a host C compiler and Python 3. To build the BLE image, also download ST's X-CUBE-BLE1 v7.1.0 middleware. Override the default paths with `CUBE_L4_DIR`, `ARM_CC`, or `BLUE_CUBE_DIR`. Use an absolute path when overriding `MAGPAD_CALIBRATION` with another complete N×N CSV (3 to 12 points per side). It sets the built-in map, which the board uses until Arcade uploads one.

```sh
./firmware/build.sh
```

To include the BLE image, place the vendor source under the ignored build directory and build again.

```sh
git clone --depth 1 --branch v7.1.0 https://github.com/STMicroelectronics/x-cube-ble1.git firmware/build/x-cube-ble1
./firmware/build.sh
```

The live images default to mesh. To run KNN on the board instead, build with `LIVE_ESTIMATOR=knn ./firmware/build.sh`. The benchmark always measures both.

The live build stores the background-corrected calibration as a compact blob and builds the mesh from it at startup, the same way it builds an uploaded one. The build then runs two checks on the PC:

- **Replay.** It replays every non-background sample in the supplied CSV (520 for the default) through the C estimators and checks KNN and mesh against Python within 0.01 mm.
- **Host tests.** `host_test.c` feeds the C frame parser, calibration loader, 12×12 mesh builder and lift detector with cases generated from [magpad_board.py](../magpad_board.py), and checks that both sides agree.

The board images are in `firmware/build/`. Flashing an image replaces the program on the connected board.

## Record raw magnetometer readings

```sh
./firmware/build.sh raw
./firmware/flash.sh raw
```

The raw build writes `firmware/build/magnetometer_test.elf` without a calibration CSV. It uses the same 80 Hz acquisition as the live build and sends `time_ms,Bx_mG,By_mG,Bz_mG` over ST-LINK USB at 115200 baud. Use it with `grid_check.py` to capture a calibration grid.

## Measure estimator runtime

Connect the ST-LINK USB connector and close other serial monitors. The benchmark repeats its report every three seconds. The board runs each estimator at 80 MHz using single-precision floats. UART output and comparison with Python occur outside the timed call. Divide cycles by 80 to obtain microseconds at that clock rate. A replay pass indicates numerical agreement with Python on these inputs. Physical position accuracy is measured separately at held-out positions.

```sh
./firmware/flash.sh benchmark
python3 firmware/measure.py
```

## Trace over USB

```sh
./firmware/flash.sh live
./live_trace.py --board
```

Move the magnet away and click **Measure background**. The STM32 averages 20 fresh samples and echoes the GUI request token in its progress and completion reports. Return the magnet to the calibrated plane and keep its orientation fixed. **Clear trail** clears the PC drawing. The legacy raw-field viewer is still available with the earlier sensor-test firmware.

Acquire waits on the LIS3MDL PC8 data-ready interrupt, timestamps the sample, and reads I²C2. Estimate subtracts the measured background, runs mesh interpolation, and checks whether the magnet has been lifted. It also switches to a newly uploaded calibration between samples. Filter applies a causal three-sample component-wise median to successive valid positions, restarting on a gap, a new baseline or a new calibration. For steady motion this filter adds roughly one sample period. Comms sends the result, receives commands from USB and BLE, saves uploaded calibrations to flash, and reports the calibration status. Queues are bounded and the counters expose overruns, failed reads, and queue drops. The 80 Hz period is 12.5 ms.

To inspect timing without a competing serial reader, close the GUI after measuring background, move the magnet and run `python3 firmware/measure.py --seconds 10`. Use the sequence gaps, effective rate and maximum board processing time together. The processing interval starts at the data-ready interrupt and ends just before Comms formats the UART line. For motion-to-screen delay, record the slider and screen together at a known frame rate and count the frames between corresponding direction changes.

## Trace over BLE

```sh
./firmware/flash.sh live-ble
bluetoothctl --timeout 15 scan on
./live_trace.py --ble AA:BB:CC:DD:EE:FF
```

Replace the address with the discovered **MagPad** peripheral. The BLE build also sends the USB live stream. For Arcade, select **藍牙 BLE**, scan, and connect from the lobby. On Linux the standalone viewer uses BlueZ over the system bus. Both readers subscribe to position notifications and write the background token to the control characteristic. Close the viewer before switching transports.

## Wire format

USB runs at 115200 baud, 8N1. The unified Live firmware emits a 12-field line `P,seq,time_ms,token,state,x_centi_mm,y_centi_mm,faults,processing_us,Bx_mG,By_mG,Bz_mG` (legacy 9-field Live lines omit the trailing three `Bx_mG,By_mG,Bz_mG` fields). State values 0–5 mean waiting for background, measuring, field within background noise, tracking, sensor error and magnet lifted respectively. While lifted, `x` and `y` hold the last position read clearly on the pad. A single nonzero command byte requests a new background. The firmware echoes it in subsequent frames so old queued positions can be discarded.

Once a second, and after every command, the board also sends a calibration status line `C,1,size,source,crc32_hex,result,counter`. Here `source` is `builtin`, `saved` (in flash) or `ram`, and `result` is `ok`, `frame`, `invalid`, `busy` or `flash` for the last command. `counter` increases with each command answered.

BLE service `41b00000-9235-4fe6-b605-2651fe3625a1` has stream and control characteristics with first groups `41b00001` and `41b00002`. Each notification is a 20-byte little-endian packet: unified builds pack `<IIBBhhhhh` (`seq, time_ms, token, state | 0x80, x_centi_mm, y_centi_mm, Bx_mG, By_mG, Bz_mG`) using bit 7 of `state` as the unified-payload flag, while legacy builds pack `<IIBBhhIH`. The control characteristic takes the same one-byte command and, in writes of up to 20 bytes, the framed commands below. A third characteristic, `41b00003`, can be read for the calibration status: 12 bytes `<BBBBII` (`version, size, source, result, crc32, counter`), with source and result as indexes into the lists above.

## Calibration upload

The host sends framed commands on the same byte stream as the background token: `00 4D type length_lo length_hi payload crc32_le`. The CRC-32 is the zlib one, over the type, length and payload bytes. A frame left unfinished for a second is dropped. Commands are `1` query status, `2` calibration (one flags byte, bit 0 = save to flash, then the blob) and `3` return to the built-in map.

The blob, described in [estimator.h](estimator.h), holds the grid size, two lift thresholds, the axis in millimeters, and every mark's background-corrected field in quarter milligauss. The quarter-milligauss step is finer than the sensor's own resolution (0.146 mG per count at ±4 G). The board validates the blob and builds the mesh. If the build fails, it keeps the previous map. Only a calibration that loaded is saved, to the last 2 KB page of flash (bank 2, page 255). The linker script keeps the program out of that page. USB receive runs on the UART interrupt into a 2 KB buffer, so a 12×12 upload (925 bytes) arrives intact while Comms is busy. Over BLE the host writes it in 20-byte pieces.
