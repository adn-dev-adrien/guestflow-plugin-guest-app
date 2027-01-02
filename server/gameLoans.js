/**
 * The loans of the games (specs/guest-app/guest-app-game-library.md rules 9-11, 14-24, 32-39): who holds what, and the money a game moves on the stay's note through the
 * core's sale service. A factory over injected dependencies. Every write judges its stock inside its own transaction and is idempotent; a refusal throws `GameRefusal`
 * and writes nothing.
 */

const crypto = require('crypto');
const sdk = require('../sdk');
const { addDays, parisDate } = require('./currentStay');
const { GameRefusal, amountLabel, staffWords } = require('./games');
const { hasArrived, hasLeft } = require('./residence');
const { isGameOrder } = require('./models/ordersModel');

const { toCents } = sdk.coreModule('money');
const { wallClockToDate } = sdk.coreModule('stayWindow');

const PUSH_CHANNEL = 'guest-games';
const RELEASE_HOUR = '20:00';
const SALE_SOURCE = 'shop';
const STANDING = Object.freeze(['confirmed', 'paid', 'delivered']);

/** Rule 11 — a free reservation never collected is released at 20:00 (Paris) the day after it was taken. */
const releaseAt = (reservedAt) => wallClockToDate(addDays(parisDate(new Date(reservedAt)), 1), RELEASE_HOUR);

/** The line a game sells on the note, and the one an order stores. */
const orderLines = (game) => [{
  kind: 'game', id: game.id, title: game.name.fr, ...(game.name.en ? { titleEn: game.name.en } : {}), quantity: 1, unitPrice: game.priceCents / 100, total: game.priceCents / 100,
}];
const saleRequest = (label, cents, fulfilmentRef) => ({
  articleRef: 'custom', label, amount: cents / 100, quantity: 1, fulfilmentRef,
});
const gameRef = (game) => `game:${game.id}:${crypto.randomBytes(6).toString('hex')}`;

