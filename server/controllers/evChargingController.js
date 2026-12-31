/**
 * The garage socket's routes (specs/guest-app/guest-app-ev-charging.md §4.3). Thin: parse → `evCharging` → JSON.
 *
 *   GET /public/v1/guest/ev-charging       the stay's view: price, the charge in progress, the finished ones
 *   GET /api/guest-app/ev-charging         the operator's view: the payer now, who may be billed, the plug-in session
 *   PUT /api/guest-app/ev-charging/payer   `{ reservationId | null, fromSession?, expectedPayerId? }` — rules 5-11, 13c; answers `{ billed, line?, flag?, notes, summary, message }`
 *   POST /public/v1/guest/ev-charging/request   specs/guest-app/guest-app-ev-charge-request.md rules 1-11 → `{ sentAt, sentLabel }` (+ `demo: true`)  409 EV_REQUEST_CLOSED
 *   POST /api/guest-app/ev-charging/answer      `{ keep, askedAt }` — its rules 15-16; answers like `payer`
 */

const sdk = require('../../sdk');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');

const publicHttp = sdk.coreModule('publicHttp');

/** The answer of a change of payer, to the operator. */
const changed = (res, outcome) => {
  if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.message, code: outcome.code });
  return res.json({
    billed: outcome.billed,
    ...(outcome.line ? { line: outcome.line } : {}),
    ...(outcome.flag ? { flag: outcome.flag } : {}),
    notes: outcome.notes || [],
    summary: outcome.summary || null,
    message: outcome.message || null,
  });
};

function buildEvChargingController({ evCharging, evSessions, push }) {
  const readGuest = (req, res) => {
    const view = evCharging().guestView(req.guest.stay, languageOf(req, req.guest.stay));
    if (!view) return res.status(404).json({ error: { code: 'EV_NOT_CONFIGURED', message: 'Not available' } });
    return publicHttp.ok(res, view);
  };

  const readOperator = (req, res) => {
    evSessions().observe();
    const stayId = Number(req.query.reservationId);
    return res.json(evCharging().operatorView(evSessions().view(), Number.isInteger(stayId) && stayId > 0 ? stayId : null));
  };

  const request = (req, res) => {
    const outcome = evCharging().request(req.guest.stay, languageOf(req, req.guest.stay));
    if (!outcome.ok) return fail(res, refusal(outcome.status, outcome.code, outcome.message));
    // Best effort, once the request is stored: a failure never reaches the guest.
    if (outcome.push) Promise.resolve().then(() => push(outcome.push)).catch(() => {});
    return publicHttp.ok(res, { sentAt: outcome.sentAt, sentLabel: outcome.sentLabel, ...(outcome.demo ? { demo: true } : {}) });
  };

  const answer = (req, res) => {
    const { keep, askedAt } = req.body || {};
    if (typeof keep !== 'boolean' || typeof askedAt !== 'string') return res.status(400).json({ error: 'Réponse invalide.', code: 'INVALID_ANSWER' });
    return changed(res, evCharging().answerQuestion({ keep, askedAt, by: req.user ? req.user.id : null }));
  };

  const setPayer = (req, res) => {
    const { reservationId = null, fromSession = false, expectedPayerId } = req.body || {};
    const isPayer = (id) => id === null || (Number.isInteger(id) && id > 0);
    if (!isPayer(reservationId) || (expectedPayerId !== undefined && !isPayer(expectedPayerId)) || typeof fromSession !== 'boolean') return res.status(400).json({ error: 'Payeur invalide.', code: 'INVALID_PAYER' });
    const outcome = evCharging().setPayer({
      reservationId, fromSession, expectedPayerId, by: req.user ? req.user.id : null,
    });
    if (outcome.ok) evSessions().observe();
    return changed(res, outcome);
  };

  return {
    readGuest, readOperator, request, setPayer, answer,
  };
}

module.exports = { buildEvChargingController };
