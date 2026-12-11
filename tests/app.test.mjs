import test from 'node:test';
import assert from 'node:assert/strict';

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
      if (selector === '#trace .empty-state')
        return (
          elements
            .get('#trace')
            .children.find((item) => item.className === 'empty-state') || null
        );
      if (selector === '#trace .empty-state .mini-flow')
        return (
          elements
            .get('#trace')
            .children.find((item) => item.className === 'empty-state')
            ?.children.find((item) => item.className === 'mini-flow') || null
        );
      if (
        selector === '#trace .empty-state h2' ||
        selector === '#trace .empty-state p'
      ) {
        const tag = selector.endsWith('h2') ? 'H2' : 'P';
        return (
          elements
            .get('#trace')
            .children.find((item) => item.className === 'empty-state')
            ?.children.find((item) => item.tagName === tag) || null
        );
      }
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
    cloneNode(deep) {
      const e = new Element(this.tagName);
      e.className = this.className;
      e._text = this._text;
      if (deep) e.children = this.children.map((c) => c.cloneNode(true));
      return e;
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
  const ids = [
    'key-label', 'payload-label', 'time-label', 'stable-label',
    'operation-id', 'operation-id-label', 'probe-setting', 'probe-value', 'probe-value-label',
    'trace',
    'scenario', 'workbench-title', 'effect-label', 'intent-label', 'fixture-key', 'fixture-service', 'fixture-slot', 'completion-label', 'uniqueness-label',
    'stable-key',
    'retries',
    'scenario-note',
    'adapter-label',
    'visit-count',
    'state-callout',
    'visits',
    'receipts',
    'conflict-assertion',
    'conflict-label',
    'conflictRejected',
    'completion',
    'uniqueness',
    'primary',
    'guidance',
    'export',
    'retry-more',
    'probe',
    'probe-result',
    'announcement',
    'reset'
  ];
  for (const id of ids) elements.set(`#${id}`, new Element());
  elements.get('#scenario').value = 'booking';
  elements.get('#stable-key').checked = true;
  elements.get('#retries').value = '1';
  const empty = new Element('li');
  empty.className = 'empty-state';
  const heading = new Element('h2');
  heading.textContent = 'Meet the uncertainty window.';
  const description = new Element('p');
  description.textContent = 'Send one request and lose its response.';
  const flow = new Element('div');
  flow.className = 'mini-flow';
  flow.textContent = 'Request → Commit × Response';
  empty.append(heading, description, flow);
  elements.get('#trace').children = [empty];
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
  assert.doesNotMatch(elements.get('#trace').textContent, /lose its response/i);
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
  assert.equal(document.activeElement, elements.get('#retry-more'));
  elements.get('#probe').click();
  assert.equal(document.activeElement, elements.get('#retry-more'));
  assert.match(
    elements.get('#announcement').textContent,
    /409.*original visit preserved/i
  );
});

test('fault controls move the break in the diagram and reset the run', async () => {
  const { document, elements, faults } = await setup();
  const flow = () => document.querySelector('#trace .empty-state .mini-flow').children;
  assert.equal(flow().findIndex((step) => step.className === 'broken'), 3);
  const primary = elements.get('#primary');
  primary.click();
  assert.equal(elements.get('#visits').children.length, 1);
  faults[1].click();
  assert.equal(flow().findIndex((step) => step.className === 'broken'), 1);
  assert.equal(elements.get('#export').disabled, true);
  primary.click();
  assert.equal(elements.get('#visits').children.length, 0);
  primary.click();
  assert.equal(elements.get('#visits').children.length, 1);
  faults[2].click();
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
  assert.equal(elements.get('#effect-label').textContent, 'visit committed');
  const value = elements.get('#probe-value');
  assert.equal(elements.get('#probe-setting').hidden, false);
  value.value = '09:30–10:00';
  value.listeners.input();
  assert.equal(elements.get('#probe').disabled, true);
  value.value = '15:30–16:00';
  value.listeners.input();
  elements.get('#probe').click();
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
  assert.equal(elements.get('#visit-count').textContent, '2');
  assert.equal(elements.get('#uniqueness').textContent, 'FAIL');
  primary.click();
  assert.equal(elements.get('#visit-count').textContent, '1');
  assert.equal(elements.get('#uniqueness').textContent, 'PASS');
  assert.match(elements.get('#receipts').textContent, /EVT-619/);
  assert.equal(elements.get('#key-label').textContent, 'Event ID');
  assert.match(elements.get('#trace').textContent, /Event ID \(operation key\): EVT-619/);
  assert.match(elements.get('#announcement').textContent, /1 event application\./);
  elements.get('#probe').click();
  assert.equal(elements.get('#conflictRejected').textContent, 'PASS');
  assert.match(elements.get('#probe-result').textContent, /Original event application preserved/);
  assert.match(elements.get('#conflict-label').textContent, /original acknowledgement and event application preserved/i);
  assert.match(elements.get('#announcement').textContent, /Original event application preserved/);
  scenario.value = 'booking'; scenario.listeners.change();
  assert.equal(elements.get('#key-label').textContent, 'Operation');
  assert.equal(elements.get('#visit-count').textContent, '0');
  assert.equal(elements.get('#receipts').textContent, '');
  assert.equal(elements.get('#conflict-assertion').hidden, true);
});

test('webhook guidance describes each fault and changed event IDs', async () => {
  const { elements, faults, document } = await setup();
  elements.get('#scenario').value = 'webhook';
  elements.get('#scenario').listeners.change();
  assert.match(document.querySelector('#trace .empty-state .mini-flow').textContent, /Delivery.*Apply event.*×.*Acknowledgement/);
  faults[1].click();
  assert.match(elements.get('#scenario-note').textContent, /delivery is lost/i);
  assert.match(document.querySelector('#trace .empty-state .mini-flow').textContent, /Delivery.*×.*Receiver/);
  faults[2].click();
  assert.match(elements.get('#scenario-note').textContent, /acknowledgement both arrive/);
  assert.match(document.querySelector('#trace .empty-state .mini-flow').textContent, /Delivery.*→.*Apply event.*→.*Acknowledgement/);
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
