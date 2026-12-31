/**
 * « In residence » (specs/guest-app/guest-app-game-library.md rule 14, guest-app-ev-charging.md rule 4): a live stay whose arrival SAS is done or arrival hour reached,
 * and not left. Pure: a stay row (with its SAS marks) and the instant come in.
 */

const { computeWindow } = require('../sdk').coreModule('stayWindow');

const hasArrived = (stay, at) => {
  const window = computeWindow(stay);
  return Boolean(stay.arrivalSasDoneAt || (window && window.checkIn <= at));
};

/** The departure SAS done, or the departure hour passed. */
const hasLeft = (stay, at) => {
  const window = computeWindow(stay);
  return Boolean(stay.departureSasDoneAt || (window && at >= window.checkOut));
};

module.exports = { hasArrived, hasLeft };
