const { test, expect } = require('@playwright/test');
const { createPortalApp } = require('../../portal/app');
const auth = require('../../portal/auth');

let portal;
let server;
let origin;
let clock;
const password = 'Password123';

test.beforeEach(async () => {
  clock = new Date('2026-10-14T08:00:00Z');
  portal = createPortalApp({
    filename: ':memory:',
    now: () => clock,
    developerUsername: 'developer',
    adminCredentials: { username: 'developer', password },
    sendEmail: async () => {},
  });
  await portal.ready;
  await auth.register(portal.store, {
    username: 'partner',
    password,
    email: 'partner@example.invalid',
    company: 'E2E Partner',
    contact: 'Test',
    phone: '+36301234567',
    address: 'Bolt utca 1.',
  });
  await portal.store.change((state) => {
    const developer = state.users.find((u) => u.username === 'developer');
    state.users.push({ ...developer, id: 'other-admin', username: 'otheradmin' });
    const partner = state.users.find((u) => u.username === 'partner');
    Object.assign(partner, { status: 'approved', partnerId: 'partner-1' });
    Object.assign(state.partners[0], {
      name: 'E2E Partner',
      address: 'Bolt utca 1.',
      addressName: 'Bolt',
    });
    state.products[0].prices = { kg: 2000 };
  });
  server = portal.app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
});

test('admin task badges follow registrations, address review and closed-day vehicle assignments', async ({
  page,
}) => {
  const domain = require('../../portal/domain');
  const tracking = require('../../portal/tracking');
  const { createWorker } = require('../../portal/worker');
  await auth.register(portal.store, {
    username: 'waiting',
    password,
    email: 'waiting@example.invalid',
    company: 'Új partner',
    contact: 'Test',
    phone: '+36301234567',
    address: 'Új bolt 2.',
  });
  await portal.store.change((state) => {
    const partner = state.partners[0];
    Object.assign(partner, { secondaryName: 'Raktár', secondaryAddress: 'Raktár utca 2.' });
    tracking.suggestPartnerAddress(
      state,
      partner.id,
      { secondary: true, address: partner.secondaryAddress, latitude: 47, longitude: 19 },
      clock,
    );
    domain.submitResponse(
      state,
      partner.id,
      {
        kind: 'order',
        date: domain.nextDelivery(state, partner, clock).date,
        items: [{ productId: 'product-1', unit: 'db', quantity: 1, spitWeight: 5 }],
        requestId: domain.id(),
        expectedPrices: [10000],
      },
      clock,
    );
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'partner-admin', 'otheradmin', 'dashboard');
  await expect(page.getByRole('link', { name: /Jóváhagyásra váró címek/ })).toContainText('1');
  await expect(page.locator('#mobile-more-count')).toHaveText('2');
  clock = new Date('2026-10-14T10:00:00Z');
  const worker = createWorker({ store: portal.store, now: () => clock });
  await worker.tick();
  await worker.tick();
  await page.reload();
  await expect(page.getByRole('link', { name: /Autó-hozzárendelésre váró túrák/ })).toContainText(
    '1',
  );
  await expect(page.locator('#mobile-more-count')).toHaveText('3');
  await page.locator('#mobile-more summary').click();
  await page.getByRole('button', { name: /Kiszállítások/ }).click();
  await expect(page.locator('#mobile-addresses-count')).toHaveText('1');
  await expect(page.locator('#mobile-dispatches-count')).toHaveText('1');
  let state = await portal.store.read();
  for (const category of ['staff-registration', 'staff-address', 'staff-dispatch'])
    expect(
      state.outbox.filter((m) => m.category === category && m.staffUserId === 'other-admin').length,
    ).toBe(1);
  await portal.store.change((s) => {
    const order = s.responses[0];
    tracking.verifyPartnerAddress(s, {
      partnerId: s.partners[0].id,
      secondary: true,
      address: 'Raktár utca 2.',
      latitude: 47,
      longitude: 19,
    });
    s.trackingVehicles = [{ id: 'car', deviceId: 'device' }];
    tracking.assign(s, { routeId: order.routeId, date: order.date, vehicleId: 'car' });
  });
  await page.reload();
  await expect(page.locator('#mobile-more-count')).toHaveText('1');
  state = await portal.store.read();
  expect(require('../../portal/staff-tasks').dispatches(state, clock)).toHaveLength(0);
});

test.afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (portal) await portal.store.close();
});

