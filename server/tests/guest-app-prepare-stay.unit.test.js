// specs/guest-app/guest-app-prepare-stay.md §7 — the « Préparer votre séjour » card: its window (from the booking or J-N, gone H hours before the planned arrival), its words, the
// module switch, the demo, and the Studio screen that feeds it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');
const stayModules = require('../modules');
const { startApi } = require('./guestAppFixtures');
const { startStudio } = require('./studioFixtures');
const { cardShows, cardView } = require('../prepareStay');

const { db, openArrival, wallClockToDate } = fx;
const URL = '/public/v1/guest';
const START = '2026-12-12'; // date-literal-ok: the instant is injected
const paris = (day, time) => wallClockToDate(day, time);
const shows = (over) => cardShows({ startDate: START, plannedTime: '16:00', at: paris(START, '09:00'), ...over });
const VALUES = {
  intro: { fr: 'Pour vos valises.', en: 'For your bags.' },
  onSite: [{ fr: 'Une cafetière.', en: 'A coffee maker.' }],
  toBring: [{ fr: 'Des chaussures.' }],
  goodToKnow: [],
};

test('rule 2: from the booking by default; with a number of days, from J-N 00:00 Paris', () => {
  assert.equal(shows({ at: paris('2026-06-01', '12:00') }), true); // date-literal-ok: the instant is injected
  assert.equal(shows({ daysBefore: 7, at: paris('2026-12-04', '23:59') }), false); // date-literal-ok: the instant is injected
  assert.equal(shows({ daysBefore: 7, at: paris('2026-12-05', '00:00') }), true); // date-literal-ok: the instant is injected
});

test('rule 3: gone at exactly H-2 (2 h unless set, 0 is a value), and it follows the planned hour', () => {
  assert.equal(shows({ at: paris(START, '13:59') }), true);
  assert.equal(shows({ at: paris(START, '14:00') }), false);
  assert.equal(shows({ plannedTime: '18:00', at: paris(START, '14:00') }), true);
  assert.equal(shows({ hoursBefore: 0, at: paris(START, '15:59') }), true);
  assert.equal(shows({ hoursBefore: 0, at: paris(START, '16:00') }), false);
  assert.equal(shows({ hoursBefore: 24, at: paris('2026-12-11', '16:00') }), false); // date-literal-ok: the instant is injected
});

test('rule 3: the hours are a real duration on a clock-change day (2026-03-29: 02:00 → 03:00)', () => { // date-literal-ok: the instant is injected
  const on = (utc) => cardShows({ startDate: '2026-03-29', plannedTime: '04:00', at: new Date(utc) }); // date-literal-ok: the instant is injected
  // 04:00 in Paris is 02:00 UTC; two real hours earlier is 00:00 UTC, which the clock shows as 01:00.
  assert.equal(on('2026-03-28T23:59:59Z'), true); // date-literal-ok: the instant is injected
  assert.equal(on('2026-03-29T00:00:00Z'), false); // date-literal-ok: the instant is injected
});

test('rule 4: a validated arrival (SAS or check-in) ends it at once', () => {
  assert.equal(shows({ arrivalSasDoneAt: '2026-12-01 10:00:00' }), false); // date-literal-ok: the instant is injected
  assert.equal(shows({ checkInDone: true }), false);
});

test('rules 6-8: the titled lists in the session’s language, French where English is missing, empty lists left out, no line no card', () => {
  const fr = cardView(VALUES, 'fr');
  assert.deepEqual([fr.title, fr.text, fr.action], ['Préparer votre séjour', 'Pour vos valises.', 'Voir la liste']);
  const en = cardView(VALUES, 'en');
  assert.deepEqual(en.sections, [
    { key: 'onSite', title: 'On site', lines: ['A coffee maker.'] },
    { key: 'toBring', title: 'To pack', lines: ['Des chaussures.'] },
  ]);
  assert.equal(cardView({ intro: { fr: 'Seule.' }, onSite: [] }), null);
  assert.equal(cardView({}), null);
});

/** A stay three days ahead, read the eve of its arrival at 12:00 unless `options.now` says otherwise. */
async function open(values = VALUES, options = {}) {
  const ctx = await openArrival({ daysAhead: 3, ...options });
  createLodgingsModel(db).save(ctx.propertyId, { prepareStay: values });
  const me = async () => { const res = await ctx.call('GET', `${URL}/me`); assert.equal(res.status, 200, JSON.stringify(res.body)); return res.body.data; };
  return { ...ctx, me };
}

test('rules 3, 9: /me carries the card until H-2 of the stay’s own hour', async () => {
  // Opened on the arrival day, once the stay session has taken over from the pre-arrival one.
  const day = fx.addDaysToIsoDate(fx.todayIso(), 3);
  const ctx = await open(VALUES, { now: wallClockToDate(day, '13:59') });
  try {
    assert.equal((await ctx.me()).prepareStay.title, 'Préparer votre séjour');
    ctx.clock.now = wallClockToDate(ctx.startDate, '14:00');
    assert.equal('prepareStay' in (await ctx.me()), false);
    db.prepare("UPDATE reservations SET checkInTime = '19:00' WHERE id = ?").run(ctx.stayId);
    assert.ok((await ctx.me()).prepareStay, 'a later arrival brings it back');
    db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(ctx.stayId);
    assert.equal('prepareStay' in (await ctx.me()), false);
  } finally { await ctx.close(); }
});

