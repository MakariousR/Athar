// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test, done, tempDir, fakeEmbed, ROOT } = require('./helpers');

const { parseClaudeCodeSession, parseCodexSession } = require(path.join(ROOT, 'src/main/parser/agent-log-parser'));
const { LiveSync, sourceDefs, listSessionFiles } = require(path.join(ROOT, 'src/main/sync/live-sync'));
const { MemoryIndex } = require(path.join(ROOT, 'src/main/memory/memory-index'));
const { parseMemoryQuery } = require(path.join(ROOT, 'src/main/memory/query-parser'));

const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const SID = '752c592b-ddf0-4ceb-9f7a-0d9cf1bd4941';

function claudeCodeLog({ extraTurn = false } = {}) {
  const base = { sessionId: SID, cwd: 'C:\\work\\bakery-app', isSidechain: false };
  const rows = [
    { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-03-02T09:00:00.000Z', sessionId: SID },
    { ...base, type: 'user', timestamp: '2026-03-02T09:00:01.000Z', origin: { kind: 'human' },
      message: { role: 'user', content: [{ type: 'text', text: 'Why does the order total ignore the discount?' }] } },
    { ...base, type: 'attachment', attachment: { type: 'environment' }, timestamp: '2026-03-02T09:00:01.000Z' },
    { ...base, type: 'user', isMeta: true, timestamp: '2026-03-02T09:00:01.000Z',
      message: { role: 'user', content: '<system-reminder>secret context</system-reminder>' } },
    { ...base, type: 'assistant', timestamp: '2026-03-02T09:00:05.000Z',
      message: { id: 'msg_1', role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }] } },
    { ...base, type: 'assistant', timestamp: '2026-03-02T09:00:06.000Z',
      message: { id: 'msg_1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'discount' } }] } },
    { ...base, type: 'user', timestamp: '2026-03-02T09:00:07.000Z',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'src/cart.js:12: const discount = …' }] } },
    { ...base, type: 'assistant', timestamp: '2026-03-02T09:00:09.000Z',
      message: { id: 'msg_2', role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'src/cart.js', old_string: 'a', new_string: 'b' } }] } },
    { ...base, type: 'assistant', timestamp: '2026-03-02T09:00:10.000Z',
      message: { id: 'msg_2', role: 'assistant', content: [{ type: 'text', text: 'The discount was applied after rounding. I moved it before the total in cart.js.' }] } },
    { ...base, type: 'assistant', isSidechain: true, timestamp: '2026-03-02T09:00:11.000Z',
      message: { id: 'msg_3', role: 'assistant', content: [{ type: 'text', text: 'SUBAGENT CHATTER' }] } },
    { type: 'ai-title', aiTitle: 'Order total discount bug', sessionId: SID },
    { ...base, type: 'user', timestamp: '2026-03-02T09:01:00.000Z',
      message: { role: 'user', content: '<command-name>/clear</command-name>' } }
  ];
  if (extraTurn) {
    rows.push(
      { ...base, type: 'user', timestamp: '2026-03-02T10:00:00.000Z', origin: { kind: 'human' },
        message: { role: 'user', content: 'Add a test for it' } },
      { ...base, type: 'assistant', timestamp: '2026-03-02T10:00:05.000Z',
        message: { id: 'msg_4', role: 'assistant', content: [{ type: 'text', text: 'Added cart.test.js covering discounts.' }] } }
    );
  }
  return jsonl(rows);
}

const CODEX_ID = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
function codexLog() {
  return jsonl([
    { timestamp: '2026-04-10T18:00:00.000Z', type: 'session_meta', payload: { id: CODEX_ID, timestamp: '2026-04-10T18:00:00.000Z', cwd: '/home/me/weather-cli' } },
    { timestamp: '2026-04-10T18:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/home/me</cwd>\n</environment_context>' }] } },
    { timestamp: '2026-04-10T18:00:02.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Make the forecast command accept a city name' }] } },
    { timestamp: '2026-04-10T18:00:02.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'Make the forecast command accept a city name' } },
    { timestamp: '2026-04-10T18:00:05.000Z', type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'rg forecast src'] }) } },
    { timestamp: '2026-04-10T18:00:08.000Z', type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['apply_patch', '*** Begin Patch\n*** Update File: src/forecast.rs\n@@\n-a\n+b\n*** End Patch'] }) } },
    { timestamp: '2026-04-10T18:00:09.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done: `forecast` now takes --city.' }] } },
    { timestamp: '2026-04-10T18:00:09.000Z', type: 'event_msg', payload: { type: 'agent_message', message: 'Done: `forecast` now takes --city.' } }
  ]);
}

