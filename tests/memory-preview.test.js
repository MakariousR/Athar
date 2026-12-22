// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// The Memory list shows the start of each conversation as plain text.
const path = require('path');
const assert = require('assert');
const { test, done, tempDir, fakeEmbed, ROOT } = require('./helpers');
const { MemoryIndex } = require(path.join(ROOT, 'src/main/memory/memory-index'));

test('list previews: no attachment lines, code blocks or Markdown symbols', () => {
  const mem = new MemoryIndex({ dir: tempDir('cm-prev-'), embedTexts: fakeEmbed, embedModel: 'fake' });
  const thread = (id, text) => ({ id, title: id, source: 'claude', createTime: 1700000000, messages: [{ role: 'user', text }, { role: 'assistant', text: 'ok' }] });
  mem.importThreads([
    thread('a', '**Attached `notes.md`**\n```markdown\n# Server notes\n- Port 8080\n```\n\nSet up an **express** server on [port 8080](https://x.y).'),
    thread('b', 'Fix this:\n```js\nconst a = 1;\n```\nplease'),
    thread('c', `${'word '.repeat(60)}end`)
  ], 'claude');
  const byId = Object.fromEntries(mem.listThreads({}).items.map((t) => [t.id, t.preview]));
  assert.strictEqual(byId.a, 'Set up an express server on port 8080.');
  assert.strictEqual(byId.b, 'Fix this: please');
  assert(byId.c.length <= 140 && byId.c.endsWith('…'));
});

done();
