// Shared fixtures of the « Ludothèque » suites (specs/guest-app/guest-app-game-library.md). Not a test file: the loans run on the core's real sale, so these suites use the
// order fixtures (boot schema, stays dated around today).
const fx = require('./guestOrderFixtures');

const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const createGamesModel = require('../models/gamesModel');
const { addDays, parisDate } = require('../currentStay');

const { db } = fx;
const URL = '/public/v1/guest';
const ADMIN = '/api/guest-app';

/** A game written straight to the library, online unless said otherwise. */
function addGame({ published = true, name = 'Les petits chevaux', ...over } = {}) {
  const media = Number(db.prepare("INSERT INTO guest_media (path, width, height, altFr, altEn, kind, createdAt) VALUES ('guest-app/x.webp', 800, 600, '', '', 'image', '2099-01-01')").run().lastInsertRowid);
  const model = createGamesModel(db);
  const game = model.insert({
    name: typeof name === 'string' ? { fr: name } : name, body: { fr: '<p>Lancer le dé.</p>' }, mediaIds: [media], kind: 'board', minAge: 5, maxAge: null, minPlayers: 2, maxPlayers: 4,
    duration: '20 min', copies: 1, url: null, priceCents: null, replacementCents: null, ...over,
  }, { now: new Date() });
  return published ? model.setPublished(game.id, true) : game;
}

const loanRows = () => db.prepare('SELECT * FROM guest_game_loans ORDER BY id').all();
const orderRow = (id) => db.prepare('SELECT * FROM guest_orders WHERE id = ?').get(id);
const stayRow = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const gameLines = (stayId) => db.prepare("SELECT * FROM reservation_custom_options WHERE reservationId = ? AND fulfilmentRef LIKE 'game%' ORDER BY id").all(stayId);

/** An empty library and no stay left in residence from an earlier test. */
function reset() {
  db.exec("DELETE FROM guest_game_loans; DELETE FROM guest_games; UPDATE reservations SET kind = 'cancelled'");
}

/** `open` options of a stay leaving tomorrow in Paris, whose day the library reads: `seedStay` dates by the machine's, already the next one east of it. */
const LEAVING = { stay: { start: -2, end: 1 }, leavesTomorrow: true };

/** In residence at any hour: east of Paris, the machine's yesterday can be Paris's today, whose arrival at 16:00 may be still to come. */
const RESIDENT = { start: -2, end: 3 };

/** A resident stay with its session: `{ stayId, call, pushes, card, close }`. */
async function open({ stay = RESIDENT, propertyId = 1, settings = {}, leavesTomorrow = false, ...options } = {}) {
  const stayId = fx.seedStay({ propertyId, ...stay });
  if (leavesTomorrow) db.prepare('UPDATE reservations SET endDate = ? WHERE id = ?').run(addDays(parisDate(new Date()), 1), stayId);
  const card = fx.fakeProvider();
  const store = new Map(Object.entries(settings));
  const ctx = await fx.openOrdering(stayId, {
    propertyId, card, guestHost: 'sejour.example.test', settingsStore: () => ({ get: (key) => store.get(key) ?? null, set: (key, value) => store.set(key, value) }), ...options,
  });
  return {
    ...ctx, stayId, card, store,
  };
}

/** `GET /games`, its body. */
const library = async (ctx) => (await ctx.call('GET', `${URL}/games`)).body.data;
const reserve = (ctx, id) => ctx.call('POST', `${URL}/games/${id}/reserve`, {});
const order = (ctx, id, payment = 'note') => ctx.call('POST', `${URL}/games/${id}/order`, { payment });

/** A payment link paid, as the poller applies it. */
async function payLink(ctx, link) {
  ctx.card.pay(link.providerLinkId);
  await processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
}

const payCard = (ctx, orderId) => payLink(ctx, db.prepare('SELECT * FROM payment_links WHERE id = ?').get(orderRow(orderId).paymentLinkId));

/** The pushes leave after the answer. */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });

module.exports = {
  ...fx, ADMIN, LEAVING, URL, addGame, gameLines, library, loanRows, open, order, orderRow, payCard, payLink, reserve, reset, settle, stayRow,
};
