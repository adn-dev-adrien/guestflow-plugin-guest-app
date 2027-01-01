// specs/guest-app/guest-app-demo-mode.md rule 34 — `GET /studio/demo-link?open=1` leads to the live demo link, or to the screen that says the address is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const { startStudio } = require('./studioFixtures');

const PATH = '/api/guest-app/studio/demo-link';

test('rule 34: the shortcut follows the link of the moment, a regenerated one included; without an address it opens the Application screen', async () => {
  const studio = await startStudio();
  try {
    const open = () => fetch(`${studio.base}${PATH}?open=1`, { redirect: 'manual' });
    const missing = await open();
    assert.deepEqual([missing.status, missing.headers.get('location')], [302, '/studio/etablissement/application']);

    studio.settings.set('guestHost', 'sejour.example.test');
    const first = (await studio.call('GET', PATH)).body.url;
    const opened = await open();
    assert.deepEqual([opened.status, opened.headers.get('location'), opened.headers.get('cache-control')], [302, first, 'no-store']);

    const next = (await studio.call('POST', `${PATH}/regenerate`)).body.url;
    assert.notEqual(next, first);
    assert.equal((await open()).headers.get('location'), next);
  } finally { await studio.close(); }
});
