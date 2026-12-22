// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Turns a past conversation, written out as Markdown, into the "pages" the
 * chat's attachment tools read (see tools/resource-tools.js): used by "Ask
 * about this" in the Memory view, which attaches the whole conversation to a
 * new chat so the model can read any part of it.
 */
const path = require('path');
const crypto = require('crypto');

const MAX_CHAR_COUNT = 3_000_000;         // storage cap; the tools cap what each call returns
const LINES_PER_PAGE = 100;               // virtual "page" size
const CHARS_PER_PAGE = 6000;              // ...or this many characters, whichever comes first
const MAX_OUTLINE_ENTRIES = 40;

function sha1Buffer(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

/** Keeps every real line; drops a byte-order mark, Windows line endings and control characters. */
function cleanText(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function shorten(s, n = 70) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function capOutline(entries) {
  if (entries.length <= MAX_OUTLINE_ENTRIES) return entries;
  const step = entries.length / MAX_OUTLINE_ENTRIES;
  return Array.from({ length: MAX_OUTLINE_ENTRIES }, (_, i) => entries[Math.floor(i * step)]);
}

/** The Markdown headings, with the page and line each starts on. */
function buildOutline(pages) {
  const entries = [];
  for (const p of pages) {
    const lines = (p.text || '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(#{1,4})\s+(.+)$/);
      if (m) entries.push({ page: p.page, label: `${'  '.repeat(m[1].length - 1)}${shorten(m[2], 60)} (line ${(p.lineStart || 1) + i})` });
    }
  }
  return capOutline(entries);
}

/**
 * Chunk lines into virtual pages: ≤ LINES_PER_PAGE lines or ≤ CHARS_PER_PAGE
 * chars per page. Lines are never split, so joining pages with '\n'
 * reproduces the file exactly and line numbers stay exact.
 */
function chunkLines(lines) {
  const pages = [];
  let cur = [];
  let curChars = 0;
  let start = 1;
  const push = () => {
    pages.push({ page: pages.length + 1, lineStart: start, lineEnd: start + cur.length - 1, text: cur.join('\n') });
  };
  lines.forEach((ln, idx) => {
    if (cur.length > 0 && (cur.length >= LINES_PER_PAGE || curChars + ln.length + 1 > CHARS_PER_PAGE)) {
      push();
      cur = [];
      curChars = 0;
    }
    if (cur.length === 0) start = idx + 1;
    cur.push(ln);
    curChars += ln.length + 1;
  });
  if (cur.length > 0) push();
  return pages;
}

/** Parses in-memory text as if it were a file called `name` (e.g. "Trip plans (ChatGPT).md"). */
function parseTextContent(name, raw) {
  const buf = Buffer.from(String(raw || ''), 'utf8');
  let text = cleanText(buf.toString('utf8'));
  let truncated = false;
  if (text.length > MAX_CHAR_COUNT) {
    text = text.slice(0, MAX_CHAR_COUNT);
    truncated = true;
  }
  const lines = text.split('\n');
  const pages = chunkLines(lines);
  return {
    success: true,
    name: path.basename(name),
    ext: path.extname(name).toLowerCase(),
    size: buf.length,
    hash: sha1Buffer(buf),
    pages: pages.length > 0 ? pages : [{ page: 1, lineStart: 1, lineEnd: 1, text: '' }],
    pageCount: Math.max(1, pages.length),
    lineCount: lines.length,
    charCount: text.length,
    outline: buildOutline(pages),
    truncated,
    noText: text.trim().length === 0
  };
}

module.exports = { parseTextContent };
