// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// Live sync from Google's agents: Gemini CLI and Antigravity.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test, done, tempDir, ROOT } = require('./helpers');

const { parseGeminiCliSession, parseAntigravitySession, pbtxtString } = require(path.join(ROOT, 'src/main/parser/agent-log-parser'));
const { sourceDefs, listSessionFiles, LiveSync } = require(path.join(ROOT, 'src/main/sync/live-sync'));
const { MemoryIndex } = require(path.join(ROOT, 'src/main/memory/memory-index'));

const jsonl = (lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };

// ─── Gemini CLI ──────────────────────────────────────────────────────────────

const HEADER = { sessionId: 'a2a-server', projectHash: 'e6eabf84', startTime: '2026-07-14T13:43:46.348Z', lastUpdated: '2026-07-14T13:43:46.348Z', kind: 'main' };
const CONTEXT = { id: 'ctx', timestamp: '2026-07-14T13:43:46.352Z', type: 'user', content: [{ text: '<session_context>\nThis is the Gemini CLI.\n</session_context>' }] };

function geminiCliLog() {
  return jsonl([
    HEADER,
    { $set: { messages: [CONTEXT], lastUpdated: '2026-07-14T13:43:46.352Z' } },
    { id: 'u1', timestamp: '2026-07-14T13:44:00.000Z', type: 'user', content: [{ text: 'Why does the bakery test fail?' }] },
    { id: 'g1', timestamp: '2026-07-14T13:44:05.000Z', type: 'gemini', content: [{ text: 'Let me look.', thought: false }, { text: 'hidden reasoning', thought: true }],
      toolCalls: [{ id: 't1', name: 'run_shell_command', args: { command: 'npm test' }, status: 'success', timestamp: '2026-07-14T13:44:06.000Z' },
        { id: 't2', name: 'read_file', args: { absolute_path: 'src/a.js' }, status: 'success', timestamp: '2026-07-14T13:44:07.000Z' }] },
    { id: 'i1', timestamp: '2026-07-14T13:44:08.000Z', type: 'info', content: 'Request cancelled.' },
    { id: 'g2', timestamp: '2026-07-14T13:44:10.000Z', type: 'gemini', content: 'A wrong first answer.' },
    { $rewindTo: 'g2' }, // the user rewound: g2 is gone
    { id: 'g3', timestamp: '2026-07-14T13:44:20.000Z', type: 'gemini', content: 'The date parser expects UTC.',
      toolCalls: [{ id: 't3', name: 'replace', args: { file_path: 'src/date.js' }, status: 'success', timestamp: '2026-07-14T13:44:21.000Z' }] },
    { $patch: { id: 'g3', content: [{ text: 'The date parser expects UTC; I fixed it.' }] } },
    { id: 'u2', timestamp: '2026-07-14T13:45:00.000Z', type: 'user', content: 'Thanks!' },
    { $patch: { removeIds: ['u2'] } },
    { $set: { summary: 'Fix the bakery date test' } }
  ]);
}

test('Gemini CLI: the change log is replayed (rewind, patch, removal) and only the conversation is kept', () => {
  const file = path.join('C:/Users/x/.gemini/tmp/bakery/chats/session-2026-07-14T13-43-a2a-serv.jsonl');
  const t = parseGeminiCliSession(geminiCliLog(), file);
  assert.strictEqual(t.source, 'gemini-cli');
  assert.strictEqual(t.title, 'Fix the bakery date test (bakery)', 'the saved summary, and the project folder');
  assert.strictEqual(t.id, 'gemini-cli:bakery:session-2026-07-14T13-43-a2a-serv');
  assert.deepStrictEqual(t.messages.map((m) => m.role), ['user', 'assistant']);
  assert.strictEqual(t.messages[0].text, 'Why does the bakery test fail?', 'the injected session context is left out');
  const reply = t.messages[1].text;
  assert(/Let me look\./.test(reply) && !/hidden reasoning/.test(reply), 'thoughts are not the answer');
  assert(/_Ran_ `npm test`/.test(reply) && !/read_file|src\/a\.js/.test(reply), 'a command is noted; reading a file is not');
  assert(!/wrong first answer/.test(reply), 'rewound messages are gone');
  assert(/I fixed it/.test(reply) && /_Edited src\/date\.js_/.test(reply), 'the patched text and the edit');
  assert(!/Thanks/.test(JSON.stringify(t.messages)) && !/cancelled/.test(reply), 'removed messages and CLI notices are gone');
  assert.strictEqual(t.createTime, Date.parse(HEADER.startTime) / 1000);
});

