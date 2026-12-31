// specs/guest-app/guest-app-ev-charge-request.md rules 13-17 — a charge that resumes asks « pour qui ? »; the payer in place pays until answered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

function setUp() {
  const ctx = build();
  const plug = (kwh = 1) => {
    ctx.house.vehicle = 'charging';
    ctx.tick(10, kwh);
    ctx.evSessions.observe();
  };
  const unplug = () => {
    ctx.house.vehicle = 'disconnected';
    ctx.tick(5);
    ctx.evSessions.observe();
  };
  const question = () => ctx.evCharging.operatorView().question;
  ctx.evCharging.setPayer({ reservationId: 1 });
  return {
    ...ctx, plug, unplug, question,
  };
}

test('rules 13, 15 — the first session is announced, the next one asks, once', async () => {
  const ctx = setUp();
  ctx.plug();
  assert.equal(ctx.question(), null);
  ctx.unplug();
  ctx.plug();
  ctx.evSessions.observe();
  await ctx.flush();
  assert.equal(ctx.house.pushes.length, 2);
  assert.equal(ctx.house.pushes[0].title, 'Recharge VE démarrée');
  assert.equal(ctx.house.pushes[1].title, 'Nouvelle recharge : pour qui ?');
  assert.match(ctx.house.pushes[1].body, /^Facturée à Jean Martin · Le Gîte · .+\. Pour vous \?$/);
  assert.equal(ctx.house.pushes[1].url, '/?prise-ve=reprise');
  assert.match(ctx.question().label, /^Nouvelle recharge à .+ : pour qui \?$/);
});

test('rule 13 — a socket that only meters: a pause under 30 minutes is silent, over it the next charge asks', async () => {
  const ctx = build();
  ctx.house.noVehicle = true;
  ctx.evCharging.setPayer({ reservationId: 1 });
  const at = (watts, minutes) => { ctx.house.watts = watts; ctx.tick(minutes, 0.5); ctx.evSessions.observe(); };
  at(3000, 1);
  at(0, 1);
  at(3000, 20);
  await ctx.flush();
  assert.equal(ctx.house.pushes.length, 1);
  at(0, 1);
  at(0, 31);
  at(3000, 1);
  await ctx.flush();
  assert.equal(ctx.house.pushes[1].title, 'Nouvelle recharge : pour qui ?');
});

test('rule 15 — a payer chosen while the car is plugged: that session is their first', async () => {
  const ctx = build();
  ctx.house.vehicle = 'connected';
  ctx.evSessions.observe();
  ctx.evCharging.setPayer({ reservationId: 1 });
  ctx.house.vehicle = 'charging';
  ctx.tick(10, 2);
  ctx.evSessions.observe();
  await ctx.flush();
  assert.equal(ctx.evCharging.operatorView().question, null);
  assert.equal(ctx.house.pushes.length, 0);
});

test('rules 14-15 — « the guest » closes the question and changes nothing', () => {
  const ctx = setUp();
  ctx.plug();
  ctx.unplug();
  ctx.plug();
  const { askedAt } = ctx.question();
  assert.equal(ctx.evCharging.answerQuestion({ keep: true, askedAt }).ok, true);
  assert.equal(ctx.question(), null);
  assert.equal(ctx.evCharging.current().reservationId, 1);
  ctx.evSessions.observe();
  assert.equal(ctx.question(), null);
});

test('rules 15-16 — « Votre véhicule », after the car has stopped and with a silent house: billed up to the start of that session', () => {
  const ctx = setUp();
  ctx.plug(4);
  ctx.unplug();
  ctx.plug(0);
  ctx.tick(10, 7);
  ctx.unplug();
  const { askedAt } = ctx.question();
  ctx.house.gone = true;
  assert.equal(ctx.evCharging.operatorView().payer.guestName, 'Jean Martin', 'the question still names its payer');
  const out = ctx.evCharging.answerQuestion({ keep: false, askedAt });
  assert.equal(out.ok, true);
  assert.equal(ctx.evCharging.current(), null);
  assert.equal(ctx.house.sold[0].amountCents, 140, '4 kWh × 0,35 €: nothing after the asked index');
});

test('rules 14, 16 — unanswered, a further resume replaces the question; an answer to the old one is refused', () => {
  const ctx = setUp();
  ctx.plug(2);
  ctx.unplug();
  ctx.plug(3);
  const first = ctx.question().askedAt;
  ctx.unplug();
  ctx.plug(1);
  assert.notEqual(ctx.question().askedAt, first);
  const out = ctx.evCharging.answerQuestion({ keep: false, askedAt: first });
  assert.deepEqual([out.status, out.code], [409, 'EV_PAYER_CHANGED']);
  assert.equal(ctx.evCharging.current().reservationId, 1);
});

test('rule 17 — a change of payer closes the question', () => {
  const ctx = setUp();
  ctx.plug();
  ctx.unplug();
  ctx.plug();
  ctx.evCharging.setPayer({ reservationId: 2 });
  assert.equal(ctx.question(), null);
});

test('rule 15 — « Un autre séjour » once the car has gone: they pay from the resume, the first guest only what came before', () => {
  const ctx = setUp();
  ctx.plug(4);
  ctx.unplug();
  ctx.plug(0);
  ctx.tick(10, 7);
  ctx.unplug();
  const { session } = ctx.evCharging.operatorView(ctx.evSessions.view());
  assert.equal(session.movable, true);
  assert.equal(ctx.evCharging.setPayer({ reservationId: 2, fromSession: true }).ok, true);
  assert.equal(ctx.house.sold[0].amountCents, 140, 'Jean: 4 kWh');
  assert.equal(ctx.evCharging.payerOf(2).energyKwh, 7);
});

test('rule 13 — a session that never charged since the payer was chosen is not their first: no question', async () => {
  const ctx = build();
  ctx.house.vehicle = 'connected';
  ctx.evSessions.observe();
  ctx.evCharging.setPayer({ reservationId: 1 });
  ctx.house.vehicle = 'disconnected';
  ctx.tick(5);
  ctx.evSessions.observe();
  ctx.house.vehicle = 'charging';
  ctx.tick(5, 1);
  ctx.evSessions.observe();
  await ctx.flush();
  assert.equal(ctx.evCharging.operatorView().question, null);
  assert.deepEqual(ctx.house.pushes.map((p) => p.title), ['Recharge VE démarrée']);
});

test('rule 15 — a meter reset before the resume: « Votre véhicule » still says the line is to enter by hand', () => {
  const ctx = setUp();
  ctx.plug(10);
  ctx.unplug();
  ctx.db.prepare('UPDATE guest_ev_charges SET startIndex = startIndex + 1000').run();
  ctx.plug(0);
  const out = ctx.evCharging.answerQuestion({ keep: false, askedAt: ctx.question().askedAt });
  assert.equal(out.flag, 'meter-reset');
});
