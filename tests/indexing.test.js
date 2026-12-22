// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// Background indexing must not slow the chat down: on a small graphics card it
// stays off the card while the user is chatting, and stops at once when a
// question needs Ollama.
const path = require('path');
const assert = require('assert');
const { test, done, tempDir, stubElectron, ROOT } = require('./helpers');

stubElectron();
const client = require(path.join(ROOT, 'src/main/ollama/ollama-client'));
const { MemoryIndex } = require(path.join(ROOT, 'src/main/memory/memory-index'));
const { placement, chattingRecently, setLastChatAt, setSharedCard } = client._internals;

test('a small graphics card: indexing uses it only while the user isn\'t chatting', async () => {
  setSharedCard(true);
  setLastChatAt(0);
  assert.deepStrictEqual(await placement({ bulk: true }), { options: { num_gpu: 999 } }, 'idle: the backlog goes on the card');
  assert.deepStrictEqual(await placement({ query: true }), { options: { num_gpu: 0 } }, 'a search query: always the CPU');
  assert.deepStrictEqual(await placement({}), { options: { num_gpu: 0 } }, 'a few passages: the CPU');

  setLastChatAt(Date.now() - 60 * 1000);
  assert(chattingRecently());
  assert.deepStrictEqual(await placement({ bulk: true }), { options: { num_gpu: 0 } }, 'chatting: the chat model keeps the card');

  setLastChatAt(Date.now() - 11 * 60 * 1000);
  assert(!chattingRecently());
  assert.deepStrictEqual(await placement({ bulk: true }), { options: { num_gpu: 999 } }, 'away for 10 minutes: the card again');

  setLastChatAt(Date.now());
  assert.deepStrictEqual(await placement({ bulk: true, urgent: true }), { options: { num_gpu: 999 } }, 'an import the user just started: the card, even while chatting');
  assert.deepStrictEqual(await placement({ query: true, urgent: true }), { options: { num_gpu: 0 } }, 'a search query never moves to the card');

  setSharedCard(false);
  assert.deepStrictEqual(await placement({ bulk: true }), {}, 'a big card holds both models: Ollama decides');
});

test('pausing stops the batch being indexed, and resuming finishes the backlog', async () => {
  let started = 0;
  let aborted = 0;
  const slow = (texts, opts = {}) => new Promise((resolve, reject) => {
    started++;
    const timer = setTimeout(() => resolve(texts.map(() => Array.from({ length: 8 }, (_, i) => (i + 1) / 8))), 200);
    if (opts.signal) opts.signal.addEventListener('abort', () => { clearTimeout(timer); aborted++; reject(new Error('aborted')); });
  });
  const mem = new MemoryIndex({ dir: tempDir('cm-idx-'), embedTexts: slow, embedModel: 'fake' });
  mem.importThreads(Array.from({ length: 40 }, (_, i) => ({
    id: `t-${i}`, title: `Conversation ${i}`, source: 'chatgpt', createTime: 1700000000 + i,
    messages: [{ role: 'user', text: `Question ${i} about invoices` }, { role: 'assistant', text: `Answer ${i} about invoices and backups.` }]
  })), 'chatgpt');
  for (let i = 0; i < 100 && started === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(started, 1, 'a batch is being indexed');

  const t0 = Date.now();
  mem.pause();
  for (let i = 0; i < 100 && mem.embedding; i++) await new Promise((r) => setTimeout(r, 5));
  assert(!mem.embedding && Date.now() - t0 < 150, 'indexing stopped without waiting for the batch');
  assert.strictEqual(aborted, 1);
  assert.strictEqual(mem.embedError, null, 'a pause is not an error');
  const pendingWhilePaused = mem.countPending();
  assert(pendingWhilePaused > 0);

  mem.resume();
  for (let i = 0; i < 400 && (mem.embedding || mem.countPending() > 0); i++) await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(mem.countPending(), 0, 'everything indexed after resuming');
});

test('an import is indexed as urgent until its backlog is done; later syncs are not', async () => {
  const seen = [];
  const recording = async (texts, opts = {}) => { seen.push(Boolean(opts.urgent)); return texts.map(() => Array.from({ length: 8 }, (_, i) => (i + 1) / 8)); };
  const mem = new MemoryIndex({ dir: tempDir('cm-idx-'), embedTexts: recording, embedModel: 'fake' });
  const threads = (from, n) => Array.from({ length: n }, (_, i) => ({
    id: `t-${from + i}`, title: `Conversation ${from + i}`, source: 'claude-code', createTime: 1700000000 + from + i,
    messages: [{ role: 'user', text: `Question ${from + i} about invoices` }, { role: 'assistant', text: `Answer ${from + i} about backups.` }]
  }));
  const idle = async () => { for (let i = 0; i < 400 && (mem.embedding || mem.countPending() > 0); i++) await new Promise((r) => setTimeout(r, 5)); };

  mem.importThreads(threads(0, 80), 'claude-code', { urgent: true });
  await idle();
  assert(seen.length > 0 && seen.every(Boolean), 'every batch of the import is urgent');
  assert.strictEqual(mem.urgent, false, 'cleared once the backlog is indexed');

  seen.length = 0;
  mem.importThreads(threads(80, 5), 'claude-code'); // a session that went on
  await idle();
  assert(seen.length > 0 && !seen.some(Boolean), 'a later sync waits its turn');
});

done();
