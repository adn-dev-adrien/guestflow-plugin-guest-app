/**
 * `games` — the library of the Studio (specs/guest-app/guest-app-game-library.md rules 25-27). The value is the whole list in its order, saved with the screen, all or
 * nothing; a refusal is reported at `<field>.<index>.<name>`. `upload` fills the media library.
 */

const { KINDS, LIMITS } = require('../../games');
const { uploadOp } = require('./media');

const KIND_LABELS = Object.freeze({
  board: 'Jeu de société', outdoor: 'Jeu d’extérieur', digital: 'Sur téléphone', escape: 'Escape game',
});

module.exports = {
  type: 'games',
  saveable: true,
  read: (def, frame) => frame.deps.controllers.games.studioValue(),
  props: () => ({
    kinds: KINDS.map((key) => ({ key, label: KIND_LABELS[key] })),
    importUrl: '/api/guest-app/games/import',
    exportUrl: '/api/guest-app/games/recipe',
    limits: { photos: LIMITS.photos, copies: LIMITS.copies, price: LIMITS.price },
  }),
  validate(def, value, frame, path) {
    const checked = frame.deps.controllers.games.studioCheck(value);
    if (!checked.errors) return { value: checked.games };
    return { errors: Object.fromEntries(Object.entries(checked.errors).map(([at, message]) => [at ? `${path}.${at}` : path, message])) };
  },
  write: (def, value, frame) => frame.deps.controllers.games.studioSave(value),
  ops: { upload: uploadOp },
};
