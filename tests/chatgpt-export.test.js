// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// ChatGPT exports keep more than text: code ChatGPT ran, its output, Canvas
// documents, uploaded files, images and citation markers. Made-up content in
// the structure of a real conversations.json.
const path = require('path');
const assert = require('assert');
const { test, done, ROOT } = require('./helpers');

const { parseChatGptData, cleanChatGptText } = require(path.join(ROOT, 'src/main/parser/chatgpt-parser'));

/** A conversation from a list of [author, content, extra] in order (one branch). */
function conversation(steps, extra = {}) {
  const mapping = {};
  let parent = null;
  steps.forEach(([role, content, more = {}], i) => {
    const id = `n${i}`;
    mapping[id] = { id, parent, children: [], message: { id: `m${i}`, author: { role, ...(more.author || {}) }, create_time: 1782900000 + i, content, ...more, ...(more.author ? { author: { role, ...more.author } } : {}) } };
    if (parent) mapping[parent].children.push(id);
    parent = id;
  });
  return { title: 'Sales', create_time: 1782900000, mapping, current_node: parent, conversation_id: 'c1', ...extra };
}

test('citations and link markers are removed; an entity becomes its name', () => {
  assert.strictEqual(cleanChatGptText('Retail grows in Q4 \ue200cite\ue202turn0search1\ue202turn0search4\ue201, mostly from holidays 【3†source】.'),
    'Retail grows in Q4, mostly from holidays.');
  assert.strictEqual(cleanChatGptText('Ask \ue200entity\ue202["people","Ada Lovelace",{}]\ue201 about it.'), 'Ask Ada Lovelace about it.');
  assert.strictEqual(cleanChatGptText('Price: $5 [link](https://x.y) 【4:0†file.pdf】'), 'Price: $5 [link](https://x.y)');
});

test('code ChatGPT ran and its output become one command; the answer follows in the same message', () => {
  const [t] = parseChatGptData([conversation([
    ['system', { content_type: 'text', parts: [''] }],
    ['user', { content_type: 'text', parts: ['Plot my sales'] }, { metadata: { attachments: [{ name: 'sales.csv', mime_type: 'text/csv' }, { name: 'chart.png', mime_type: 'image/png' }] } }],
    ['assistant', { content_type: 'code', language: 'unknown', text: "df = pd.read_csv('sales.csv')\ndf.describe()" }, { recipient: 'python' }],
    ['tool', { content_type: 'execution_output', text: 'count 12' }, { author: { name: 'python' } }],
    ['assistant', { content_type: 'text', parts: ['Sales grow every month.'] }]
  ])]);
  assert.deepStrictEqual(t.messages.map((m) => m.role), ['user', 'assistant']);
  assert.strictEqual(t.messages[0].text, '**Attached `sales.csv`**\n\nPlot my sales', 'the uploaded file, not the image (it has no text)');
  const reply = t.messages[1].text;
  assert(/^_Ran Python_\n```python\ndf = pd\.read_csv\('sales\.csv'\)\ndf\.describe\(\)\n```\nOutput:\n```\ncount 12\n```\n\nSales grow every month\.$/.test(reply), reply);
});

test('a Canvas document becomes a file; hidden context, custom instructions, searches and thoughts are left out', () => {
  const [t] = parseChatGptData([conversation([
    ['user', { content_type: 'user_editable_context', user_profile: 'I am a baker' }],
    ['user', { content_type: 'text', parts: ['context'] }, { metadata: { is_visually_hidden_from_conversation: true } }],
    ['user', { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'file-service://x' }, 'Draft a plan'] }],
    ['assistant', { content_type: 'thoughts', thoughts: [{ summary: 'thinking', content: 'secret reasoning' }] }],
    ['assistant', { content_type: 'code', text: '{"search_query":[{"q":"bakery plans"}]}' }, { recipient: 'web.run' }],
    ['assistant', { content_type: 'code', text: JSON.stringify({ name: 'Bakery plan', type: 'document', content: '# Plan\n\n- Open at 7' }) }, { recipient: 'canmore.create_textdoc' }],
    ['tool', { content_type: 'text', parts: ["Successfully created text document 'Bakery Plan'"] }, { author: { name: 'canmore.create_textdoc' } }],
    ['assistant', { content_type: 'code', text: JSON.stringify({ updates: [{ pattern: '7', replacement: '8' }] }) }, { recipient: 'canmore.update_textdoc' }],
    ['assistant', { content_type: 'text', parts: ['The plan is in the canvas.'] }]
  ])]);
  assert.deepStrictEqual(t.messages.map((m) => m.role), ['user', 'assistant']);
  assert.strictEqual(t.messages[0].text, '_Image_\n\nDraft a plan');
  const reply = t.messages[1].text;
  assert(reply.startsWith('**Artifact `Bakery plan.md`**\n```markdown\n# Plan\n\n- Open at 7\n```'), reply);
  assert(/_Updated the canvas_/.test(reply) && /The plan is in the canvas\.$/.test(reply));
  assert(!/secret reasoning|bakery plans|Successfully created|baker/.test(JSON.stringify(t.messages)), 'none of ChatGPT\'s own working');
});

done();
