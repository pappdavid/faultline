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
const emptyState = $('#trace .empty-state').cloneNode(true);
const fixtures = { booking: BOOKING, webhook: WEBHOOK };
const config = () => ({
  scenario: $('#scenario').value,
  operationId: $('#operation-id').value.trim() || fixtures[$('#scenario').value].operation,
  fault: $('[data-fault][aria-pressed="true"]').dataset.fault,
  stableKey: $('#stable-key').checked,
  retries: Number($('#retries').value)
});
const probeValue = $('#probe-value');
function updateProbeButton() {
  const { scenario } = state.config;
  const replacement = probeValue.value.trim();
  $('#probe').disabled = state.conflict || !replacement || replacement === fixtures[scenario][changedField(scenario)];
}
const faultDescriptions = {
  after:
    'The service commits a visit, then the response is dropped. The client sees a timeout.',
  before:
    'The request is lost before it reaches the receiver. No visit is committed until a retry arrives.',
  none: 'Control experiment: the request and response both arrive. Retry anyway to test duplicate protection.'
};
function reset() {
  state = createRun(config());
  $('#operation-id').value = state.config.operationId;
  probeValue.value = changedValue(state.config.scenario);
  baseline = null;
  render();
}
function node(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}
function announce(text) {
  $('#announcement').textContent = text;
}
function render(message = '') {
  const { adapter, fault, stableKey, scenario, operationId } = state.config;
  const fixed = adapter === 'fixed';
  const webhook = scenario === 'webhook';
  const fixture = fixtures[scenario];
  const count = state.visits.length;
  const effectLabel = webhook
    ? count === 1 ? 'event application' : 'event applications'
    : count === 1 ? 'visit committed' : 'visits committed';
  $('#workbench-title').textContent = webhook ? 'Webhook workbench' : 'Booking workbench';
  $('#effect-label').textContent = effectLabel;
  $('#intent-label').textContent = webhook ? 'One intended event' : 'One intended booking';
  $('#fixture-key').textContent = operationId;
  $('#fixture-service').textContent = fixture.service;
  $('#fixture-slot').textContent = fixture.slot;
  $('#operation-id-label').textContent = webhook ? 'Event ID' : 'Operation key';
  $('#probe-value-label').textContent = webhook ? 'New event type' : 'New time window';
  $('#key-label').textContent = webhook ? 'Event ID' : 'Operation';
  $('#payload-label').textContent = webhook ? 'Event type' : 'Seeded request';
  $('#time-label').textContent = webhook ? 'Occurred at' : 'Time window';
  $('#stable-label').textContent = webhook ? 'Keep the same event ID' : 'Keep the same operation key';
  $('#visits').setAttribute('aria-label', webhook ? 'Event application records' : 'Committed visit records');
  $('#completion-label').textContent = webhook ? 'Sender received acknowledgement' : 'Client has a confirmed visit';
  $('#uniqueness-label').textContent = webhook ? 'Event applied exactly once' : 'Exactly one visit exists';
  $('#conflict-label').textContent = webhook
    ? 'Changed payload refused, original acknowledgement and event application preserved'
    : 'Changed payload refused, original receipt and visit preserved';
  const started = state.phase !== 'ready';
  const retried = state.phase === 'retried';
  const checks = assertions(state);
  $('#scenario-note').textContent =
    (webhook ? {
      after: 'The receiver applies the event, but its acknowledgement is lost. The sender retries the delivery.',
      before: 'The delivery is lost before reaching the receiver. The event is applied only when a retry arrives.',
      none: 'Control experiment: the delivery and acknowledgement both arrive. Deliver again to test duplicate protection.'
    }[fault] : faultDescriptions[fault]) +
    (!stableKey
      ? webhook
        ? ' Each retry gets a new event ID, so even the fixed receiver applies the event again.'
        : ' Warning: each retry gets a new key, so even the fixed receiver will create new visits.'
      : '');
  $('#adapter-label').textContent = fixed
    ? 'FIXED / ATOMIC DEDUPLICATION'
    : 'BASELINE / NO DEDUPLICATION';
  $('#adapter-label').classList.toggle('fixed', fixed);
  $('#visit-count').textContent = state.visits.length;
  const callout = $('#state-callout');
  callout.className = 'state-callout';
  if (!started)
    callout.textContent = 'The receiver is empty. Start the experiment.';
  else if (state.visits.length > 1) {
    callout.textContent = fixed
      ? 'Different keys, duplicate intent. The contract cannot help if the caller changes its key.'
      : 'Duplicate effect. The retry created another visit for the same intended booking.';
    callout.classList.add('bad');
  } else if (!state.observedId && state.visits.length) {
    callout.textContent =
      'Committed, but unconfirmed. The client sees a timeout, not this visit.';
    callout.classList.add('warn');
  } else if (!state.visits.length) {
    callout.textContent =
      'Nothing committed. The request never reached the receiver.';
    callout.classList.add('warn');
  } else {
    callout.textContent = fixed
      ? `One visit. ${state.attempts} attempts. The client received the original result.`
      : 'One visit confirmed. An extra request is still unsafe without deduplication.';
    callout.classList.add('good');
  }
  if (state.trace.length) {
    $('#trace').replaceChildren(
      ...state.trace.map((e) => {
        const li = node('li', `event ${e.kind}`, '');
        const marker = node(
          'span',
          'event-marker',
          {
            request: '→',
            commit: '◆',
            drop: '×',
            response: '←',
            replay: '=',
            conflict: '!'
          }[e.kind]
        );
        marker.setAttribute('aria-hidden', 'true');
        const body = node('div', 'event-body', '');
        body.append(
          node(
            'span',
            'event-number',
            `${String(e.sequence).padStart(2, '0')} / ATTEMPT ${e.attempt}`
          ),
          node('strong', '', e.title),
          node('p', '', e.detail)
        );
        li.append(marker, body);
        return li;
      })
    );
  } else if (!$('#trace .empty-state')) {
    $('#trace').replaceChildren(emptyState.cloneNode(true));
  }
  if (!state.trace.length) {
    $('#trace .empty-state h2').textContent =
      fault === 'none'
        ? 'Run the control experiment.'
        : 'Meet the uncertainty window.';
    $('#trace .empty-state p').textContent =
      fault === 'none'
        ? 'Send one request and receive its response. Then retry to inspect the effect.'
        : fault === 'before'
          ? 'Send one request and lose it before it reaches the receiver. Then inspect what happened.'
          : 'Send one request and lose its response. Then inspect what actually happened.';
    const flow = $('#trace .empty-state .mini-flow');
    const parts =
      fault === 'before'
        ? [
            ['span', '', 'Request'],
            ['i', 'broken', '×'],
            ['span', '', 'Receiver']
          ]
        : [
            ['span', '', 'Request'],
            ['i', '', '→'],
            ['span', '', 'Commit'],
            [
              'i',
              fault === 'after' ? 'broken' : '',
              fault === 'after' ? '×' : '→'
            ],
            ['span', '', 'Response']
          ];
    flow.replaceChildren(
      ...parts.map(([tag, className, text]) => node(tag, className, text))
    );
  }
  $('#trace').scrollTop = $('#trace').scrollHeight;
  $('#visits').replaceChildren(
    ...state.visits.map((v) => {
      const row = node('div', 'visit-record', '');
      row.append(node('strong', '', v.id), node('span', '', v.key));
      return row;
    })
  );
  $('#receipts').replaceChildren(...Object.entries(state.receipts).map(([key, value]) =>
    node('p', 'visit-record', `Receipt · ${key} · ${value.id} · Fingerprint: ${value.fingerprint}`)
  ));
  $('#conflict-assertion').hidden = !state.conflict;
  for (const [key, pass] of Object.entries(checks)) {
    const el = $(`#${key}`);
    el.textContent = !started ? 'NOT RUN' : pass ? 'PASS' : 'FAIL';
    el.className = !started ? 'pending' : pass ? 'pass' : 'fail';
  }
  const primary = $('#primary');
  primary.disabled = fixed;
  primary.textContent = !started
    ? fault === 'none'
      ? 'Send request →'
      : fault === 'before'
        ? 'Send request & drop it →'
        : 'Send request & lose response →'
    : !retried
      ? fault === 'none'
        ? `Send ${state.config.retries === 1 ? 'the request again' : `${state.config.retries} more requests`} →`
        : `Retry ${state.config.retries === 1 ? 'the request' : `${state.config.retries} times`} →`
      : fixed
        ? 'Fixed receiver replayed ✓'
        : 'Apply idempotency & replay →';
  $('#guidance').replaceChildren(
    node('span', 'step-circle', !started ? '1' : !retried ? '2' : '3'),
    (() => {
      const span = node('span', '', '');
      span.append(
        node(
          'strong',
          '',
          !started
            ? fault === 'none'
              ? 'First, run the control.'
              : 'First, create the uncertainty.'
            : !retried
              ? fault === 'none'
                ? 'Send it again. Inspect the effect.'
                : 'Now retry. Inspect the effect.'
              : fixed
                ? checks.uniqueness
                  ? fault === 'none'
                    ? 'Same control. One committed visit.'
                    : 'Same fault. One committed visit.'
                  : 'The stable-key assumption matters.'
                : fault === 'none'
                  ? 'Run the same control through the fix.'
                  : 'Run the identical fault through the fix.'
        ),
        node(
          'small',
          '',
          !started
            ? fault === 'none'
              ? 'Send the booking and observe the response.'
              : 'Send the booking through the selected fault.'
            : !retried
              ? fault === 'none'
                ? 'The client received confirmation. Send again to inspect the extra effect.'
                : 'The client cannot infer receiver state from a timeout.'
              : fixed
                ? baseline
                  ? `Baseline: ${baseline.visits.length} committed / ${baseline.attempts} attempts. Fixed: ${count} committed / ${state.attempts} attempts. Independent runs.`
                  : 'Inspect the contract below.'
                : fault === 'none'
                  ? 'Fresh receiver state. Same control and number of extra requests.'
                  : 'Fresh receiver state. Same fault and retry count.'
        )
      );
      return span;
    })()
  );
  if (webhook && !started) {
    primary.textContent = 'Send webhook delivery →';
    $('#trace .empty-state p').textContent = fault === 'after'
      ? 'Deliver one event and lose its acknowledgement. Then inspect what the receiver applied.'
      : fault === 'before'
        ? 'Lose one delivery before it reaches the receiver. Then retry the event.'
        : 'Deliver one event and receive its acknowledgement. Then deliver it again.';
    const flow = $('#trace .empty-state .mini-flow');
    flow.replaceChildren(
      node('span', '', 'Delivery'),
      node('i', fault === 'before' ? 'broken' : '', fault === 'before' ? '×' : '→'),
      node('span', '', fault === 'before' ? 'Receiver' : 'Apply event'),
      ...(fault === 'before' ? [] : [
        node('i', fault === 'after' ? 'broken' : '', fault === 'after' ? '×' : '→'),
        node('span', '', 'Acknowledgement')
      ])
    );
    $('#guidance').replaceChildren(node('span', 'step-circle', '1'), node('span', '', 'Send the event through the selected fault.'));
  }
  if (webhook && started) {
    callout.textContent = state.visits.length > 1
      ? fixed
        ? 'Different event IDs. The receiver applies each as a new event.'
        : 'Duplicate event application. The receiver applied the event on multiple deliveries.'
      : !state.observedId && state.visits.length
        ? 'Event applied. Acknowledgement missing.'
        : state.visits.length
          ? fixed
            ? 'One event application. The sender received the original acknowledgement.'
            : 'One event application. The sender received an acknowledgement.'
          : 'The delivery did not reach the receiver.';
    $('#guidance').replaceChildren(
      node('span', 'step-circle', !retried ? '2' : '3'),
      node('span', '', !retried
        ? fault === 'none'
          ? 'Deliver again and inspect the event applications.'
          : 'Retry the delivery and inspect the event applications.'
        : fixed
          ? checks.uniqueness
            ? 'The recorded event ID returns the original acknowledgement.'
            : 'A changed event ID prevents deduplication.'
          : 'Replay the same deliveries with event ID deduplication.')
    );
    if (!retried) primary.textContent = fault === 'none'
      ? `Deliver again${state.config.retries > 1 ? ` ${state.config.retries} times` : ''} →`
      : `Retry delivery${state.config.retries > 1 ? ` ${state.config.retries} times` : ''} →`;
  }
  $('#export').disabled = !started;
  $('#retry-more').hidden = !retried;
  $('#probe').hidden = !fixed || !stableKey || !state.visits.length;
  $('#probe-setting').hidden = $('#probe').hidden;
  probeValue.disabled = state.conflict;
  updateProbeButton();
  $('#probe-result').textContent = state.conflict
    ? webhook
      ? '409 received. Original event application preserved.'
      : '409 received. Original visit preserved.'
    : '';
  announce(
    message || (state.conflict ? $('#probe-result').textContent : '') ||
      (!started
        ? 'Experiment reset.'
        : `${fixed ? 'Fixed receiver' : 'Baseline'}: ${count} ${effectLabel}. Completion ${checks.completion ? 'passes' : 'fails'}. Uniqueness ${checks.uniqueness ? 'passes' : 'fails'}.`)
  );
}
$('#primary').addEventListener('click', () => {
  const moveFocus =
    document.activeElement === $('#primary') && state.phase === 'retried';
  if (state.phase === 'ready') state = sendFirst(state);
  else if (state.phase === 'sent') state = retry(state);
  else if (state.config.adapter === 'baseline') {
    baseline = structuredClone(state);
    state = replayFixed(state);
  }
  render();
  if (moveFocus && $('#primary').disabled) $('#retry-more').focus();
});
$('#retry-more').addEventListener('click', () => {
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
$('#reset').addEventListener('click', reset);
for (const button of document.querySelectorAll('[data-fault]'))
  button.addEventListener('click', () => {
    for (const b of document.querySelectorAll('[data-fault]')) {
      b.setAttribute('aria-pressed', String(b === button));
      b.classList.toggle('selected', b === button);
    }
    reset();
  });
for (const el of [$('#stable-key'), $('#retries'), $('#operation-id')])
  el.addEventListener('change', reset);
$('#scenario').addEventListener('change', () => {
  $('#operation-id').value = fixtures[$('#scenario').value].operation;
  reset();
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