// ─── Parsers ─────────────────────────────────────────────────────────────────

test('Claude Code: keeps what was typed and answered, drops injected context and subagents', () => {
  const t = parseClaudeCodeSession(claudeCodeLog(), `${SID}.jsonl`);
  assert.strictEqual(t.id, `claude-code:${SID}`);
  assert.strictEqual(t.source, 'claude-code');
  assert.strictEqual(t.title, 'Order total discount bug (bakery-app)');
  assert.deepStrictEqual(t.messages.map((m) => m.role), ['user', 'assistant']);
  assert.strictEqual(t.messages[0].text, 'Why does the order total ignore the discount?');
  const answer = t.messages[1].text;
  assert(answer.includes('_Edited src/cart.js_'), 'file edits are noted');
  assert(answer.includes('moved it before the total'), 'the reply text is kept');
  assert(!/Grep|secret context|SUBAGENT|\/clear|const discount/.test(JSON.stringify(t)), 'no searches, tool output, reminders, subagents or commands');
});

test('Claude Code: a session with no reply yet is not a conversation', () => {
  const log = jsonl([{ type: 'user', sessionId: SID, timestamp: '2026-03-02T09:00:00Z', message: { role: 'user', content: 'hi' } }]);
  assert.strictEqual(parseClaudeCodeSession(log, 'x.jsonl'), null);
  assert.strictEqual(parseClaudeCodeSession('not json\n{"half":', 'x.jsonl'), null);
});

test('Codex: reads the typed message and reply once, notes commands and patched files', () => {
  const t = parseCodexSession(codexLog(), `rollout-2026-04-10T18-00-00-${CODEX_ID}.jsonl`);
  assert.strictEqual(t.id, `codex:${CODEX_ID}`);
  assert.strictEqual(t.title, 'Make the forecast command accept a city name (weather-cli)');
  assert.deepStrictEqual(t.messages.map((m) => m.role), ['user', 'assistant']);
  assert(!t.messages[0].text.includes('environment_context'));
  assert(t.messages[1].text.includes('`bash -lc rg forecast src`'));
  assert(t.messages[1].text.includes('_Edited src/forecast.rs_'));
  assert.strictEqual((t.messages[1].text.match(/now takes --city/g) || []).length, 1, 'the reply appears once');
});

test('Codex: the older format with items at the top level', () => {
  const log = jsonl([
    { id: CODEX_ID, timestamp: '2025-05-01T10:00:00Z', instructions: '' },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Rename the config loader' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Renamed to loadSettings.' }] }
  ]);
  const t = parseCodexSession(log, 'rollout-old.jsonl');
  assert.strictEqual(t.id, `codex:${CODEX_ID}`);
  assert.deepStrictEqual(t.messages.map((m) => m.text), ['Rename the config loader', 'Renamed to loadSettings.']);
});

test('"in Claude Code" and "in Codex" are their own sources, not Claude', () => {
  assert.deepStrictEqual(parseMemoryQuery('what did I fix in Claude Code last week').sources, ['claude-code']);
  assert.deepStrictEqual(parseMemoryQuery('the codex session about the forecast').sources, ['codex']);
  assert.deepStrictEqual(parseMemoryQuery('what did Claude say about rust').sources, ['claude']);
});

// ─── Live sync ───────────────────────────────────────────────────────────────

function setup() {
  const home = tempDir('athar-sync-home-');
  const userData = tempDir('athar-sync-data-');
  const defs = sourceDefs({ home, env: {} });
  const memory = new MemoryIndex({ dir: path.join(userData, 'memory'), embedTexts: fakeEmbed, embedModel: 'fake' });
  const project = path.join(defs['claude-code'].dir, 'C--work-bakery-app');
  fs.mkdirSync(path.join(project, SID, 'subagents'), { recursive: true });
  const file = path.join(project, `${SID}.jsonl`);
  fs.writeFileSync(file, claudeCodeLog());
  fs.writeFileSync(path.join(project, SID, 'subagents', 'agent-1.jsonl'), claudeCodeLog()); // not a conversation
  const codexDir = path.join(defs.codex.dir, '2026', '04', '10');
  fs.mkdirSync(codexDir, { recursive: true });
  fs.writeFileSync(path.join(codexDir, `rollout-2026-04-10T18-00-00-${CODEX_ID}.jsonl`), codexLog());
  const statePath = path.join(userData, 'sync.json');
  const make = () => new LiveSync({ memory, statePath, defs });
  return { defs, memory, file, statePath, make };
}

const touch = (file, text) => {
  fs.writeFileSync(file, text);
  const future = new Date(Date.now() + 5000); // a different time even on coarse file systems
  fs.utimesSync(file, future, future);
};

