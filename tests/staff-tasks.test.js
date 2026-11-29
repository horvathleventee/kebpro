const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../portal/domain');
const tracking = require('../portal/tracking');
const tasks = require('../portal/staff-tasks');
const { createStore } = require('../portal/store');
const { dispatchNotifications } = require('../portal/notifications');

function fixture() {
  const state = domain.seed();
  state.pushMode = 'live';
  state.users = [{ id: 'admin', role: 'staff', status: 'approved' }];
  state.routes = [{ id: 'route', name: 'Csütörtöki túra', days: [4] }];
  state.partners = [
    {
      id: 'partner',
      name: 'Bolt',
      address: 'Bolt utca 1.',
      secondaryAddress: 'Raktár utca 2.',
      secondaryName: 'Raktár',
    },
  ];
  state.responses = [
    {
      id: 'order',
      partnerId: 'partner',
      routeId: 'route',
      date: '2026-10-15',
      kind: 'order',
      items: [],
    },
  ];
  state.subscriptions = [
    {
      staffUserId: 'admin',
      createdAt: '2026-10-01T00:00:00Z',
      endpoint: 'https://web.push.apple.com/test',
      keys: { auth: 'a'.repeat(22), p256dh: 'b'.repeat(87) },
    },
  ];
  return state;
}

test('closed ordering days create one dispatch task per tour with orders and no assigned vehicle', () => {
  const state = fixture();
  assert.equal(tasks.dispatches(state, new Date('2026-10-14T09:59:59Z')).length, 0);
  const noon = new Date('2026-10-14T10:00:00Z');
  state.responses.push({ ...state.responses[0], id: 'second' });
  tasks.queue(state, noon);
  tasks.queue(state, noon);
  assert.equal(tasks.dispatches(state, noon).length, 1);
  assert.equal(state.outbox.filter((m) => m.category === 'staff-dispatch').length, 1);
  assert.equal(tasks.dispatches(state, new Date('2026-10-16T08:00:00Z')).length, 0);
  state.trackingVehicles = [{ id: 'car', deviceId: 'device' }];
  tracking.assign(state, { routeId: 'route', date: '2026-10-15', vehicleId: 'car' });
  assert.equal(tasks.dispatches(state, noon).length, 0);
  state.responses = [{ ...state.responses[0], kind: 'skip' }];
  state.trackingAssignments = [];
  assert.equal(tasks.dispatches(state, noon).length, 0);
});

test('Monday and moved deliveries respect their own cutoff dates', () => {
  const state = fixture();
  state.routes[0].days = [1];
  state.responses[0].date = '2026-10-19';
  assert.equal(tasks.dispatches(state, new Date('2026-10-16T09:59:59Z')).length, 0);
  assert.equal(tasks.dispatches(state, new Date('2026-10-16T10:00:00Z')).length, 1);
  assert.equal(tasks.dispatches(state, new Date('2026-10-17T10:00:00Z')).length, 1);
  state.routes[0].reschedules = [{ from: '2026-10-19', to: '2026-10-20' }];
  state.responses[0].date = '2026-10-20';
  assert.equal(tasks.dispatches(state, new Date('2026-10-18T10:00:00Z')).length, 0);
  assert.equal(tasks.dispatches(state, new Date('2026-10-19T10:00:00Z')).length, 1);
});

test('both address submissions notify staff once and approval removes pending tasks', async () => {
  const state = fixture();
  const now = new Date('2026-10-14T08:00:00Z');
  const point = { latitude: 47, longitude: 19 };
  tracking.suggestPartnerAddress(state, 'partner', { address: 'Bolt utca 1.', ...point }, now);
  tracking.suggestPartnerAddress(
    state,
    'partner',
    { secondary: true, address: 'Raktár utca 2.', ...point },
    now,
  );
  tracking.suggestPartnerAddress(
    state,
    'partner',
    { secondary: true, address: 'Raktár utca 2.', ...point },
    now,
  );
  tasks.queue(state, now);
  assert.equal(tasks.addresses(state).length, 2);
  assert.equal(state.outbox.filter((m) => m.category === 'staff-address').length, 2);
  const store = createStore(':memory:', () => state);
  await store.ready;
  try {
    const sent = [];
    await dispatchNotifications(store, {
      dryRun: false,
      subject: 'mailto:test@example.invalid',
      now: () => now,
      send: async (_, payload) => sent.push(JSON.parse(payload)),
    });
    assert.equal(sent.length, 2);
    assert(sent.every((message) => message.url === '/partner-admin/#delivery-locations'));
    await store.change((s) => {
      tracking.verifyPartnerAddress(s, {
        partnerId: 'partner',
        secondary: true,
        address: 'Raktár utca 2.',
        ...point,
      });
    });
    assert.equal(tasks.addresses(await store.read()).length, 1);
  } finally {
    await store.close();
  }
});

test('already completed tasks are cancelled before push delivery', async () => {
  const state = fixture();
  const noon = new Date('2026-10-14T10:00:00Z');
  tasks.queue(state, noon);
  state.trackingVehicles = [{ id: 'car', deviceId: 'device' }];
  tracking.assign(state, { routeId: 'route', date: '2026-10-15', vehicleId: 'car' });
  const store = createStore(':memory:', () => state);
  await store.ready;
  try {
    await dispatchNotifications(store, {
      dryRun: false,
      subject: 'mailto:test@example.invalid',
      now: () => noon,
      send: async () => assert.fail('Completed task must not be sent'),
    });
    assert.equal(
      (await store.read()).outbox.find((m) => m.category === 'staff-dispatch').status,
      'cancelled',
    );
  } finally {
    await store.close();
  }
});
