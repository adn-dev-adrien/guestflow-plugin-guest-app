// specs/guest-app/guest-app.md rule 70 — what the plugin gives the J-7 and J-2 mails: the flags their templates hang on, and the link's token.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FLAGS, TOKENS } = require('../emailContext');

test('rule 70: the plugin declares the flags the template hangs on, for the J-7 and the J-2, and the token', () => {
  assert.deepEqual(FLAGS.map((f) => f.name), ['hasStayApp', 'hasStayAppGate', 'hasStayAppRoute', 'hasStayAppShop', 'hasStayAppBath', 'hasStayAppShopOnly', 'hasBedPlanToFill', 'hasBedPlanDone', 'hasBabyBedInApp']);
  assert.ok(FLAGS.slice(0, 6).every((f) => f.in.includes('j7') && f.in.includes('j2')));
  assert.equal(TOKENS[0].name, 'stayAppUrl');
});
