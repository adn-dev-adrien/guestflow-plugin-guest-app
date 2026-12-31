/**
 * The garage socket billed to a stay (specs/guest-app/guest-app-ev-charging.md). Rules 5-13: who the socket bills, a charge opened at the socket's index
 * with the price frozen, closed into one line of the stay's note. Rules 14-16: the guest's view and the operator's, every figure and phrase the server's.
 *
 * Pure rules (`energyKwh`, `amountCents`) and a factory over injected dependencies: the charges model, the house's data (`ctx.core.homeData()`),
 * the stays in residence, the stay sale, the clock. The socket is read through the house's readings only; nothing here switches it.
 */

const sdk = require('../sdk');
const { number, power, parisTime } = require('./homeView');
const { dayLabel, timeLabel } = require('./orderLabels');
const { addDays } = require('./currentStay');
const { onSite, wallClock } = require('./serviceHours');
const { questionSession } = require('./evQuestion');

const { emailAmount } = sdk.coreModule('emailMoney');
const { computeWindow, wallClockToDate } = sdk.coreModule('stayWindow');

const MINUTE = 60 * 1000;
const HOUSE_SILENT_MS = 5 * MINUTE;
// specs/guest-app/guest-app-ev-charge-request.md rule 6 — the button comes back after a request left unanswered this long.
const ASK_AGAIN_MS = 30 * MINUTE;
const OWNER = 'Votre véhicule';
const ALIASES = Object.freeze({ energy: 'energy', energyForward: 'energy_forward', power: 'power', vehicle: 'vehicle' });
// Rule 13a — a socket that only meters: charging from this power on (Sowel's own threshold for a metered charger).
const METERED_CHARGING_W = 500;
const VEHICLE_STATES = Object.freeze(['disconnected', 'connected', 'charging']);
const MAX_PRICE = 2;
const MIN_PRICE = 0.01;

const WORDS = Object.freeze({
  fr: {
    perKwh: (price) => `${price} le kWh`,
    ask: 'Demander une recharge',
    asked: (at) => `L’équipe est prévenue · ${at}`,
    early: 'La demande de recharge s’ouvre après votre accueil.',
    today: '',
    tomorrow: 'demain ',
    later: (when, time) => `Demande possible ${when}à partir de ${time}`,
    since: (at) => `depuis ${at}`,
    readAt: (at) => `Relevé à ${at}`,
    lastReadAt: (at) => `Dernier relevé à ${at}`,
    charging: (kw) => `En charge · ${kw}`,
    connected: 'Branché, en attente',
    disconnected: 'Débranché',
    idle: 'Pas de charge en cours',
    unknown: 'État inconnu',
    cardTitle: 'Recharge en cours',
    line: (kwh, price) => `Recharge véhicule électrique · ${kwh} kWh × ${price}`,
  },
  en: {
    perKwh: (price) => `${price} per kWh`,
    ask: 'Ask for a charge',
    asked: (at) => `The team has been told · ${at}`,
    early: 'You can ask for a charge once we have welcomed you.',
    today: '',
    tomorrow: 'tomorrow ',
    later: (when, time) => `You can ask ${when}from ${time}`,
    since: (at) => `since ${at}`,
    readAt: (at) => `Reading at ${at}`,
    lastReadAt: (at) => `Last reading at ${at}`,
    charging: (kw) => `Charging · ${kw}`,
    connected: 'Plugged in, waiting',
    disconnected: 'Unplugged',
    idle: 'Not charging',
    unknown: 'Unknown',
    cardTitle: 'Charging now',
    line: (kwh, price) => `Electric vehicle charge · ${kwh} kWh × ${price}`,
  },
});

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** A cumulative index in kWh, whatever unit the house reported it in. */
const indexKwh = (value, unit) => (String(unit || '').toLowerCase() === 'wh' ? value / 1000 : value);

