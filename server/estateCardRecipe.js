/**
 * A card as a recipe (specs/guest-app/guest-app-estate-map.md rules 28-31, format in docs/estate-map-card-recipe.md): a `.zip`
 * holding `card.json`, `images/` and `videos/`. In `card.json` every media key of the stored shape (`cover`, `mediaId`, `mediaIds`,
 * `beforeId`, `afterId`, `posterId`) holds a file of the archive. An import is all-or-nothing and always lands as a draft.
 */

const fs = require('fs');
const path = require('path');
const { strToU8 } = require('fflate');
const { validateCard } = require('./estateCards');
const {
  ENTRIES, MAX_RECIPE_BYTES, TOO_HEAVY, openArchive: openZip, stage, writeZip,
} = require('./recipeArchive');

const FORMAT = 'estate-map-card';
const VERSION = 1;
const MAX_JSON_BYTES = 200 * 1024;

const CARD_KEYS = new Set(['title', 'teaser', 'cover', 'position', 'view', 'fromArrival', 'blocks']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A copy of a card's block data with every media value replaced by `fn(value, kind)`. Tolerates any shape: the rules judge it after. */
function mapMedia(type, data, fn) {
  if (!isObject(data)) return data;
  const at = (object, key, kind = 'image') => (object[key] === undefined ? object : { ...object, [key]: fn(object[key], kind) });
  const each = (key, change) => (Array.isArray(data[key]) ? { ...data, [key]: data[key].map((item) => (isObject(item) ? change(item) : item)) } : data);
  if (type === 'image') return at(data, 'mediaId');
  if (type === 'gallery' || type === 'portraits') return each('items', (item) => at(item, 'mediaId'));
  if (type === 'timeline') return each('steps', (step) => (Array.isArray(step.mediaIds) ? { ...step, mediaIds: step.mediaIds.map((v) => fn(v, 'image')) } : step));
  if (type === 'beforeAfter') return at(at(data, 'beforeId'), 'afterId');
  if (type === 'video') return at(at(data, 'mediaId', 'video'), 'posterId');
  return data;
}

/** The archive's content, or the sentence that says why it is not a card's recipe. */
function openArchive(buffer) {
  const opened = openZip(buffer, { jsonName: 'card.json', maxJsonBytes: MAX_JSON_BYTES, kinds: ['image', 'video'] });
  if (opened.error) return opened;
  const { json: recipe, sizes, read } = opened;
  if (!isObject(recipe) || recipe.format !== FORMAT || recipe.version !== VERSION || !isObject(recipe.card)) {
    return { error: `card.json n’est pas une recette de fiche (format « ${FORMAT} », version ${VERSION}).` };
  }
  return { card: recipe.card, sizes, read };
}

function createEstateCardRecipe({
  cards, mediaModel, uploadsDir, estate, transaction, now,
}) {
  /** The recipe's file names turned into placeholder ids the card rules can judge, with every bad reference reported at its field. */
  function inputFrom(card, sizes) {
    const errors = [];
    const refs = [];
    const idOf = (field) => (file, kind) => {
      const entry = ENTRIES[kind];
      if (typeof file !== 'string' || !entry.name.test(file) || !sizes.has(file)) {
        errors.push({ field, message: `${kind === 'video' ? 'Vidéo' : 'Photo'} introuvable dans l’archive : ${String(file).slice(0, 100)}` });
        return 1;
      }
      if (sizes.get(file) > entry.max) errors.push({ field, message: `${file} : ${entry.heavy}` });
      const found = refs.findIndex((ref) => ref.file === file);
      return (found === -1 ? refs.push({ file, kind }) - 1 : found) + 1;
    };
    const {
      cover, position, blocks, ...rest
    } = card;
    Object.keys(card).filter((key) => !CARD_KEYS.has(key)).forEach((key) => errors.push({ field: key.slice(0, 100), message: 'Champ inconnu.' }));
    if (position !== undefined && position !== null && !isObject(position)) errors.push({ field: 'position', message: 'La position s’écrit { "lat": …, "lng": … }.' });
    const input = {
      ...rest,
      ...(cover === undefined || cover === null ? {} : { coverMediaId: idOf('cover')(cover, 'image') }),
      ...(isObject(position) ? { lat: position.lat, lng: position.lng } : {}),
      blocks: Array.isArray(blocks)
        ? blocks.map((b, i) => (isObject(b) ? { type: b.type, data: mapMedia(b.type, b.data, idOf(`blocks[${i}]`)) } : b))
        : blocks,
    };
    return { input, refs, errors };
  }

  /** `buffer` → `{ ok: true, card }` (a draft) or `{ ok: false, errors }`; nothing is kept unless every field passes. */
  async function importArchive(buffer) {
    const opened = openArchive(buffer);
    if (opened.error) return { ok: false, errors: [{ field: 'archive', message: opened.error }] };
    const { input, refs, errors } = inputFrom(opened.card, opened.sizes);
    const checked = validateCard(input, { estate: estate() });
    const refused = [...errors, ...(checked.errors || [])];
    if (refused.length) return { ok: false, errors: refused };
    const { staged, errors: unreadable, discard } = await stage(refs, opened.read, uploadsDir());
    if (unreadable.length) {
      discard();
      return { ok: false, errors: unreadable };
    }
    try {
      const card = transaction(() => {
        const ids = [];
        const add = (index, extra = {}) => { ids[index] = mediaModel().create({ ...staged[index], ...extra, at: now() }).id; };
        staged.forEach((s, i) => { if (s.kind === 'image') add(i); });
        const real = (placeholder) => ids[placeholder - 1];
        // A video's library poster is the one its block names.
        const posterOf = new Map(checked.card.blocks.filter((b) => b.type === 'video').map((b) => [b.data.mediaId, b.data.posterId]));
        staged.forEach((s, i) => {
          if (s.kind === 'video') add(i, { posterMediaId: posterOf.get(i + 1) ? real(posterOf.get(i + 1)) : null });
        });
        const { coverMediaId } = checked.card;
        return cards().insert({
          ...checked.card,
          coverMediaId: coverMediaId ? real(coverMediaId) : null,
          blocks: checked.card.blocks.map((b) => ({ type: b.type, data: mapMedia(b.type, b.data, real) })),
        }, { now: now() });
      });
      return { ok: true, card };
    } catch (error) {
      discard();
      throw error;
    }
  }

  /** → `{ filename, files: [{ name, read() }] }`: the card and the files it shows, a deleted one left out. */
  function exportCard(card) {
    const files = new Map();
    const nameOf = (id, kind) => {
      const found = mediaModel().get(id);
      if (!found || found.kind !== kind) return undefined;
      const name = `${kind}s/media-${found.id}${path.extname(found.path)}`;
      files.set(name, () => fs.readFileSync(path.join(uploadsDir(), found.path)));
      return name;
    };
    const blocks = card.blocks.map((block) => {
      const poster = block.type === 'video' && !block.data.posterId ? (mediaModel().get(block.data.mediaId) || {}).posterMediaId : null;
      return { type: block.type, data: mapMedia(block.type, poster ? { ...block.data, posterId: poster } : block.data, nameOf) };
    });
    const recipe = {
      format: FORMAT,
      version: VERSION,
      card: {
        title: card.title,
        ...(card.teaser ? { teaser: card.teaser } : {}),
        ...(card.coverMediaId ? { cover: nameOf(card.coverMediaId, 'image') } : {}),
        ...(card.lat === null ? {} : { position: { lat: card.lat, lng: card.lng } }),
        view: { zoom: card.zoom, bearing: card.bearing, pitch: card.pitch },
        fromArrival: card.fromArrival,
        blocks,
      },
    };
    const json = strToU8(`${JSON.stringify(recipe, null, 2)}\n`);
    return {
      filename: `fiche-${card.id}.zip`,
      files: [{ name: 'card.json', read: () => json }, ...[...files].map(([name, read]) => ({ name, read }))],
    };
  }

  return { exportCard, importArchive };
}

module.exports = {
  createEstateCardRecipe, writeZip, mapMedia, FORMAT, VERSION, MAX_RECIPE_BYTES, MAX_JSON_BYTES, TOO_HEAVY,
};
