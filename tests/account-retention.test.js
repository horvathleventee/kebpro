const test = require('node:test');
const assert = require('node:assert/strict');
const { purge } = require('../portal/retention');

test('daily purge erases expired accounts while preserving open cases and recently disabled accounts', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const expired = new Date(now - 30 * 86400000).toISOString();
  const state = {
    operations: { backupAt: now.toISOString() },
    responses: [],
    users: [
      { id: 'closed', partnerId: 'p', role: 'partner', status: 'disabled', disabledAt: expired },
      { id: 'rejected', role: 'partner', status: 'rejected', reviewedAt: expired },
      { id: 'legacy', role: 'partner', status: 'disabled' },
      { id: 'active', role: 'partner', status: 'approved', disabledAt: expired },
    ],
    partners: [{ id: 'p', contact: 'Private', complaints: [{ id: 'open' }] }],
    auditLog: [{ at: expired }, { at: now.toISOString() }],
    sessions: [{ userId: 'closed' }],
    subscriptions: [{ partnerId: 'p' }],
  };
  purge(state, now);
  assert.deepEqual(
    state.users.map((u) => u.id),
    ['legacy', 'active'],
  );
  assert.equal(state.users[0].disabledAt, now.toISOString());
  assert.equal(state.partners[0].contact, undefined);
  assert.equal(state.partners[0].complaints[0].id, 'open');
  assert.equal(state.sessions.length + state.subscriptions.length, 0);
  assert.deepEqual(state.auditLog, [{ at: now.toISOString() }]);
});
