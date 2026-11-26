// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

/**
 * Ollama's "compact chat memory": its context cache in 8 bits (OLLAMA_KV_CACHE_TYPE=q8_0)
 * instead of 16. The cache takes half the memory, so more of a model fits on
 * the graphics card. Measured on a 6 GB laptop card with qwen2.5:7b: 2 more of
 * its 29 layers on the card and 20–27% faster replies at 8K and 16K. Flash
 * attention, which it needs, is already on in current Ollama.
 *
 * Quality, same model, same prompts built by Athar: English memory answers,
 * code, arithmetic and a fact from the start of an 8.7K-token chat came out
 * identical or equivalent. Arabic replies at the normal temperature left
 * Arabic (mostly for Chinese) in 11 of 30 answers, against 7 of 30 with the
 * full-size cache — the model drifts either way, a little more with this.
 * Off unless the user turns it on; Settings says so.
 *
 * It is a setting of the Ollama server, not of a request: Athar reads what the
 * running server uses from the first line of Ollama's log, and — on the user's
 * click — saves it as a Windows user setting and restarts Ollama so it applies.
 * Windows only: that's where Athar knows where Ollama keeps its log and how it starts.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const COMPACT = 'q8_0';
const VAR = 'OLLAMA_KV_CACHE_TYPE';

const canChange = () => process.platform === 'win32';
const localAppData = () => process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const serverLog = () => path.join(localAppData(), 'Ollama', 'server.log');

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') }));
});

/**
 * The cache type the running Ollama started with: 'f16' (the default), 'q8_0', 'q4_0',
 * or null when it can't be told (not Windows, no log). Ollama starts a new
 * server.log each time and its first line lists its settings.
 */
function currentCacheType(logFile = serverLog()) {
  let head;
  try {
    const fd = fs.openSync(logFile, 'r');
    try {
      const buf = Buffer.alloc(16384);
      head = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  const m = /msg="server config"[^\n]*?\bOLLAMA_KV_CACHE_TYPE:(\S*)/.exec(head);
  if (!m) return null;
  return m[1] && m[1] !== ']' ? m[1].replace(/\]$/, '') : 'f16';
}

/** The value saved for the next Ollama start (Windows user setting), or null. */
async function savedCacheType() {
  if (!canChange()) return null;
  const { ok, out } = await run('reg', ['query', 'HKCU\\Environment', '/v', VAR]);
  const m = ok && new RegExp(`${VAR}\\s+REG_\\w+\\s+(\\S+)`).exec(out);
  return m ? m[1] : null;
}

/** Saves (or removes) the setting for every later Ollama start. */
async function saveCacheType(value) {
  const { ok } = value
    ? await run('setx', [VAR, value])
    : await run('reg', ['delete', 'HKCU\\Environment', '/v', VAR, '/f']);
  if (!ok && value) throw new Error('Could not save the setting for Ollama.');
}

/** The environment Ollama is started with: Athar's own, plus the saved setting (setx doesn't reach running programs). */
async function serverEnv() {
  const env = { ...process.env };
  const saved = await savedCacheType();
  if (saved) env[VAR] = saved; else if (canChange()) delete env[VAR];
  return env;
}

/**
 * Stops Ollama (its tray app and server) and starts it again with the saved
 * setting, the way the user normally runs it: the tray app if installed, else
 * the server alone. Resolves once it answers again.
 */
async function restartOllama({ findOllama, isRunning }) {
  const exe = await findOllama();
  if (!exe) throw new Error('Ollama is not installed.');
  await run('taskkill', ['/IM', 'ollama app.exe', '/F']);
  await run('taskkill', ['/IM', 'ollama.exe', '/F']);
  for (let i = 0; i < 20 && await isRunning(); i++) await new Promise((r) => setTimeout(r, 300));
  // Still answering: Ollama runs some other way (e.g. as a Windows service) that Athar can't restart
  if (await isRunning()) {
    throw new Error('Ollama kept running, so Athar couldn\'t restart it (it may run as a Windows service). ' +
      'The setting is saved: restart Ollama yourself, or the computer, to apply it.');
  }

  const env = await serverEnv();
  const tray = path.join(path.dirname(exe), 'ollama app.exe');
  const child = fs.existsSync(tray)
    ? spawn(tray, [], { detached: true, stdio: 'ignore', windowsHide: true, env })
    : spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true, env });
  child.on('error', () => {});
  child.unref();
  for (let i = 0; i < 60; i++) {
    if (await isRunning()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Ollama did not start again. Start it from the Start menu, or restart the computer.');
}

/** Models Ollama has loaded right now (another app may be using one), or null if it doesn't answer. */
async function loadedModels() {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()).models || []).map((m) => m.name) : null;
  } catch { return null; }
}

/**
 * What the window shows: whether compact memory is on now (current: null when the
 * log can't be read, e.g. Ollama runs as a service), what's saved, whether
 * Ollama runs and which models it has loaded, and whether it can be changed here.
 */
async function status() {
  const current = currentCacheType();
  const saved = await savedCacheType();
  const loaded = await loadedModels();
  return { current, saved, compact: current === COMPACT, running: loaded !== null, loaded: loaded || [], canChange: canChange() };
}

/** Turns compact chat memory on or off for Ollama and restarts it so it applies. */
async function setCompact(on, deps) {
  if (!canChange()) throw new Error('This can only be changed here on Windows.');
  await saveCacheType(on ? COMPACT : null);
  await restartOllama(deps);
  return status();
}

module.exports = { currentCacheType, savedCacheType, serverEnv, status, setCompact, COMPACT, _internals: { serverLog } };
