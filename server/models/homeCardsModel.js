/**
 * `guest_home_cards` — the first instant the app showed each card of a stay's home (specs/guest-app/guest-app-prepare-stay.md rules 15, 18).
 */

function createHomeCardsModel(db) {
  const forget = (reservationId) => db.prepare('DELETE FROM guest_home_cards WHERE reservationId = ?').run(Number(reservationId)).changes;

  /** `keys` (the cards shown now, in the default order) → the same, newest first; a new one is stamped `now`, a gone one forgotten. */
  function order(reservationId, keys, now) {
    const id = Number(reservationId);
    const seen = new Map(db.prepare('SELECT cardKey, firstShownAt FROM guest_home_cards WHERE reservationId = ?').all(id)
      .map((row) => [row.cardKey, row.firstShownAt]));
    const added = keys.filter((key) => !seen.has(key));
    const gone = [...seen.keys()].filter((key) => !keys.includes(key));
    added.forEach((key) => seen.set(key, now.toISOString()));
    if (added.length || gone.length) {
      db.transaction(() => {
        const insert = db.prepare('INSERT OR IGNORE INTO guest_home_cards (reservationId, cardKey, firstShownAt) VALUES (?, ?, ?)');
        const remove = db.prepare('DELETE FROM guest_home_cards WHERE reservationId = ? AND cardKey = ?');
        added.forEach((key) => insert.run(id, key, seen.get(key)));
        gone.forEach((key) => remove.run(id, key));
      })();
    }
    // A stable sort: cards first shown together keep the default order (rule 16).
    return [...keys].sort((a, b) => seen.get(b).localeCompare(seen.get(a)));
  }

  return { forget, order };
}

module.exports = createHomeCardsModel;
