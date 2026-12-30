// specs/guest-app/guest-app-usage.md rules 3, 12-14 — visits, ratios, unused screens, fewer than 5 stays, the first day of measure.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, addStay, enable, freshDb, openStay, paris, sell, startApi,
} = require('./guestAppFixtures');
const { buildReport, visitsOf } = require('../usage');
const createViewsModel = require('../models/viewsModel');

const at = (minutes) => ({ viewedAt: new Date(Date.parse('2099-07-07T10:00:00Z') + minutes * 60000).toISOString() });
const stay = (n, over = {}) => ({
  ref: `reservation:${n}`, guest: `Guest ${n}`, lodging: 'La Granja', startDate: '2099-07-06', endDate: '2099-07-09', fichePath: `/reservations/${n}`, ...over,
});
const view = (n, screen = 'home', minutes = 0, detail = null) => ({
  stayRef: `reservation:${n}`, screen, detail, ...at(minutes),
});
const report = (over) => buildReport({
  stays: [], named: [], detached: [], sinceDay: '2099-07-01', today: '2099-07-10', catalogue: new Map(), labelOf: () => null, ...over,
});

test('rule 3: 29 minutes apart is one visit, 30 is two; two devices add up in one stay', () => {
  assert.equal(visitsOf([at(0), at(29)]), 1);
  assert.equal(visitsOf([at(0), at(30)]), 2);
  assert.equal(visitsOf([at(29), at(0), at(58)]), 1);
});

test('rule 13: fewer than 5 opening stays show counts, unused screens included', () => {
  const out = report({ stays: [1, 2, 3].map((n) => stay(n)), named: [view(1), view(2), view(1, 'wifi')] });
  assert.deepEqual(out.summary, { openedLabel: '2 sur 3', openedShare: null, medianLabel: '1' });
  assert.equal(out.screens.find((s) => s.key === 'home').valueLabel, '2 sur 2');
  assert.equal(out.screens.find((s) => s.key === 'gate').valueLabel, '0 sur 2');
  assert.equal(out.stays.find((s) => s.key === 'reservation:3').visitsLabel, 'Jamais ouverte');
  assert.equal(out.since, 'Mesure depuis le 1 juillet 2099');
});

test('rule 13: from 5 opening stays, percentages and the median; detached stays are counted, not listed', () => {
  const stays = [1, 2, 3, 4].map((n) => stay(n));
  stays.push(stay(5, { endDate: '2099-05-01', startDate: '2099-04-28' }));
  const out = report({
    stays,
    named: [1, 2, 3, 4].flatMap((n) => [view(n), view(n, 'booklet', 60, 'depart')]),
    detached: [{ stayRef: 'past:a', screen: 'booklet', detail: 'depart', visitCount: 5, viewedAt: '2099-07-01' }],
    catalogue: new Map([['booklet:depart', { screen: 'booklet', label: 'Départ' }], ['booklet:wifi', { screen: 'booklet', label: 'Wifi' }]]),
    labelOf: (screen, detail) => (detail === 'depart' ? 'Départ' : null),
  });
  assert.deepEqual(out.summary, { openedLabel: '5 sur 5', openedShare: '100 %', medianLabel: '2' });
  assert.equal(out.screens[0].valueLabel, '100 %');
  assert.equal(out.screens.find((s) => s.key === 'home').valueLabel, '80 %');
  assert.deepEqual(out.contents.opened.map((c) => [c.label, c.valueLabel]), [['Départ', '5 séjours']]);
  assert.deepEqual(out.contents.unopened.map((c) => c.label), ['Wifi']);
  assert.equal(out.stays.length, 4);
});

test('rule 12: a row lists its contents, most viewed first, a deleted one named so', () => {
  const out = report({ stays: [stay(1)], named: [view(1, 'booklet', 0, 'old'), view(1, 'places', 1, '2'), view(1, 'places', 2, '2')], labelOf: (s) => (s === 'places' ? 'Boulangerie' : null) });
  assert.deepEqual(out.stays[0].contents.map((c) => [c.label, c.countLabel]), [['Boulangerie', '2 vues'], ['Contenu supprimé', '1 vue']]);
  assert.equal(out.stays[0].screensLabel, 'Livret, Pratique');
});

