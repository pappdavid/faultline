import {
  BOOKING,
  WEBHOOK,
  changedField,
  changedValue,
  createRun,
  sendFirst,
  retry,
  replayFixed,
  probeConflict,
  assertions,
  receipt
} from './engine.mjs';
const $ = (selector) => document.querySelector(selector);
let state = createRun();
let baseline = null;
const fixtures = { booking: BOOKING, webhook: WEBHOOK };
const config = () => ({
  scenario: $('#scenario').value,
  operationId: $('#operation-id').value.trim(),
  fault: $('[data-fault][aria-pressed="true"]').dataset.fault,
  stableKey: $('#stable-key').checked,
  retries: Number($('#retries').value)
});
const probeValue = $('#probe-value');
const operation = $('#operation-id');
let editingKey = false;

function inputError(value, name) {
  if (value.length > 128 || Array.from(value).length > 64) return `Shorten the ${name} to 64 characters or fewer.`;
  if (!/[^\s\p{C}\p{Default_Ignorable_Code_Point}]/u.test(value)) return `Enter a visible ${name}.`;
  return '';
}

function updateProbeButton() {
  const { scenario } = state.config;
  const original = fixtures[scenario][changedField(scenario)];
  const error = inputError(probeValue.value, 'replacement') ||
    (probeValue.value.trim() === original ? `Enter a value different from ${original}.` : '');
  $('#probe').disabled = state.conflict || !!error;
  $('#probe-help').hidden = !error;
  $('#probe-help').textContent = error;
  probeValue.setAttribute('aria-invalid', String(!!error));
}

function reset() {
  if (inputError(operation.value, 'key')) operation.value = state.config.operationId;
  state = createRun(config());
  operation.value = state.config.operationId;
  probeValue.value = changedValue(state.config.scenario);
  baseline = null;
  editingKey = false;
  lastTap = -Infinity;
  render();
}

function updateSettings(draft = config()) {
  const webhook = draft.scenario === 'webhook';
  const name = webhook ? 'event ID' : 'operation key';
  const error = inputError(operation.value, name);
  const started = !!state.attempts;
  const dirty = Object.keys(draft).some(key => draft[key] !== state.config[key]);
  const pending = started && (dirty || editingKey);
  operation.readOnly = started && !pending;
  operation.setAttribute('aria-invalid', String(!!error));
  $('#key-error').hidden = !error;
  $('#key-error').textContent = error;
  $('#change-key').hidden = !operation.readOnly;
  $('#change-key').textContent = webhook ? 'Change ID for new run' : 'Change key for new run';
  $('#restore').hidden = operation.readOnly || operation.value === fixtures[draft.scenario].operation;
  $('#operation-id-label').textContent = webhook ? 'Event ID' : 'Operation key';
  $('#stable-label').textContent = 'Keep the same ' + name;
  $('#key-warning').hidden = draft.stableKey;
  $('#key-warning').textContent = webhook
    ? 'Each retry gets a new event ID. The receiver applies each one.'
    : 'Each retry gets a new key. The receiver creates a visit for each key.';
  $('#pending').hidden = !pending;
  $('#start-new').disabled = !!error || !dirty;
  $('#actions').hidden = pending;
  if (pending) {
    $('#guidance').hidden = $('#probe-setting').hidden = $('#quick-result').hidden = true;
  }
  $('#fixture-key').textContent = started ? state.config.operationId : error ? '—' : draft.operationId;
  if (!started) {
    $('#primary').disabled = !!error;
    const label = error ? (webhook ? 'Check ID' : 'Check key') : 'Ready';
    status($('#run-status'), error ? 'warn' : 'info', label);
    const preview = label + '. ' + $('#scenario-note').textContent;
    if ($('#announcement').textContent !== preview) $('#announcement').textContent = preview;
  }
}

function changeSettings() {
  const draft = config();
  if (!state.attempts) {
    if (!inputError(operation.value, 'key')) state = createRun(draft);
    probeValue.value = changedValue(draft.scenario);
    const webhook = draft.scenario === 'webhook';
    showSample(webhook, draft);
    showActions(webhook, false, assertions(state), draft);
  } else if (!editingKey) {
    showActions(state.config.scenario === 'webhook', !!baseline, assertions(state));
    $('#quick-result').hidden = false;
  }
  updateSettings(draft);
}

