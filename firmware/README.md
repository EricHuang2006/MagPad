# MagPad firmware

Run the following commands from the repository root. Building uses the installed CubeL4 v1.18.2 SDK, Arm GCC, a host C compiler and Python 3. To build the BLE image, also download ST's X-CUBE-BLE1 v7.1.0 middleware. Override the default paths with `CUBE_L4_DIR`, `ARM_CC`, or `BLUE_CUBE_DIR`. Use an absolute path when overriding `MAGPAD_CALIBRATION` with another complete 5×5 CSV.

```sh
./firmware/build.sh
```

To include the BLE image, place the vendor source under the ignored build directory and build again.

```sh
git clone --depth 1 --branch v7.1.0 https://github.com/STMicroelectronics/x-cube-ble1.git firmware/build/x-cube-ble1
./firmware/build.sh
```

The live images default to mesh. To run KNN on the board instead, build with `LIVE_ESTIMATOR=knn ./firmware/build.sh`. The benchmark always measures both.

The live build stores the background-corrected calibration and mesh geometry in flash. It replays all 520 non-background samples in the supplied CSV through the native C estimators and checks both against Python within 0.01 mm. The board images are in `firmware/build/`. Flashing an image replaces the program on the connected board.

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

Acquire waits on the LIS3MDL PC8 data-ready interrupt, timestamps the sample, and reads I²C2. Estimate subtracts the measured background and runs mesh interpolation. Filter applies a causal three-sample component-wise median to successive valid positions, restarting on a gap or a new baseline. For steady motion this filter adds roughly one sample period. Comms sends the result. Queues are bounded and the counters expose overruns, failed reads, and queue drops. The 80 Hz period is 12.5 ms.

To inspect timing without a competing serial reader, close the GUI after measuring background, move the magnet and run `python3 firmware/measure.py --seconds 10`. Use the sequence gaps, effective rate and maximum board processing time together. The processing interval starts at the data-ready interrupt and ends just before Comms formats the UART line. For motion-to-screen delay, record the slider and screen together at a known frame rate and count the frames between corresponding direction changes.

## Trace over BLE

```sh
./firmware/flash.sh live-ble
bluetoothctl --timeout 15 scan on
./live_trace.py --ble AA:BB:CC:DD:EE:FF
```

Replace the address with the discovered **MagPad** peripheral. The BLE build also sends the USB live stream. For Arcade, select **藍牙 BLE**, scan, and connect from the lobby. On Linux the standalone viewer uses BlueZ over the system bus. Both readers subscribe to position notifications and write the background token to the control characteristic. Close the viewer before switching transports.

## Wire format

USB runs at 115200 baud, 8N1. The unified Live firmware emits a 12-field line `P,seq,time_ms,token,state,x_centi_mm,y_centi_mm,faults,processing_us,Bx_mG,By_mG,Bz_mG` (legacy 9-field Live lines omit the trailing three `Bx_mG,By_mG,Bz_mG` fields). State values 0–4 mean waiting for background, measuring, field within background noise, tracking and sensor error respectively. A single nonzero command byte requests a new background. The firmware echoes it in subsequent frames so old queued positions can be discarded.

BLE service `41b00000-9235-4fe6-b605-2651fe3625a1` has stream and control characteristics with first groups `41b00001` and `41b00002`. Each notification is a 20-byte little-endian packet: unified builds pack `<IIBBhhhhh` (`seq, time_ms, token, state | 0x80, x_centi_mm, y_centi_mm, Bx_mG, By_mG, Bz_mG`) using bit 7 of `state` as the unified-payload flag, while legacy builds pack `<IIBBhhIH`. The control characteristic takes the same one-byte command.
