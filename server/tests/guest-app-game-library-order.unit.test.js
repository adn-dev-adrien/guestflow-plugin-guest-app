// specs/guest-app/guest-app-game-library.md rule 1 — the games in alphabetical order, in the Studio and in the guest's language.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { URL, addGame, open, reset } = require('./gameFixtures');
const { byName } = require('../games');
const { startStudio } = require('./studioFixtures');
const { tempDir } = require('./guestAppEstateFixtures');

const named = (...names) => names.map((fr, index) => ({ id: index + 1, name: { fr } }));

test('accents and case aside, numbers by their value, the same name by age', () => {
  const sorted = named('Uno', 'élixir', 'Dixit', '1000 Bornes', 'Fantasy', '54 cartes', 'dixit').sort(byName());
  assert.deepEqual(sorted.map((g) => [g.name.fr, g.id]), [['54 cartes', 6], ['1000 Bornes', 4], ['Dixit', 3], ['dixit', 7], ['élixir', 2], ['Fantasy', 5], ['Uno', 1]]);
});

test('the guest reads them in the order of their own language', async () => {
  reset();
  addGame({ name: { fr: 'Mikado', en: 'Pick-up Sticks' } });
  addGame({ name: { fr: 'Élixir', en: 'Elixir' } });
  addGame({ name: { fr: 'Qui est-ce ?', en: 'Guess Who?' } });
  const ctx = await open();
  try {
    const names = async (lang) => (await ctx.call('GET', `${URL}/games?lang=${lang}`)).body.data.games.map((g) => g.name);
    assert.deepEqual(await names('fr'), ['Élixir', 'Mikado', 'Qui est-ce ?']);
    assert.deepEqual(await names('en'), ['Elixir', 'Guess Who?', 'Pick-up Sticks']);
  } finally { await ctx.close(); }
});

test('the Studio lists them by French name, whatever the order they are sent in', async () => {
  const uploadsDir = tempDir();
  const ctx = await startStudio({ bath: false, api: { uploadsDir } });
  const game = (fr) => ({
    id: null, name: { fr, en: '' }, body: { fr: '', en: '' }, mediaIds: [], kind: 'board', minAge: 8, maxAge: null, minPlayers: 2, maxPlayers: 4, duration: '', copies: 1, url: '', price: null, replacementPrice: null, published: false,
  });
  try {
    const saved = await ctx.put('establishment', 'main', 'ludotheque', { games: ['Skyjo', 'Dobble', 'Élixir'].map(game) });
    assert.deepEqual(ctx.fieldOf(saved.body.screen, 'games').value.map((g) => g.name.fr), ['Dobble', 'Élixir', 'Skyjo']);
  } finally {
    await ctx.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }
});
