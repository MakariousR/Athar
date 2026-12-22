// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Live sync: keeps the memory up to date with the session logs coding agents
 * write on this computer (Claude Code, Codex CLI, Gemini CLI, Antigravity),
 * with no export to request.
 *
 * Off until the user turns a source on. Then every session file is read once,
 * the folder is watched, and a session that changes (the user is working in
 * it right now) is read again a few seconds after it goes quiet. A periodic
 * rescan catches anything the watcher missed (a sleeping laptop, a network
 * drive). Only files whose size or time changed are read again.
 *
 * State (<userData>/sync.json): which sources are on, the size and time of each
 * file already read, and the conversations the user deleted from Athar, which
 * stay deleted until that session continues.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { atomicWrite } = require('../utils/fs-utils');
const { parseClaudeCodeSession, parseCodexSession, parseGeminiCliSession, parseAntigravitySession } = require('../parser/agent-log-parser');

const QUIET_MS = 4000;        // read a changed session this long after its last write…
const MAX_WAIT_MS = 30000;    // …but at least this often while it keeps changing
const RESCAN_MS = 5 * 60 * 1000;
const MAX_FILE_BYTES = 200 * 1024 * 1024;

const parts = (rel) => String(rel).split(/[\\/]/);

/**
 * Where each agent keeps its sessions, and which files are sessions.
 * `walkInto` (optional) says which folders can hold sessions, so a scan doesn't
 * go through everything else kept there (Antigravity's scratch and upload folders).
 */
function sourceDefs({ home = os.homedir(), env = process.env } = {}) {
  const geminiHome = path.join(home, '.gemini'); // Gemini CLI and Antigravity share it
  return {
    'claude-code': {
      name: 'Claude Code',
      dir: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'),
      // projects/<project>/<session>.jsonl (subagent logs sit one level deeper: not conversations)
      isSession: (rel) => rel.split(/[\\/]/).length === 2 && rel.endsWith('.jsonl'),
      parse: parseClaudeCodeSession
    },
    codex: {
      name: 'Codex',
      dir: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions'),
      isSession: (rel) => /(^|[\\/])rollout-[^\\/]*\.jsonl$/.test(rel),
      parse: parseCodexSession
    },
    'gemini-cli': {
      name: 'Gemini CLI',
      dir: path.join(geminiHome, 'tmp'),
      // tmp/<project>/chats/session-<time>-<id>.jsonl (.json before); subagents sit one level deeper
      isSession: (rel) => { const p = parts(rel); return p.length === 3 && p[1] === 'chats' && /^session-.*\.jsonl?$/.test(p[2]); },
      walkInto: (rel) => { const p = parts(rel); return p.length === 1 || (p.length === 2 && p[1] === 'chats'); },
      parse: parseGeminiCliSession
    },
    antigravity: {
      name: 'Antigravity',
      dir: path.join(geminiHome, 'antigravity', 'brain'),
      // brain/<conversation>/.system_generated/logs/transcript_full.jsonl (transcript.jsonl when there's no full one)
      isSession: (rel) => {
        const p = parts(rel);
        return p.length === 4 && p[1] === '.system_generated' && p[2] === 'logs' && /^transcript(_full)?\.jsonl$/.test(p[3]);
      },
      walkInto: (rel) => { const p = parts(rel); return p.length === 1 || (p.length === 2 && p[1] === '.system_generated') || (p.length === 3 && p[2] === 'logs'); },
      parse: parseAntigravitySession
    }
  };
}

/** Every session file under a source's folder, as paths relative to it. */
function listSessionFiles(def) {
  const out = [];
  const walk = (dir, rel, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) { if (depth < 6 && (!def.walkInto || def.walkInto(r))) walk(path.join(dir, e.name), r, depth + 1); }
      else if (e.isFile() && def.isSession(r)) out.push(r);
    }
  };
  walk(def.dir, '', 0);
  return out;
}

