/**
 * What the recipes of the Studio share (specs/guest-app/guest-app-estate-map.md rules 28-31, guest-app-game-library.md rules 28-30): a `.zip` holding one JSON file and its
 * media, read without ever extracting more than declared, written entry by entry, its files judged like a Studio upload.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const {
  Zip, ZipPassThrough, strFromU8, unzipSync,
} = require('fflate');
const media = require('./media');

// The archive is held once in memory and its entries are extracted one at a time.
const MAX_RECIPE_BYTES = 200 * 1024 * 1024;
const TOO_HEAVY = 'Archive trop lourde : 200 Mo au plus.';
const ENTRIES = Object.freeze({
  image: { name: /^images\/[A-Za-z0-9._-]{1,80}\.(jpg|jpeg|png|webp)$/, max: media.MAX_UPLOAD_BYTES, heavy: 'Photo trop volumineuse (10 Mo au plus).' },
  video: { name: /^videos\/[A-Za-z0-9._-]{1,80}\.(mp4|mov)$/, max: media.MAX_VIDEO_BYTES, heavy: 'Vidéo trop volumineuse (100 Mo au plus).' },
});

/** The archive's JSON, its declared entries and a one-at-a-time reader, or `{ error }`, the sentence that says why it is not a recipe. */
function openArchive(buffer, { jsonName, maxJsonBytes, kinds }) {
  if (buffer.length > MAX_RECIPE_BYTES) return { error: TOO_HEAVY };
  const sizes = new Map();
  let declared = 0;
  try {
    // Only the recipe's own names are considered, their declared sizes read before anything is extracted.
    unzipSync(buffer, {
      filter: (file) => {
        if (file.name === jsonName || kinds.some((kind) => ENTRIES[kind].name.test(file.name))) {
          sizes.set(file.name, file.originalSize);
          declared += file.originalSize;
        }
        return false;
      },
    });
    if (declared > MAX_RECIPE_BYTES) return { error: TOO_HEAVY };
    const read = (name) => unzipSync(buffer, { filter: (file) => file.name === name })[name];
    if (!sizes.has(jsonName) || sizes.get(jsonName) > maxJsonBytes) return { error: `Cette archive ne contient pas de ${jsonName} lisible.` };
    return { json: JSON.parse(strFromU8(read(jsonName))), sizes, read };
  } catch {
    return { error: `Ce fichier n’est pas une recette : une archive .zip avec un ${jsonName} valide est attendue.` };
  }
}

/** An entry's bytes; a damaged one is refused like an unreadable file. */
const bytesOf = (read, file) => {
  try {
    return read(file);
  } catch {
    throw new media.MediaError('Fichier abîmé dans l’archive.');
  }
};

/** Writes each referenced file (`{ file, kind }`) under the uploads, judged like a Studio upload. → `{ staged, errors, discard }`. */
async function stage(refs, read, uploadsDir) {
  const staged = [];
  const errors = [];
  const discard = () => staged.filter(Boolean).forEach((s) => media.removeFiles(uploadsDir, s.path));
  for (const { file, kind } of refs) {
    try {
      if (kind === 'video') {
        const temp = path.join(media.uploadFolder(uploadsDir), `tmp-${crypto.randomBytes(12).toString('hex')}.upload`);
        try {
          fs.writeFileSync(temp, bytesOf(read, file));
          staged.push({ kind, ...media.storeVideo(temp, uploadsDir) });
        } finally {
          fs.rmSync(temp, { force: true });
        }
      } else {
        staged.push({ kind, ...await media.storeImage(Buffer.from(bytesOf(read, file)), uploadsDir) }); // eslint-disable-line no-await-in-loop
      }
    } catch (error) {
      if (!(error instanceof media.MediaError)) {
        discard();
        throw error;
      }
      staged.push(null);
      errors.push({ field: file, message: `${file} : ${error.message}` });
    }
  }
  return { staged, errors, discard };
}

/** The archive written to `sink` entry by entry, stored (photos and videos are already compressed). */
async function writeZip(files, sink) {
  const zip = new Zip((error, chunk, final) => {
    if (error) throw error;
    sink.write(chunk);
    if (final) sink.end();
  });
  for (const { name, read } of files) {
    if (sink.destroyed) return;
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(read(), true);
    // One file in memory at a time: the next waits until this one has left, or the reader has.
    if (sink.writableNeedDrain) {
      await new Promise((resolve) => { // eslint-disable-line no-await-in-loop
        const done = () => { sink.off('drain', done); sink.off('close', done); resolve(); };
        sink.on('drain', done);
        sink.on('close', done);
      });
    }
  }
  zip.end();
}

/** Middleware — the one archive of an import, on disk while it is read; `key` names the field of a refusal. */
function receiveArchive(uploadsDir, key = 'field') {
  const archive = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, media.uploadFolder(uploadsDir())),
      filename: (req, file, cb) => cb(null, `tmp-${crypto.randomBytes(12).toString('hex')}.upload`),
    }),
    limits: { fileSize: MAX_RECIPE_BYTES, files: 1, fields: 0 },
  }).single('file');
  return (req, res, next) => archive(req, res, (error) => {
    if (!error) return next();
    return res.status(422).json({ errors: [{ [key]: 'archive', message: error.code === 'LIMIT_FILE_SIZE' ? TOO_HEAVY : 'Une seule archive à la fois.' }] });
  });
}

module.exports = {
  ENTRIES, MAX_RECIPE_BYTES, TOO_HEAVY, openArchive, receiveArchive, stage, writeZip,
};
