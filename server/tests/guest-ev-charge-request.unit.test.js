// specs/guest-app/guest-app-ev-charge-request.md rules 1-11 — « Demander une recharge »: when a stay may ask, one push, asking again, answered by the payer change.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');
const { wallClockToDate } = require('../../sdk').coreModule('stayWindow');
const { buildEvChargingController } = require('../controllers/evChargingController');
const {
  addStay, enable, freshDb, openStay, startApi,
} = require('./guestAppFixtures');

const STAY = {
  id: 1, kind: 'reservation', propertyId: 7, startDate: '2099-07-06', endDate: '2099-07-09', checkInTime: '16:00', checkOutTime: '10:00',
};
const EVERY_DAY = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [{ from: '08:00', to: '20:00' }]]));

function setUp({ date = '2099-07-07', time = '18:42', schedule = {} } = {}) {
  const ctx = build();
  const at = (d, t) => { ctx.house.clock = wallClockToDate(d, t); ctx.house.pollAt = ctx.house.clock; };
  at(date, time);
  ctx.house.records[1] = { ...STAY };
  ctx.house.marks[1] = { arrivalSasDoneAt: '2099-07-06 16:10:00', departureSasDoneAt: null };
  Object.assign(ctx.house.schedule, schedule);
  const asked = (stay = STAY, lang = 'fr') => ctx.evCharging.guestView(stay, lang).request;
  const requests = () => ctx.evCharging.operatorView().requests;
  return { ...ctx, at, asked, requests };
}
const hours = { unconstrained: false, weekly: EVERY_DAY };
const rows = (ctx) => ctx.db.prepare('SELECT COUNT(*) AS n FROM guest_ev_requests').get().n;

test('rules 2-3 — from the arrival SAS until the departure hour or the departure SAS', () => {
  const ctx = setUp();
  assert.deepEqual(ctx.asked(), { state: 'open', label: 'Demander une recharge' });
  ctx.house.marks[1].arrivalSasDoneAt = null;
  assert.deepEqual(ctx.asked(), { state: 'early', label: 'La demande de recharge s’ouvre après votre accueil.' });
  ctx.house.marks[1].arrivalSasDoneAt = 'done';
  ctx.at('2099-07-09', '09:59');
  assert.equal(ctx.asked().state, 'open');
  ctx.at('2099-07-09', '10:00');
  assert.equal(ctx.asked(), null);
  assert.equal(ctx.asked({ ...STAY, checkOutTime: '14:00' }).state, 'open', 'a booked late departure moves it');
  ctx.at('2099-07-07', '12:00');
  ctx.house.marks[1].departureSasDoneAt = 'done';
  assert.equal(ctx.asked(), null);
  assert.equal(ctx.evCharging.request(STAY).code, 'EV_REQUEST_CLOSED');
});

test('rules 5, 8, 11 — one push for two taps, in both languages; the title, the body and the address', () => {
  const ctx = setUp();
  const first = ctx.evCharging.request(STAY);
  assert.equal(first.sentLabel, 'L’équipe est prévenue · 18\u00A0h\u00A042');
  assert.deepEqual(first.push, { title: 'Recharge demandée — Le Gîte', body: 'Jean Martin · 18\u00A0h\u00A042', url: '/?prise-ve=1&sejour=1' });
  ctx.tick(5);
  const second = ctx.evCharging.request(STAY, 'en');
  assert.equal(second.push, undefined);
  assert.equal(second.sentAt, first.sentAt);
  assert.equal(second.sentLabel, 'The team has been told · 18:42');
  assert.equal(rows(ctx), 1);
});

test('rules 6, 9 — unanswered for 30 minutes it may be asked again; the line says the last one, latest stay first', () => {
  const ctx = setUp();
  ctx.house.records[2] = { ...STAY, id: 2 };
  ctx.house.marks[2] = { arrivalSasDoneAt: 'done' };
  ctx.evCharging.request(STAY);
  ctx.tick(10);
  ctx.evCharging.request({ ...STAY, id: 2 });
  ctx.tick(20);
  assert.equal(ctx.asked().state, 'open');
  assert.ok(ctx.evCharging.request(STAY).push);
  assert.deepEqual(ctx.requests(), [
    { reservationId: 1, label: 'Demandée par Jean Martin · Le Gîte · 19\u00A0h\u00A012' },
    { reservationId: 2, label: 'Demandée par Claire Durand-Lemoine · Granja · 18\u00A0h\u00A052' },
  ]);
});

