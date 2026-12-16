<h1 align="center">Faultline</h1>

<p align="center">Browser simulation · Bookings · Webhooks</p>
<p align="center">
  <a href="https://github.com/pappdavid/faultline/actions/workflows/ci.yml"><img src="https://github.com/pappdavid/faultline/actions/workflows/ci.yml/badge.svg?branch=main" alt="Build and test status"></a>
</p>

**[Open live demo ↗](https://davidpapp.dev/demos/faultline/index.html)** · [Inspect a run](#inspect-a-run) · [Local setup](#run-it) · [Tests](#test-it) · [Portfolio](https://davidpapp.dev/)

**The client timed out. Did the booking go through?** Faultline lets you drop a request or its response and inspect what each side knows. All visits, deliveries and receipts are simulated in the browser.

## One timeout, two outcomes

Choose **Send & lose response**, then **Retry**. Select **Replay with idempotency** to run the same failure against a receiver that stores the result with the operation key.

| What happens | Baseline | Idempotent receiver |
| --- | --- | --- |
| The service saves the visit but the reply is lost | 1 visit | 1 visit |
| The client retries with the same key and body | **2 visits** | **1 visit** · original receipt |
| The client changes the time window under that key | — | **409** · original visit preserved |

[![Faultline booking workbench before a run](docs/screenshot.png)](https://davidpapp.dev/demos/faultline/index.html)

## What it shows

Select **Before commit** to drop the request. The client still sees a timeout, but this time the first attempt saved nothing. Then try a fresh key on every attempt. Even a receiver that remembers previous results treats a new key as a new operation.

Each booking attempt shows its operation key and payload fingerprint. Set the **Operation key** before sending. After the fixed replay, enter a **New time window** and select **Test a changed payload**. The receiver returns a 409 with the stored and incoming fingerprints and preserves the original receipt and visit. **Evidence JSON** downloads the events, receipts and assertions.

Select **Webhook delivery** to simulate a missing acknowledgement. Set the **Event ID** before sending. The baseline receiver applies the event on each delivery. The fixed receiver records the event ID and returns the original receipt on retry. The same ID with a **New event type** returns 409. The JSON export includes the traces from both runs after replay.

## Inspect a run

Switch between **Baseline** and **Idempotent** above the trace to inspect each receiver’s events and records. **First**, **Latest** and **Conflict** jump to specific events. After a refusal, **compare fingerprints** shows the stored and incoming values. Expand **Raw fingerprints** for the serialized payloads. Lines marked ↔ scroll horizontally. Focus a marked line and press Home or End to jump across it. Retrying the original request updates the current status and keeps the refusal in its attempt.

Keys, event IDs and replacements accept up to 64 characters. **Restore sample** puts back the example ID. Sending locks the ID. Use **Change key for new run** or **Change ID for new run** to edit it. Pending settings keep the existing export available until **Start new run**. **Cancel** returns to the previous settings. **Reset** clears the run and keeps the selected settings. If the key is invalid, Reset restores the last valid key.

## Run it

Open `index.html` directly or serve the complete `dist/` directory. After editing the source, rebuild the browser script and static files.

```bash
npm ci
npm run build
npm start -- --directory dist
```

Then open `http://localhost:4173/index.html`. The HUD shows the first seven digits of the SHA-256 hash of the HTML, bundled JavaScript and stylesheets.

## Test it

```bash
npm test
```

Node's test runner covers the engine and page actions. With the local server running, run `npm run test:browser` in another terminal. Set `CHROMIUM_PATH` to an installed Chrome or Chromium executable if it lives outside `/opt/pw-browsers/chromium`. The browser test checks the mounted demo, keyboard and touch actions, downloads, console errors and page width at 390, 360 and 1280 px.

## Layout

| File | Role |
|---|---|
| `engine.mjs` | The model: sender, faulty transport, naive and idempotent receivers, assertions. No DOM. |
| `app.mjs` | Binds the engine to the page. |
| `index.html`, `style.css` | Workbench layout and controls. |
| `dp-demo.css`, `fonts/` | Portfolio styles and local JetBrains Mono fonts. |
| `build.mjs` | Bundles the browser script and copies the static assets. |
| `dist/` | The built static demo. |
| `tests/` | Engine and page tests. |

## Model state

The model starts with a fictional booking or webhook event. The receiver stores its state in browser memory and resets on reload. In fixed mode, one synchronous transition commits the effect and stores its receipt together.

## Licence

MIT © 2026 David Papp.
