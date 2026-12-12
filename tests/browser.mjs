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
  try {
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
        await el('#retry-more').click();
        await checkWidth('replay');
        const input = test.getByLabel(hook ? 'New event type' : 'New time window');
        for (const value of ['', hook ? 'invoice.paid' : '09:30–10:00']) {
          await input.fill(value);
          check(await el('#probe').isDisabled() && await el('#probe-help').isVisible(), 'Invalid payload');
        }
        const change = hook ? 'invoice.reconciled_' + '界'.repeat(45) : '16:40–17:10';
        await input.fill(change);
        await el('#probe').click();
        await equal('#conflictRejected', 'PASS');
        await equal('#run-status', '409 Conflict');
        check(await el('#retry-more:focus').count(), 'Conflict focus');
        await checkWidth('conflict');
        check((await el('#probe-result').textContent()).includes(change), 'Visible changed value');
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
        await test.keyboard.press('Tab');
        check(await el('#trace .conflict summary:focus').count(), 'Raw comparison follows heading');
        await test.keyboard.press('Enter');
        const code = el('#trace .conflict code').last();
        await test.waitForFunction(() => {
          const line = document.querySelector('.conflict code:last-of-type');
          return line.scrollWidth <= line.clientWidth || line.tabIndex === 0;
        });
        if (await code.evaluate(line => line.scrollWidth > line.clientWidth)) {
          await code.focus();
          await test.keyboard.press('End');
          await test.waitForFunction(() => document.activeElement.scrollLeft > 0);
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