test('Gemini CLI: sessions sharing one sessionId stay separate; an older .json file and a setup-only session', () => {
  const a = parseGeminiCliSession(geminiCliLog(), '/h/.gemini/tmp/bakery/chats/session-2026-07-14T13-43-a2a-serv.jsonl');
  const b = parseGeminiCliSession(geminiCliLog(), '/h/.gemini/tmp/bakery/chats/session-2026-07-14T13-44-a2a-serv.jsonl');
  assert.notStrictEqual(a.id, b.id);

  const legacy = JSON.stringify({ ...HEADER, projectHash: 'a'.repeat(64), messages: [
    { id: 'u', timestamp: '2026-03-01T10:00:00Z', type: 'user', content: 'Plan the API' },
    { id: 'g', timestamp: '2026-03-01T10:00:05Z', type: 'gemini', content: 'Use REST.' }
  ] });
  const old = parseGeminiCliSession(legacy, `/h/.gemini/tmp/${'a'.repeat(64)}/chats/session-2026-03-01T10-00-abcd.json`);
  assert.strictEqual(old.title, 'Plan the API', 'a hash folder is not a project name');
  assert.strictEqual(old.messages.length, 2);

  assert.strictEqual(parseGeminiCliSession(jsonl([HEADER, { $set: { messages: [CONTEXT] } }]), '/h/x/chats/session-1.jsonl'), null, 'no exchange yet');
});

// ─── Antigravity ─────────────────────────────────────────────────────────────

function antigravityTranscript({ cut = false } = {}) {
  return jsonl([
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-08T17:49:21Z',
      content: '<USER_REQUEST>\nreview tutorial.ipynb\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-11-08T19:49:21+02:00\n</ADDITIONAL_METADATA>' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-08T17:49:22Z',
      tool_calls: [{ name: 'run_command', args: { CommandLine: '"dir"', WaitMsBeforeAsync: '5000', toolSummary: '"List directory contents"' } }] },
    { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-08T17:49:26Z', content: 'Command output: secret.txt …' },
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-08T17:50:00Z',
      tool_calls: [{ name: 'write_to_file', args: { TargetFile: '"C:\\\\work\\\\fix.py"', Overwrite: 'false', CodeContent: '"print(1)"' } }] },
    { step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-08T17:51:00Z',
      content: cut ? 'Here is the review, cut' : 'Here is the review, in full: the leakage comes from the target encoder.', ...(cut ? { truncated_fields: ['content'] } : {}) },
    { step_index: 5, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: '2026-11-08T17:51:01Z', content: 'Checkpoint saved.' }
  ]);
}

function antigravityHome({ titleLine = 'title:"Tutorial Notebook Code Review" last_user_view_time:{seconds:1}' } = {}) {
  const gemini = tempDir('cm-gemini-');
  const brain = path.join(gemini, 'antigravity', 'brain');
  const id = '829b94cc-27bb-4ffd-a9c3-915100f89134';
  const logs = path.join(brain, id, '.system_generated', 'logs');
  write(path.join(logs, 'transcript.jsonl'), antigravityTranscript({ cut: true }));
  write(path.join(logs, 'transcript_full.jsonl'), antigravityTranscript());
  write(path.join(logs, 'chunks', 'transcript', '00000000.jsonl'), antigravityTranscript());
  write(path.join(brain, id, 'scratch', 'transcript.jsonl'), 'not a session');
  if (titleLine) write(path.join(gemini, 'antigravity', 'annotations', `${id}.pbtxt`), titleLine);
  return { gemini, brain, id, logs };
}

