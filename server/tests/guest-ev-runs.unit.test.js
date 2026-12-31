// specs/guest-app/guest-app-ev-charge-request.md rules 18-21 — one row per charge: its hours, its kWh, who pays it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

function setUp({ payer = 1 } = {}) {
  const ctx = build();
  if (payer) ctx.evCharging.setPayer({ reservationId: payer });
  const see = (vehicle, minutes = 3, kwh = 0) => {
    ctx.house.vehicle = vehicle;
    ctx.tick(minutes, kwh);
    ctx.evSessions.observe();
  };
  const runs = (stay) => ctx.evCharging.operatorView(null, stay).runs;
  const stored = () => ctx.db.prepare('SELECT reservationId, startIndex, endIndex, endedAt FROM guest_ev_runs ORDER BY id').all();
  return {
    ...ctx, see, runs, stored,
  };
}

test('rule 18 — ten attempts, ten rows, one payer', () => {
  const ctx = setUp();
  for (let i = 0; i < 10; i += 1) {
    ctx.see('charging');
    ctx.see('disconnected', 3, 0.5);
  }
  assert.equal(ctx.runs().length, 10);
  assert.ok(ctx.runs().every((r) => r.who === 'Jean Martin'));
  assert.match(ctx.runs()[0].label, /^26 déc\. · .+ – .+ · 0,5 kWh$/);
});

test('rule 18 — an interruption under 2 minutes is the same charge; running, the row says since when', () => {
  const ctx = setUp();
  ctx.see('charging');
  ctx.see('connected', 1, 1);
  ctx.see('charging', 1);
  assert.equal(ctx.stored().length, 1);
  assert.match(ctx.runs()[0].label, /^26 déc\. · depuis /);
  ctx.see('connected', 1);
  ctx.see('charging', 2);
  assert.equal(ctx.stored().length, 2);
});

test('rule 18 — the owner has rows; a stay’s list holds its own only', () => {
  const ctx = setUp({ payer: null });
  ctx.see('charging');
  ctx.see('disconnected', 3, 1);
  ctx.evCharging.setPayer({ reservationId: 2 });
  ctx.see('charging');
  assert.deepEqual(ctx.runs().map((r) => r.who), ['Claire Durand-Lemoine', 'Votre véhicule']);
  assert.equal(ctx.runs(2).length, 1);
  assert.equal(ctx.evCharging.payerOf(2).runs.length, 1);
});

test('rule 18 — a silent house invents no end; an unplugged or unconfigured socket ends the row', () => {
  const ctx = setUp();
  ctx.see('charging');
  ctx.house.pollAt = null;
  ctx.house.vehicle = 'disconnected';
  ctx.evSessions.observe();
  assert.equal(ctx.stored()[0].endedAt, null);
  ctx.house.pollAt = ctx.house.clock;
  ctx.house.price = null;
  ctx.evSessions.observe();
  assert.ok(ctx.stored()[0].endedAt);
});

test('rule 20 — « from now » during a charge ends the row and starts another for the new payer', () => {
  const ctx = setUp();
  ctx.see('charging');
  ctx.tick(10, 3);
  ctx.evCharging.setPayer({ reservationId: 2 });
  ctx.see('charging', 3, 2);
  assert.deepEqual(ctx.stored().map((r) => [r.reservationId, r.endIndex - r.startIndex > 2.5]), [[1, true], [2, false]]);
});

test('rule 20 — « from the session » moves the rows since that index, the earlier ones stay', () => {
  const ctx = setUp();
  ctx.see('charging');
  ctx.see('disconnected', 3, 1);
  ctx.see('charging');
  ctx.see('connected', 3, 1);
  ctx.see('charging');
  ctx.evCharging.setPayer({ reservationId: null, fromSession: true });
  assert.deepEqual(ctx.stored().map((r) => r.reservationId), [1, null, null]);
});

test('rules 15, 20 — « Votre véhicule » on a row reopened across two sessions splits it at the asked index', () => {
  const ctx = setUp();
  ctx.see('charging');
  ctx.see('charging', 3, 2);
  ctx.see('disconnected', 1);
  ctx.see('charging', 0.5);
  ctx.see('charging', 3, 5);
  ctx.evCharging.answerQuestion({ keep: false, askedAt: ctx.evCharging.operatorView().question.askedAt });
  const rows = ctx.stored();
  assert.deepEqual(rows.map((r) => r.reservationId), [1, null]);
  assert.equal(rows[0].endIndex, rows[1].startIndex);
  assert.equal(Math.round((rows[0].endIndex - rows[0].startIndex) * 10), 20);
});

test('a deleted stay: its row ends and the owner’s begins', () => {
  const ctx = setUp();
  ctx.see('charging');
  ctx.evCharging.release(1);
  ctx.see('charging');
  assert.deepEqual(ctx.stored().map((r) => [r.reservationId, Boolean(r.endedAt)]), [[1, true], [null, false]]);
});

test('rule 20 — a payer chosen as the charge begins takes the row: no empty one is left behind', () => {
  const ctx = setUp({ payer: null });
  ctx.see('charging');
  ctx.evCharging.setPayer({ reservationId: 1 });
  ctx.see('charging', 3, 2);
  assert.deepEqual(ctx.stored().map((r) => r.reservationId), [1]);
});
