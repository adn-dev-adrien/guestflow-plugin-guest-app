/**
 * specs/guest-app/guest-app-ev-charge-request.md rules 15-16 — the session an open question is about, kept on the charge: another payer can still be
 * billed from it once the car has gone. Null without a question.
 */
const questionSession = (charge) => (charge && charge.askedAt ? { startedAt: charge.askedAt, startIndex: charge.askedIndex } : null);

module.exports = { questionSession };
