// specs/guest-app/guest-app-game-library.md rules 3-5, 20, 25-27 — the Studio's screen « Ludothèque »: the list saved all or nothing, its settings and its preview.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { STUDIO, startStudio } = require('./studioFixtures');
const { png, postFile, tempDir } = require('./guestAppEstateFixtures');

const SCREEN = ['establishment', 'main', 'ludotheque'];
const draft = (over = {}) => ({
  id: null, name: { fr: 'Dixit', en: '' }, body: { fr: '', en: '' }, mediaIds: [], kind: 'board', minAge: 8, maxAge: null, minPlayers: 3, maxPlayers: 6, duration: '30 min', copies: 1, url: '', price: null, replacementPrice: null, published: false, ...over,
});

const withStudio = (name, fn) => test(name, async () => {
  const uploadsDir = tempDir();
  const ctx = await startStudio({ bath: false, api: { uploadsDir } });
  try { await fn(ctx); } finally {
    await ctx.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }
});

withStudio('the screen: the games alone in their section, the two settings in another, the media with them', async (ctx) => {
  const { body } = await ctx.screen(...SCREEN);
  assert.deepEqual(body.sections.map((s) => s.fields.map((f) => [f.key, f.type])), [[['games', 'games']], [['gamesPickupPlace', 'text'], ['gamesPerStay', 'number']]]);
  const games = ctx.fieldOf(body, 'games');
  assert.deepEqual([games.value, games.props.limits, games.props.kinds[0]], [[], { photos: 10, copies: 20, price: 500 }, { key: 'board', label: 'Jeu de société' }]);
  assert.equal(games.props.importUrl, '/api/guest-app/games/import');
  assert.ok(Array.isArray(body.media));
  assert.equal(body.preview, 'games');
  assert.equal(ctx.fieldOf(body, 'gamesPickupPlace').value, 'Au bâtiment d’accueil');
  assert.equal(ctx.fieldOf(body, 'gamesPerStay').value, null);
});

withStudio('a save is all or nothing, each refusal at games.<index>.<field>', async (ctx) => {
  const refused = await ctx.put(...SCREEN, { games: [draft(), draft({ name: { fr: '' }, minAge: 30, published: true })], gamesPerStay: 40 });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.ok(refused.body.errors['games.1.name'] && refused.body.errors['games.1.minAge'] && refused.body.errors.gamesPerStay, JSON.stringify(refused.body.errors));
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM guest_games').get().n, 0);
  const offline = await ctx.put(...SCREEN, { games: [draft({ published: true })] });
  assert.ok(offline.body.errors['games.0.mediaIds'] && offline.body.errors['games.0.body']);
});

withStudio('upload, save, reorder and remove; a lent game keeps its copies and stays', async (ctx) => {
  const uploaded = await postFile(ctx, `${STUDIO}/subjects/establishment/main/fields/games/ops/upload`, { bytes: await png(), name: 'a.png', type: 'image/png' });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  const mediaId = uploaded.body.media.id;
  const game = draft({ body: { fr: '<p>Deviner.</p>', en: '' }, mediaIds: [mediaId], published: true, price: 4 });
  const saved = await ctx.put(...SCREEN, { games: [game, draft({ name: { fr: 'Molkky' } })], gamesPerStay: 2, gamesPickupPlace: 'Dans la grange' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const stored = ctx.fieldOf(saved.body.screen, 'games').value;
  assert.deepEqual(stored.map((g) => [g.name.fr, g.published, g.statusLabel, g.freeLabel, g.price]), [['Dixit', true, 'En ligne', '1 sur 1 disponible', 4], ['Molkky', false, 'Brouillon', '1 sur 1 disponible', null]]);
  assert.equal(stored[0].media[0].id, mediaId);

  const swapped = await ctx.put(...SCREEN, { games: [stored[1], stored[0]] });
  assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
  assert.deepEqual(ctx.fieldOf(swapped.body.screen, 'games').value.map((g) => g.name.fr), ['Molkky', 'Dixit']);

  ctx.db.prepare("INSERT INTO guest_game_loans (gameId, reservationId, status, outAt) VALUES (?, 999, 'out', '2099-01-01T10:00:00Z')").run(stored[0].id);
  const fewer = await ctx.put(...SCREEN, { games: [{ ...stored[0], copies: 0 }, stored[1]] });
  assert.ok(fewer.body.errors['games.0.copies'], JSON.stringify(fewer.body));
  const stale = await ctx.put(...SCREEN, { games: [stored[0], { ...stored[1], storedCopies: 2 }] });
  assert.match(stale.body.errors['games.1.copies'], /stock a changé/, 'a copy scrapped while the screen was open');
  const gone = await ctx.put(...SCREEN, { games: [stored[1], { ...stored[0], removed: true }] });
  assert.match(gone.body.errors.games, /Dixit/);

  // A game imported while the screen was open is not in the list saved: kept, last. Only a marked one goes.
  const others = await ctx.put(...SCREEN, { games: [stored[1]] });
  assert.deepEqual(ctx.fieldOf(others.body.screen, 'games').value.map((g) => g.name.fr), ['Molkky', 'Dixit']);
  const removed = await ctx.put(...SCREEN, { games: [stored[0], { ...stored[1], removed: true }] });
  assert.deepEqual(ctx.fieldOf(removed.body.screen, 'games').value.map((g) => g.name.fr), ['Dixit']);
});

withStudio('rule 25: the preview is GET /games on the draft, a half-typed game left out', async (ctx) => {
  const out = await ctx.preview(...SCREEN, { games: [draft(), draft({ name: { fr: '' } })], gamesPerStay: 2, gamesPickupPlace: 'Dans la grange' });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const { model } = out.body;
  assert.deepEqual(Object.keys(model), ['kind', 'tabs', 'pickupPlace', 'canOrder', 'closedLabel', 'limitLabel', 'cardAvailable', 'games', 'mine']);
  assert.deepEqual([model.kind, model.pickupPlace, model.canOrder, model.mine, model.games.length, model.games[0].action], ['games', 'Dans la grange', true, [], 1, 'reserve']);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM guest_games').get().n, 0);
});