test('rules 13-14: GET /usage counts from the first recorded day, by arrival, over whole months', async () => {
  const db = freshDb();
  const settings = new Map();
  const ctx = await startApi(db, { settingsStore: () => ({ get: (k) => settings.get(k) ?? null, set: (k, v) => settings.set(k, v) }) });
  try {
    enable(ctx.api, db);
    const get = async (months = 1) => (await ctx.call('GET', `/api/guest-app/usage?months=${months}`)).body;
    assert.equal((await get()).summary, null, 'nothing recorded, nothing measured');
    addStay(db, { startDate: '2099-07-02', endDate: '2099-07-04', reservationNumber: 'early' });
    const id = addStay(db);
    addOption(db, { id: 10, title: 'Cidre' });
    sell(db, 'option', 10);
    await openStay(ctx.call, db, id);
    await ctx.call('POST', '/public/v1/guest/views', { screen: 'shop', detail: 'option:10' });
    assert.equal(settings.get('usageSince'), '2099-07-07');
    settings.set('usageSince', '2099-07-05');
    const out = await get(3);
    assert.equal(out.summary.openedLabel, '1 sur 1', 'the stay arrived before the measure is left out');
    assert.equal(out.stays[0].guest, 'Marie Le Goff-Durand');
    assert.equal(out.stays[0].fichePath, `/reservations/${id}`);
    assert.equal(out.contents.opened[0].label, 'Cidre');
    ctx.clock.now = paris('2099-08-15', '12:00');
    createViewsModel(db).insert({ stayRef: 'past:x', propertyId: 1, resourceId: null, phase: 'during', screen: 'home', detail: null, viewedAt: '2099-07-01', visitCount: 1 });
    assert.equal((await get(1)).summary, null, 'July is outside « ce mois »');
    assert.equal((await get(3)).summary.openedLabel, '2 sur 2');
    assert.equal((await ctx.call('GET', '/api/guest-app/usage?months=7')).status, 400);
  } finally { await ctx.close(); }
});

test('rules 2, 13: the same slug in two lodgings is two pages, a renamed one keeps its views; an article no guest can see is not « jamais ouvert »', async () => {
  const db = freshDb();
  const settings = new Map([['usageSince', '2099-07-01']]);
  const ctx = await startApi(db, { settingsStore: () => ({ get: (k) => settings.get(k) ?? null, set: (k, v) => settings.set(k, v) }) });
  try {
    const STUDIO = '/api/guest-app/studio';
    const pages = {};
    for (const propertyId of [1, 2]) {
      enable(ctx.api, db, propertyId);
      pages[propertyId] = (await ctx.call('POST', `${STUDIO}/lodgings/${propertyId}/pages`, { slug: 'arrivee', title: { fr: `Arrivée ${propertyId}`, en: '' } })).body.id;
      await ctx.call('POST', `${STUDIO}/lodgings/${propertyId}/publish`);
    }
    addOption(db, { id: 10, title: 'Cidre' });
    sell(db, 'option', 10);
    db.prepare("UPDATE options SET archivedAt = '2099-01-01' WHERE id = 10").run();
    await openStay(ctx.call, db, addStay(db));
    await ctx.call('POST', '/public/v1/guest/views', { screen: 'booklet', detail: 'arrivee' });
    assert.equal(createViewsModel(db).named()[0].detail, String(pages[1]));
    db.prepare("UPDATE guest_booklet_pages SET slug = 'bienvenue' WHERE id = ?").run(pages[1]);
    const { contents } = (await ctx.call('GET', '/api/guest-app/usage')).body;
    assert.deepEqual(contents.opened.map((c) => c.label), ['Arrivée 1']);
    assert.deepEqual(contents.unopened.map((c) => c.label), ['Arrivée 2']);
  } finally { await ctx.close(); }
});
