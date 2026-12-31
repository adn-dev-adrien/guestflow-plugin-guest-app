// specs/guest-app/guest-app-prepare-stay.md rules 14-18 — the order of the home's cards: newest first, the default order for those first shown together, kept per stay, never
// breaking `/me`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createHomeCardsModel = require('../models/homeCardsModel');
const createLodgingsModel = require('../models/lodgingsModel');
const { setEstate, startApi } = require('./guestAppFixtures');

const { db, openArrival, wallClockToDate, addDaysToIsoDate } = fx;
const URL = '/public/v1/guest';
const VALUES = { onSite: [{ fr: 'Une cafetière.' }] };
const ESTATE = { name: 'Domaine', position: '45.1615892, 4.6299588', placeId: '' };
const rows = (stayId) => db.prepare('SELECT cardKey FROM guest_home_cards WHERE reservationId = ? ORDER BY cardKey').all(stayId).map((r) => r.cardKey);
const at = (n) => new Date(Date.UTC(2099, 0, n));

test('rules 14-16: together in the default order, a later card first, a card that left and came back first again', () => {
  const model = createHomeCardsModel(db);
  assert.deepEqual(model.order(1, ['a', 'b'], at(1)), ['a', 'b']);
  assert.deepEqual(model.order(1, ['a', 'b', 'c'], at(2)), ['c', 'a', 'b']);
  assert.deepEqual(model.order(1, ['b', 'c'], at(3)), ['c', 'b']);
  assert.deepEqual(model.order(1, ['a', 'b', 'c'], at(4)), ['a', 'c', 'b']);
  assert.deepEqual(model.order(2, ['a', 'b', 'c'], at(5)), ['a', 'b', 'c'], 'another stay starts afresh');
  model.forget(1);
  assert.deepEqual(rows(1), []);
  assert.deepEqual(rows(2), ['a', 'b', 'c']);
});

/** A stay three days ahead, with « Préparer votre séjour » from the booking and « Venir au domaine » from J-2. */
async function open() {
  setEstate(db, ESTATE);
  const probe = addDaysToIsoDate(fx.todayIso(), 3);
  const ctx = await openArrival({ daysAhead: 3, now: wallClockToDate(addDaysToIsoDate(probe, -3), '09:00') });
  createLodgingsModel(db).save(ctx.propertyId, { prepareStay: VALUES });
  const order = async () => (await ctx.call('GET', `${URL}/me`)).body.data.cardOrder;
  return { ...ctx, order };
}

test('rules 15, 17: /me gives the order, and a card that appears later goes first', async () => {
  const ctx = await open();
  try {
    const first = await ctx.order();
    assert.ok(first.includes('prepareStay') && !first.includes('comeToEstate'));
    ctx.clock.now = wallClockToDate(addDaysToIsoDate(ctx.startDate, -2), '09:00');
    const later = await ctx.order();
    assert.equal(later[0], 'comeToEstate');
    assert.deepEqual(later.slice(1), first);
    assert.deepEqual(rows(ctx.stayId), [...later].sort());
  } finally { await ctx.close(); }
});

test('rule 18: a storage failure serves the default order, and /me still answers', async (t) => {
  const ctx = await open();
  t.mock.method(console, 'error', () => {});
  db.exec('ALTER TABLE guest_home_cards RENAME TO guest_home_cards_gone');
  try {
    ctx.clock.now = wallClockToDate(addDaysToIsoDate(ctx.startDate, -2), '09:00');
    const order = await ctx.order();
    assert.ok(order.indexOf('comeToEstate') < order.indexOf('prepareStay'), 'the default order');
    assert.equal(console.error.mock.callCount(), 1);
  } finally {
    db.exec('ALTER TABLE guest_home_cards_gone RENAME TO guest_home_cards');
    await ctx.close();
  }
});

test('rule 18: a demo session stores nothing', async () => {
  setEstate(db, ESTATE);
  const ctx = await startApi(db, { guestHost: 'sejour.example.test' });
  const teardown = fx.livePlugins(ctx.api, { card: fx.fakeProvider() });
  try {
    createLodgingsModel(db).save(9703, { enabled: true, prepareStay: VALUES });
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    await ctx.call('POST', `${URL}/sessions/demo`, { demoToken: link.token });
    await ctx.call('POST', `${URL}/sessions/demo/switch`, { propertyId: 9703, moment: 'preArrival' });
    const before = db.prepare('SELECT COUNT(*) AS n FROM guest_home_cards').get().n;
    const me = (await ctx.call('GET', `${URL}/me`)).body.data;
    assert.deepEqual(me.cardOrder.filter((key) => ['comeToEstate', 'prepareStay'].includes(key)), ['comeToEstate', 'prepareStay']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_home_cards').get().n, before);
  } finally { await ctx.close(); teardown(); }
});
