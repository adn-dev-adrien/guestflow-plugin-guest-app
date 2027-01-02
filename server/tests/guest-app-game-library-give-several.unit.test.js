// specs/guest-app/guest-app-game-library.md rules 41-44 — several games given at once.
const fx = require('./gameFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ADMIN, addGame, db, gameLines, loanRows, open, order, orderRow, reserve, reset,
} = fx;

const giveAll = (ctx, games, extra = {}) => ctx.call('POST', `${ADMIN}/game-loans`, { gameIds: games.map((g) => g.id), reservationId: ctx.stayId, ...extra });
const undo = (ctx, loanIds) => ctx.call('POST', `${ADMIN}/game-loans/undo`, { loanIds });
const act = (ctx, id, action) => ctx.call('POST', `${ADMIN}/game-loans/${id}/${action}`, {});
const gameOrders = (stayId) => db.prepare('SELECT * FROM guest_orders WHERE reservationId = ? ORDER BY id').all(stayId);
const amounts = (stayId) => gameLines(stayId).map((l) => Number(l.amount));
const withStay = (name, fn, options) => test(name, async () => {
  reset();
  const ctx = await open(options);
  try { await fn(ctx); } finally { await ctx.close(); }
});
const trio = () => [addGame({ name: 'Uno' }), addGame({ name: 'Dixit', priceCents: 400 }), addGame({ name: 'Escape', priceCents: 350 })];

withStay('rule 41: three games given in one call, one loan each', async (ctx) => {
  const games = [addGame({ name: 'Uno' }), addGame({ name: 'Dixit' }), addGame({ name: 'Mölkky' })];
  const out = await giveAll(ctx, games);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.message, `3 jeux remis à ${out.body.view.out[0].guestName}.`);
  assert.deepEqual(out.body.undoIds, loanRows().map((l) => l.id));
  assert.deepEqual(loanRows().map((l) => [l.gameId, l.status, l.lastGesture]), games.map((g) => [g.id, 'out', 'gift']));
});

withStay('rule 41: one to fifty distinct games, otherwise refused', async (ctx) => {
  const game = addGame();
  const body = (gameIds) => ctx.call('POST', `${ADMIN}/game-loans`, { gameIds, reservationId: ctx.stayId });
  for (const gameIds of [undefined, [], [game.id, game.id], [0], ['1'], Array.from({ length: 51 }, (_, i) => i + 1)]) {
    assert.deepEqual([(await body(gameIds)).body.code, loanRows().length], ['INVALID_INPUT', 0], JSON.stringify(gameIds));
  }
  assert.equal((await ctx.call('POST', `${ADMIN}/game-loans`, { gameId: game.id, reservationId: ctx.stayId })).status, 400);
  assert.equal((await undo(ctx, [])).body.code, 'INVALID_INPUT');
  assert.equal((await undo(ctx, [1, 1])).body.code, 'INVALID_INPUT');
});

withStay('rule 42: the last copy taken, nothing is written and the game is named before any question of money', async (ctx) => {
  const [uno, dixit, escape] = trio();
  const other = await open({ propertyId: 2 });
  try { await giveAll(other, [uno]); } finally { await other.close(); }
  const before = loanRows().length;
  const out = await giveAll(ctx, [dixit, escape, uno]);
  assert.deepEqual([out.status, out.body.code, out.body.gameId, out.body.error], [409, 'GAME_TAKEN', uno.id, '« Uno » : plus d’exemplaire libre.']);
  assert.deepEqual([out.body.toSettle, loanRows().length, gameOrders(ctx.stayId), gameLines(ctx.stayId)], [undefined, before, [], []]);
});

withStay('rule 42: a failure on the last game takes back the orders and note lines already written', async (ctx) => {
  const games = trio();
  db.exec(`CREATE TRIGGER gift_breaks BEFORE INSERT ON guest_game_loans WHEN NEW.gameId = ${games[2].id} BEGIN SELECT RAISE(ABORT, 'broken'); END`);
  try {
    // The test app has no JSON error handler: the 500 is Express's page, which the fixture cannot parse.
    await assert.rejects(giveAll(ctx, games, { billing: 'note', acceptedTotalCents: 750 }), SyntaxError);
    assert.deepEqual([loanRows(), gameOrders(ctx.stayId), gameLines(ctx.stayId)], [[], [], []]);
  } finally { db.exec('DROP TRIGGER gift_breaks'); }
});

withStay('rule 42: a reservation of the guest becomes the loan, a game they hold changes nothing', async (ctx) => {
  const [held, reserved, fresh] = [addGame({ name: 'Uno' }), addGame({ name: 'Dixit' }), addGame({ name: 'Mölkky' })];
  await giveAll(ctx, [held]);
  await reserve(ctx, reserved.id);
  const out = await giveAll(ctx, [held, reserved, fresh]);
  const rows = loanRows();
  assert.deepEqual([out.status, out.body.undoIds, rows.length], [200, [rows[1].id, rows[2].id], 3]);
  await undo(ctx, out.body.undoIds);
  assert.deepEqual(loanRows().map((l) => l.status), ['out', 'reserved', 'cancelled']);
});