test('only top-level session files count (subagent logs are not conversations)', () => {
  const { defs } = setup();
  assert.deepStrictEqual(listSessionFiles(defs['claude-code']), [path.join('C--work-bakery-app', `${SID}.jsonl`)]);
  assert.strictEqual(listSessionFiles(defs.codex).length, 1);
});

test('off until turned on; turning on imports every session', () => {
  const { memory, make } = setup();
  const sync = make();
  assert.strictEqual(sync.scan('claude-code'), null, 'nothing happens while off');
  assert.strictEqual(memory.allThreads().length, 0);
  const st = sync.setEnabled('claude-code', true);
  sync.stop();
  assert.strictEqual(st.sources['claude-code'].enabled, true);
  assert.strictEqual(st.sources['claude-code'].conversations, 1);
  assert.strictEqual(st.sources.codex.enabled, false);
  assert(memory.getThread(`claude-code:${SID}`));
});

test('a session that continues is updated; an unchanged one is not read again', () => {
  const { memory, file, make } = setup();
  const sync = make();
  sync.setEnabled('claude-code', true);
  sync.stop();
  assert.strictEqual(sync.scan('claude-code'), null, 'nothing changed: nothing imported');
  touch(file, claudeCodeLog({ extraTurn: true }));
  const result = sync.scan('claude-code');
  sync.stop();
  assert.strictEqual(result.updated, 1);
  assert.strictEqual(memory.getThread(`claude-code:${SID}`).messages.length, 4);
});

test('turning a source on indexes it at full speed; a session that goes on later does not jump the queue', () => {
  const { memory, file, make } = setup();
  const calls = [];
  const importThreads = memory.importThreads.bind(memory);
  memory.importThreads = (threads, source, opts) => { calls.push(Boolean(opts && opts.urgent)); return importThreads(threads, source, opts); };
  const sync = make();
  sync.setEnabled('claude-code', true);
  touch(file, claudeCodeLog({ extraTurn: true }));
  sync.scan('claude-code');
  sync.stop();
  assert.deepStrictEqual(calls, [true, false]);
});

test('the setting and what was read survive a restart', () => {
  const { make } = setup();
  const first = make();
  first.setEnabled('codex', true);
  first.stop();
  const again = make();
  assert.strictEqual(again.status().sources.codex.enabled, true);
  assert.strictEqual(again.scan('codex'), null, 'already read before the restart');
  again.stop();
});

test('a deleted session stays deleted until it continues', () => {
  const { memory, file, make } = setup();
  const sync = make();
  sync.setEnabled('claude-code', true);
  sync.stop();
  const id = `claude-code:${SID}`;
  sync.markDeleted([id]);
  memory.deleteThreads([id]);
  sync.state.files = {}; // even a full re-read (e.g. lost state) doesn't bring it back
  sync.scan('claude-code');
  sync.stop();
  assert.strictEqual(memory.getThread(id), null);
  touch(file, claudeCodeLog({ extraTurn: true }));
  sync.scan('claude-code');
  sync.stop();
  assert(memory.getThread(id), 'back once the session went on');
});

test('forgetting a source turns its sync off; turning it on again brings everything back', () => {
  const { memory, make } = setup();
  const sync = make();
  sync.setEnabled('claude-code', true);
  sync.forgetSource('claude-code');
  memory.deleteSource('claude-code');
  assert.strictEqual(sync.status().sources['claude-code'].enabled, false);
  sync.setEnabled('claude-code', true);
  sync.stop();
  assert.strictEqual(memory.countBySource()['claude-code'], 1);
});

test('the watcher picks up a session as it is written', async () => {
  const { memory, file, make } = setup();
  const sync = make();
  sync.setEnabled('claude-code', true);
  const updated = new Promise((resolve) => sync.on('synced', resolve));
  setTimeout(() => fs.appendFileSync(file, jsonl([
    { type: 'user', sessionId: SID, timestamp: '2026-03-02T11:00:00Z', message: { role: 'user', content: 'And the tax?' } },
    { type: 'assistant', sessionId: SID, timestamp: '2026-03-02T11:00:03Z', message: { id: 'm9', role: 'assistant', content: [{ type: 'text', text: 'Tax is added last.' }] } }
  ])), 100);
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('no sync within 10 s')), 10000));
  try {
    const result = await Promise.race([updated, timeout]);
    assert.strictEqual(result.updated, 1);
    assert(memory.getThread(`claude-code:${SID}`).messages.some((m) => m.text === 'Tax is added last.'));
  } finally {
    sync.stop();
  }
});

done();