test('rules 8, 12: no line, no card; the module switched off, no card', async () => {
  const ctx = await open({ onSite: [] });
  try {
    assert.equal('prepareStay' in (await ctx.me()), false);
    createLodgingsModel(db).save(ctx.propertyId, { prepareStay: VALUES });
    assert.ok((await ctx.me()).prepareStay);
    const modules = stayModules.defaultModules().map((m) => (m.key === 'prepareStay' ? { ...m, on: false } : m));
    createLodgingsModel(db).save(ctx.propertyId, { modules });
    assert.equal('prepareStay' in (await ctx.me()), false);
  } finally { await ctx.close(); }
});

test('rule 10: a demo shows it before the arrival, whatever the dates, and not in the stay moment', async () => {
  const ctx = await startApi(db, { guestHost: 'sejour.example.test' });
  const teardown = fx.livePlugins(ctx.api, { card: fx.fakeProvider() });
  try {
    createLodgingsModel(db).save(9702, { enabled: true, modules: null, prepareStay: { ...VALUES, daysBefore: 1 } });
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    await ctx.call('POST', `${URL}/sessions/demo`, { demoToken: link.token });
    const before = await ctx.call('POST', `${URL}/sessions/demo/switch`, { propertyId: 9702, moment: 'preArrival' });
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.ok((await ctx.call('GET', `${URL}/me`)).body.data.prepareStay);
    await ctx.call('POST', `${URL}/sessions/demo/switch`, { propertyId: 9702, moment: 'stay' });
    assert.equal('prepareStay' in (await ctx.call('GET', `${URL}/me`)).body.data, false);
  } finally { await ctx.close(); teardown(); }
});

test('rule 13: the Studio screen saves and reads back, and refuses a missing French text or a duration out of range', async () => {
  const studio = await startStudio();
  try {
    const saved = await studio.put('lodging', 1, 'arrivee', {
      'prepareStay.daysBefore': 7, 'prepareStay.hoursBefore': 0, 'prepareStay.intro': { fr: 'Bonjour.', en: '' }, 'prepareStay.onSite': [{ fr: ' Du sel. ', en: '' }],
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const { body } = await studio.screen('lodging', 1, 'arrivee');
    const value = (key) => studio.fieldOf(body, `prepareStay.${key}`).value;
    assert.deepEqual([value('daysBefore'), value('hoursBefore'), value('intro'), value('onSite')], [7, 0, { fr: 'Bonjour.', en: '' }, [{ fr: 'Du sel.' }]]);
    const cleared = await studio.put('lodging', 1, 'arrivee', { 'prepareStay.daysBefore': null });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.deepEqual(createLodgingsModel(studio.db).prepareStayOf(1), {
      daysBefore: null, hoursBefore: 0, intro: { fr: 'Bonjour.', en: '' }, onSite: [{ fr: 'Du sel.' }],
    });
    const refused = await studio.put('lodging', 1, 'arrivee', {
      'prepareStay.daysBefore': 31, 'prepareStay.hoursBefore': 1.5, 'prepareStay.toBring': [{ fr: '', en: 'Shoes' }],
    });
    assert.equal(refused.status, 422);
    assert.deepEqual(Object.keys(refused.body.errors).sort(), ['prepareStay.daysBefore', 'prepareStay.hoursBefore', 'prepareStay.toBring.0.fr']);
    assert.equal(refused.body.errors['prepareStay.daysBefore'], 'Afficher à partir de (jours avant) : entre 1 et 30 jours.');
    const tooMany = await studio.put('lodging', 1, 'arrivee', { 'prepareStay.onSite': Array.from({ length: 21 }, () => ({ fr: 'x' })) });
    assert.equal(tooMany.body.errors['prepareStay.onSite'], 'Sur place : 20 au plus.');
  } finally { await studio.close(); }
});

test('rules 11-12: the lodging’s Modules offers the card, no tile; its switch saves', async () => {
  const studio = await startStudio();
  try {
    const modules = studio.fieldOf((await studio.screen('lodging', 1, 'modules')).body, 'modules').value;
    const entry = modules.find((m) => m.key === 'prepareStay');
    assert.deepEqual([entry.label, entry.on, entry.tile], ['Préparer votre séjour', true, false]);
    const saved = await studio.put('lodging', 1, 'modules', { modules: modules.map(({ key, on }) => ({ key, on: key === 'prepareStay' ? false : on })) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(stayModules.cardOn(createLodgingsModel(studio.db).get(1).modules, 'prepareStay'), false);
  } finally { await studio.close(); }
});
