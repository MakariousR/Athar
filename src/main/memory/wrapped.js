// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * "Wrapped": a year of the user's AI conversations in numbers, computed from
 * the memory on this computer. Nothing is sent anywhere and no model runs:
 * counts, times of day and the words in conversation titles (which the
 * assistants already write as short topic summaries).
 *
 * Times are the computer's local time, so "night owl" means the user's night.
 */
const { normalizeArabicText } = require('../utils/text-normalizer');

const { SOURCE_NAMES: MEMORY_SOURCE_NAMES } = require('./memory-index');

const SOURCE_NAMES = { ...MEMORY_SOURCE_NAMES, app: 'Athar' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NOVEL_WORDS = 90000; // a typical novel

// Title words that say nothing about the topic
const STOP = new Set(`
a an the and or but if of to in on at by for with from into onto about over under as is are was were be been being am do does did
doing have has had having it its this that these those there here what which who whom whose when where why how can could should
would will shall may might must not no yes vs versus via per than then so too very just also more most less least much many
any some all each every both few other such own same new old using use used make making made get getting got help helping
need needs want wants way ways best good better simple quick basic full complete general overview explained explanation guide
question questions request requests answer answers issue issues problem problems chat conversation untitled session discussion
tips idea ideas thing things stuff part step steps example examples list create creating build building write writing fix fixing
basics beginner beginners intro introduction tutorial draft notes summary
understanding understand between within without your you my me i we our us he she they them their his her
`.split(/\s+/).filter(Boolean));
const AR_STOP = new Set(['من', 'في', 'على', 'الى', 'عن', 'ما', 'ماذا', 'هل', 'كيف', 'هذا', 'هذه', 'ذلك', 'التي', 'الذي', 'مع', 'او', 'ثم', 'كل', 'بين', 'عند', 'لماذا', 'اين', 'متى', 'محادثه', 'سؤال', 'طلب']);

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const threadTime = (t) => t.createTime || t.updateTime || (t.messages.find((m) => m.createTime) || {}).createTime || null;
const wordCount = (s) => (String(s || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;

/** Topic words of a title, lowercase, stop words and numbers dropped. Arabic spellings are matched normalised. */
function titleTokens(title, labels = null) {
  const out = [];
  for (const raw of String(title || '').toLowerCase().match(/[\p{L}][\p{L}\p{N}+#.-]*/gu) || []) {
    const word = raw.replace(/[.-]+$/, '');
    const key = normalizeArabicText(word);
    const arabic = /[؀-ۿ]/.test(key);
    if (key.length < 3 || (arabic ? AR_STOP.has(key) : STOP.has(key))) continue;
    if (labels && !labels.has(key)) labels.set(key, word); // shown as first written
    out.push(key);
  }
  return out;
}

/**
 * The topics that come up in the most conversations: two-word phrases that
 * recur ("machine learning"), else single words. Counted once per conversation.
 */
function topTopics(threads, limit = 8) {
  const uni = new Map();
  const bi = new Map();
  const labels = new Map();
  for (const t of threads) {
    const toks = titleTokens(t.title, labels);
    for (const w of new Set(toks)) uni.set(w, (uni.get(w) || 0) + 1);
    const pairs = new Set();
    for (let i = 0; i + 1 < toks.length; i++) if (toks[i] !== toks[i + 1]) pairs.add(`${toks[i]} ${toks[i + 1]}`);
    for (const p of pairs) bi.set(p, (bi.get(p) || 0) + 1);
  }
  const picked = [];
  const used = new Set();
  // A phrase wins over its words when it accounts for most uses of both
  // ("machine learning"), not when one word has many phrases ("react hooks",
  // "react state" → "react"). A word is in one topic at most.
  for (const [phrase, n] of [...bi].sort((a, b) => b[1] - a[1])) {
    if (n < 2) break;
    const [a, b] = phrase.split(' ');
    if (used.has(a) || used.has(b)) continue;
    if (n >= 0.6 * Math.max(uni.get(a), uni.get(b))) {
      picked.push({ topic: phrase, count: n });
      used.add(a);
      used.add(b);
    }
  }
  for (const [w, n] of uni) {
    if (used.has(w)) continue;
    if (n < 2 && threads.length > 5) continue;
    picked.push({ topic: w, count: n });
  }
  const label = (topic) => topic.split(' ').map((w) => labels.get(w) || w).join(' ');
  return picked
    .sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic))
    .slice(0, limit)
    .map((p) => ({ ...p, topic: label(p.topic) }));
}

/** The topic most particular to each assistant: frequent there, rarer elsewhere. */
function topicBySource(threads, sources) {
  if (sources.length < 2) return {};
  const total = new Map();
  const per = new Map();
  const labels = new Map();
  for (const t of threads) {
    for (const w of new Set(titleTokens(t.title, labels))) {
      total.set(w, (total.get(w) || 0) + 1);
      if (!per.has(t.source)) per.set(t.source, new Map());
      const m = per.get(t.source);
      m.set(w, (m.get(w) || 0) + 1);
    }
  }
  const out = {};
  const taken = new Set();
  for (const { source } of sources) {
    const m = per.get(source);
    if (!m) continue;
    let best = null;
    for (const [w, n] of m) {
      if (n < 2 || taken.has(w)) continue;
      const score = n * (n / total.get(w));
      if (!best || score > best.score) best = { topic: w, score };
    }
    if (best) { out[source] = labels.get(best.topic) || best.topic; taken.add(best.topic); }
  }
  return out;
}

/** A name for when someone talks to AI most, from the hour with the most messages. */
function persona(hours) {
  const total = hours.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const share = (from, to) => {
    let n = 0;
    for (let h = from; h !== to; h = (h + 1) % 24) n += hours[h];
    return n / total;
  };
  const peak = hours.indexOf(Math.max(...hours));
  if (share(22, 5) >= 0.3 || peak >= 22 || peak < 5) return { name: 'Night owl', line: 'Your best questions come after dark.' };
  if (peak < 9) return { name: 'Early bird', line: 'You think out loud before the day begins.' };
  if (peak < 12) return { name: 'Morning thinker', line: 'Mornings are when you get things figured out.' };
  if (peak < 17) return { name: 'Daytime builder', line: 'AI is part of your working day.' };
  return { name: 'Evening explorer', line: 'Evenings are for following your curiosity.' };
}

function longestStreak(days) {
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let prev = null;
  let bestEnd = null;
  for (const d of sorted) {
    const t = Date.parse(`${d}T12:00:00`);
    run = prev !== null && Math.round((t - prev) / 86400000) === 1 ? run + 1 : 1;
    if (run > best) { best = run; bestEnd = d; }
    prev = t;
  }
  return { days: best, end: bestEnd };
}

/**
 * @param {object[]} allThreads  memory threads ({ id, title, source, createTime, messages[{ role, text, createTime }] })
 * @param {object}   [opts]
 * @param {number}   [opts.year]  default: this year if it has conversations, else the latest that does
 * @param {Date}     [opts.now]
 */
function computeWrapped(allThreads, { year = null, now = new Date() } = {}) {
  const byYear = new Map();
  for (const t of allThreads) {
    const time = threadTime(t);
    if (!time) continue;
    const y = new Date(time * 1000).getFullYear();
    byYear.set(y, (byYear.get(y) || 0) + 1);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  if (years.length === 0) return { empty: true, years: [] };
  if (!year || !byYear.has(year)) year = byYear.has(now.getFullYear()) ? now.getFullYear() : years[0];

  const threads = allThreads.filter((t) => {
    const time = threadTime(t);
    return time && new Date(time * 1000).getFullYear() === year;
  });

  const months = new Array(12).fill(0);
  const weekdays = new Array(7).fill(0);
  const hours = new Array(24).fill(0);
  const days = new Map();
  const sourceCounts = new Map();
  let messages = 0;
  let yourMessages = 0;
  let yourWords = 0;
  let aiWords = 0;
  let longest = null;
  let first = null;

  for (const t of threads) {
    const start = new Date(threadTime(t) * 1000);
    months[start.getMonth()]++;
    sourceCounts.set(t.source, (sourceCounts.get(t.source) || 0) + 1);
    messages += t.messages.length;
    if (!longest || t.messages.length > longest.messages.length) longest = t;
    if (!first || threadTime(t) < threadTime(first)) first = t;
    for (const m of t.messages) {
      if (m.role === 'user') {
        yourMessages++;
        yourWords += wordCount(m.text);
        const when = new Date((m.createTime || threadTime(t)) * 1000);
        if (when.getFullYear() !== year) continue;
        hours[when.getHours()]++;
        weekdays[when.getDay()]++;
        const key = dayKey(when);
        days.set(key, (days.get(key) || 0) + 1);
      } else {
        aiWords += wordCount(m.text);
      }
    }
  }

  const sources = [...sourceCounts]
    .map(([source, count]) => ({ source, name: SOURCE_NAMES[source] || source, count, share: count / threads.length }))
    .sort((a, b) => b.count - a.count);
  const bySource = topicBySource(threads, sources);
  for (const s of sources) s.topic = bySource[s.source] || null;

  const busiestMonth = months.indexOf(Math.max(...months));
  const busiestWeekday = weekdays.some(Boolean) ? weekdays.indexOf(Math.max(...weekdays)) : null;
  const peakHour = hours.some(Boolean) ? hours.indexOf(Math.max(...hours)) : null;
  const busiestDay = [...days].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || null;
  const prev = byYear.get(year - 1) || 0;
  const summary = (t) => t && ({
    id: t.id, title: t.title, source: t.source, sourceName: SOURCE_NAMES[t.source] || t.source,
    messages: t.messages.length, date: dayKey(new Date(threadTime(t) * 1000))
  });

  return {
    empty: threads.length === 0,
    year,
    years,
    inProgress: year === now.getFullYear(),
    conversations: threads.length,
    messages,
    yourMessages,
    yourWords,
    aiWords,
    novels: { yours: yourWords / NOVEL_WORDS, ai: aiWords / NOVEL_WORDS },
    activeDays: days.size,
    streak: longestStreak(days.keys()),
    busiestDay: busiestDay && { date: busiestDay[0], messages: busiestDay[1] },
    months,
    busiestMonth: { index: busiestMonth, name: MONTHS[busiestMonth], conversations: months[busiestMonth] },
    weekdays,
    busiestWeekday: busiestWeekday === null ? null : { index: busiestWeekday, name: WEEKDAYS[busiestWeekday] },
    hours,
    peakHour,
    persona: persona(hours),
    sources,
    topics: topTopics(threads),
    longest: summary(longest),
    first: summary(first),
    previousYear: prev ? { year: year - 1, conversations: prev, change: (threads.length - prev) / prev } : null
  };
}

module.exports = { computeWrapped, topTopics, titleTokens, persona };
