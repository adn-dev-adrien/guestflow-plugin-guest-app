// specs/guest-app/guest-app-game-library.md rules 28-30 — the library as a .zip: all or nothing, always drafts, hostile archives refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { unzipSync, zipSync, strToU8 } = require('fflate');
const { freshDb, startApi } = require('./guestAppFixtures');
const { png, postFile, tempDir } = require('./guestAppEstateFixtures');

const ADMIN = '/api/guest-app';
const GAME = {
  name: { fr: 'Dixit' }, presentation: { fr: '<p>Deviner.</p><script>alert(1)</script>' }, kind: 'board', ages: { min: 8 }, players: { min: 3, max: 6 },
  duration: '30 min', copies: 1, price: 4, replacementPrice: 25, photos: ['images/dixit.png'],
};

const withApi = async (run) => {
  const uploadsDir = tempDir();
  const db = freshDb();
  const ctx = await startApi(db, { uploadsDir });
  const files = () => (fs.existsSync(path.join(uploadsDir, 'guest-app')) ? fs.readdirSync(path.join(uploadsDir, 'guest-app')) : []);
  try { await run({ ...ctx, db, files }); } finally {
    await ctx.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }
};
const archive = async (games, extra = {}) => Buffer.from(zipSync({
  'games.json': strToU8(JSON.stringify({ format: 'game-library', version: 1, games })),
  'images/dixit.png': new Uint8Array(await png()),
  ...extra,
}));
const send = (ctx, bytes) => postFile(ctx, `${ADMIN}/games/import`, { bytes, name: 'jeux.zip', type: 'application/zip' });
const count = (db) => db.prepare('SELECT COUNT(*) AS n FROM guest_games').get().n;

test('an import lands as drafts, sanitised, and its export imports again under another name', () => withApi(async (ctx) => {
  const done = await send(ctx, await archive([GAME]));
  assert.equal(done.status, 201, JSON.stringify(done.body));
  assert.deepEqual(done.body.games.map((g) => g.name), ['Dixit']);
  const row = ctx.db.prepare('SELECT * FROM guest_games').get();
  assert.deepEqual([row.published, row.priceCents, row.replacementCents], [0, 400, 2500]);
  assert.ok(!row.body.includes('script'));

  const exported = Buffer.from(await (await fetch(`${ctx.base}${ADMIN}/games/recipe`)).arrayBuffer());
  const json = JSON.parse(Buffer.from(unzipSync(exported)['games.json']).toString());
  assert.deepEqual([json.format, json.games[0].price, json.games[0].photos.length], ['game-library', 4, 1]);
  const photo = json.games[0].photos[0];
  const again = await send(ctx, Buffer.from(zipSync({ 'games.json': strToU8(JSON.stringify({ ...json, games: [{ ...json.games[0], name: { fr: 'Dixit bis' } }] })), [photo]: unzipSync(exported)[photo] })));
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(count(ctx.db), 2);
}));

test('all or nothing: every refusal at its path, hostile archives refused, no file left', () => withApi(async (ctx) => {
  const refused = async (bytes, paths) => {
    const out = await send(ctx, bytes);
    assert.equal(out.status, 422, JSON.stringify(out.body));
    assert.deepEqual(out.body.errors.map((e) => e.path), paths);
    assert.deepEqual([count(ctx.db), ctx.files().length], [0, 0]);
  };
  await refused(await archive([GAME, { ...GAME, url: 'http://jeu.exemple.fr' }]), ['games[1].url']);
  await refused(await archive([GAME, GAME]), ['games[1].name']);
  await refused(await archive([{ ...GAME, photos: ['../../etc/passwd'] }]), ['games[0].photos']);
  await refused(await archive([GAME], { 'images/dixit.png': strToU8('not an image') }), ['images/dixit.png']);
  await refused(await archive([]), ['archive']);
  await refused(Buffer.from('not a zip'), ['archive']);
  await refused(Buffer.from(zipSync({ '../games.json': strToU8('{}') })), ['archive']);
  await refused(Buffer.from(zipSync({ 'games.json': strToU8(' '.repeat(1025 * 1024)) })), ['archive']);
}));
