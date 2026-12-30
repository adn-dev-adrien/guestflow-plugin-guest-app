/**
 * The views the guest app sends and the staff's report of them (specs/guest-app/guest-app-usage.md §4.3), with the daily detach.
 */

const sdk = require('../../sdk');
const { addDays, parisDate } = require('../currentStay');
const { fail } = require('../refusals');
const { isObject, invalid } = require('./inputShape');
const { sellabilityOf } = require('../sellable');
const { SCREENS, buildReport, stillNamed, visitsOf } = require('../usage');

const publicHttp = sdk.coreModule('publicHttp');

const MAX_DETAIL = 120;
const PERIODS = [1, 3, 12];
const PHASES = Object.freeze({
  preArrival: 'before', stay: 'during', before: 'before', session: 'during', ended: 'after',
});
const SINCE_KEY = 'usageSince';

function buildUsageController({
  views, stays, stayLinks, lodgings, bathSpaces, booklet, estateCards, places, items, bookingAccess, settingsStore, now,
}) {
  const sinceDay = () => settingsStore().get(SINCE_KEY) || null;

  /** Rules 4-5 — whose view this is, or null when it is nobody's stay (demo, lodging poster). */
  function subjectOf(guest) {
    if (guest.demo) return null;
    if (guest.kind === 'session') {
      const { bookingId, resourceId, date } = guest.booking;
      return {
        stayRef: `resource-booking:${bookingId}`, propertyId: null, resourceId, phase: PHASES[guest.mode], endDate: date,
      };
    }
    let { stay } = guest;
    let phase = PHASES[guest.mode];
    if (!stay) {
      // An ended stay opens as a visitor whose session's link still names it.
      if (guest.session.stayLinkId === null) return null;
      const reservationId = stayLinks().reservationOf(guest.session.stayLinkId);
      stay = reservationId ? stays().byId(reservationId) : null;
      phase = 'after';
      if (!stay || stay.kind !== 'reservation') return null;
    }
    return {
      stayRef: `reservation:${stay.id}`, propertyId: guest.lodging.propertyId, resourceId: null, phase, endDate: stay.endDate,
    };
  }

  /** Rule 2 — the content's own identifier (never the text received), or null when that lodging or space has no such content. */
  function contentOf(screen, detail, lodging) {
    if (screen === 'booklet') {
      // By page, not by slug: two lodgings give the same slug to different pages, and a slug can be renamed.
      const page = booklet().latestVersion(lodging.propertyId)?.pages.find((p) => p.slug === detail);
      return page ? String(page.pageId) : null;
    }
    if (screen === 'estate' || screen === 'places') {
      const content = (screen === 'estate' ? estateCards() : places()).get(detail);
      return content?.published ? String(content.id) : null;
    }
    const [kind, id] = detail.split(':');
    const found = ['option', 'resource'].includes(kind) ? items().get(kind, id) : null;
    return found && Number(found.item.sold) === 1 ? `${kind}:${found.core.id}` : null;
  }

  // POST /views — `{ screen, detail? }`.
  function record(req, res) {
    const body = isObject(req.body) ? req.body : {};
    const { screen, detail } = body;
    if (typeof screen !== 'string' || !Object.hasOwn(SCREENS, screen)) return fail(res, invalid('invalidRequest'));
    const at = now();
    const today = parisDate(at);
    const subject = subjectOf(req.guest);
    // Past the 30 days the stay is already detached: a new view would name it again and count it twice.
    if (!subject || !stillNamed(subject.endDate, today)) return publicHttp.ok(res, { recorded: false });
    const { endDate, ...who } = subject;
    const kept = SCREENS[screen].content && typeof detail === 'string' && detail.length <= MAX_DETAIL ? contentOf(screen, detail, req.guest.lodging) : null;
    views().insert({
      ...who, screen, detail: kept, viewedAt: at.toISOString(),
    });
    if (!sinceDay()) settingsStore().set(SINCE_KEY, today);
    return publicHttp.ok(res, { recorded: true });
  }

  /** Rules 10-11 — the daily pass: a gone stay loses its views, a stay ended more than 30 days ago loses its name. */
  function detach() {
    const today = parisDate(now());
    const since = sinceDay();
    views().namedRefs().forEach((ref) => {
      const [kind, id] = ref.split(':');
      let dates = null;
      if (kind === 'reservation') {
        const stay = stays().byId(id);
        if (stay && stay.kind === 'reservation') dates = { start: stay.startDate, end: stay.endDate };
      } else {
        const offer = bookingAccess();
        if (!offer) {
          // The bookings plugin is off, the session's day cannot be read: the rows wait, never past 30 days after the last view.
          if (!stillNamed(parisDate(new Date(views().ofRef(ref).at(-1).viewedAt)), today)) views().remove(ref);
          return;
        }
        const booking = offer.sessionOf(Number(id));
        if (booking) dates = { start: booking.date, end: booking.date };
      }
      if (dates && stillNamed(dates.end, today)) return;
      // Rule 14 — a stay arrived before the measure started is never counted.
      if (!dates || !since || dates.start < since) views().remove(ref);
      else views().detach(ref, { monthDay: `${dates.start.slice(0, 7)}-01`, visitCount: visitsOf(views().ofRef(ref)) });
    });
  }

  const nameOf = (...parts) => parts.filter(Boolean).join(' ');

  /** Every content that exists now, by `screen:detail` — what « jamais ouverts » is read from. */
  function catalogueOf(scopes) {
    const out = new Map();
    const add = (screen, detail, label) => out.set(`${screen}:${detail}`, { screen, label });
    scopes.forEach((scope) => booklet().latestVersion(scope)?.pages.forEach((p) => add('booklet', p.pageId, p.title.fr)));
    estateCards().published().forEach((card) => add('estate', card.id, card.title.fr));
    places().published().forEach((place) => add('places', place.id, place.nameFr));
    // Only what a guest can see; an hourly resource opens the bath planning, never an article sheet.
    items().listAll().filter(({ kind, core, item }) => Number(item.sold) === 1 && !core.archivedAt && sellabilityOf(kind, core).ok && !(kind === 'resource' && core.priceType === 'per_hour'))
      .forEach(({ kind, core }) => add('shop', `${kind}:${core.id}`, core.title));
    return out;
  }

  // GET /usage?months=1|3|12 — whole calendar months, the current one included (rule 14).
  function read(req, res) {
    const months = req.query.months === undefined ? 1 : Number(req.query.months);
    if (!PERIODS.includes(months)) return res.status(400).json({ error: 'Période invalide.' });
    const today = parisDate(now());
    const first = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    first.setUTCMonth(first.getUTCMonth() - (months - 1));
    const from = first.toISOString().slice(0, 10);
    const since = sinceDay();
    // Nothing recorded yet: nothing is measured.
    const arrivedFrom = !since ? addDays(today, 1) : (since > from ? since : from);

    const shownLodgings = new Map(lodgings().listEnabled().map((l) => [Number(l.propertyId), l.name]));
    const offer = bookingAccess();
    const spaces = new Map((offer ? bathSpaces().listEnabled() : []).map((s) => [Number(s.resourceId), s.name]));
    const reservations = views().reservationsArrived(arrivedFrom, today, [...shownLodgings.keys()]).map((r) => ({
      ref: `reservation:${r.id}`, guest: nameOf(r.firstName, r.lastName), lodging: shownLodgings.get(Number(r.propertyId)), startDate: r.startDate, endDate: r.endDate, fichePath: `/reservations/${r.id}`,
    }));
    const baths = offer && arrivedFrom <= today ? offer.sessionsAround({ from: arrivedFrom, to: today }).filter((b) => spaces.has(Number(b.resourceId))).map((b) => ({
      ref: `resource-booking:${b.bookingId}`, guest: b.firstName, lodging: spaces.get(Number(b.resourceId)), startDate: b.date, endDate: b.date, fichePath: `/passages/${b.bookingId}`,
    })) : [];

    const catalogue = catalogueOf([...shownLodgings.keys(), ...[...spaces.keys()].map((id) => -id)]);
    const labelOf = (screen, detail) => catalogue.get(`${screen}:${detail}`)?.label || labelBeyond(screen, detail);
    return res.json(buildReport({
      stays: [...reservations, ...baths],
      named: views().named(),
      // `from`, not `arrivedFrom`: a detached row only knows its arrival month, and none arrived before the measure is kept.
      detached: since ? views().detachedSince(from).filter((v) => (v.resourceId === null ? shownLodgings.has(v.propertyId) : spaces.has(v.resourceId))) : [],
      sinceDay: since,
      today,
      catalogue,
      labelOf,
    }));
  }

  // A content taken offline since keeps its name; a deleted one has none.
  function labelBeyond(screen, detail) {
    if (screen === 'estate') return estateCards().get(detail)?.title.fr || null;
    if (screen === 'booklet') return booklet().getPage(detail)?.title.fr || null;
    if (screen === 'places') return places().get(detail)?.nameFr || null;
    if (screen !== 'shop') return null;
    const [kind, id] = detail.split(':');
    return items().get(kind, id)?.core.title || null;
  }

  return { detach, read, record };
}

module.exports = { buildUsageController, SINCE_KEY };
