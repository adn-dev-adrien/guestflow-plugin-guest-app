/**
 * The library as a recipe (specs/guest-app/guest-app-game-library.md rules 28-30): a `.zip` holding `games.json` and `images/`. An import is all-or-nothing, always lands
 * as drafts and never replaces a game.
 */

const fs = require('fs');
const path = require('path');
const { strToU8 } = require('fflate');
const { validateGame } = require('./games');
const { ENTRIES, openArchive, stage } = require('./recipeArchive');

const FORMAT = 'game-library';
const VERSION = 1;
const MAX_GAMES = 50;
const MAX_JSON_BYTES = 1024 * 1024;
const RECIPE_KEYS = Object.freeze(['name', 'presentation', 'kind', 'ages', 'players', 'duration', 'copies', 'url', 'price', 'replacementPrice', 'photos']);
// Where a refusal of the stored shape shows in the recipe.
const RECIPE_FIELD = Object.freeze({
  body: 'presentation', minAge: 'ages', maxAge: 'ages', minPlayers: 'players', maxPlayers: 'players', mediaIds: 'photos',
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nameKey = (name) => String((name && name.fr) || '').trim().toLocaleLowerCase('fr');

function createGameRecipe({
  games, mediaModel, uploadsDir, transaction, now,
}) {
  /** One game of the recipe → the stored input, its photos as placeholder ids into `refs`. */
  function inputFrom(entry, at, sizes, refs, errors) {
    const refuse = (field, message) => errors.push({ field: field ? `${at}.${field}` : at, message });
    if (!isObject(entry)) { refuse(null, 'Jeu invalide.'); return null; }
    Object.keys(entry).filter((key) => !RECIPE_KEYS.includes(key)).forEach((key) => refuse(key.slice(0, 100), 'Champ inconnu.'));
    const photos = entry.photos ?? [];
    if (!Array.isArray(photos)) { refuse('photos', 'Une liste de photos est attendue.'); return null; }
    const mediaIds = photos.slice(0, 11).map((file) => {
      if (typeof file !== 'string' || !ENTRIES.image.name.test(file) || !sizes.has(file)) {
        refuse('photos', `Photo introuvable dans l’archive : ${String(file).slice(0, 100)}`);
      } else if (sizes.get(file) > ENTRIES.image.max) refuse('photos', `${file} : ${ENTRIES.image.heavy}`);
      const found = refs.findIndex((ref) => ref.file === file);
      return (found === -1 ? refs.push({ file, kind: 'image' }) - 1 : found) + 1;
    });
    const ages = isObject(entry.ages) ? entry.ages : {};
    const players = isObject(entry.players) ? entry.players : {};
    return {
      name: entry.name,
      body: entry.presentation,
      kind: entry.kind,
      minAge: ages.min,
      maxAge: ages.max,
      minPlayers: players.min,
      maxPlayers: players.max,
      duration: entry.duration,
      copies: entry.copies ?? 0,
      url: entry.url,
      price: entry.price,
      replacementPrice: entry.replacementPrice,
      mediaIds,
    };
  }

  /** `buffer` → `{ ok: true, games }` (drafts) or `{ ok: false, errors }`; nothing is kept unless every field passes. */
  async function importArchive(buffer) {
    const archive = (message) => ({ ok: false, errors: [{ field: 'archive', message }] });
    const opened = openArchive(buffer, { jsonName: 'games.json', maxJsonBytes: MAX_JSON_BYTES, kinds: ['image'] });
    if (opened.error) return archive(opened.error);
    const { json, sizes, read } = opened;
    if (!isObject(json) || json.format !== FORMAT || json.version !== VERSION || !Array.isArray(json.games)) {
      return archive(`games.json n’est pas une recette de jeux (format « ${FORMAT} », version ${VERSION}).`);
    }
    if (!json.games.length || json.games.length > MAX_GAMES) return archive(`De 1 à ${MAX_GAMES} jeux par archive.`);

    const errors = [];
    const refs = [];
    const names = new Set(games().all().map((g) => nameKey(g.name)));
    const checked = json.games.map((entry, index) => {
      const at = `games[${index}]`;
      const input = inputFrom(entry, at, sizes, refs, errors);
      if (!input) return null;
      const verdict = validateGame(input);
      (verdict.errors || []).forEach(({ field, message }) => errors.push({ field: `${at}.${RECIPE_FIELD[field] || field}`, message }));
      if (!verdict.game) return null;
      const key = nameKey(verdict.game.name);
      if (names.has(key)) errors.push({ field: `${at}.name`, message: 'Un jeu porte déjà ce nom.' });
      names.add(key);
      return verdict.game;
    });
    if (errors.length) return { ok: false, errors };

    const { staged, errors: unreadable, discard } = await stage(refs, read, uploadsDir());
    if (unreadable.length) {
      discard();
      return { ok: false, errors: unreadable };
    }
    try {
      return {
        ok: true,
        games: transaction(() => {
          const ids = staged.map((s) => mediaModel().create({ ...s, at: now() }).id);
          return checked.map((game) => games().insert({ ...game, mediaIds: game.mediaIds.map((n) => ids[n - 1]) }, { now: now() }));
        }),
      };
    } catch (error) {
      discard();
      throw error;
    }
  }

  /** → `{ filename, files: [{ name, read() }] }`: the library and the photos it shows, a deleted one left out. */
  function exportLibrary() {
    const files = new Map();
    const nameOf = (id) => {
      const found = mediaModel().get(id);
      if (!found || found.kind !== 'image') return null;
      const name = `images/media-${found.id}${path.extname(found.path)}`;
      files.set(name, () => fs.readFileSync(path.join(uploadsDir(), found.path)));
      return name;
    };
    const recipe = {
      format: FORMAT,
      version: VERSION,
      games: games().all().map((g) => ({
        name: g.name,
        ...(g.body ? { presentation: g.body } : {}),
        kind: g.kind,
        ages: { min: g.minAge, ...(g.maxAge === null ? {} : { max: g.maxAge }) },
        players: { min: g.minPlayers, max: g.maxPlayers },
        ...(g.duration ? { duration: g.duration } : {}),
        copies: g.copies,
        ...(g.url ? { url: g.url } : {}),
        ...(g.priceCents ? { price: g.priceCents / 100 } : {}),
        ...(g.replacementCents ? { replacementPrice: g.replacementCents / 100 } : {}),
        photos: g.mediaIds.map(nameOf).filter(Boolean),
      })),
    };
    const json = strToU8(`${JSON.stringify(recipe, null, 2)}\n`);
    return { filename: 'ludotheque.zip', files: [{ name: 'games.json', read: () => json }, ...[...files].map(([name, read]) => ({ name, read }))] };
  }

  return { exportLibrary, importArchive };
}

module.exports = {
  createGameRecipe, FORMAT, VERSION, MAX_GAMES,
};
