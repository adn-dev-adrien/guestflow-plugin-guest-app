// specs/guest-app/guest-app-game-library.md rules 16, 20, 24, 35-37 — what is corrected after the fact: an answer of the SAS, an order taken another way, a stock that moved.
const fx = require('./gameFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ADMIN, LEAVING, URL, addGame, db, gameLines, library, loanRows, open, order, orderRow, payCard, payLink, reserve, reset, settle,
} = fx;

const act = (ctx, id, action, body = {}) => ctx.call('POST', `${ADMIN}/game-loans/${id}/${action}`, body);
const give = (ctx, gameId, extra = {}) => ctx.call('POST', `${ADMIN}/game-loans`, { gameIds: [gameId], reservationId: ctx.stayId, ...extra });
const withStay = (name, fn, options) => test(name, async () => {
  reset();
  const ctx = await open(options);
  try { await fn(ctx); } finally { await ctx.close(); }
});

withStay('rule 24: « Rendu » touched by mistake goes back to « Pas rendu » and is billed', async (ctx) => {
  const game = addGame({ replacementCents: 2500 });
  const id = (await give(ctx, game.id)).body.undoIds[0];
  await act(ctx, id, 'return');
  const out = await act(ctx, id, 'missing', { bill: true });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual([loanRows()[0].status, loanRows()[0].closedAt, gameLines(ctx.stayId).length, ctx.api.gameSasView(ctx.stayId)[0].answer], ['out', null, 1, 'missing']);
}, LEAVING);

withStay('rule 24: not when the copy left with another guest meanwhile', async (ctx) => {
  const game = addGame({ replacementCents: 2500 });
  const id = (await give(ctx, game.id)).body.undoIds[0];
  await act(ctx, id, 'return');
  const other = await open({ propertyId: 2 });
  try {
    assert.equal((await reserve(other, game.id)).status, 200);
    assert.equal((await act(ctx, id, 'missing', { bill: true })).body.code, 'GAME_TAKEN');
    assert.equal(gameLines(ctx.stayId).length, 0);
  } finally { await other.close(); }
}, LEAVING);

withStay('rule 35: an unfinished card payment gives way to the next order, whoever takes it', async (ctx) => {
  const game = addGame({ priceCents: 400 });
  const first = (await order(ctx, game.id, 'card')).body.data.orderId;
  const second = (await order(ctx, game.id, 'card')).body.data.orderId;
  assert.deepEqual([orderRow(first).status, orderRow(second).status], ['abandoned', 'awaiting_payment']);
  assert.equal((await order(ctx, game.id, 'note')).status, 200);
  assert.equal(orderRow(second).status, 'abandoned');

  const given = addGame({ priceCents: 400, name: 'Donné' });
  const third = (await order(ctx, given.id, 'card')).body.data.orderId;
  assert.equal((await give(ctx, given.id, { billing: 'note', acceptedTotalCents: 400 })).status, 200);
  assert.equal(orderRow(third).status, 'abandoned');
});

withStay('rule 39: the push says what was paid, not today’s price', async (ctx) => {
  const game = addGame({ priceCents: 400 });
  const { orderId } = (await order(ctx, game.id, 'card')).body.data;
  db.prepare('UPDATE guest_games SET priceCents = NULL WHERE id = ?').run(game.id);
  await payCard(ctx, orderId);
  await settle();
  assert.match(ctx.pushes[0].payload.body, /4,00.€ payés par carte/);
});

withStay('rule 36: a bought online game taken offline stays with its buyer, alone, and cannot be ordered', async (ctx) => {
  const game = addGame({ priceCents: 400, copies: 0, url: 'https://jeu.exemple.fr' });
  await order(ctx, game.id);
  db.prepare('UPDATE guest_games SET published = 0 WHERE id = ?').run(game.id);
  const seen = await library(ctx);
  assert.deepEqual(seen.games.map((g) => [g.url, g.action]), [['https://jeu.exemple.fr', 'none']]);
  addGame({ name: 'Autre' });
  const other = await open({ propertyId: 2 });
  try {
    assert.deepEqual((await library(other)).games.map((g) => g.name), ['Autre']);
  } finally { await other.close(); }
});

withStay('rule 20: one copy is never handed over twice', async (ctx) => {
  const game = addGame();
  await reserve(ctx, game.id);
  const other = await open({ propertyId: 2 });
  try {
    // What an extended stay leaves: two reservations standing for one copy.
    db.prepare("INSERT INTO guest_game_loans (gameId, reservationId, status, reservedAt) VALUES (?, ?, 'reserved', ?)").run(game.id, other.stayId, new Date().toISOString());
    const [a, b] = loanRows();
    assert.equal((await act(ctx, a.id, 'hand')).status, 200);
    assert.equal((await act(ctx, b.id, 'hand')).body.code, 'GAME_TAKEN');
  } finally { await other.close(); }
});

withStay('rule 37: a line settled mid-stay stays on the note, its reservation is released', async (ctx) => {
  const game = addGame({ priceCents: 400 });
  await order(ctx, game.id);
  db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(new Date().toISOString(), ctx.stayId);
  assert.equal((await ctx.call('POST', `${URL}/note/pay`)).status, 200);
  await payLink(ctx, db.prepare('SELECT * FROM payment_links WHERE reservationId = ? ORDER BY id DESC').get(ctx.stayId));
  const out = await act(ctx, loanRows()[0].id, 'cancel');
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual([loanRows()[0].status, gameLines(ctx.stayId).length], ['cancelled', 1]);
});

withStay('rule 16: a game given twice to the same guest offers nothing to undo', async (ctx) => {
  const game = addGame({ priceCents: 400, copies: 2 });
  assert.ok((await give(ctx, game.id, { billing: 'note', acceptedTotalCents: 400 })).body.undoIds.length);
  const again = await give(ctx, game.id, { billing: 'note', acceptedTotalCents: 400 });
  assert.deepEqual([again.status, again.body.undoIds, loanRows().length, gameLines(ctx.stayId).length], [200, [], 1, 1]);
});
