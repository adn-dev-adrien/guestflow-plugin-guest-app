// specs/guest-app/guest-app-demo-mode.md rule 34 — `GET /studio/demo-link?open=1` leads to the live demo link, or to the screen that says the address is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const { startStudio } = require('./studioFixtures');

const PATH = '/api/guest-app/studio/demo-link';
const open = (studio) => fetch(`${studio.base}${PATH}?open=1`, { redirect: 'manual' });

test('rule 34: the shortcut follows the link of the moment, a regenerated one included', async () => {
  const studio = await startStudio({ api: { guestHost: 'sejour.example.test' } });
  try {
    const first = (await studio.call('GET', PATH)).body.url;
    const opened = await open(studio);
    assert.deepEqual([opened.status, opened.headers.get('location'), opened.headers.get('cache-control')], [302, first, 'no-store']);
    const next = (await studio.call('POST', `${PATH}/regenerate`)).body.url;
    assert.notEqual(next, first);
    assert.equal((await open(studio)).headers.get('location'), next);
  } finally { await studio.close(); }
});

test('rule 34: without an address the shortcut opens the Application screen, which says where to enter it', async () => {
  const studio = await startStudio();
  try {
    const missing = await open(studio);
    assert.deepEqual([missing.status, missing.headers.get('location')], [302, '/studio/etablissement/application']);
  } finally { await studio.close(); }
});
