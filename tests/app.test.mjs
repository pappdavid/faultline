import test from 'node:test';
import assert from 'node:assert/strict';

import { readFile } from 'node:fs/promises';

// A small DOM harness for the standalone module.
async function setup() {
  const elements = new Map();
  const downloads = [];
  const document = {
    activeElement: null,
    createElement: (tag) => new Element(tag),
    querySelector(selector) {
      if (selector === '[data-fault][aria-pressed="true"]')
        return faults.find(
          (item) => item.attributes['aria-pressed'] === 'true'
        );
      return elements.get(selector) || null;
    },
    querySelectorAll(selector) {
      return selector === '[data-fault]' ? faults : [];
    }
  };
  class Element {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.attributes = {};
      this.dataset = {};
      this.listeners = {};
      this._text = '';
      this.className = '';
      this.hidden = false;
      this._disabled = false;
      this.value = '';
      this.checked = false;
      this.classList = { toggle: () => {}, add: () => {} };
    }
    set textContent(value) {
      this._text = String(value);
      this.children = [];
    }
    get textContent() {
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    set disabled(value) {
      this._disabled = value;
      if (value && document.activeElement === this)
        document.activeElement = null;
    }
    get disabled() {
      return this._disabled;
    }
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
    replaceChildren(...nodes) {
      this._text = '';
      this.children = nodes;
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    }
    focus() {
      if (!this.disabled && !this.hidden) document.activeElement = this;
    }
    click() {
      if (this.disabled || this.hidden) return;
      if (this.tagName === 'A') downloads.push({ name: this.download, url: this.href });
      this.focus();
      this.listeners.click?.();
    }
  }
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) elements.set('#' + id, new Element());
  elements.get('#operation-id').value = 'WORK-318';
  elements.get('#scenario').value = 'booking';
  elements.get('#stable-key').checked = true;
  elements.get('#retries').value = '1';
  const faults = ['after', 'before', 'none'].map((name) => {
    const e = new Element('button');
    e.dataset.fault = name;
    e.setAttribute('aria-pressed', String(name === 'after'));
    return e;
  });
  globalThis.document = document;
  await import(`../app.mjs?test=${Math.random()}`);
  return { document, elements, faults, downloads };
}

test('no-fault send confirms the first visit and resending creates a duplicate', async () => {
  const { elements, faults } = await setup();
  faults[2].click();
  assert.doesNotMatch(elements.get('#scenario-note').textContent, /lose its response/i);
  assert.doesNotMatch(elements.get('#guidance').textContent, /uncertainty/i);
  const primary = elements.get('#primary');
  primary.click();
  assert.equal(elements.get('#visits').children.length, 1);
  assert.equal(elements.get('#completion').textContent, 'PASS');
  assert.doesNotMatch(elements.get('#guidance').textContent, /timeout/i);
  assert.match(elements.get('#guidance').textContent, /confirm|arriv/i);
  primary.click();
  assert.equal(elements.get('#visits').children.length, 2);
  assert.equal(elements.get('#uniqueness').textContent, 'FAIL');
});

test('fixed replay and conflict keep focus usable and announce the conflict', async () => {
  const { document, elements } = await setup();
  const primary = elements.get('#primary');
  primary.click();
  primary.click();
  primary.click();
  assert.equal(document.activeElement, elements.get('#probe-value'));
  elements.get('#probe').click();
  assert.equal(document.activeElement, elements.get('#retry-more'));
  assert.match(
    elements.get('#announcement').textContent,
    /409.*original visit preserved/i
  );
  elements.get('#retry-more').click();
  assert.equal(elements.get('#run-status').textContent, 'Confirmed');
  assert.match(elements.get('#announcement').textContent, /VIS-742 confirmed/);
  assert.doesNotMatch(elements.get('#announcement').textContent, /409/);
  assert.match(elements.get('#probe-result').textContent, /Attempt 3 · 409/);
  assert.match(elements.get('#trace').children.at(-1).textContent, /200 received/);
});

