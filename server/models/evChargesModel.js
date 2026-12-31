/**
 * The garage socket's charges and its plug-in session (specs/guest-app/guest-app-ev-charging.md §5). SQL only: the rules are `evCharging.js`'s.
 * One charge is open at a time (`endedAt IS NULL`, enforced by a partial unique index); the session is one row, `id = 1`.
 */

const parse = (row) => (row ? { ...row } : null);

function createEvChargesModel(db) {
  return {
    /** Runs `fn` as one unit: it nests as a savepoint inside the stay sale's own transaction, and a throw undoes both. */
    atomic(fn) {
      return db.transaction(fn)();
    },

    current() {
      return parse(db.prepare('SELECT * FROM guest_ev_charges WHERE endedAt IS NULL').get());
    },

    byId(id) {
      return parse(db.prepare('SELECT * FROM guest_ev_charges WHERE id = ?').get(Number(id)));
    },

    open({
      reservationId, chargerId, priceCentsPerKwh, startedAt, startIndex, indexUnit = null, startedBy = null,
    }) {
      const id = db.prepare(`
        INSERT INTO guest_ev_charges (reservationId, chargerId, priceCentsPerKwh, startedAt, startIndex, indexUnit, startedBy)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(Number(reservationId), chargerId, priceCentsPerKwh, startedAt, startIndex, indexUnit, startedBy == null ? null : String(startedBy)).lastInsertRowid;
      return this.byId(Number(id));
    },

    close(id, {
      endedAt, endIndex, endIndexReadAt, endedBy, energyDeciKwh, amountCents, flag = null,
    }) {
      db.prepare(`
        UPDATE guest_ev_charges SET endedAt = ?, endIndex = ?, endIndexReadAt = ?, endedBy = ?, energyDeciKwh = ?, amountCents = ?, flag = ?
        WHERE id = ? AND endedAt IS NULL
      `).run(endedAt, endIndex, endIndexReadAt, endedBy == null ? null : String(endedBy), energyDeciKwh, amountCents, flag, Number(id));
    },

    setLine(id, lineId, lineLabel) {
      db.prepare('UPDATE guest_ev_charges SET lineId = ?, lineLabel = ? WHERE id = ?').run(lineId, lineLabel, Number(id));
    },

    /** The stay's finished charges that billed something, newest first. */
    billedFor(reservationId) {
      return db.prepare(`
        SELECT * FROM guest_ev_charges WHERE reservationId = ? AND endedAt IS NOT NULL AND lineId IS NOT NULL ORDER BY endedAt DESC, id DESC
      `).all(Number(reservationId));
    },

    /** The stored custom line a charge was written as, found by the seller's key (`fulfilmentRef`). */
    lineOf(reservationId, chargeId) {
      return db.prepare('SELECT lineId, description FROM read_reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ? ORDER BY id DESC')
        .get(Number(reservationId), `ev-charge:${Number(chargeId)}`) || null;
    },

    setFirstSession(id, startedAt) {
      db.prepare('UPDATE guest_ev_charges SET firstSessionAt = ? WHERE id = ?').run(startedAt, Number(id));
    },

    /** The question « pour qui ? » of a resumed charge: the session's start and the index held then; a further one replaces it. */
    ask(id, askedAt, askedIndex) {
      db.prepare('UPDATE guest_ev_charges SET askedAt = ?, askedIndex = ? WHERE id = ?').run(askedAt, askedIndex, Number(id));
    },

    clearQuestion(id) {
      db.prepare('UPDATE guest_ev_charges SET askedAt = NULL, askedIndex = NULL WHERE id = ?').run(Number(id));
    },

    latestRequest(reservationId) {
      return parse(db.prepare('SELECT * FROM guest_ev_requests WHERE reservationId = ? ORDER BY id DESC LIMIT 1').get(Number(reservationId)));
    },

    addRequest(reservationId, requestedAt) {
      db.prepare('INSERT INTO guest_ev_requests (reservationId, requestedAt) VALUES (?, ?)').run(Number(reservationId), requestedAt);
    },

    answerRequests(reservationId, answeredAt) {
      db.prepare('UPDATE guest_ev_requests SET answeredAt = ? WHERE reservationId = ? AND answeredAt IS NULL').run(answeredAt, Number(reservationId));
    },

    /** The stays still waiting, each with its last request, newest first. */
    pendingRequests() {
      return db.prepare('SELECT reservationId, MAX(requestedAt) AS requestedAt FROM guest_ev_requests WHERE answeredAt IS NULL GROUP BY reservationId ORDER BY requestedAt DESC').all();
    },

    openRun() {
      return parse(db.prepare('SELECT * FROM guest_ev_runs WHERE endedAt IS NULL').get());
    },

    lastRun() {
      return parse(db.prepare('SELECT * FROM guest_ev_runs ORDER BY id DESC LIMIT 1').get());
    },

    startRun({
      reservationId, chargerId, startedAt, startIndex, endedAt = null, endIndex = startIndex,
    }) {
      db.prepare('INSERT INTO guest_ev_runs (reservationId, chargerId, startedAt, startIndex, endedAt, endIndex) VALUES (?, ?, ?, ?, ?, ?)')
        .run(reservationId, chargerId, startedAt, startIndex, endedAt, endIndex);
    },

    /** `endIndex` of a running row is its last reading, so that a row can end without one. */
    readRun(id, endIndex) {
      db.prepare('UPDATE guest_ev_runs SET endIndex = ? WHERE id = ?').run(endIndex, Number(id));
    },

    endRun(id, endedAt, endIndex = null) {
      db.prepare('UPDATE guest_ev_runs SET endedAt = ?, endIndex = COALESCE(?, endIndex) WHERE id = ?').run(endedAt, endIndex, Number(id));
    },

    giveRun(id, reservationId) {
      db.prepare('UPDATE guest_ev_runs SET reservationId = ? WHERE id = ?').run(reservationId, Number(id));
    },

    reopenRun(id) {
      db.prepare('UPDATE guest_ev_runs SET endedAt = NULL WHERE id = ?').run(Number(id));
    },

    /** Everything drawn since `index` (read at `since`) goes to `reservationId`; a row straddling it is split there. */
    moveRuns({ since, index, reservationId }) {
      const at = new Date(since).toISOString();
      db.prepare('UPDATE guest_ev_runs SET reservationId = ? WHERE startIndex >= ? AND (endedAt IS NULL OR endedAt >= ?)').run(reservationId, index, at);
      db.prepare('SELECT * FROM guest_ev_runs WHERE startIndex < ? AND endIndex > ? AND (endedAt IS NULL OR endedAt > ?)').all(index, index, at).forEach((run) => {
        this.endRun(run.id, at, index);
        this.startRun({
          ...run, reservationId, startedAt: at, startIndex: index,
        });
      });
    },

    /** A stay's rows, all of them; else the 20 latest of every payer. Newest first. */
    runs(reservationId = null) {
      return reservationId === null
        ? db.prepare('SELECT * FROM guest_ev_runs ORDER BY startedAt DESC, id DESC LIMIT 20').all()
        : db.prepare('SELECT * FROM guest_ev_runs WHERE reservationId = ? ORDER BY startedAt DESC, id DESC').all(Number(reservationId));
    },

    session() {
      return parse(db.prepare('SELECT * FROM guest_ev_session WHERE id = 1').get());
    },

    startSession({ chargerId, startedAt, startIndex }) {
      db.prepare('INSERT OR REPLACE INTO guest_ev_session (id, chargerId, startedAt, startIndex, pushedAt) VALUES (1, ?, ?, ?, NULL)')
        .run(chargerId, startedAt, startIndex);
    },

    markPushed(at) {
      db.prepare('UPDATE guest_ev_session SET pushedAt = ? WHERE id = 1').run(at);
    },

    markIdle(at) {
      db.prepare('UPDATE guest_ev_session SET idleSince = ? WHERE id = 1').run(at);
    },

    endSession() {
      db.prepare('DELETE FROM guest_ev_session WHERE id = 1').run();
    },
  };
}

module.exports = createEvChargesModel;
