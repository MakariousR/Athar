// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const fs = require('fs');
const path = require('path');

/**
 * Write via temp file + rename so a crash or power loss mid-write can't leave
 * a half-written (unparseable) store behind — the old file stays intact until
 * the new one is completely on disk.
 */
function atomicWrite(filePath, data) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, data, typeof data === 'string' ? 'utf-8' : undefined);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    // Last resort (e.g. Windows refusing the rename while antivirus holds the
    // target open): a direct write is still better than losing the data.
    fs.writeFileSync(filePath, data, typeof data === 'string' ? 'utf-8' : undefined);
  }
}

// ─── JSON stores that must never be lost (chats, imported history) ───────────
//
// A store that fails to parse must not be treated as empty: the next save
// would write the empty state over everything (one damaged sessions.json
// used to delete every chat). So each save keeps the previous version as
// <file>.bak, and a file that doesn't parse is set aside — never overwritten —
// and the backup is used instead. At worst the last change is lost.
// The backup copy costs ~6 ms per save even for a 5 MB chat file (measured).

/**
 * atomicWrite, keeping the version it replaces as <file>.bak.
 * { forget: true } for a save that deletes something: the backup gets the new
 * version too, so what the user deleted doesn't live on in it.
 */
function writeJsonStore(filePath, data, { forget = false } = {}) {
  if (forget) {
    atomicWrite(filePath, data);
    atomicWrite(`${filePath}.bak`, data);
    removeSetAside(filePath); // a damaged copy set aside earlier may hold what was just deleted
    return;
  }
  try { fs.copyFileSync(filePath, `${filePath}.bak`); } catch { /* first save: nothing to keep */ }
  atomicWrite(filePath, data);
}

/**
 * Reads a store saved with writeJsonStore. A file that doesn't parse is
 * renamed to <file>.corrupt-<time> and the backup is read instead. Returns
 * undefined when there is no store yet (or nothing readable is left).
 * readOnly (another process reading Athar's files): the backup is read, nothing is renamed.
 */
function readJsonStore(filePath, { readOnly = false, onRecovered = defaultRecoveredLog } = {}) {
  const bak = `${filePath}.bak`;
  if (fs.existsSync(filePath)) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      if (readOnly) return readBackup(bak);
      const aside = `${filePath}.corrupt-${Date.now()}`;
      try { fs.renameSync(filePath, aside); } catch { /* keep going: the backup is still read */ }
      const data = readBackup(bak);
      onRecovered({ file: filePath, aside, error: err.message, fromBackup: data !== undefined });
      return data;
    }
  }
  return readBackup(bak); // e.g. the app stopped between the copy and the write
}

/** Deletes the <file>.corrupt-<time> copies readJsonStore set aside. */
function removeSetAside(filePath) {
  const dir = path.dirname(filePath);
  const prefix = `${path.basename(filePath)}.corrupt-`;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (name.startsWith(prefix)) { try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* in use: next time */ } }
  }
}

function readBackup(bak) {
  try { return JSON.parse(fs.readFileSync(bak, 'utf8')); } catch { return undefined; }
}

function defaultRecoveredLog({ file, aside, error, fromBackup }) {
  console.warn(`${file} could not be read (${error}); kept as ${aside}. ` +
    (fromBackup ? 'Using the backup from the previous save.' : 'No readable backup: starting empty.'));
}

module.exports = { atomicWrite, writeJsonStore, readJsonStore };
