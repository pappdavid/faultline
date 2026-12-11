/** A deterministic, in-memory receiver model. No external requests are made. */
export const BOOKING = Object.freeze({
  operation: 'WORK-318',
  service: 'Boiler inspection',
  slot: '09:30–10:00',
  location: 'Demo workshop'
});
export const WEBHOOK = Object.freeze({ operation: 'EVT-482', service: 'invoice.paid', slot: '2026-12-11T09:30:00Z', location: 'Account AC-204' });
const fixtureFor = (scenario) => scenario === 'webhook' ? WEBHOOK : BOOKING;
const payloadFor = ({ config }) => ({ ...fixtureFor(config.scenario), operation: config.operationId });
export const changedField = (scenario) => scenario === 'webhook' ? 'service' : 'slot';
export const changedValue = (scenario) => scenario === 'webhook' ? 'invoice.voided' : '11:00–11:30';
export function createRun({
  scenario = 'booking',
  operationId = fixtureFor(scenario).operation,
  adapter = 'baseline',
  fault = 'after',
  stableKey = true,
  retries = 1
} = {}) {
  if (
    !['booking', 'webhook'].includes(scenario) ||
    typeof operationId !== 'string' ||
    !operationId.trim() ||
    !['baseline', 'fixed'].includes(adapter) ||
    !['after', 'before', 'none'].includes(fault) ||
    typeof stableKey !== 'boolean' ||
    !Number.isInteger(retries) ||
    retries < 1 ||
    retries > 5
  )
    throw new Error('Invalid run configuration');
  return {
    config: { scenario, operationId: operationId.trim(), adapter, fault, stableKey, retries },
    phase: 'ready',
    attempts: 0,
    visits: [],
    receipts: {},
    trace: [],
    observedId: null,
    conflict: false
  };
}
function event(run, kind, title, detail, fields) {
  run.trace.push({
    sequence: run.trace.length + 1,
    attempt: run.attempts,
    kind,
    title,
    detail,
    ...fields
  });
}
function fingerprintOf(payload) {
  return JSON.stringify([
    payload.operation,
    payload.service,
    payload.slot,
    payload.location
  ]);
}
function receive(run, key, payload, fingerprint) {
  const receipt = Object.hasOwn(run.receipts, key) ? run.receipts[key] : undefined;
  if (run.config.adapter === 'fixed' && receipt) {
    if (receipt.fingerprint !== fingerprint) {
      event(
        run,
        'conflict',
        '409 · Key reused with a different payload',
        `Stored fingerprint: ${receipt.fingerprint}. Incoming fingerprint: ${fingerprint}. Receiver rejects the mutation.`,
        { status: 409, key, fingerprint, storedFingerprint: receipt.fingerprint }
      );
      return { status: 409 };
    }
    event(
      run,
      'replay',
      `Replay stored result · ${receipt.id}`,
      run.config.scenario === 'webhook' ? 'Same event ID and payload. Return the original acknowledgement without applying the event again.' : 'Same key + same payload. Return the original visit without another effect.',
      { key, fingerprint, storedFingerprint: receipt.fingerprint }
    );
    return { status: 200, id: receipt.id };
  }
  const id = `${run.config.scenario === 'webhook' ? 'APP' : 'VIS'}-${742 + run.visits.length}`;
  // One synchronous transaction in this model: effect + receipt commit together.
  run.visits.push({ id, key, ...payload });
  if (run.config.adapter === 'fixed') run.receipts = { ...run.receipts, [key]: { fingerprint, id } };
  event(
    run,
    'commit',
    `${run.config.scenario === 'webhook' ? 'Event applied' : 'Committed'} · ${id}`,
    run.config.scenario === 'webhook'
      ? (run.config.adapter === 'fixed' ? 'Event application and event ID receipt committed together.' : 'Receiver applies the event without recording its ID.')
      : run.config.adapter === 'fixed'
        ? 'Visit and idempotency receipt committed atomically in the model.'
        : 'Receiver creates a visit. It does not remember the operation key.'
  );
  return { status: 201, id };
}
function attempt(run, payload = payloadFor(run), drop = false) {
  run.attempts += 1;
  const key =
    run.config.stableKey || run.attempts === 1
      ? run.config.operationId
      : `${run.config.operationId}-retry-${run.attempts}`;
  const fingerprint = fingerprintOf(payload);
  const reachedReceiver = !(drop && run.config.fault === 'before');
  event(
    run,
    'request',
    `${run.config.scenario === 'webhook' ? 'Webhook delivery' : 'POST /visits'} · attempt ${run.attempts}`,
    `${run.config.scenario === 'webhook' ? 'Event ID (operation key)' : 'Operation key'}: ${key}. Payload fingerprint: ${fingerprint}${
      !reachedReceiver ? ' (request did not reach the receiver)' :
      run.config.adapter === 'baseline' ? ' (baseline does not compare fingerprints)' : ''
    }`,
    { key, fingerprint, reachedReceiver }
  );
  if (!reachedReceiver) {
    event(
      run,
      'drop',
      'Request lost · before commit',
      'The receiver sees nothing. The client has no confirmation.'
    );
    return;
  }
  const result = receive(run, key, payload, fingerprint);
  if (result.status === 409) {
    run.conflict = true;
    return;
  }
  if (drop && run.config.fault === 'after') {
    event(
      run,
      'drop',
      run.config.scenario === 'webhook' ? 'Acknowledgement lost · after application' : 'Response lost · after commit',
      run.config.scenario === 'webhook' ? 'The event was applied. The sender receives no acknowledgement and retries.' : 'The visit exists. The client times out and cannot tell whether it committed.'
    );
    return;
  }
  run.observedId = result.id;
  event(
    run,
    'response',
    `${result.status} received · ${result.id}`,
    run.config.scenario === 'webhook' ? 'Sender receives the acknowledgement for this event.' : 'Client can now confirm this visit against receiver state.'
  );
}
export function sendFirst(state) {
  if (state.phase !== 'ready') return state;
  const run = structuredClone(state);
  attempt(run, payloadFor(run), true);
  run.phase = 'sent';
  return run;
}
export function retry(state) {
  if (state.phase !== 'sent' && state.phase !== 'retried') return state;
  const run = structuredClone(state);
  for (let i = 0; i < run.config.retries; i++) attempt(run);
  run.phase = 'retried';
  return run;
}
export function replayFixed(state) {
  const run = sendFirst(createRun({ ...state.config, adapter: 'fixed' }));
  // Replay every baseline attempt, including extra retry batches, for a fair comparison.
  const retryCount = Math.max(state.attempts - 1, state.config.retries);
  for (let i = 0; i < retryCount; i++) attempt(run);
  run.phase = 'retried';
  return run;
}
export function probeConflict(state, value = changedValue(state.config.scenario)) {
  const payload = payloadFor(state);
  const field = changedField(state.config.scenario);
  const replacement = value.trim();
  if (
    state.config.adapter !== 'fixed' ||
    !state.visits.length ||
    !state.config.stableKey ||
    !replacement ||
    replacement === payload[field]
  )
    return state;
  const run = structuredClone(state);
  attempt(run, { ...payload, [field]: replacement });
  return run;
}
export function assertions(run) {
  const checks = {
    completion:
      !!run.observedId && run.visits.some((v) => v.id === run.observedId),
    uniqueness:
      run.visits.filter((v) => v.operation === run.config.operationId).length === 1
  };
  if (run.conflict) {
    const refusal = run.trace.find((e) => e.kind === 'conflict');
    const stored = run.receipts[refusal.key];
    checks.conflictRejected =
      refusal.status === 409 &&
      refusal.fingerprint !== refusal.storedFingerprint &&
      stored?.fingerprint === refusal.storedFingerprint &&
      checks.uniqueness &&
      run.visits.some(
        (v) => v.key === refusal.key && v.id === stored.id &&
          fingerprintOf(v) === stored.fingerprint
      ) &&
      !run.trace.some((e) => e.attempt === refusal.attempt && e.kind === 'commit');
  }
  return checks;
}
export function receipt(run) {
  return {
    showcase: 'Faultline',
    modelVersion: 1,
    disclosure:
      'Executed deterministic browser simulation. Seeded booking. In-memory receiver, no network or real booking. Atomic effect + receipt is an explicit model assumption; not proof of durable distributed behavior.',
    ...(run.config.scenario === 'webhook' ? { disclosure: 'Executed deterministic browser simulation. Seeded webhook event. In-memory receiver; event application and receipt commit together.' } : {}),
    ...run,
    assertions: assertions(run)
  };
}
