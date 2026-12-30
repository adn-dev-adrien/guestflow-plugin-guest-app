/**
 * `guest_app_views` — what was opened in the app, by stay (specs/guest-app/guest-app-usage.md §5). `stayRef` is `reservation:<id>` or
 * `resource-booking:<id>` while the stay may be named, then `past:<random>`. No IP, device or typed text is ever stored (rule 8).
 */

const crypto = require('crypto');

function createViewsModel(db) {
  const insert = (row) => db.prepare(`
    INSERT INTO guest_app_views (id, stayRef, propertyId, resourceId, phase, screen, detail, viewedAt, visitCount)
    VALUES (@id, @stayRef, @propertyId, @resourceId, @phase, @screen, @detail, @viewedAt, @visitCount)
  `).run({ id: null, visitCount: null, ...row });

  const ofRef = (stayRef) => db.prepare('SELECT * FROM guest_app_views WHERE stayRef = ? ORDER BY viewedAt, id').all(stayRef);
  const namedRefs = () => db.prepare("SELECT DISTINCT stayRef FROM guest_app_views WHERE stayRef NOT LIKE 'past:%'").all().map((r) => r.stayRef);
  const named = () => db.prepare("SELECT * FROM guest_app_views WHERE stayRef NOT LIKE 'past:%'").all();
  /** The detached rows of the stays arrived from `fromDay` on (their instant is the first day of the arrival month). */
  const detachedSince = (fromDay) => db.prepare("SELECT * FROM guest_app_views WHERE stayRef LIKE 'past:%' AND viewedAt >= ?").all(fromDay);
  const remove = (stayRef) => db.prepare('DELETE FROM guest_app_views WHERE stayRef = ?').run(stayRef).changes;

  /** Rule 10 — the stay's rows become one per screen, content and phase, under a random reference, dated by the arrival month. Their ids are
   * random and negative: the next ids of the table would sit between dated rows and give the day away. */
  const detach = (stayRef, { monthDay, visitCount }) => db.transaction(() => {
    const kept = new Map(ofRef(stayRef).map((v) => [JSON.stringify([v.screen, v.detail, v.phase, v.propertyId, v.resourceId]), v]));
    const past = `past:${crypto.randomBytes(12).toString('hex')}`;
    remove(stayRef);
    kept.forEach(({
      propertyId, resourceId, phase, screen, detail,
    }) => insert({
      id: -crypto.randomInt(1, 2 ** 47), stayRef: past, propertyId, resourceId, phase, screen, detail, viewedAt: monthDay, visitCount,
    }));
  })();

  /** Rule 14 — the reservations of the lodgings shown that arrived in [from, to]. */
  const reservationsArrived = (from, to, propertyIds) => db.prepare(`
    SELECT r.id, r.propertyId, r.startDate, r.endDate, c.firstName, c.lastName
    FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId
    WHERE r.kind = 'reservation' AND r.startDate >= ? AND r.startDate <= ? AND r.propertyId IN (SELECT value FROM json_each(?))
  `).all(from, to, JSON.stringify(propertyIds));

  return {
    detach, detachedSince, insert, named, namedRefs, ofRef, remove, reservationsArrived,
  };
}

module.exports = createViewsModel;