/** Rule 8 — `end − start` in kWh, to 0,1 kWh; null when the index went backwards (meter replaced or reset). */
function energyKwh(startIndex, endIndex) {
  const delta = endIndex - startIndex;
  return delta < 0 ? null : Math.round(delta * 10) / 10;
}

const deciOf = (kwh) => Math.round(kwh * 10);

/** Rule 8 — the energy at the price frozen for the charge, to the cent. */
const amountCents = (kwh, priceCents) => Math.round((deciOf(kwh) * priceCents) / 10);

/** The price setting (euros, two decimals) as cents, or null when it is missing or outside 0,01 € to 2,00 €. */
function priceCentsOf(value) {
  const price = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(price)) return null;
  const cents = Math.round(price * 100);
  return cents >= MIN_PRICE * 100 && cents <= MAX_PRICE * 100 && Math.abs(price * 100 - cents) < 1e-6 ? cents : null;
}

/** Rule 12 — the departure SAS refusal, as the SAS answers it. */
const EV_CHARGE_ACTIVE = Object.freeze({
  ok: false,
  status: 409,
  body: { error: 'Une recharge VE est en cours : l’arrêter et la facturer avant le départ.', code: 'EV_CHARGE_ACTIVE' },
});

const fail = (status, code, message) => ({ ok: false, status, code, message });

/** Edge case — the socket and the price cannot be cleared (nor the socket changed) while a charge is active: it would be stuck with nothing to read or price it. */
const EV_SETTING_LOCKED = 'Arrêtez d’abord la recharge en cours.';
const blank = (v) => v === null || v === undefined || String(v).trim() === '';

/** The refusal of a setting write while a charge is `active`, or null. `stored` is the value held now. */
function lockedSettingRefusal({
  active, key, value, stored,
}) {
  if (!active) return null;
  if (key === 'evChargerId') return String(value ?? '').trim() !== String(stored ?? '').trim() ? EV_SETTING_LOCKED : null;
  if (key === 'evPricePerKwh') return blank(value) ? EV_SETTING_LOCKED : null;
  return null;
}

const HAND_ENTRY = 'ligne à saisir à la main';