class LiveSync extends EventEmitter {
  /**
   * @param {object} opts
   * @param {import('../memory/memory-index').MemoryIndex} opts.memory
   * @param {string} opts.statePath   sync.json
   * @param {object} [opts.defs]      sourceDefs() (tests point them at temp folders)
   */
  constructor({ memory, statePath, defs = sourceDefs() }) {
    super();
    this.memory = memory;
    this.statePath = statePath;
    this.defs = defs;
    this.state = { enabled: {}, files: {}, lastSync: {}, deleted: {} };
    this.watchers = new Map();  // source → fs.FSWatcher
    this.dirty = new Map();     // source → Set of relative paths
    this.timers = new Map();    // source → { quiet, first }
    this.rescanTimer = null;
    this.errors = {};
    this.load();
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
      this.state = {
        enabled: data.enabled || {},
        files: data.files || {},
        lastSync: data.lastSync || {},
        deleted: data.deleted || {}
      };
    } catch { /* first run */ }
  }

  save() {
    try { atomicWrite(this.statePath, JSON.stringify(this.state)); } catch (err) { console.warn('Sync state not saved:', err.message); }
  }

  fileKey(source, rel) { return `${source}:${rel}`; }

  // ─── On/off ────────────────────────────────────────────────────────────────

  /** Watches every source that's on. Call once the window is up. */
  start() {
    for (const source of Object.keys(this.defs)) {
      if (this.state.enabled[source]) this.enable(source, { save: false });
    }
    if (!this.rescanTimer) {
      this.rescanTimer = setInterval(() => {
        for (const source of Object.keys(this.defs)) if (this.state.enabled[source]) this.scan(source);
      }, RESCAN_MS);
      if (this.rescanTimer.unref) this.rescanTimer.unref();
    }
  }

  stop() {
    for (const source of [...this.watchers.keys()]) this.unwatch(source);
    for (const t of this.timers.values()) { clearTimeout(t.quiet); clearTimeout(t.first); }
    this.timers.clear();
    clearInterval(this.rescanTimer);
    this.rescanTimer = null;
  }

  /** Turns a source on or off. Off keeps what was already synced (the Memory view can remove it). */
  setEnabled(source, on) {
    if (!this.defs[source]) throw new Error(`Unknown source: ${source}`);
    if (on) return this.enable(source);
    this.state.enabled[source] = false;
    this.unwatch(source);
    this.save();
    this.emitStatus();
    return this.status();
  }

  enable(source, { save = true } = {}) {
    this.state.enabled[source] = true;
    if (save) this.save();
    this.watch(source);
    this.scan(source, { urgent: true }); // turned on just now: index it at full speed (see importThreads)
    return this.status();
  }

  /**
   * The user removed a source's conversations from the memory: stop syncing
   * it and forget which files were read, so turning it on again brings them back.
   */
  forgetSource(source) {
    if (!this.defs[source]) return;
    this.state.enabled[source] = false;
    this.unwatch(source);
    for (const key of Object.keys(this.state.files)) if (key.startsWith(`${source}:`)) delete this.state.files[key];
    for (const id of Object.keys(this.state.deleted)) if (id.startsWith(`${source}:`)) delete this.state.deleted[id];
    delete this.state.lastSync[source];
    this.save();
    this.emitStatus();
  }

  forgetAll() {
    for (const source of Object.keys(this.defs)) this.forgetSource(source);
  }

  /**
   * Conversations the user deleted from Athar: not brought back by a rescan,
   * only when that session continues (its file changes after the deletion).
   */
  markDeleted(ids) {
    let changed = false;
    for (const id of ids || []) {
      const source = String(id).split(':')[0];
      if (!this.defs[source]) continue;
      this.state.deleted[id] = Date.now();
      changed = true;
    }
    if (changed) this.save();
  }

  // ─── Watching ──────────────────────────────────────────────────────────────

  watch(source) {
    if (this.watchers.has(source)) return;
    const def = this.defs[source];
    if (!fs.existsSync(def.dir)) return; // not installed yet: the rescan picks it up later
    try {
      const watcher = fs.watch(def.dir, { recursive: true }, (event, filename) => {
        if (!filename) { this.scan(source); return; } // some platforms don't say which file
        const rel = String(filename);
        if (def.isSession(rel)) this.markDirty(source, rel);
      });
      watcher.on('error', () => this.unwatch(source)); // folder removed: the rescan still runs
      this.watchers.set(source, watcher);
    } catch {
      // No recursive watching here: the periodic rescan keeps it in sync, just less promptly
    }
  }

  unwatch(source) {
    const w = this.watchers.get(source);
    if (w) { try { w.close(); } catch { /* already closed */ } }
    this.watchers.delete(source);
    this.dirty.delete(source);
  }

  markDirty(source, rel) {
    if (!this.dirty.has(source)) this.dirty.set(source, new Set());
    this.dirty.get(source).add(rel);
    const t = this.timers.get(source) || {};
    clearTimeout(t.quiet);
    t.quiet = setTimeout(() => this.flush(source), QUIET_MS);
    if (!t.first) t.first = setTimeout(() => this.flush(source), MAX_WAIT_MS);
    this.timers.set(source, t);
  }

  flush(source) {
    const t = this.timers.get(source);
    if (t) { clearTimeout(t.quiet); clearTimeout(t.first); }
    this.timers.delete(source);
    const files = [...(this.dirty.get(source) || [])];
    this.dirty.delete(source);
    if (files.length) this.syncFiles(source, files);
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  /** Reads every session file of a source that's new or changed since it was last read. */
  scan(source, { urgent = false } = {}) {
    const def = this.defs[source];
    if (!def || !this.state.enabled[source]) return null;
    if (!this.watchers.has(source)) this.watch(source); // the folder may exist now
    return this.syncFiles(source, listSessionFiles(def), { urgent });
  }

  /** Reads the given files (relative paths) if they changed, and imports their conversations in one go. */
  syncFiles(source, files, { urgent = false } = {}) {
    const def = this.defs[source];
    if (!this.state.enabled[source]) return null;
    // Synchronous from start to finish, so two syncs never overlap
    try {
      const threads = [];
      for (const rel of files) {
        const full = path.join(def.dir, rel);
        let st;
        try { st = fs.statSync(full); } catch { continue; } // deleted: what was synced stays in the memory
        const key = this.fileKey(source, rel);
        const seen = this.state.files[key];
        if (seen && seen.size === st.size && seen.mtimeMs === st.mtimeMs) continue;
        if (st.size > MAX_FILE_BYTES) { this.state.files[key] = { size: st.size, mtimeMs: st.mtimeMs, id: null }; continue; }
        let thread = null;
        try { thread = def.parse(fs.readFileSync(full, 'utf8'), full); } catch { thread = null; }
        this.state.files[key] = { size: st.size, mtimeMs: st.mtimeMs, id: thread ? thread.id : null };
        if (!thread) continue;
        // Deleted in Athar: comes back only if the session went on after that
        const deletedAt = this.state.deleted[thread.id];
        if (deletedAt) {
          if (st.mtimeMs <= deletedAt) continue;
          delete this.state.deleted[thread.id];
        }
        threads.push(thread);
      }
      let result = null;
      if (threads.length) {
        result = this.memory.importThreads(threads, source, { urgent });
        this.emit('synced', { source, ...result });
      }
      this.state.lastSync[source] = new Date().toISOString();
      this.errors[source] = null;
      this.save();
      this.emitStatus();
      return result;
    } catch (err) {
      this.errors[source] = err.message;
      this.emitStatus();
      return null;
    }
  }

  // ─── Status ────────────────────────────────────────────────────────────────

  status() {
    const counts = this.memory.countBySource();
    const sources = {};
    for (const [source, def] of Object.entries(this.defs)) {
      sources[source] = {
        name: def.name,
        folder: def.dir,
        found: fs.existsSync(def.dir),
        enabled: Boolean(this.state.enabled[source]),
        watching: this.watchers.has(source),
        conversations: counts[source] || 0,
        lastSync: this.state.lastSync[source] || null,
        error: this.errors[source] || null
      };
    }
    return { sources };
  }

  emitStatus() {
    this.emit('status', this.status());
  }
}

module.exports = { LiveSync, sourceDefs, listSessionFiles };
