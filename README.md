# NEXUS-X JARVIS — Command Center

A React + Vite dashboard for the NEXUS-X Arduino smart-car project. It includes:

- Overview dashboard with radar-style sensor visualization and telemetry cards.
- JARVIS text chat, browser speech recognition, and spoken replies.
- HM-10 BLE connection using the Web Bluetooth API (FFE0 service / FFE1 characteristic).
- Vehicle command controls and an emergency-stop request.
- Demo simulation so the interface can be explored before the hardware is connected.
- Optional Vercel serverless endpoint using the OpenAI Responses API. The API key stays on the server.

## 1. Run locally

Install Node.js 20.19+ or 22.12+, then:

```bash
npm install
npm run dev
```

Open the local Vite URL shown in the terminal. For local development, Chrome treats `localhost` as a secure context, but Web Bluetooth support still depends on the browser and operating system.

## 2. Deploy to Vercel

1. Create a GitHub repository and upload this project.
2. Import the repository into Vercel.
3. Keep the default Vite build settings (`npm run build`, output directory `dist`).
4. In Vercel Project Settings → Environment Variables, add:
   - `OPENAI_API_KEY` — your private API key.
   - `OPENAI_MODEL` — a model name available to your API account.
5. Redeploy after adding the environment variables.

Do not put an API key in `src/`, browser code, or a public GitHub repository. API usage may incur separate charges. Have a parent/guardian manage any API account and spending limits.

Without the two environment variables, the app still works in demo mode and uses a local rule-based assistant. Full cloud AI chat will remain unavailable until the backend is configured.

## 3. HM-10 BLE connection

The app expects the common HM-10 UART-over-BLE profile:

- Service UUID: `FFE0` (`0000ffe0-0000-1000-8000-00805f9b34fb`)
- Characteristic UUID: `FFE1` (`0000ffe1-0000-1000-8000-00805f9b34fb`)

The FFE1 characteristic should support writing. Notifications are used for telemetry when the module/firmware supports them. HM-10 clones can differ; verify the service and characteristic UUIDs and properties for the exact module before relying on this connection flow.

Web Bluetooth is not supported in every browser. Use a supported Chromium-based browser, grant Bluetooth permission, and serve the deployed site over HTTPS. iOS Safari does not provide the Web Bluetooth API used by this app.

## 4. Bluetooth text protocol

Commands sent from the web app end with a newline:

```text
STATUS?\n
SCAN\n
STOP\n
MODE:REMOTE\n
MODE:AUTO\n
MODE:LINE\n
MOVE:FWD\n
MOVE:REV\n
MOVE:LEFT\n
MOVE:RIGHT\n```

The app accepts newline-delimited JSON telemetry, for example:

```json
{"front":74,"left":112,"right":86,"battery":7.6,"mode":"REMOTE","moving":false,"line":"CENTER","obstacle":"CLEAR"}
```

It also accepts compact key/value CSV such as:

```text
STATUS,MODE=AUTO,FRONT=74,LEFT=112,RIGHT=86,BATTERY=7.6,MOVING=0,LINE=CENTER
```

The web app's speed slider is currently a visual setting only; a future firmware revision must explicitly implement and validate speed commands before it can control motor PWM.

## 5. Suggested UNO R4 / HM-10 UART wiring

For the UNO R4 Minima, `Serial1` uses D0 (RX) and D1 (TX). Connect:

- HM-10 TXD → UNO R4 D0 / RX
- UNO R4 D1 / TX → an appropriate 3.3V logic-level input for HM-10 RXD
- GND → GND
- VCC → only the voltage supported by the exact HM-10 breakout board. A bare HM-10 module is a 3.3V device; some breakout boards include a regulator.

UNO R4 digital I/O is 5V. Protect the HM-10 RX input with a suitable level shifter or voltage divider. Check the specific board's pinout and electrical specifications before wiring. Do not connect a 5V UART signal directly to a bare 3.3V HM-10 RX pin.

## 6. Safety notes

- The demo simulation does not control real motors.
- The emergency-stop button sends a `STOP` command directly over BLE, without calling the cloud AI. Your Arduino firmware must implement that command locally and stop motors immediately.
- Add a physical motor-power emergency stop and an Arduino-side communication timeout. If BLE disconnects or commands become stale, the firmware should stop the vehicle.
- Obstacle measurements from a small number of ultrasonic sensors do not prove that an entire route is clear.
- The AI endpoint only explains telemetry. It must never be the motor safety loop or an unrestricted motor-command interface.
- Bench-test the car with its drive wheels safely raised and have an experienced adult check battery, charger, wiring, and motor-power arrangements before testing movement.

## 7. Current scope

This is the web dashboard and communication layer. It does not include a completed Arduino vehicle firmware sketch. The car must implement the text protocol above and emit telemetry before live readings and control work. Start with demo mode, then connect the module only after confirming the BLE profile and wiring.