test('fault changes keep evidence until a new run starts', async () => {
  const { elements, faults } = await setup();
  const flow = () => elements.get('#flow').children;
  assert.equal(flow().findIndex((step) => step.className === 'broken'), 3);
  const primary = elements.get('#primary');
  primary.click();
  assert.equal(elements.get('#visits').children.length, 1);
  faults[0].click();
  assert.equal(elements.get('#pending').hidden, true);
  faults[1].click();
  assert.equal(elements.get('#export').disabled, false);
  assert.equal(elements.get('#visits').children.length, 1);
  elements.get('#start-new').click();
  assert.equal(flow().findIndex((step) => step.className === 'broken'), 1);
  assert.equal(elements.get('#export').disabled, true);
  primary.click();
  assert.equal(elements.get('#visits').children.length, 0);
  primary.click();
  assert.equal(elements.get('#visits').children.length, 1);
  faults[2].click();
  elements.get('#start-new').click();
  assert.equal(flow().length, 5);
  assert.equal(flow().some((step) => step.className === 'broken'), false);
});


test('attempts and receipts show compared fingerprints and conflict assertion', async () => {
  const { elements } = await setup();
  const operation = elements.get('#operation-id');
  operation.value = 'WORK-619';
  operation.listeners.change();
  const primary = elements.get('#primary');
  primary.click(); primary.click(); primary.click();
  assert.match(elements.get('#trace').textContent, /Operation key: WORK-619.*Payload fingerprint:/);
  assert.match(elements.get('#receipts').textContent, /WORK-619.*Fingerprint:/);
  assert.equal(elements.get('#effect-label').textContent, 'Visits');
  const value = elements.get('#probe-value');
  assert.equal(elements.get('#probe-setting').hidden, false);
  assert.equal(elements.get('#probe-value-label').textContent, 'New time window');
  value.value = '09:30–10:00';
  value.listeners.input();
  assert.equal(elements.get('#probe').disabled, true);
  value.value = '15:30–16:00';
  value.listeners.input();
  elements.get('#probe').click();
  assert.match(elements.get('#probe-result').textContent, /09:30–10:00 → 15:30–16:00/);
  assert.match(elements.get('#trace').textContent, /Stored fingerprint:.*09:30.*Incoming fingerprint:.*15:30/);
  assert.equal(elements.get('#conflictRejected').textContent, 'PASS');
});

test('evidence download contains the visible replay, baseline and assertions', async () => {
  const { elements, downloads } = await setup();
  const download = elements.get('#export');
  assert.equal(download.disabled, true);
  const primary = elements.get('#primary');
  primary.click();
  primary.click();
  download.click();
  primary.click();
  elements.get('#retry-more').click();
  elements.get('#probe').click();
  download.click();
  assert.equal(downloads.length, 2);
  const [initial, evidence] = await Promise.all(downloads.map(async ({ name, url }) => {
    assert.equal(name, 'faultline-evidence.json');
    const response = await fetch(url);
    assert.equal(response.headers.get('content-type'), 'application/json');
    return response.json();
  }));
  assert.equal(initial.baseline, null);
  assert.equal(initial.current.visits.length, 2);
  assert.equal(initial.current.assertions.uniqueness, false);
  assert.deepEqual(evidence.baseline, initial.current);
  const { current } = evidence;
  const stored = current.receipts['WORK-318'];
  assert.equal(current.visits.length, 1);
  assert.equal(stored.id, current.observedId);
  const requests = current.trace.filter(({ kind }) => kind === 'request');
  assert.equal(requests.length, 4);
  for (const request of requests.slice(0, -1)) {
    assert.equal(request.key, 'WORK-318');
    assert.equal(request.fingerprint, stored.fingerprint);
  }
  const refusal = current.trace.at(-1);
  assert.equal(refusal.status, 409);
  assert.equal(refusal.storedFingerprint, stored.fingerprint);
  assert.equal(refusal.fingerprint, requests.at(-1).fingerprint);
  assert.notEqual(refusal.fingerprint, stored.fingerprint);
  assert.equal(current.assertions.conflictRejected, true);
  elements.get('#reset').click();
  assert.equal(download.disabled, true);
});