function node(tag, className = '', text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function status(el, tone, text) {
  el.className = 'dp-status dp-' + tone;
  el.replaceChildren(node('span', 'dp-dot'), node('span', '', text));
}

function showSample(webhook, settings = state.config) {
  const { scenario, fault } = settings;
  const fixture = fixtures[scenario];
  $('#effect-label').textContent = webhook ? 'Applied' : 'Visits';
  $('#completion-label').textContent = webhook ? 'Acknowledgement received' : 'Visit confirmed';
  $('#uniqueness-label').textContent = webhook ? 'Event applied once' : 'Exactly one visit';
  const key = webhook ? 'Event ID' : 'Operation key';
  $('#request').textContent = webhook ? 'Webhook delivery' : 'POST /visits';
  $('#fixture-service').textContent = fixture.service;
  $('#fixture-slot').textContent = fixture.slot;
  $('#probe-value-label').textContent = webhook ? 'New event type' : 'New time window';
  $('#record-key').textContent = key;
  $('#key-label').textContent = webhook ? key : 'Operation';
  $('#payload-label').textContent = webhook ? 'Event type' : 'Service';
  $('#time-label').textContent = webhook ? 'Occurred at' : 'Time window';
  $('#path').hidden = !!state.attempts;
  $('#scenario-note').textContent = (webhook ? {
    after: 'The receiver applies the event, then loses the acknowledgement.',
    before: 'The delivery is lost before the receiver can apply the event.',
    none: 'The delivery and acknowledgement both arrive.'
  } : {
    after: 'The service saves the visit, but the client never gets the response.',
    before: 'The request drops before the service can save the visit.',
    none: 'The service saves the visit and the client gets the response.'
  })[fault];
  const link = point => node('span', fault === point ? 'broken' : '', fault === point ? '×' : '→');
  $('#flow').replaceChildren(
    node('span', '', webhook ? 'Delivery' : 'Request'), link('before'),
    ...(fault === 'before' ? [node('span', '', 'Receiver')] : [
      node('span', '', webhook ? 'Apply event' : 'Commit'), link('after'),
      node('span', '', webhook ? 'Acknowledgement' : 'Response')
    ])
  );
}

function changedPayload(event) {
  const index = state.config.scenario === 'webhook' ? 1 : 2;
  return [event.storedFingerprint, event.fingerprint].map(value => JSON.parse(value)[index]);
}

function effectCount(run, webhook) {
  const count = run.visits.length;
  return count + ' ' + (webhook ? 'application' : 'visit') + (count === 1 ? '' : 's');
}

function showOutcome(webhook, fixed, checks) {
  const { attempts, visits, observedId, conflict } = state;
  const count = visits.length;
  const result = webhook ? 'application' : 'visit';
  const effects = count + ' ' + (webhook ? 'event application' : 'visit') + (count === 1 ? '' : 's');
  const refusal = conflict && state.trace.find(event => event.kind === 'conflict');
  const rejected = state.trace.at(-1)?.kind === 'conflict';
  const comparison = fixed
    ? `Baseline ${effectCount(baseline, webhook)} · Idempotent ${effectCount(state, webhook)}` : '';
  const message = rejected ? `409 · Original ${webhook ? 'event application' : 'visit'} preserved.`
    : !attempts ? 'Ready to send.'
    : !count ? 'Nothing reached the receiver.'
    : !observedId ? webhook ? 'Event applied. Acknowledgement lost.' : 'Visit saved. Response lost.'
    : count > 1 ? `${effects} for one ${webhook ? 'event' : 'booking'}.`
    : `${observedId} confirmed. One ${result} in ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}.`;
  const [tone, label] = rejected ? ['err', '409 Conflict']
    : !attempts ? ['info', 'Ready']
    : !observedId ? ['warn', 'Timeout']
    : count > 1 ? ['err', 'Duplicate']
    : ['ok', 'Confirmed'];
  status($('#run-status'), tone, label);
  $('#outcome').hidden = !attempts;
  $('#adapter-label').textContent = fixed ? 'Idempotent receiver' : 'Baseline receiver';
  $('#state-callout').textContent = rejected ? `Rejected the change. Kept ${observedId}.` : message;
  $('#quick-result').hidden = !attempts;
  status($('#quick-result'), tone, fixed ? comparison + (conflict ? ' · ' + label : '') : message);
  $('#compare-link').hidden = $('#probe-result').hidden = !conflict;
  if (conflict) {
    $('#probe-result').replaceChildren(
      node('b', '', `Attempt ${refusal.attempt} · 409 Conflict`),
      node('span', '', `Original ${webhook ? 'event application' : 'visit'} preserved · ${observedId}`),
      node('span', 'difference', changedPayload(refusal).join(' → '))
    );
  } else {
    $('#probe-result').replaceChildren();
  }

  for (const [id, run] of [['baseline', baseline || state], ['fixed', fixed && state]]) {
    $('#' + id + '-attempts').textContent = run ? run.attempts : '—';
    $('#' + id + '-count').textContent = run ? run.visits.length : '—';
    $('#' + id + '-duplicate').hidden = !run || run.visits.length < 2;
    $('#' + id).className = run === state ? 'dp-highlight' : '';
  }
  $('#conflict-label').textContent = webhook ? 'Original application kept' : 'Original visit kept';
  $('#conflict-label').hidden = $('#conflictRejected').hidden = !conflict;
  for (const [key, pass] of Object.entries(checks)) {
    if (attempts) status($('#' + key), pass ? 'ok' : 'err', pass ? 'PASS' : 'FAIL');
    else status($('#' + key), 'pending', 'Not run');
  }
  if (attempts) $('#announcement').textContent = `${$('#adapter-label').textContent}. ${message} ${comparison || effects}. Confirmation ${checks.completion ? 'passes' : 'fails'}. Uniqueness ${checks.uniqueness ? 'passes' : 'fails'}.`;
}

function showActions(webhook, fixed, checks, settings = state.config) {
  const { fault, retries, stableKey } = settings;
  const ready = state.phase === 'ready';
  const retried = state.phase === 'retried';
  const primary = $('#primary');
  primary.disabled = primary.hidden = fixed;
  if (ready) {
    primary.textContent = webhook ? 'Send webhook delivery' : {
      none: 'Send request', before: 'Send & drop request', after: 'Send & lose response'
    }[fault];
  } else if (!retried) {
    const action = fault === 'none' ? (webhook ? 'Deliver again' : 'Send again')
      : webhook ? 'Retry delivery' : 'Retry';
    primary.textContent = action + (retries > 1 ? ' ' + retries + ' times' : '');
  } else {
    primary.textContent = 'Replay with idempotency';
  }
  const batch = retries === 1 ? 'Retry once' : `Retry ${retries} times`;
  $('#retry-more').textContent = state.conflict
    ? `Retry original ${webhook ? 'delivery' : 'request'} × ${retries}`
    : (fixed ? 'Idempotent' : 'Baseline') + ' · ' + batch;
  $('#retry-more').hidden = !retried;
  $('#retry-more').className = fixed && (!stableKey || state.conflict) ? 'dp-btn dp-primary' : 'dp-btn';
  $('#export').disabled = ready;
  $('#probe-setting').hidden = !fixed || !stableKey;
  $('#probe-field').hidden = state.conflict;
  $('#probe').hidden = !fixed || !stableKey || state.conflict;
  probeValue.disabled = state.conflict;
  updateProbeButton();
  $('#guidance').hidden = ready || (fixed && checks.uniqueness);
  $('#guidance').textContent = $('#guidance').hidden ? '' : !retried
    ? fault === 'none' ? (webhook ? 'Acknowledged. Deliver again to check for duplicates.' : 'Confirmed. Send again to check for duplicates.')
      : 'The sender timed out. Retry and check the receiver.'
    : !fixed ? 'Replay the same attempts with a fresh receiver that stores receipts.'
    : webhook ? 'A changed event ID prevents deduplication.' : 'A changed key prevents deduplication.';
}

function fingerprintLine(label, value) {
  const line = node('p', 'fingerprint');
  const code = node('code', '', value);
  code.setAttribute('aria-label', label);
  code.addEventListener('keydown', event => {
    if (event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    code.scrollLeft = event.key === 'Home' ? 0 : code.scrollWidth;
  });
  line.append(node('span', '', label + ': '), code);
  return line;
}

function comparison(event) {
  const values = node('dl', 'compared');
  const [stored, incoming] = changedPayload(event);
  values.append(node('dt', '', 'Stored'), node('dd', '', stored),
    node('dt', '', 'Incoming'), node('dd', '', incoming));
  const raw = node('details', 'raw');
  raw.addEventListener('toggle', () => {
    if (raw.open) raw.scrollIntoView({ block: 'nearest' });
  });
  raw.append(node('summary', '', 'Raw fingerprints'),
    fingerprintLine('Stored fingerprint', event.storedFingerprint),
    fingerprintLine('Incoming fingerprint', event.fingerprint));
  return [values, raw];
}

function updateRange() {
  const trace = $('#trace');
  const rows = trace.children;
  if (!rows.length) return;
  const top = trace.scrollTop;
  const bottom = top + trace.clientHeight;
  let start = 0;
  let end = rows.length - 1;
  while (start < end && rows[start].offsetTop + rows[start].offsetHeight <= top) start++;
  while (end > start && rows[end].offsetTop >= bottom) end--;
  $('#range').textContent = `Showing ${start + 1}–${end + 1} of ${rows.length}`;
}

function jumpTo(row) {
  const target = row.querySelector('h3');
  target.focus({preventScroll: true});
  $('#trace').scrollTop = row.offsetTop;
  row.scrollIntoView({block: 'nearest'});
}

const codeSizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
  for (const {target} of entries) {
    const overflow = target.scrollWidth > target.clientWidth;
    if (overflow) target.tabIndex = 0;
    else target.removeAttribute('tabindex');
    target.parentElement.classList.toggle('scrollable', overflow);
  }
  updateRange();
});

