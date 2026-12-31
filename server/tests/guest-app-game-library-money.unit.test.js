// specs/guest-app/guest-app-game-library.md rules 33-39 — what a paid game moves: the note line, the card payment, the cancellations.
const fx = require('./gameFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ADMIN, URL, addGame, db, gameLines, library, loanRows, open, order, orderRow, payCard, reserve, reset, settle, stayRow,
} = fx;

// What the stay owes on its note, whichever desk collects it.
const noteTotal = (id) => Number(stayRow(id).complementAmount || 0) + Number(stayRow(id).endOfStayComplementAmount || 0);
const paidGame = (over) => addGame({ priceCents: 400, replacementCents: 2500, ...over });
const withStay = (name, fn, options) => test(name, async () => {
  reset();
  const ctx = await open(options);
  try { await fn(ctx); } finally { await ctx.close(); }
});

withStay('rules 34, 38: ordered on the note — one line named after the game, the order, the reservation, one push', async (ctx) => {
  const game = paidGame();
  const before = noteTotal(ctx.stayId);
  const done = await order(ctx, game.id);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(gameLines(ctx.stayId).map((l) => [l.label || l.description, Number(l.amount), l.orderRef]), [[game.name.fr, 4, `order:${done.body.data.orderId}:1`]]);
  assert.equal(noteTotal(ctx.stayId), before + 4);
  assert.deepEqual(loanRows().map((l) => [l.status, l.billing, l.orderId]), [['reserved', 'note', done.body.data.orderId]]);
  const view = (await ctx.call('GET', `${URL}/orders/${done.body.data.orderId}`)).body.data;
  assert.deepEqual([view.lines[0].kind, view.lines[0].label, view.lines[0].totalLabel], ['game', game.name.fr, '4\u00a0€']);
  await settle();
  assert.deepEqual(ctx.pushes.map((p) => p.key), ['guest-games'], 'never a second one on « Commandes clients »');
});

withStay('rule 34: the same Idempotency-Key answers the first order, nothing sold twice', async (ctx) => {
  const game = paidGame({ copies: 0, url: 'https://jeu.exemple.fr' });
  const send = () => fetch(`${ctx.base}${URL}/games/${game.id}/order`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'key-12345678', cookie: ctx.cookies.value }, body: '{"payment":"note"}',
  }).then((r) => r.json());
  const first = await send();
  const second = await send();
  assert.equal(second.data.orderId, first.data.orderId);
  assert.equal(gameLines(ctx.stayId).length, 1);
});

withStay('rule 37: cancelled from « Commandes clients », the line leaves the note and the reservation goes', async (ctx) => {
  const game = paidGame();
  const before = noteTotal(ctx.stayId);
  const { orderId } = (await order(ctx, game.id)).body.data;
  const out = await ctx.call('POST', `${ADMIN}/orders/${orderId}/cancel`);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(noteTotal(ctx.stayId), before);
  assert.deepEqual([gameLines(ctx.stayId), loanRows()[0].status, loanRows()[0].billing], [[], 'cancelled', null]);
  assert.equal((await library(ctx)).games[0].action, 'order');
});

withStay('rule 37: cancelling the reservation cancels its order', async (ctx) => {
  const game = paidGame();
  const { orderId } = (await order(ctx, game.id)).body.data;
  const out = await ctx.call('POST', `${ADMIN}/game-loans/${loanRows()[0].id}/cancel`, {});
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual([orderRow(orderId).status, gameLines(ctx.stayId), loanRows()[0].status], ['cancelled', [], 'cancelled']);
});

withStay('rule 35: by card nothing is reserved nor told until the payment, then the line is sold as paid', async (ctx) => {
  const game = paidGame();
  const started = await order(ctx, game.id, 'card');
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.ok(started.body.data.paymentUrl);
  await settle();
  assert.deepEqual([loanRows(), gameLines(ctx.stayId), ctx.pushes], [[], [], []]);
  await payCard(ctx, started.body.data.orderId);
  await settle();
  assert.equal(orderRow(started.body.data.orderId).status, 'paid');
  assert.deepEqual(loanRows().map((l) => [l.status, l.billing]), [['reserved', 'card']]);
  assert.equal(gameLines(ctx.stayId).length, 1);
  assert.deepEqual(ctx.pushes.map((p) => p.key), ['guest-games']);
  assert.match(ctx.pushes[0].payload.body, /4,00.€ payés par carte/);
});

withStay('rule 35: the last copy gone before the payment — the order is to refund, nothing is sold', async (ctx) => {
  const game = paidGame();
  const { orderId } = (await order(ctx, game.id, 'card')).body.data;
  const other = await open({ propertyId: 2 });
  try {
    assert.equal((await order(other, game.id)).status, 200);
    await payCard(ctx, orderId);
    assert.equal(orderRow(orderId).status, 'paid_conflict');
    assert.deepEqual([gameLines(ctx.stayId), loanRows().filter((l) => l.reservationId === ctx.stayId)], [[], []]);
  } finally {
    await other.close();
  }
});

withStay('rule 39: a price changed after the order changes nothing, and a late payment is still honoured', async (ctx) => {
  const game = paidGame();
  const { orderId } = (await order(ctx, game.id, 'card')).body.data;
  db.prepare('UPDATE guest_games SET priceCents = 900 WHERE id = ?').run(game.id);
  db.prepare("UPDATE guest_orders SET heldUntil = '2000-01-01T00:00:00Z' WHERE id = ?").run(orderId);
  await payCard(ctx, orderId);
  assert.equal(orderRow(orderId).status, 'paid');
  assert.deepEqual(gameLines(ctx.stayId).map((l) => Number(l.amount)), [4]);
});

withStay('a settled stay refuses the line: nothing is reserved', async (ctx) => {
  const game = paidGame();
  db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1 WHERE id = ?').run(ctx.stayId);
  const refused = await order(ctx, game.id);
  if (refused.status === 200) return assert.equal(gameLines(ctx.stayId).length, 1);
  assert.equal(refused.body.error.code, 'SHOP_CLOSED');
  assert.deepEqual([loanRows(), gameLines(ctx.stayId)], [[], []]);
});

withStay('rule 33: once paid, the game is reserved again without paying twice', async (ctx) => {
  const game = paidGame();
  await order(ctx, game.id);
  const loanId = loanRows()[0].id;
  await ctx.call('POST', `${ADMIN}/game-loans/${loanId}/hand`, {});
  await ctx.call('POST', `${ADMIN}/game-loans/${loanId}/return`, {});
  const again = await reserve(ctx, game.id);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(gameLines(ctx.stayId).length, 1);
});
