# Faultline

**A retry is not a guarantee.** Faultline is an executable browser model of retries and idempotency. Lose the request before the commit or the response after it, watch a naive retry create a duplicate, then replay the same failure against an idempotent receiver.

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

No build step and no dependencies.

```bash
python3 -m http.server 4173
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
| `tests/` | Engine and page tests. |

## What this is not

This is a deterministic teaching model in browser JavaScript, not a durable service and not a test of real distributed systems.

- The booking is seeded. Receiver state lives in browser memory, per tab, and resets on reload.
- One synchronous receiver transition stands in for one atomic transaction that creates the visit and saves its idempotency receipt together. Nothing interleaves inside it.
- A production receiver needs a transactional unique constraint, key scoping per tenant and operation, validation, recovery, and a retention policy for receipts.
- It makes no exactly-once claim about any real provider.

## Licence

MIT © 2026 David Papp. First published as part of [davidpapp.dev](https://davidpapp.dev); the commit history here keeps the original dates.
