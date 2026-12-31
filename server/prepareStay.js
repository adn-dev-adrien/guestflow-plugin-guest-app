/**
 * The « Préparer votre séjour » home card (specs/guest-app/guest-app-prepare-stay.md rules 2-4, 6-8). Pure: the stay's arrival, its marks, the lodging's values and the
 * instant come in; the server decides whether the card shows and every word arrives decided.
 */

const sdk = require('../sdk');
const { addDays, parisDate } = require('./currentStay');

const { dayReached } = sdk.coreModule('stayClock');
const { wallClockToDate } = sdk.coreModule('stayWindow');

const HOURS_BEFORE = 2;
const LISTS = Object.freeze(['onSite', 'toBring', 'goodToKnow']);

const WORDS = Object.freeze({
  fr: Object.freeze({
    eyebrow: 'Avant de partir', title: 'Préparer votre séjour', action: 'Voir la liste', onSite: 'Sur place', toBring: 'À emporter', goodToKnow: 'Bon à savoir',
  }),
  en: Object.freeze({
    eyebrow: 'Before you leave', title: 'Get ready for your stay', action: 'See the list', onSite: 'On site', toBring: 'To pack', goodToKnow: 'Good to know',
  }),
});

/** Rules 2-4 — from the booking (or J-`daysBefore` 00:00 Paris) until `hoursBefore` real hours before the planned arrival, or its validation. */
function cardShows({
  startDate, plannedTime, daysBefore = null, hoursBefore = null, at, arrivalSasDoneAt = null, checkInDone = false,
}) {
  if (arrivalSasDoneAt || checkInDone) return false;
  if (daysBefore && !dayReached(addDays(startDate, -daysBefore), parisDate(at))) return false;
  const planned = wallClockToDate(startDate, plannedTime);
  return Boolean(planned) && at.getTime() < planned.getTime() - (hoursBefore ?? HOURS_BEFORE) * 3600000;
}

/** Rules 6-8 — the card as `/me` carries it, or null when no list has a line. */
function cardView(values, lang = 'fr') {
  const words = WORDS[lang] || WORDS.fr;
  const textOf = (pair) => String((lang === 'en' && pair?.en?.trim()) || pair?.fr || '').trim();
  const sections = LISTS.map((key) => ({ key, title: words[key], lines: (values?.[key] || []).map(textOf).filter(Boolean) }))
    .filter((section) => section.lines.length);
  if (!sections.length) return null;
  return {
    eyebrow: words.eyebrow, title: words.title, text: textOf(values.intro), action: words.action, sections,
  };
}

module.exports = { cardShows, cardView };