function createEvCharging({
  charges, homeData, config, residents, stayLabel, sellLine, stayOf, sasMarks, scheduleOf, now = () => new Date(), lineStates = () => null, addHistory = () => {},
}) {
  const T = (lang) => WORDS[lang] || WORDS.fr;
  const eur = (cents, lang) => emailAmount(cents / 100, lang);
  const kwhLabel = (kwh, lang) => `${number(kwh, 0.1, lang)} kWh`;

  /** The socket as the house last said it, or null while nothing is set up. */
  function socket() {
    const cfg = config();
    const data = homeData();
    if (!cfg || !data) return null;
    const entry = data.catalog().find((e) => e.id === cfg.chargerId && !e.goneAt);
    if (!entry) return null;
    const read = data.readings(Object.values(ALIASES).map((alias) => ({ equipmentId: cfg.chargerId, alias })));
    const of = (alias) => read.find((r) => r.alias === alias) || null;
    // Rule 5 — the index is the meter's cumulative counter: `energy_forward` when the socket has one (its `energy` is then a per-period figure), else `energy`.
    const forward = of(ALIASES.energyForward);
    const energy = forward && isNumber(forward.value) ? forward : of(ALIASES.energy);
    const vehicle = of(ALIASES.vehicle);
    const watts = of(ALIASES.power);
    const powerW = watts && isNumber(watts.value) ? (String(watts.unit || '').toLowerCase() === 'kw' ? watts.value * 1000 : watts.value) : null;
    const metered = !vehicle || !VEHICLE_STATES.includes(vehicle.value);
    const charging = powerW !== null && powerW >= METERED_CHARGING_W;
    const { lastPollAt } = data.channel();
    const silent = !lastPollAt || now().getTime() - Date.parse(lastPollAt) > HOUSE_SILENT_MS;
    return {
      chargerId: cfg.chargerId,
      priceCents: cfg.priceCents,
      lastPollAt: lastPollAt || null,
      silent,
      energy: energy && isNumber(energy.value) ? { index: indexKwh(energy.value, energy.unit), unit: energy.unit || 'kWh', readAt: energy.measuredAt } : null,
      metered,
      vehicle: metered ? (charging ? 'charging' : null) : vehicle.value,
      vehicleReadAt: metered ? (charging ? watts.measuredAt : null) : vehicle.measuredAt,
      powerW,
    };
  }

  const stateLabel = (s, lang) => {
    const w = T(lang);
    if (!s || !s.vehicle) return s && s.metered && s.powerW !== null ? w.idle : w.unknown;
    if (s.vehicle === 'charging') return w.charging(s.powerW === null ? '' : power(s.powerW, lang)).replace(/ · $/, '');
    return s.vehicle === 'connected' ? w.connected : w.disconnected;
  };

  /** The kWh and cents of a charge as of `index` (rule 8); a backwards index reads as nothing yet. */
  function figures(charge, index) {
    const kwh = energyKwh(charge.startIndex, index);
    const shown = kwh === null ? 0 : kwh;
    return { kwh: shown, cents: amountCents(shown, charge.priceCentsPerKwh) };
  }

  const atLabel = (iso, lang) => parisTime(iso, lang);

  /** Rule 4 — the stays the socket can bill, with the guest and the lodging as the operator reads them. */
  const candidates = () => residents();

  /** What a closing answers: the sentences the operator reads (the flags, what to enter by hand) and the one-line summary the SAS step keeps. */
  function closed({
    billed, flag = null, kwh = 0, cents = 0, readAt = null, line = null,
  }) {
    const notes = [];
    if (flag === 'meter-reset') notes.push(`Compteur incohérent : ${HAND_ENTRY}`);
    if (flag === 'stale-index') notes.push(`Index relevé à ${atLabel(readAt, 'fr')}`);
    if (flag === 'no-index') notes.push(`Aucun relevé du compteur : recharge non facturée, ${HAND_ENTRY}`);
    if (flag === 'sale-refused') notes.push(`La note du séjour a refusé la ligne (${kwhLabel(kwh, 'fr')} · ${eur(cents, 'fr')}) : ${HAND_ENTRY}`);
    const summary = billed ? `Facturé · ${kwhLabel(kwh, 'fr')} · ${eur(cents, 'fr')}` : (flag ? 'Recharge arrêtée' : 'Rien consommé');
    return {
      ok: true, billed, ...(line ? { line } : {}), ...(flag ? { flag } : {}), notes, summary,
    };
  }

  /**
   * Rule 8-11 — closes the open charge at `index` (null: no usable index): the energy, the amount, the line it writes (nothing under 0,1 kWh, nothing when the meter
   * went backwards or no index exists). Always closes — a charge never stays stuck: a line the stay's note refuses is flagged `sale-refused` with its figures kept.
   */
  function closeCharge(charge, {
    index, readAt, endedBy, stale = false,
  }) {
    const endedAt = now().toISOString();
    const close = (fields) => charges.close(charge.id, { endedAt, endedBy, ...fields });
    if (index === null) {
      close({
        endIndex: null, endIndexReadAt: null, energyDeciKwh: 0, amountCents: 0, flag: 'no-index',
      });
      return closed({ billed: false, flag: 'no-index' });
    }
    const base = { endIndex: index, endIndexReadAt: readAt };
    const kwh = energyKwh(charge.startIndex, index);
    if (kwh === null) {
      close({
        ...base, energyDeciKwh: 0, amountCents: 0, flag: 'meter-reset',
      });
      return closed({ billed: false, flag: 'meter-reset' });
    }
    const deci = deciOf(kwh);
    const cents = amountCents(kwh, charge.priceCentsPerKwh);
    const flag = stale ? 'stale-index' : null;
    if (deci < 1) {
      close({
        ...base, energyDeciKwh: 0, amountCents: 0, flag,
      });
      return closed({ billed: false, flag, readAt });
    }
    const label = T('fr').line(number(kwh, 0.1, 'fr'), eur(charge.priceCentsPerKwh, 'fr'));
    const note = stale ? ` (index relevé à ${atLabel(readAt, 'fr')})` : '';
    const sold = sellLine({
      reservationId: charge.reservationId,
      chargeId: charge.id,
      label,
      amountCents: cents,
      history: { field: 'extraSale', label: 'Recharge VE', from: null, to: `${kwhLabel(kwh, 'fr')} · ${eur(cents, 'fr')}${note}` },
      now: now(),
    });
    if (!sold.ok) {
      close({
        ...base, energyDeciKwh: deci, amountCents: cents, flag: 'sale-refused',
      });
      return closed({
        billed: false, flag: 'sale-refused', kwh, cents,
      });
    }
    close({
      ...base, energyDeciKwh: deci, amountCents: cents, flag,
    });
    const written = charges.lineOf(charge.reservationId, charge.id);
    charges.setLine(charge.id, written ? written.lineId : null, written ? written.description : null);
    return closed({
      billed: true, flag, kwh, cents, readAt, line: { label, amountCents: cents, energyKwh: kwh },
    });
  }

  /** Rule 13d — the instant a take-back starts from: the plug-in, or the current payer's own start when it is later. */
  const takeBackFrom = (session, current) => (session.startedAt > current.startedAt ? session.startedAt : current.startedAt);

  /** Rule 11 — what the change did, in one line: towards a guest, who pays now, then what the previous payer was left with. */
  function changeMessage(target, current, outcome) {
    if (target === null) return outcome.summary;
    const billedTo = `La recharge est facturée à ${stayLabel(target).guestName}`;
    if (!current || !(outcome.billed || outcome.flag)) return billedTo;
    const left = outcome.billed ? `facturé ${kwhLabel(outcome.line.energyKwh, 'fr')} · ${eur(outcome.line.amountCents, 'fr')}` : 'recharge arrêtée';
    return `${billedTo} · ${stayLabel(current.reservationId).guestName} : ${left}`;
  }

  /** Rule 13c — the take-back as the dialog offers it: its real start, named for what it is. */
  function sessionView(session, payer) {
    const since = takeBackFrom(session, { startedAt: payer.since });
    const sinceLabel = atLabel(since, 'fr');
    return {
      since,
      sinceLabel,
      fromLabel: since === session.startedAt ? `Depuis le branchement, ${sinceLabel}` : `Depuis le début de la facturation de ${payer.guestName}, ${sinceLabel}`,
      movable: session.movable,
    };
  }

  /**
   * Rules 5-7, 11, 13c-13d — who the socket bills from now on. `reservationId` null = the owner's own vehicle. `fromSession` takes the plug-in session back
   * (its start index, bounded by the moment the current payer became the payer). The close, the sale, the line and the next charge are ONE unit: a crash never
   * leaves a sold line with an open charge. → `{ ok: true, billed, line?, flag?, notes, summary, message }` or `{ ok: false, status, code, message }`.
   * Towards « Votre véhicule » it always succeeds, whatever the house says (the charge then closes with what it has: last index, or none).
   */
  function setPayer({
    reservationId = null, fromSession = false, expectedPayerId, by = null,
  }) {
    const state = socket();
    const session = charges.session();
    const current = charges.current();
    const since = session || questionSession(current);
    const target = reservationId === null || reservationId === undefined ? null : Number(reservationId);
    if ((current ? current.reservationId : null) === target) return { ok: true, billed: false, unchanged: true };
    // Rule 6a — the operator answered about the payer on their screen: another device moved it since, nothing is done.
    if (expectedPayerId !== undefined && (current ? current.reservationId : null) !== expectedPayerId) {
      return fail(409, 'EV_PAYER_CHANGED', 'Le payeur a changé entre-temps : choisir à nouveau.');
    }
    if (target !== null) {
      if (!state) return fail(409, 'EV_NOT_CONFIGURED', 'La recharge VE n’est pas réglée (Studio › Établissement › Recharge VE).');
      if (!candidates().some((c) => c.reservationId === target)) {
        return fail(409, 'EV_STAY_NOT_IN_RESIDENCE', 'Ce séjour n’est pas en cours : la prise ne peut pas lui être facturée.');
      }
    }
    if (fromSession && !(since && current && since.startIndex !== null)) return fail(409, 'EV_NO_SESSION', 'Aucune recharge en cours à reprendre.');
    if (target !== null && (state.silent || (!fromSession && !state.energy))) return fail(409, 'EV_HOUSE_SILENT', 'La maison ne répond pas : impossible de relever le compteur.');

    let at = null;
    if (fromSession) {
      at = { index: Math.max(since.startIndex, current.startIndex), readAt: takeBackFrom(since, current) };
    } else if (state && state.energy) {
      at = { index: state.energy.index, readAt: state.energy.readAt };
    }
    return charges.atomic(() => {
      let outcome = { ok: true, billed: false };
      if (current) {
        outcome = closeCharge(current, {
          index: at ? at.index : null, readAt: at ? at.readAt : null, endedBy: by, stale: Boolean(state && state.silent && !fromSession),
        });
      }
      // specs/guest-app/guest-app-ev-charge-request.md rule 20 — the rows follow the payer.
      if (fromSession) {
        charges.moveRuns({ since: at.readAt, index: at.index, reservationId: target });
      } else {
        const run = charges.openRun();
        const index = run && (at ? at.index : run.endIndex);
        if (run && energyKwh(run.startIndex, index) === 0) {
          charges.giveRun(run.id, target);
        } else if (run) {
          charges.endRun(run.id, now().toISOString(), index);
          charges.startRun({
            reservationId: target, chargerId: run.chargerId, startedAt: now().toISOString(), startIndex: index,
          });
        }
      }
      if (target !== null) {
        charges.answerRequests(target, now().toISOString());
        charges.open({
          reservationId: target,
          chargerId: state.chargerId,
          priceCentsPerKwh: state.priceCents,
          startedAt: fromSession ? at.readAt : now().toISOString(),
          startIndex: at.index,
          indexUnit: state.energy ? state.energy.unit : null,
          startedBy: by,
        });
        // The operator chose this payer while the car was already plugged: that is the notification's answer, not a charge to announce (the session
        // row is made here when the detector has not seen the plug-in yet).
        if (state.vehicle && state.vehicle !== 'disconnected') {
          if (!session) charges.startSession({ chargerId: state.chargerId, startedAt: state.vehicleReadAt || now().toISOString(), startIndex: at.index });
          charges.markPushed(now().toISOString());
        }
      }
      return { ...outcome, message: changeMessage(target, current, outcome) };
    });
  }

  /** specs/guest-app/guest-app-ev-charge-request.md rules 15-16 — the operator's answer to « pour qui ? », judged on the question they saw. Needs no reading of the socket. */
  function answerQuestion({ keep, askedAt, by = null }) {
    const current = charges.current();
    if (!current || current.askedAt !== askedAt) return fail(409, 'EV_PAYER_CHANGED', 'La question a changé entre-temps : choisir à nouveau.');
    if (keep) {
      charges.clearQuestion(current.id);
      return { ok: true, billed: false };
    }
    const index = current.askedIndex;
    return charges.atomic(() => {
      const outcome = closeCharge(current, { index, readAt: current.askedAt, endedBy: by });
      charges.moveRuns({ since: current.askedAt, index, reservationId: null });
      return { ...outcome, message: outcome.summary };
    });
  }

  /** Rules 2-2a — may this stay ask at `at`: `closed` (the price alone), `early` (before the arrival SAS), `away` (with the next moment, if any) or `open`. */
  function requestWindow(stay, at) {
    const marks = sasMarks(stay.id);
    const window = computeWindow(stay);
    if (!marks || !window || marks.departureSasDoneAt || at >= window.checkOut) return { state: 'closed' };
    if (!marks.arrivalSasDoneAt) return { state: 'early' };
    const clock = wallClock(at);
    const here = onSite(clock, scheduleOf(stay.propertyId, clock.date), stay.endDate);
    if (here.open) return { state: 'open' };
    const hhmm = here.next && `${String(Math.floor(here.next.minutes / 60)).padStart(2, '0')}:${String(here.next.minutes % 60).padStart(2, '0')}`;
    const before = here.next && wallClockToDate(here.next.date, hhmm) < window.checkOut;
    return { state: 'away', next: before ? { date: here.next.date, time: hhmm, today: clock.date } : null };
  }

  /** Rules 1-6 — what the « Recharge » page offers a stay that is not the payer: `{ state, label }`, or null for the price alone. */
  function requestView(stay, lang) {
    const w = T(lang);
    const at = now();
    const window = requestWindow(stay, at);
    if (window.state === 'closed') return null;
    const last = charges.latestRequest(stay.id);
    if (last && !last.answeredAt && at - Date.parse(last.requestedAt) < ASK_AGAIN_MS) {
      return { state: 'sent', label: w.asked(atLabel(last.requestedAt, lang)), sentAt: last.requestedAt };
    }
    if (window.state === 'open') return { state: 'open', label: w.ask };
    if (window.state === 'early') return { state: 'early', label: w.early };
    if (!window.next) return null;
    const { date, time, today } = window.next;
    let when = `${dayLabel(date, lang)} `;
    if (date === today) when = w.today;
    else if (date === addDays(today, 1)) when = w.tomorrow;
    return { state: 'away', label: w.later(when, timeLabel(time, lang)) };
  }

  /** Rules 5, 8, 10-11 — the guest's tap. `push` is set only for a new request: a second tap answers the first one. */
  function request(stay, lang = 'fr') {
    const closedRefusal = fail(409, 'EV_REQUEST_CLOSED', 'evRequestClosed');
    const current = charges.current();
    if (!config()) return closedRefusal;
    const at = now().toISOString();
    if (stay.demo) {
      return {
        ok: true, demo: true, sentAt: at, sentLabel: T(lang).asked(atLabel(at, lang)),
      };
    }
    if (current && current.reservationId === Number(stay.id)) return closedRefusal;
    const view = requestView(stay, lang);
    if (view && view.state === 'sent') return { ok: true, sentAt: view.sentAt, sentLabel: view.label };
    if (!view || view.state !== 'open') return closedRefusal;
    charges.addRequest(stay.id, at);
    const who = stayLabel(stay.id);
    return {
      ok: true,
      sentAt: at,
      sentLabel: T(lang).asked(atLabel(at, lang)),
      push: { title: `Recharge demandée — ${who.lodgingName}`, body: `${who.guestName} · ${atLabel(at, 'fr')}`, url: `/?prise-ve=1&sejour=${stay.id}` },
    };
  }

  /** Rule 9 — the requests the home's line says: unanswered, of a live stay whose window (rule 2) has not closed. */
  function pendingRequests() {
    const at = now();
    return charges.pendingRequests().flatMap(({ reservationId, requestedAt }) => {
      const stay = stayOf(reservationId);
      if (!stay || stay.kind !== 'reservation' || requestWindow(stay, at).state === 'closed') return [];
      const who = stayLabel(reservationId);
      return [{ reservationId, label: `Demandée par ${who.guestName} · ${who.lodgingName} · ${atLabel(requestedAt, 'fr')}` }];
    });
  }

  /** Rule 19 — the rows of the charges, as the dialog and the departure SAS list them. */
  function runsView(reservationId = null) {
    const day = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' });
    return charges.runs(reservationId).map((run) => {
      const hours = run.endedAt
        ? `${atLabel(run.startedAt, 'fr')} – ${atLabel(run.endedAt, 'fr')} · ${kwhLabel(energyKwh(run.startIndex, run.endIndex) || 0, 'fr')}`
        : `depuis ${atLabel(run.startedAt, 'fr')}`;
      return {
        id: run.id,
        label: `${day.format(new Date(run.startedAt))} · ${hours}`,
        who: run.reservationId === null ? OWNER : stayLabel(run.reservationId)?.guestName || 'Séjour supprimé',
      };
    });
  }

  /**
   * Rule 13 — a deleted or cancelled stay frees the socket; nothing is billed. A cancelled stay keeps its fiche: it gets a history entry with the kWh left
   * unbilled (a deleted one has no fiche to write on).
   */
  function release(reservationId, { cancelled = false } = {}) {
    const current = charges.current();
    if (!current || current.reservationId !== Number(reservationId)) return;
    const state = socket();
    const kwh = state && state.energy ? figures(current, state.energy.index).kwh : 0;
    charges.atomic(() => {
      charges.close(current.id, {
        endedAt: now().toISOString(), endIndex: current.startIndex, endIndexReadAt: null, endedBy: 'deleted', energyDeciKwh: 0, amountCents: 0, flag: null,
      });
      if (cancelled) {
        addHistory(current.reservationId, {
          field: 'extraSale', label: 'Recharge VE', from: null, to: `Recharge arrêtée à l’annulation · ${kwhLabel(kwh, 'fr')} non facturés`,
        });
      }
    });
  }

  /** Rule 4 — the payer now and its charge so far, in the operator's words. */
  function payerView(state, lang = 'fr') {
    const current = charges.current();
    if (!current) return null;
    const who = stayLabel(current.reservationId);
    const f = state && state.energy ? figures(current, state.energy.index) : { kwh: 0, cents: 0 };
    return {
      reservationId: current.reservationId,
      guestName: who.guestName,
      lodgingName: who.lodgingName,
      since: current.startedAt,
      sinceLabel: T(lang).since(atLabel(current.startedAt, lang)),
      priceLabel: T(lang).perKwh(eur(current.priceCentsPerKwh, lang)),
      energyKwh: f.kwh,
      energyLabel: kwhLabel(f.kwh, lang),
      amountCents: f.cents,
      amountLabel: eur(f.cents, lang),
    };
  }

  /** Rule 12 — the departure SAS step: the stay's charge in progress as the operator reads it, or null when the stay is not the payer. */
  function payerOf(reservationId) {
    const current = charges.current();
    if (!current || current.reservationId !== Number(reservationId)) return null;
    const view = payerView(socket());
    return view && { ...view, runs: runsView(current.reservationId) };
  }

  /** `GET /api/guest-app/ev-charging` — rules 4, 7, 13c. `session` is `evSessions.view()`; `reservationId` limits the charges' rows to a stay. */
  function operatorView(session = null, reservationId = null) {
    const state = socket();
    const current = charges.current();
    const base = {
      configured: Boolean(state),
      ownerLabel: OWNER,
      requests: pendingRequests(),
      question: current && current.askedAt ? { askedAt: current.askedAt, label: `Nouvelle recharge à ${atLabel(current.askedAt, 'fr')} : pour qui ?` } : null,
      runs: runsView(reservationId),
    };
    // The question outlives the socket: it names its payer.
    if (!state) return { ...base, candidates: [], payer: base.question ? payerView(null) : null, session: null, refusal: null };
    const payer = payerView(state);
    const silentAt = state.lastPollAt ? atLabel(state.lastPollAt, 'fr') : null;
    return {
      ...base,
      price: { cents: state.priceCents, label: T('fr').perKwh(eur(state.priceCents, 'fr')) },
      socket: {
        vehicle: state.vehicle,
        stateLabel: state.silent ? (silentAt ? `Sans nouvelle depuis ${silentAt}` : 'Sans nouvelle de la maison') : stateLabel(state, 'fr'),
        silent: state.silent,
        indexLabel: state.energy ? `${number(state.energy.index, 0.1, 'fr')} kWh` : null,
      },
      payer,
      candidates: candidates(),
      session: session && payer ? sessionView(session, payer) : null,
      refusal: state.silent ? { code: 'EV_HOUSE_SILENT', message: 'La maison ne répond pas : impossible de relever le compteur.' } : null,
    };
  }

  /**
   * `GET /public/v1/guest/ev-charging` — rules 14-16. `stay` is the guest's. A stay that is not the payer sees the price and « demandez-nous »;
   * the stay's finished charges follow, each in the state of its own line (due, paid, offered).
   */
  function guestView(stay, lang = 'fr') {
    const state = socket();
    const cfg = config();
    if (!cfg) return null;
    const w = T(lang);
    const view = {
      pricePerKwh: cfg.priceCents / 100,
      priceLabel: w.perKwh(eur(cfg.priceCents, lang)),
      request: null,
      active: null,
      past: [],
    };
    if (stay.demo || !stay.id) {
      if (stay.demo) view.request = { state: 'open', label: w.ask };
      return view;
    }
    const current = charges.current();
    const paying = Boolean(current) && current.reservationId === Number(stay.id);
    if (!paying) {
      const asked = requestView(stay, lang);
      view.request = asked && { state: asked.state, label: asked.label };
    }
    // The state of each charge is its own line's: due, paid or offered; a line deleted from the fiche is no longer listed. Unreadable → due.
    const states = lineStates(stay.id);
    view.past = charges.billedFor(stay.id).flatMap((c) => {
      const state = states === null ? 'due' : states.get(c.lineId);
      if (!state) return [];
      return [{
        endedAt: c.endedAt,
        dateLabel: atLabel(c.endedAt, lang),
        energyKwh: c.energyDeciKwh / 10,
        energyLabel: kwhLabel(c.energyDeciKwh / 10, lang),
        amountCents: c.amountCents,
        amountLabel: eur(c.amountCents, lang),
        state,
      }];
    });
    if (!paying || !state) return view;
    const index = state.energy ? state.energy.index : current.startIndex;
    const f = figures(current, index);
    view.active = {
      since: current.startedAt,
      sinceLabel: w.since(atLabel(current.startedAt, lang)),
      energyKwh: f.kwh,
      energyLabel: kwhLabel(f.kwh, lang),
      amount: f.cents / 100,
      amountLabel: eur(f.cents, lang),
      priceLabel: w.perKwh(eur(current.priceCentsPerKwh, lang)),
      state: state.vehicle,
      stateLabel: stateLabel(state, lang),
      powerKw: state.powerW === null ? null : Math.round(state.powerW / 100) / 10,
      stale: state.silent,
      readLabel: state.silent ? w.lastReadAt(atLabel(state.lastPollAt || current.startedAt, lang)) : w.readAt(atLabel(state.lastPollAt, lang)),
    };
    return view;
  }

  /** Rule 14 — the home's card under the stay card, or null. */
  function homeCard(stay, lang = 'fr') {
    const current = charges.current();
    if (!current || stay.demo || current.reservationId !== Number(stay.id)) return null;
    const state = socket();
    if (!state) return null;
    const f = figures(current, state.energy ? state.energy.index : current.startIndex);
    return { title: T(lang).cardTitle, label: `${T(lang).cardTitle} · ${kwhLabel(f.kwh, lang)} · ${eur(f.cents, lang)}` };
  }

  /** The pairs the house is asked to send while the socket is set up (rule 2), whatever the lodgings show. */
  function selection() {
    const cfg = config();
    return cfg ? Object.values(ALIASES).map((alias) => ({ equipmentId: cfg.chargerId, alias })) : [];
  }

  return {
    socket, candidates, setPayer, answerQuestion, request, release, payerOf, operatorView, guestView, homeCard, selection, current: () => charges.current(), stateLabel,
  };
}

module.exports = {
  createEvCharging, energyKwh, amountCents, indexKwh, priceCentsOf, lockedSettingRefusal, ALIASES, OWNER, HOUSE_SILENT_MS, EV_CHARGE_ACTIVE, EV_SETTING_LOCKED,
};
