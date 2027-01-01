// specs/guest-app/guest-app-game-library.md rule 5 — a lodging's « Modules » screen offers the library, which GuestFlow's declaration does not name;
// « Mon bain » does not.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio } = require('./studioFixtures');
const createLodgingsModel = require('../models/lodgingsModel');
const stayModules = require('../modules');

test('the lodging reads the library once, as a tile, and saves its switch; the bath does not offer it', async () => {
  const studio = await startStudio();
  try {
    const modules = studio.fieldOf((await studio.screen('lodging', 1, 'modules')).body, 'modules').value;
    const entries = modules.filter((m) => m.key === 'games');
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0].label, entries[0].on, entries[0].tile, entries[0].warning], ['Ludothèque', true, true, 'Sans tuile tant qu’aucun jeu n’est en ligne (Établissement › Ludothèque).']);

    const saved = await studio.put('lodging', 1, 'modules', { modules: modules.map(({ key, on }) => ({ key, on: key === 'games' ? false : on })) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(stayModules.readModules(createLodgingsModel(studio.db).get(1).modules).find((m) => m.key === 'games').on, false);

    const missing = await studio.put('lodging', 1, 'modules', { modules: modules.filter((m) => m.key !== 'games').map(({ key, on }) => ({ key, on })) });
    assert.equal(missing.status, 422);

    const bath = studio.fieldOf((await studio.screen('bath', 5, 'modules')).body, 'modules').value;
    assert.equal(bath.some((m) => m.key === 'games'), false);
  } finally { await studio.close(); }
});