test('Antigravity: the request, the replies and one line per command or file; tool output is left out', () => {
  const { id, logs } = antigravityHome();
  const full = path.join(logs, 'transcript_full.jsonl');
  const t = parseAntigravitySession(fs.readFileSync(full, 'utf8'), full);
  assert.strictEqual(t.id, `antigravity:${id}`);
  assert.strictEqual(t.source, 'antigravity');
  assert.strictEqual(t.title, 'Tutorial Notebook Code Review', 'the title Antigravity gave it');
  assert.strictEqual(t.messages[0].text, 'review tutorial.ipynb', 'only what the user typed');
  const reply = t.messages[1].text;
  assert(/_Ran_ `dir`/.test(reply), 'JSON-encoded arguments are decoded');
  assert(/_Created C:\\work\\fix\.py_/.test(reply), reply);
  assert(/in full: the leakage/.test(reply), 'the whole reply, from the full transcript');
  assert(!/secret\.txt|Checkpoint|print\(1\)/.test(reply), 'tool output, system notes and file contents are left out');
  assert.strictEqual(t.createTime, Date.parse('2026-11-08T17:49:21Z') / 1000);

  const short = path.join(logs, 'transcript.jsonl');
  assert.strictEqual(parseAntigravitySession(fs.readFileSync(short, 'utf8'), short), null, 'the cut-short transcript is skipped when a full one exists');
  fs.unlinkSync(full);
  assert(/review, cut/.test(parseAntigravitySession(fs.readFileSync(short, 'utf8'), short).messages[1].text), '…and read when it is the only one');
});

test('Antigravity titles: escaped text is decoded; without a title the first request is used', () => {
  assert.strictEqual(pbtxtString('Caf\\303\\251 \\"plan\\" \\330\\247\\331\\204'), 'Café "plan" ال');
  const { logs } = antigravityHome({ titleLine: null });
  const full = path.join(logs, 'transcript_full.jsonl');
  assert.strictEqual(parseAntigravitySession(fs.readFileSync(full, 'utf8'), full).title, 'review tutorial.ipynb');
});

// ─── Live sync ───────────────────────────────────────────────────────────────

test('live sync finds only real session files, and turning a source on brings each conversation in once', () => {
  const { gemini } = antigravityHome();
  write(path.join(gemini, 'tmp', 'bakery', 'chats', 'session-2026-07-14T13-43-a2a-serv.jsonl'), geminiCliLog());
  write(path.join(gemini, 'tmp', 'bakery', 'chats', 'a2a-server', 'subagent.jsonl'), geminiCliLog()); // a subagent: not a conversation
  write(path.join(gemini, 'tmp', 'bakery', 'logs.json'), '[]');
  const defs = sourceDefs({ home: path.dirname(gemini) });
  defs['gemini-cli'].dir = path.join(gemini, 'tmp');
  defs.antigravity.dir = path.join(gemini, 'antigravity', 'brain');

  assert.deepStrictEqual(listSessionFiles(defs['gemini-cli']), [path.join('bakery', 'chats', 'session-2026-07-14T13-43-a2a-serv.jsonl')]);
  assert.deepStrictEqual(listSessionFiles(defs.antigravity).map((f) => path.basename(f)).sort(), ['transcript.jsonl', 'transcript_full.jsonl'],
    'the transcripts only: not chunks/ or scratch/');

  const memory = new MemoryIndex({ dir: tempDir('cm-mem-'), embedTexts: async (texts) => texts.map(() => [1, 0, 0]), embedModel: 'fake' });
  const sync = new LiveSync({ memory, statePath: path.join(tempDir('cm-sync-'), 'sync.json'), defs });
  const st = sync.setEnabled('antigravity', true);
  sync.setEnabled('gemini-cli', true);
  sync.stop();
  assert.strictEqual(st.sources.antigravity.conversations, 1);
  assert.deepStrictEqual(memory.allThreads().map((t) => t.source).sort(), ['antigravity', 'gemini-cli']);
});

done();
