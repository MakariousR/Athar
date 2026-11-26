// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test, done, stubElectron, ROOT } = require('./helpers');

const userData = stubElectron();
const store = require(path.join(ROOT, 'src/main/store/chat-store'));
const { parseAnyExport } = require(path.join(ROOT, 'src/main/parser/chatgpt-parser'));
const { isContinuationRequest, looksCutOff, citedRefs } = require(path.join(ROOT, 'src/main/ipc-handlers'))._internals;

const tmpFile = (name, data) => { const p = path.join(userData, name); fs.writeFileSync(p, JSON.stringify(data)); return p; };

// ── Export parsing ──
const gptConv = (title, text, extra = {}) => ({
  title, create_time: 1700000000, current_node: 'b', ...extra,
  mapping: {
    a: { message: { author: { role: 'user' }, content: { parts: [text] } }, parent: null },
    b: { message: { author: { role: 'assistant' }, content: { parts: ['reply to ' + text] } }, parent: 'a' }
  }
});

test('ChatGPT: same-title conversations without IDs stay separate, IDs stable', () => {
  const file = tmpFile('gpt.json', [gptConv('New chat', 'how do I bake bread'), gptConv('New chat', 'fix my python error')]);
  const threads = parseAnyExport(file);
  assert.strictEqual(threads.length, 2);
  assert.notStrictEqual(threads[0].id, threads[1].id);
  assert(!threads.some((t) => t.id === 'New chat'));
  assert.deepStrictEqual(parseAnyExport(file).map((t) => t.id), threads.map((t) => t.id));
});

test('ChatGPT: real conversation_id is used when present', () => {
  const file = tmpFile('gpt2.json', [gptConv('X', 'hello', { conversation_id: 'abc-123' })]);
  assert.strictEqual(parseAnyExport(file)[0].id, 'abc-123');
});

test('Claude: content-array messages parsed; conversations without uuid get content IDs', () => {
  const file = tmpFile('claude.json', [
    { name: 'Untitled', created_at: '2026-01-01T00:00:00Z', chat_messages: [
      { sender: 'human', text: '', content: [{ type: 'text', text: 'What is 2+2?' }] },
      { sender: 'assistant', text: '', content: [{ type: 'text', text: '4' }, { type: 'tool_use', name: 'x' }] }
    ] },
    { name: 'Untitled', created_at: '2026-01-02T00:00:00Z', chat_messages: [{ sender: 'human', text: 'Different chat' }] }
  ]);
  const threads = parseAnyExport(file);
  assert.strictEqual(threads.length, 2);
  assert.strictEqual(threads[0].messages.length, 2);
  assert.strictEqual(threads[0].messages[0].text, 'What is 2+2?');
  assert.notStrictEqual(threads[0].id, threads[1].id);
});

// ── "continue" detection ──
const hist = (reply) => [{ role: 'user', text: 'q' }, { role: 'assistant', text: reply }];

test('continuation only for explicit phrases after a cut-off reply', () => {
  const cut = hist('Here is the plan:\n1. Install the package\n2. Configure the');
  const finished = hist('All done. The file was updated.');
  assert(isContinuationRequest('continue', cut));
  assert(isContinuationRequest('Please continue.', cut));
  assert(isContinuationRequest('keep going', hist('```js\nconst a = 1;\n')));
  assert(!isContinuationRequest('continue', finished));
  for (const w of ['next', 'more', 'proceed', 'and?', 'finish']) {
    assert(!isContinuationRequest(w, cut), `"${w}" must not be rewritten`);
  }
  assert(!looksCutOff('Done 🎉'));
  assert(looksCutOff('The results show that'));
});

test('memory citations are counted in every form the window hides', () => {
  const refs = (t) => [...citedRefs(t)].sort();
  assert.deepStrictEqual(refs('You chose Postgres [M1].'), ['M1']);
  assert.deepStrictEqual(refs('Both chats agree [M1, M3].'), ['M1', 'M3']);
  assert.deepStrictEqual(refs('See [M1][M2]'), ['M1', 'M2']);
  assert.deepStrictEqual(refs('Over several chats [M2–M4]'), ['M2', 'M3', 'M4']);
  assert.deepStrictEqual(refs('Over several chats [M2-4]'), ['M2', 'M3', 'M4']);
  assert.deepStrictEqual(refs('[M10] only'), ['M10']); // not M1
  assert.deepStrictEqual(refs('arr[i] and no citations'), []);
});

// ── Chat store ──
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('appendMessage stores images as refs; deleting the session removes them', () => {
  const s = store.createSession();
  store.appendMessage(s.id, 'user', 'with image', [PNG_B64]);
  assert(store.getSession(s.id).messages[0].images[0].startsWith('ref:'));
  assert.strictEqual(store.getSession(s.id, { withImages: true }).messages[0].images[0], PNG_B64);
  const imgDir = path.join(userData, 'chats', 'images', s.id);
  assert(fs.existsSync(imgDir));
  store.deleteSession(s.id);
  assert(!fs.existsSync(imgDir));
});

