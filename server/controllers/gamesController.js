/**
 * « Ludothèque » (specs/guest-app/guest-app-game-library.md §4.3): the guest's library, the operator's loans, the Studio's games. Every label and state is the server's.
 *
 *   GET  /public/v1/guest/games                      `{ pickupPlace, canOrder, closedLabel, limitLabel, cardAvailable, games, mine }` — a session or the printed code
 *   POST /public/v1/guest/games/:id/reserve          → the fresh list
 *   POST /public/v1/guest/games/:id/order            `{ payment: card | note }` (Idempotency-Key) → `{ orderId, status, games }` | `{ orderId, paymentUrl }`
 *   POST /public/v1/guest/games/loans/:id/cancel     → the fresh list
 *   GET  /api/guest-app/game-loans                   `{ available, summary, toHand, out, games, stays }` — admin and reception
 *   POST /api/guest-app/game-loans                   `{ gameIds, reservationId, billing?, acceptedTotalCents? }` → `{ view, message, undoIds }`, all games or none;
 *                                                    a refusal of one game carries `gameId`, `422 BILLING_REQUIRED` carries `toSettle`
 *   POST /api/guest-app/game-loans/undo              `{ loanIds }` → `{ view, message }`, the whole gift taken back
 *   POST /api/guest-app/game-loans/:id/:action       hand | return | missing `{ bill }` | cancel | undo | scrap (admin) → `{ view, message, undoId }`
 *   POST /api/guest-app/games/import                 → `201 { games }` | `422 { errors: [{ path, message }] }`
 *   GET  /api/guest-app/games/recipe                 the `.zip`
 */

const fs = require('fs');
const sdk = require('../../sdk');
const { languageOf } = require('../language');
const { addDays, parisDate } = require('../currentStay');
const { dayLabel } = require('../orderLabels');
const { fail } = require('../refusals');
const { shopState } = require('./shopController');
const { isObject, positiveInt } = require('./inputShape');
const {
  GameRefusal, agesLabel, amountLabel, badge, byName, guestWords, onlineRefusals, pick, playersLabel, staffWords, validateGame,
} = require('../games');
const { PUSH_CHANNEL, orderLines, releaseAt } = require('../gameLoans');
const { createGameRecipe } = require('../gameRecipe');
const { isGameOrder } = require('../models/ordersModel');
const { receiveArchive, writeZip } = require('../recipeArchive');

const { toCents } = sdk.coreModule('money');
const publicHttp = sdk.coreModule('publicHttp');
const paymentProviders = sdk.coreModule('paymentProviders');
const { isReceptionOnly } = sdk.coreModule('roles');

const HOLD_MS = 30 * 60 * 1000;
// specs/guest-app/guest-app-game-library.md rule 41.
const GIFT_MAX = 50;
const CLIENT_KEY = /^[A-Za-z0-9._:-]{8,100}$/;
const ACTIONS = Object.freeze(['hand', 'return', 'missing', 'cancel', 'undo', 'scrap']);
const PICKUP_DEFAULT = Object.freeze({ fr: 'Au bâtiment d’accueil', en: 'At the reception building' });
// The Studio sends these back with a game; none of them is written from it.
const READ_ONLY = Object.freeze(['key', 'removed', 'id', 'published', 'media', 'freeLabel', 'committed', 'statusLabel', 'storedCopies']);
const DONE = Object.freeze({
  hand: (name) => `${name} remis.`,
  return: (name) => `${name} rendu.`,
  cancel: (name) => `Réservation de ${name} annulée.`,
  undo: () => 'Geste annulé.',
  scrap: (name) => `${name} retiré du stock.`,
  missing: (name, loan) => `${name} noté « Pas rendu »${loan.replacementRef ? ', ajouté à la note' : ''}.`,
});

