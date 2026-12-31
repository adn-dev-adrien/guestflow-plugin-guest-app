/**
 * The rules of « Utilisation de l'appli » (specs/guest-app/guest-app-usage.md): the closed list of screens, visits, ratios and the
 * French words of the report. Pure: rows come in, the page's payload comes out.
 */

const { addDays } = require('./currentStay');

// Rule 1 — every screen and tile that records, with its label. `content`: the screen carries an opened content (rule 2).
const SCREENS = Object.freeze({
  home: { label: 'Accueil' },
  booklet: { label: 'Livret', content: true },
  shop: { label: 'Boutique', content: true },
  cart: { label: 'Panier' },
  bath: { label: 'Programmation du bain' },
  beds: { label: 'Couchages' },
  party: { label: 'Voyageurs' },
  orders: { label: 'Commandes et note' },
  activities: { label: 'Activités (Soliomap)' },
  places: { label: 'Pratique', content: true },
  estate: { label: 'Le domaine', content: true },
  evCharging: { label: 'Recharge VE' },
  games: { label: 'Ludothèque' },
  homeAutomation: { label: 'Domotique' },
  gate: { label: 'Portail' },
  wifi: { label: 'Wifi' },
  contacts: { label: 'Contacts' },
  directions: { label: 'Itinéraire' },
});

const VISIT_GAP_MS = 30 * 60 * 1000;
const KEPT_DAYS = 30;
const FEW_STAYS = 5;
const TOP_CONTENTS = 10;
const DELETED = 'Contenu supprimé';

/** Rule 10 — a stay's views keep its name up to 30 days after its end, that day included. */
const stillNamed = (endDate, today) => addDays(endDate, KEPT_DAYS) >= today;

/** Rule 3 — views of one stay less than 30 minutes apart form one visit. */
function visitsOf(views) {
  const times = views.map((v) => Date.parse(v.viewedAt)).sort((a, b) => a - b);
  return times.filter((at, i) => i === 0 || at - times[i - 1] >= VISIT_GAP_MS).length;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const dayFormat = (options) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...options });
const LONG_DAY = dayFormat({ day: 'numeric', month: 'long', year: 'numeric' });
const SHORT_DAY = dayFormat({ day: 'numeric', month: 'short', year: 'numeric' });
const INSTANT = dayFormat({
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const dayOf = (format, ymd) => format.format(new Date(`${ymd}T12:00:00Z`));

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const keyOf = (view) => `${view.screen}:${view.detail}`;

/**
 * Rules 13-15. `stays`: the period's stays and baths ({ ref, guest, lodging, startDate, endDate, fichePath }); `named` / `detached`:
 * their view rows; `catalogue`: every content that exists, by `screen:detail`; `labelOf(screen, detail)`: a label, or null when deleted.
 */
function buildReport({
  stays, named, detached, sinceDay, today, catalogue, labelOf,
}) {
  const byRef = new Map(stays.map((stay) => [stay.ref, []]));
  named.forEach((view) => byRef.get(view.stayRef)?.push(view));
  const past = new Map();
  detached.forEach((view) => past.set(view.stayRef, [...(past.get(view.stayRef) || []), view]));

  const opening = [
    ...[...byRef.values()].filter((views) => views.length).map((views) => ({ views, visits: visitsOf(views) })),
    ...[...past.values()].map((views) => ({ views, visits: views[0].visitCount })),
  ];
  const opened = opening.length;
  // A stay deleted after its views were detached is no longer in `stays`: never « 3 sur 2 ».
  const total = Math.max(stays.length, opened);
  const few = opened < FEW_STAYS;
  const shareOf = (n, of) => (few ? `${n} sur ${of}` : `${Math.round((n / of) * 100)} %`);
  const staysWith = (test) => opening.filter((stay) => stay.views.some(test)).length;
  const contentLabel = (view) => labelOf(view.screen, view.detail) || DELETED;

  const screens = Object.entries(SCREENS).map(([key, { label }]) => {
    const n = staysWith((v) => v.screen === key);
    return {
      key, label, count: n, ratio: opened ? n / opened : 0, valueLabel: shareOf(n, opened),
    };
  }).sort((a, b) => b.count - a.count).map(({ count, ...screen }) => screen);

  const openedContents = new Map(opening.flatMap((stay) => stay.views).filter((v) => v.detail).map((v) => [keyOf(v), v]));
  const contents = {
    opened: [...openedContents].map(([key, view]) => ({
      key, view, count: staysWith((v) => v.detail && keyOf(v) === key),
    })).sort((a, b) => b.count - a.count).slice(0, TOP_CONTENTS).map(({ key, view, count }) => ({
      key, label: contentLabel(view), screenLabel: SCREENS[view.screen].label, valueLabel: plural(count, 'séjour'),
    })),
    unopened: [...catalogue].filter(([key]) => !openedContents.has(key)).map(([key, { screen, label }]) => ({ key, label, screenLabel: SCREENS[screen].label })),
  };

  const rowOf = (stay) => {
    const views = byRef.get(stay.ref);
    const counts = new Map();
    views.filter((v) => v.detail).forEach((v) => counts.set(keyOf(v), { view: v, n: (counts.get(keyOf(v))?.n || 0) + 1 }));
    const seen = new Set(views.map((v) => v.screen));
    const last = views.reduce((max, v) => (v.viewedAt > max ? v.viewedAt : max), '');
    return {
      key: stay.ref,
      guest: stay.guest || 'Sans nom',
      lodging: stay.lodging,
      datesLabel: stay.startDate === stay.endDate ? dayOf(SHORT_DAY, stay.startDate) : `${dayOf(SHORT_DAY, stay.startDate)} → ${dayOf(SHORT_DAY, stay.endDate)}`,
      opened: views.length > 0,
      visitsLabel: views.length ? plural(visitsOf(views), 'visite') : 'Jamais ouverte',
      lastVisitLabel: last ? INSTANT.format(new Date(last)) : '',
      screensLabel: Object.keys(SCREENS).filter((key) => seen.has(key)).map((key) => SCREENS[key].label).join(', '),
      fichePath: stay.fichePath,
      contents: [...counts].sort((a, b) => b[1].n - a[1].n).map(([key, { view, n }]) => ({
        key, label: contentLabel(view), screenLabel: SCREENS[view.screen].label, countLabel: plural(n, 'vue'),
      })),
    };
  };

  return {
    since: sinceDay ? `Mesure depuis le ${dayOf(LONG_DAY, sinceDay)}` : null,
    summary: total ? {
      openedLabel: `${opened} sur ${total}`,
      openedShare: few ? null : shareOf(opened, total),
      medianLabel: opened ? median(opening.map((stay) => stay.visits)).toLocaleString('fr-FR') : '—',
    } : null,
    screens,
    contents,
    // Rule 10 — past the 30 days a stay is counted, never listed (it would read « Jamais ouverte » once detached).
    stays: stays.filter((stay) => stillNamed(stay.endDate, today)).sort((a, b) => b.startDate.localeCompare(a.startDate)).map(rowOf),
  };
}

module.exports = { SCREENS, buildReport, stillNamed, visitsOf };
