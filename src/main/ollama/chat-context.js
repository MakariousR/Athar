// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Helpers for what the model is sent of the current chat.

// "I apologize for the oversight." at the start of a chat's FIRST reply: there
// is nothing earlier to apologize for — the model is reacting to the app's own
// retry notes (a tool call it printed as text).
const OPENING_APOLOGY_RE = /^\s*(I apologi[sz]e|(I'm |I am )?sorry|My apologies)\b[^.!?\n]{0,60}\b(oversight|confusion|mistake|error|misunderstanding|inconvenience)\b[^.!?\n]*[.!?]\s*(Let me clarify[^.!?\n:]*[.:]\s*)?/i;
const OPENING_APOLOGY_AR_RE = /^\s*(أعتذر|اعتذر|عذرا|عذرًا|آسف|اسف)[^.!؟\n]{0,60}(الخطأ|السهو|اللبس|الالتباس)[^.!؟\n]*[.!؟]\s*/;

function stripUnpromptedApology(text, history) {
  const earlierReply = (history || []).some((m) => m && m.role === 'assistant' && String(m.text || '').trim());
  if (earlierReply) return text;
  const out = String(text || '').replace(OPENING_APOLOGY_RE, '').replace(OPENING_APOLOGY_AR_RE, '');
  return out.trim() ? out.charAt(0).toUpperCase() + out.slice(1) : text;
}

// ─── Fitting the conversation into the context window ────────────────────────
//
// Ollama silently cuts a prompt longer than num_ctx, so the model loses the
// instructions or the start of the chat without anyone knowing. Earlier turns
// are the part that grows without limit (a few long code replies), so they
// get whatever room the system prompt and the current message leave.

/**
 * Rough size of a text in "characters at ~4 per token", the unit every
 * budget in the app uses. Arabic and other non-Latin scripts take about
 * twice as many tokens per character, so they count double.
 *
 * Checked against the tokens Ollama counted (qwen2.5:7b): the estimate is
 * never below the real count — code 1.06×, Egyptian Arabic 1.28×, Arabic
 * mixed with English 1.45×, English prose 1.55× — so history can't overflow
 * the context, at the cost of dropping old turns a little early. Other
 * tokenizers (Llama, Gemma) weren't measured.
 */
function textCost(text) {
  const s = String(text || '');
  let nonAscii = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) nonAscii++;
  return s.length + nonAscii;
}

const MIN_SHORTENED_CHARS = 600; // less than this of a message is not worth keeping

/** A chat message's size in the context. */
function messageCost(msg) {
  return textCost(msg && msg.content);
}

/** The start and end of a long message, with a note in place of the middle. */
function shortenMessage(text, room) {
  const s = String(text || '');
  const keep = Math.max(0, room - 120);
  const head = Math.ceil(keep * 0.6);
  const tail = keep - head;
  return `${s.slice(0, head)}\n\n[… ${s.length - keep} characters of this earlier message left out to fit the context …]\n\n${tail ? s.slice(-tail) : ''}`;
}

/**
 * Keeps the newest turns that fit in `budget` (textCost units) besides the
 * last message, which is always kept whole. Older turns go first; the turn
 * where the budget runs out is shortened if a useful part of it fits. The
 * result never starts with an assistant turn (some chat templates require
 * the user to speak first). Returns { messages, dropped, shortened }.
 */
function fitHistory(messages, budget) {
  const list = messages || [];
  if (list.length <= 1) return { messages: list.slice(), dropped: 0, shortened: 0 };
  const last = list[list.length - 1];
  const kept = [];
  let room = Math.max(0, budget);
  let shortened = 0;
  for (let i = list.length - 2; i >= 0; i--) {
    const msg = list[i];
    const cost = messageCost(msg);
    if (cost <= room) {
      kept.unshift(msg);
      room -= cost;
      continue;
    }
    if (room >= MIN_SHORTENED_CHARS) {
      // Scale characters to the room: non-Latin text costs more per character
      const chars = Math.floor(room * (String(msg.content || '').length / Math.max(1, textCost(msg.content))));
      kept.unshift({ ...msg, content: shortenMessage(msg.content, chars) });
      shortened = 1;
    }
    break;
  }
  while (kept.length && kept[0].role === 'assistant') kept.shift();
  return { messages: [...kept, last], dropped: list.length - 1 - kept.length, shortened };
}

module.exports = {
  textCost, messageCost, fitHistory,
  stripUnpromptedApology
};
