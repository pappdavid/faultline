# Faultline

Faultline is a browser model of booking and webhook retries. Lose a request before the commit or a response after it, watch a naive retry create a duplicate, then replay the same failure against an idempotent receiver.

**[Open the live study](https://davidpapp.dev/faultline/index.html)**

![The Faultline booking workbench before a run](docs/screenshot.png)

## What it shows

- **Where the fault lands matters.** A request lost before the commit changes nothing. A response lost after the commit leaves the client with a timeout and the service with a booking.
- **A naive retry duplicates the effect.** Retrying the same request creates a second visit, and the uniqueness assertion fails.
- **An idempotent receiver absorbs the retry.** It stores the operation key and a fingerprint of the payload together with the result. The same key and body return the stored result; the same key with a changed body is rejected with 409.
- **An unstable key defeats it.** If the client generates a new key per attempt, deduplication cannot work, and the model shows that too.

Each booking attempt shows its operation key and payload fingerprint. Set the **Operation key** before sending. After the fixed replay, enter a **New time window** and select **Test a changed payload** to see a 409 with the stored and incoming fingerprints and check that the original receipt and visit are preserved. **Evidence JSON** downloads the events, receipts and assertions, including the values used in the comparison.

Select **Webhook delivery** to model an event whose acknowledgement is lost. Set the **Event ID** before sending. The sender retries, the baseline receiver applies the event twice, and the fixed receiver records the event ID and returns its receipt. The same ID with a **New event type** returns 409. The trace and JSON export include both runs.

## Run it

Build the static demo into `dist/` and serve it locally.

```bash
npm run build
npm start -- --directory dist
```

Then open `http://localhost:4173/index.html`.

## Test it

```bash
npm test
```

Tests cover the engine's state transitions and the page wiring, using Node's built-in test runner.

## Layout

| File | Role |
|---|---|
| `engine.mjs` | The model: sender, faulty transport, naive and idempotent receivers, assertions. No DOM. |
| `app.mjs` | Binds the engine to the page. |
| `index.html`, `style.css` | The study itself. |
| `dist/` | The built static demo. |
| `tests/` | Engine and page tests. |

## Model state

The model starts with a fictional booking or webhook event. The receiver stores its state in browser memory and resets on reload. In fixed mode, one synchronous transition commits the effect and stores its receipt together.

## Licence

MIT © 2026 David Papp.
