// specs/guest-app/guest-app-game-library.md rules 15-24, 40 — the operator's loans, the departure SAS, and what the reception may do.
const fx = require('./gameFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ADMIN, LEAVING, addGame, db, gameLines, loanRows, open, order, reserve, reset,
} = fx;

const act = (ctx, id, action, body = {}) => ctx.call('POST', `${ADMIN}/game-loans/${id}/${action}`, body);
const give = (ctx, gameId, extra = {}) => ctx.call('POST', `${ADMIN}/game-loans`, { gameIds: [gameId], reservationId: ctx.stayId, ...extra });
const view = async (ctx) => (await ctx.call('GET', `${ADMIN}/game-loans`)).body;
const withStay = (name, fn, options) => test(name, async () => {
  reset();
  const ctx = await open(options);
  try { await fn(ctx); } finally { await ctx.close(); }
});

withStay('rules 15-17: a reservation is handed over, returned, and each gesture undone once', async (ctx) => {
  const game = addGame();
  await reserve(ctx, game.id);
  let seen = await view(ctx);
  assert.deepEqual([seen.available, seen.summary, seen.toHand[0].lodgingName, seen.games[0].freeLabel], [true, '1 à remettre · 0 chez les clients', 'La Granja', '0 sur 1 disponible']);
  const id = seen.toHand[0].id;
  const handed = (await act(ctx, id, 'hand')).body;
  assert.deepEqual([handed.undoId, handed.view.out.length, handed.message], [id, 1, 'Les petits chevaux remis.']);
  assert.equal((await act(ctx, id, 'hand')).body.view.out.length, 1, 'a second identical write changes nothing');
  await act(ctx, id, 'return');
  assert.equal(loanRows()[0].status, 'returned');
  await act(ctx, id, 'undo');
  assert.equal(loanRows()[0].status, 'out');
  await act(ctx, id, 'undo');
  assert.equal(loanRows()[0].status, 'out');
});

withStay('rule 32: giving a paid game asks how to settle; « Annuler » takes the line back', async (ctx) => {
  const game = addGame({ priceCents: 400 });
  const asked = await give(ctx, game.id);
  assert.deepEqual([asked.status, asked.body.code], [422, 'BILLING_REQUIRED']);
  const noted = await give(ctx, game.id, { billing: 'note', acceptedTotalCents: 400 });
  assert.equal(noted.status, 200, JSON.stringify(noted.body));
  assert.equal(noted.body.view.out[0].billingLabel, '4,00\u00a0€ sur la note');
  assert.equal(gameLines(ctx.stayId).length, 1);
  await act(ctx, noted.body.undoIds[0], 'undo');
  assert.deepEqual([gameLines(ctx.stayId), loanRows()[0].status], [[], 'cancelled']);
  const offered = await give(ctx, game.id, { billing: 'free' });
  assert.deepEqual([offered.body.view.out[0].billingLabel, gameLines(ctx.stayId)], ['Offert', []]);
});

withStay('rules 22-24: the departure is refused until each game is answered; the replacement follows the answer', async (ctx) => {
  const game = addGame({ replacementCents: 2500 });
  assert.equal(ctx.api.gameSasView(ctx.stayId), null);
  const { undoIds: [id] } = (await give(ctx, game.id)).body;
  const [asked] = ctx.api.gameSasView(ctx.stayId);
  assert.deepEqual([asked.answer, asked.replacementLabel, asked.billed], [null, '25,00\u00a0€', null]);
  assert.equal(ctx.api.gameDepartureRefusal({ id: ctx.stayId }).body.code, 'GAMES_UNANSWERED');
  assert.equal((await act(ctx, id, 'missing')).body.code, 'BILL_REQUIRED');
  await act(ctx, id, 'missing', { bill: true });
  await act(ctx, id, 'missing', { bill: true });
  assert.deepEqual(gameLines(ctx.stayId).map((l) => Number(l.amount)), [25]);
  assert.deepEqual([ctx.api.gameSasView(ctx.stayId)[0].answer, ctx.api.gameSasView(ctx.stayId)[0].billed], ['missing', true]);
  assert.equal(ctx.api.gameDepartureRefusal({ id: ctx.stayId }), null);
  await act(ctx, id, 'missing', { bill: false });
  assert.deepEqual([gameLines(ctx.stayId), ctx.api.gameSasView(ctx.stayId)[0].billed], [[], false]);
  await act(ctx, id, 'missing', { bill: true });
  await act(ctx, id, 'return');
  assert.deepEqual([gameLines(ctx.stayId), ctx.api.gameSasView(ctx.stayId)[0].answer], [[], 'returned']);
}, LEAVING);

withStay('rules 19, 21: a stay over shows « Non rendu », and « Retirer du stock » is the administrator’s', async (ctx) => {
  const game = addGame({ copies: 2 });
  const { undoIds: [id] } = (await give(ctx, game.id)).body;
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(fx.isoPlus(-5), fx.isoPlus(-1), ctx.stayId);
  ctx.staff.user = { roles: ['reception'] };
  const seen = await view(ctx);
  assert.deepEqual([seen.out[0].missing, seen.out[0].canScrap], [true, false]);
  assert.equal((await act(ctx, id, 'scrap')).status, 403);
  ctx.staff.user = { roles: ['admin'] };
  assert.equal((await act(ctx, id, 'scrap')).status, 200);
  assert.equal(db.prepare('SELECT copies FROM guest_games WHERE id = ?').get(game.id).copies, 1);
});

withStay('rules 21, 37: a cancelled stay releases its reservations and keeps what is out', async (ctx) => {
  const lent = addGame({ name: 'Dixit' });
  const paid = addGame({ name: 'Escape', priceCents: 400 });
  await give(ctx, lent.id);
  await order(ctx, paid.id);
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(ctx.stayId);
  ctx.api.cancelOrdersOf(ctx.stayId);
  assert.deepEqual(loanRows().map((l) => l.status), ['out', 'cancelled']);
});

test('rule 40: the reception’s allowlist holds the loans, neither « scrap » nor the recipe', () => {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  registry.reset();
  const { register } = require('..');
  register(createContext('guest-app', { db, settingsModel: () => ({ get: () => '', set: () => {}, raw: () => null }) }));
  const allowed = (method, path) => registry.get('guest-app').roleAccess.reception.some((e) => e.method === method && e.re.test(path));
  assert.ok(allowed('GET', '/guest-app/game-loans'));
  assert.ok(allowed('POST', '/guest-app/game-loans'));
  ['hand', 'return', 'missing', 'cancel', 'undo'].forEach((a) => assert.ok(allowed('POST', `/guest-app/game-loans/3/${a}`), a));
  assert.ok(!allowed('POST', '/guest-app/game-loans/3/scrap'));
  assert.ok(!allowed('POST', '/guest-app/games/import'));
  assert.ok(!allowed('GET', '/guest-app/games/recipe'));
});

withStay('rule 14: nothing is given to a stay not in residence', async (ctx) => {
  const game = addGame();
  const refused = await give(ctx, game.id);
  assert.deepEqual([refused.status, refused.body.code], [409, 'STAY_NOT_IN_RESIDENCE']);
}, { stay: { start: 3, end: 6, checkedIn: 0 } });