function showEvidence(run) {
  const webhook = run.config.scenario === 'webhook';
  const fixed = run.config.adapter === 'fixed';
  const receiver = fixed ? 'Idempotent' : 'Baseline';
  $('#trace-title').textContent = run.attempts ? receiver + ' trace' : 'Event trace';
  $('#records-title').textContent = receiver + ' records';
  $('#evidence-select').hidden = !baseline;
  $('#view-baseline').setAttribute('aria-pressed', String(!fixed));
  $('#view-fixed').setAttribute('aria-pressed', String(fixed));
  $('#trace-nav').hidden = !run.attempts;
  $('#jump-conflict').hidden = !run.conflict;
  const trace = $('#trace');
  const keyLabel = webhook ? 'Event ID' : 'Operation key';
  $('#empty').hidden = !!run.attempts;
  trace.hidden = !run.attempts;
  if (!run.attempts || trace.dataset.adapter !== run.config.adapter) {
    trace.replaceChildren();
  }
  trace.dataset.adapter = run.config.adapter;
  for (const event of run.trace.slice(trace.children.length)) {
    const { kind, title, sequence, attempt, key, fingerprint } = event;
    const line = node('li', kind);
    const body = node('div');
    const heading = node('h3', '', title);
    heading.setAttribute('tabindex', '-1');
    body.append(heading);
    if (kind === 'request') {
      body.append(node('p', '', keyLabel + ': ' + key), fingerprintLine('Payload fingerprint', fingerprint));
    } else if (kind === 'conflict') {
      heading.id = 'conflict-event';
      body.append(...comparison(event));
    } else {
      body.append(node('p', '', event.detail));
    }
    const tag = node('span');
    status(tag, { drop: 'warn', conflict: 'err', request: 'info' }[kind] || 'ok', kind);
    line.append(node('span', '', '#' + String(sequence).padStart(3, '0') + ' · Try ' + attempt), body, tag);
    trace.append(line);
  }
  trace.scrollTop = trace.scrollHeight;
  $('#records').hidden = !run.visits.length;
  $('#record-type').textContent = webhook ? 'Application' : 'Visit';
  $('#visits').replaceChildren(...run.visits.map(({ id, key }) => {
    const row = node('tr');
    row.append(node('th', '', id), node('td', '', key));
    return row;
  }));
  $('#receipts').replaceChildren(...Object.entries(run.receipts).map(([key, {id, fingerprint}]) => {
    const row = node('div', 'dp-block dp-ok');
    row.append(node('b', '', 'Receipt ' + id), node('p', '', keyLabel + ': ' + key),
      fingerprintLine('Fingerprint', fingerprint));
    return row;
  }));
  codeSizes?.disconnect();
  for (const code of document.querySelectorAll('.fingerprint code')) codeSizes?.observe(code);
  updateRange();
}