async function login(page, area, username, tab) {
  const response = await page.request.post(origin + '/' + area + '/api/login', {
    headers: { Origin: origin },
    data: { username, password },
  });
  expect(response.ok()).toBeTruthy();
  await page.goto(origin + '/' + area + '/#' + tab);
  await page.locator('[data-react-screen]').waitFor();
  if (await page.locator('#push-later').isVisible()) await page.locator('#push-later').click();
}

test('registration documents preserve entered data and mobile menus expose the daily tasks', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/partner/login?register=1');
  const form = page.locator('#register-form');
  await form.locator('[name=company]').fill('Új bolt');
  await form.locator('[name=password]').fill(password);
  await form.getByRole('link', { name: 'használati feltételeket' }).click();
  await page.frameLocator('dialog[open] iframe').locator('h1').waitFor();
  await page.getByRole('button', { name: 'Bezárás', exact: true }).click();
  await expect(form.locator('[name=company]')).toHaveValue('Új bolt');
  await expect(form.locator('[name=password]')).toHaveValue(password);
  await login(page, 'partner-admin', 'otheradmin', 'dashboard');
  await expect(page.locator('.staff-mobile-nav [data-nav=news]')).toBeVisible();
  await page.locator('[data-action=todo-calls]').click();
  await expect(page.locator('#react-calls-root')).toBeVisible();
  await page.locator('.staff-mobile-nav [data-nav=dashboard]').click();
  await page.getByRole('link', { name: 'Összekészítés', exact: true }).click();
  await expect(page.locator('#react-packing-root')).toBeVisible();
  await page.goto(origin + '/partner-admin/#notifications');
  await expect(page.getByRole('heading', { name: 'Bejelentkezve maradás' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tesztértesítés partnereknek' })).toHaveCount(0);
});

test('one kilogram promotion reaches every spit size and rejects excessive discounts', async ({
  page,
}) => {
  await login(page, 'partner-admin', 'otheradmin', 'products');
  const product = page.locator('[data-price-card]').first();
  await expect(product.getByText(/Közös kilóár és akció/)).toBeVisible();
  await expect(product.locator('input[type=checkbox]')).toHaveCount(0);
  const promotion = product.locator('[data-promotion-product]');
  await promotion.locator('[name=value]').fill('200');
  await promotion.getByRole('button', { name: 'Akció mentése', exact: true }).click();
  await expect(product.getByText('Akció elmentve.', { exact: true })).toBeVisible();
  const partnerLogin = await page.request.post(origin + '/partner/api/login', {
    headers: { Origin: origin },
    data: { username: 'partner', password },
  });
  expect(partnerLogin.ok()).toBeTruthy();
  const data = await (await page.request.get(origin + '/partner/api/me')).json();
  for (const size of [5, 10, 15, 20, 30, 40, 50, 60])
    expect(data.products[0].prices['nyars-' + size]).toBe(size * 1800);
  await promotion.locator('[name=value]').fill('2001');
  await promotion.getByRole('button', { name: 'Akció mentése', exact: true }).click();
  await expect(product.getByText(/túl nagy kedvezmény/)).toBeVisible();
  expect((await portal.store.read()).products[0].promotions.kg.value).toBe(200);
});

test('second address is saved with its map point, approved, and attached to the order', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await context.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
    }),
  );
  const page = await context.newPage();
  try {
    await login(page, 'partner', 'partner', 'settings');
    const csrf = await page.locator('meta[name=csrf-token]').getAttribute('content');
    const invalid = await page.request.post(origin + '/partner/api/secondary-address', {
      headers: { Origin: origin, 'X-CSRF-Token': csrf },
      data: {
        primaryName: 'Bolt',
        secondaryName: 'Raktár',
        address: 'Invalid point',
        expectedAddress: '',
        point: { latitude: 91, longitude: 19 },
      },
    });
    expect(invalid.status()).toBe(409);
    expect((await portal.store.read()).partners[0].secondaryAddress).toBeUndefined();
    const address = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Második szállítási cím', exact: true }) });
    await address.getByRole('button', { name: 'Második cím hozzáadása' }).click();
    await address.getByRole('searchbox').fill('Budapest, Raktár utca 2.');
    await address.locator('canvas').click({ position: { x: 140, y: 100 } });
    await address.getByRole('button', { name: 'Mentés és beküldés ellenőrzésre' }).click();
    await expect(
      address.getByText('A térképes pont jóváhagyásra vár.', { exact: false }),
    ).toBeVisible();
    let state = await portal.store.read();
    expect(state.partners[0].secondaryTrackingSuggestion).toBeTruthy();
    await page.goto(origin + '/partner/#order');
    await expect(page.locator('[data-address-key=secondary]')).toBeDisabled();
    await login(page, 'partner-admin', 'otheradmin', 'delivery-locations');
    await page.getByRole('button', { name: /E2E Partner · Raktár/ }).click();
    await page.getByLabel('Ellenőriztem, hogy a pont ehhez a címhez tartozik.').check();
    await page.getByRole('button', { name: 'Szállítási pont jóváhagyása', exact: true }).click();
    await expect(page.getByText('A módosítást elmentettük.')).toBeVisible();
    await page.goto(origin + '/partner/#order');
    await page.getByRole('button', { name: 'Rendelést állítok össze' }).click();
    await page.locator('[data-action=choose-product]').click();
    await page.locator('.product-picker [data-product]').first().click();
    await page.locator('#spitWeight').selectOption('20');
    await page.locator('#add-product button[type=submit]').click();
    await page.getByText('Tovább az összesítéshez').click();
    await expect(page.locator('#submit-confirm')).toBeDisabled();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Raktár/ })
      .click();
    await page.locator('#cancel-confirm').click();
    await page.reload();
    await page.getByRole('button', { name: 'Rendelés folytatása' }).click();
    await page.getByText('Tovább az összesítéshez').click();
    await expect(page.getByRole('dialog').getByRole('button', { name: /Raktár/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.locator('#submit-confirm').click();
    await page.waitForURL('**/#history');
    state = await portal.store.read();
    const order = state.responses[0];
    expect(order.address).toBe('Budapest, Raktár utca 2.');
    expect(order.trackingAddress.orderSnapshot).toBe(true);
    expect(order.total).toBe(40000);
    await page.locator('[data-action=edit-order]').first().click();
    await expect(page.locator('[data-address-key=secondary]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.locator('[data-action=cancel-edit]').click();
    await page.goto(origin + '/partner/#order');
    await expect(page.locator('[data-address-key=primary]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.goto(origin + '/partner/#settings');
    await address.getByRole('button', { name: 'Cím szerkesztése' }).click();
    await address.getByRole('searchbox').fill('Budapest, Új raktár utca 3.');
    await address.locator('canvas').click({ position: { x: 160, y: 120 } });
    await address.getByRole('button', { name: 'Mentés és beküldés ellenőrzésre' }).click();
    await expect(address.getByRole('button', { name: 'Cím szerkesztése' })).toBeVisible();
    expect((await portal.store.read()).responses[0].address).toBe(order.address);
    await page.goto(origin + '/partner/#history');
    await page.locator('[data-action=edit-order]').first().click();
    await expect(page.locator('[data-address-key=saved]')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Rendelés folytatása' }).click();
    await page.getByText('Tovább az összesítéshez').click();
    await expect(page.getByRole('dialog')).toContainText(order.address);
    await page.locator('#submit-confirm').click();
    await page.waitForURL('**/#history');
    state = await portal.store.read();
    expect(state.responses[0].trackingAddress).toEqual(order.trackingAddress);
    expect(state.responses[0].addressName).toBe('Raktár');
  } finally {
    await context.close();
  }
});

test('staff account changes require the developer endpoint and revoke the target session', async ({
  page,
}) => {
  await login(page, 'partner-admin', 'otheradmin', 'settings');
  let csrf = await page.locator('meta[name=csrf-token]').getAttribute('content');
  const adminId = (await portal.store.read()).users.find((u) => u.username === 'developer').id;
  const denied = await page.request.post(origin + '/partner-admin/api/accounts', {
    headers: { Origin: origin, 'X-CSRF-Token': csrf },
    data: { id: adminId, status: 'disabled' },
  });
  expect(denied.status()).toBe(403);
  expect((await page.request.get(origin + '/partner-admin/api/developer-monitor')).status()).toBe(
    404,
  );
  await login(page, 'partner-admin', 'developer', 'notifications');
  await page.goto(origin + '/partner-admin/developer-monitor');
  await expect(page.getByRole('heading', { name: 'Adminfiókok hozzáférése' })).toBeVisible();
  const accounts = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Adminfiókok hozzáférése' }) });
  page.once('dialog', (dialog) => dialog.accept());
  await accounts.getByRole('button', { name: 'Letiltás', exact: true }).click();
  await expect(accounts.getByRole('button', { name: 'Visszaállítás', exact: true })).toBeVisible();
  const state = await portal.store.read();
  expect(state.users.find((u) => u.username === 'otheradmin').status).toBe('disabled');
  expect(state.sessions.some((s) => s.userId === 'other-admin')).toBe(false);
});
