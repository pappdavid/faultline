import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRun,
  sendFirst,
  retry,
  replayFixed,
  probeConflict,
  assertions,
  receipt
} from '../engine.mjs';
test('lost response leaves committed effect and uncertain client', () => {
  const initial = createRun();
  const run = sendFirst(initial);
  assert.equal(run.visits.length, 1);
  assert.equal(run.observedId, null);
  assert.deepEqual(assertions(run), { completion: false, uniqueness: true });
  assert.equal(initial.attempts, 0);
  assert.equal(sendFirst(run), run);
});
test('baseline retry duplicates; fix replays original effect and completes', () => {
  const baseline = retry(sendFirst(createRun()));
  assert.equal(baseline.visits.length, 2);
  assert.equal(baseline.observedId, 'VIS-743');
  assert.deepEqual(assertions(baseline), {
    completion: true,
    uniqueness: false
  });
  const fixed = replayFixed(baseline);
  assert.equal(fixed.visits.length, 1);
  assert.equal(fixed.observedId, 'VIS-742');
  assert.deepEqual(assertions(fixed), { completion: true, uniqueness: true });
  assert.equal(fixed.receipts['WORK-318'].id, fixed.visits[0].id);
});
test('all fault positions and retry counts have expected effects', () => {
  for (const fault of ['before', 'after', 'none'])
    for (const retries of [1, 2, 3, 4, 5])
      for (const adapter of ['baseline', 'fixed']) {
        const run = retry(sendFirst(createRun({ fault, retries, adapter })));
        assert.equal(
          run.visits.length,
          adapter === 'fixed' ? 1 : retries + (fault === 'before' ? 0 : 1)
        );
        assert.equal(assertions(run).completion, true);
      }
});
test('repeated retries remain safe only for fixed stable key receiver', () => {
  let run = replayFixed(retry(sendFirst(createRun({ retries: 5 }))));
  for (let i = 0; i < 30; i++) run = retry(run);
  assert.equal(run.visits.length, 1);
  assert.equal(run.attempts, 156);
  const unsafe = replayFixed(
    retry(sendFirst(createRun({ stableKey: false, retries: 5 })))
  );
  assert.equal(unsafe.visits.length, 6);
  assert.equal(assertions(unsafe).uniqueness, false);
});
test('payload conflict rejects mutation without creating an effect', () => {
  const fixed = replayFixed(retry(sendFirst(createRun())));
  const probed = probeConflict(fixed);
  assert.equal(probed.conflict, true);
  assert.equal(probed.visits.length, 1);
  assert.deepEqual(probed.visits, fixed.visits);
  assert.equal(probed.trace.at(-1).kind, 'conflict');
  assert.deepEqual(assertions(probed), { completion: true, uniqueness: true, conflictRejected: true });
  const requests = probed.trace.filter((e) => e.kind === 'request');
  assert.match(requests.at(-1).detail, /Operation key: WORK-318.*11:00/);
  assert.match(probed.trace.at(-1).detail, /Stored fingerprint:.*09:30.*Incoming fingerprint:.*11:00/);
  assert.equal(receipt(probed).assertions.conflictRejected, true);
});
test('edited operation IDs and payloads compare against the original receipt', () => {
  for (const [scenario, operationId, original, changed] of [
    ['booking', '__proto__', '09:30–10:00', '13:00–13:30'],
    ['booking', 'WORK-924', '09:30–10:00', '15:30–16:00'],
    ['webhook', 'constructor', 'invoice.paid', 'invoice.refunded']
  ]) {
    const config = { scenario, operationId, retries: 3 };
    const baseline = retry(sendFirst(createRun(config)));
    const fixed = replayFixed(baseline);
    assert.equal(baseline.visits.length, 4);
    assert.equal(fixed.visits.length, 1);
    assert.deepEqual(Object.keys(fixed.receipts), [operationId]);
    assert.equal(fixed.observedId, fixed.receipts[operationId].id);
    assert.equal(probeConflict(fixed, original), fixed);
    assert.equal(probeConflict(fixed, ' '), fixed);
    const conflict = probeConflict(fixed, changed);
    const refusal = conflict.trace.at(-1);
    assert.equal(refusal.key, operationId);
    assert.ok(JSON.parse(refusal.fingerprint).includes(changed));
    assert.ok(JSON.parse(refusal.storedFingerprint).includes(original));
    assert.equal(assertions(conflict).conflictRejected, true);
    assert.deepEqual(conflict.receipts, fixed.receipts);
  }
});
test('downloaded attempts identify the exact fingerprints compared by the receiver', () => {
  const baseline = retry(sendFirst(createRun()));
  const fixed = replayFixed(baseline);
  const evidence = JSON.parse(JSON.stringify(receipt(probeConflict(fixed))));
  const attempts = evidence.trace.filter((e) => e.kind === 'request');
  const original = fixed.receipts['WORK-318'].fingerprint;
  assert.deepEqual(attempts.map((e) => e.key), ['WORK-318', 'WORK-318', 'WORK-318']);
  assert.deepEqual(attempts.slice(0, 2).map((e) => e.fingerprint), [original, original]);
  const refusal = evidence.trace.at(-1);
  assert.notEqual(attempts[2].fingerprint, original);
  assert.equal(refusal.status, 409);
  assert.equal(refusal.fingerprint, attempts[2].fingerprint);
  assert.equal(refusal.storedFingerprint, original);
  assert.deepEqual(evidence.receipts, fixed.receipts);
  assert.equal(evidence.assertions.conflictRejected, true);

  evidence.visits[0].slot = '11:00–11:30';
  assert.equal(assertions(evidence).conflictRejected, false);

  const lost = sendFirst(createRun({ fault: 'before' })).trace[0];
  assert.equal(lost.fingerprint, original);
  assert.equal(lost.reachedReceiver, false);
});