$('#trace').addEventListener('scroll', updateRange);
$('#first').addEventListener('click', () => jumpTo($('#trace').firstElementChild));
$('#latest').addEventListener('click', () => jumpTo($('#trace').lastElementChild));
$('#jump-conflict').addEventListener('click', () => jumpTo($('#trace .conflict')));
$('#view-baseline').addEventListener('click', () => {
  if ($('#trace').dataset.adapter !== 'baseline') showEvidence(baseline);
});
$('#view-fixed').addEventListener('click', () => {
  if ($('#trace').dataset.adapter !== 'fixed') showEvidence(state);
});

function render() {
  const fixed = state.config.adapter === 'fixed';
  const webhook = state.config.scenario === 'webhook';
  const checks = assertions(state);
  showSample(webhook);
  showOutcome(webhook, fixed, checks);
  showActions(webhook, fixed, checks);
  showEvidence(state);
  updateSettings(state.config);
}
let lastTap = -Infinity;
function repeatedActivation(event) {
  if (event?.pointerType !== 'touch') return event?.detail > 1;
  const repeated = event.timeStamp - lastTap < 350;
  lastTap = event.timeStamp;
  return repeated;
}

$('#workbench').addEventListener('keydown', event => {
  if (event.repeat && event.key === 'Enter' && event.target.matches('button, summary'))
    event.preventDefault();
});