const WORDS = Object.freeze({
  fr: {
    state: {
      available: 'Disponible', borrowed: 'Emprunté', booked: 'Réservé', reserved: 'Réservé', yours: 'Chez vous', play: 'À jouer ici',
    },
    notYet: 'À réserver dès votre arrivée',
    taken: 'Emprunté en ce moment par d’autres voyageurs.',
    limit: (max) => `${max === 1 ? 'Un jeu' : `${max} jeux`} à la fois : rapportez-en un pour prendre celui-ci.`,
    closed: 'La boutique est fermée pour ce séjour.',
    keptStay: 'Gardé jusqu’à votre départ',
    keptUntil: (day) => `Gardé jusqu’à ${day} à 20 h`,
    today: 'aujourd’hui',
    tomorrow: 'demain',
    bringBack: 'À rapporter avant votre départ',
    settled: { card: 'payés par carte', note: 'sur votre note', free: 'offert' },
  },
  en: {
    state: {
      available: 'Available', borrowed: 'Borrowed', booked: 'Reserved', reserved: 'Reserved', yours: 'With you', play: 'Play here',
    },
    notYet: 'Reserve it once you have arrived',
    taken: 'Borrowed by other guests at the moment.',
    limit: (max) => `${max} game${max > 1 ? 's' : ''} at a time: bring one back to take this one.`,
    closed: 'The shop is closed for this stay.',
    keptStay: 'Kept until you leave',
    keptUntil: (day) => `Kept until ${day} at 8 pm`,
    today: 'today',
    tomorrow: 'tomorrow',
    bringBack: 'Bring it back before you leave',
    settled: { card: 'paid by card', note: 'on your bill', free: 'complimentary' },
  },
});

const fullName = (stay) => (stay ? [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' ') : '');
const largest = (view) => (view ? Object.values(view.sizes).at(-1) : null);