test('rule 7 — the stay becoming the payer answers it; once that charge is closed it may ask again', () => {
  const ctx = setUp();
  ctx.evCharging.request(STAY);
  ctx.evCharging.setPayer({ reservationId: 1 });
  assert.deepEqual(ctx.requests(), []);
  assert.equal(ctx.asked(), null);
  assert.equal(ctx.evCharging.request(STAY).code, 'EV_REQUEST_CLOSED');
  ctx.evCharging.setPayer({ reservationId: null });
  assert.equal(ctx.asked().state, 'open');
});

test('rule 9 — listed until the window closes; a SAS reopened keeps it, a cancelled or deleted stay drops it', () => {
  const ctx = setUp();
  ctx.evCharging.request(STAY);
  ctx.house.marks[1].arrivalSasDoneAt = null;
  assert.equal(ctx.requests().length, 1);
  ctx.house.records[1].kind = 'cancelled';
  assert.equal(ctx.requests().length, 0);
  delete ctx.house.records[1];
  assert.equal(ctx.requests().length, 0);
  ctx.house.records[1] = { ...STAY };
  ctx.at('2099-07-09', '10:00');
  assert.equal(ctx.requests().length, 0);
});

test('rule 11 — a demo stay plays the button: nothing stored nor pushed', () => {
  const ctx = setUp();
  const demo = { ...STAY, id: null, demo: true };
  assert.equal(ctx.asked(demo).state, 'open');
  const out = ctx.evCharging.request(demo);
  assert.deepEqual([out.ok, out.demo, out.push], [true, true, undefined]);
  assert.equal(rows(ctx), 0);
});

test('rule 2a — outside the hours, in an exception, a closure or an absence: the next opening, never why', () => {
  const night = setUp({ time: '21:00', schedule: hours });
  assert.deepEqual(night.asked(), { state: 'away', label: 'Demande possible demain à partir de 8 h' });
  assert.equal(night.asked(STAY, 'en').label, 'You can ask tomorrow from 8:00');
  assert.equal(night.evCharging.request(STAY).code, 'EV_REQUEST_CLOSED');
  const morning = setUp({ time: '07:00', schedule: hours });
  assert.equal(morning.asked().label, 'Demande possible à partir de 8 h');
  const exception = setUp({ time: '12:00', schedule: { ...hours, exceptions: [{ date: '2099-07-07', closed: true }, { date: '2099-07-08', closed: true }] } });
  assert.equal(exception.asked().label, 'Demande possible jeu. 9 juil. à partir de 8 h');
  const absent = setUp({ time: '12:00', schedule: { ...hours, absences: [{ startAt: '2099-07-07T10:00', endAt: '2099-07-07T15:30' }] } });
  assert.equal(absent.asked().label, 'Demande possible à partir de 15 h 30');
});

test('rule 2a — no hours stored: closures and absences still count', () => {
  assert.equal(setUp({ time: '03:00' }).asked().state, 'open');
  const closed = setUp({ schedule: { closures: [{ startDate: '2099-07-07', endDate: '2099-07-08' }] } });
  assert.equal(closed.asked().label, 'Demande possible demain à partir de 0 h');
});

test('rule 2a — no opening before the departure hour: the price alone', () => {
  assert.equal(setUp({ date: '2099-07-08', time: '21:00', schedule: { ...hours, weekly: { ...EVERY_DAY, 4: [{ from: '10:00', to: '20:00' }] } } }).asked(), null);
});

test('rule 2a — a charge already billed is never touched', () => {
  const ctx = setUp({ time: '12:00' });
  ctx.evCharging.setPayer({ reservationId: 1 });
  Object.assign(ctx.house.schedule, { closures: [{ startDate: '2099-07-07', endDate: '2099-07-09' }] });
  assert.ok(ctx.evCharging.guestView(STAY).active);
  assert.ok(ctx.evCharging.current());
});

test('rule 10 — asked while another guest is billed or the house is silent: still sent', () => {
  const ctx = setUp();
  ctx.evCharging.setPayer({ reservationId: 2 });
  ctx.house.pollAt = null;
  assert.ok(ctx.evCharging.request(STAY).push);
});

