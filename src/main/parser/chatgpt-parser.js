// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const fs = require('fs');
const crypto = require('crypto');

/**
 * Fallback ID for a conversation whose export entry has no ID of its own.
 * Built from its content, not just its title: many different chats share
 * titles like "New chat", and threads are merged by ID, so a title-based ID
 * silently merged unrelated conversations into one. Stable across re-imports
 * of the same export.
 */
function contentId(source, title, createTime, messages) {
  const first = messages[0] ? `${messages[0].role}:${String(messages[0].text).slice(0, 500)}` : '';
  const hash = crypto.createHash('sha1')
    .update(`${source}|${title || ''}|${createTime || ''}|${messages.length}|${first}`)
    .digest('hex')
    .slice(0, 20);
  return `${source}_${hash}`;
}

// ─── Messages ────────────────────────────────────────────────────────────────
//
// A ChatGPT export keeps more than text: code that ChatGPT ran in Python
// (assistant → "python", then the tool's execution_output), Canvas documents
// (assistant → "canmore.create_textdoc" with a JSON body), uploaded files
// (metadata.attachments), images, and search citations written into the text
// as private-use markers (\ue200cite\ue202turn0search1\ue201) or 【3†source】.
// They're written here in the same Markdown the Claude importer uses, so the
// window shows commands, outputs and files the same way for both.

const MAX_CODE_CHARS = 40000;

const italic = (s) => `_${String(s).replace(/_/g, '\\_')}_`;

