// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// A tool asks the user for permission (e.g. to open an unknown link) while an answer is
// being written. Drives the real chat:send handler with a stand-in model; no Ollama needed.
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');
const { test, done, stubElectron, fakeEmbed, ROOT } = require('./helpers');

stubElectron();
const electron = require.cache[require.resolve('electron', { paths: [ROOT] })].exports;
const handlers = {};
const listeners = {};
electron.ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; }, on: (ch, fn) => { listeners[ch] = fn; } };
electron.BrowserWindow = { getAllWindows: () => [] };

const ollama = require(path.join(ROOT, 'src/main/ollama/ollama-client'));
ollama.embedTexts = fakeEmbed; // the memory index never reaches a real Ollama
const store = require(path.join(ROOT, 'src/main/store/chat-store'));
require(path.join(ROOT, 'src/main/ipc-handlers')).registerIpcHandlers();

/** The window: its page address (only that page may call) and what it was sent. */
function makeWindow() {
  const sent = [];
  return {
    sent,
    event: {
      senderFrame: { url: pathToFileURL(path.join(ROOT, 'src', 'renderer', 'index.html')).href },
      sender: { send: (ch, data) => sent.push({ ch, data }), isDestroyed: () => false }
    }
  };
}

/** A stand-in model that asks permission once, then answers. Returns what it was told. */
function modelThatAsks() {
  const told = { answer: 'not answered' };
  ollama.generate = async (...args) => {
    const onRequestPermission = args[8];
    const { signal } = args[11];
    told.answer = await onRequestPermission({ toolName: 'fetch_web_page', args: { url: 'https://example.com/x' } });
    if (signal.aborted) throw new Error('aborted');
    return told.answer ? 'opened it' : 'did not open it';
  };
  return told;
}

const tick = (ms) => new Promise((r) => setTimeout(r, ms));

test('Stop while a permission prompt is open: the model gets "no" and the window closes the prompt', async () => {
  const told = modelThatAsks();
  const { sent, event } = makeWindow();
  const session = store.createSession();
  const started = Date.now();
  const run = handlers['chat:send'](event, session.id, 'open that page', 'qwen2.5:7b', [], [], {});
  await tick(200);
  const asked = sent.find((s) => s.ch === 'tool:permission-request');
  assert(asked, 'the prompt was shown');

  await handlers['chat:stop'](event, session.id);
  const result = await run;
  assert.strictEqual(told.answer, false, 'answered "no"');
  const cancel = sent.find((s) => s.ch === 'tool:permission-cancel');
  assert(cancel && cancel.data.requestId === asked.data.requestId, 'the window was told to close that prompt');
  assert(result.stopped, 'the answer is marked stopped');
  assert(Date.now() - started < 5000, `finished right away, not after the 5-minute timeout (${Date.now() - started} ms)`);

  // A click on the closed prompt that arrives late changes nothing
  listeners['tool:permission-response'](event, { requestId: asked.data.requestId, approved: true });
  assert.strictEqual(told.answer, false);
});

test('answering the prompt still works: "allow" reaches the model, nothing is cancelled', async () => {
  const told = modelThatAsks();
  const { sent, event } = makeWindow();
  const session = store.createSession();
  const run = handlers['chat:send'](event, session.id, 'open that page', 'qwen2.5:7b', [], [], {});
  await tick(200);
  const asked = sent.find((s) => s.ch === 'tool:permission-request');
  listeners['tool:permission-response'](event, { requestId: asked.data.requestId, approved: true });
  const result = await run;
  assert.strictEqual(told.answer, true);
  assert.strictEqual(result.reply, 'opened it');
  assert(!sent.some((s) => s.ch === 'tool:permission-cancel'), 'no cancel for an answered prompt');
});

done();
