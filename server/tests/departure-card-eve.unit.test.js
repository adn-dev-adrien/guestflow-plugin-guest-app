// specs/guest-app/guest-app-ev-charge-request.md rule 22 — once the arrival SAS is done, « Vos horaires » waits for the eve of the departure.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cardShows } = require('../arrivalTime');

const STAY = { startDate: '2099-07-06', endDate: '2099-07-09' };
const shows = (today, over = {}) => cardShows({
  ...STAY, today, nowTime: '12:00', validated: true, ...over,
});

test('rule 22 — nothing mid-stay; the eve until 20:00; never on the departure day', () => {
  assert.equal(shows('2099-07-06'), false);
  assert.equal(shows('2099-07-07'), false);
  assert.equal(shows('2099-07-08'), true);
  assert.equal(shows('2099-07-08', { nowTime: '20:00' }), false);
  assert.equal(shows('2099-07-09'), false);
});

test('rule 22 — one night: the eve is the arrival day', () => {
  assert.equal(shows('2099-07-06', { endDate: '2099-07-07' }), true);
});

test('rule 22 — a card payment awaited shows at any time before the departure day', () => {
  assert.equal(shows('2099-07-07', { pending: true }), true);
  assert.equal(shows('2099-07-08', { pending: true, nowTime: '21:00' }), true);
  assert.equal(shows('2099-07-09', { pending: true }), false);
});

test('rule 22 — before the arrival SAS nothing changes', () => {
  assert.equal(shows('2099-07-04', { validated: false }), true);
  assert.equal(shows('2099-07-07', { validated: false }), true);
});
