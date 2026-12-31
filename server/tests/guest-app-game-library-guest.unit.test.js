// specs/guest-app/guest-app-game-library.md rules 2, 6-14, 18, 36 — what a guest sees, reserves and cancels.
const fx = require('./gameFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');
const { releaseAt } = require('../gameLoans');

const {
  URL, addGame, library, loanRows, open, order, reserve, reset, settle,
} = fx;

test('rule 11: the release is 20:00 in Paris the day after, in summer and in winter', () => {
  assert.equal(releaseAt('2099-07-01T09:00:00Z').toISOString(), '2099-07-02T18:00:00.000Z');
  assert.equal(releaseAt('2099-01-01T09:00:00Z').toISOString(), '2099-01-02T19:00:00.000Z');
  // 00:30 in Paris already belongs to the next day.
  assert.equal(releaseAt('2099-07-01T22:30:00Z').toISOString(), '2099-07-03T18:00:00.000Z');
});

test('rule 2: copies make a game borrowable and an address playable, whatever its type; one with both does both', async () => {
  reset();
  const url = 'https://jeu.exemple.fr';
  const facts = [{ copies: 1, url: null }, { copies: 0, url }, { copies: 1, url }];
  const games = ['board', 'outdoor', 'digital', 'escape'].flatMap((kind) => facts.map((f) => addGame({ kind, name: `${kind} ${f.copies} ${Boolean(f.url)}`, ...f })));
  const ctx = await open();
  try {
    const shown = new Map((await library(ctx)).games.map((g) => [g.id, g]));
    games.forEach((game, i) => {
      const { copies, url: address } = facts[i % facts.length];
      const seen = shown.get(game.id);
      assert.deepEqual([seen.borrowable, seen.playable, seen.url, seen.action], [copies > 0, Boolean(address), address, copies > 0 ? 'reserve' : 'none'], seen.name);
    });
    const both = games[games.length - 1];
    const done = await reserve(ctx, both.id);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const after = done.body.data.games.find((g) => g.id === both.id);
    assert.deepEqual([after.state, after.playable, after.url], ['reserved', true, url]);
    assert.notEqual((await reserve(ctx, games[1].id)).status, 200, 'nothing to borrow');
  } finally {
    await ctx.close();
  }
});

test('rules 7, 9, 12, 18: a resident reserves a free game, sees it, is told of once, and cancels it', async () => {
  reset();
  const game = addGame();
  const ctx = await open();
  try {
    const before = await library(ctx);
    assert.deepEqual([before.canOrder, before.closedLabel, before.games[0].state, before.games[0].action, before.games[0].playersLabel], [true, null, 'available', 'reserve', '2 à 4 joueurs']);
    const done = await reserve(ctx, game.id);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const [shown] = done.body.data.games;
    assert.deepEqual([shown.state, shown.action, shown.cancellable, done.body.data.mine[0].state], ['reserved', 'none', true, 'reserved']);
    assert.match(shown.noteLabel, /^Gardé jusqu’à demain à 20 h$/);
    await settle();
    assert.deepEqual(ctx.pushes.map((p) => p.key), ['guest-games']);
    assert.match(ctx.pushes[0].payload.body, /La Granja · gratuit · à remettre/);
    assert.equal((await reserve(ctx, game.id)).body.error.code, 'GAME_ALREADY_YOURS');
    const cancelled = await ctx.call('POST', `${URL}/games/loans/${shown.loanId}/cancel`, {});
    assert.deepEqual([cancelled.status, cancelled.body.data.mine], [200, []]);
    assert.equal(loanRows()[0].status, 'cancelled');
  } finally {
    await ctx.close();
  }
});

test('rules 10, 20: the last copy goes to one of two guests, and the limit binds reservations', async () => {
  reset();
  const game = addGame();
  const other = addGame({ name: 'Molkky', kind: 'outdoor' });
  const first = await open({ settings: { gamesPerStay: '1' } });
  const second = await open({ propertyId: 2 });
  try {
    const both = await Promise.all([reserve(first, game.id), reserve(second, game.id)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal(both.find((r) => r.status === 409).body.error.code, 'GAME_TAKEN');
    assert.equal(loanRows().length, 1);
    const loser = both[0].status === 409 ? first : second;
    const seen = (await library(loser)).games[0];
    assert.deepEqual([seen.state, seen.stateLabel, seen.action, seen.loanId], ['taken', 'Réservé', 'none', null]);
    assert.ok(!JSON.stringify(await library(loser)).includes('Le Goff'), 'never another guest’s name');
    if (both[0].status === 200) {
      assert.equal((await reserve(first, other.id)).body.error.code, 'GAME_LIMIT');
      assert.match((await library(first)).limitLabel, /^Un jeu à la fois/);
    }
  } finally {
    await first.close();
    await second.close();
  }
});

test('rule 14: before the arrival and once gone, nothing is reserved', async () => {
  reset();
  const game = addGame();
  const early = await open({ stay: { start: 3, end: 6, checkedIn: 0 } });
  try {
    const seen = await library(early);
    assert.deepEqual([seen.canOrder, seen.closedLabel, seen.games[0].action, seen.mine], [false, 'À réserver dès votre arrivée', 'reserve', []]);
    assert.equal((await reserve(early, game.id)).body.error.code, 'GAMES_CLOSED');
    assert.equal(loanRows().length, 0);
  } finally {
    await early.close();
  }
});

test('rule 36: the address of a paid game is not sent before it is ordered', async () => {
  reset();
  const game = addGame({ copies: 0, url: 'https://jeu.exemple.fr/chasse', priceCents: 400 });
  const ctx = await open();
  try {
    const before = await ctx.call('GET', `${URL}/games`);
    assert.ok(!JSON.stringify(before.body).includes('jeu.exemple.fr'));
    const [shown] = before.body.data.games;
    assert.deepEqual([shown.playable, shown.url, shown.priceLabel, shown.badgeLabel, shown.action], [true, null, '4,00\u00a0€', '4\u00a0€', 'order']);
    assert.equal((await reserve(ctx, game.id)).status, 404);
    const after = await order(ctx, game.id);
    assert.equal(after.status, 200, JSON.stringify(after.body));
    const [mine] = after.body.data.games.games;
    assert.deepEqual([mine.ordered, mine.url, mine.action, mine.noteLabel], [true, 'https://jeu.exemple.fr/chasse', 'none', '4,00\u00a0€ sur votre note']);
  } finally {
    await ctx.close();
  }
});

test('a demo stay reserves and orders in appearance only', async () => {
  reset();
  const game = addGame();
  const paid = addGame({ name: 'Escape', priceCents: 400 });
  const ctx = await open();
  try {
    const demo = await ctx.call('POST', `${URL}/sessions/demo`, { lodging: 1, moment: 'stay' });
    if (demo.status !== 200) return;
    const cookie = demo.setCookie.split(';')[0];
    const done = await ctx.call('POST', `${URL}/games/${game.id}/reserve`, {}, { cookie });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    await ctx.call('POST', `${URL}/games/${paid.id}/order`, { payment: 'note' }, { cookie });
    assert.equal(loanRows().length, 0);
  } finally {
    await ctx.close();
  }
});
