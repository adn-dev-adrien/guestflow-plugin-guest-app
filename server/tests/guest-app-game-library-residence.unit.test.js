// specs/guest-app/guest-app-game-library.md rule 14 — « stay in residence » at each bound: the arrival marked or its hour reached, the departure marked or its hour passed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { hasArrived, hasLeft } = require('../residence');

const stay = { startDate: '2099-07-06', endDate: '2099-07-09', checkInTime: '16:00', checkOutTime: '10:00' };
const at = (day, time) => new Date(`2099-07-${day}T${time}:00+02:00`);

test('arrival: from the check-in hour, or as soon as the arrival SAS is done', () => {
  assert.equal(hasArrived(stay, at('06', '15:59')), false);
  assert.equal(hasArrived(stay, at('06', '16:00')), true);
  assert.equal(hasArrived({ ...stay, arrivalSasDoneAt: '2099-07-06T08:00:00Z' }, at('06', '10:00')), true);
});

test('departure: from the check-out hour, or as soon as the departure SAS is done', () => {
  assert.equal(hasLeft(stay, at('09', '09:59')), false);
  assert.equal(hasLeft(stay, at('09', '10:00')), true);
  assert.equal(hasLeft({ ...stay, departureSasDoneAt: '2099-07-09T06:00:00Z' }, at('09', '08:30')), true);
});
