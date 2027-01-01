/**
 * « Ludothèque » (specs/guest-app/guest-app-game-library.md). Pure: a game comes in, the stored shape or one refusal per field goes out; the words of a game and the
 * refusals of a loan. No database, no request.
 */

const { validateText } = require('./bookletBlocks');
const { priceLabel } = require('./orderLabels');
const { eurosLabel } = require('./partyWords');

const KINDS = Object.freeze(['board', 'outdoor', 'digital', 'escape']);
const FIELDS = Object.freeze(['name', 'body', 'kind', 'minAge', 'maxAge', 'minPlayers', 'maxPlayers', 'duration', 'copies', 'url', 'price', 'replacementPrice', 'mediaIds']);
const LIMITS = Object.freeze({
  name: 80, body: 5000, duration: 20, photos: 10, copies: 20, age: 18, players: 99, price: 500, url: 300,
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const blank = (v) => v === undefined || v === null || v === '';

const httpsAddress = (value) => {
  if (typeof value !== 'string' || value.length > LIMITS.url || /\s/.test(value)) return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
};

/** Euros as typed → cents, null when empty, undefined when refused. */
function centsOf(value) {
  if (blank(value)) return null;
  const cents = Math.round(Number(value) * 100);
  const exact = typeof value === 'number' && Math.abs(value * 100 - cents) < 1e-6;
  return exact && cents > 0 && cents <= LIMITS.price * 100 ? cents : undefined;
}

/** → `{ game }` (the stored shape) or `{ errors: [{ field, message }] }`, every refused field at once. */
function validateGame(input) {
  if (!isObject(input) || Object.keys(input).some((key) => !FIELDS.includes(key))) return { errors: [{ field: 'game', message: 'Jeu invalide.' }] };
  const errors = [];
  const refuse = (field, message) => errors.push({ field, message });

  const name = validateText(input.name, 'Le nom', { max: LIMITS.name });
  if (name.error || !name.value) refuse('name', name.error || 'Le nom est obligatoire en français.');
  const body = validateText(blank(input.body) ? undefined : input.body, 'La présentation', { max: LIMITS.body, rich: true, optional: true });
  if (body.error) refuse('body', body.error);
  if (!KINDS.includes(input.kind)) refuse('kind', 'Choisir un type.');
  if (!intIn(input.minAge, 0, LIMITS.age)) refuse('minAge', `L’âge minimum va de 0 à ${LIMITS.age}.`);
  if (!blank(input.maxAge) && !intIn(input.maxAge, Number(input.minAge) || 0, LIMITS.age)) refuse('maxAge', `L’âge maximum va de l’âge minimum à ${LIMITS.age}.`);
  if (!intIn(input.minPlayers, 1, LIMITS.players)) refuse('minPlayers', `Le nombre de joueurs va de 1 à ${LIMITS.players}.`);
  if (!intIn(input.maxPlayers, Number(input.minPlayers) || 1, LIMITS.players)) refuse('maxPlayers', 'Le maximum de joueurs ne peut pas être sous le minimum.');
  const duration = blank(input.duration) ? '' : String(input.duration).trim();
  if (duration.length > LIMITS.duration) refuse('duration', `La durée fait ${LIMITS.duration} caractères au plus.`);
  if (!intIn(input.copies, 0, LIMITS.copies)) refuse('copies', `De 0 à ${LIMITS.copies} exemplaires.`);
  if (!blank(input.url) && !httpsAddress(input.url)) refuse('url', 'L’adresse doit commencer par https://.');
  const priceCents = centsOf(input.price);
  if (priceCents === undefined) refuse('price', `Un prix de 0,01 à ${LIMITS.price} €, au centime près.`);
  const replacementCents = centsOf(input.replacementPrice);
  if (replacementCents === undefined) refuse('replacementPrice', `Un prix de 0,01 à ${LIMITS.price} €, au centime près.`);
  const mediaIds = input.mediaIds ?? [];
  if (!Array.isArray(mediaIds) || mediaIds.length > LIMITS.photos || !mediaIds.every((id) => Number.isInteger(id) && id > 0) || new Set(mediaIds).size !== mediaIds.length) {
    refuse('mediaIds', `${LIMITS.photos} photos au plus.`);
  }
  if (errors.length) return { errors };
  return {
    game: {
      name: name.value,
      body: body.value || null,
      mediaIds,
      kind: input.kind,
      minAge: input.minAge,
      maxAge: blank(input.maxAge) ? null : input.maxAge,
      minPlayers: input.minPlayers,
      maxPlayers: input.maxPlayers,
      duration: duration || null,
      copies: input.copies,
      url: blank(input.url) ? null : input.url,
      priceCents,
      replacementCents,
    },
  };
}

/** The library's only order (rule 1): the name as read in `lang`, accents and case aside, then the oldest first. */
const byName = (lang = 'fr') => {
  const { compare } = new Intl.Collator(lang, { sensitivity: 'base', numeric: true });
  return (a, b) => compare(pick(a.name, lang), pick(b.name, lang)) || a.id - b.id;
};

/** Rule 4 — what a game still lacks to be online. */
const onlineRefusals = (game) => [
  ...(game.mediaIds.length ? [] : [{ field: 'mediaIds', message: 'Il faut une photo pour mettre le jeu en ligne.' }]),
  ...(game.body ? [] : [{ field: 'body', message: 'Il faut une présentation pour mettre le jeu en ligne.' }]),
  ...(game.copies > 0 || game.url ? [] : [{ field: 'copies', message: 'Il faut au moins un exemplaire ou une adresse pour mettre le jeu en ligne.' }]),
];

const pick = (text, lang) => (text ? (lang === 'en' && text.en) || text.fr || '' : '');
// Always to the cent (« 4,00 € »); the badge on the photo is the short one (« 4 € »).
const amountLabel = (cents, lang = 'fr') => (cents ? eurosLabel(cents, lang) : null);
const badge = (cents, lang = 'fr') => (cents ? priceLabel(cents / 100, lang) : null);

function agesLabel(game, lang = 'fr') {
  if (game.maxAge === null) return lang === 'en' ? `Ages ${game.minAge}+` : `Dès ${game.minAge} ans`;
  return lang === 'en' ? `Ages ${game.minAge}–${game.maxAge}` : `${game.minAge} à ${game.maxAge} ans`;
}

function playersLabel(game, lang = 'fr') {
  const { minPlayers: min, maxPlayers: max } = game;
  const range = min === max ? `${min}` : `${min}${lang === 'en' ? '–' : ' à '}${max}`;
  const word = lang === 'en' ? 'player' : 'joueur';
  return `${range} ${word}${max > 1 ? 's' : ''}`;
}

// `[status, guest fr, guest en, staff fr when it says something else]`.
const REFUSALS = Object.freeze({
  INVALID_INPUT: [400, 'Requête invalide.', 'Invalid request.'],
  GAME_NOT_FOUND: [404, 'Ce jeu n’est plus proposé.', 'This game is no longer offered.'],
  GAME_TAKEN: [409, 'Ce jeu vient d’être réservé.', 'This game has just been reserved.', 'Plus d’exemplaire libre.'],
  GAME_LIMIT: [409, 'Vous avez déjà le nombre de jeux possible à la fois : rapportez-en un.', 'You already have as many games as allowed: bring one back.'],
  NOT_IN_RESIDENCE: [409, 'À réserver dès votre arrivée.', 'Reserve it once you have arrived.', 'Ce voyageur n’est pas sur place.'],
  GAME_PAID: [409, 'Ce jeu est payant.', 'This game is paid.'],
  GAME_FREE: [409, 'Ce jeu est gratuit.', 'This game is free.'],
  GAME_ALREADY_YOURS: [409, 'Ce jeu est déjà à vous pour le séjour.', 'This game is already yours for the stay.'],
  LOAN_NOT_FOUND: [404, 'Réservation introuvable.', 'Reservation not found.', 'Prêt introuvable.'],
  GAME_NOT_CANCELLABLE: [409, 'Cette réservation ne s’annule pas ici : voyez-le avec l’équipe.', 'This reservation cannot be cancelled here: please ask the team.'],
  LOAN_GONE: [409, 'Ce prêt a changé : rechargez.', 'This loan has changed: reload.'],
  BILLING_REQUIRED: [422, 'Choisir « Ajouter à la note » ou « Offrir ».', 'Choose how to settle.'],
  BILL_REQUIRED: [422, 'Choisir « Ne pas facturer » ou « Ajouter à la note ».', 'Choose how to settle.'],
  SHOP_CLOSED: [409, 'La boutique est fermée pour ce séjour.', 'The shop is closed for this stay.', 'La note du séjour ne peut plus recevoir cette ligne.'],
  CARD_UNAVAILABLE: [409, 'Le paiement par carte est indisponible.', 'Card payment is unavailable.'],
  PAYMENT_UNAVAILABLE: [502, 'Le paiement par carte est indisponible.', 'Card payment is unavailable.'],
  GAMES_UNANSWERED: [409, 'Jeux à rendre : répondre « Rendu » ou « Pas rendu » pour chacun.', 'Answer for each game.'],
});

class GameRefusal extends Error {
  constructor(code, { status, message } = {}) {
    super(message || REFUSALS[code][1]);
    this.code = code;
    this.status = status || REFUSALS[code][0];
    this.custom = message || null;
  }
}

const guestWords = (refusal, lang) => refusal.custom || REFUSALS[refusal.code]?.[lang === 'en' ? 2 : 1] || refusal.message;
const staffWords = (refusal) => refusal.custom || REFUSALS[refusal.code]?.[3] || REFUSALS[refusal.code]?.[1] || refusal.message;

module.exports = {
  KINDS, LIMITS, GameRefusal, agesLabel, amountLabel, badge, byName, guestWords, onlineRefusals, pick, playersLabel, staffWords, validateGame,
};