test('an answer keeps its thinking steps (and "stopped") when the chat is reopened', () => {
  const s = store.createSession();
  store.appendMessage(s.id, 'user', 'what is the gold price today?');
  store.appendMessage(s.id, 'assistant', 'Partial answer…\n\n_Stopped._', [], [], {
    steps: ['Analyzing request…', 'Searching the web first…', '', 'x'.repeat(1000), 'Stopped by you.'],
    stopped: true
  });
  const saved = store.getSession(s.id).messages[1];
  assert.deepStrictEqual(saved.steps.slice(0, 2), ['Analyzing request…', 'Searching the web first…']);
  assert.strictEqual(saved.steps.length, 4, 'empty steps dropped');
  assert.strictEqual(saved.steps[2].length, 400, 'long steps shortened');
  assert.strictEqual(saved.stopped, true);
  store.appendMessage(s.id, 'assistant', 'plain');
  const plain = store.getSession(s.id).messages[2];
  assert(!('steps' in plain) && !('stopped' in plain), 'nothing extra stored when there are no steps');
});


// ── Damaged stores ──
test('a damaged sessions.json is set aside and the previous save is used: chats are never wiped', () => {
  const quiet = console.warn; console.warn = () => {};
  try {
    const a = store.createSession();
    store.appendMessage(a.id, 'user', 'first chat, first message');
    const b = store.createSession();
    store.appendMessage(b.id, 'user', 'second chat');
    const file = path.join(userData, 'chats', 'sessions.json');
    fs.writeFileSync(file, '[{"id":"s_1","title":"cut off mid-wri'); // a half-written file

    const sessions = store.loadSessions();
    assert(sessions.some((x) => x.id === a.id), 'recovered from the backup');
    const aside = fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith('sessions.json.corrupt-'));
    assert.strictEqual(aside.length, 1, 'the damaged file is kept, not deleted');
    assert(fs.readFileSync(path.join(path.dirname(file), aside[0]), 'utf8').includes('cut off'));

    // The next save writes the recovered chats, not an empty list
    const c = store.createSession();
    const after = store.loadSessions().map((x) => x.id);
    assert(after.includes(a.id) && after.includes(c.id), JSON.stringify(after));
  } finally { console.warn = quiet; }
});

test('store files: backup on every save, missing main file falls back to it, read-only never renames', () => {
  const { writeJsonStore, readJsonStore } = require(path.join(ROOT, 'src/main/utils/fs-utils'));
  const file = path.join(userData, 'store-test.json');
  assert.strictEqual(readJsonStore(file), undefined, 'no store yet');
  writeJsonStore(file, JSON.stringify({ v: 1 }));
  writeJsonStore(file, JSON.stringify({ v: 2 }));
  assert.deepStrictEqual(readJsonStore(file), { v: 2 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { v: 1 }, 'the previous save is kept');
  fs.rmSync(file); // e.g. stopped between the backup copy and the write
  assert.deepStrictEqual(readJsonStore(file), { v: 1 });

  fs.writeFileSync(file, '{ broken');
  assert.deepStrictEqual(readJsonStore(file, { readOnly: true }), { v: 1 }, 'read-only: the backup');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ broken', 'read-only: nothing renamed');
  const events = [];
  assert.deepStrictEqual(readJsonStore(file, { onRecovered: (e) => events.push(e) }), { v: 1 });
  assert(!fs.existsSync(file) && events.length === 1 && events[0].fromBackup);
});


test('a deleted chat does not live on in the backup', () => {
  const s = store.createSession();
  store.appendMessage(s.id, 'user', 'a secret I will delete');
  store.createSession(); // a normal save: the backup now holds the chat
  const bak = path.join(userData, 'chats', 'sessions.json.bak');
  assert(fs.readFileSync(bak, 'utf8').includes('a secret I will delete'));
  store.deleteSession(s.id);
  assert(!fs.readFileSync(bak, 'utf8').includes('a secret I will delete'), 'gone from the backup too');
});


test('a damaged copy set aside is removed when something is deleted (it may hold the deleted chat)', () => {
  const quiet = console.warn; console.warn = () => {};
  try {
    const s = store.createSession();
    store.appendMessage(s.id, 'user', 'something to delete later');
    store.createSession();
    const dir = path.join(userData, 'chats');
    fs.writeFileSync(path.join(dir, 'sessions.json'), '[{"broken'); // set aside on the next read, chats from the backup
    store.loadSessions();
    const asideNow = () => fs.readdirSync(dir).filter((n) => n.startsWith('sessions.json.corrupt-'));
    assert(asideNow().length >= 1, 'set aside');
    store.appendMessage(s.id, 'user', 'a normal save keeps the set-aside copy');
    assert(asideNow().length >= 1);
    store.deleteSession(s.id);
    assert.deepStrictEqual(asideNow(), [], 'gone once something is deleted');
  } finally { console.warn = quiet; }
});

done();
