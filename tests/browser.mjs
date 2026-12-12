export default async function checkDemo(page) {
  const origin = 'http://127.0.0.1:4173';
  const base = '/demos/faultline/';
  const errors = [];
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const test = await page.context().browser().newPage({ hasTouch: true, reducedMotion: 'reduce' });
  test.setDefaultTimeout(4500);
  test.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  test.on('pageerror', error => errors.push(error.message));
  const el = selector => test.locator(selector);
  const equal = async (selector, value) => {
    const actual = await el(selector).textContent();
    check(actual === value, selector + ' expected ' + value + ', saw ' + actual);
  };
  async function checkWidth(step) {
    await test.evaluate(() => document.fonts.ready);
    const widths = await test.evaluate(() => [
      innerWidth, document.documentElement.scrollWidth, document.body.scrollWidth,
      document.querySelector('.dp-hud').scrollWidth, document.querySelector('.dp-nav').scrollWidth
    ]);
    check(widths.every(width => width === widths[0]), step + ' overflow: ' + widths);
    check(!errors.length, errors.join('\n'));
  }
  async function exportRun() {
    const download = test.waitForEvent('download');
    await el('#export').click();
    const file = await download;
    check(file.suggestedFilename() === 'faultline-evidence.json', 'Evidence filename');
    const stream = await file.createReadStream();
    stream.setEncoding('utf8');
    let body = '';
    for await (const chunk of stream) body += chunk;
    return JSON.parse(body);
  }
  async function checkStartup() {
    // Use a separate page for the deliberately failed script request.
    const loading = await page.context().browser().newPage();
    loading.setDefaultTimeout(4500);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    try {
      await loading.route('**/faultline.js', async route => {
        await pending;
        await route.abort();
      }, { times: 1 });
      await loading.goto(origin + '/index.html', { waitUntil: 'commit' });
      await loading.locator('#startup-message').waitFor();
      check(await loading.locator('#primary').isDisabled(), 'Disabled during startup');
      check(await loading.locator('#revision').isHidden(), 'Build hidden until ready');
      release();
      await loading.locator('#reload').waitFor();
      check(await loading.locator('#primary').isDisabled(), 'Disabled after failed startup');
      await loading.locator('#reload').click();
      await loading.locator('#primary:enabled').waitFor();
    } finally {
      release();
      await loading.close();
    }
  }

  async function checkInvalidKeyReset() {
    // Visit every directed transition between the three drop points.
    for (const scenario of ['booking', 'webhook']) {
      await el('#scenario').selectOption(scenario);
      const key = scenario === 'booking' ? 'BOOK-CUSTOM' : 'EVT-CUSTOM';
      await el('#operation-id').fill(key);
      for (const fault of ['none', 'before', 'after', 'before', 'none', 'after']) {
        await el('#operation-id').fill('');
        await el('[data-fault=' + fault + ']').click();
        const note = await el('#scenario-note').textContent();
        const label = await el('#primary').textContent();
        const flow = await el('#flow').textContent();
        await el('#reset').press('Enter');
        await equal('#scenario-note', note);
        await equal('#primary', label);
        await equal('#flow', flow);
        await equal('#fixture-key', key);
        check(await el('[aria-pressed=true][data-fault=' + fault + ']').count(), 'Keep visible fault');
        check((await el('#announcement').textContent()).includes(note), 'Reset announces the selected fault');
        await el('#primary').click();
        await equal('#baseline-count', fault === 'before' ? '0' : '1');
        await equal('#completion', fault === 'none' ? 'PASS' : 'FAIL');
        await el('#reset').click();
      }
    }
    await el('#scenario').selectOption('booking');
    await el('#operation-id').fill('x'.repeat(65));
    await el('#retries').selectOption('3');
    await el('#stable-key').uncheck();
    await el('#reset').click();
    check(await el('#key-warning').isVisible(), 'Keep changing keys on reset');
    await el('#primary').click();
    await equal('#primary', 'Retry 3 times');
    await el('#primary').click();
    await equal('#baseline-count', '4');
    check((await el('#visits').textContent()).includes('-retry-'), 'Apply changing keys');
    await test.reload();
  }

  async function checkPreviewAnnouncements() {
    for (const scenario of ['booking', 'webhook']) {
      await el('#scenario').selectOption(scenario);
      await el('#operation-id').fill(scenario === 'booking' ? '' : '\u200b');
      for (const fault of ['before', 'after', 'none', 'after']) {
        await el('[data-fault=' + fault + ']').press('Enter');
        const note = await el('#scenario-note').textContent();
        const speech = await el('#announcement').textContent();
        check(speech.includes(note), 'Expected announcement for ' + note + ' Got ' + speech);
        check(await el('#primary').isDisabled(), 'Fault changes keep invalid input blocked');
      }
      await el('#restore').click();
      await equal('#run-status', 'Ready');
      check((await el('#announcement').textContent()).includes('Ready'), 'Restore announces readiness');
    }
    await test.reload();
  }

  async function holdEnter(selector, count = 3) {
    await el(selector).focus();
    for (let i = 0; i < count; i++) await test.keyboard.down('Enter');
    await test.keyboard.up('Enter');
  }

  async function checkEvidenceControls() {
    await el('#retries').selectOption('5');
    for (let i = 0; i < 3; i++) await el('#primary').click();
    await holdEnter('#probe');
    await equal('#run-status', '409 Conflict');
    await equal('#fixed-attempts', '7');
    await el('#compare-link').click();
    await holdEnter('.raw summary', 2);
    check(await el('.raw[open]').count(), 'Held Enter should expand fingerprints only once');
    await el('.raw summary').press('Enter');
    check(!await el('.raw[open]').count(), 'A fresh press closes the fingerprints');

    const downloads = [];
    const collect = file => downloads.push(file);
    test.on('download', collect);
    const saved = test.waitForEvent('download');
    await holdEnter('#export');
    check(await (await saved).failure() === null, 'Keyboard download completed');
    test.off('download', collect);
    check(downloads.length === 1, 'Held Enter saved ' + downloads.length + ' files');

    for (const receiver of ['baseline', 'fixed']) {
      const selector = '#view-' + receiver;
      await el(selector).click();
      await el('#first').click();
      const position = await el('#trace').evaluate(e => e.scrollTop);
      await el('#change-key').click();
      await el('#operation-id').fill('');
      await el('[data-fault=before]').click();
      await holdEnter('#cancel');
      check(await el('#pending').isHidden(), 'Held Enter cancels once');
      check(await el(selector).getAttribute('aria-pressed') === 'true', 'Cancel keeps receiver');
      await equal('#run-status', '409 Conflict');
      check(await el('#trace').evaluate(e => e.scrollTop) === position, 'Cancel keeps first event');
      await el(selector).press('Enter');
      check(await el('#trace').evaluate(e => e.scrollTop) === position, 'Reselecting ' + receiver + ' moved the trace');
    }
    await test.reload();
  }

  async function checkExpandedValues() {
    const visible = await el('.raw').evaluate(async details => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const pane = details.closest('#trace').getBoundingClientRect();
      const bounds = details.getBoundingClientRect();
      return details.open && bounds.top >= pane.top && bounds.bottom <= pane.bottom;
    });
    check(visible, 'Expanded values are clipped by the trace');
  }

  async function checkFingerprintLayout(width) {
    for (let i = 0; i < 3; i++) await el('#primary').click();
    await el('#probe').click();
    await el('#compare-link').click();
    await el('.raw summary').click();
    await checkExpandedValues();
    const lines = await el('.fingerprint code').evaluateAll(nodes => nodes.map(code => {
      const label = code.previousElementSibling;
      return {
        width: code.clientWidth,
        overflows: code.scrollWidth > code.clientWidth,
        focusable: code.tabIndex === 0,
        cue: code.parentElement.classList.contains('scrollable'),
        wraps: label.offsetHeight > parseFloat(getComputedStyle(label).lineHeight) + 1
      };
    }));
    check(lines.length === 6, 'Three requests, two compared fingerprints and a receipt');
    for (const line of lines) {
      if (width === 1280) {
        check(line.width >= 434 && !line.overflows, 'Default booking needs scrolling at ' + line.width + 'px');
      }
      check(line.focusable === line.overflows && line.cue === line.overflows, 'Only overflow needs focus and a cue');
      check(!line.wraps, 'Fingerprint cue stays on one line');
    }
    await test.reload();
  }

  async function checkRunChanges() {
    const key = el('#operation-id');
    for (const invalid of ['', '   ', '\u200b'.repeat(5), 'A'.repeat(65)]) {
      await key.fill(invalid);
      check(await key.inputValue() === invalid, 'Retain the complete input');
      check(await el('#primary').isDisabled() && await el('#key-error').isVisible(), 'Invalid operation key');
    }
    await key.fill('');
    await el('[data-fault=none]').click();
    await equal('#primary', 'Send request');
    await equal('#run-status', 'Check key');
    await equal('#fixture-key', '—');
    check(!await el('#flow .broken').count() && await el('#primary').isDisabled(), 'Invalid key with no fault');
    await el('#restore').click();
    await equal('#run-status', 'Ready');
    await equal('#fixture-key', 'WORK-318');
    await el('[data-fault=after]').click();
    check(await key.inputValue() === 'WORK-318', 'Restore sample');
    await holdEnter('#primary');
    await equal('#run-status', 'Timeout');
    await equal('#baseline-attempts', '1');
    await test.keyboard.press('Enter');
    await equal('#baseline-attempts', '2');
    await test.keyboard.press('Enter');
    await equal('#fixed-count', '1');
    await el('#reset').click();

    const before = await el('#reset').boundingBox();
    for (const clickCount of [2, 3]) {
      await el('#primary').click({ clickCount, position: { x: 16, y: 16 } });
      await equal('#run-status', 'Timeout');
      await equal('#baseline-attempts', '1');
      const after = await el('#reset').boundingBox();
      check(before.x === after.x && before.y === after.y, 'Reset stays put');
      if (clickCount === 2) await el('#reset').click();
    }
    await el('#primary').click();
    check(await key.evaluate(e => e.readOnly), 'Lock active key');
    await el('[data-fault=after]').click();
    await equal('#baseline-count', '2');
    await el('#change-key').click();
    await key.fill(' WORK-318 ');
    check(await el('#start-new').isDisabled(), 'Ignore normalized key');
    await key.fill('OTHER-123');
    check(await el('#primary').isHidden(), 'Suspend replay while editing');
    const first = await exportRun();
    check(first.current.visits.length === 2 && first.current.visits[0].key === 'WORK-318', 'Export locked key');
    await el('#cancel').click();
    await el('#primary').click();
    await el('[data-fault=after]').click();
    await equal('#fixed-count', '1');
    const replay = await exportRun();
    await el('#retries').selectOption('5');
    await el('#stable-key').uncheck();
    await el('[data-fault=before]').click();
    await el('#scenario').selectOption('webhook');
    check(await el('#pending').isVisible(), 'Stage config changes');
    check(await el('#actions').isHidden(), 'Suspend actions until settings are applied');
    check(JSON.stringify(await exportRun()) === JSON.stringify(replay), 'Keep evidence while editing');
    await el('#cancel').click();
    check(await key.inputValue() === 'WORK-318' && await el('#stable-key').isChecked(), 'Cancel settings');
    await el('#change-key').click();
    await key.fill('NEW-123');
    await el('#start-new').click();
    await equal('#run-status', 'Ready');
    check(await el('#export').isDisabled(), 'Clear after explicit restart');
    await el('#primary').click();
    await equal('#fixture-key', 'NEW-123');
    await el('#reset').click();
    await el('#restore').click();
  }
  try {
    await checkStartup();
    await test.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || !url.pathname.startsWith(base)) {
        errors.push('Unexpected request ' + url);
        return route.abort();
      }
      return route.continue({ url: origin + '/' + url.pathname.slice(base.length) });
    });
    for (const width of [390, 360, 1280]) {
      await test.setViewportSize({ width, height: 800 });
      await test.goto(origin + base + 'index.html?from=projects');
      check(await test.title() === 'Faultline · David Papp', 'Page title');
      await equal('#run-status', 'Ready');
      await checkWidth('ready');
      check(await el('#quick-result').isHidden(), 'Single ready state');
      check(await test.evaluate(() => document.fonts.check('16px "JetBrains Mono"')), 'Local font');
      await test.keyboard.press('Tab');
      await test.keyboard.press('Enter');
      check(await el('#workbench:focus').count(), 'Skip link focus');
      await checkInvalidKeyReset();
      await checkPreviewAnnouncements();
      await checkFingerprintLayout(width);
      await checkEvidenceControls();
      await checkRunChanges();
      for (const [fault, count] of [['before', '0'], ['none', '1'], ['after', '1']]) {
        await el('[data-fault="' + fault + '"]').tap();
        await el('#primary').tap();
        await equal('#baseline-count', count);
        await equal('#completion', fault === 'none' ? 'PASS' : 'FAIL');
        await checkWidth(fault);
        await el('#reset').click();
      }
      for (const scenario of ['booking', 'webhook']) {
        const hook = scenario === 'webhook';
        const key = hook ? '受領_é_🚲_'.repeat(7) : 'BOOK-' + 'X'.repeat(59);
        const retries = hook ? 2 : 5;
        await el('#scenario').selectOption(scenario);
        await el('#retries').selectOption(String(retries));
        await test.getByLabel(hook ? 'Event ID' : 'Operation key', {exact: true}).fill(key);
        await el('#primary').click();
        await equal('#run-status', 'Timeout');
        await equal('#fixture-key', key);
        await checkWidth('timeout');
        await el('#primary').press('Enter');
        await equal('#baseline-count', String(retries + 1));
        await equal('#uniqueness', 'FAIL');
        await checkWidth('duplicate');
        const before = await exportRun();
        await el('#primary').click();
        check(await el('#probe-value:focus').count(), 'Replay focus');
        await equal('#fixed-count', '1');
        await equal('#uniqueness', 'PASS');
        check(await el('#compare-link').isHidden() && await el('#jump-conflict').isHidden(), 'No refusal yet');
        const comparison = await el('#quick-result').textContent();
        check(comparison.includes('Baseline ' + (retries + 1)) && comparison.includes('Idempotent 1'), 'Replay comparison');
        if (width === 390) {
          const box = await el('#quick-result').boundingBox();
          check(box.y >= 32 && box.y + box.height <= 744, 'Comparison in phone viewport');
        }
        await el('#retry-more').click();
        await checkWidth('replay');
        const input = test.getByLabel(hook ? 'New event type' : 'New time window');
        for (const value of ['', 'Y'.repeat(65), hook ? 'invoice.paid' : '09:30–10:00']) {
          await input.fill(value);
          check(await el('#probe').isDisabled() && await el('#probe-help').isVisible(), 'Invalid payload');
          if (width === 1280) {
            const bottom = await el('#probe-help').evaluate(e => e.getBoundingClientRect().bottom + scrollY);
            check(bottom <= 800, 'Payload correction fits the first desktop viewport');
          }
        }
        const change = hook ? 'invoice.reconciled_' + '界'.repeat(45) : '16:40–17:10';
        await input.fill(change);
        await el('#probe').click();
        await equal('#conflictRejected', 'PASS');
        await equal('#run-status', '409 Conflict');
        check(await el('#retry-more:focus').count(), 'Conflict focus');
        await checkWidth('conflict');
        check((await el('#probe-result').textContent()).includes(change), 'Visible changed value');
        await el('#view-baseline').click();
        const savedTop = await el('#trace').evaluate(trace => {
          trace.scrollTop = 42;
          return trace.scrollTop;
        });
        check(savedTop > 0, 'Scrolled baseline trace');
        await el('#retries').selectOption('1');
        await el('#cancel').click();
        await equal('#trace-title', 'Baseline trace');
        check(await el('#trace').evaluate(trace => trace.scrollTop) === savedTop, 'Cancel keeps trace position');
        await el('#compare-link').click();
        check(await el('#conflict-event:focus').count(), 'Conflict heading focus');
        const pair = el('#trace .conflict dd');
        check(await pair.count() === 2, 'Compared fields');
        for (const [index, value] of [hook ? 'invoice.paid' : '09:30–10:00', change].entries()) {
          const field = pair.nth(index);
          check(await field.textContent() === value, 'Compared field value');
          const painted = await field.evaluate(element => {
            const rect = element.getBoundingClientRect();
            const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return element.checkVisibility({opacityProperty: true, visibilityProperty: true}) &&
              element.contains(top) && element.scrollWidth <= element.clientWidth;
          });
          check(painted, 'Compared value is not visible in trace');
        }
        const summaryVisible = await el('#trace .conflict summary').evaluate(async summary => {
          // Wait for the overflow cues to settle before measuring the selected event.
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const trace = summary.closest('#trace').getBoundingClientRect();
          const box = summary.getBoundingClientRect();
          return box.top >= trace.top && box.bottom <= trace.bottom &&
            summary.contains(document.elementFromPoint(box.x + 8, box.bottom - 1));
        });
        check(summaryVisible, 'Raw fingerprints visible before Tab');
        await test.keyboard.press('Tab');
        check(await el('#trace .conflict summary:focus').count(), 'Raw comparison follows heading');
        await test.keyboard.press('Enter');
        await checkExpandedValues();
        const code = el('#trace .conflict code').last();
        await test.waitForFunction(() => {
          const line = document.querySelector('.conflict code:last-of-type');
          return line.scrollWidth <= line.clientWidth || line.tabIndex === 0;
        });
        check(await code.evaluate(line => {
          const label = line.previousElementSibling;
          return label.offsetHeight <= parseFloat(getComputedStyle(label).lineHeight) + 1;
        }), 'Long fingerprint cue fits on one line');
        if (await code.evaluate(line => line.scrollWidth > line.clientWidth)) {
          await code.focus();
          await test.keyboard.press('End');
          await test.waitForFunction(() => document.activeElement.scrollLeft > 0);
          await test.keyboard.press('Home');
          await test.waitForFunction(() => document.activeElement.scrollLeft === 0);
        }
        await checkWidth('fingerprints');
        const { baseline, current } = await exportRun();
        check(JSON.stringify(before.current) === JSON.stringify(baseline), 'Baseline changed');
        const conflict = current.trace.at(-1);
        check(current.visits.length === 1 && current.receipts[key].id === (hook ? 'APP-742' : 'VIS-742'), 'Receipt');
        check(conflict.status === 409 && conflict.fingerprint.includes(change), 'Incoming fingerprint');
        check(conflict.storedFingerprint === current.receipts[key].fingerprint, 'Stored fingerprint');
        check(current.trace.filter(e => e.kind === 'request').length === 2 * retries + 2, 'Attempt count');
        await el('#trace').focus();
        await test.keyboard.press('Home');
        await test.waitForFunction(() => document.querySelector('#trace').scrollTop === 0);
        await el('#view-baseline').click();
        await equal('#trace-title', 'Baseline trace');
        check(await el('#visits tr').count() === retries + 1, 'Baseline records');
        check(!await el('.conflict').count(), 'Baseline trace only');
        await el('#view-fixed').click();
        await equal('#records-title', 'Idempotent records');
        check(await el('#visits tr').count() === 1, 'Protected records');
        for (const [button, row] of [['first', ':first-child'], ['latest', ':last-child'], ['jump-conflict', '.conflict']]) {
          await el('#' + button).click();
          check(await el('#trace li' + row + ' h3:focus').count(), button + ' event focus');
        }
        await el('#retry-more').click();
        await equal('#run-status', 'Confirmed');
        check(!/409/.test(await el('#announcement').textContent()), 'Latest retry announcement');
        check((await exportRun()).current.trace.at(-1).title.includes('200 received'), 'Latest response');
        await el('#reset').click();
        check(await el('#export').isDisabled() && await el('#trace').isHidden(), 'Reset');
      }
      await el('#stable-key').uncheck();
      for (let i = 0; i < 3; i++) await el('#primary').click();
      await equal('#fixed-count', '3');
      check(await el('#receipts > div').count() === 3, 'One receipt per ID');
      await checkWidth('changed event IDs');
    }
    await el('a[href="#contract"]').click();
    check(await el('#contract:focus').count(), 'Contract focus');
    await el('.dp-footer a[href="#workbench"]').click();
    await equal('#fixed-count', '3');
    check(await el('#workbench:focus').count(), 'Return to experiment');
    await test.reload();
    await test.keyboard.press('j');
    check(await el('.dp-tab:focus').count(), 'J enters navigation');
    await test.keyboard.press('k');
    check(await el('.dp-tab[aria-current]:focus').count(), 'K returns to Projects');
    await el('#operation-id').focus();
    await test.keyboard.type('jk');
    check(await el('#operation-id:focus').count(), 'Leave text entry alone');
    await test.addInitScript(() => localStorage.setItem('dp-theme-profile', 'cyan'));
    await test.reload();
    check(await el('html[data-theme-profile="cyan"]').count(), 'Saved profile');
    await test.addInitScript(() => Object.defineProperty(Storage.prototype, 'getItem', {
      value() { throw new Error('Storage unavailable'); }
    }));
    await test.reload();
    check(!await el('html[data-theme-profile]').count(), 'Default profile without storage');
    await equal('#run-status', 'Ready');
    check(!errors.length, errors.join('\n'));
    return 'Passed at 390, 360 and 1280 px. No overflow or console errors.';
  } finally {
    await test.close();
  }
}
