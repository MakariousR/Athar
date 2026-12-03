// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const path = require('path');
const assert = require('assert');
const { test, done, ROOT } = require('./helpers');

const { computeWrapped, topTopics, persona } = require(path.join(ROOT, 'src/main/memory/wrapped'));

/** A thread started at a local date/hour, with n exchanges. */
function thread(id, source, title, y, m, d, h, n = 1, words = 'one two three') {
  const t = new Date(y, m, d, h).getTime() / 1000;
  const messages = [];
  for (let i = 0; i < n; i++) {
    messages.push({ role: 'user', text: words, createTime: t + i * 60 });
    messages.push({ role: 'assistant', text: `${words} ${words}`, createTime: t + i * 60 + 30 });
  }
  return { id, source, title, createTime: t, updateTime: t + n * 60, messages };
}

const NOW = new Date(2026, 11, 3, 12);
const corpus = [
  thread('a', 'chatgpt', 'Docker compose networking', 2026, 0, 5, 23, 3),
  thread('b', 'chatgpt', 'Docker volumes explained', 2026, 0, 6, 22),
  thread('c', 'chatgpt', 'Sourdough starter tips', 2026, 2, 1, 21),
  thread('d', 'claude', 'React state management', 2026, 2, 2, 23, 10),
  thread('e', 'claude', 'React hooks question', 2026, 2, 3, 1),
  thread('f', 'claude', 'Machine learning basics', 2026, 2, 4, 0),
  thread('g', 'claude-code', 'Machine learning pipeline (ml-app)', 2026, 2, 9, 2),
  thread('h', 'gemini', 'Sourdough hydration', 2026, 5, 10, 14),
  thread('old1', 'chatgpt', 'Old chat', 2025, 4, 1, 10),
  thread('old2', 'chatgpt', 'Older chat', 2025, 4, 2, 10)
];

test('counts the chosen year only, and compares it with the year before', () => {
  const w = computeWrapped(corpus, { now: NOW });
  assert.strictEqual(w.year, 2026);
  assert.deepStrictEqual(w.years, [2026, 2025]);
  assert.strictEqual(w.conversations, 8);
  assert.strictEqual(w.previousYear.conversations, 2);
  assert.strictEqual(w.previousYear.change, 3);
  assert.strictEqual(w.messages, 2 * (3 + 1 + 1 + 10 + 1 + 1 + 1 + 1));
  assert.strictEqual(w.months[2], 5);
  assert.strictEqual(w.busiestMonth.name, 'March');
  assert.strictEqual(computeWrapped(corpus, { year: 2025, now: NOW }).conversations, 2);
});

test('days, streaks and words', () => {
  const w = computeWrapped(corpus, { now: NOW });
  // Jan 5, 6 · Mar 1, 2, 3, 4, 9 · Jun 10 (messages of one thread can run past midnight: all on its start day here)
  assert.strictEqual(w.activeDays, 8);
  assert.deepStrictEqual(w.streak, { days: 4, end: '2026-03-04' });
  assert.strictEqual(w.yourWords, 3 * w.yourMessages);
  assert.strictEqual(w.aiWords, 2 * w.yourWords);
});

test('a night owl: most messages after 10 PM', () => {
  const w = computeWrapped(corpus, { now: NOW });
  assert.strictEqual(w.persona.name, 'Night owl');
  assert.strictEqual(w.peakHour, 23);
  const hours = new Array(24).fill(0);
  hours[7] = 10;
  assert.strictEqual(persona(hours).name, 'Early bird');
  hours[14] = 20;
  assert.strictEqual(persona(hours).name, 'Daytime builder');
});

test('topics come from titles, phrases before words, counted once per conversation', () => {
  const topics = topTopics(corpus.filter((t) => t.id.length === 1));
  const names = topics.map((t) => t.topic);
  assert(names.includes('machine learning'), 'a recurring two-word phrase is one topic');
  assert(!names.includes('machine') && !names.includes('learning'), 'its words are not listed again');
  for (const t of ['docker', 'react', 'sourdough']) assert(names.includes(t), `${t} is a topic`);
  assert(!names.includes('explained') && !names.includes('question') && !names.includes('tips'), 'filler words are not topics');
  assert.strictEqual(topics.find((t) => t.topic === 'react').count, 2);
});

test('which assistant was used for what', () => {
  const w = computeWrapped(corpus, { now: NOW });
  const by = Object.fromEntries(w.sources.map((s) => [s.source, s.topic]));
  assert.strictEqual(w.sources[0].source, 'chatgpt'); // 3, then claude 3: ties keep insertion order
  assert.strictEqual(by.chatgpt, 'docker');
  assert.strictEqual(by.claude, 'react');
});

test('highlights: the longest and the first conversation of the year', () => {
  const w = computeWrapped(corpus, { now: NOW });
  assert.strictEqual(w.longest.id, 'd');
  assert.strictEqual(w.longest.messages, 20);
  assert.strictEqual(w.first.id, 'a');
});

test('Arabic titles: matched in any spelling, shown as written', () => {
  const ar = [
    thread('1', 'chatgpt', 'وصفة الكبسة', 2026, 1, 1, 12),
    thread('2', 'chatgpt', 'وصفه كبسة الدجاج', 2026, 1, 2, 12)
  ];
  const topics = computeWrapped(ar, { now: NOW }).topics.map((t) => t.topic);
  assert(topics.includes('وصفة'), `got ${topics.join(', ')}`);
});

test('no history: empty, with no years', () => {
  assert.deepStrictEqual(computeWrapped([], { now: NOW }), { empty: true, years: [] });
});

test('a year with no conversations yet falls back to the latest one that has some', () => {
  const w = computeWrapped(corpus.filter((t) => t.id.startsWith('old')), { now: NOW });
  assert.strictEqual(w.year, 2025);
  assert.strictEqual(w.inProgress, false);
});

done();