function createGameLoans({
  games, stays, orders, stayLines, sale, now, limit = () => null, transaction, addHistory = () => {},
}) {
  const stayOf = (id) => {
    const stay = stays().byId(id);
    return stay ? { ...stay, ...(stays().sasMarks(id) || {}) } : null;
  };
  const stayOver = (stay, at) => !stay || stay.kind !== 'reservation' || hasLeft(stay, at);
  const resident = (stay, at) => !stayOver(stay, at) && stay.startDate <= parisDate(at) && hasArrived(stay, at);

  /** Rule 14 — the stays a game can be given to. */
  const residents = (at = now()) => stays().inResidence(parisDate(at)).filter((stay) => hasArrived(stay, at) && !hasLeft(stay, at));

  /** Whether an open loan still holds its copy: a reservation is released by its stay's end, a free one by rule 11 too. */
  function holds(loan, at) {
    if (loan.status === 'out') return true;
    if (loan.status !== 'reserved') return false;
    if (stayOver(stayOf(loan.reservationId), at)) return false;
    return Boolean(loan.billing) || at < releaseAt(loan.reservedAt);
  }

  const held = (at = now()) => games().openLoans().filter((loan) => holds(loan, at));
  const freeOf = (game, list) => Math.max(0, game.copies - list.filter((l) => l.gameId === game.id).length);

  /** Rule 33 — what already pays this game for the stay: a standing order of it, or a loan offered. → `{ billing, orderId }` or null. */
  function coveringOf(reservationId, gameId) {
    const order = orders().listForStay(reservationId).find((o) => isGameOrder(o) && STANDING.includes(o.status) && o.lines[0].id === Number(gameId));
    if (order) return { billing: order.payment === 'card' ? 'card' : 'note', orderId: order.id };
    const offered = games().loansOfStay(reservationId).some((l) => l.gameId === Number(gameId) && l.billing === 'free' && l.status !== 'cancelled');
    return offered ? { billing: 'free', orderId: null } : null;
  }

  /** The games a stay holds or has ordered: what a game taken offline still shows it (rule 36), and what the Studio may not delete. */
  const ownGames = (reservationId, at = now()) => new Set([
    ...held(at).filter((l) => l.reservationId === Number(reservationId)).map((l) => l.gameId),
    ...orders().listForStay(reservationId).filter((o) => isGameOrder(o) && STANDING.includes(o.status)).map((o) => o.lines[0].id),
  ]);

  /** Rules 9, 10, 20 — a copy free for this stay, within its limit. The operator is not bound by the limit. */
  function judgeStock(game, reservationId, at, { bounded = true } = {}) {
    const list = held(at);
    if (freeOf(game, list) < 1) throw new GameRefusal('GAME_TAKEN');
    const max = bounded ? limit() : null;
    if (max && list.filter((l) => l.reservationId === Number(reservationId)).length >= max) throw new GameRefusal('GAME_LIMIT');
  }

  const heldBy = (reservationId, gameId, at) => held(at).find((l) => l.reservationId === Number(reservationId) && l.gameId === Number(gameId)) || null;

  const offeredGame = (gameId) => {
    const game = games().get(gameId);
    if (!game || !game.published) throw new GameRefusal('GAME_NOT_FOUND');
    return game;
  };

  const noteOpen = (reservationId, at) => ['arrival', 'departure'].includes(sale().collectionOf(reservationId, at));

  function sellLine(reservationId, request, options) {
    if (!noteOpen(reservationId, options.now)) throw new GameRefusal('SHOP_CLOSED');
    const sold = sale().sell(reservationId, [request], { source: SALE_SOURCE, ...options });
    if (sold.status !== 200) throw new GameRefusal('SHOP_CLOSED');
    return sold;
  }

  /** Takes the line `ref` sold off the note. A line already paid stays (the core's refusal is thrown in its words). */
  function removeLine(reservationId, ref, at, actor) {
    const line = games().lineOf(reservationId, ref);
    if (!line) return;
    const removed = sale().removeLine(reservationId, `custom:${line.lineId}`, { now: at, actor });
    if (removed.status !== 200) throw new GameRefusal('LOAN_GONE', { status: removed.status, message: removed.body && removed.body.error });
  }

  const orderHistory = (orderId, paid) => ({
    field: 'guestOrder', label: 'Commande client', from: null, to: `Commande client #${orderId}${paid ? ' — payée par carte' : ''}`,
  });

  /** Rule 35 — a paid game added to the note: the order, its line and `within(order, saleRef)` in one transaction. */
  function sellOrderOnNote({
    reservationId, game, sessionId = null, clientKey = null, at, within = () => {},
  }) {
    let order = null;
    const saleRef = gameRef(game);
    sellLine(reservationId, saleRequest(game.name.fr, game.priceCents, saleRef), {
      now: at,
      customerChannel: sessionId !== null,
      acceptedTotalCents: game.priceCents,
      orderRef: () => {
        order = orders().create({
          reservationId, sessionId, payment: 'note', status: 'confirmed', lines: orderLines(game), total: game.priceCents / 100, clientKey, now: at,
        });
        return `order:${order.id}`;
      },
      history: () => orderHistory(order.id),
      within: (result) => {
        orders().setCollectAt(order.id, result.collectAt);
        within(order, saleRef);
      },
    });
    return order;
  }

  const reservedLoan = (reservationId, game, at, paid = {}) => games().insertLoan({
    gameId: game.id, reservationId: Number(reservationId), status: 'reserved', reservedAt: at.toISOString(), ...paid,
  });

  /** Rule 9 — the guest reserves a free game, or one the stay already paid. → the new loan. */
  const reserve = (reservationId, gameId) => transaction(() => {
    const at = now();
    if (!resident(stayOf(reservationId), at)) throw new GameRefusal('NOT_IN_RESIDENCE');
    const game = offeredGame(gameId);
    if (game.copies < 1) throw new GameRefusal('GAME_NOT_FOUND');
    if (heldBy(reservationId, game.id, at)) throw new GameRefusal('GAME_ALREADY_YOURS');
    const covering = game.priceCents ? coveringOf(reservationId, game.id) : null;
    if (game.priceCents && !covering) throw new GameRefusal('GAME_PAID');
    judgeStock(game, reservationId, at);
    return reservedLoan(reservationId, game, at, covering || {});
  });

  /** Rules 34-35 — what an order of a paid game is judged on, whatever pays it. */
  function judgeOrder(reservationId, gameId, at, { settled = false } = {}) {
    if (!resident(stayOf(reservationId), at)) throw new GameRefusal('NOT_IN_RESIDENCE');
    const game = offeredGame(gameId);
    if (!settled && !game.priceCents) throw new GameRefusal('GAME_FREE');
    if (coveringOf(reservationId, game.id) || heldBy(reservationId, game.id, at)) throw new GameRefusal('GAME_ALREADY_YOURS');
    if (game.copies > 0) judgeStock(game, reservationId, at, { bounded: !settled });
    if (!noteOpen(reservationId, at)) throw new GameRefusal('SHOP_CLOSED');
    return game;
  }

  const orderOnNote = (reservationId, gameId, { sessionId, clientKey }) => transaction(() => {
    const at = now();
    const game = judgeOrder(reservationId, gameId, at);
    return sellOrderOnNote({
      reservationId, game, sessionId, clientKey, at,
      within: (order, saleRef) => { if (game.copies > 0) reservedLoan(reservationId, game, at, { billing: 'note', orderId: order.id, saleRef }); },
    });
  });

  /**
   * Rule 35 — a card payment landed, inside the payment's transaction. → `{ conflict: reason }` (nothing sold) or `{ overpaidCents }`; `markPaid` writes the order's side.
   * The price is the order's own (rule 39).
   */
  function paid(order, {
    at, paidCents, paidDate, providerPaymentId, source, markPaid,
  }) {
    const reservationId = order.reservationId;
    const line = order.lines[0];
    let game;
    try {
      // Rule 39 — a price changed or removed since the order was taken changes nothing; money already taken is not refused for the limit either.
      game = { ...judgeOrder(reservationId, line.id, at, { settled: true }), priceCents: toCents(order.total) };
    } catch (err) {
      if (!(err instanceof GameRefusal)) throw err;
      return { conflict: err.code === 'GAME_TAKEN' ? 'dernier exemplaire parti avant le paiement, commande non honorée' : 'jeu plus disponible, commande non honorée' };
    }
    const saleRef = gameRef(game);
    let outcome = null;
    const written = sale().sell(reservationId, [saleRequest(line.title, game.priceCents, saleRef)], {
      source: SALE_SOURCE,
      now: at,
      orderRef: `order:${order.id}`,
      history: orderHistory(order.id, true),
      paid: {
        amountCents: paidCents, paidDate, reference: providerPaymentId, ref: String(order.id), source,
      },
      within: (result) => {
        orders().setCollectAt(order.id, result.collectAt);
        markPaid();
        if (game.copies > 0) reservedLoan(reservationId, game, at, { billing: 'card', orderId: order.id, saleRef });
        outcome = { overpaidCents: result.overpaidCents || 0 };
      },
    });
    return written.status === 200 ? outcome : { conflict: 'la note du séjour ne peut plus recevoir ce jeu, commande non honorée' };
  }

  /**
   * Rule 37 — an order cancelled from here: its note line removed (money already taken is refunded by hand, its line stays), its reservation released.
   */
  function cancelOrder(orderId, at, actor) {
    const order = orders().findById(orderId);
    if (order && STANDING.includes(order.status)) {
      if (order.payment !== 'card') {
        stayLines().orderLines(order.reservationId).filter((l) => l.orderId === order.id).forEach((l) => {
          const removed = sale().removeLine(order.reservationId, l.ref, { now: at, actor });
          // A line settled mid-stay is money taken, like a card payment: it stays, and is given back by hand.
          if (removed.status !== 200 && (removed.body || {}).code !== 'LINE_PAID') throw new GameRefusal('LOAN_GONE', { status: removed.status, message: removed.body && removed.body.error });
        });
      }
      orders().cancelByOperator(order.id, { now: at });
      addHistory(order.reservationId, { field: 'guestOrderCancelled', label: 'Commande client annulée', from: null, to: `Commande client #${order.id} annulée${actor ? ` (${actor})` : ''}` });
    }
    games().releaseOrder(orderId, at);
  }

  const loanOf = (loanId) => {
    const loan = games().loan(loanId);
    if (!loan) throw new GameRefusal('LOAN_NOT_FOUND');
    return loan;
  };

  const handOver = (loan, at) => games().updateLoan(loan.id, { status: 'out', outAt: at.toISOString(), lastGesture: 'hand' });

  /** Rule 42 — the refusal of one game of a gift names it. */
  function ofGame(refusal, gameId) {
    const words = staffWords(refusal);
    const name = games().get(gameId)?.name.fr || 'Jeu';
    const named = new GameRefusal(refusal.code, { status: refusal.status, message: `« ${name} » : ${words[0].toLowerCase()}${words.slice(1)}` });
    named.gameId = gameId;
    return named;
  }

  /** Rule 42 — whether one game can be given to the stay, written nowhere. → `{ own }` (already theirs) or `{ game, covering }`. */
  function judgeGift(reservationId, gameId, at) {
    try {
      const own = heldBy(reservationId, gameId, at);
      if (own) return { own };
      const game = offeredGame(gameId);
      if (game.copies < 1) throw new GameRefusal('GAME_NOT_FOUND');
      judgeStock(game, reservationId, at, { bounded: false });
      return { game, covering: game.priceCents ? coveringOf(reservationId, game.id) : null };
    } catch (err) {
      if (err instanceof GameRefusal) throw ofGame(err, gameId);
      throw err;
    }
  }

  /** Rule 43 — one question for the paid games of a gift nothing pays yet: asked without an answer, or when the total accepted is no longer the one to pay. */
  function judgeSettlement(unpaid, billing, acceptedTotalCents) {
    if (!unpaid.length || billing === 'free') return;
    const totalCents = unpaid.reduce((sum, game) => sum + game.priceCents, 0);
    if (billing === 'note' && acceptedTotalCents === totalCents) return;
    const refusal = new GameRefusal('BILLING_REQUIRED');
    refusal.toSettle = {
      games: unpaid.map((game) => ({ id: game.id, name: game.name.fr, priceLabel: amountLabel(game.priceCents) })), totalCents, totalLabel: amountLabel(totalCents),
    };
    throw refusal;
  }

  function giveOne({ own, game, covering }, { reservationId, billing, at }) {
    // Already theirs: nothing is written, so nothing is there to undo.
    if (own) return own.status === 'reserved' ? handOver(own, at) : { ...own, lastGesture: null };
    const gift = {
      gameId: game.id, reservationId: Number(reservationId), status: 'out', outAt: at.toISOString(), lastGesture: 'gift',
    };
    if (!game.priceCents || covering) return games().insertLoan({ ...gift, ...(covering || {}) });
    if (billing === 'free') return games().insertLoan({ ...gift, billing: 'free' });
    let loan = null;
    sellOrderOnNote({
      reservationId: Number(reservationId), game, at, within: (order, saleRef) => { loan = games().insertLoan({ ...gift, billing: 'note', orderId: order.id, saleRef }); },
    });
    return loan;
  }

  /** Rules 16, 41-43 — « Donner des jeux »: all the games or none; the stay's own reservation becomes the loan. → the loans, in the order asked. */
  const give = ({ gameIds, reservationId, billing, acceptedTotalCents }) => transaction(() => {
    const at = now();
    if (!resident(stayOf(reservationId), at)) throw new GameRefusal('NOT_IN_RESIDENCE');
    const judged = gameIds.map((gameId) => judgeGift(reservationId, gameId, at));
    judgeSettlement(judged.filter((j) => j.game?.priceCents && !j.covering).map((j) => j.game), billing, acceptedTotalCents);
    return judged.map((gift) => giveOne(gift, { reservationId, billing, at }));
  });

  const hand = (loanId) => transaction(() => {
    const loan = loanOf(loanId);
    if (loan.status === 'out') return loan;
    const at = now();
    if (!holds(loan, at)) throw new GameRefusal('LOAN_GONE');
    // A stay extended takes back the reservation its end had released: the copy may have gone to another guest meanwhile.
    const game = games().get(loan.gameId);
    if (!game || games().openLoans().filter((l) => l.gameId === game.id && l.status === 'out').length >= game.copies) throw new GameRefusal('GAME_TAKEN');
    return handOver(loan, at);
  });

  /** A returned game goes back out: its copy must still be there. */
  function judgeReopening(loan, game, at) {
    if (!game || heldBy(loan.reservationId, loan.gameId, at)) throw new GameRefusal('LOAN_GONE');
    judgeStock(game, loan.reservationId, at, { bounded: false });
  }

  const replacementRef = (loan) => `game-lost:${loan.id}`;

  /** Rule 24 — the replacement line leaves the note while the departure is not validated; a paid one is given back by hand from the fiche. → removed. */
  function takeBackReplacement(loan, at, actor) {
    if (!loan.replacementRef || (stays().sasMarks(loan.reservationId) || {}).departureSasDoneAt) return false;
    try {
      removeLine(loan.reservationId, loan.replacementRef, at, actor);
    } catch (err) {
      if (err instanceof GameRefusal) return false;
      throw err;
    }
    return true;
  }

  const giveBack = (loanId, { actor = null } = {}) => transaction(() => {
    const loan = loanOf(loanId);
    if (loan.status === 'returned') return loan;
    if (loan.status !== 'out') throw new GameRefusal('LOAN_GONE');
    const at = now();
    const removed = takeBackReplacement(loan, at, actor);
    return games().updateLoan(loan.id, {
      status: 'returned', closedAt: at.toISOString(), lastGesture: 'return', ...(removed ? { replacementRef: null, missingAt: null } : {}),
    });
  });

  /** Rules 23-24 — « Pas rendu », and whether the replacement goes on the note. A game the SAS still asks about can go from « Rendu » back to it. */
  const missing = (loanId, { bill, actor = null }) => transaction(() => {
    const loan = loanOf(loanId);
    const reopened = loan.status === 'returned' && departureLoans(loan.reservationId).some((l) => l.id === loan.id);
    if (loan.status !== 'out' && !reopened) throw new GameRefusal('LOAN_GONE');
    const game = games().get(loan.gameId);
    const cents = game && game.replacementCents;
    if (cents && typeof bill !== 'boolean') throw new GameRefusal('BILL_REQUIRED');
    const at = now();
    if (reopened) judgeReopening(loan, game, at);
    let ref = loan.replacementRef;
    if (cents && bill && !ref) {
      ref = replacementRef(loan);
      sellLine(loan.reservationId, saleRequest(`${game.name.fr} non rendu`, cents, ref), { now: at, acceptedTotalCents: cents });
    } else if (bill === false && ref) {
      removeLine(loan.reservationId, ref, at, actor);
      ref = null;
    }
    return games().updateLoan(loan.id, {
      status: 'out', closedAt: null, missingAt: loan.missingAt || at.toISOString(), replacementRef: ref, lastGesture: null,
    });
  });

  /** The operator cancels a reservation; the one that created the order cancels it too (rule 37). */
  const cancel = (loanId, { actor = null } = {}) => transaction(() => {
    const loan = loanOf(loanId);
    if (loan.status === 'cancelled') return loan;
    if (loan.status !== 'reserved') throw new GameRefusal('LOAN_GONE');
    const at = now();
    if (loan.saleRef) cancelOrder(loan.orderId, at, actor);
    return games().updateLoan(loan.id, { status: 'cancelled', closedAt: at.toISOString(), lastGesture: null });
  });

  /** Rule 11 — the guest cancels a free reservation not collected yet. */
  const cancelOwn = (reservationId, loanId) => transaction(() => {
    const loan = loanOf(loanId);
    if (loan.reservationId !== Number(reservationId)) throw new GameRefusal('LOAN_NOT_FOUND');
    if (loan.status === 'cancelled') return loan;
    if (loan.status !== 'reserved' || loan.billing) throw new GameRefusal('GAME_NOT_CANCELLABLE');
    return games().updateLoan(loan.id, { status: 'cancelled', closedAt: now().toISOString() });
  });

  function takeBack(loan, at, actor) {
    if (loan.lastGesture === 'hand') return games().updateLoan(loan.id, { status: 'reserved', outAt: null, lastGesture: null });
    if (loan.lastGesture === 'gift') {
      if (loan.saleRef) cancelOrder(loan.orderId, at, actor);
      return games().updateLoan(loan.id, { status: 'cancelled', closedAt: at.toISOString(), lastGesture: null });
    }
    if (loan.lastGesture === 'return') {
      const game = games().get(loan.gameId);
      judgeReopening(loan, game, at);
      return games().updateLoan(loan.id, { status: 'out', closedAt: null, lastGesture: null });
    }
    return loan;
  }

  /** Rule 17 — « Annuler » of the toast: the last hand-over, return or direct gift, once. */
  const undo = (loanId, { actor = null } = {}) => transaction(() => takeBack(loanOf(loanId), now(), actor));

  /** Rule 44 — « Annuler » of a gift: every loan the gift still stands for, once. → how many were taken back. */
  const undoGift = (loanIds, { actor = null } = {}) => transaction(() => {
    const at = now();
    const standing = loanIds.map(loanOf).filter((loan) => loan.status === 'out' && ['gift', 'hand'].includes(loan.lastGesture));
    standing.forEach((loan) => takeBack(loan, at, actor));
    return standing.length;
  });

  /** Rule 19 — « Retirer du stock »: the loan is closed and the library has one copy fewer. */
  const scrap = (loanId) => transaction(() => {
    const loan = loanOf(loanId);
    if (loan.status === 'cancelled') return loan;
    if (loan.status !== 'out') throw new GameRefusal('LOAN_GONE');
    games().removeCopy(loan.gameId);
    return games().updateLoan(loan.id, { status: 'cancelled', closedAt: now().toISOString(), lastGesture: null });
  });

  /**
   * Rule 22 — the loans the departure SAS asks about: those still out, and those brought back from the eve of the departure on. → the loans with their answer.
   */
  function departureLoans(reservationId) {
    const stay = stayOf(reservationId);
    if (!stay) return [];
    const since = addDays(stay.endDate, -1);
    return games().loansOfStay(reservationId)
      .filter((l) => l.status === 'out' || (l.status === 'returned' && parisDate(new Date(l.closedAt)) >= since))
      .map((l) => ({ ...l, answer: l.status === 'returned' ? 'returned' : (l.missingAt ? 'missing' : null) }));
  }

  /** Rule 23 — the departure is refused while a loan has no answer. */
  const unanswered = (reservationId) => games().loansOfStay(reservationId).some((l) => l.status === 'out' && !l.missingAt);

  /** Rules 21, 37 — the stay cancelled or gone: its reservations are released, and the orders cancelled with it no longer pay anything. */
  function stayGone(reservationId, cancelledOrders = []) {
    const at = now();
    cancelledOrders.filter(isGameOrder).forEach((order) => games().releaseOrder(order.id, at));
    games().releaseStay(reservationId, at);
  }

  return {
    cancel, cancelOwn, coveringOf, departureLoans, freeOf, give, giveBack, hand, held, judgeOrder, missing, orderOnNote, ownGames, paid, reserve, resident, residents, scrap, stayGone, stayOf, stayOver, undo, undoGift, unanswered,
    orderCancelled: (orderId) => games().releaseOrder(orderId, now()),
    waitsHandOver: (orderId) => games().waitsHandOver(orderId),
  };
}

module.exports = {
  PUSH_CHANNEL, createGameLoans, orderLines, releaseAt,
};
