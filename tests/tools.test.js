// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const path = require('path');
const assert = require('assert');
const { test, done, stubElectron, ROOT } = require('./helpers');

stubElectron();
const client = require(path.join(ROOT, 'src/main/ollama/ollama-client'));
const agentLoop = require(path.join(ROOT, 'src/main/ollama/agent-loop'));
const { executeTool, buildMessages } = client._internals;

const MEMORY_TOOLS = ['get_current_time', 'list_chat_resources', 'read_chat_resource', 'search_memory'];

test('the model gets only the memory tools, all read-only', () => {
  const tools = agentLoop.buildToolSet({ executeTool: async () => '', onStatus() {} });
  assert.deepStrictEqual(Object.keys(tools).sort(), MEMORY_TOOLS);
});

test('tools that were removed (web, project folder, file changes) are unknown', async () => {
  for (const name of ['web_search', 'fetch_web_page', 'read_file', 'list_directory', 'search_files', 'git_log', 'write_file', 'edit_file']) {
    const out = await executeTool(name, { query: 'x', rel_path: 'a.txt', url: 'https://example.com' }, () => {}, null);
    assert(/Unknown tool/.test(out), `${name}: ${out}`);
  }
});

test('search_memory searches the whole history except the current chat', async () => {
  let asked = null;
  client.setMemorySearch(async (query, opts) => {
    asked = { query, opts };
    return { passages: [{ sourceName: 'Claude', title: 'Database choice', date: '2026-03-02', text: 'We picked PostgreSQL.' }], note: null };
  });
  const out = await executeTool('search_memory', { q: 'database choice' }, () => {}, 'chat-1');
  assert.strictEqual(asked.query, 'database choice', 'the "q" alias is understood');
  assert.deepStrictEqual(asked.opts.excludeThreadIds, ['chat-1']);
  assert(/\[H1\] Claude · "Database choice" · 2026-03-02/.test(out) && /PostgreSQL/.test(out), out);

  client.setMemorySearch(async () => ({ passages: [], note: null }));
  assert(/never invent one/.test(await executeTool('search_memory', { query: 'nothing' }, () => {}, 'chat-1')));
  client.setMemorySearch(null);
});

test('printed tool-call JSON is recognised and can be stripped from prose', () => {
  const names = ['search_memory', 'read_chat_resource'];
  const text = 'Let me check.\n{"name": "search_memory", "arguments": {"query": "x"}}\nDone.';
  assert.strictEqual(agentLoop.tryParseFallbackToolCalls(text, names).length, 1);
  assert.strictEqual(agentLoop.stripToolCallJson(text, names), 'Let me check.\n\nDone.');
  assert.strictEqual(agentLoop.tryParseFallbackToolCalls('{"name": "web_search", "arguments": {}}', names).length, 0);
});

test('the prompt keeps Athar to the user\'s history', () => {
  const system = (ctx) => buildMessages('hi', ctx, []).find((m) => m.role === 'system').content;
  const withTools = system({ toolsAvailable: true });
  assert(/private memory of their AI conversations/.test(withTools), withTools.slice(0, 200));
  assert(/nothing to do with their history[^]*don't answer it/.test(withTools));
  assert(/search_memory/.test(withTools) && !/web|project folder/i.test(withTools));
  const noTools = system({ toolsAvailable: false });
  assert(/NO TOOLS/.test(noTools) && /they can search it in the Memory view/.test(noTools));
});

test('memories go next to the new message, never into the saved chat', () => {
  const msgs = buildMessages('What did we decide?', {
    toolsAvailable: true,
    passages: [{ sourceName: 'ChatGPT', title: 'Stack', date: '2026-01-05', text: 'Use SQLite for now.', threadId: 't1' }]
  }, [{ role: 'user', text: 'What did we decide?' }]);
  const last = msgs[msgs.length - 1].content;
  assert(last.startsWith('What did we decide?'));
  assert(/Use SQLite for now/.test(last) && /cite it like \[M1\]/.test(last), last);
});

done();
