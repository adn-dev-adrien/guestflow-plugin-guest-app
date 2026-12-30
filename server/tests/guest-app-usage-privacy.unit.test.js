// specs/guest-app/guest-app-usage.md rules 10-11 — 30 days after its end a stay's views lose its name; a gone stay loses its views.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addStay, freshDb, paris, startApi,
} = require('./guestAppFixtures');
const { startBath } = require('./bathSessionFixtures');
const createViewsModel = require('../models/viewsModel');

const rows = (db) => db.prepare('SELECT * FROM guest_app_views ORDER BY id').all();
const view = (db, stayRef, viewedAt, over = {}) => createViewsModel(db).insert({
  stayRef, propertyId: 1, resourceId: null, phase: 'during', screen: 'home', detail: null, viewedAt, ...over,
});

async function setup() {
  const db = freshDb();
  const settings = new Map([['usageSince', '2099-07-01']]);
  const ctx = await startApi(db, { settingsStore: () => ({ get: (k) => settings.get(k) ?? null, set: (k, v) => settings.set(k, v) }) });
  return { db, settings, ...ctx };
}
const withApi = (name, fn) => test(name, async () => {
  const ctx = await setup();
  try { await fn(ctx); } finally { await ctx.close(); }
});

withApi('rule 10: named up to 30 days after the end, then one row per screen, content and phase with the visits', async ({ db, api, clock }) => {
  const id = addStay(db, { endDate: '2099-07-09' });
  const ref = `reservation:${id}`;
  view(db, ref, '2099-07-07T10:00:00.000Z');
  view(db, ref, '2099-07-07T10:05:00.000Z');
  view(db, ref, '2099-07-08T10:00:00.000Z', { screen: 'booklet', detail: 'depart' });
  clock.now = paris('2099-08-08', '12:00');
  api.detachViews();
  assert.equal(rows(db).filter((r) => r.stayRef === ref).length, 3, 'day 30 still named');
  clock.now = paris('2099-08-09', '12:00');
  api.detachViews();
  const after = rows(db);
  assert.equal(after.length, 2);
  assert.ok(after.every((r) => /^past:[0-9a-f]+$/.test(r.stayRef) && r.visitCount === 2 && r.viewedAt === '2099-07-01'));
  assert.equal(new Set(after.map((r) => r.stayRef)).size, 1);
  assert.equal(JSON.stringify(after).includes(ref), false, 'nothing names the stay');
  assert.ok(after.every((r) => r.id < 0), 'their ids are outside the dated sequence');
  view(db, 'reservation:9998', '2099-08-09T10:00:00.000Z');
  assert.equal(rows(db).at(-1).id, 4, 'and the sequence shows no gap');
});

withApi('rule 10: a moved stay follows its live end date; a stay arrived before the measure is deleted', async ({ db, api, clock }) => {
  const moved = addStay(db);
  const early = addStay(db, { startDate: '2099-06-28', endDate: '2099-07-02', reservationNumber: 'R-2' });
  view(db, `reservation:${moved}`, '2099-07-07T10:00:00.000Z');
  view(db, `reservation:${early}`, '2099-07-01T10:00:00.000Z');
  db.prepare("UPDATE reservations SET endDate = '2099-09-01' WHERE id = ?").run(moved);
  clock.now = paris('2099-08-20', '12:00');
  api.detachViews();
  assert.deepEqual(rows(db).map((r) => r.stayRef), [`reservation:${moved}`]);
});

withApi('rule 11: the views of a cancelled or deleted stay are deleted', async ({ db, api }) => {
  const cancelled = addStay(db);
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(cancelled);
  view(db, `reservation:${cancelled}`, '2099-07-07T10:00:00.000Z');
  view(db, 'reservation:9999', '2099-07-07T10:00:00.000Z');
  api.detachViews();
  assert.equal(rows(db).length, 0);
});

test('rules 10-11: a bath booking follows its own day; a gone one is deleted; rows wait while the bookings plugin is off', async () => {
  const ctx = await startBath();
  try {
    const ref = `resource-booking:${ctx.state.booking.bookingId}`;
    const at = `${ctx.state.booking.date}T10:00:00.000Z`;
    view(ctx.db, ref, at, { propertyId: null, resourceId: ctx.state.booking.resourceId });
    ctx.state.offerOff = true;
    ctx.api.detachViews();
    assert.equal(rows(ctx.db).length, 1);
    view(ctx.db, 'resource-booking:77', '2020-01-01T10:00:00.000Z');
    ctx.api.detachViews();
    assert.deepEqual(rows(ctx.db).map((r) => r.stayRef), [ref], 'never past 30 days after the last view');
    ctx.state.offerOff = false;
    ctx.api.detachViews();
    assert.equal(rows(ctx.db).length, 1, 'still within 30 days');
    ctx.state.booking = null;
    ctx.api.detachViews();
    assert.equal(rows(ctx.db).length, 0);
  } finally { await ctx.close(); }
});
