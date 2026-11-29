const { localTime } = require('./domain');
function cutoff(now) {
  const d = new Date(now),
    day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 3);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}
function eligible(r, now) {
  return (
    Boolean(r.archivedAt) &&
    Number.isFinite(Date.parse(r.archivedAt)) &&
    Date.parse(r.archivedAt) < cutoff(now).getTime() &&
    r.date < localTime(now).date
  );
}
function purgeAccounts(state, now) {
  const threshold = now.getTime() - 30 * 86400000;
  const expiredUsers = new Set();
  const closedPartners = new Set();
  for (const user of state.users || []) {
    if (user.role !== 'partner' || !['disabled', 'rejected'].includes(user.status)) continue;
    const field = user.status === 'disabled' ? 'disabledAt' : 'reviewedAt';
    // Older disabled accounts may have no recorded closure date.
    if (!Number.isFinite(Date.parse(user[field]))) user[field] = now.toISOString();
    if (Date.parse(user[field]) > threshold) continue;
    expiredUsers.add(user.id);
    if (user.partnerId) closedPartners.add(user.partnerId);
  }
  if (expiredUsers.size) {
    state.users = state.users.filter((u) => !expiredUsers.has(u.id));
    for (const u of state.users) closedPartners.delete(u.partnerId);
    for (const key of ['sessions', 'passwordResets', 'subscriptions', 'outbox'])
      if (state[key])
        state[key] = state[key].filter(
          (r) => !expiredUsers.has(r.userId) && !closedPartners.has(r.partnerId),
        );
  }
  if (state.partners)
    state.partners = state.partners.flatMap((partner) => {
      if (!closedPartners.has(partner.id) && !partner.profileErased) return [partner];
      const complaints = partner.complaints || [];
      if (!complaints.length && !state.responses.some((r) => r.partnerId === partner.id)) return [];
      return [
        {
          id: partner.id,
          name: 'Lezárt partner',
          profileErased: true,
          routeIds: [],
          preferences: { reminders: false, news: false },
          complaints,
        },
      ];
    });
  if (state.auditLog)
    state.auditLog = state.auditLog.filter((event) => Date.parse(event.at) > threshold);
}
function purge(state, now = new Date()) {
  const day = localTime(now).date;
  if (state.retention?.checkedDay === day) return 0;
  const backup = Date.parse(state.operations?.backupAt || '');
  if (!Number.isFinite(backup) || now.getTime() - backup > 86400000 || backup > now.getTime())
    return 0;
  const threshold = cutoff(now).getTime(),
    before = state.responses.length;
  state.responses = state.responses.filter(
    (r) => !(r.archivedAt && Date.parse(r.archivedAt) < threshold && r.date < day),
  );
  const deleted = before - state.responses.length;
  const newsBefore = (state.news || []).length;
  if (state.news)
    state.news = state.news.filter((item) => {
      const created = Date.parse(item.createdAt || '');
      return !Number.isFinite(created) || created > threshold;
    });
  const newsDeleted = newsBefore - (state.news || []).length;
  const expiredIds = new Set();
  let complaintsDeleted = 0;
  for (const partner of state.partners || []) {
    partner.complaints = (partner.complaints || []).filter((c) => {
      if (c.status !== 'resolved') return true;
      const closed = Date.parse(c.resolvedAt || '');
      if (!Number.isFinite(closed)) {
        c.resolvedAt = now.toISOString();
        return true;
      }
      if (closed > now.getTime() - 28 * 86400000) return true;
      if (c.photoId) expiredIds.add(c.photoId);
      if (c.labelPhotoId) expiredIds.add(c.labelPhotoId);
      complaintsDeleted++;
      return false;
    });
  }
  const referenced = new Set(
    (state.partners || []).flatMap((p) =>
      (p.complaints || []).flatMap((c) => [c.photoId, c.labelPhotoId].filter(Boolean)),
    ),
  );
  if (state.complaintPhotos)
    state.complaintPhotos = state.complaintPhotos.filter(
      (p) => !expiredIds.has(p.id) || referenced.has(p.id),
    );
  purgeAccounts(state, now);
  state.retention = {
    months: 3,
    checkedDay: day,
    lastRun: now.toISOString(),
    deleted,
    totalDeleted: (state.retention?.totalDeleted || 0) + deleted,
    newsDeleted,
    totalNewsDeleted: (state.retention?.totalNewsDeleted || 0) + newsDeleted,
    complaintsDeleted,
    totalComplaintsDeleted: (state.retention?.totalComplaintsDeleted || 0) + complaintsDeleted,
  };
  return deleted;
}
module.exports = { cutoff, eligible, purge };
