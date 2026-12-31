/**
 * The plug-in session of the garage socket (specs/guest-app/guest-app-ev-charging.md rules 13a-13d): it starts when the `vehicle` reading leaves
 * `disconnected`, ends when it returns to it, and a pause inside it is the same session. GuestFlow keeps the index at its start and tells the staff
 * once, at the first `charging`, while a guest is the payer. Observed on a timer: the house sends a changed reading at most once a minute.
 * A socket that only meters (no `vehicle` reading) has its session read from its power: it starts at the first reading of 500 W or more and ends
 * after 30 minutes in a row under it, as Sowel's own metered charger does.
 */

const { parisTime } = require('./homeView');
const { questionSession } = require('./evQuestion');

const PUSH_CHANNEL = 'ev-charging';
const PUSH_URL = '/?prise-ve=1';
const METERED_END_MS = 30 * 60 * 1000;
// specs/guest-app/guest-app-ev-charge-request.md rule 18 — an interruption shorter than this is the same charge.
const SAME_CHARGE_MS = 2 * 60 * 1000;

/** Rule 13b — the words of the push: the payer's name and lodging. */
const pushOf = ({ guestName, lodgingName }) => ({
  title: 'Recharge VE démarrée',
  body: `Recharge VE démarrée · facturée à ${guestName} · ${lodgingName}`,
  url: PUSH_URL,
});

/** specs/guest-app/guest-app-ev-charge-request.md rule 15 — a charge that resumes: who is billed, and whether it is for them. */
const questionOf = ({ guestName, lodgingName }, startedAt) => ({
  title: 'Nouvelle recharge : pour qui ?',
  body: `Facturée à ${guestName} · ${lodgingName} · ${parisTime(startedAt, 'fr')}. Pour vous ?`,
  url: '/?prise-ve=reprise',
});

function createEvSessions({
  charges, socket, stayLabel, push, now = () => new Date(),
}) {
  /** Rule 18 — one row per stretch during which the car draws current. A silent house or a missing reading ends nothing: the next reading does. */
  function trackRun(state) {
    if (state && (state.silent || (state.metered && state.powerW === null))) return;
    const at = now().toISOString();
    const drawing = Boolean(state) && state.vehicle === 'charging';
    const index = state && state.energy ? state.energy.index : null;
    const payer = charges.current();
    const reservationId = payer ? payer.reservationId : null;
    const open = charges.openRun();
    if (open) {
      const sameSocket = Boolean(state) && open.chargerId === state.chargerId;
      if (drawing && sameSocket && open.reservationId === reservationId) {
        if (index !== null) charges.readRun(open.id, index);
        return;
      }
      charges.endRun(open.id, at, sameSocket ? index : null);
    }
    if (!drawing || index === null) return;
    const last = charges.lastRun();
    if (last && last.chargerId === state.chargerId && last.reservationId === reservationId && now() - Date.parse(last.endedAt) < SAME_CHARGE_MS) {
      charges.reopenRun(last.id);
      charges.readRun(last.id, index);
    } else {
      charges.startRun({
        reservationId, chargerId: state.chargerId, startedAt: at, startIndex: index,
      });
    }
  }

  /** Reads the socket once: opens, closes or pushes. → the session row, or null. */
  function observe() {
    const state = socket();
    trackRun(state);
    if (!state || (state.metered ? state.powerW === null : !state.vehicle)) return charges.session();
    let session = charges.session();
    if (session && session.chargerId !== state.chargerId) {
      charges.endSession();
      session = null;
    }
    if (state.vehicle === 'disconnected') {
      if (session) charges.endSession();
      return null;
    }
    if (state.metered && state.vehicle !== 'charging') {
      if (!session) return null;
      if (!session.idleSince) charges.markIdle(now().toISOString());
      else if (now().getTime() - Date.parse(session.idleSince) >= METERED_END_MS) charges.endSession();
      return charges.session();
    }
    if (session && session.idleSince) charges.markIdle(null);
    if (!session) {
      if (!state.energy) return null;
      charges.startSession({ chargerId: state.chargerId, startedAt: state.vehicleReadAt || now().toISOString(), startIndex: state.energy.index });
      session = charges.session();
    }
    const payer = charges.current();
    if (state.vehicle === 'charging' && payer) {
      if (!payer.firstSessionAt) charges.setFirstSession(payer.id, session.startedAt);
      if (!session.pushedAt) {
        charges.markPushed(now().toISOString());
        const resumed = Boolean(payer.firstSessionAt) && payer.firstSessionAt !== session.startedAt;
        if (resumed) charges.ask(payer.id, session.startedAt, session.startIndex);
        const who = stayLabel(payer.reservationId);
        Promise.resolve().then(() => push(resumed ? questionOf(who, session.startedAt) : pushOf(who))).catch(() => {});
      }
    }
    return charges.session();
  }

  /** Rule 13c — the session the operator may take back: there must be a guest payer and a start index to move from. */
  function view() {
    const session = charges.session() || questionSession(charges.current());
    if (!session) return null;
    return {
      startedAt: session.startedAt,
      movable: Boolean(charges.current()) && session.startIndex !== null,
    };
  }

  return { observe, view };
}

module.exports = {
  createEvSessions, pushOf, PUSH_CHANNEL, PUSH_URL, METERED_END_MS,
};
