// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const path = require('path');
const assert = require('assert');
const { test, done, stubElectron, ROOT } = require('./helpers');

stubElectron();
const cc = require(path.join(ROOT, 'src/main/ollama/chat-context'));
const client = require(path.join(ROOT, 'src/main/ollama/ollama-client'));

test('an apology that opens the first reply of a chat is taken out; later ones are kept', () => {
  const first = [{ role: 'user', text: 'does w3schools offer arabic content?' }];
  assert.strictEqual(cc.stripUnpromptedApology('I apologize for the oversight. W3Schools is in English.', first), 'W3Schools is in English.');
  assert.strictEqual(cc.stripUnpromptedApology('I apologize for that oversight. Let me clarify based on the information I have:\nW3Schools is in English.', first), 'W3Schools is in English.');
  assert.strictEqual(cc.stripUnpromptedApology('أعتذر عن الخطأ السابق. موقع W3Schools باللغة الإنجليزية.', first), 'موقع W3Schools باللغة الإنجليزية.');
  assert.strictEqual(cc.stripUnpromptedApology('Sorry, I cannot help with that.', first), 'Sorry, I cannot help with that.', 'not an apology for a mistake');
  const later = [...first, { role: 'assistant', text: 'Yes it does.' }, { role: 'user', text: 'are you sure?' }];
  assert.strictEqual(cc.stripUnpromptedApology('I apologize for the mistake. It does not.', later), 'I apologize for the mistake. It does not.', 'a real correction keeps its apology');
});

test('text cost: non-Latin scripts count double', () => {
  assert.strictEqual(cc.textCost('hello'), 5);
  assert.strictEqual(cc.textCost('مرحبا'), 10);
  assert.strictEqual(cc.textCost(''), 0);
  assert.strictEqual(cc.messageCost({ role: 'user', content: 'hi' }), 2);
});

test('history fits the context: newest turns kept, oldest dropped, the current message always whole', () => {
  const turn = (role, n, extra = {}) => ({ role, content: `${role}-${n} `.padEnd(1000, 'x'), ...extra });
  const history = [turn('user', 1), turn('assistant', 1), turn('user', 2), turn('assistant', 2), { role: 'user', content: 'now'.padEnd(50000, '!') }];
  // Everything fits
  let r = cc.fitHistory(history, 10000);
  assert.strictEqual(r.messages.length, 5);
  assert.strictEqual(r.dropped, 0);
  // Room for two turns: the newest pair stays, and the current message is never cut
  r = cc.fitHistory(history, 2100);
  assert.deepStrictEqual(r.messages.map((m) => m.content.slice(0, 11)), ['user-2 xxxx', 'assistant-2', 'now!!!!!!!!']);
  assert.strictEqual(r.messages[2].content.length, 50000);
  // No room: only the current message
  r = cc.fitHistory(history, -500);
  assert.strictEqual(r.messages.length, 1);
  assert.strictEqual(r.dropped, 4);
});

test('history: the turn where room runs out is shortened, and the result starts with the user', () => {
  const long = { role: 'user', content: `START ${'a'.repeat(20000)} END` };
  const reply = { role: 'assistant', content: 'short reply' };
  const r = cc.fitHistory([long, reply, { role: 'user', content: 'and?' }], 3000);
  assert.strictEqual(r.shortened, 1);
  const cut = r.messages[0].content;
  assert(cut.startsWith('START') && cut.endsWith('END'), 'start and end kept');
  assert(/characters of this earlier message left out/.test(cut));
  assert(cc.textCost(cut) <= 3000);
  // A reply left without the question that led to it is dropped too
  const r2 = cc.fitHistory([{ role: 'user', content: 'q'.repeat(5000) }, { role: 'assistant', content: 'a'.repeat(100) }, { role: 'user', content: 'next' }], 300);
  assert.deepStrictEqual(r2.messages.map((m) => m.role), ['user']);
});

test('buildMessages fits a long chat into a small local context', () => {
  const history = [];
  for (let i = 0; i < 12; i++) history.push({ role: i % 2 ? 'assistant' : 'user', text: `turn ${i} `.padEnd(8000, 'z') });
  history.push({ role: 'user', text: 'What did we decide?' });
  const msgs = client._internals.buildMessages('What did we decide?', { toolsAvailable: true }, history);
  const total = msgs.reduce((n, m) => n + cc.textCost(m.content), 0);
  assert(total <= 16384 * 4 * 0.75, `prompt ${total} chars fits a 16K context with room for the answer`);
  assert.strictEqual(msgs[msgs.length - 1].content.split('\n')[0], 'What did we decide?');
  assert(msgs.some((m) => m.content.startsWith('turn 11')), 'the newest earlier turn is kept');
  assert(!msgs.some((m) => m.content.startsWith('turn 0 ')), 'the oldest is dropped');
  // A cloud model gets the whole conversation
  const cloudMsgs = client._internals.buildMessages('What did we decide?', { toolsAvailable: true, wholeConversation: true }, history);
  assert.strictEqual(cloudMsgs.length, 14);
});

done();