$('#primary').addEventListener('click', event => {
  if (repeatedActivation(event)) return;
  const moveFocus =
    document.activeElement === $('#primary') && state.phase === 'retried';
  if (state.phase === 'ready') {
    state = sendFirst(createRun(config()));
    operation.value = state.config.operationId;
  } else if (state.phase === 'sent') state = retry(state);
  else if (state.config.adapter === 'baseline') {
    baseline = structuredClone(state);
    state = replayFixed(state);
  }
  render();
  if (moveFocus) ($('#probe').hidden ? $('#retry-more') : probeValue).focus();
});
$('#retry-more').addEventListener('click', event => {
  if (repeatedActivation(event)) return;
  state = retry(state);
  render();
});
$('#probe').addEventListener('click', () => {
  const moveFocus = document.activeElement === $('#probe');
  state = probeConflict(state, probeValue.value);
  render();
  if (moveFocus && $('#probe').disabled) $('#retry-more').focus();
});
probeValue.addEventListener('input', updateProbeButton);
$('#compare-link').addEventListener('click', () => {
  if ($('#trace').dataset.adapter !== 'fixed') showEvidence(state);
  jumpTo($('#trace .conflict'));
});
function selectFault(fault) {
  for (const button of document.querySelectorAll('[data-fault]'))
    button.setAttribute('aria-pressed', String(button.dataset.fault === fault));
}

$('#reset').addEventListener('click', reset);
$('#change-key').addEventListener('click', () => {
  editingKey = true;
  updateSettings();
  operation.focus();
});
$('#restore').addEventListener('click', () => {
  operation.value = fixtures[$('#scenario').value].operation;
  changeSettings();
  operation.focus();
});
$('#start-new').addEventListener('click', () => {
  reset();
  $('#primary').focus();
});
$('#cancel').addEventListener('click', () => {
  const { scenario, operationId, retries, stableKey, fault } = state.config;
  $('#scenario').value = scenario;
  operation.value = operationId;
  $('#retries').value = String(retries);
  $('#stable-key').checked = stableKey;
  selectFault(fault);
  editingKey = false;
  changeSettings();
  $('#change-key').focus();
});
for (const button of document.querySelectorAll('[data-fault]'))
  button.addEventListener('click', () => {
    if (config().fault === button.dataset.fault) return;
    selectFault(button.dataset.fault);
    changeSettings();
  });
for (const el of [$('#stable-key'), $('#retries'), operation])
  el.addEventListener('change', changeSettings);
operation.addEventListener('input', changeSettings);
$('#scenario').addEventListener('change', () => {
  const { scenario, operationId } = state.config;
  operation.value = state.attempts && $('#scenario').value === scenario
    ? operationId : fixtures[$('#scenario').value].operation;
  changeSettings();
});
$('#export').addEventListener('click', () => {
  const blob = new Blob(
    [
      JSON.stringify(
        { current: receipt(state), baseline: baseline && receipt(baseline) },
        null,
        2
      )
    ],
    { type: 'application/json' }
  );
  const url = URL.createObjectURL(blob);
  const a = node('a', '', '');
  a.href = url;
  a.download = 'faultline-evidence.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
reset();
$('#experiment').hidden = $('#events').hidden = $('#contract').hidden = false;
$('#startup').hidden = true;
$('#revision').hidden = false;