/** Markdown code block; a longer fence if the code itself contains ``` */
function fence(code, lang = '') {
  const body = String(code || '').replace(/\n+$/, '');
  const longest = Math.max(2, ...(body.match(/`{3,}/g) || []).map((m) => m.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}${lang}\n${body}\n${ticks}`;
}

const clip = (text, max = MAX_CODE_CHARS) => {
  const t = String(text || '');
  return t.length > max ? `${t.slice(0, max)}\n… (${(t.length - max).toLocaleString()} more characters)` : t;
};

/**
 * Citations and entity markers ChatGPT writes into its answers. An entity
 * (\ue200entity\ue202["people","Ada Lovelace",…]\ue201) becomes its name; a
 * citation, a link marker or 【3†source】 is removed with the space before it.
 */
function cleanChatGptText(text) {
  return String(text || '')
    .replace(/[ \t]?\ue200([a-z_]+)\ue202([^\ue200\ue201]*)\ue201/gi, (whole, kind, body) => {
      if (kind !== 'entity') return '';
      try { const parts = JSON.parse(body); return ` ${parts[1] || ''}`; } catch { return ''; }
    })
    .replace(/[ \t]?【[^】\n]{0,80}†[^】\n]{0,80}】/g, '')
    .replace(/[\ue200-\ue2ff]/g, '') // any other marker character
    .replace(/[ \t]+([.,;:!?)])/g, '$1');
}

/** The text parts of a message (images become a short note). */
function partsText(content, role) {
  const parts = Array.isArray(content.parts) ? content.parts : [];
  return parts.map((p) => {
    if (typeof p === 'string') return p;
    if (p && p.content_type === 'image_asset_pointer') return italic(role === 'user' ? 'Image' : 'Generated an image');
    if (p && p.content_type === 'audio_transcription' && typeof p.text === 'string') return p.text;
    return '';
  }).filter((t) => t && t.trim()).join('\n\n');
}

const CANVAS_EXT = { document: '.md', markdown: '.md', html: '.html', react: '.jsx', python: '.py', javascript: '.js', typescript: '.ts' };

/** A Canvas document ChatGPT created, as a file the window can open. */
function canvasText(json) {
  let doc;
  try { doc = JSON.parse(json); } catch { return ''; }
  if (!doc || typeof doc.content !== 'string') return '';
  const type = String(doc.type || 'document').replace(/^code\//, '');
  const ext = CANVAS_EXT[type] || (type && type !== 'document' ? `.${type}` : '.md');
  const base = String(doc.name || 'canvas').replace(/[`\n]/g, ' ').trim() || 'canvas';
  const name = /\.[a-z0-9]{1,6}$/i.test(base) ? base : `${base}${ext}`;
  const lang = ext === '.md' ? 'markdown' : ext.slice(1);
  return `**Artifact \`${name}\`**\n${fence(clip(doc.content), lang)}`;
}

/** What the user uploaded with a message (names only: an export has no file contents). */
function attachmentsText(message) {
  const list = (message.metadata && Array.isArray(message.metadata.attachments)) ? message.metadata.attachments : [];
  return list.filter((a) => a && a.name && !/^image\//.test(a.mime_type || ''))
    .map((a) => `**Attached \`${String(a.name).replace(/`/g, "'")}\`**`).join('\n\n');
}

/**
 * One message node as { role, text } for the conversation, or null when it isn't
 * part of it (system notes, hidden context, tool replies that aren't shown).
 */
function messageEntry(message) {
  if (!message || !message.author) return null;
  const role = message.author.role;
  const content = message.content || {};
  const type = content.content_type;
  const recipient = message.recipient || 'all';
  const meta = message.metadata || {};
  if (meta.is_visually_hidden_from_conversation) return null;
  const isText = !type || type === 'text' || type === 'multimodal_text'; // older files may not say

  if (role === 'user') {
    if (type === 'user_editable_context') return null; // custom instructions
    const text = [attachmentsText(message), typeof content === 'string' ? content : (isText ? partsText(content, 'user') : '')]
      .filter((t) => t && t.trim()).join('\n\n');
    return text ? { role: 'user', text } : null;
  }

  if (role === 'assistant') {
    if (type === 'code' && recipient === 'python' && content.text) {
      return { role: 'assistant', text: `${italic('Ran Python')}\n${fence(clip(content.text), 'python')}` };
    }
    if (type === 'code' && /^canmore\.create_textdoc$/.test(recipient)) {
      const text = canvasText(content.text);
      return text ? { role: 'assistant', text } : null;
    }
    if (type === 'code' && /^canmore\.update_textdoc$/.test(recipient)) return { role: 'assistant', text: italic('Updated the canvas') };
    if (recipient !== 'all') return null; // searches, memory updates…: not part of what was said
    if (isText) {
      const text = cleanChatGptText(typeof content === 'string' ? content : partsText(content, 'assistant'));
      return text ? { role: 'assistant', text } : null;
    }
    return null; // thoughts, reasoning recaps…: ChatGPT's own working
  }

  if (role === 'tool' && type === 'execution_output' && typeof content.text === 'string' && content.text.trim()) {
    return { role: 'assistant', text: `Output:\n${fence(clip(content.text, 8000))}`, output: true };
  }
  return null;
}

/** Same-side messages in a row become one (ChatGPT splits an answer around the code it runs). */
function pushMessage(messages, entry, createTime) {
  const last = messages[messages.length - 1];
  if (last && last.role === entry.role) {
    // An output belongs right under its code: one newline, so the window shows them as one command
    last.text = `${last.text}${entry.output ? '\n' : '\n\n'}${entry.text}`;
    return;
  }
  messages.push({ role: entry.role, text: entry.text, createTime });
}

/**
 * Walks a single conversation's `mapping` tree starting at `current_node`
 * and following `parent` links back to the root. This reconstructs the
 * single linear branch that was actually shown to the user, discarding
 * abandoned "regenerate" branches, then reverses it into chronological order.
 */
function reconstructThread(conversation) {
  const { mapping, current_node, title, create_time } = conversation;
  if (!mapping || !current_node) return null;

  const branch = [];
  let nodeId = current_node;
  let safety = 0;
  while (nodeId && mapping[nodeId] && safety < 10000) {
    const node = mapping[nodeId];
    if (node.message) branch.push(node.message);
    nodeId = node.parent;
    safety += 1;
  }
  branch.reverse(); // we walked leaf -> root, so flip back to chronological

  const messages = [];
  for (const msg of branch) {
    const entry = messageEntry(msg);
    if (entry) pushMessage(messages, entry, msg.create_time || null);
  }
  if (messages.length === 0) return null;

  const createTime = create_time || (messages[0] && messages[0].createTime) || null;

  return {
    id: conversation.conversation_id || conversation.id || contentId('chatgpt', title, createTime, messages),
    title: title || 'Untitled conversation',
    source: 'chatgpt',
    createTime,
    messages,
    // Precomputed flat text used by the keyword ranker so it doesn't have
    // to re-join messages on every search.
    fullText: messages.map((m) => m.text).join('\n')
  };
}

/**
 * Parses an already-parsed ChatGPT `conversations.json` into an array of
 * normalized, chronologically-ordered thread objects. Entries of any other
 * shape are skipped instead of throwing.
 */
function parseChatGptData(data) {
  const conversations = Array.isArray(data) ? data : [data];

  const threads = conversations
    .map((conv) => {
      if (conv.mapping) return reconstructThread(conv);
      return null; // unsupported shape - skipped rather than crashing the app
    })
    .filter(Boolean)
    .sort((a, b) => (a.createTime || 0) - (b.createTime || 0));

  return threads;
}

/**
 * Auto-detects whether a conversations.json is from ChatGPT or Claude
 * and routes to the correct parser. The rest of the app just calls this.
 *
 * Detection logic:
 * - Claude exports have a `chat_messages` array on each conversation
 * - ChatGPT exports have a `mapping` object on each conversation
 */
function parseAnyExport(filePath) {
  const { parseClaudeData } = require('./claude-parser');
  const { parseGeminiData, looksLikeGeminiActivity, isGeminiActivityHtml } = require('./gemini-parser');

  // Read and parse ONCE — exports can be hundreds of MB.
  const raw = fs.readFileSync(filePath, 'utf-8');
  if (isGeminiActivityHtml(raw)) {
    throw new Error('This is the HTML version of Google Takeout\'s Gemini activity. In Google Takeout, choose ' +
      '"My Activity", open its format options, pick JSON instead of HTML, and import the MyActivity.json file.');
  }
  let data;
  try {
    data = JSON.parse(raw.replace(/^﻿/, ''));
  } catch {
    throw new Error('This file is not a JSON export. Import conversations.json (ChatGPT or Claude) or MyActivity.json (Gemini, from Google Takeout).');
  }
  const conversations = Array.isArray(data) ? data : [data];

  if (conversations.length === 0) return [];

  const first = conversations[0] || {};

  if (first.chat_messages) {
    // Claude format
    return parseClaudeData(data);
  }

  if (first.mapping) {
    // ChatGPT format
    return parseChatGptData(data);
  }

  if (looksLikeGeminiActivity(data)) {
    // Google Takeout → My Activity → Gemini Apps (JSON)
    return parseGeminiData(data);
  }

  throw new Error(
    'Unrecognised export format. Supported: ChatGPT or Claude conversations.json, and Gemini MyActivity.json from Google Takeout.'
  );
}

module.exports = { parseChatGptData, parseAnyExport, reconstructThread, cleanChatGptText, contentId };
