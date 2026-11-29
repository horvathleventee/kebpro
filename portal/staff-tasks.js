const domain = require('./domain');
const { point } = require('./tracking');

function addresses(state) {
  return state.partners.flatMap((partner) =>
    [
      {
        field: 'trackingAddressSuggestion',
        address: partner.address,
        name: partner.addressName || 'Alapértelmezett cím',
      },
      {
        field: 'secondaryTrackingSuggestion',
        address: partner.secondaryAddress,
        name: partner.secondaryName || 'Második cím',
      },
    ]
      .filter((entry) => {
        const suggestion = partner[entry.field];
        return suggestion?.id && suggestion.address === entry.address && point(suggestion);
      })
      .map((entry) => ({
        id: partner.id + ':' + entry.field + ':' + partner[entry.field].id,
        name: partner.name + ' · ' + entry.name,
      })),
  );
}

function dispatches(state, now = new Date()) {
  const current = domain.localTime(now);
  const groups = new Map();
  for (const order of state.responses) {
    if (order.kind !== 'order' || !domain.validDate(order.date) || order.date < current.date)
      continue;
    const route = state.routes.find((r) => r.id === order.routeId && !r.archivedAt);
    if (!route) continue;
    const cutoff = domain.orderCutoffDate(order.date, route);
    if (current.date < cutoff || (current.date === cutoff && current.time < '12:00')) continue;
    const assigned = (state.trackingAssignments || []).some(
      (a) =>
        a.routeId === route.id &&
        a.date === order.date &&
        (state.trackingVehicles || []).some((v) => v.id === a.vehicleId && v.deviceId),
    );
    if (assigned) continue;
    const id = route.id + ':' + order.date;
    groups.set(id, { id, name: route.name, date: order.date });
  }
  return [...groups.values()];
}

function queue(state, now = new Date()) {
  for (const address of addresses(state))
    domain.queueStaffNotification(
      state,
      'staff-address',
      address.id,
      'Szállítási cím vár jóváhagyásra',
      address.name,
      '/partner-admin/#delivery-locations',
      now,
    );
  for (const delivery of dispatches(state, now))
    domain.queueStaffNotification(
      state,
      'staff-dispatch',
      delivery.id,
      'Lezárult a rendelési nap',
      delivery.date + ' · ' + delivery.name + ' · Jármű-hozzárendelés szükséges.',
      '/partner-admin/#delivery-planning',
      now,
    );
}

module.exports = { addresses, dispatches, queue };