test('webhook scenario displays duplicate delivery and fixed replay', async () => {
  const { elements } = await setup();
  const scenario = elements.get('#scenario');
  scenario.value = 'webhook'; scenario.listeners.change();
  const eventId = elements.get('#operation-id');
  assert.equal(eventId.value, 'EVT-482');
  eventId.value = 'EVT-619';
  eventId.listeners.change();
  const primary = elements.get('#primary');
  primary.click();
  assert.match(elements.get('#trace').textContent, /Acknowledgement lost/);
  primary.click();
  assert.equal(elements.get('#baseline-count').textContent, '2');
  assert.equal(elements.get('#uniqueness').textContent, 'FAIL');
  primary.click();
  assert.equal(elements.get('#fixed-count').textContent, '1');
  assert.equal(elements.get('#baseline-count').textContent, '2');
  assert.equal(elements.get('#fixed-attempts').textContent, '2');
  assert.equal(elements.get('#baseline-attempts').textContent, '2');
  assert.equal(elements.get('#trace').children.length, 6);
  assert.equal(elements.get('#uniqueness').textContent, 'PASS');
  assert.match(elements.get('#receipts').textContent, /EVT-619/);
  assert.equal(elements.get('#key-label').textContent, 'Event ID');
  assert.match(elements.get('#trace').textContent, /Event ID: EVT-619/);
  assert.match(elements.get('#announcement').textContent, /Baseline 2 applications · Idempotent 1 application/);
  elements.get('#probe').click();
  assert.equal(elements.get('#conflictRejected').textContent, 'PASS');
  assert.match(elements.get('#probe-result').textContent, /Original event application preserved/);
  assert.match(elements.get('#conflict-label').textContent, /original application kept/i);
  assert.match(elements.get('#announcement').textContent, /Original event application preserved/);
  scenario.value = 'booking'; scenario.listeners.change();
  assert.equal(elements.get('#export').disabled, false);
  elements.get('#start-new').click();
  assert.equal(elements.get('#key-label').textContent, 'Operation');
  assert.equal(elements.get('#baseline-count').textContent, '0');
  assert.equal(elements.get('#receipts').textContent, '');
  assert.equal(elements.get('#conflictRejected').hidden, true);
});

test('webhook guidance describes each fault and changed event IDs', async () => {
  const { elements, faults } = await setup();
  elements.get('#scenario').value = 'webhook';
  elements.get('#scenario').listeners.change();
  assert.match(elements.get('#flow').textContent, /Delivery.*Apply event.*×.*Acknowledgement/);
  faults[1].click();
  assert.match(elements.get('#scenario-note').textContent, /delivery is lost/i);
  assert.match(elements.get('#flow').textContent, /Delivery.*×.*Receiver/);
  faults[2].click();
  assert.match(elements.get('#scenario-note').textContent, /acknowledgement both arrive/);
  assert.match(elements.get('#flow').textContent, /Delivery.*→.*Apply event.*→.*Acknowledgement/);
  elements.get('#stable-key').checked = false;
  elements.get('#stable-key').listeners.change();
  const primary = elements.get('#primary');
  primary.click();
  assert.match(primary.textContent, /Deliver again/);
  assert.match(elements.get('#guidance').textContent, /Deliver again/);
  primary.click(); primary.click();
  assert.equal(elements.get('#uniqueness').textContent, 'FAIL');
  assert.match(elements.get('#guidance').textContent, /changed event ID prevents deduplication/);
  assert.doesNotMatch(elements.get('#state-callout').textContent, /without an acknowledgement|visit/i);
});
