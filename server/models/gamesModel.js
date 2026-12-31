/**
 * `guest_games` and `guest_game_loans` (specs/guest-app/guest-app-game-library.md §5). A factory: the plugin builds it on `ctx.db`, tests on an in-memory database.
 */

const fromRow = (row) => (row ? {
  ...row, name: JSON.parse(row.name), body: JSON.parse(row.body), mediaIds: JSON.parse(row.mediaIds), published: Number(row.published) === 1,
} : null);

const COLUMNS = Object.freeze(['name', 'body', 'mediaIds', 'kind', 'minAge', 'maxAge', 'minPlayers', 'maxPlayers', 'duration', 'copies', 'url', 'priceCents', 'replacementCents']);
const valuesOf = (game) => COLUMNS.map((c) => (['name', 'body', 'mediaIds'].includes(c) ? JSON.stringify(game[c]) : game[c]));

const LOAN_COLUMNS = Object.freeze(['gameId', 'reservationId', 'status', 'reservedAt', 'outAt', 'missingAt', 'closedAt', 'orderId', 'billing', 'saleRef', 'replacementRef', 'lastGesture']);

function createGamesModel(db) {
  const get = (id) => fromRow(db.prepare('SELECT * FROM guest_games WHERE id = ?').get(Number(id)));
  const all = () => db.prepare('SELECT * FROM guest_games ORDER BY sortOrder, id').all().map(fromRow);
  const loan = (id) => db.prepare('SELECT * FROM guest_game_loans WHERE id = ?').get(Number(id)) || null;

  return {
    all,
    get,
    loan,
    published: () => all().filter((g) => g.published),
    countPublished: () => db.prepare('SELECT COUNT(*) AS n FROM guest_games WHERE published = 1').get().n,

    /** A new game is a draft, after the last one. */
    insert(game, { now }) {
      const at = now.toISOString();
      const { lastInsertRowid } = db.prepare(`INSERT INTO guest_games (${COLUMNS.join(', ')}, sortOrder, createdAt, updatedAt)
        VALUES (${COLUMNS.map(() => '?').join(', ')}, (SELECT COALESCE(MAX(sortOrder) + 1, 0) FROM guest_games), ?, ?)`).run(...valuesOf(game), at, at);
      return get(lastInsertRowid);
    },

    update(id, game, { now }) {
      db.prepare(`UPDATE guest_games SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`).run(...valuesOf(game), now.toISOString(), Number(id));
      return get(id);
    },

    setPublished(id, value) {
      db.prepare('UPDATE guest_games SET published = ? WHERE id = ?').run(value ? 1 : 0, Number(id));
      return get(id);
    },

    /** « Retirer du stock »: one copy fewer; a game left with neither a copy nor an address goes offline. */
    removeCopy(id) {
      db.prepare('UPDATE guest_games SET copies = MAX(copies - 1, 0) WHERE id = ?').run(Number(id));
      db.prepare('UPDATE guest_games SET published = 0 WHERE id = ? AND copies = 0 AND url IS NULL').run(Number(id));
    },

    setOrder(ids) {
      const write = db.prepare('UPDATE guest_games SET sortOrder = ? WHERE id = ?');
      db.transaction(() => ids.forEach((id, order) => write.run(order, id)))();
    },

    remove: (id) => db.prepare('DELETE FROM guest_games WHERE id = ?').run(Number(id)).changes > 0,

    /** Every loan not closed; which of them still hold a copy is judged on read (rule 11). */
    openLoans: () => db.prepare("SELECT * FROM guest_game_loans WHERE status IN ('reserved', 'out') ORDER BY id").all(),
    loansOfStay: (reservationId) => db.prepare('SELECT * FROM guest_game_loans WHERE reservationId = ? ORDER BY id').all(Number(reservationId)),

    insertLoan(fields) {
      const { lastInsertRowid } = db.prepare(`INSERT INTO guest_game_loans (${LOAN_COLUMNS.join(', ')}) VALUES (${LOAN_COLUMNS.map(() => '?').join(', ')})`)
        .run(...LOAN_COLUMNS.map((c) => fields[c] ?? null));
      return loan(lastInsertRowid);
    },

    updateLoan(id, fields) {
      const keys = Object.keys(fields).filter((k) => LOAN_COLUMNS.includes(k));
      db.prepare(`UPDATE guest_game_loans SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), Number(id));
      return loan(id);
    },

    /** Rule 37 — an order cancelled: its reservations go with it, and nothing of it counts as paid any more. */
    releaseOrder(orderId, at) {
      db.prepare(`UPDATE guest_game_loans SET status = CASE WHEN status = 'reserved' THEN 'cancelled' ELSE status END,
        closedAt = CASE WHEN status = 'reserved' THEN ? ELSE closedAt END, billing = NULL, orderId = NULL, saleRef = NULL WHERE orderId = ?`).run(at.toISOString(), Number(orderId));
    },

    /** Rule 21 — a stay gone releases its reservations; its loans stay open. */
    releaseStay(reservationId, at) {
      db.prepare("UPDATE guest_game_loans SET status = 'cancelled', closedAt = ? WHERE reservationId = ? AND status = 'reserved'").run(at.toISOString(), Number(reservationId));
    },

    /** The stored custom line a game's sale wrote, found by the seller's key (`fulfilmentRef`). */
    lineOf: (reservationId, ref) => db.prepare('SELECT lineId FROM read_reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ? ORDER BY id DESC')
      .get(Number(reservationId), String(ref)) || null,

    waitsHandOver: (orderId) => Boolean(db.prepare("SELECT 1 FROM guest_game_loans WHERE orderId = ? AND status = 'reserved'").get(Number(orderId))),
  };
}

module.exports = createGamesModel;
