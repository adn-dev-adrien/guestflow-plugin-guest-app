// specs/guest-app/guest-app-usage.md rules 1-6, 8 — what `POST /views` keeps: the closed list of screens, the content only when it exists, the
// phase, and nothing for a demo or a lodging poster. Far-future dates, injected clock.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, addStay, enable, freshDb, openStay, paris, sell, startApi,
} = require('./guestAppFixtures');
const { startBath } = require('./bathSessionFixtures');
const createPlacesModel = require('../models/placesModel');
const createViewsModel = require('../models/viewsModel');

const VIEWS = '/public/v1/guest/views';
const SESSIONS = '/public/v1/guest/sessions';
const rows = (db) => db.prepare('SELECT * FROM guest_app_views ORDER BY id').all();

async function setup() {
  const db = freshDb();
  const ctx = await startApi(db);
  return { db, ...ctx, code: enable(ctx.api, db) };
}
const withApi = (name, fn) => test(name, async () => {
  const ctx = await setup();
  try { await fn(ctx); } finally { await ctx.close(); }
});

withApi('rules 1, 4: a stay records before, during and, through its link, after', async ({ db, call, clock }) => {
  const id = addStay(db);
  for (const [day, phase] of [['2099-07-01', 'before'], ['2099-07-07', 'during'], ['2099-07-12', 'after']]) {
    clock.now = paris(day, '12:00');
    await openStay(call, db, id);
    assert.deepEqual((await call('POST', VIEWS, { screen: 'home' })).body.data, { recorded: true }, phase);
  }
  assert.deepEqual(rows(db).map((r) => [r.stayRef, r.propertyId, r.phase]), ['before', 'during', 'after'].map((p) => [`reservation:${id}`, 1, p]));
});

withApi('rules 1, 2: an unknown screen is refused, an unknown content dropped, a known one kept', async ({ db, call }) => {
  await openStay(call, db, addStay(db));
  assert.equal((await call('POST', VIEWS, { screen: 'nope' })).status, 400);
  assert.equal((await call('POST', VIEWS, { screen: 'toString' })).status, 400);
  addOption(db, { id: 10, title: 'Cidre' });
  sell(db, 'option', 10);
  const place = createPlacesModel(db).insert({
    category: 'bakery', nameFr: 'Boulangerie', nameEn: null, commune: 'Satillieu', lat: 45, lng: 4, driveMinutes: 5, wasteKind: null, accepts: null, energies: null, phone: null, noteFr: null, noteEn: null, hours: null, published: true,
  }, { verifiedOn: '2099-01-01', now: new Date() });
  const sent = [
    ['shop', 'option:10'], ['shop', 'option:10:free text'], ['shop', 'option:1e1'], ['shop', 'option:99'], ['shop', 'breakfast:10'], ['places', String(place.id)], ['places', '999'], ['estate', '1'], ['booklet', 'depart'],
    ['shop', 'x'.repeat(500)], ['shop', { id: 1 }], ['home', 'option:10'],
  ];
  for (const [screen, detail] of sent) await call('POST', VIEWS, { screen, detail });
  assert.deepEqual(rows(db).map((r) => r.detail), ['option:10', 'option:10', 'option:10', null, null, String(place.id), null, null, null, null, null, null]);
});

withApi('rule 5: the lodging poster records nothing, nor does a stay link reuse its session', async ({ db, call, clock, code }) => {
  const id = addStay(db);
  clock.now = paris('2099-07-12', '12:00');
  await call('POST', SESSIONS, { lodgingCode: code });
  assert.deepEqual((await call('POST', VIEWS, { screen: 'home' })).body.data, { recorded: false });
  await openStay(call, db, id);
  assert.deepEqual((await call('POST', VIEWS, { screen: 'home' })).body.data, { recorded: true }, 'the ended stay is named by its link');
  assert.equal(rows(db)[0].stayRef, `reservation:${id}`);
});

withApi('rule 5: a demo session records nothing', async ({ db, call }) => {
  addStay(db);
  const link = require('../models/demoLinkModel')(db).ensure(new Date());
  assert.equal((await call('POST', `${SESSIONS}/demo`, { demoToken: link.token })).status, 200);
  assert.deepEqual((await call('POST', VIEWS, { screen: 'home' })).body.data, { recorded: false });
  assert.equal(rows(db).length, 0);
});

withApi('rule 8: a row holds no IP, device or typed text', async ({ db, call }) => {
  await openStay(call, db, addStay(db));
  await call('POST', VIEWS, { screen: 'booklet', detail: 'wifi', q: 'typed', ip: '1.2.3.4' });
  assert.deepEqual(Object.keys(createViewsModel(db).named()[0]).sort(), ['detail', 'id', 'phase', 'propertyId', 'resourceId', 'screen', 'stayRef', 'viewedAt', 'visitCount']);
});

test('rule 5: a « Mon bain » session records under its booking', async () => {
  const ctx = await startBath();
  try {
    await ctx.open();
    assert.deepEqual((await ctx.call('POST', VIEWS, { screen: 'home' })).body.data, { recorded: true });
    const [row] = rows(ctx.db);
    assert.match(row.stayRef, /^resource-booking:\d+$/);
    assert.ok(row.resourceId);
    assert.equal(row.phase, 'before');
  } finally { await ctx.close(); }
});