test('the route pushes a new request once, and refuses with 409 EV_REQUEST_CLOSED', async () => {
  const ctx = setUp();
  const pushes = [];
  const controller = buildEvChargingController({ evCharging: () => ctx.evCharging, evSessions: () => ctx.evSessions, push: async (p) => pushes.push(p) });
  const call = async () => {
    const res = {
      code: 200, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
    };
    controller.request({ guest: { stay: STAY }, query: {}, headers: {} }, res);
    await ctx.flush();
    return res;
  };
  await call();
  const again = await call();
  assert.equal(again.body.data.sentAt, ctx.house.clock.toISOString());
  assert.equal(pushes.length, 1);
  ctx.house.marks[1].departureSasDoneAt = 'done';
  const refused = await call();
  assert.deepEqual([refused.code, refused.body.error.code], [409, 'EV_REQUEST_CLOSED']);
});

test('the real API: the stay session asks, the home’s line says who, the module off closes the route', async () => {
  const db = freshDb();
  const values = { evChargerId: 'ev1', evPricePerKwh: '0.35' };
  const pushes = [];
  const ctx = await startApi(db, {
    settingsStore: () => ({ get: (key) => values[key], set: () => {} }),
    homeData: () => null,
    push: () => ({ sendToPref: async (channel, payload) => pushes.push([channel, payload.title]) }),
  });
  try {
    enable(ctx.api, db, 1, { modules: [{ key: 'evCharging', on: true, order: 0 }] });
    const stayId = addStay(db);
    db.prepare("UPDATE reservations SET arrivalSasDoneAt = '2099-07-06 16:00:00' WHERE id = ?").run(stayId);
    assert.equal((await openStay(ctx.call, db, stayId)).status, 200);
    const read = async () => (await ctx.call('GET', '/public/v1/guest/ev-charging')).body.data.request;
    assert.equal((await read()).state, 'open');
    const allDay = db.prepare('INSERT INTO guest_app_service_hours (weekday, fromTime, toTime, propertyId) VALUES (?, ?, ?, ?)');
    for (let day = 0; day < 7; day += 1) { allDay.run(day, '00:00', '24:00', null); allDay.run(day, '03:00', '03:01', 1); }
    assert.equal((await read()).state, 'away', 'the lodging’s own hours win over the shared ones');
    db.prepare('DELETE FROM guest_app_service_hours').run();
    assert.equal((await ctx.call('POST', '/public/v1/guest/ev-charging/request', {})).status, 200);
    assert.equal((await read()).state, 'sent');
    const staff = (await ctx.call('GET', '/api/guest-app/ev-charging', null, { cookie: null })).body;
    assert.deepEqual(staff.requests.map((r) => r.reservationId), [Number(stayId)]);
    assert.deepEqual(pushes.map(([channel]) => channel), ['ev-charging']);
    const answer = await ctx.call('POST', '/api/guest-app/ev-charging/answer', { keep: 'yes' }, { cookie: null });
    assert.equal(answer.status, 400);
    enable(ctx.api, db, 1, { modules: [{ key: 'evCharging', on: false, order: 0 }] });
    assert.equal((await ctx.call('POST', '/public/v1/guest/ev-charging/request', {})).status, 404);
  } finally { await ctx.close(); }
});

test('the migration keeps a charge in progress as it is, and runs twice', () => {
  const Database = require('better-sqlite3');
  const { EV_TABLES_SQL, MIGRATIONS } = require('../migrations');
  const db = new Database(':memory:');
  db.exec(EV_TABLES_SQL);
  db.prepare("INSERT INTO guest_ev_charges (reservationId, chargerId, priceCentsPerKwh, startedAt, startIndex) VALUES (1, 'ev1', 35, '2026-12-31T08:00:00Z', 100)").run();
  const { up } = MIGRATIONS.find((m) => m.name === 'guest_ev_charge_request_v1');
  up(db);
  up(db);
  const row = db.prepare('SELECT * FROM guest_ev_charges').get();
  assert.deepEqual([row.startIndex, row.endedAt, row.firstSessionAt, row.askedAt, row.askedIndex], [100, null, null, null, null]);
  db.close();
});