withStay('rule 43: one question with the server’s total, then one order and one line per game', async (ctx) => {
  const games = trio();
  const asked = await giveAll(ctx, games);
  assert.deepEqual([asked.status, asked.body.code, asked.body.gameId], [422, 'BILLING_REQUIRED', undefined]);
  assert.deepEqual(asked.body.toSettle, {
    games: [{ id: games[1].id, name: 'Dixit', priceLabel: '4,00\u00a0€' }, { id: games[2].id, name: 'Escape', priceLabel: '3,50\u00a0€' }], totalCents: 750, totalLabel: '7,50\u00a0€',
  });
  assert.deepEqual([loanRows(), gameLines(ctx.stayId)], [[], []]);
  const out = await giveAll(ctx, games, { billing: 'note', acceptedTotalCents: 750 });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual([amounts(ctx.stayId), gameOrders(ctx.stayId).map((o) => o.total)], [[4, 3.5], [4, 3.5]]);
  assert.deepEqual(loanRows().map((l) => l.billing), [null, 'note', 'note']);
});

withStay('rule 43: « Offrir » writes nothing on the note and needs no total', async (ctx) => {
  const games = trio();
  assert.equal((await giveAll(ctx, games, { billing: 'free' })).status, 200);
  assert.deepEqual([loanRows().map((l) => l.billing), gameLines(ctx.stayId), gameOrders(ctx.stayId)], [[null, 'free', 'free'], [], []]);
});

withStay('rule 43: a game already ordered or reserved is not asked about again', async (ctx) => {
  const [uno, dixit, escape] = trio();
  await order(ctx, dixit.id);
  const asked = await giveAll(ctx, [uno, dixit, escape]);
  assert.deepEqual([asked.body.toSettle.games.map((g) => g.id), asked.body.toSettle.totalCents], [[escape.id], 350]);
  assert.equal((await giveAll(ctx, [uno, dixit])).status, 200);
  assert.deepEqual(amounts(ctx.stayId), [4]);
});

withStay('rule 43: a price changed meanwhile asks again, nothing written', async (ctx) => {
  const games = trio();
  db.prepare('UPDATE guest_games SET priceCents = 500 WHERE id = ?').run(games[1].id);
  for (const extra of [{ billing: 'note', acceptedTotalCents: 750 }, { billing: 'note' }]) {
    const out = await giveAll(ctx, games, extra);
    assert.deepEqual([out.status, out.body.code, out.body.toSettle.totalCents, out.body.toSettle.totalLabel], [422, 'BILLING_REQUIRED', 850, '8,50\u00a0€']);
  }
  assert.deepEqual([loanRows(), gameLines(ctx.stayId)], [[], []]);
});

withStay('rule 43: a card payment left unfinished is withdrawn only once the gift is done', async (ctx) => {
  const game = addGame({ priceCents: 400 });
  const { orderId } = (await order(ctx, game.id, 'card')).body.data;
  await giveAll(ctx, [game]);
  assert.equal(orderRow(orderId).status, 'awaiting_payment');
  await giveAll(ctx, [game], { billing: 'free' });
  assert.equal(orderRow(orderId).status, 'abandoned');
});

withStay('rule 44: « Annuler » takes back the whole gift and its lines, once', async (ctx) => {
  const games = trio();
  const { undoIds } = (await giveAll(ctx, games, { billing: 'note', acceptedTotalCents: 750 })).body;
  const out = await undo(ctx, undoIds);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual([out.body.message, out.body.view.out, gameLines(ctx.stayId), loanRows().map((l) => l.status)], ['Don annulé.', [], [], ['cancelled', 'cancelled', 'cancelled']]);
  assert.deepEqual(gameOrders(ctx.stayId).map((o) => o.status), ['cancelled', 'cancelled']);
  const again = await undo(ctx, undoIds);
  assert.deepEqual([again.status, again.body.message, loanRows().map((l) => l.status)], [200, 'Rien à annuler.', ['cancelled', 'cancelled', 'cancelled']]);
});

withStay('rule 44: a loan changed since the gift is left as it is', async (ctx) => {
  const games = [addGame({ name: 'Uno' }), addGame({ name: 'Dixit' })];
  const { undoIds } = (await giveAll(ctx, games)).body;
  await act(ctx, undoIds[0], 'return');
  await undo(ctx, undoIds);
  assert.deepEqual(loanRows().map((l) => [l.status, l.lastGesture]), [['returned', 'return'], ['cancelled', null]]);
});

test('rules 41-44: the reception gives several games and takes the gift back', () => {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  registry.reset();
  const { register } = require('..');
  register(createContext('guest-app', { db, settingsModel: () => ({ get: () => '', set: () => {}, raw: () => null }) }));
  const allowed = (path) => registry.get('guest-app').roleAccess.reception.some((e) => e.method === 'POST' && e.re.test(path));
  assert.ok(allowed('/guest-app/game-loans'));
  assert.ok(allowed('/guest-app/game-loans/undo'));
});
