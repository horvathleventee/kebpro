const crypto = require('crypto');
const webpush = require('web-push');
const { localTime, addDays, orderCutoffDate, routeFor, validateSubscription } = require('./domain');
const terminal = new Set(['sent', 'expired', 'failed', 'cancelled']);
const MAX_ATTEMPTS = 5;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const endpointKey = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex');
function pushProvider(endpoint) {
  try {
    const host = new URL(endpoint).hostname;
    return host === 'fcm.googleapis.com'
      ? 'google'
      : host === 'web.push.apple.com'
        ? 'apple'
        : host === 'updates.push.services.mozilla.com'
          ? 'mozilla'
          : 'other';
  } catch {
    return 'other';
  }
}
const staffCategory = (message) =>
  (message.category === 'restart-warning' && Boolean(message.staffUserId)) ||
  [
    'staff-order',
    'staff-complaint',
    'staff-registration',
    'staff-address',
    'staff-dispatch',
  ].includes(message.category);

function eligible(state, message, now) {
  if (message.category === 'restart-warning') {
    if (!(Date.parse(message.expiresAt) > now.getTime())) return false;
    if (!staffCategory(message))
      return state.users.some(
        (u) => u.role === 'partner' && u.status === 'approved' && u.partnerId === message.partnerId,
      );
  }
  if (staffCategory(message)) {
    const active =
      Boolean(
        state.users?.some(
          (u) => u.id === message.staffUserId && u.role === 'staff' && u.status === 'approved',
        ),
      ) && now.getTime() - Date.parse(message.createdAt) < MAX_AGE_MS;
    if (!active) return false;
    if (message.category === 'staff-address')
      return require('./staff-tasks')
        .addresses(state)
        .some((task) => message.key === 'staff-address:' + task.id);
    if (message.category === 'staff-dispatch')
      return require('./staff-tasks')
        .dispatches(state, now)
        .some((task) => message.key === 'staff-dispatch:' + task.id);
    return true;
  }
  const partner = state.partners.find((p) => p.id === message.partnerId);
  if (state.users?.some((u) => u.partnerId === message.partnerId && u.status === 'disabled'))
    return false;
  if (!partner || now.getTime() - Date.parse(message.createdAt) >= MAX_AGE_MS) return false;
  if (message.category === 'tracking') {
    const candidate = require('./tracking').eligibility(state, message.partnerId, now);
    return (
      !!candidate &&
      message.key === 'tracking:' + localTime(now).date &&
      candidate.assignment.id === message.trackingAssignmentId &&
      candidate.order.id === message.trackingOrderId &&
      state.users.some(
        (u) => u.partnerId === message.partnerId && u.role === 'partner' && u.status === 'approved',
      )
    );
  }
  if (message.category === 'news') return partner.preferences.news;
  if (message.category === 'test-push')
    return (
      (partner.preferences.news || partner.preferences.reminders) &&
      state.users.some(
        (u) => u.partnerId === partner.id && u.role === 'partner' && u.status === 'approved',
      )
    );
  if (message.category === 'reminder') {
    const match = /^reminder:(\d{4}-\d{2}-\d{2})(?::(evening|morning))?$/.exec(message.key);
    if (!match) return false;
    const date = match[1],
      phase = match[2] || 'morning';
    const current = localTime(now);
    const route = routeFor(state, partner, date);
    const cutoffDate = orderCutoffDate(date, route);
    return (
      partner.preferences.reminders &&
      route &&
      (phase === 'evening'
        ? current.date === addDays(cutoffDate, -1) && current.time >= '17:00'
        : current.date === cutoffDate && current.time >= '10:00' && current.time < '12:00') &&
      !state.responses.some((r) => r.partnerId === partner.id && r.date === date)
    );
  }
  return message.category === 'order';
}
function finish(message) {
  const deliveries = Object.values(message.deliveries || {});
  message.status =
    deliveries.length && deliveries.every((d) => terminal.has(d.status)) ? 'complete' : 'pending';
}
// No external requests in the default mode. Production must supply a real VAPID
// contact and explicitly enqueue "pending" messages; old simulations never send.
async function dispatchNotifications(
  store,
  {
    dryRun = true,
    subject,
    send = webpush.sendNotification,
    now = () => new Date(),
    trackingProvider,
  } = {},
) {
  if (dryRun) {
    const state = await store.read();
    return {
      mode: 'simulation',
      queued: state.outbox.filter((n) => ['pending', 'simulation'].includes(n.status)).length,
      sent: 0,
    };
  }
  if (typeof subject !== 'string' || !/^(mailto:|https:\/\/)/.test(subject))
    throw new Error('VAPID contact is required for live delivery.');
  const clock = now();
  const claims = await store.change((state) => {
    const tasks = [];
    for (const message of state.outbox.filter((m) => m.status === 'pending')) {
      if (!eligible(state, message, clock)) {
        message.status = 'cancelled';
        continue;
      }
      const subscriptions = state.subscriptions.filter(
        (s) =>
          (staffCategory(message)
            ? s.staffUserId === message.staffUserId
            : s.partnerId === message.partnerId) &&
          Date.parse(s.createdAt) <= Date.parse(message.createdAt),
      );
      if (!subscriptions.length) {
        message.status = 'no_devices';
        continue;
      }
      message.deliveries ||= {};
      for (const subscription of subscriptions) {
        message.deliveries[endpointKey(subscription.endpoint)] ||= {
          status: 'pending',
          attempts: 0,
        };
        if (message.category === 'test-push')
          message.deliveries[endpointKey(subscription.endpoint)].provider = pushProvider(
            subscription.endpoint,
          );
      }
      for (const subscription of subscriptions) {
        if (tasks.length >= 20) break;
        const key = endpointKey(subscription.endpoint);
        const delivery = (message.deliveries[key] ||= { status: 'pending', attempts: 0 });
        if (
          terminal.has(delivery.status) ||
          delivery.leaseUntil > clock.getTime() ||
          delivery.retryAt > clock.getTime()
        )
          continue;
        if (delivery.attempts >= MAX_ATTEMPTS) {
          delivery.status = 'failed';
          continue;
        }
        try {
          validateSubscription(subscription);
        } catch {
          delivery.status = 'failed';
          delivery.reason = 'invalid_subscription';
          continue;
        }
        Object.assign(delivery, {
          status: 'sending',
          attempts: delivery.attempts + 1,
          leaseUntil: clock.getTime() + 120000,
        });
        let ttl = Math.max(
          1,
          Math.floor((MAX_AGE_MS - (clock.getTime() - Date.parse(message.createdAt))) / 1000),
        );
        if (message.category === 'reminder') {
          const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
          const end = message.key.endsWith(':evening') ? 24 * 60 : 14 * 60;
          ttl = Math.min(
            ttl,
            Math.max(1, (end - minutes(localTime(clock).time)) * 60 - clock.getUTCSeconds()),
          );
        }
        if (message.category === 'tracking') {
          const current = localTime(clock);
          const minutesLeft =
            24 * 60 - (Number(current.time.slice(0, 2)) * 60 + Number(current.time.slice(3, 5)));
          ttl = Math.min(ttl, 60, Math.max(1, minutesLeft * 60 - clock.getUTCSeconds()));
        }
        tasks.push({
          id: message.id,
          key,
          partnerId: message.partnerId,
          staffUserId: message.staffUserId,
          subscription,
          attempt: delivery.attempts,
          vapid: state.vapid,
          payload: JSON.stringify({
            id: message.id,
            title: message.title,
            body: message.body,
            url: message.url,
          }),
          ttl,
        });
      }
      finish(message);
    }
    return tasks;
  });
  let sent = 0;
  for (const task of claims) {
    // Recheck preferences and response status just before sending queued messages.
    let current = await store.read();
    let message = current.outbox.find((m) => m.id === task.id);
    let outcome = 'sent',
      code,
      retryAfter = 0;
    if (message?.category === 'tracking' && eligible(current, message, now())) {
      const before = require('./tracking').eligibility(current, message.partnerId, now());
      let position;
      try {
        if (trackingProvider && before)
          position = await trackingProvider.position(before.vehicle.deviceId);
      } catch {}
      current = await store.read();
      message = current.outbox.find((m) => m.id === task.id);
      const after = message && require('./tracking').eligibility(current, message.partnerId, now());
      if (
        !require('./tracking-service').sameCandidate(before, after) ||
        require('./tracking').disclosure(after, position, now()).status !== 'available'
      )
        outcome = 'cancelled';
    }
    if (
      outcome === 'cancelled' ||
      (message?.category === 'tracking' &&
        require('./tracking-service').untilMidnight(now()) < 1000) ||
      !message ||
      !eligible(current, message, now()) ||
      !current.subscriptions.some(
        (s) =>
          (staffCategory(message)
            ? s.staffUserId === task.staffUserId
            : s.partnerId === task.partnerId) && s.endpoint === task.subscription.endpoint,
      )
    )
      outcome = 'cancelled';
    else {
      try {
        await send(
          { endpoint: task.subscription.endpoint, keys: task.subscription.keys },
          task.payload,
          {
            TTL:
              message.category === 'tracking'
                ? Math.max(
                    1,
                    Math.min(
                      task.ttl,
                      Math.floor(require('./tracking-service').untilMidnight(now()) / 1000),
                    ),
                  )
                : message.category === 'restart-warning'
                  ? Math.max(
                      0,
                      Math.floor((Date.parse(message.expiresAt) - now().getTime()) / 1000),
                    )
                  : task.ttl,
            ...(message.category === 'restart-warning' ? { urgency: 'high' } : {}),
            timeout: 15000,
            vapidDetails: {
              subject,
              publicKey: task.vapid.publicKey,
              privateKey: task.vapid.privateKey,
            },
          },
        );
        sent++;
      } catch (error) {
        code = error.statusCode;
        if ([404, 410].includes(code)) outcome = 'expired';
        else if (
          task.attempt >= MAX_ATTEMPTS ||
          (code >= 400 && code < 500 && ![408, 429].includes(code))
        )
          outcome = 'failed';
        else outcome = 'pending';
        const seconds = Number(error.headers?.['retry-after']);
        if (Number.isFinite(seconds) && seconds > 0) retryAfter = Math.min(seconds * 1000, 3600000);
      }
    }
    await store.change((state) => {
      const notification = state.outbox.find((m) => m.id === task.id);
      if (!notification) return;
      const delivery = notification.deliveries[task.key];
      // Ignore a result from an expired lease reclaimed by another worker.
      if (delivery.attempts !== task.attempt || delivery.status !== 'sending') return;
      Object.assign(delivery, { status: outcome, leaseUntil: 0, updatedAt: now().toISOString() });
      if (code) delivery.httpStatus = code;
      if (outcome === 'pending')
        delivery.retryAt =
          now().getTime() +
          Math.max(retryAfter, Math.min(60000 * 2 ** (task.attempt - 1), 3600000));
      if (outcome === 'expired')
        state.subscriptions = state.subscriptions.filter(
          (s) => s.endpoint !== task.subscription.endpoint,
        );
      finish(notification);
    });
  }
  return { mode: 'live', attempted: claims.length, sent };
}
module.exports = { dispatchNotifications, pushProvider, endpointKey };