test('reset and independent runs share no mutable state', () => {
  const a = retry(sendFirst(createRun()));
  const b = createRun();
  assert.equal(b.visits.length, 0);
  assert.equal(b.trace.length, 0);
  assert.equal(b.observedId, null);
  assert.equal(a.visits.length, 2);
  assert.equal(retry(b), b);
});
test('evidence records receiver behavior and computed assertions', () => {
  const run = replayFixed(retry(sendFirst(createRun())));
  const evidence = JSON.parse(JSON.stringify(receipt(run)));
  assert.match(evidence.disclosure, /in-memory/i);
  assert.match(evidence.disclosure, /effect and receipt commit together/i);
  assert.deepEqual(evidence.assertions, assertions(run));
});
test('invalid configurations are rejected', () => {
  for (const config of [
    { fault: 'oops' },
    { retries: 0 },
    { retries: 50 },
    { retries: 1.5 },
    { adapter: 'fake' },
    { stableKey: 'true' }
  ])
    assert.throws(() => createRun(config));
});

test('fixed replay matches all prior baseline attempts including extra batches', () => {
  let baseline = retry(sendFirst(createRun({ retries: 3 })));
  baseline = retry(retry(baseline));
  const fixed = replayFixed(baseline);
  assert.equal(baseline.attempts, 10);
  assert.equal(fixed.attempts, 10);
  assert.equal(baseline.visits.length, 10);
  assert.equal(fixed.visits.length, 1);
});


test('webhook acknowledgement loss duplicates delivery until event IDs are recorded', () => {
  const baseline = retry(sendFirst(createRun({ scenario: 'webhook' })));
  assert.equal(baseline.visits.length, 2);
  assert.equal(assertions(baseline).uniqueness, false);
  assert.match(baseline.trace.find(e => e.kind === 'drop').title, /Acknowledgement lost/);
  const fixed = replayFixed(baseline);
  assert.equal(fixed.visits.length, 1);
  assert.equal(fixed.receipts['EVT-482'].id, fixed.observedId);
  assert.deepEqual(assertions(fixed), { completion: true, uniqueness: true });
  assert.equal(receipt(fixed).config.scenario, 'webhook');
  assert.equal(probeConflict(fixed).conflict, true);
});

test('webhook retries preserve event receipts across faults and repeated batches', () => {
  for (const fault of ['after', 'before', 'none']) {
    const first = sendFirst(createRun({ scenario: 'webhook', fault, retries: 3 }));
    assert.equal(first.observedId !== null, fault === 'none');
    let baseline = retry(retry(first));
    const fixed = replayFixed(baseline);
    assert.equal(fixed.attempts, baseline.attempts);
    assert.equal(baseline.visits.length, fault === 'before' ? 6 : 7);
    const saved = structuredClone(fixed.receipts);
    const repeated = retry(retry(fixed));
    assert.equal(repeated.visits.length, 1);
    assert.deepEqual(repeated.receipts, saved);
    const conflict = probeConflict(repeated);
    assert.deepEqual(conflict.visits, repeated.visits);
    assert.deepEqual(conflict.receipts, saved);
    const exported = JSON.parse(JSON.stringify(receipt(conflict)));
    assert.equal(exported.assertions.conflictRejected, true);
    assert.equal(exported.config.scenario, 'webhook');
    assert.equal(exported.trace.at(-1).key, 'EVT-482');
  }
  const changedIDs = replayFixed(retry(sendFirst(createRun({
    scenario: 'webhook', stableKey: false
  }))));
  assert.equal(changedIDs.visits.length, 2);
  assert.equal(assertions(changedIDs).uniqueness, false);
  assert.deepEqual(Object.keys(changedIDs.receipts), ['EVT-482', 'EVT-482-retry-2']);
  assert.throws(() => createRun({ scenario: 'unknown' }));
});