function buildGamesController({
  loans, games, media, stays, lodgings, orders, settingsStore, collectionOf, payments, push, guestHost, uploadsDir, transaction, demoOrders, replay, now,
}) {
  const recipe = createGameRecipe({
    games, mediaModel: media, uploadsDir, transaction, now,
  });

  const lodgingName = (stay) => (stay ? (lodgings().get(stay.propertyId) || {}).name || '' : '');
  const limitOf = (value) => Number(value) || null;
  const pickupOf = (value, lang) => {
    const place = String(value || '').trim();
    return place && place !== PICKUP_DEFAULT.fr ? place : (PICKUP_DEFAULT[lang] || PICKUP_DEFAULT.fr);
  };
  const thumbOf = (game, mediaOf) => {
    const cover = game && game.mediaIds.length ? mediaOf(game.mediaIds[0], 'fr') : null;
    return cover ? cover.url : null;
  };
  /** What an order was taken at, whatever the game costs today. */
  const orderedCents = (orderId) => {
    const own = orderId ? orders().findById(orderId) : null;
    return own ? toCents(own.total) : null;
  };

  /** Rule 18 — one push per request of a guest. Best effort. */
  function tellStaff(stay, game, { ordered, billing, orderId = null }) {
    const price = amountLabel(orderedCents(orderId));
    const how = { card: `${price} payés par carte`, note: `${price} sur la note`, free: 'offert' }[billing] || 'gratuit';
    const payload = {
      title: `${fullName(stay)} ${ordered ? 'commande' : 'réserve'} « ${game.name.fr} »`,
      body: [lodgingName(stay), how, ...(game.copies > 0 ? ['à remettre'] : [])].filter(Boolean).join(' · '),
      url: '/',
    };
    Promise.resolve().then(() => push().sendToPref(PUSH_CHANNEL, payload)).catch(() => {});
  }

  // ---------------------------------------------------------------- the guest

  const liveStayOf = (guest) => (guest && guest.stay && ['stay', 'preArrival'].includes(guest.mode) ? guest.stay : null);
  const residentOf = (guest) => {
    const stay = liveStayOf(guest);
    if (!stay) return false;
    return stay.demo ? guest.mode === 'stay' : loans().resident(loans().stayOf(stay.id), now());
  };

  /** The body of `GET /games` from its facts: the games shown, the loans holding a copy, the guest's stay. The Studio's preview gives it a draft. */
  function library({
    shown, held, stay, resident, open, max, pickupPlace, lang,
  }) {
    const W = WORDS[lang] || WORDS.fr;
    const at = now();
    const real = stay && !stay.demo ? stay.id : null;
    const mine = stay ? held.filter((l) => l.reservationId === Number(stay.id)) : [];
    const atLimit = Boolean(max) && mine.length >= max;
    const mediaOf = media().viewer();
    const dayOfRelease = (reservedAt) => {
      const day = parisDate(releaseAt(reservedAt));
      if (day === parisDate(at)) return W.today;
      return day === addDays(parisDate(at), 1) ? W.tomorrow : dayLabel(day, lang);
    };
    const settled = (billing, cents) => [billing === 'free' || !cents ? null : amountLabel(cents, lang), W.settled[billing]].filter(Boolean).join(' ');
    // Rule of the app — it words « for the whole stay », « cancel: contact us » and the pick-up place itself: the note never repeats them.
    const noteOf = (loan, game) => [
      loan.status === 'out' ? W.bringBack : (loan.billing ? W.keptStay : W.keptUntil(dayOfRelease(loan.reservedAt))),
      loan.billing ? settled(loan.billing, orderedCents(loan.orderId) || game.priceCents) : null,
    ].filter(Boolean).join(' · ');

    const list = [...shown].sort(byName(lang)).map((game) => {
      const price = game.priceCents || null;
      const covering = price && real ? loans().coveringOf(real, game.id) : null;
      const ordered = Boolean(covering);
      const own = mine.find((l) => l.gameId === game.id);
      const borrowable = game.copies > 0;
      const soldOut = borrowable && game.copies - held.filter((l) => l.gameId === game.id).length < 1;
      let state = 'available';
      let stateLabel = W.state.available;
      if (own) {
        state = own.status === 'out' ? 'yours' : 'reserved';
        stateLabel = W.state[state];
      } else if (!borrowable) {
        state = 'play';
        stateLabel = W.state.play;
      } else if (soldOut) {
        state = 'taken';
        stateLabel = held.some((l) => l.gameId === game.id && l.status === 'out') ? W.state.borrowed : W.state.booked;
      }

      const toOrder = Boolean(price) && !ordered;
      // Outside the residence the action still says what the game offers; `canOrder` says it cannot be taken yet.
      const blocked = game.published === false || Boolean(own) || soldOut || (resident && ((borrowable && atLimit) || (toOrder && !open)));
      let note = null;
      if (own) note = noteOf(own, game);
      else if (soldOut) note = W.taken;
      else if (resident && toOrder && !open) note = W.closed;
      else if (covering) note = settled(covering.billing, orderedCents(covering.orderId) || price);

      return {
        id: game.id,
        name: pick(game.name, lang),
        html: pick(game.body, lang),
        photos: game.mediaIds.map((id) => largest(mediaOf(id, lang))).filter(Boolean),
        kind: game.kind,
        minAge: game.minAge,
        maxAge: game.maxAge,
        agesLabel: agesLabel(game, lang),
        minPlayers: game.minPlayers,
        maxPlayers: game.maxPlayers,
        playersLabel: playersLabel(game, lang),
        durationLabel: game.duration,
        borrowable,
        playable: Boolean(game.url),
        // Rule 36 — the address of a paid game leaves the server only once it is paid for.
        url: game.url && (!price || ordered) ? game.url : null,
        priceLabel: amountLabel(price, lang),
        badgeLabel: badge(price, lang),
        ordered,
        state,
        stateLabel,
        noteLabel: note,
        loanId: own ? own.id : null,
        cancellable: Boolean(own && own.status === 'reserved' && !own.billing),
        action: !blocked && toOrder ? 'order' : (!blocked && borrowable ? 'reserve' : 'none'),
      };
    });

    const byId = new Map(mine.length ? games().all().map((g) => [g.id, g]) : []);
    return {
      pickupPlace,
      canOrder: resident,
      closedLabel: resident ? null : W.notYet,
      limitLabel: resident && atLimit ? W.limit(max) : null,
      cardAvailable: Boolean(paymentProviders.active()),
      ...(stay && stay.demo ? { demo: true } : {}),
      games: list,
      mine: mine.filter((loan) => byId.has(loan.gameId)).map((loan) => ({
        loanId: loan.id,
        gameId: loan.gameId,
        name: pick(byId.get(loan.gameId).name, lang),
        state: loan.status === 'out' ? 'yours' : 'reserved',
        hint: noteOf(loan, byId.get(loan.gameId)),
      })),
    };
  }

  /** The guest's own library; `simulated` are a demo session's loans, written nowhere. */
  function guestView(guest, lang, simulated = []) {
    const stay = liveStayOf(guest);
    // Rule 36 — a game taken offline stays with the guest who holds it, or who bought its address.
    const holding = [...loans().held(now()), ...simulated];
    const own = stay && !stay.demo ? loans().ownGames(stay.id) : new Set();
    const kept = (game) => own.has(game.id) && (Boolean(game.url) || holding.some((l) => l.gameId === game.id && l.reservationId === Number(stay.id)));
    return library({
      shown: games().all().filter((game) => game.published || kept(game)),
      held: holding,
      stay,
      resident: residentOf(guest),
      open: stay ? shopState(collectionOf(stay)).open : false,
      max: limitOf(settingsStore().get('gamesPerStay')),
      pickupPlace: pickupOf(settingsStore().get('gamesPickupPlace'), lang),
      lang,
    });
  }

  /** Rule 25 — the draft of the Studio as a resident holding nothing would read it. A game still being typed is left out. */
  function previewBody(draft, stored, lang) {
    const setting = (key) => (Object.prototype.hasOwnProperty.call(draft, key) ? draft[key] : stored[key]);
    const entries = Array.isArray(draft.games) ? draft.games : studioValue();
    const shown = entries.map((entry, index) => {
      if (!isObject(entry) || entry.removed) return null;
      const { game } = validateGame(Object.fromEntries(Object.entries(entry).filter(([key]) => !READ_ONLY.includes(key))));
      return game ? { ...game, id: entry.id || -(index + 1) } : null;
    }).filter(Boolean);
    return library({
      shown, held: [], stay: null, resident: true, open: true, max: limitOf(setting('gamesPerStay')), pickupPlace: pickupOf(setting('gamesPickupPlace'), lang), lang,
    });
  }

  const guarded = (handler) => async (req, res) => {
    try {
      return await handler(req, res);
    } catch (err) {
      if (!(err instanceof GameRefusal)) throw err;
      return fail(res, { status: err.status, code: err.code === 'NOT_IN_RESIDENCE' ? 'GAMES_CLOSED' : err.code, message: guestWords(err, languageOf(req, req.guest.stay)) });
    }
  };

  const gameIdOf = (req) => {
    if (!/^\d+$/.test(String(req.params.id))) throw new GameRefusal('GAME_NOT_FOUND');
    return Number(req.params.id);
  };
  const listFor = (req, simulated) => guestView(req.guest, languageOf(req, req.guest.stay), simulated);
  const answerList = (req, res, simulated) => publicHttp.ok(res, listFor(req, simulated));
  const demoLoan = (stay, gameId, billing = null) => ({
    id: 0, gameId, reservationId: Number(stay.id), status: 'reserved', reservedAt: now().toISOString(), billing,
  });

  const guestRead = (req, res) => answerList(req, res);

  /** Demo — judged on what the demo can show, written nowhere. */
  function demoGame(req, gameId) {
    const game = games().get(gameId);
    if (!game || !game.published) throw new GameRefusal('GAME_NOT_FOUND');
    if (!residentOf(req.guest)) throw new GameRefusal('NOT_IN_RESIDENCE');
    return game;
  }

  const reserve = guarded((req, res) => {
    const { stay } = req.guest;
    const gameId = gameIdOf(req);
    if (stay.demo) {
      if (demoGame(req, gameId).copies < 1) throw new GameRefusal('GAME_NOT_FOUND');
      return answerList(req, res, [demoLoan(stay, gameId)]);
    }
    const loan = loans().reserve(stay.id, gameId);
    tellStaff(stay, games().get(gameId), { ordered: false, billing: loan.billing, orderId: loan.orderId });
    return answerList(req, res);
  });

  const cancelOwn = guarded((req, res) => {
    const { stay } = req.guest;
    if (!stay.demo) loans().cancelOwn(stay.id, Number(req.params.id));
    return answerList(req, res);
  });

  /** Rule 35 — a card payment left unfinished gives way to the game's next order: only one of them can be paid. */
  function withdrawWaiting(reservationId, gameId, at) {
    orders().listForStay(reservationId).filter((o) => isGameOrder(o) && o.status === 'awaiting_payment' && o.lines[0].id === gameId).forEach((waiting) => {
      if (orders().markAbandoned(waiting.id, at) && waiting.paymentLinkId) withdrawLink(waiting.paymentLinkId);
    });
  }
  /** Best effort: the link lapses within 30 minutes anyway. */
  const withdrawLink = (linkId) => Promise.resolve().then(() => payments().withdrawBasketLink(linkId)).catch(() => {});

  const order = guarded(async (req, res) => {
    const body = req.body || {};
    const rawKey = req.get('Idempotency-Key');
    if (!isObject(body) || Object.keys(body).some((k) => !['payment', 'returnPath'].includes(k)) || !['card', 'note'].includes(body.payment)
      || (rawKey !== undefined && !CLIENT_KEY.test(rawKey))) {
      throw new GameRefusal('INVALID_INPUT');
    }
    const gameId = gameIdOf(req);
    const { stay } = req.guest;
    const sessionId = req.guest.session.id;
    const clientKey = rawKey || null;
    const at = now();
    const confirmed = (orderId, simulated) => publicHttp.ok(res, {
      orderId, status: 'confirmed', games: listFor(req, simulated), ...(stay.demo ? { demo: true } : {}),
    });
    if (stay.demo) {
      const earlier = clientKey && demoOrders().findByClientKey(sessionId, clientKey);
      if (earlier) return confirmed(earlier.id);
      const game = demoGame(req, gameId);
      if (!game.priceCents) throw new GameRefusal('GAME_FREE');
      if (body.payment === 'card' && !paymentProviders.active()) throw new GameRefusal('CARD_UNAVAILABLE');
      const simulated = demoOrders().add(sessionId, {
        reservationId: null, payment: body.payment, status: 'confirmed', lines: orderLines(game), total: game.priceCents / 100, deliverAt: null, fulfilment: 'delivery',
        pickupPlace: null, clientKey, collectAt: collectionOf(stay), createdAt: at.toISOString(), deliverMoved: 0, amendmentsJson: null,
      });
      return confirmed(simulated.id, game.copies > 0 ? [demoLoan(stay, gameId, body.payment)] : []);
    }
    const earlier = clientKey ? orders().findByClientKey(sessionId, clientKey) : null;
    if (earlier) return earlier.payment === 'note' ? confirmed(earlier.id) : replay(res, earlier);

    if (body.payment === 'note') {
      const written = loans().orderOnNote(stay.id, gameId, { sessionId, clientKey });
      withdrawWaiting(stay.id, gameId, at);
      tellStaff(stay, games().get(gameId), { ordered: true, billing: 'note', orderId: written.id });
      return confirmed(written.id);
    }
    // Rule 35 — a card order reserves nothing and is told to nobody until it is paid.
    if (!paymentProviders.active()) throw new GameRefusal('CARD_UNAVAILABLE');
    const game = loans().judgeOrder(stay.id, gameId, at);
    withdrawWaiting(stay.id, gameId, at);
    const created = orders().create({
      reservationId: stay.id, sessionId, payment: 'card', status: 'awaiting_payment', lines: orderLines(game), total: game.priceCents / 100,
      heldUntil: new Date(at.getTime() + HOLD_MS).toISOString(), clientKey, collectAt: collectionOf(stay), now: at,
    });
    const host = guestHost();
    try {
      const link = await payments().basketLink(stay.id, {
        source: 'guestOrder', ref: created.id, title: `Commande #${created.id}`, lines: [{ title: game.name.fr, amountCents: game.priceCents }],
      }, { redirectUrl: host ? `https://${host}/commande/${created.id}` : null });
      orders().setPaymentLink(created.id, link.linkId, link.url);
      if (orders().findById(created.id).status === 'abandoned') {
        // Another order of the game was taken while this link was being minted.
        withdrawLink(link.linkId);
        throw new GameRefusal('PAYMENT_UNAVAILABLE');
      }
      return publicHttp.ok(res, { orderId: created.id, paymentUrl: link.url });
    } catch (err) {
      if (err instanceof GameRefusal) throw err;
      orders().markFailed(created.id, now());
      throw new GameRefusal('PAYMENT_UNAVAILABLE', { status: (err && err.httpStatus) || 502 });
    }
  });

  /** A card payment of a game committed: the push leaves once the transaction is over. */
  const paidNotice = (paidOrder) => {
    const game = games().get(paidOrder.lines[0].id);
    if (game) tellStaff(loans().stayOf(paidOrder.reservationId), game, { ordered: true, billing: 'card', orderId: paidOrder.id });
  };

  // ---------------------------------------------------------------- the operator

  /** « 4,00 € sur la note ». */
  function billingLabel(loan) {
    if (!loan.billing) return null;
    if (loan.billing === 'free') return 'Offert';
    const cents = orderedCents(loan.orderId);
    return `${cents ? `${amountLabel(cents)} ` : ''}${loan.billing === 'card' ? 'payé par carte' : 'sur la note'}`;
  }

  const committedOf = (gameId, held) => held.filter((l) => l.gameId === gameId).length;
  const availability = (free, copies) => `${free} sur ${copies} disponible${free > 1 ? 's' : ''}`;

  function operatorView(user) {
    const at = now();
    const mediaOf = media().viewer();
    const byId = new Map(games().all().map((g) => [g.id, g]));
    const held = loans().held(at);
    const day = (iso) => dayLabel(parisDate(new Date(iso)));
    const rowOf = (loan) => {
      const game = byId.get(loan.gameId);
      const stay = loans().stayOf(loan.reservationId);
      const missing = loan.status === 'out' && (Boolean(loan.missingAt) || loans().stayOver(stay, at));
      return {
        id: loan.id,
        gameId: loan.gameId,
        name: game ? game.name.fr : '',
        photo: thumbOf(game, mediaOf),
        reservationId: loan.reservationId,
        guestName: fullName(stay),
        lodgingName: lodgingName(stay),
        whenLabel: loan.status === 'out' ? `depuis ${day(loan.outAt)}` : `réservé ${day(loan.reservedAt)}`,
        billingLabel: billingLabel(loan),
        missing,
        canScrap: missing && !isReceptionOnly(user),
      };
    };
    const toHand = held.filter((l) => l.status === 'reserved').map(rowOf);
    const out = held.filter((l) => l.status === 'out').map(rowOf).sort((a, b) => Number(b.missing) - Number(a.missing));
    const lendable = games().published().filter((g) => g.copies > 0);
    return {
      available: Boolean(lendable.length || toHand.length || out.length),
      summary: `${toHand.length} à remettre · ${out.length} chez les clients`,
      toHand,
      out,
      games: lendable.map((g) => {
        const free = loans().freeOf(g, held);
        return {
          id: g.id,
          name: g.name.fr,
          photo: thumbOf(g, mediaOf),
          freeLabel: availability(free, g.copies),
          free,
          priceLabel: amountLabel(g.priceCents),
          holders: held.filter((l) => l.gameId === g.id).map((l) => ({ reservationId: l.reservationId, billed: Boolean(l.billing) })),
        };
      }),
      stays: loans().residents(at).map((stay) => ({
        reservationId: stay.id,
        guestName: fullName(stay),
        lodgingName: lodgingName(stay),
      })),
    };
  }

  const staffRefusal = (res, err) => {
    if (!(err instanceof GameRefusal)) throw err;
    return res.status(err.status).json({
      error: staffWords(err), code: err.code === 'NOT_IN_RESIDENCE' ? 'STAY_NOT_IN_RESIDENCE' : err.code, gameId: err.gameId, toSettle: err.toSettle,
    });
  };

  const read = (req, res) => res.json(operatorView(req.user));
  const answer = (req, res, message, undoId = null) => res.json({ view: operatorView(req.user), message, undoId });
  const actorOf = (user = {}) => user.firstName || user.name || user.username || null;
  const idList = (list) => Array.isArray(list) && list.length >= 1 && list.length <= GIFT_MAX && list.every(positiveInt) && new Set(list).size === list.length;
  const nameOf = (loan) => (games().get(loan.gameId) || { name: { fr: 'Jeu' } }).name.fr;

  function give(req, res) {
    const { gameIds, reservationId, billing, acceptedTotalCents } = req.body || {};
    if (!idList(gameIds) || !positiveInt(reservationId) || (billing !== undefined && billing !== null && !['note', 'free'].includes(billing))) {
      return staffRefusal(res, new GameRefusal('INVALID_INPUT'));
    }
    try {
      const given = loans().give({
        gameIds, reservationId, billing, acceptedTotalCents,
      });
      const at = now();
      given.forEach((loan) => withdrawWaiting(loan.reservationId, loan.gameId, at));
      const what = given.length === 1 ? nameOf(given[0]) : `${given.length} jeux`;
      return res.json({
        view: operatorView(req.user),
        message: `${what} remis à ${fullName(loans().stayOf(reservationId))}.`,
        undoIds: given.filter((loan) => loan.lastGesture).map((loan) => loan.id),
      });
    } catch (err) {
      return staffRefusal(res, err);
    }
  }

  function undoGift(req, res) {
    const { loanIds } = req.body || {};
    if (!idList(loanIds)) return staffRefusal(res, new GameRefusal('INVALID_INPUT'));
    try {
      const undone = loans().undoGift(loanIds, { actor: actorOf(req.user) });
      return res.json({ view: operatorView(req.user), message: undone ? 'Don annulé.' : 'Rien à annuler.' });
    } catch (err) {
      return staffRefusal(res, err);
    }
  }

  function act(req, res) {
    const { action } = req.params;
    if (!ACTIONS.includes(action) || !/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Action inconnue.', code: 'UNKNOWN_ACTION' });
    // Rule 40 — removing a copy from the stock is the administrator's.
    if (action === 'scrap' && isReceptionOnly(req.user)) return res.status(403).json({ error: 'Réservé à l’administrateur.', code: 'FORBIDDEN' });
    const id = Number(req.params.id);
    const options = { actor: actorOf(req.user) };
    try {
      let loan;
      if (action === 'missing') loan = loans().missing(id, { ...options, bill: (req.body || {}).bill });
      else loan = loans()[action === 'return' ? 'giveBack' : action](id, options);
      const undoable = ['hand', 'return'].includes(action) && loan.lastGesture;
      return answer(req, res, DONE[action](nameOf(loan), loan), undoable ? loan.id : null);
    } catch (err) {
      return staffRefusal(res, err);
    }
  }

  /** Rule 22 — the departure SAS step « Jeux à rendre », or null. */
  function sasView(reservationId) {
    const list = loans().departureLoans(reservationId);
    if (!list.length) return null;
    const mediaOf = media().viewer();
    return list.map((loan) => {
      const game = games().get(loan.gameId);
      const replacementLabel = game ? amountLabel(game.replacementCents) : null;
      return {
        id: loan.id,
        name: game ? game.name.fr : '',
        photo: thumbOf(game, mediaOf),
        sinceLabel: `depuis ${dayLabel(parisDate(new Date(loan.outAt)))}`,
        answer: loan.answer,
        replacementLabel,
        billed: loan.answer === 'missing' && replacementLabel ? Boolean(loan.replacementRef) : null,
      };
    });
  }

  const departureRefusal = (reservation) => (loans().unanswered(reservation.id)
    ? { ok: false, status: 409, body: { error: staffWords(new GameRefusal('GAMES_UNANSWERED')), code: 'GAMES_UNANSWERED' } }
    : null);

  // ---------------------------------------------------------------- the Studio

  /** The library as the Studio's `games` field holds it, in alphabetical order. */
  function studioValue() {
    const mediaOf = media().viewer();
    const held = loans().held(now());
    return games().all().map((game) => {
      const committed = committedOf(game.id, held);
      return {
        id: game.id,
        name: { fr: game.name.fr, en: game.name.en || '' },
        body: { fr: (game.body && game.body.fr) || '', en: (game.body && game.body.en) || '' },
        mediaIds: game.mediaIds,
        kind: game.kind,
        minAge: game.minAge,
        maxAge: game.maxAge,
        minPlayers: game.minPlayers,
        maxPlayers: game.maxPlayers,
        duration: game.duration || '',
        copies: game.copies,
        storedCopies: game.copies,
        url: game.url || '',
        price: game.priceCents ? game.priceCents / 100 : null,
        replacementPrice: game.replacementCents ? game.replacementCents / 100 : null,
        published: game.published,
        media: game.mediaIds.map((id) => { const view = mediaOf(id, 'fr'); return view ? { id, url: view.url } : null; }).filter(Boolean),
        freeLabel: game.copies > 0 ? availability(Math.max(0, game.copies - committed), game.copies) : null,
        committed,
        statusLabel: game.published ? 'En ligne' : 'Brouillon',
      };
    });
  }

  /** The list the Studio saves → `{ games }` to write, or `{ errors: { '<index>.<field>' | '': message } }`. All or nothing. */
  function studioCheck(list) {
    if (!Array.isArray(list) || !list.every(isObject)) return { errors: { '': 'Une liste de jeux est attendue.' } };
    const errors = {};
    const held = loans().held(now());
    const current = new Map(games().all().map((g) => [g.id, g]));
    const seen = new Set();
    const ordered = new Set(loans().residents().flatMap((stay) => [...loans().ownGames(stay.id)]));
    const checked = list.map((entry, index) => {
      const refuse = (field, message) => { errors[`${index}.${field}`] = message; };
      const id = entry.id ?? null;
      if (id !== null && (!current.has(id) || seen.has(id))) refuse('name', 'La liste a changé : rechargez l’écran.');
      seen.add(id);
      if (entry.removed === true && id !== null) {
        const gone = current.get(id);
        if (gone && (committedOf(id, held) || ordered.has(id))) errors[''] = `« ${gone.name.fr} » est commandé, réservé ou chez un client : il ne peut pas être supprimé.`;
        return { id, removed: true };
      }
      const verdict = validateGame(Object.fromEntries(Object.entries(entry).filter(([key]) => !READ_ONLY.includes(key))));
      (verdict.errors || []).forEach(({ field, message }) => refuse(field, message));
      if (!verdict.game) return null;
      if (media().missing(verdict.game.mediaIds).length) refuse('mediaIds', 'Une photo est introuvable.');
      const committed = id === null ? 0 : committedOf(id, held);
      // A copy taken out of the stock while the screen was open must not come back with the save.
      if (id !== null && current.has(id) && entry.storedCopies !== undefined && entry.storedCopies !== current.get(id).copies) refuse('copies', 'Le stock a changé : rechargez l’écran.');
      // Rule 20 — never below what is reserved or out.
      if (verdict.game.copies < committed) refuse('copies', `${committed} réservé(s) ou chez des clients : pas moins d’exemplaires.`);
      const published = entry.published === true;
      if (published) onlineRefusals(verdict.game).forEach(({ field, message }) => refuse(field, message));
      return { id, published, game: verdict.game };
    });
    return Object.keys(errors).length ? { errors } : { games: checked };
  }

  function studioSave(list) {
    const at = now();
    list.filter((entry) => entry.removed).forEach(({ id }) => games().remove(id));
    list.filter((entry) => !entry.removed).forEach(({ id, published, game }) => {
      const stored = id === null ? games().insert(game, { now: at }) : games().update(id, game, { now: at });
      games().setPublished(stored.id, published);
    });
  }

  async function importRecipe(req, res, next) {
    if (!req.file) return res.status(422).json({ errors: [{ path: 'archive', message: 'Une archive .zip est attendue.' }] });
    try {
      const imported = await recipe.importArchive(fs.readFileSync(req.file.path));
      if (!imported.ok) return res.status(422).json({ errors: imported.errors.map(({ field, message }) => ({ path: field, message })) });
      return res.status(201).json({ games: imported.games.map((g) => ({ id: g.id, name: g.name.fr })) });
    } catch (error) {
      return next(error);
    } finally {
      fs.rmSync(req.file.path, { force: true });
    }
  }

  async function exportRecipe(req, res, next) {
    const { filename, files } = recipe.exportLibrary();
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
    return writeZip(files, res).catch((error) => (res.headersSent ? res.destroy(error) : next(error)));
  }

  return {
    guestRead, reserve, order, cancelOwn, paidNotice, read, give, undoGift, act, sasView, departureRefusal, previewBody, studioValue, studioCheck, studioSave,
    receiveRecipe: receiveArchive(uploadsDir, 'path'), importRecipe, exportRecipe,
  };
}

module.exports = { buildGamesController };
