const { chromium } = require('../.local-tests/browser/node_modules/playwright-core');
const { createPortalApp } = require('../portal/app'),
  assert = require('node:assert/strict');
(async () => {
  const now = new Date('2026-10-30T09:00:00Z'),
    portal = createPortalApp({
      filename: ':memory:',
      now: () => now,
      adminCredentials: { username: 'testadmin', password: 'Password123' },
    });
  await portal.ready;
  await portal.store.change((s) => {
    s.routes = [
      { id: 'sat', name: 'Szombati túra', days: [6] },
      { id: 'mon', name: 'Hétfői túra', days: [1] },
    ];
    s.partners = [
      {
        id: 'p1',
        name: 'Mindkét túra',
        address: 'Kiskunhalas',
        phone: '+36701234567',
        routeIds: ['sat', 'mon'],
        preferences: {},
      },
      { id: 'p2', name: 'Hétfő partner', address: 'Kecskemét', routeId: 'mon', preferences: {} },
    ];
    s.responses = [
      {
        id: 'sat-answer',
        partnerId: 'p1',
        partnerName: 'Mindkét túra',
        date: '2026-10-31',
        kind: 'order',
        createdAt: now.toISOString(),
        items: [],
      },
      {
        id: 'mon-skip',
        partnerId: 'p2',
        partnerName: 'Hétfő partner',
        date: '2026-11-02',
        kind: 'skip',
        createdAt: now.toISOString(),
        items: [],
      },
    ];
  });
  const server = portal.app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({
      executablePath:
        process.env.PORTAL_TEST_CHROME_PATH ||
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
    });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage(),
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin + '/partner-admin/login');
    await page.locator('#login-form [name=username]').fill('testadmin');
    await page.locator('#login-form [name=password]').fill('Password123');
    await page.locator('#login-form button').click();
    await page.waitForURL('**/partner-admin/');
    await page.locator('[data-action=todo-calls]').click();
    await page.locator('#react-calls-root').waitFor();
    await page.locator('.call-delivery').first().waitFor();
    assert.equal(await page.locator('.call-delivery').count(), 2);
    assert.match(await page.locator('.call-delivery').nth(0).innerText(), /Szombati túra/);
    assert.match(await page.locator('.call-delivery').nth(1).innerText(), /Hétfői túra/);
    assert.equal(await page.locator('.call-delivery').nth(0).locator('a[href^="tel:"]').count(), 0);
    assert.equal(await page.locator('.call-delivery').nth(1).locator('a[href^="tel:"]').count(), 1);
    const skipped = page.locator('.call-delivery').nth(1).locator('details');
    await skipped.locator('summary').click();
    assert.equal(await skipped.getAttribute('open'), '');
    await page.evaluate(() => window.KebproReactScreens.refreshView());
    await page.waitForTimeout(100);
    assert.equal(
      await skipped.getAttribute('open'),
      '',
      'Open group must survive a screen refresh',
    );
    await page.locator('[data-action=calls-mode][data-mode=manual]').click();
    await page.locator('#filters input[name=date]').fill('2026-11-02');
    await page.waitForFunction(
      () =>
        document.querySelector('#filters input[name=date]').value === '2026-11-02' &&
        document.querySelector('.call-partner h3')?.textContent === 'Mindkét túra',
    );
    await page.locator('#filters select[name=route]').selectOption('mon');
    await page.getByRole('heading', { name: 'Mindkét túra' }).waitFor();
    assert.match(await page.locator('#content').innerText(), /Mindkét túra/);
    assert.deepEqual(errors, []);
    console.log('Mobile call groups and manual filter: passed');
  } finally {
    if (browser) await browser.close();
    await new Promise((r) => server.close(r));
    await portal.store.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
