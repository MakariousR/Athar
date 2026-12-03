// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// ── DOM refs ──────────────────────────────────────────────────────────────────
const setupOverlay     = document.getElementById('setupOverlay');
const setupStatus      = document.getElementById('setupStatus');
const setupSteps       = document.getElementById('setupSteps');
const appShell         = document.getElementById('appShell');
const newChatBtn       = document.getElementById('newChatBtn');
const emptyNewChatBtn  = document.getElementById('emptyNewChatBtn');
const sessionList      = document.getElementById('sessionList');
const historyList      = document.getElementById('historyList');
const importZone       = document.getElementById('importZone');
const importLabel      = document.getElementById('importLabel');
const IMPORT_LABEL     = importLabel.textContent; // the button's normal text
const fileInput        = document.getElementById('fileInput');
const importStatus     = document.getElementById('importStatus');
const emptyState       = document.getElementById('emptyState');
const chatView         = document.getElementById('chatView');
const messageList      = document.getElementById('messageList');
const messageInput     = document.getElementById('messageInput');
const sendBtn          = document.getElementById('sendBtn');
const attachImgBtn     = document.getElementById('attachImgBtn');
const imageFileInput   = document.getElementById('imageFileInput');
const imagePreviewBar  = document.getElementById('imagePreviewBar');
const attachDocBtn     = document.getElementById('attachDocBtn');
const documentFileInput = document.getElementById('documentFileInput');
const docPreviewBar    = document.getElementById('docPreviewBar');
const inputContainer   = document.getElementById('inputContainer');
const sessionResourcesBar  = document.getElementById('sessionResourcesBar');
const sessionResourcesList = document.getElementById('sessionResourcesList');
const modelSelect           = document.getElementById('modelSelect');
const modelAction           = document.getElementById('modelAction');
const modelDownloadBtn      = document.getElementById('modelDownloadBtn');
const modelDeleteBtn        = document.getElementById('modelDeleteBtn');
const modelDownloadProgress = document.getElementById('modelDownloadProgress');
const modelDlFill           = document.getElementById('modelDlFill');
const modelDlText           = document.getElementById('modelDlText');
const sidebarCapCard        = document.getElementById('sidebarCapCard');

const setupChoices          = document.getElementById('setupChoices');
const setupDefaultBtn       = document.getElementById('setupDefaultBtn');
const setupSelectedBtn      = document.getElementById('setupSelectedBtn');
const setupModelSelect      = document.getElementById('setupModelSelect');
const setupCapCard          = document.getElementById('setupCapCard');

const workspaceZone         = document.getElementById('workspaceZone');
const workspaceText         = document.getElementById('workspaceText');
const clearWorkspaceBtn     = document.getElementById('clearWorkspaceBtn');

const permissionModal       = document.getElementById('permissionModal');
const permSub               = document.getElementById('permSub');
const permToolName          = document.getElementById('permToolName');
const permTarget            = document.getElementById('permTarget');
const permPreviewBlock      = document.getElementById('permPreviewBlock');
const permContent           = document.getElementById('permContent');
const permDenyBtn           = document.getElementById('permDenyBtn');
const permApproveBtn        = document.getElementById('permApproveBtn');

const settingsModal         = document.getElementById('settingsModal');
const settingsBtn           = document.getElementById('settingsBtn');
const sidebarSettingsBtn    = document.getElementById('sidebarSettingsBtn');
const navMemoryBtn          = document.getElementById('navMemoryBtn');
const closeSettingsBtn      = document.getElementById('closeSettingsBtn');
const settingsBackdrop      = document.querySelector('.settings-backdrop');

const sidebarToggleBtn      = document.getElementById('sidebarToggleBtn');
const headerChatTitle       = document.getElementById('headerChatTitle');
const headerModelPill       = document.getElementById('headerModelPill');
const headerModelName       = document.getElementById('headerModelName');

// ── App state ─────────────────────────────────────────────────────────────────
let activeSessionId      = null;
let activeWorkspaceDir   = null;
let currentPermissionReqId = null;
const permissionQueue    = [];   // requests waiting behind the one on screen (tools can run in parallel)
let memoryStats          = null; // latest stats from the main process (counts per source, indexing progress)
let lastImportNote       = '';   // summary of the most recent import, kept visible in the status line
let attachedImages       = [];   // [{ name, dataUrl, base64 }]
let attachedDocuments    = [];   // metadata only: [{ id, name, ext, size, pageCount, lineCount, charCount, noText, reused }] — text stays in the main process

const CHAT_MODEL  = 'qwen2.5:7b';
const EMBED_MODEL = 'bge-m3';
const EMBED_MODEL_SIZE  = '~1.2 GB';
const ACTIVE_MODEL_KEY  = 'activeModel';

function loadSavedModel() {
  try { return localStorage.getItem(ACTIVE_MODEL_KEY); } catch { return null; }
}
function saveActiveModel(name) {
  try { localStorage.setItem(ACTIVE_MODEL_KEY, name); } catch { /* storage unavailable */ }
}

// The model currently used for generation — remembered across launches, so a
// model picked during setup (or later) stays selected.
let activeModel = loadSavedModel() || CHAT_MODEL;
// Cloud models (the user's own API keys): "<provider>/<model id>", e.g. "gemini/gemini-2.5-flash" — see "Cloud models" below
const CLOUD_PROVIDERS = {
  gemini:    { name: 'Gemini',  company: 'Google',    plan: 'free plan available', keyUrl: 'https://aistudio.google.com/apikey' }
};
function cloudProviderOf(name) {
  const p = String(name || '').split('/')[0];
  return String(name || '').includes('/') && CLOUD_PROVIDERS[p] ? p : null;
}
function isCloudModel(name) { return cloudProviderOf(name) !== null; }
let cloudState = {}; // provider → { hasKey, models, recommended, error }
let setupNeedsEmbed = false;

// Every local model in the Ollama library, in every size, with what it needs to
// run: MODEL_CATALOG, in model-catalog.js (scripts/update-model-catalog.js makes it).

/** The catalog entry for a model name: "qwen2.5:7b", "mistral" or "mistral:latest" (= mistral:7b). */
function catalogEntry(name) {
  const n = String(name || '').replace(/:latest$/, '');
  return MODEL_CATALOG.find((m) => m.name === n || (m.aliases || []).includes(n)) || null;
}
/** Whether an installed model name ("mistral:latest") is this catalog entry. */
function isCatalogModel(entry, installedName) {
  return catalogEntry(installedName) === entry;
}

// This computer's memory and graphics card ({ ramGB, gpu: { name, vramGB } | null }), to show which models fit
let hardware = null;
let hardwareLoading = null;
function loadHardware() {
  if (!hardwareLoading) {
    hardwareLoading = window.api.getHardware().then((h) => { hardware = h && h.ramGB ? h : null; return hardware; }).catch(() => null);
  }
  return hardwareLoading;
}

// The graphics-card rules of src/main/ollama/model-profile.js (cardRoom, cardNeed):
// the catalog's vram/vramMin are the card size a model needs (16K / 8K context),
// including Ollama's own ~2.3 GB; a card of 16 GB or more also holds the search model.
const CARD_FIXED_GB = 2.3;
const SHARED_CARD_GB = 16;
const SEARCH_MODEL_CARD_GB = 0.7;
const MOSTLY_ON_CARD = 0.7; // measured: qwen2.5:7b with 76% on a 6 GB card writes 16–22 words/s

/**
 * How a local model would run on this computer:
 *   gpu     all of it on the graphics card — fast
 *   gpu8    all of it on the card with an 8K chat context (Athar shortens it to stay there) — fast
 *   mostly  most of it on the card, the rest on the processor — a little slower
 *   ram     mostly on the processor — slower (a mixture of experts less so)
 *   tight   only with a shorter context, and little memory left for other programs
 *   no      too big for this computer
 */
// With Ollama's compact chat memory (8-bit context cache, hardware.kvCache) the context
// takes about half the memory (model-profile.js cacheScale). The catalog's figures are for
// the full-size cache; its share of them follows from ram − ramMin, the cache for (ctx − 4K) tokens.
const CACHE_SCALE = { f16: 1, q8_0: 34 / 64, q4_0: 18 / 64 };

/** A model's card and memory needs on this computer: { vram, vramMin, ram, ramMin } in GB. */
function requirementsFor(entry) {
  const vramMin = entry.vramMin !== undefined ? entry.vramMin : entry.vram;
  const base = { vram: entry.vram, vramMin, ram: entry.ram, ramMin: entry.ramMin };
  const scale = CACHE_SCALE[hardware && hardware.kvCache] || 1;
  if (scale === 1) return base;
  const min = Math.min(4096, entry.maxContext || 4096);
  const cachePerToken = entry.ctx > min ? (0.75 * (entry.ram - entry.ramMin)) / (entry.ctx - min) : 0; // GB, full size
  const saved = (tokens) => cachePerToken * tokens * (1 - scale);
  const up = (x) => Math.ceil(x * 10 - 1e-9) / 10;
  return {
    vram: up(entry.vram - saved(entry.ctx)),
    vramMin: up(vramMin - saved(Math.min(8192, entry.ctx))),
    ram: up(entry.ram - saved(entry.ctx) / 0.75),
    ramMin: up(entry.ramMin - saved(min) / 0.75)
  };
}

function modelFit(entry) {
  if (!entry || !hardware || entry.vram === undefined) return null;
  const need = requirementsFor(entry);
  const card = hardware.gpu ? hardware.gpu.vramGB : 0;
  const room = card - (card >= SHARED_CARD_GB ? SEARCH_MODEL_CARD_GB : 0);
  if (card && need.vram <= room) return 'gpu';
  if (card && need.vramMin <= room) return 'gpu8';
  // What part of the model the card holds, which then doesn't need the computer's memory —
  // except on a Mac (gpu.shared), whose graphics use that same memory
  const onCard = card ? Math.max(0, Math.min(room, need.vramMin) - CARD_FIXED_GB) : 0;
  const share = onCard / Math.max(0.1, need.vramMin - CARD_FIXED_GB);
  const ramLeft = (gb) => (hardware.gpu && hardware.gpu.shared ? gb : gb - onCard / 0.75); // the RAM figures allow for 75% of memory
  if (share >= MOSTLY_ON_CARD && ramLeft(need.ram) <= hardware.ramGB) return 'mostly';
  if (ramLeft(need.ram) <= hardware.ramGB) return 'ram';
  if (ramLeft(need.ramMin) <= hardware.ramGB) return 'tight';
  return 'no';
}
const runsFast = (fit) => fit === 'gpu' || fit === 'gpu8' || fit === 'mostly';

// ── How well a model runs here, as people see it ──────────────────────────────
// One colour scale, best to worst, the same wherever a model is shown (setup list,
// model list, details card) and explained in the guide (renderFitGuide). The two
// "all on the card" fits are one level: the shorter context is a footnote.
const FIT_LEVELS = [
  { id: 'fast', fits: ['gpu', 'gpu8'], emoji: '🟢', name: 'Fast',
    means: 'Runs fully on your graphics card. Replies start quickly and appear fast.' },
  { id: 'good', fits: ['mostly'], emoji: '🟡', name: 'Good',
    means: 'Most of it runs on your graphics card, the rest on the processor. A little slower, still comfortable for everyday use.' },
  { id: 'slow', fits: ['ram'], emoji: '🟠', name: 'Slow',
    means: 'Runs mostly on your processor. It works, but replies appear slowly, word by word.' },
  { id: 'tight', fits: ['tight'], emoji: '🔴', name: 'Barely fits',
    means: 'Only just fits in your computer\'s memory. Very slow, remembers less of a long chat, and other programs may slow down while it runs.' },
  { id: 'no', fits: ['no'], emoji: '⛔', name: 'Too big',
    means: 'Needs more memory than this computer has, so it won\'t run here.' }
];
const fitLevel = (fit) => FIT_LEVELS.find((l) => l.fits.includes(fit)) || null;

/** The level's name and a short explanation of this model on this computer, e.g. "Fast — runs fully on your graphics card". */
function fitText(fit, entry = null) {
  const level = fitLevel(fit);
  if (!level) return '';
  const detail = {
    gpu: 'runs fully on your graphics card',
    gpu8: 'runs fully on your graphics card, remembering a little less of a long chat',
    mostly: 'mostly on your graphics card, a little slower',
    ram: !hardware || !hardware.gpu ? 'runs on your processor'
      : entry && entry.experts ? 'mostly on your processor, but a "mixture of experts" model, so faster than its size suggests'
        : 'mostly on your processor',
    tight: 'only just fits in your computer\'s memory',
    no: 'needs more memory than this computer has'
  }[fit];
  return gpuWords(`${level.name} — ${detail}`);
}

/** A Mac's GPU isn't a separate card: it uses the Mac's own memory (hardware.js appleSiliconGpu). */
function gpuWords(text) {
  return hardware && hardware.gpu && hardware.gpu.shared
    ? text.replace(/your graphics card/g, 'your Mac\'s graphics').replace(/the graphics card/g, 'the Mac\'s graphics')
    : text;
}
const FIT_SHORT = Object.fromEntries(FIT_LEVELS.flatMap((l) => l.fits.map((f) => [f, l.name])));

/** A coloured dot for a level (CSS: .fit-dot.fit-fast …). */
const fitDot = (fit) => { const l = fitLevel(fit); return l ? `<span class="fit-dot fit-${l.id}" aria-hidden="true"></span>` : ''; };

/**
 * "What do the colours mean?": every level in plain words, with how many models
 * reach it on this computer, and what the computer has.
 */
function renderFitGuide(el) {
  if (!el) return;
  const counts = {};
  if (hardware) for (const m of MODEL_CATALOG) { const l = fitLevel(modelFit(m)); if (l) counts[l.id] = (counts[l.id] || 0) + 1; }
  const gpu = hardware && hardware.gpu;
  const pc = !hardware ? 'Athar couldn\'t read this computer\'s memory, so the colours aren\'t shown.'
    : gpu && gpu.shared ? `${escapeHtml(gpu.name)}, whose graphics use the Mac's ${gb(hardware.ramGB)} of memory (up to ${gb(gpu.vramGB)} of it).`
      : `${gpu ? `${escapeHtml(gpu.name)} graphics card with ${gb(gpu.vramGB)} of its own memory` : 'No graphics card Ollama can use'}, and ${gb(hardware.ramGB)} of memory (RAM).`;
  el.innerHTML =
    '<p class="fit-guide-lead">The colour shows how well a model would run <strong>on this computer</strong>. ' +
    gpuWords('It depends on the graphics card most: a model that fits in its memory runs many times faster than one that runs on the processor.</p>') +
    '<ul class="fit-guide-list">' + FIT_LEVELS.map((l) =>
      `<li><span class="fit-dot fit-${l.id}" aria-hidden="true"></span><span><strong>${l.name}</strong>` +
      `${hardware ? ` <span class="fit-guide-count">${(counts[l.id] || 0).toLocaleString()} models</span>` : ''}<br>${gpuWords(l.means)}</span></li>`).join('') +
    '</ul>' +
    `<p class="fit-guide-note">Your computer: ${pc}</p>` +
    '<p class="fit-guide-note">Bigger models usually give better answers but need more memory. <strong>Recommended</strong> is the strongest model ' +
    'that is Fast or Good here. Models marked "mixture of experts" run faster than their size suggests, even when Slow.</p>';
}

// The best default for this computer: the strongest of these that runs fast — all or
// most of it on its graphics card — else one that runs in its memory. All of them
// handle tools and Arabic.
const RECOMMENDED_ORDER = ['qwen3:14b', 'qwen2.5:7b', 'qwen3:4b', 'qwen2.5:3b', 'qwen3:1.7b', 'qwen3:0.6b'];
function recommendedModel() {
  if (!hardware) return CHAT_MODEL;
  const fit = (name) => modelFit(catalogEntry(name));
  return RECOMMENDED_ORDER.find((n) => runsFast(fit(n)))
    || RECOMMENDED_ORDER.slice(1).find((n) => fit(n) === 'ram')
    || RECOMMENDED_ORDER[RECOMMENDED_ORDER.length - 1];
}

const gb = (n) => `${Number.isInteger(n) ? n : n.toFixed(1)} GB`;

// What Ollama reports each INSTALLED model can do, e.g. ["completion","tools","vision"].
// Authoritative when present; the catalog's `vision` flag is only a fallback.
const installedCapabilities = new Map();

function getModelInfo(modelName) {
  const provider = cloudProviderOf(modelName);
  if (provider) {
    const p = CLOUD_PROVIDERS[provider];
    const m = ((cloudState[provider] && cloudState[provider].models) || []).find((x) => x.name === modelName);
    return {
      name: modelName,
      label: m ? m.label : modelName.slice(provider.length + 1),
      cloud: provider,
      vision: true,
      tools: m ? m.tools : true,
      desc: `${p.name} model, on ${p.company}'s servers with your API key (${p.plan}). Your question, the conversation and related memory and file excerpts are sent to ${p.company}.`
    };
  }
  const info = catalogEntry(modelName) || {
    name: modelName,
    label: modelName.replace(/:latest$/, ''),
    vision: false,
    desc: 'A model installed in Ollama that isn\'t in Ollama\'s public library.'
  };
  const caps = installedCapabilities.get(modelName);
  if (!caps) return info;
  return { ...info, vision: caps.includes('vision'), tools: caps.includes('tools'), thinking: caps.includes('thinking') || Boolean(info.thinking) };
}

/** Download, graphics card and memory needs of a local model, and whether it fits this computer. */
function localRequirementRows(info) {
  if (info.vram === undefined) return '';
  const row = (label, value, cls = '') => `<div class="cap-row${cls}"><span>${label}</span> <span class="cap-val">${value}</span></div>`;
  const what = [info.params && `${escapeHtml(info.params)} parameters`, info.quant && escapeHtml(info.quant),
    info.experts && `mixture of experts, ${info.experts[0]} of ${info.experts[1]} active`].filter(Boolean).join(' · ');
  const fit = modelFit(info);
  const need = requirementsFor(info); // with compact chat memory, if Ollama uses it
  const hw = hardware
    ? `${hardware.gpu ? `${escapeHtml(hardware.gpu.name)}, ${gb(hardware.gpu.vramGB)}` : 'no graphics card Ollama can use'} · ${gb(hardware.ramGB)} RAM`
    : '';
  return row('Download:', `${formatBytes(info.sizeBytes)}${what ? ` <span class="cap-dim">(${what})</span>` : ''}`) +
    row('Graphics card:', `a ${gb(need.vram)} card to run fully on it (fast)` +
      (need.vramMin < need.vram ? ` <span class="cap-dim">(${gb(need.vramMin)} with a shorter chat context)</span>` : '')) +
    row('Without one:', `${gb(need.ram)} RAM <span class="cap-dim">(at least ${gb(need.ramMin)}, with a shorter chat context)</span>`) +
    (fit ? row('This PC:', `${fitDot(fit)}${escapeHtml(fitText(fit, info))}${hw ? ` <span class="cap-dim">— ${hw}</span>` : ''}`, ` cap-fit fit-${fitLevel(fit).id}`) : '');
}

function renderCapCard(modelName, containerEl) {
  if (!containerEl) return;
  const info = getModelInfo(modelName);
  const toolsRow = info.tools === undefined ? '' : info.tools
    ? '<div class="cap-row"><span>Tools:</span> <span class="cap-val">✓ memory search, files</span></div>'
    : '<div class="cap-row cap-warn"><span>Tools:</span> <span class="cap-val">✗ not supported — can\'t search your memory or read files on its own (memory excerpts are still added)</span></div>';
  containerEl.innerHTML = `
    <div class="cap-title">
      <span>${escapeHtml(info.label)}</span>
      <span class="cap-badge ${info.vision ? 'vision' : ''}">${info.vision ? 'Images + text' : 'Text only'}</span>
    </div>
    ${info.cloud
    ? `<div class="cap-row"><span>Runs on:</span> <span class="cap-val">${CLOUD_PROVIDERS[info.cloud].company}'s servers (needs internet)</span></div>`
    : localRequirementRows(info)}
    ${toolsRow}
    ${info.thinking ? '<div class="cap-row"><span>Reasoning:</span> <span class="cap-val">thinks before answering (slower, better on hard questions)</span></div>' : ''}
    <div class="cap-desc">${escapeHtml(info.desc)}</div>
  `;
  containerEl.classList.remove('hidden');
}

const SOURCE_LABELS = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', 'claude-code': 'Claude Code', codex: 'Codex', app: 'This app', unknown: 'Imported' };
const SOURCE_COLORS = { chatgpt: '#10a37f', claude: '#cc785c', gemini: '#4285f4', 'claude-code': '#e8b04a', codex: '#c3cad6', app: '#ab68ff', unknown: '#6c8cff' };
// Sources that come from live sync, not from an export file
const SYNCED_SOURCES = new Set(['claude-code', 'codex']);

// ── Stable IPC listeners ──────────────────────────────────────────────────────

// ── The answer being written ─────────────────────────────────────────────────
// Kept here, not only on screen: the model keeps working when the user
// switches to another chat, the Memory view or another window, and when they
// come back to that chat the thinking steps and the text so far are rebuilt.
// { sessionId, text, steps: [status], progress, sources, sourcesShown, bubble, textEl }
let liveRun = null;
const isLiveHere = () => Boolean(liveRun && liveRun.sessionId === activeSessionId);

// FIX: rendering full markdown on every single token was O(n^2) over a long
// response (re-parsing the whole accumulated string each time) and caused
// visible jank on longer answers. Batch DOM updates to at most once per
// animation frame instead of once per token — still feels live, far cheaper.
let renderScheduled = false;
function scheduleRender() {
  if (renderScheduled || !liveRun || !liveRun.textEl) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    if (liveRun && liveRun.textEl) {
      renderAnswerInto(liveRun.textEl, liveRun.text, liveRun.webSources);
      scrollToBottom();
    }
  });
}

/** Shows the answer being written in the open chat (again, after coming back to it). */
function mountLiveRun() {
  if (!isLiveHere()) return;
  const textEl = appendMessageBubble('assistant', '');
  const bubble = textEl.closest('.message');
  liveRun.bubble = bubble;
  liveRun.textEl = textEl;
  for (const step of liveRun.steps) addThoughtStep(bubble, step);
  if (liveRun.progress) addThoughtStep(bubble, liveRun.progress);
  if (liveRun.text) {
    renderAnswerInto(textEl, liveRun.text, liveRun.webSources);
    if (liveRun.sources) { renderSourceChips(bubble, liveRun.sources); liveRun.sourcesShown = true; }
  } else {
    bubble.classList.add('typing-indicator');
  }
  updateEmptyChatState();
}

window.api.onChatToken(({ sessionId, token }) => {
  if (!liveRun || liveRun.sessionId !== sessionId) return;
  liveRun.text += token;
  if (!liveRun.bubble) return; // not on screen right now: kept for when the user comes back
  liveRun.bubble.classList.remove('typing-indicator');
  scheduleRender();
  // Source chips once the first token arrives
  if (liveRun.sources && !liveRun.sourcesShown) {
    renderSourceChips(liveRun.bubble, liveRun.sources);
    liveRun.sourcesShown = true;
  }
});

window.api.onSessionUpdated(({ id, title }) => {
  if (id !== activeSessionId) return;
  const item = sessionList.querySelector(`[data-id="${id}"] .session-title`);
  if (item) item.textContent = title;
});

window.api.onChatSources(({ sessionId, sources }) => {
  if (liveRun && liveRun.sessionId === sessionId) liveRun.sources = sources;
});

window.api.onChatStatus(({ sessionId, status }) => {
  if (!liveRun || liveRun.sessionId !== sessionId) return;
  const info = typeof status === 'object' && status ? status : { icon: '⚡', text: String(status) };

  // FIX: the backend agent loop can run several internal steps before it has
  // a real final answer (e.g. a step that streams "let me search for that…"
  // and then turns out to just be a tool call). The backend emits
  // `{ type: 'reset' }` right before each new step starts (and immediately
  // once it detects a step ended in a tool call): that text wasn't the answer.
  if (info.type === 'reset') {
    liveRun.text = '';
    if (liveRun.textEl) liveRun.textEl.innerHTML = '';
    return;
  }
  // The pages this answer may cite as [1], [2]…: links once the text cites them
  if (info.type === 'web-sources') {
    liveRun.webSources = info.sources || [];
    if (liveRun.textEl && liveRun.text) scheduleRender();
    return;
  }
  if (info.type === 'progress') liveRun.progress = info;
  else { liveRun.progress = null; liveRun.steps.push(info); }
  if (liveRun.bubble) {
    addThoughtStep(liveRun.bubble, info);
    scrollToBottom();
  }
});

/** Adds one step (or the live "still generating…" row) to a bubble's "Thinking…" box. */
function addThoughtStep(bubble, info) {
  const body = bubble.querySelector('.message-body');
  if (!body) return;

  let box = bubble.querySelector('.thought-box');
  if (!box) {
    box = document.createElement('div');
    box.className = 'thought-box';
    box.innerHTML = `
      <div class="thought-header">
        <span class="thought-title"><span class="thought-chevron">${svgIcon('<path d="M6 9l6 6 6-6"/>')}</span><span class="thought-label">Thinking…</span></span>
        <span class="thought-count">1 step</span>
      </div>
      <div class="thought-content">
        <ul class="thought-steps"></ul>
      </div>`;
    body.insertBefore(box, body.firstChild);
    box.querySelector('.thought-header').addEventListener('click', () => box.classList.toggle('collapsed'));
  }

  const stepsList = box.querySelector('.thought-steps');
  const progressItem = stepsList.querySelector('.thought-step-item.progress');
  const countSteps = () => {
    const n = stepsList.querySelectorAll('li:not(.progress)').length;
    box.querySelector('.thought-count').textContent = `${n} step${n === 1 ? '' : 's'}`;
  };

  // Live progress (e.g. the "still generating… 42s" heartbeat): one row, updated in place.
  if (info.type === 'progress') {
    const item = progressItem || document.createElement('li');
    item.className = 'thought-step-item progress';
    item.innerHTML = `<span class="thought-step-dot"></span><span class="thought-step-text">${escapeHtml(info.text)}</span>`;
    stepsList.appendChild(item); // (re)attach at the end
    countSteps();
    return;
  }
  // A real step happened, so the live progress row is stale.
  if (progressItem) progressItem.remove();
  const stepItem = document.createElement('li');
  stepItem.className = 'thought-step-item';
  stepItem.innerHTML = `<span class="thought-step-dot"></span><span class="thought-step-text">${escapeHtml(info.text)}</span>`;
  stepsList.appendChild(stepItem);
  countSteps();
}

// ── Setup flow ────────────────────────────────────────────────────────────────
async function checkSetup() {
  if (setupMode() === 'claude') { enterApp(); return; }
  // A cloud model chosen and its key saved: no local AI needed
  if (isCloudModel(activeModel)) {
    const providers = await window.api.cloudStatus().catch(() => null);
    const st = providers && providers[cloudProviderOf(activeModel)];
    if (st && st.hasKey) { enterApp(); return; }
  }
  const result = await window.api.checkOllama();
  if (result.running && result.chatInstalled && result.embedInstalled) { stopOllamaWatch(); setupOllama.classList.add('hidden'); enterApp(); return; }
  // Nothing set up yet: first ask how to run Athar — on this computer, or Gemini.
  // (Not when a local model's download was left unfinished: that one just continues.)
  if (!setupPathChosen && (!result.running || !result.chatInstalled)) {
    if ((await unfinishedChatModels()).length === 0) { showSetupPath(); return; }
    setupPathChosen = true;
  }
  if (!result.running) { showOllamaSetup(); return; }
  stopOllamaWatch();
  setupOllama.classList.add('hidden');
  // chatInstalled is true when ANY chat model is installed (not only the default)
  if (result.chatInstalled && result.embedInstalled) { enterApp(); return; }

  setupNeedsEmbed = !result.embedInstalled;

  // If no chat model is installed, let the user choose default or another model
  if (!result.chatInstalled) {
    // A chat model download was interrupted (the app was closed): just continue it
    const [unfinished] = await unfinishedChatModels();
    if (unfinished) {
      startSetupInstall(unfinished);
      setupStatus.textContent = `Continuing the download of ${getModelInfo(unfinished).label || unfinished} that didn't finish last time…`;
      return;
    }
    setupStatus.textContent = `No chat AI model found. Install the recommended default or pick a model from the list.` +
      (setupNeedsEmbed ? ` The search/embedding model (bge-m3, ${EMBED_MODEL_SIZE}) will be downloaded too.` : '');
    setupChoices.classList.remove('hidden');
    populateSetupModelSelect();
  } else {
    // Only embed model is missing — auto download
    setupStatus.textContent = `1 system embedding model needs to be downloaded.`;
    renderSetupSteps([embedSetupStep()]);
  }
}

// ── First choice: a local model, or Gemini ───────────────────────────────────
const setupPath        = document.getElementById('setupPath');
const setupCloud       = document.getElementById('setupCloud');
const setupGeminiKey   = document.getElementById('setupGeminiKey');
const setupGeminiSave  = document.getElementById('setupGeminiSave');
const setupGeminiNote  = document.getElementById('setupGeminiNote');
let setupPathChosen = false; // "local" chosen: the Ollama + model setup follows

// Chose "Claude": Athar is used as Claude's memory, so its own chat may have no model
const SETUP_MODE_KEY = 'athar.setupMode';
function setupMode() { try { return localStorage.getItem(SETUP_MODE_KEY); } catch { return null; } }
function saveSetupMode(mode) { try { localStorage.setItem(SETUP_MODE_KEY, mode); } catch { /* storage unavailable */ } }

// Cloud providers offered at setup. Add one here (and its panel) to offer it.
const SETUP_CLOUD_OPTIONS = [
  { id: 'gemini', icon: 'gemini', title: 'Gemini', sub: 'Google',
    good: 'Answers here in Athar. Free API key from Google; fast.',
    cost: 'Your questions and the related parts of your memory go to Google. Daily limits on the free plan.' },
  { id: 'claude', icon: 'anthropic', title: 'Claude', sub: 'Anthropic · your Claude plan',
    good: 'Use your Athar memory inside Claude Desktop or Claude Code, with the Claude plan you already have.',
    cost: 'Claude answers in its own app. Only what Claude looks up in your memory goes to Anthropic.' }
];

const setupCloudChoice = document.getElementById('setupCloudChoice');
const setupClaude = document.getElementById('setupClaude');
const setupPanels = () => [setupPath, setupCloudChoice, setupCloud, setupClaude];
function showSetupPanel(panel, status) {
  for (const p of setupPanels()) p.classList.toggle('hidden', p !== panel);
  if (status) setupStatus.textContent = status;
}

function showSetupPath() {
  showSetupPanel(setupPath, 'How do you want Athar to answer you?');
  // Name the model that fits this computer, once its memory and graphics card are known
  loadHardware().then(() => {
    if (!hardware) return;
    const info = getModelInfo(recommendedModel());
    document.getElementById('setupPathLocalCost').textContent =
      `For this computer: ${info.label}, a ${formatBytes(info.sizeBytes)} download (${fitText(modelFit(info), info).toLowerCase()}). Slower answers than the cloud.`;
  });
}

function showCloudChoice() {
  document.getElementById('setupCloudOptions').innerHTML = SETUP_CLOUD_OPTIONS.map((o) => `
    <button class="setup-path-card" type="button" data-cloud="${o.id}">
      <span class="setup-path-head">${modelIcon(o.icon)}<span><span class="setup-path-title">${escapeHtml(o.title)}</span><br><span class="setup-path-cost">${escapeHtml(o.sub)}</span></span></span>
      <span class="setup-path-good">${escapeHtml(o.good)}</span>
      <span class="setup-path-cost">${escapeHtml(o.cost)}</span>
    </button>`).join('');
  showSetupPanel(setupCloudChoice, 'Which cloud AI?');
}

document.getElementById('setupPathLocal').addEventListener('click', () => {
  setupPathChosen = true;
  showSetupPanel(null, 'Checking your local AI engine…');
  checkSetup();
});
document.getElementById('setupPathCloud').addEventListener('click', showCloudChoice);
document.getElementById('setupCloudChoiceBack').addEventListener('click', showSetupPath);
document.getElementById('setupCloudOptions').addEventListener('click', (e) => {
  const card = e.target.closest('[data-cloud]');
  if (!card) return;
  if (card.dataset.cloud === 'gemini') {
    showSetupPanel(setupCloud, 'Use Gemini with your own free API key.');
    setupGeminiKey.focus();
  } else if (card.dataset.cloud === 'claude') {
    showSetupPanel(setupClaude, 'Use your memory in Claude.');
    loadMcpApps(document.getElementById('setupClaudeApps'));
  }
});
document.getElementById('setupCloudBack').addEventListener('click', showCloudChoice);
document.getElementById('setupClaudeBack').addEventListener('click', showCloudChoice);
document.getElementById('setupClaudeDone').addEventListener('click', () => {
  saveSetupMode('claude');
  showSetupPanel(null);
  enterApp();
});

setupGeminiSave.addEventListener('click', async () => {
  const key = setupGeminiKey.value.trim();
  if (!key) { setupGeminiNote.textContent = 'Paste your API key first.'; setupGeminiNote.classList.remove('hidden'); return; }
  setupGeminiSave.disabled = true;
  setupGeminiSave.textContent = 'Checking…';
  setupGeminiNote.classList.add('hidden');
  const res = await window.api.cloudSetKey('gemini', key);
  const status = res.success ? res.providers.gemini : { error: res.error };
  setupGeminiSave.disabled = false;
  setupGeminiSave.textContent = 'Continue';
  if (!res.success || !status.recommended) {
    setupGeminiNote.textContent = status.error || 'No Gemini model is available for this key.';
    setupGeminiNote.classList.remove('hidden');
    return;
  }
  setupGeminiKey.value = '';
  activeModel = status.recommended;
  saveActiveModel(activeModel);
  saveSetupMode('gemini');
  showSetupPanel(null);
  enterApp();
});
setupGeminiKey.addEventListener('keydown', (e) => { if (e.key === 'Enter') setupGeminiSave.click(); });

// ── Getting Ollama: start it if installed, otherwise install it ──────────────
const setupOllama             = document.getElementById('setupOllama');
const setupOllamaBtn          = document.getElementById('setupOllamaBtn');
const setupOllamaManualBtn    = document.getElementById('setupOllamaManualBtn');
const setupOllamaProgress     = document.getElementById('setupOllamaProgress');
const setupOllamaProgressBar  = setupOllamaProgress.querySelector('.progress-bar');
const setupOllamaProgressFill = setupOllamaProgress.querySelector('.progress-fill');
const setupOllamaProgressText = document.getElementById('setupOllamaProgressText');
const setupOllamaCancelBtn    = document.getElementById('setupOllamaCancelBtn');
let setupOllamaAction = null; // what the main button does right now
let ollamaWatchTimer = null;
let ollamaInstalling = false;

async function showOllamaSetup() {
  setupStatus.textContent = 'Looking for Ollama, the free program Athar uses to run AI on your computer…';
  const found = await window.api.findOllama();

  if (found.installed) {
    setupStatus.textContent = 'Starting Ollama…';
    const res = await window.api.startOllama();
    if (res.success) { checkSetup(); return; }
    setupStatus.textContent = `Ollama is installed but didn't start: ${res.error}`;
    showOllamaButtons('Try again', checkSetup);
    return;
  }

  setupStatus.innerHTML = 'Athar runs AI privately on your own computer using <strong>Ollama</strong>, a free program. ' +
    "It isn't installed yet.";
  if (found.canInstall) {
    const size = found.size ? ` (${formatBytes(found.size)} download)` : '';
    showOllamaButtons(`Install Ollama${size}`, installOllama);
  } else {
    showOllamaButtons('Download Ollama', () => window.api.openOllamaDownloadPage(), { manual: false });
  }
  watchForOllama(); // continue by itself if Ollama gets installed another way
}

function showOllamaButtons(label, action, { manual = true } = {}) {
  setupOllama.classList.remove('hidden');
  setupOllamaProgress.classList.add('hidden');
  setupOllamaBtn.classList.remove('hidden');
  setupOllamaBtn.textContent = label;
  setupOllamaAction = action;
  setupOllamaManualBtn.classList.toggle('hidden', !manual);
}

function watchForOllama() {
  stopOllamaWatch();
  ollamaWatchTimer = setInterval(async () => {
    if (ollamaInstalling) return;
    const res = await window.api.checkOllama();
    if (res.running) { stopOllamaWatch(); checkSetup(); }
  }, 4000);
}

function stopOllamaWatch() {
  if (ollamaWatchTimer) clearInterval(ollamaWatchTimer);
  ollamaWatchTimer = null;
}

async function installOllama() {
  stopOllamaWatch();
  ollamaInstalling = true;
  setupOllamaBtn.classList.add('hidden');
  setupOllamaManualBtn.classList.add('hidden');
  setupOllamaProgress.classList.remove('hidden');
  setupOllamaCancelBtn.classList.remove('hidden');
  setupOllamaProgressBar.classList.remove('indeterminate');
  setupOllamaProgressFill.style.width = '0%';
  setupOllamaProgressText.textContent = 'Starting the download…';
  setupStatus.textContent = 'Installing Ollama. You can keep using your computer meanwhile.';

  window.api.onOllamaInstallProgress((p) => {
    if (p.phase === 'download') {
      const pct = p.total ? Math.round((p.received / p.total) * 100) : 0;
      setupOllamaProgressFill.style.width = `${pct}%`;
      setupOllamaProgressText.textContent = p.total
        ? `Downloading… ${formatBytes(p.received)} of ${formatBytes(p.total)} (${pct}%)`
        : 'Downloading…';
      return;
    }
    // After the download, stopping halfway could leave a broken install
    setupOllamaCancelBtn.classList.add('hidden');
    setupOllamaProgressBar.classList.add('indeterminate');
    setupOllamaProgressText.textContent = {
      verify: 'Checking the download is the genuine Ollama…',
      install: 'Installing… this takes a minute or two',
      start: 'Starting Ollama…'
    }[p.phase] || '';
  });

  const res = await window.api.installOllama();
  ollamaInstalling = false;
  setupOllamaProgressBar.classList.remove('indeterminate');
  if (res.success) {
    setupOllama.classList.add('hidden');
    checkSetup();
    return;
  }
  setupStatus.textContent = res.cancelled ? 'Installation cancelled.' : `Couldn't install Ollama: ${res.error}`;
  showOllamaButtons('Try again', installOllama);
  watchForOllama();
}

setupOllamaBtn.addEventListener('click', () => { if (setupOllamaAction) setupOllamaAction(); });
setupOllamaManualBtn.addEventListener('click', () => window.api.openOllamaDownloadPage());
setupOllamaCancelBtn.addEventListener('click', () => {
  setupOllamaCancelBtn.classList.add('hidden');
  setupOllamaProgressText.textContent = 'Cancelling…';
  window.api.cancelOllamaInstall();
});

function embedSetupStep() {
  return { model: EMBED_MODEL, label: 'Multilingual Embedding Model (bge-m3)', size: EMBED_MODEL_SIZE };
}

function startSetupInstall(modelName) {
  const info = getModelInfo(modelName);
  const steps = [{
    model: modelName,
    label: `${modelName === recommendedModel() ? 'Recommended chat model' : 'Chat model'} (${info.label})`,
    size: `~${formatBytes(info.sizeBytes)}`
  }];
  if (setupNeedsEmbed) steps.push(embedSetupStep());

  activeModel = modelName;
  saveActiveModel(modelName);
  setupChoices.classList.add('hidden');
  setupCapCard.classList.add('hidden');
  setupStatus.textContent = `Downloading ${info.label || modelName}…`;
  renderSetupSteps(steps);
}

// The setup list: every model, grouped by the colour scale (best first). A native
// <select> can't show coloured dots, so the groups carry the same colours as emoji.
async function populateSetupModelSelect() {
  await loadHardware();
  const recommended = recommendedModel();
  const info = getModelInfo(recommended);
  setupDefaultBtn.textContent = `⬇ Install the recommended model: ${info.label} (${formatBytes(info.sizeBytes)})`;
  setupModelSelect.innerHTML = '';
  renderFitGuide(document.getElementById('setupFitGuideBody'));
  const groups = hardware
    ? FIT_LEVELS.map((l) => ({ title: `${l.emoji} ${l.name}`, models: MODEL_CATALOG.filter((m) => l.fits.includes(modelFit(m))) }))
    : [{ title: 'All models', models: MODEL_CATALOG }];
  for (const { title, models } of groups) {
    if (!models.length) continue;
    const group = document.createElement('optgroup');
    group.label = `${title} (${models.length})`;
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m.name;
      opt.textContent = `${m.label} — ${formatBytes(m.sizeBytes)}${m.name === recommended ? ' — recommended' : ''}`;
      group.appendChild(opt);
    }
    setupModelSelect.appendChild(group);
  }
  setupModelSelect.value = recommended;
  renderCapCard(recommended, setupCapCard);
}

setupModelSelect.addEventListener('change', () => renderCapCard(setupModelSelect.value, setupCapCard));
setupDefaultBtn.addEventListener('click', () => startSetupInstall(recommendedModel()));
if (setupSelectedBtn) {
  setupSelectedBtn.addEventListener('click', () => startSetupInstall(setupModelSelect.value || recommendedModel()));
}

function renderSetupSteps(missing) {
  setupSteps.innerHTML = '';
  missing.forEach(({ model, label, size }) => {
    const row = document.createElement('div');
    row.className = 'setup-step';
    row.id = `step-${model.replace(/[:.]/g, '-')}`;
    row.innerHTML = `
      <div class="step-info">
        <span class="step-label">${label}</span>
        <span class="step-size">${size}</span>
      </div>
      <div class="step-progress hidden">
        <div class="progress-bar"><div class="progress-fill"></div></div>
        <span class="progress-text">0%</span>
      </div>
      <span class="step-status">Waiting…</span>`;
    setupSteps.appendChild(row);
  });
  pullSequentially(missing, 0);
}

async function pullSequentially(missing, index) {
  if (index >= missing.length) { setTimeout(enterApp, 500); return; }
  const { model } = missing[index];
  const stepEl       = document.getElementById(`step-${model.replace(/[:.]/g, '-')}`);
  const progressWrap = stepEl.querySelector('.step-progress');
  const progressFill = stepEl.querySelector('.progress-fill');
  const progressText = stepEl.querySelector('.progress-text');
  const statusEl     = stepEl.querySelector('.step-status');

  statusEl.textContent = 'Downloading…';
  statusEl.style.color = 'var(--accent)';
  progressWrap.classList.remove('hidden');

  window.api.onPullProgress((status) => {
    if (status.model !== model) return;
    if (status.total && status.completed) {
      const pct = Math.round((status.completed / status.total) * 100);
      progressFill.style.width = `${pct}%`;
      progressText.textContent = `${pct}%`;
    } else if (status.status) {
      progressText.textContent = status.status;
    }
  });

  const result = await window.api.pullModel(model);
  if (result.success) {
    progressFill.style.width = '100%';
    statusEl.textContent = '✓ Done';
    statusEl.style.color = 'var(--success)';
    pullSequentially(missing, index + 1);
  } else {
    statusEl.textContent = `Failed: ${result.error}`;
    statusEl.style.color = 'var(--danger)';
  }
}

// ── Unfinished model downloads (the app was closed mid-download) ──────────────
// Ollama keeps the part already downloaded, so continuing resumes from there.
const resumeDownload     = document.getElementById('resumeDownload');
const resumeDownloadText = document.getElementById('resumeDownloadText');

async function unfinishedChatModels() {
  try {
    const res = await window.api.pendingDownloads();
    return (res && res.models ? res.models : []).filter((m) => m !== EMBED_MODEL);
  } catch {
    return [];
  }
}

/** In the app: "Qwen 3 8B didn't finish downloading" with Continue / Dismiss. */
async function offerUnfinishedDownload() {
  const [model] = await unfinishedChatModels();
  if (!model) { resumeDownload.classList.add('hidden'); return; }
  const label = getModelInfo(model).label || model;
  resumeDownloadText.textContent = `${label} didn't finish downloading.`;
  resumeDownload.classList.remove('hidden');
  document.getElementById('resumeDownloadBtn').onclick = () => {
    resumeDownload.classList.add('hidden');
    openSettingsModal();
    // Continue in Settings, with its progress bar (the download picks up where it stopped)
    if (![...modelSelect.options].some((o) => o.value === model)) {
      const opt = document.createElement('option');
      opt.value = model;
      opt.textContent = label;
      modelSelect.appendChild(opt);
    }
    modelSelect.value = model;
    modelSelect.dispatchEvent(new Event('change'));
    modelDownloadBtn.click();
  };
  document.getElementById('resumeDownloadDismiss').onclick = async () => {
    resumeDownload.classList.add('hidden');
    await window.api.discardPendingDownload(model);
    offerUnfinishedDownload(); // another one?
  };
}

async function enterApp() {
  setupOverlay.classList.add('hidden');
  appShell.classList.remove('hidden');
  loadSessionList();
  loadModelSelector();
  await initSavedHistory();
  await initWorkspace();
  setupPermissionModal();
  offerUnfinishedDownload();
}

async function initWorkspace() {
  try {
    const res = await window.api.getWorkspace();
    if (res.success && res.workspacePath) {
      setWorkspaceUI(res.workspacePath);
    } else {
      setWorkspaceUI(null);
    }
  } catch (e) {
    setWorkspaceUI(null);
  }
}

function setWorkspaceUI(folderPath) {
  activeWorkspaceDir = folderPath;
  if (folderPath) {
    const folderName = folderPath.split(/[/\\]/).pop() || folderPath;
    workspaceText.textContent = folderName;
    workspaceZone.title = `Project folder (read-only): ${folderPath}`;
    workspaceZone.classList.add('active');
    clearWorkspaceBtn.classList.remove('hidden');
  } else {
    workspaceText.textContent = 'Choose a folder…';
    workspaceZone.title = 'Let the assistant read a project folder (read-only — it can never change your files)';
    workspaceZone.classList.remove('active');
    clearWorkspaceBtn.classList.add('hidden');
  }
  if (typeof updateCapabilityUI === 'function' && modelLimits) updateCapabilityUI();
}

if (workspaceZone) {
  workspaceZone.addEventListener('click', async (e) => {
    if (e.target.closest('#clearWorkspaceBtn')) return;
    if (!modelSupport().tools) { updateCapabilityUI(); return; } // note explains why it's off
    const res = await window.api.selectWorkspace();
    if (res.success && res.workspacePath) {
      setWorkspaceUI(res.workspacePath);
    }
  });
}

if (clearWorkspaceBtn) {
  clearWorkspaceBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await window.api.clearWorkspace();
    setWorkspaceUI(null);
  });
}

function buildPermissionPreview(toolName, args) {
  // Explanation written by the main process (e.g. why an unfamiliar web address needs approval).
  return args.preview || '';
}

function showPermissionRequest(data) {
  const { requestId, toolName, args = {} } = data;
  currentPermissionReqId = requestId;

  const waiting = permissionQueue.length;
  const baseSub = 'The AI model is asking for permission:';
  permSub.textContent = waiting > 0 ? `${baseSub} (${waiting} more request${waiting > 1 ? 's' : ''} waiting)` : baseSub;

  permToolName.textContent = toolName;
  permTarget.textContent = args.url || args.rel_path || args.files || args.target || args.name || args.message || 'Workspace Repository';

  const previewContent = buildPermissionPreview(toolName, args);
  if (previewContent) {
    permContent.textContent = previewContent;
    permPreviewBlock.classList.remove('hidden');
  } else {
    permPreviewBlock.classList.add('hidden');
  }

  permissionModal.classList.remove('hidden');
}

function answerPermission(approved) {
  if (currentPermissionReqId) {
    window.api.respondToolPermission(currentPermissionReqId, approved);
    currentPermissionReqId = null;
  }
  showNextPermissionRequest();
}

// Tools can run in parallel, so several requests may be waiting: show the next one.
function showNextPermissionRequest() {
  const next = permissionQueue.shift();
  if (next) showPermissionRequest(next);
  else permissionModal.classList.add('hidden');
}

/** Stop was pressed (or the request timed out): the question is gone, answered "no" by the app. */
function cancelPermissionRequest({ requestId }) {
  if (requestId === currentPermissionReqId) {
    currentPermissionReqId = null;
    showNextPermissionRequest();
    return;
  }
  const i = permissionQueue.findIndex((r) => r.requestId === requestId);
  if (i < 0) return;
  permissionQueue.splice(i, 1);
  const waiting = permissionQueue.length;
  permSub.textContent = permSub.textContent.replace(/ \(\d+ more requests? waiting\)$/, '') +
    (waiting ? ` (${waiting} more request${waiting > 1 ? 's' : ''} waiting)` : '');
}

function setupPermissionModal() {
  window.api.onToolPermissionRequest((data) => {
    if (currentPermissionReqId) {
      permissionQueue.push(data);
      const waiting = permissionQueue.length;
      permSub.textContent = permSub.textContent.replace(/ \(\d+ more requests? waiting\)$/, '') +
        ` (${waiting} more request${waiting > 1 ? 's' : ''} waiting)`;
      return;
    }
    showPermissionRequest(data);
  });

  window.api.onToolPermissionCancel(cancelPermissionRequest);

  permDenyBtn.addEventListener('click', () => answerPermission(false));
  permApproveBtn.addEventListener('click', () => answerPermission(true));
}

async function initSavedHistory() {
  window.api.onMemoryProgress((stats) => {
    memoryStats = stats;
    renderMemoryStatus();
  });
  try {
    const res = await window.api.memoryStats();
    if (res.success) {
      memoryStats = res;
      renderMemoryStatus();
      renderHistoryTab();
    }
  } catch (err) {
    console.warn('Could not load memory stats:', err);
  }
}

/** Import-zone label + status line: how much history is remembered and whether it's still being indexed. */
function renderMemoryStatus() {
  if (!memoryStats) return;
  const imported = Object.entries(memoryStats.sources || {}).filter(([src]) => src !== 'app');
  const importedCount = imported.reduce((n, [, s]) => n + s.count, 0);
  importZone.classList.toggle('loaded', importedCount > 0);
  const parts = lastImportNote ? [lastImportNote] : [];
  if (memoryStats.pending > 0) {
    const pct = memoryStats.passages ? Math.floor((memoryStats.embedded / memoryStats.passages) * 100) : 0;
    parts.push(memoryStats.error
      ? `Indexing paused (${memoryStats.error.slice(0, 80)}). Keyword search still works; it resumes automatically.`
      : `Indexing memory… ${pct}%. You can chat meanwhile.`);
  } else if (importedCount > 0) {
    parts.push(`${importedCount.toLocaleString()} imported conversation${importedCount === 1 ? '' : 's'} in memory`);
  }
  importStatus.textContent = parts.join(' ');
  importStatus.classList.toggle('hidden', parts.length === 0);
  if (!memoryView.classList.contains('hidden')) renderMemorySummary();
}

// ── Model selector ────────────────────────────────────────────────────────────
function formatBytes(bytes) {
  if (!bytes) return '?';
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

// ── Cloud models: Gemini, ChatGPT, Claude (the user's own API keys) ─────────
// The keys are saved by the main process (encrypted); this window only learns
// whether one is set, and the models it can use.
const cloudProvidersEl = document.getElementById('cloudProviders');

/** The small square in front of a model: where it runs, or whose it is. */
const MODEL_ICONS = {
  local: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  gemini: '✦',
  openai: '<svg viewBox="0 0 24 24"><path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></svg>',
  anthropic: '✳'
};
function modelIcon(kind, small = false) {
  const k = MODEL_ICONS[kind] ? kind : 'local';
  return `<span class="mp-icon mp-icon-${k}${small ? ' small' : ''}" aria-hidden="true">${MODEL_ICONS[k]}</span>`;
}

function showCloudNote(provider, text, ok = false) {
  const row = cloudProvidersEl.querySelector(`[data-provider="${provider}"]`);
  const note = row && row.querySelector('.gemini-note');
  if (!note) return;
  note.textContent = text || '';
  note.classList.toggle('ok', ok);
  note.classList.toggle('hidden', !text);
}

function renderCloudProviders() {
  cloudProvidersEl.innerHTML = '';
  for (const [id, p] of Object.entries(CLOUD_PROVIDERS)) {
    const st = cloudState[id] || {};
    const count = (st.models || []).length;
    const row = document.createElement('div');
    row.className = 'cloud-provider';
    row.dataset.provider = id;
    row.innerHTML = `
      <div class="cloud-provider-head">
        ${modelIcon(id)}
        <div class="cloud-provider-title"><strong>${p.name}</strong><span>${p.company} · ${p.plan}</span></div>
        ${st.hasKey && count ? `<span class="cloud-provider-state">✓ ${count} model${count === 1 ? '' : 's'}</span>` : ''}
      </div>
      ${st.hasKey
    ? '<div class="cloud-provider-actions"><span>Key saved, stored encrypted on this computer.</span><button class="text-btn danger" type="button" data-action="remove">Remove key</button></div>'
    : `<div class="gemini-key-form">
          <input type="password" class="settings-input" placeholder="Paste your ${p.name} API key" autocomplete="off" spellcheck="false" />
          <button class="primary-btn" type="button" data-action="save">Save</button>
        </div>
        <p class="cloud-provider-hint">Get a key at <a href="${p.keyUrl}" target="_blank" rel="noopener">${p.keyUrl.replace(/^https:\/\//, '')}</a></p>`}
      <p class="gemini-note hidden"></p>`;
    cloudProvidersEl.appendChild(row);
    if (st.success === false && st.error) showCloudNote(id, st.error);
    else if (!st.hasKey && st.encryption === false) showCloudNote(id, 'This computer can\'t store an API key securely, so cloud models can\'t be used here.');

    const input = row.querySelector('input');
    const save = row.querySelector('[data-action="save"]');
    if (save) {
      save.addEventListener('click', () => saveCloudKey(id, input, save));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
    }
    const remove = row.querySelector('[data-action="remove"]');
    if (remove) remove.addEventListener('click', () => removeCloudKey(id));
  }
}

async function loadCloudStatus() {
  try { cloudState = (await window.api.cloudStatus()) || {}; } catch { cloudState = {}; }
  renderCloudProviders();
}

async function saveCloudKey(provider, input, button) {
  const key = input.value.trim();
  if (!key) { showCloudNote(provider, 'Paste your API key first.'); return; }
  button.disabled = true;
  button.textContent = 'Checking…';
  showCloudNote(provider, '');
  const res = await window.api.cloudSetKey(provider, key);
  button.disabled = false;
  button.textContent = 'Save';
  if (!res.success) { showCloudNote(provider, res.error || 'The key could not be saved.'); return; }
  input.value = '';
  // Switch to the suggested model so it's ready to use
  const st = res.providers[provider];
  if (st && st.recommended) { activeModel = st.recommended; saveActiveModel(activeModel); }
  await loadModelSelector(); // reloads the providers too
  const count = (st && st.models ? st.models.length : 0);
  showCloudNote(provider, `Saved. ${count} ${CLOUD_PROVIDERS[provider].name} model${count === 1 ? '' : 's'} added to the model list` +
    `${st && st.recommended ? ` — now using ${modelDisplayName(st.recommended)}` : ''}.`, true);
}

async function removeCloudKey(provider) {
  const p = CLOUD_PROVIDERS[provider];
  if (!confirm(`Remove your ${p.name} API key from this computer? ${p.name} models will disappear from the model list.`)) return;
  await window.api.cloudClearKey(provider);
  await loadModelSelector(); // a model of this provider in use falls back to another one
  showCloudNote(provider, 'Key removed.', true);
}

// ── The model list: categorised, in the hidden <select> the picker shows ────
async function loadModelSelector() {
  try {
    const result = await window.api.listModels();
    const installedRaw = (result.success && result.models) ? result.models : [];

    // Filter out bge-m3 and embedding models — chat selector ONLY shows language models
    const EMBED_FILTER = /bge-m3|embed|nomic-embed/i;
    const installed = installedRaw.filter((m) => !EMBED_FILTER.test(m.name));

    await loadHardware();
    const recommended = recommendedModel();
    // Installed models, matched to the catalog ("mistral:latest" is mistral:7b)
    const findInstalled = (entry) => installed.find((m) => isCatalogModel(entry, m.name));

    // Build list: catalog entries merged with any extra installed chat models
    const extras = installed
      .filter((m) => !catalogEntry(m.name))
      .map((m) => ({ name: m.name, label: m.name.replace(/:latest$/, ''), sizeBytes: m.size || 0, _extra: true }));

    // Installed models smallest first; models to download: the recommended one, then by colour
    // (Fast, Good, Slow…), then the most used families first (each family's sizes together, smallest first)
    const rank = new Map(MODEL_CATALOG.map((m) => { const l = fitLevel(modelFit(m)); return [m.name, l ? FIT_LEVELS.indexOf(l) : FIT_LEVELS.length]; }));
    const allEntries = [...MODEL_CATALOG, ...extras].sort((a, b) => {
      const ia = Boolean(a._extra || findInstalled(a));
      const ib = Boolean(b._extra || findInstalled(b));
      if (ia || ib) return ia && ib ? a.sizeBytes - b.sizeBytes : ia ? -1 : 1;
      if ((a.name === recommended) !== (b.name === recommended)) return a.name === recommended ? -1 : 1;
      return (rank.get(a.name) - rank.get(b.name)) ||
        (b.popularity || 0) - (a.popularity || 0) || a.family.localeCompare(b.family) || a.sizeBytes - b.sizeBytes;
    });

    modelSelect.innerHTML = '';
    installedCapabilities.clear();
    await loadCloudStatus();

    const group = (category, label) => {
      const g = document.createElement('optgroup');
      g.label = label;
      g.dataset.category = category;
      modelSelect.appendChild(g);
      return g;
    };
    // Local models: the installed ones first, then the ones that can be downloaded
    const onThisPc = group('local', 'On this computer');
    const toDownload = group('download', 'Download to this computer');
    for (const entry of allEntries) {
      const inst = entry._extra ? installed.find((m) => m.name === entry.name) : findInstalled(entry);
      const caps = inst && Array.isArray(inst.capabilities) ? inst.capabilities : null;
      if (caps) {
        installedCapabilities.set(entry.name, caps);
        installedCapabilities.set(inst.name, caps);
      }
      const opt  = document.createElement('option');
      // Installed: the name Ollama has it under ("mistral:latest"); else the one to download
      opt.value  = inst ? inst.name : entry.name;
      opt.dataset.installed = inst ? 'true' : 'false';
      opt.dataset.label = entry.label;
      const fit = modelFit(entry);
      if (fit) opt.dataset.fit = fit;
      const sizeStr = inst ? formatBytes(inst.size) : `${formatBytes(entry.sizeBytes)} download`;
      const noTools = caps ? !caps.includes('tools') : entry.tools === false;
      const vision = caps ? caps.includes('vision') : entry.vision;
      // The colour level in words; the exact memory figures are in the details card
      opt.dataset.meta = [fit ? FIT_SHORT[fit] : null, sizeStr,
        vision ? 'sees images' : null, entry.thinking ? 'reasoning' : null, noTools ? 'no tools' : null].filter(Boolean).join(' · ');
      if (entry.name === recommended) opt.dataset.badge = 'Recommended';
      opt.textContent = inst
        ? `✓  ${entry.label}  (${sizeStr})${noTools ? '  · no tools' : ''}`
        : `${entry.label}  (${sizeStr}) · not downloaded`;
      (inst ? onThisPc : toDownload).appendChild(opt);
    }

    // Cloud models (with the user's API keys), one group per provider
    for (const [provider, p] of Object.entries(CLOUD_PROVIDERS)) {
      const st = cloudState[provider];
      const list = (st && st.models) || [];
      if (!list.length) continue;
      const g = group(provider, p.name);
      for (const m of list) {
        installedCapabilities.set(m.name, ['completion', 'vision', ...(m.tools ? ['tools'] : [])]);
        const opt = document.createElement('option');
        opt.value = m.name;
        opt.dataset.installed = 'true';
        opt.dataset.cloud = 'true';
        opt.dataset.label = m.label;
        opt.dataset.meta = m.label === m.id ? `${p.company}` : m.id;
        if (m.name === st.recommended) opt.dataset.badge = 'Recommended';
        opt.textContent = `☁️  ${m.label}`;
        g.appendChild(opt);
      }
    }
    for (const g of [...modelSelect.querySelectorAll('optgroup')]) if (!g.children.length) g.remove();

    // Select activeModel if present, else first installed entry
    // Must be installed: a saved/remembered model may since have been uninstalled.
    const activeOpt = [...modelSelect.options].find(
      (o) => o.dataset.installed === 'true' && (o.value === activeModel || o.value.startsWith(activeModel + ':'))
    );
    if (activeOpt) {
      modelSelect.value = activeOpt.value;
    } else {
      const firstInstalled = [...modelSelect.options].find((o) => o.dataset.installed === 'true');
      if (firstInstalled) {
        modelSelect.value = firstInstalled.value;
        activeModel = firstInstalled.value;
        saveActiveModel(activeModel);
      }
    }

    refreshModelAction();
  } catch (err) {
    console.warn('Could not load model list:', err);
  }
}

// ── Model picker: a modern, categorised dropdown over the hidden <select> ────
// The <select> stays the source of truth (everything else reads and sets it);
// the picker only shows it and sets its value.
const modelPickerBtn    = document.getElementById('modelPickerBtn');
const modelPickerPanel  = document.getElementById('modelPickerPanel');
const modelPickerSearch = document.getElementById('modelPickerSearch');
const modelPickerList   = document.getElementById('modelPickerList');

const MODEL_CATEGORIES = {
  local:     { title: 'On this computer',          sub: 'private · offline' },
  download:  { title: 'Download to this computer', sub: 'free · private once downloaded' },
  gemini:    { title: 'Gemini',  sub: 'Google · free plan' },
  other:     { title: 'Other',   sub: '' }
};

const categoryOf = (opt) => (opt && opt.parentElement && opt.parentElement.dataset.category) || (opt && cloudProviderOf(opt.value)) || 'other';
const CHECK_SVG = '<svg class="mp-item-end" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const DOWNLOAD_SVG = '<svg class="mp-item-end muted" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';

function renderModelPicker() {
  const opt = modelSelect.options[modelSelect.selectedIndex];
  const nameEl = document.getElementById('modelPickerName');
  const metaEl = document.getElementById('modelPickerMeta');
  const iconEl = document.getElementById('modelPickerIcon');
  if (!opt) {
    nameEl.textContent = 'Choose a model';
    metaEl.textContent = '';
    iconEl.innerHTML = modelIcon('local');
  } else {
    const cat = categoryOf(opt);
    const info = MODEL_CATEGORIES[cat] || MODEL_CATEGORIES.other;
    nameEl.textContent = opt.dataset.label || opt.textContent.trim();
    metaEl.textContent = cat === 'download'
      ? `Not downloaded yet · ${opt.dataset.meta || ''}`
      : `${info.title} · ${cat === 'local' ? (opt.dataset.meta || '') : info.sub}`;
    iconEl.innerHTML = modelIcon(cat === 'other' ? 'local' : cat);
  }
  if (!modelPickerPanel.classList.contains('hidden')) renderModelPickerList();
}

let pickerShowTooBig = false;

function renderModelPickerList() {
  const q = modelPickerSearch.value.trim().toLowerCase();
  // "qwen3" finds "Qwen 3 · 8B" (its real name is qwen3:8b), and so does "qwen 3"
  const matches = (opt) => !q || `${opt.value} ${opt.dataset.label || opt.textContent} ${opt.dataset.meta || ''}`.toLowerCase().includes(q);
  // Groups as in the <select>; options outside a group go under "Other"
  const groups = [];
  const loose = [];
  for (const child of modelSelect.children) {
    if (child.tagName === 'OPTGROUP') groups.push({ category: child.dataset.category || 'other', options: [...child.children] });
    else loose.push(child);
  }
  if (loose.length) groups.push({ category: 'other', options: loose });

  const html = [];
  for (const { category, options } of groups) {
    let shown = options.filter(matches);
    // Models too big for this computer: hidden until asked for
    const tooBig = category === 'download' ? shown.filter((o) => o.dataset.fit === 'no') : [];
    if (tooBig.length && !pickerShowTooBig) shown = shown.filter((o) => o.dataset.fit !== 'no');
    if (!shown.length && !tooBig.length) continue;
    const info = MODEL_CATEGORIES[category] || MODEL_CATEGORIES.other;
    html.push(`<div class="mp-group"><div class="mp-group-head">${modelIcon(category === 'other' ? 'local' : category, true)}` +
      `<span class="mp-group-title">${escapeHtml(info.title)}</span><span class="mp-group-sub">${escapeHtml(info.sub)}</span></div>`);
    for (const opt of shown) {
      const selected = opt.value === modelSelect.value;
      html.push(`<button type="button" class="mp-item${selected ? ' selected' : ''}" role="option" aria-selected="${selected}" data-value="${escapeHtml(opt.value)}">` +
        `<span class="mp-item-text"><span class="mp-item-name">${opt.dataset.fit ? fitDot(opt.dataset.fit) : ''}${escapeHtml(opt.dataset.label || opt.textContent.trim())}</span>` +
        `<span class="mp-item-meta">${escapeHtml(opt.dataset.meta || '')}</span></span>` +
        `${opt.dataset.badge ? `<span class="mp-item-badge">${escapeHtml(opt.dataset.badge)}</span>` : ''}` +
        `${selected ? CHECK_SVG : category === 'download' ? DOWNLOAD_SVG : ''}</button>`);
    }
    if (tooBig.length) {
      html.push(`<button type="button" class="mp-more" data-toggle-too-big="1">${pickerShowTooBig
        ? 'Hide the models too big for this PC'
        : `Show ${tooBig.length} more model${tooBig.length === 1 ? '' : 's'} too big for this PC`}</button>`);
    }
    html.push('</div>');
  }
  // Cloud providers without a key: a way to add one
  const missing = Object.entries(CLOUD_PROVIDERS).filter(([id]) => !(cloudState[id] && cloudState[id].hasKey));
  if (missing.length && !q) {
    html.push('<div class="mp-group"><div class="mp-group-head"><span class="mp-group-title">Cloud models</span><span class="mp-group-sub">your own API key</span></div>');
    for (const [id, p] of missing) {
      html.push(`<button type="button" class="mp-item add" data-add="${id}">${modelIcon(id, true)}` +
        `<span class="mp-item-text"><span class="mp-item-name">Add a ${escapeHtml(p.name)} API key…</span>` +
        `<span class="mp-item-meta">${escapeHtml(p.company)} · ${escapeHtml(p.plan)}</span></span></button>`);
    }
    html.push('</div>');
  }
  modelPickerList.innerHTML = html.length ? html.join('') : '<p class="mp-empty">No models match.</p>';
}

function openModelPicker() {
  modelPickerSearch.value = '';
  modelPickerPanel.classList.remove('hidden');
  modelPickerBtn.setAttribute('aria-expanded', 'true');
  // The colour guide: only where the list shows colours (the computer's memory is known)
  const guide = document.getElementById('modelPickerFitGuide');
  guide.classList.toggle('hidden', !hardware);
  if (hardware) renderFitGuide(document.getElementById('modelPickerFitGuideBody'));
  renderModelPickerList();
  const sel = modelPickerList.querySelector('.mp-item.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
  modelPickerSearch.focus();
}

function closeModelPicker(focusButton = false) {
  if (modelPickerPanel.classList.contains('hidden')) return;
  modelPickerPanel.classList.add('hidden');
  modelPickerBtn.setAttribute('aria-expanded', 'false');
  if (focusButton) modelPickerBtn.focus();
}

modelPickerBtn.addEventListener('click', () => {
  if (modelPickerPanel.classList.contains('hidden')) openModelPicker(); else closeModelPicker();
});
modelPickerSearch.addEventListener('input', renderModelPickerList);
modelPickerList.addEventListener('click', (e) => {
  if (e.target.closest('[data-toggle-too-big]')) {
    pickerShowTooBig = !pickerShowTooBig;
    renderModelPickerList();
    return;
  }
  const item = e.target.closest('.mp-item');
  if (!item) return;
  if (item.dataset.add) {
    // "Add a ChatGPT API key…": to that provider's key field, below in Settings
    closeModelPicker();
    const row = cloudProvidersEl.querySelector(`[data-provider="${item.dataset.add}"]`);
    if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); const input = row.querySelector('input'); if (input) input.focus(); }
    return;
  }
  modelSelect.value = item.dataset.value;
  modelSelect.dispatchEvent(new Event('change'));
  closeModelPicker(true);
});
// Keyboard: arrows move through the list, Enter picks, Escape closes
modelPickerPanel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeModelPicker(true); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
  const items = [...modelPickerList.querySelectorAll('.mp-item')];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Enter') {
    if (i < 0) { e.preventDefault(); items[0].click(); }
    return;
  }
  e.preventDefault();
  const next = e.key === 'ArrowDown' ? (i < 0 ? 0 : Math.min(items.length - 1, i + 1)) : (i <= 0 ? -1 : i - 1);
  if (next < 0) modelPickerSearch.focus(); else items[next].focus();
});
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#modelPicker')) closeModelPicker();
});

// ── Model capabilities → which features are available ─────────────────────────
// Decided from what Ollama reports for the selected model (/api/show
// "capabilities"), so any model — including ones installed later — gets the
// right features without a hand-maintained list.
//   vision → images            tools → project folder, opening links,
//                                       reading files on demand, deeper memory search
// If Ollama doesn't report capabilities (older versions), assume tools work
// and use the catalog's vision flag.

function modelSupport(modelName = activeModel) {
  const caps = installedCapabilities.get(modelName);
  if (!caps) {
    const info = getModelInfo(modelName);
    return { known: false, vision: Boolean(info.vision), tools: true };
  }
  return { known: true, vision: caps.includes('vision'), tools: caps.includes('tools') };
}

const modelLimits    = document.getElementById('modelLimits');
const composerNotice = document.getElementById('composerNotice');
const workspaceNote  = document.getElementById('workspaceNote');
let composerNoticeTimer = null;

/** A short-lived message under the composer (e.g. "this model can't see images"). */
function showComposerNotice(text) {
  composerNotice.textContent = text;
  composerNotice.classList.remove('hidden');
  clearTimeout(composerNoticeTimer);
  composerNoticeTimer = setTimeout(() => composerNotice.classList.add('hidden'), 6000);
}

function modelDisplayName(modelName = activeModel) {
  return getModelInfo(modelName).label || modelName;
}

/** Applies the selected model's capabilities everywhere in the UI. Call after switching model. */
// ── "Search" button in the message box ───────────────────────────────────────
// Off by default: the model may search the web and open links only while it's
// on, and only models that use it well can (14B+ local models and Gemini).
// Remembered between app starts.
const webSearchToggle = document.getElementById('webSearchToggle');
const WEB_SEARCH_KEY = 'athar.searchOn';
let webSearchOn = false;
let webSearchAvailable = false; // the selected model may search
try { webSearchOn = localStorage.getItem(WEB_SEARCH_KEY) === 'true'; } catch { /* storage unavailable */ }

function renderWebSearchToggle() {
  const on = webSearchOn && webSearchAvailable;
  webSearchToggle.classList.toggle('active', on);
  webSearchToggle.classList.toggle('unavailable', !webSearchAvailable);
  webSearchToggle.setAttribute('aria-pressed', String(on));
  webSearchToggle.title = !webSearchAvailable
    ? `${modelDisplayName()} can't search the web — choose a larger model (14B or more) or Gemini to use Search.`
    : on
      ? 'Search is on: the model may search the web and open links for this chat\'s answers. Click to turn off.'
      : 'Search is off: nothing goes online. Click to let the model search the web and open links.';
}
webSearchToggle.addEventListener('click', () => {
  if (!webSearchAvailable) { showComposerNotice(webSearchToggle.title); return; }
  webSearchOn = !webSearchOn;
  try { localStorage.setItem(WEB_SEARCH_KEY, String(webSearchOn)); } catch { /* storage unavailable */ }
  renderWebSearchToggle();
});

/** Whether the selected model may search: asked once per model. */
const searchAbility = new Map();
async function refreshWebSearchAvailability() {
  const model = activeModel;
  if (!searchAbility.has(model)) {
    try { searchAbility.set(model, Boolean((await window.api.modelCanSearch(model)).canSearch)); } catch { searchAbility.set(model, false); }
  }
  if (model === activeModel) { webSearchAvailable = searchAbility.get(model); renderWebSearchToggle(); }
}
renderWebSearchToggle();

function updateCapabilityUI() {
  refreshWebSearchAvailability();
  const support = modelSupport();
  const name = modelDisplayName();

  // Images need vision
  attachImgBtn.classList.toggle('hidden', !support.vision);
  attachImgBtn.title = `Attach an image for ${name}`;
  if (!support.vision && attachedImages.length > 0) {
    clearAttachedImages();
    showComposerNotice(`${name} can't see images, so the attached image was removed.`);
  }

  // Everything below needs tool calling
  if (support.tools) {
    modelLimits.classList.add('hidden');
    modelLimits.innerHTML = '';
  } else {
    modelLimits.innerHTML =
      `<span class="model-limits-text"><strong>${escapeHtml(name)}</strong> has limited features: ` +
      'web search is automatic only (it can\'t open links), attached files are read as excerpts, ' +
      'the project folder is off.</span> ' +
      '<button type="button" class="model-limits-link">Change model</button>';
    modelLimits.title = 'This model does not support tool calling. It still gets your memories ' +
      'and automatic web research for up-to-date questions. For full features, choose a model marked with tool support.';
    modelLimits.querySelector('.model-limits-link').addEventListener('click', openSettingsModal);
    modelLimits.classList.remove('hidden');
  }

  // Project folder (in Settings)
  workspaceZone.classList.toggle('disabled', !support.tools);
  if (support.tools) {
    workspaceNote.classList.add('hidden');
  } else {
    workspaceNote.textContent = activeWorkspaceDir
      ? `Not used with ${name}: it can't read files (no tool support). Your folder stays selected for when you switch back.`
      : `Not available with ${name}: it can't read files (no tool support). Choose a model with tool support to use a project folder.`;
    workspaceNote.classList.remove('hidden');
  }
}

function clearAttachedImages() {
  queueMicrotask(updateSendState); // attachments changed
  attachedImages = [];
  if (imagePreviewBar) {
    imagePreviewBar.innerHTML = '';
    imagePreviewBar.classList.add('hidden');
  }
  if (imageFileInput) imageFileInput.value = '';
}

function removeAttachedImage(index) {
  attachedImages.splice(index, 1);
  renderImagePreviews();
}

function renderImagePreviews() {
  queueMicrotask(updateSendState); // attachments changed
  if (!imagePreviewBar) return;
  if (attachedImages.length === 0) {
    imagePreviewBar.innerHTML = '';
    imagePreviewBar.classList.add('hidden');
    return;
  }
  imagePreviewBar.innerHTML = '';
  imagePreviewBar.classList.remove('hidden');

  attachedImages.forEach((img, idx) => {
    const chip = document.createElement('div');
    chip.className = 'image-preview-chip';
    chip.innerHTML = `
      <img src="${img.dataUrl}" alt="" />
      <div class="image-preview-info">
        <span class="image-preview-name">${escapeHtml(img.name)}</span>
      </div>
      <button type="button" class="image-preview-remove" title="Remove image" aria-label="Remove">${ICONS.close}</button>
    `;
    chip.querySelector('.image-preview-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removeAttachedImage(idx);
    });
    imagePreviewBar.appendChild(chip);
  });
}

function addImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = e.target.result;
    const base64 = dataUrl.split(',')[1];
    attachedImages.push({
      name: file.name || 'Pasted Image',
      dataUrl,
      base64
    });
    renderImagePreviews();
  };
  reader.readAsDataURL(file);
}

if (attachImgBtn && imageFileInput) {
  attachImgBtn.addEventListener('click', () => imageFileInput.click());
  imageFileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      addImageFile(e.target.files[0]);
    }
  });
}

function clearAttachedDocuments() {
  queueMicrotask(updateSendState); // attachments changed
  attachedDocuments = [];
  if (docPreviewBar) {
    docPreviewBar.innerHTML = '';
    docPreviewBar.classList.add('hidden');
  }
  if (documentFileInput) documentFileInput.value = '';
}

async function removeAttachedDocument(index) {
  const [doc] = attachedDocuments.splice(index, 1);
  renderDocumentPreviews();
  // Un-attaching a file that was only just added (not pre-existing in this chat) also
  // removes it from the session, so cancelled attachments don't linger as resources.
  if (doc && doc.id && !doc.reused && activeSessionId) {
    await window.api.removeResource(activeSessionId, doc.id);
    renderSessionResourcesUI(activeSessionId);
  }
}

// Simple line icons (inherit the text colour via stroke="currentColor").
const svgIcon = (paths) => `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const FILE_OUTLINE = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>';
const ICONS = {
  file: svgIcon(`${FILE_OUTLINE}<path d="M9 13h6M9 17h4"/>`),
  code: svgIcon(`${FILE_OUTLINE}<path d="M10 12.5l-2 2 2 2M14 12.5l2 2-2 2"/>`),
  data: svgIcon(`${FILE_OUTLINE}<path d="M8.5 12h7v6h-7zM8.5 15h7M12 12v6"/>`),
  pdf: svgIcon(`${FILE_OUTLINE}<path d="M9 17v-4h1.5a1.25 1.25 0 0 1 0 2.5H9"/>`),
  close: svgIcon('<path d="M6 6l12 12M18 6L6 18"/>')
};

function getDocumentIcon(ext) {
  if (ext === '.pdf') return ICONS.pdf;
  if (['.py', '.js', '.ts', '.jsx', '.tsx', '.html', '.css', '.c', '.cpp', '.h', '.java', '.rs', '.go', '.sh', '.sql'].includes(ext)) return ICONS.code;
  if (['.json', '.csv', '.yaml', '.yml', '.xml', '.toml'].includes(ext)) return ICONS.data;
  return ICONS.file;
}

function renderDocumentPreviews() {
  queueMicrotask(updateSendState); // attachments changed
  if (!docPreviewBar) return;
  if (attachedDocuments.length === 0) {
    docPreviewBar.innerHTML = '';
    docPreviewBar.classList.add('hidden');
    return;
  }
  docPreviewBar.innerHTML = '';
  docPreviewBar.classList.remove('hidden');

  attachedDocuments.forEach((doc, idx) => {
    const chip = document.createElement('div');
    chip.className = 'doc-preview-chip';
    const icon = getDocumentIcon(doc.ext);
    const sizeStr = doc.size ? `${(doc.size / 1024).toFixed(1)} KB` : '';
    const details = [
      doc.noText ? '⚠ no readable text (scanned?)' : null,
      sizeStr,
      doc.pageCount ? `${doc.pageCount} page${doc.pageCount > 1 ? 's' : ''}` : null,
      doc.ext !== '.pdf' && doc.lineCount ? `${doc.lineCount} line${doc.lineCount > 1 ? 's' : ''}` : null
    ].filter(Boolean).join(' · ');

    chip.innerHTML = `
      <span class="doc-preview-icon">${icon}</span>
      <div class="doc-preview-info">
        <span class="doc-preview-name">${escapeHtml(doc.name)}</span>
        <span class="doc-preview-meta">${escapeHtml(details)}</span>
      </div>
      <button type="button" class="doc-preview-remove" title="Remove document" aria-label="Remove">${ICONS.close}</button>
    `;
    chip.querySelector('.doc-preview-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removeAttachedDocument(idx);
    });
    docPreviewBar.appendChild(chip);
  });
}

async function renderSessionResourcesUI(sessionId) {
  if (!sessionId || !sessionResourcesBar || !sessionResourcesList) return;
  const res = await window.api.listResources(sessionId);
  const resources = (res && res.success && res.resources) ? res.resources : [];

  if (resources.length === 0) {
    sessionResourcesList.innerHTML = '';
    sessionResourcesBar.classList.add('hidden');
    return;
  }

  sessionResourcesList.innerHTML = '';
  sessionResourcesBar.classList.remove('hidden');

  resources.forEach((r) => {
    const chip = document.createElement('div');
    chip.className = 'resource-chip-item';
    const icon = getDocumentIcon(r.ext);
    const sizeStr = r.size ? `${(r.size / 1024).toFixed(1)} KB` : '';
    const details = r.noText ? '⚠ no readable text' : (r.pageCount ? `${r.pageCount} page(s)` : sizeStr);

    chip.innerHTML = `
      <span class="resource-chip-icon">${icon}</span>
      <span class="resource-chip-name">${escapeHtml(r.name)}</span>
      <span class="resource-chip-meta">(${escapeHtml(details)})</span>
      <button type="button" class="resource-chip-remove" title="Remove resource from session" aria-label="Remove">${ICONS.close}</button>
    `;

    chip.querySelector('.resource-chip-remove').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm(`Remove resource "${r.name}" from this chat session?`)) {
        await window.api.removeResource(sessionId, r.id);
        renderSessionResourcesUI(sessionId);
      }
    });

    sessionResourcesList.appendChild(chip);
  });
}

async function addDocumentFile(file) {
  if (!file) return;
  try {
    const filePath = window.api.getFilePath(file);
    if (!filePath) return;
    if (!activeSessionId) return;
    const result = await window.api.addResource(activeSessionId, filePath);
    if (result.success) {
      // Identical content already attached → don't show it twice
      if (!attachedDocuments.some((d) => d.id === result.resource.id)) {
        attachedDocuments.push({ ...result.resource, reused: result.reused });
      }
      renderSessionResourcesUI(activeSessionId);
      renderDocumentPreviews();
    } else {
      alert(`Failed to read document: ${result.error}`);
    }
  } catch (err) {
    alert(`Document processing error: ${err.message}`);
  }
}

if (attachDocBtn && documentFileInput) {
  attachDocBtn.addEventListener('click', () => documentFileInput.click());
  documentFileInput.addEventListener('change', async (e) => {
    if (e.target.files && e.target.files.length > 0) {
      for (const file of e.target.files) {
        await addDocumentFile(file);
      }
      documentFileInput.value = '';
    }
  });
}

// Drag & drop support for both documents and images on input container
if (inputContainer) {
  ['dragenter', 'dragover'].forEach((eventName) => {
    inputContainer.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      inputContainer.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach((eventName) => {
    inputContainer.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      inputContainer.classList.remove('drag-over');
    });
  });

  inputContainer.addEventListener('drop', async (e) => {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || files.length === 0) return;
    for (const file of files) {
      if (file.type && file.type.startsWith('image/')) {
        if (modelSupport().vision) addImageFile(file);
        else showComposerNotice(`${modelDisplayName()} can't see images. Choose a vision model (marked "Vision + Text") in Settings to send images.`);
      } else {
        await addDocumentFile(file);
      }
    }
  });
}

function refreshModelAction() {
  const opt = modelSelect.options[modelSelect.selectedIndex];
  if (!opt) {
    modelAction.classList.add('hidden');
    sidebarCapCard.classList.add('hidden');
    renderModelPicker();
    return;
  }
  const isInstalled = opt.dataset.installed === 'true';

  renderCapCard(opt.value, sidebarCapCard);
  renderModelPicker();
  if (opt.dataset.cloud === 'true') {
    modelAction.classList.add('hidden');
    updateCapabilityUI();
    updateHeaderModelDisplay();
    return;
  }
  modelAction.classList.remove('hidden');

  if (isInstalled) {
    modelDownloadProgress.classList.add('hidden');
    modelDownloadBtn.classList.add('hidden');
    modelDeleteBtn.classList.remove('hidden');
    modelDeleteBtn.disabled = false;
    modelDeleteBtn.textContent = 'Uninstall this model';
  } else {
    modelDownloadProgress.classList.add('hidden');
    modelDeleteBtn.classList.add('hidden');
    modelDownloadBtn.classList.remove('hidden');
    modelDownloadBtn.disabled = false;
    modelDownloadBtn.textContent = 'Download';
  }

  updateCapabilityUI();
  updateHeaderModelDisplay();
}

modelSelect.addEventListener('change', () => {
  const opt = modelSelect.options[modelSelect.selectedIndex];
  if (opt && opt.dataset.installed === 'true') {
    activeModel = modelSelect.value;
    saveActiveModel(activeModel);
  }
  refreshModelAction();
});

modelDownloadBtn.addEventListener('click', async () => {
  const modelName = modelSelect.value;

  modelDownloadBtn.classList.add('hidden');
  modelDownloadProgress.classList.remove('hidden');
  modelDlFill.style.width = '0%';
  modelDlText.classList.remove('error');
  modelDlText.textContent = 'Starting…';

  window.api.onPullProgress((status) => {
    if (status.model !== modelName) return;
    if (status.total && status.completed) {
      const pct = Math.round((status.completed / status.total) * 100);
      modelDlFill.style.width = `${pct}%`;
      modelDlText.textContent = `${pct}%`;
    } else if (status.status) {
      modelDlText.textContent = status.status;
    }
  });

  const result = await window.api.pullModel(modelName);

  if (result.success) {
    modelDlFill.style.width = '100%';
    modelDlText.textContent = '✓ Done';
    activeModel = modelName;
    saveActiveModel(modelName);
    // Refresh the list so the entry flips to ✓ installed
    setTimeout(() => loadModelSelector(), 800);
  } else {
    modelDlFill.style.width = '0%';
    modelDlText.classList.add('error');
    modelDlText.textContent = `Failed: ${result.error || 'unknown error'}`;
    modelDlText.title = result.error || '';
    modelDownloadBtn.classList.remove('hidden');
    modelDownloadBtn.disabled = false;
    modelDownloadBtn.textContent = 'Retry download';
  }
});

modelDeleteBtn.addEventListener('click', async () => {
  const modelName = modelSelect.value;
  if (!confirm(`Are you sure you want to uninstall and remove "${modelName}" from your storage?`)) return;

  modelDeleteBtn.disabled = true;
  modelDeleteBtn.textContent = 'Deleting…';

  const result = await window.api.deleteModel(modelName);
  if (result.success) {
    setTimeout(() => loadModelSelector(), 500);
  } else {
    alert(`Failed to delete model: ${result.error}`);
    modelDeleteBtn.disabled = false;
    modelDeleteBtn.textContent = 'Uninstall this model';
  }
});

// ── Sidebar tabs ──────────────────────────────────────────────────────────────
document.querySelectorAll('.sidebar-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.sidebar-tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    tab.classList.add('active');
    document.getElementById(`tab${tab.dataset.tab.charAt(0).toUpperCase() + tab.dataset.tab.slice(1)}`).classList.remove('hidden');
    if (tab.dataset.tab === 'history') {
      renderHistoryTab();
    }
  });
});

// ── Session list ──────────────────────────────────────────────────────────────
async function loadSessionList() {
  const { sessions } = await window.api.chatList();
  renderSessionList(sessions || []);
}

function renderSessionList(sessions) {
  sessionList.innerHTML = '';
  if (sessions.length === 0) {
    const li = document.createElement('li');
    li.className = 'session-item';
    li.style.cssText = 'justify-content:center;font-size:12px;cursor:default';
    li.textContent = 'No chats yet';
    sessionList.appendChild(li);
    return;
  }
  // Newest first, under small date headings (Today, Yesterday, …)
  const time = (s) => s.updatedAt || s.createdAt || 0;
  let lastGroup = null;
  for (const s of [...sessions].sort((a, b) => time(b) - time(a))) {
    const group = sessionGroup(time(s));
    if (group !== lastGroup) {
      const heading = document.createElement('li');
      heading.className = 'session-group';
      heading.textContent = group;
      sessionList.appendChild(heading);
      lastGroup = group;
    }
    const li = document.createElement('li');
    li.className = 'session-item' + (s.id === activeSessionId ? ' active' : '');
    li.dataset.id = s.id;
    const title = document.createElement('span');
    title.className = 'session-title';
    title.dir = 'auto';
    title.textContent = s.title;
    const del = document.createElement('button');
    del.className = 'session-delete';
    del.title = 'Delete chat';
    del.setAttribute('aria-label', 'Delete chat');
    del.innerHTML = svgIcon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>');
    del.addEventListener('click', (e) => { e.stopPropagation(); deleteSession(s.id); });
    li.appendChild(title);
    li.appendChild(del);
    li.addEventListener('click', () => openSession(s.id));
    sessionList.appendChild(li);
  }
  markGeneratingSession();
}

function sessionGroup(ms) {
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const day = 86400000;
  if (ms >= startOfToday.getTime()) return 'Today';
  if (ms >= startOfToday.getTime() - day) return 'Yesterday';
  if (ms >= startOfToday.getTime() - 7 * day) return 'Previous 7 days';
  if (ms >= startOfToday.getTime() - 30 * day) return 'Previous 30 days';
  return new Date(ms).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

async function createNewChat() {
  const { session } = await window.api.chatCreate();
  await loadSessionList();
  openSession(session.id);
}

async function deleteSession(id) {
  if (liveRun && liveRun.sessionId === id) await window.api.chatStop(id); // its answer isn't needed any more
  await window.api.chatDelete(id);
  if (activeSessionId === id) { activeSessionId = null; showEmptyState(); }
  await loadSessionList();
}

async function openSession(id) {
  activeSessionId = id;
  sessionsWithNewAnswer.delete(id);
  markGeneratingSession();
  document.querySelectorAll('.session-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.id === id);
  });
  const { session } = await window.api.chatGet(id);
  if (headerChatTitle && session) {
    headerChatTitle.textContent = session.title || 'Athar';
  }
  renderMessages(session ? session.messages || [] : []);
  updateSendState(); // Stop if this chat's answer is still being written, Send otherwise
  clearAttachedDocuments();
  clearAttachedImages();
  renderSessionResourcesUI(id);
  showChatView();
  scrollToBottom();
  messageInput.focus();
}

// ── History tab ───────────────────────────────────────────────────────────────
async function renderHistoryTab() {
  if (!historyList) return; // the sidebar has no memory list any more (the Memory view does)
  const res = await window.api.memoryList({ limit: 100 });
  if (!res.success || res.total === 0) {
    historyList.innerHTML = '<p class="history-empty">No history imported yet.<br/>Use the import button below.</p>';
    return;
  }

  historyList.innerHTML = '';
  const sources = (memoryStats && memoryStats.sources) || {};
  const summary = document.createElement('div');
  summary.className = 'history-section';
  for (const [source, info] of Object.entries(sources)) {
    const header = document.createElement('div');
    header.className = 'history-source-header';
    header.innerHTML = `
      <span class="source-dot" style="background:${SOURCE_COLORS[source] || SOURCE_COLORS.unknown}"></span>
      <span class="source-name">${escapeHtml(SOURCE_LABELS[source] || info.name || source)}</span>
      <span class="source-count">${info.count.toLocaleString()} conversation${info.count === 1 ? '' : 's'}</span>`;
    summary.appendChild(header);
  }
  historyList.appendChild(summary);

  const list = document.createElement('ul');
  list.className = 'history-thread-list';
  for (const t of res.items) {
    const li = document.createElement('li');
    li.className = 'history-thread-item';
    li.title = 'Open this conversation';
    li.innerHTML = `
      <span class="history-thread-title" dir="auto">${escapeHtml(t.title)}</span>
      <span class="history-thread-date">${escapeHtml(SOURCE_LABELS[t.source] || t.sourceName)} · ${t.date || 'unknown date'}</span>`;
    li.addEventListener('click', () => openMemoryThread(t.id));
    list.appendChild(li);
  }
  historyList.appendChild(list);
}

// ── Message rendering ─────────────────────────────────────────────────────────

// FIX: the model's context can include raw text from attached files and
// imported chats. If that text contained
// something like an <img onerror=...> payload or a <script> tag and the
// model echoed it back verbatim, `marked.parse` would happily pass that
// straight through and it would execute as live HTML once written via
// innerHTML below. This is a minimal, dependency-free scrub — strip
// <script>/<style> tags, on* event-handler attributes, and javascript:
// URLs — applied to the rendered HTML right before it's inserted into the
// DOM. It's not a full sanitizer; if a proper one (e.g. DOMPurify) is
// available in the app bundle already, prefer wiring that in instead.
function sanitizeHtml(html) {
  const container = document.createElement('div');
  container.innerHTML = html;

  const walk = (node) => {
    for (const el of Array.from(node.querySelectorAll('*'))) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
        el.remove();
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) el.removeAttribute(attr.name);
        if ((name === 'href' || name === 'src') && value.startsWith('javascript:')) {
          el.removeAttribute(attr.name);
        }
      }
    }
  };
  walk(container);
  return container.innerHTML;
}

// The model cites memories as [M1], [M2, M3]… The main process uses those to
// know which chats an answer used (the chips); the labels themselves are
// hidden from the answer. Code like arr[M1] is left alone.
const CITATION = String.raw`\[M\d+(?:\s*[,–-]\s*M?\d+)*\]`;
const LEADING_CITATIONS_RE = new RegExp(String.raw`^([ \t]*(?:[-*+]|\d+[.)])?[ \t]*)(?:${CITATION}[ \t]*)+`, 'gm');
const INLINE_CITATION_RE = new RegExp(String.raw`[ \t]*(?<!\w)${CITATION}`, 'g');

function stripCitations(text) {
  if (!text || !text.includes('[M')) return text;
  return text
    .replace(LEADING_CITATIONS_RE, '$1')   // "[M1] You discussed…" / "- [M2] You worked…"
    .replace(INLINE_CITATION_RE, '')       // "…as we decided [M1]." → "…as we decided."
    .replace(/[ \t]*\(\s*(?:see\s*)?\)/gi, ''); // "(see [M1])" leftovers
}

// ==== Maths: LaTeX in answers, rendered with KaTeX ====
// Models write maths in LaTeX: \( ... \) or $ ... $ inline, \[ ... \] or $$ ... $$ on its
// own line. Markdown would eat the backslashes ("\(" -> "("), so the maths is taken
// out first, replaced by placeholders, and put back as KaTeX (bundled in
// vendor/katex, works offline) once the Markdown is HTML. Code is left alone.
const MATH_PATTERNS = [
  { re: /\$\$([\s\S]+?)\$\$/g, display: true },
  { re: /\\\[([\s\S]+?)\\\]/g, display: true },
  { re: /\\\(([\s\S]+?)\\\)/g, display: false },
  // $x$: no space just inside the $ signs and no digit right after the closing one,
  // so prices ("$5 and $10", "$10-$20") stay text
  { re: /(?<![\\$\w])\$(?=[^\s$])([^$\n]+?)(?<=[^\s\\])\$(?![\d$])/g, display: false }
];
const MATH_TOKEN = (i) => `ATHARMATH${i}X`;
const mathCache = new Map();

/** "...\(x^2\)..." -> { text: "...ATHARMATH0X...", maths: [{ tex: 'x^2', display: false }] } (not inside code). */
function extractMath(text) {
  const maths = [];
  // Fenced code blocks and `inline code` are kept as they are
  const parts = String(text).split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  const out = parts.map((part, i) => {
    if (i % 2 === 1) return part;
    let s = part;
    for (const { re, display } of MATH_PATTERNS) {
      s = s.replace(re, (whole, tex) => {
        if (!tex.trim()) return whole;
        maths.push({ tex: tex.trim(), display });
        return MATH_TOKEN(maths.length - 1);
      });
    }
    return s;
  });
  return { text: out.join(''), maths };
}

/** One formula as HTML; a formula KaTeX can't read is shown as written. */
function renderMath({ tex, display }) {
  const key = `${display ? 'D' : 'I'}${tex}`;
  if (mathCache.has(key)) return mathCache.get(key);
  let html;
  if (window.katex) {
    try {
      html = window.katex.renderToString(tex, { displayMode: display, throwOnError: true, output: 'html', trust: false, strict: 'ignore' });
    } catch { /* below */ }
  }
  if (!html) {
    const code = document.createElement('code');
    code.textContent = display ? `\\[ ${tex} \\]` : `\\( ${tex} \\)`;
    html = code.outerHTML;
  }
  if (mathCache.size > 500) mathCache.clear(); // answers are re-rendered while streaming: keep it bounded
  mathCache.set(key, html);
  return html;
}

function restoreMath(html, maths) {
  if (!maths.length) return html;
  // A formula on its own line has its own spacing: the line breaks Markdown puts
  // around it (one formula per line) would leave big gaps between steps
  return html.replace(/(<br\s*\/?>\s*)?ATHARMATH(\d+)X(\s*<br\s*\/?>)?/g, (token, before, n, after) => {
    const m = maths[n];
    if (!m) return token;
    return m.display ? renderMath(m) : `${before || ''}${renderMath(m)}${after || ''}`;
  });
}

function renderMarkdown(text) {
  if (!text) return '';
  // Collapse multiple blank lines before numbered headers, bold lines, and bullet points
  let cleaned = text
    .replace(/\n\s*\n+(\s*(\d+\.|\*\*|[\u2022\u25E6\u25CB\u2023\u2013\-\*]))/g, '\n$1')
    .replace(/(\n\s*){3,}/g, '\n\n'); // Never allow more than 2 consecutive newlines anywhere
  if (window.marked) {
    const { text: withoutMath, maths } = extractMath(cleaned);
    return sanitizeHtml(restoreMath(window.marked.parse(withoutMath, { breaks: true, gfm: true }), maths));
  }
  const d = document.createElement('div');
  d.textContent = cleaned;
  return d.innerHTML;
}

function renderMessages(messages) {
  messageList.innerHTML = '';
  if (liveRun) { liveRun.bubble = null; liveRun.textEl = null; } // its bubble was just removed
  for (const msg of messages) {
    const textEl = appendMessageBubble(msg.role, msg.text, msg.images || [], msg.documents || []);
    const bubble = textEl.closest('.message');
    if (msg.role === 'assistant' && Array.isArray(msg.steps) && msg.steps.length) {
      for (const step of msg.steps) addThoughtStep(bubble, { text: step });
      finishThoughtBox(bubble);
    }
    if (msg.role === 'assistant' && msg.sources && msg.sources.length) renderSourceChips(bubble, msg.sources);
    if (msg.role === 'assistant' && msg.webSources && msg.webSources.length) renderAnswerInto(textEl, msg.text, msg.webSources);
  }
  mountLiveRun(); // this chat's answer is still being written
  updateEmptyChatState();
}

function appendMessageBubble(role, text, images = [], documents = []) {
  const div = createMessageBubble(role, text, images, documents);
  messageList.appendChild(div);
  return div.querySelector('.message-text');
}

/** Builds (but doesn't insert) a message bubble — shared by the chat and the memory viewer. */
function createMessageBubble(role, text, images = [], documents = [], { markdown = role === 'assistant' } = {}) {
  // Minimal layout: your messages are a soft bubble on the right; the
  // assistant's answer is plain text across the column (no avatar, no label).
  const div = document.createElement('div');
  div.className = `message ${role}`;
  div.setAttribute('aria-label', role === 'user' ? 'You said' : 'Assistant replied');

  const body = document.createElement('div');
  body.className = 'message-body';

  const textEl = document.createElement('div');
  textEl.className = 'message-text';
  textEl.dir = 'auto'; // Arabic (right-to-left) and English messages each lay out correctly
  // Long text pasted into a prompt (or an attached file's text): shown as cards, opened on demand
  const parts = role === 'user' && text ? splitLongText(text) : null;
  if (parts) {
    textEl.classList.add('has-blocks');
    if (markdown) textEl.classList.add('markdown');
    for (const part of parts) {
      if (part.block) { textEl.appendChild(createTextBlockCard(part)); continue; }
      const el = document.createElement('div');
      el.className = 'msg-part';
      if (markdown) el.innerHTML = renderMarkdown(part.text); else el.textContent = part.text;
      textEl.appendChild(el);
    }
  } else if (markdown && text) {
    textEl.innerHTML = renderMarkdown(role === 'assistant' ? stripCitations(text) : text);
    textEl.classList.add('markdown'); // line breaks come from the HTML, not pre-wrap
  } else textEl.textContent = text;
  if (role === 'user' && !text) textEl.classList.add('hidden'); // attachment-only message: no empty bubble

  body.appendChild(textEl);

  if (documents && documents.length > 0) {
    const docWrap = document.createElement('div');
    docWrap.className = 'msg-doc-badges';
    for (const doc of documents) {
      const chip = document.createElement('div');
      chip.className = 'msg-doc-chip';
      const icon = getDocumentIcon(doc.ext);
      const sizeStr = doc.size ? `${(doc.size / 1024).toFixed(1)} KB` : '';
      const meta = doc.ext === '.pdf' || (doc.pageCount > 1 && !doc.lineCount)
        ? `${doc.pageCount} page${doc.pageCount > 1 ? 's' : ''}`
        : (doc.lineCount ? `${doc.lineCount} lines` : sizeStr);
      chip.innerHTML = `
        <span class="msg-doc-icon">${icon}</span>
        <span class="msg-doc-name">${escapeHtml(doc.name)}</span>
        ${meta ? `<span class="msg-doc-meta">${escapeHtml(meta)}</span>` : ''}
      `;
      docWrap.appendChild(chip);
    }
    body.insertBefore(docWrap, textEl); // attachments above the message text
  }

  if (images && images.length > 0) {
    const imgWrap = document.createElement('div');
    imgWrap.className = 'msg-images';
    for (const imgStr of images) {
      const imgEl = document.createElement('img');
      imgEl.className = 'msg-image-thumb';
      imgEl.src = imgStr.startsWith('data:') ? imgStr : `data:image/png;base64,${imgStr}`;
      imgWrap.appendChild(imgEl);
    }
    body.insertBefore(imgWrap, textEl);
  }

  div.appendChild(body);
  return div;
}

const MAX_VISIBLE_CHIPS = 8;

function renderSourceChips(bubbleEl, sources) {
  if (!sources || sources.length === 0) return;

  // Remove any existing chips on this bubble
  const existing = bubbleEl.querySelector('.source-chips');
  if (existing) existing.remove();

  const wrap = document.createElement('div');
  wrap.className = 'source-chips';

  const label = document.createElement('span');
  label.className = 'source-chips-label';
  label.textContent = 'From your memory';
  wrap.appendChild(label);

  // One chip per conversation (a question about one chat brings many passages
  // of it); cited if any of its passages was, opening at the first cited one.
  const byThread = new Map();
  for (const s of sources) {
    const seen = byThread.get(s.threadId);
    if (!seen) byThread.set(s.threadId, { ...s });
    else if (s.cited && !seen.cited) byThread.set(s.threadId, { ...s });
  }

  // Cited memories ([M1] in the answer) first; ones the answer didn't use are dimmed.
  const anyCitedInfo = sources.some((s) => typeof s.cited === 'boolean');
  const ordered = [...byThread.values()].sort((a, b) => Number(Boolean(b.cited)) - Number(Boolean(a.cited)));
  for (const s of ordered) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'source-chip' + (anyCitedInfo && !s.cited ? ' uncited' : '');
    const color = SOURCE_COLORS[s.source] || SOURCE_COLORS.unknown;
    chip.style.borderColor = color;
    chip.style.color = color;
    const sourceName = SOURCE_LABELS[s.source] || s.sourceName || s.source;
    chip.title = `${sourceName}${s.date ? ` · ${s.date}` : ''}` +
      `${anyCitedInfo ? (s.cited ? ' · used in this answer' : ' · found, not used') : ''} — click to open`;
    chip.textContent = `${sourceName}: ${s.title.slice(0, 35)}${s.title.length > 35 ? '…' : ''}`;
    chip.addEventListener('click', () => {
      if (typeof openMemoryThread === 'function') openMemoryThread(s.threadId, s.msgStart);
    });
    if (wrap.querySelectorAll('.source-chip').length >= MAX_VISIBLE_CHIPS) chip.classList.add('hidden');
    wrap.appendChild(chip);
  }

  // A list of many conversations: show a few, the rest on request
  const hiddenChips = wrap.querySelectorAll('.source-chip.hidden');
  if (hiddenChips.length > 0) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'source-chip source-chips-more';
    more.textContent = `+${hiddenChips.length} more`;
    more.addEventListener('click', () => {
      hiddenChips.forEach((c) => c.classList.remove('hidden'));
      more.remove();
    });
    wrap.appendChild(more);
  }

  // Append to the message body, not the text element
  const body = bubbleEl.querySelector('.message-body');
  if (body) body.appendChild(wrap);
}

// ── Web sources: [3] / [2, 5] / [1–4] in an answer → links to the pages it read ──
const WEB_CITATION_RE = /\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\]/g;

/** "2, 5" → [2, 5]; "1–4" → [1, 2, 3, 4] */
function citedNumbers(group) {
  const out = [];
  for (const part of group.split(/\s*,\s*/)) {
    const range = /^(\d+)\s*[–-]\s*(\d+)$/.exec(part);
    if (range) { for (let n = Number(range[1]); n <= Number(range[2]) && n - Number(range[1]) < 50; n++) out.push(n); }
    else out.push(Number(part));
  }
  return out;
}

const siteName = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

/**
 * Turns the answer's web citations into small links (outside code), and lists
 * the cited pages under the answer. Returns the numbers that were cited.
 */
function linkWebCitations(textEl, webSources) {
  if (!textEl || !webSources || !webSources.length) return new Set();
  const byN = new Map(webSources.map((s) => [s.n, s]));
  const cited = new Set();
  const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement.closest('pre, code, a, .katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  });
  const nodes = [];
  while (walker.nextNode()) if (/\[\d/.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(WEB_CITATION_RE)) {
      const nums = citedNumbers(m[1]);
      if (!nums.length || !nums.every((n) => byN.has(n))) continue; // not a citation of these pages: leave it as written
      frag.appendChild(document.createTextNode(text.slice(last, m.index).replace(/[ \t]+$/, '')));
      const sup = document.createElement('sup');
      sup.className = 'web-cite';
      nums.forEach((n) => {
        const s = byN.get(n);
        cited.add(n);
        const a = document.createElement('a');
        a.href = s.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = String(n);
        a.title = `${s.title} · ${siteName(s.url)}`;
        sup.appendChild(a);
      });
      frag.appendChild(sup);
      last = m.index + m[0].length;
    }
    if (last === 0) continue;
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }
  return cited;
}

/** The pages under an answer: the ones it cited, by number (or every page read, if it cited none). */
function renderWebSources(bubbleEl, webSources, cited) {
  const body = bubbleEl && bubbleEl.querySelector('.message-body');
  if (!body) return;
  const existing = body.querySelector('.web-sources');
  if (existing) existing.remove();
  if (!webSources || !webSources.length) return;
  const shown = cited && cited.size ? webSources.filter((s) => cited.has(s.n)) : webSources;
  const wrap = document.createElement('div');
  wrap.className = 'web-sources';
  const label = document.createElement('span');
  label.className = 'source-chips-label';
  label.textContent = cited && cited.size ? 'Sources' : 'Pages read';
  wrap.appendChild(label);
  for (const s of shown) {
    const a = document.createElement('a');
    a.className = 'web-source';
    a.href = s.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = s.url;
    a.innerHTML = `<span class="web-source-n">${s.n}</span><span class="web-source-title"></span><span class="web-source-site"></span>`;
    a.querySelector('.web-source-title').textContent = s.title;
    a.querySelector('.web-source-site').textContent = siteName(s.url);
    wrap.appendChild(a);
  }
  body.appendChild(wrap);
}

/** An assistant answer: markdown, memory citations hidden, web citations as links, its sources listed. */
function renderAnswerInto(textEl, text, webSources) {
  textEl.innerHTML = renderMarkdown(stripCitations(text));
  const cited = linkWebCitations(textEl, webSources);
  renderWebSources(textEl.closest('.message'), webSources, cited);
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function scrollToBottom() { messageList.scrollTop = messageList.scrollHeight; }

// ── Prompt navigation ─────────────────────────────────────────────────────────
// A slim rail on the right of the chat: one mark per question you asked.
// Hover it for the list of questions; click one to jump to it. The question
// on screen is highlighted. Alt+↑ / Alt+↓ go to the previous / next question.
const promptNav = document.getElementById('promptNav');
let promptItems = []; // [{ el, tick, row }]
let promptNavTimer = null;

function promptLabel(messageEl) {
  const text = (messageEl.querySelector('.message-text') || {}).textContent || '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean) return clean;
  const doc = messageEl.querySelector('.msg-doc-name');
  return doc ? doc.textContent.trim() : 'Attachment';
}

function buildPromptNav() {
  const prompts = [...messageList.querySelectorAll(':scope > .message.user')];
  promptNav.innerHTML = '';
  promptItems = [];
  if (prompts.length < 2) { promptNav.classList.add('hidden'); return; }

  const rail = document.createElement('div');
  rail.className = 'prompt-nav-rail';
  const panel = document.createElement('div');
  panel.className = 'prompt-nav-panel';
  const heading = document.createElement('div');
  heading.className = 'prompt-nav-heading';
  heading.textContent = `Your questions (${prompts.length})`;
  const list = document.createElement('div');
  list.className = 'prompt-nav-list';
  panel.append(heading, list);

  prompts.forEach((el, i) => {
    const label = promptLabel(el);
    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = 'prompt-nav-tick';
    tick.setAttribute('aria-label', `Question ${i + 1}: ${label.slice(0, 80)}`);
    tick.addEventListener('click', () => jumpToPrompt(i));
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'prompt-nav-item';
    row.innerHTML = '<span class="prompt-nav-num"></span><span class="prompt-nav-text" dir="auto"></span>';
    row.querySelector('.prompt-nav-num').textContent = i + 1;
    row.querySelector('.prompt-nav-text').textContent = label;
    row.title = label.slice(0, 300);
    row.addEventListener('click', () => jumpToPrompt(i));
    rail.appendChild(tick);
    list.appendChild(row);
    promptItems.push({ el, tick, row });
  });

  const hint = document.createElement('div');
  hint.className = 'prompt-nav-hint';
  hint.textContent = 'Alt + ↑ / ↓ to move between questions';
  panel.appendChild(hint);
  promptNav.append(panel, rail);
  promptNav.classList.remove('hidden');
  updateActivePrompt();
}

/** Index of the question at the top of the view (the last one scrolled past). */
function currentPromptIndex() {
  const top = messageList.getBoundingClientRect().top + 80;
  let current = 0;
  promptItems.forEach(({ el }, i) => { if (el.getBoundingClientRect().top <= top) current = i; });
  return current;
}

function updateActivePrompt() {
  if (!promptItems.length) return;
  const current = currentPromptIndex();
  promptItems.forEach(({ tick, row }, i) => {
    tick.classList.toggle('active', i === current);
    row.classList.toggle('active', i === current);
  });
}

function jumpToPrompt(i) {
  const item = promptItems[Math.max(0, Math.min(i, promptItems.length - 1))];
  if (!item) return;
  messageList.scrollTo({ top: messageList.scrollTop + item.el.getBoundingClientRect().top - messageList.getBoundingClientRect().top - 16, behavior: 'smooth' });
}

// The question list opens on hover or keyboard focus, and closes after a
// short delay so the pointer can cross the gap between the rail and the list.
let promptNavCloseTimer = null;
const openPromptNav = () => { clearTimeout(promptNavCloseTimer); promptNav.classList.add('open'); };
const closePromptNav = () => {
  clearTimeout(promptNavCloseTimer);
  promptNavCloseTimer = setTimeout(() => { if (!promptNav.contains(document.activeElement)) promptNav.classList.remove('open'); }, 200);
};
promptNav.addEventListener('mouseenter', openPromptNav);
promptNav.addEventListener('mouseleave', closePromptNav);
promptNav.addEventListener('focusin', openPromptNav);
promptNav.addEventListener('focusout', () => { clearTimeout(promptNavCloseTimer); promptNavCloseTimer = setTimeout(() => {
  if (!promptNav.contains(document.activeElement) && !promptNav.matches(':hover')) promptNav.classList.remove('open');
}, 200); });

let promptScrollFrame = null;
messageList.addEventListener('scroll', () => {
  if (promptScrollFrame) return;
  promptScrollFrame = requestAnimationFrame(() => { promptScrollFrame = null; updateActivePrompt(); });
});
// Rebuild when messages are added or the chat changes (not on every streamed token)
new MutationObserver(() => {
  clearTimeout(promptNavTimer);
  promptNavTimer = setTimeout(buildPromptNav, 120);
}).observe(messageList, { childList: true });

document.addEventListener('keydown', (e) => {
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  if (chatView.classList.contains('hidden') || promptItems.length < 2) return;
  e.preventDefault();
  const i = currentPromptIndex();
  const itemTop = promptItems[i].el.getBoundingClientRect().top - messageList.getBoundingClientRect().top;
  if (e.key === 'ArrowUp') jumpToPrompt(itemTop < -40 ? i : i - 1); // inside an answer: back to its question first
  else jumpToPrompt(i + 1);
});

// ── Sending messages ──────────────────────────────────────────────────────────
const SEND_ICON = svgIcon('<path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/>');
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg>';
const sessionsWithNewAnswer = new Set(); // finished while the user was in another chat

async function sendMessage() {
  if (liveRun || !activeSessionId) return;
  const text = messageInput.value.trim();
  if (!text && attachedImages.length === 0 && attachedDocuments.length === 0) return;
  // No model to answer here (e.g. Athar is used as Claude's memory): say how to add one
  const selected = modelSelect.options[modelSelect.selectedIndex];
  if (!selected || selected.dataset.installed !== 'true') {
    showComposerNotice(setupMode() === 'claude'
      ? 'Athar\'s own chat needs a model: add a Gemini key or download a local model in Settings. Your memory already works in Claude.'
      : 'Choose a model first: download a local one or add a Gemini key in Settings.');
    return;
  }

  const currentImagesBase64 = attachedImages.map((i) => i.base64);
  const currentImagesDataUrl = attachedImages.map((i) => i.dataUrl);
  const currentDocs = [...attachedDocuments];

  messageInput.value = '';
  messageInput.style.height = 'auto';
  clearAttachedImages();
  clearAttachedDocuments();

  const sessionId = activeSessionId;
  liveRun = { sessionId, text: '', steps: [], progress: null, sources: null, sourcesShown: false, bubble: null, textEl: null };
  updateSendState();
  markGeneratingSession();

  appendMessageBubble('user', text, currentImagesDataUrl, currentDocs);
  updateEmptyChatState();
  mountLiveRun();
  scrollToBottom();

  const result = await window.api.chatSend(sessionId, text, activeModel, currentImagesBase64, currentDocs,
    { searchOn: webSearchOn && webSearchAvailable });

  const run = liveRun;
  liveRun = null;

  if (run.bubble && run.sessionId === activeSessionId) {
    // The main process returns the final answer — the exact text it saved.
    // It can differ from the streamed tokens (a non-streamed fallback answer, an
    // appended warning, a recovered tool result, "Stopped."), so it replaces them.
    const bubble = run.bubble;
    const textEl = run.textEl;
    renderAnswerInto(textEl, result.success && typeof result.reply === 'string' ? result.reply : run.text,
      (result.success && result.webSources) || run.webSources);
    bubble.classList.remove('typing-indicator');
    if (result.success && result.stopped) addThoughtStep(bubble, { text: 'Stopped by you.' });
    finishThoughtBox(bubble);
    // Final chips know which memories the answer actually cited
    if (result.success && result.sources && result.sources.length) renderSourceChips(bubble, result.sources);
    else if (run.sources) renderSourceChips(bubble, run.sources); // error case: show what was found
    if (!result.success) {
      textEl.textContent = `Error: ${result.error}`;
      textEl.style.color = 'var(--danger)';
    }
    scrollToBottom();
    renderSessionResourcesUI(sessionId);
  } else if (result.success) {
    sessionsWithNewAnswer.add(sessionId); // a dot in the chat list until it's opened
  }

  markGeneratingSession();
  updateSendState();
  if (run.sessionId === activeSessionId) messageInput.focus();
}

/** Chat list: which chat is being answered right now, and which has a new answer. */
function markGeneratingSession() {
  document.querySelectorAll('.session-item[data-id]').forEach((el) => {
    el.classList.toggle('generating', Boolean(liveRun && liveRun.sessionId === el.dataset.id));
    el.classList.toggle('has-new', sessionsWithNewAnswer.has(el.dataset.id));
  });
}

/** Send, or Stop while this chat's answer is being written. */
function onSendButton() {
  if (isLiveHere()) {
    sendBtn.disabled = true;
    window.api.chatStop(liveRun.sessionId);
    return;
  }
  sendMessage();
}

newChatBtn.addEventListener('click', createNewChat);
emptyNewChatBtn.addEventListener('click', createNewChat);
sendBtn.addEventListener('click', onSendButton);
messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
messageInput.addEventListener('input', () => {
  messageInput.style.height = 'auto';
  messageInput.style.height = Math.min(messageInput.scrollHeight, 200) + 'px';
  updateSendState();
});

/** Send is enabled only when there's something to send and no answer is in progress. */
function updateSendState() {
  const hasContent = messageInput.value.trim() || attachedImages.length > 0 || attachedDocuments.length > 0;
  const stopMode = isLiveHere();
  sendBtn.classList.toggle('is-stop', stopMode);
  sendBtn.innerHTML = stopMode ? STOP_ICON : SEND_ICON;
  sendBtn.title = stopMode ? 'Stop' : liveRun ? 'Wait — an answer is being written in another chat' : 'Send (Enter)';
  sendBtn.setAttribute('aria-label', stopMode ? 'Stop' : 'Send');
  sendBtn.disabled = stopMode ? false : Boolean(liveRun) || !hasContent;
}

/** An empty chat shows a greeting with the composer floating in the middle; it moves down once messages exist. */
function updateEmptyChatState() {
  const empty = messageList.children.length === 0;
  chatView.classList.toggle('is-empty', empty);
  document.getElementById('chatWelcome').classList.toggle('hidden', !empty);
}

/** When an answer is done, the thought process folds away (click to reopen). */
function finishThoughtBox(bubble) {
  const box = bubble && bubble.querySelector('.thought-box');
  if (!box) return;
  const label = box.querySelector('.thought-label');
  if (label) label.textContent = 'Thought process';
  box.classList.add('collapsed', 'done');
  const progress = box.querySelector('.thought-step-item.progress');
  if (progress) progress.remove();
}

// ── Import history ────────────────────────────────────────────────────────────
importZone.addEventListener('click', (e) => { if (e.target !== fileInput) fileInput.click(); });
importZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
});
fileInput.addEventListener('change', (e) => handleImportFile(e.target.files[0]));
importZone.addEventListener('dragover', (e) => { e.preventDefault(); importZone.style.borderColor = 'var(--accent)'; });
importZone.addEventListener('dragleave', () => { importZone.style.borderColor = ''; });
importZone.addEventListener('drop', (e) => {
  e.preventDefault();
  importZone.style.borderColor = '';
  handleImportFile(e.dataTransfer.files[0]);
});

async function handleImportFile(file) {
  if (!file) return;

  importLabel.textContent = 'Importing…';
  importZone.classList.add('loading');
  importStatus.classList.remove('hidden');
  importStatus.textContent = 'Reading the export file…';

  // The main process parses and indexes; embedding continues in the background
  // (progress arrives via onMemoryProgress) and chatting works meanwhile.
  let result;
  try {
    result = await window.api.importHistory(window.api.getFilePath(file));
  } catch (err) {
    result = { success: false, error: (err && err.message) || 'the file could not be read' };
  }
  importZone.classList.remove('loading');
  importLabel.textContent = IMPORT_LABEL; // back to normal, whether it worked or not
  fileInput.value = ''; // the same file can be chosen again

  if (!result.success) {
    importStatus.innerHTML = `Import failed: ${escapeHtml(result.error)} ` +
      '<button class="text-btn export-guide-link" type="button" data-doc="export-guide">How to export your chats</button>';
    return;
  }

  const sourceLabel = SOURCE_LABELS[result.source] || result.source;
  const changes = [
    result.added ? `${result.added} new` : null,
    result.updated ? `${result.updated} updated` : null,
    result.unchanged ? `${result.unchanged} already imported` : null,
    result.skippedEmpty ? `${result.skippedEmpty} skipped (the export has no text for them)` : null
  ].filter(Boolean).join(', ');
  lastImportNote = `${sourceLabel}: ${changes || 'nothing new'}.`;
  importStatus.textContent = lastImportNote;

  const stats = await window.api.memoryStats();
  if (stats.success) { memoryStats = stats; renderMemoryStatus(); }
  renderHistoryTab();
  document.querySelector('[data-tab="history"]').click();
}

// ── Memory browser ────────────────────────────────────────────────────────────
const memoryView            = document.getElementById('memoryView');
const memoryListPane        = document.getElementById('memoryListPane');
const memoryThreadPane      = document.getElementById('memoryThreadPane');
const memorySearchInput     = document.getElementById('memorySearchInput');
const memorySourceFilter    = document.getElementById('memorySourceFilter');
const memorySummary         = document.getElementById('memorySummary');
const memoryUnderstood      = document.getElementById('memoryUnderstood');
const memoryResults         = document.getElementById('memoryResults');
const memoryLoadMore        = document.getElementById('memoryLoadMore');
const memoryBackBtn         = document.getElementById('memoryBackBtn');
const memoryThreadTitle     = document.getElementById('memoryThreadTitle');
const memoryThreadMeta      = document.getElementById('memoryThreadMeta');
const memoryThreadMessages  = document.getElementById('memoryThreadMessages');
const memoryFilePanel       = document.getElementById('memoryFilePanel');
const memoryFilePanelName   = document.getElementById('memoryFilePanelName');
const memoryFilePanelMeta   = document.getElementById('memoryFilePanelMeta');
const memoryFilePanelBody   = document.getElementById('memoryFilePanelBody');
const memoryFilePanelCopy   = document.getElementById('memoryFilePanelCopy');
const memoryFilePanelClose  = document.getElementById('memoryFilePanelClose');
const memoryFilePanelMode   = document.getElementById('memoryFilePanelMode');
const memoryAskBtn          = document.getElementById('memoryAskBtn');
const memoryCopyBtn         = document.getElementById('memoryCopyBtn');

let memoryListOffset = 0;
let memorySearchSeq = 0;      // ignore results of searches that were superseded while running
let memorySearchTimer = null;
let memoryCurrentThread = null;

function showMemoryView({ refresh = true } = {}) {
  emptyState.classList.add('hidden');
  chatView.classList.add('hidden');
  memoryView.classList.remove('hidden');
  navMemoryBtn.classList.add('active');
  if (headerChatTitle) headerChatTitle.textContent = 'Memory';
  document.querySelectorAll('.session-item').forEach((el) => el.classList.remove('active'));
  if (refresh) {
    showMemoryList();
    renderMemorySummary();
    refreshMemoryResults();
    memorySearchInput.focus();
  }
}

function showMemoryList() {
  closeFilePanel();
  memoryThreadPane.classList.add('hidden');
  memoryListPane.classList.remove('hidden');
}

function renderMemorySummary() {
  memorySummary.innerHTML = '';
  const sources = (memoryStats && memoryStats.sources) || {};
  const entries = Object.entries(sources);
  if (entries.length === 0) return;
  for (const [source, info] of entries) {
    const pill = document.createElement('span');
    pill.className = 'memory-source-pill';
    pill.style.borderColor = SOURCE_COLORS[source] || SOURCE_COLORS.unknown;
    const imported = info.lastImport ? ` · ${SYNCED_SOURCES.has(source) ? 'synced' : 'imported'} ${info.lastImport.slice(0, 10)}` : '';
    pill.innerHTML = `
      <span style="color:${SOURCE_COLORS[source] || SOURCE_COLORS.unknown};font-weight:600">${escapeHtml(SOURCE_LABELS[source] || info.name || source)}</span>
      <span class="pill-meta">${info.count.toLocaleString()} conversation${info.count === 1 ? '' : 's'}${escapeHtml(imported)}</span>`;
    if (source !== 'app') {
      const remove = document.createElement('button');
      remove.className = 'pill-remove';
      remove.title = `Forget all imported ${SOURCE_LABELS[source] || source} conversations`;
      remove.textContent = '✕';
      remove.addEventListener('click', () => forgetMemorySource(source));
      pill.appendChild(remove);
    }
    memorySummary.appendChild(pill);
  }
  if (entries.some(([source]) => source !== 'app')) {
    const clear = document.createElement('button');
    clear.className = 'text-btn danger memory-clear-btn';
    clear.type = 'button';
    clear.textContent = 'Clear all imported history';
    clear.addEventListener('click', clearImportedHistory);
    memorySummary.appendChild(clear);
  }
}

async function forgetMemorySource(source) {
  const label = SOURCE_LABELS[source] || source;
  if (!confirm(`Forget all imported ${label} conversations?\n\nThey are removed from this app's memory (your original export file is not touched). You can import them again later.`)) return;
  const res = await window.api.memoryDeleteSource(source);
  if (!res.success) { alert(`Could not remove: ${res.error}`); return; }
  const stats = await window.api.memoryStats();
  if (stats.success) { memoryStats = stats; renderMemoryStatus(); }
  renderMemorySummary();
  refreshMemoryResults();
  renderHistoryTab();
}

/** Escapes text, then highlights the given topic words in it. */
function highlightTerms(text, terms) {
  let html = escapeHtml(text);
  const words = [...new Set((terms || []).filter((w) => w.length >= 3))];
  for (const w of words) {
    const re = new RegExp(`(${escapeHtml(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    html = html.replace(re, '<mark>$1</mark>');
  }
  return html;
}

function memoryResultCard({ id, title, source, sourceName, date, meta, snippetHtml, onClick }) {
  const card = document.createElement('div');
  card.className = 'memory-result';
  card.tabIndex = 0;
  card.dataset.threadId = id;
  card.dataset.source = source;
  const color = SOURCE_COLORS[source] || SOURCE_COLORS.unknown;
  card.innerHTML = `
    <div class="memory-result-head">
      <input type="checkbox" class="memory-select-box" tabindex="-1" aria-label="Select this conversation"${memorySelected.has(id) ? ' checked' : ''}>
      <span class="memory-result-source" style="color:${color}">${escapeHtml(SOURCE_LABELS[source] || sourceName || source)}</span>
      <span class="memory-result-title" dir="auto">${escapeHtml(title)}</span>
      <span class="memory-result-meta">${escapeHtml([date, meta].filter(Boolean).join(' · '))}</span>
    </div>
    ${snippetHtml ? `<div class="memory-result-snippet" dir="auto">${snippetHtml}</div>` : ''}`;
  card.classList.toggle('selected', memorySelected.has(id));
  // Choosing conversations to delete: a click ticks the card instead of opening it
  const activate = () => (memorySelecting ? toggleMemorySelection(id, source) : onClick());
  card.addEventListener('click', (e) => { e.preventDefault(); activate(); });
  card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || (memorySelecting && e.key === ' ')) { e.preventDefault(); activate(); } });
  return card;
}

// ── Deleting conversations from the memory ──────────────────────────────────
// Imported ones leave Athar (the export file is untouched; importing it again brings
// them back); chats made in Athar are deleted, as from the chat list.
let memorySelecting = false;
const memorySelected = new Map(); // thread id → source
const memorySelectBar = document.getElementById('memorySelectBar');
const memorySelectBtn = document.getElementById('memorySelectBtn');
const memoryDeleteSelected = document.getElementById('memoryDeleteSelected');

function setMemorySelecting(on) {
  memorySelecting = on;
  if (!on) memorySelected.clear();
  memoryResults.classList.toggle('selecting', on);
  memorySelectBar.classList.toggle('hidden', !on);
  memorySelectBtn.classList.toggle('hidden', on);
  updateMemorySelection();
}

function toggleMemorySelection(id, source) {
  if (memorySelected.has(id)) memorySelected.delete(id); else memorySelected.set(id, source);
  updateMemorySelection();
}

function updateMemorySelection() {
  // A search can show several excerpts of one conversation: they are ticked together
  for (const card of memoryResults.querySelectorAll('.memory-result')) {
    const on = memorySelected.has(card.dataset.threadId);
    card.classList.toggle('selected', on);
    const box = card.querySelector('.memory-select-box');
    if (box) box.checked = on;
  }
  const n = memorySelected.size;
  document.getElementById('memorySelectCount').textContent = n ? `${n} conversation${n === 1 ? '' : 's'} selected` : 'Choose conversations to delete';
  memoryDeleteSelected.disabled = n === 0;
  memoryDeleteSelected.textContent = n ? `Delete ${n}` : 'Delete';
}

/** Asks, then deletes the conversations; true when they were deleted. */
async function deleteMemoryConversations(entries) {
  const appCount = entries.filter(([, src]) => src === 'app').length;
  const importedCount = entries.length - appCount;
  const lines = [entries.length === 1 ? 'Delete this conversation from your memory?' : `Delete ${entries.length} conversations from your memory?`, ''];
  if (importedCount) lines.push(`${importedCount === entries.length ? 'They are' : `${importedCount} imported:`} removed from Athar. Your export file isn't touched: importing it again brings them back.`);
  if (appCount) lines.push(`${appCount === entries.length ? (appCount === 1 ? 'It is a chat made in Athar: the chat itself is deleted.' : 'They are chats made in Athar: the chats themselves are deleted.') : `${appCount} made in Athar: those chats are deleted.`}`);
  if (!confirm(lines.join('\n'))) return false;
  const ids = entries.map(([id]) => id);
  for (const id of ids) if (liveRun && liveRun.sessionId === id) await window.api.chatStop(id);
  const res = await window.api.memoryDeleteThreads(ids);
  if (!res.success) { alert(`Could not delete: ${res.error}`); return false; }
  if (res.chatsDeleted) {
    if (ids.includes(activeSessionId)) activeSessionId = null;
    await loadSessionList();
  }
  const stats = await window.api.memoryStats();
  if (stats.success) { memoryStats = stats; renderMemoryStatus(); }
  renderMemorySummary();
  return true;
}

memorySelectBtn.addEventListener('click', () => setMemorySelecting(true));
document.getElementById('memorySelectCancel').addEventListener('click', () => setMemorySelecting(false));
document.getElementById('memorySelectAll').addEventListener('click', () => {
  for (const card of memoryResults.querySelectorAll('.memory-result')) memorySelected.set(card.dataset.threadId, card.dataset.source);
  updateMemorySelection();
});
memoryDeleteSelected.addEventListener('click', async () => {
  if (!memorySelected.size) return;
  if (!(await deleteMemoryConversations([...memorySelected]))) return;
  setMemorySelecting(false);
  refreshMemoryResults();
});
document.getElementById('memoryDeleteBtn').addEventListener('click', async () => {
  if (!memoryCurrentThread) return;
  if (!(await deleteMemoryConversations([[memoryCurrentThread.id, memoryCurrentThread.source]]))) return;
  memoryCurrentThread = null;
  showMemoryList();
  refreshMemoryResults();
});

async function clearImportedHistory() {
  const total = Object.entries((memoryStats && memoryStats.sources) || {})
    .filter(([src]) => src !== 'app').reduce((n, [, info]) => n + info.count, 0);
  if (!confirm(`Clear all imported history (${total.toLocaleString()} conversation${total === 1 ? '' : 's'} from ChatGPT, Claude and Gemini)?\n\n` +
    'Athar forgets them all. Your export files and the chats you made in Athar are not touched. You can import again any time.')) return;
  const res = await window.api.memoryClearImported();
  if (!res.success) { alert(`Could not clear: ${res.error}`); return; }
  setMemorySelecting(false);
  const stats = await window.api.memoryStats();
  if (stats.success) { memoryStats = stats; renderMemoryStatus(); }
  renderMemorySummary();
  refreshMemoryResults();
}

async function refreshMemoryResults() {
  const query = memorySearchInput.value.trim();
  const source = memorySourceFilter.value || null;
  const seq = ++memorySearchSeq;
  memoryResults.innerHTML = '';
  memoryUnderstood.classList.add('hidden');
  memoryLoadMore.classList.add('hidden');

  if (!query) {
    memoryListOffset = 0;
    await loadMoreMemoryList(seq);
    return;
  }

  memoryResults.innerHTML = '<p class="memory-empty">Searching…</p>';
  const res = await window.api.memorySearch(query, { source, limit: 30 });
  if (seq !== memorySearchSeq) return; // a newer search started meanwhile
  memoryResults.innerHTML = '';
  if (!res.success) {
    memoryResults.innerHTML = `<p class="memory-empty">Search failed: ${escapeHtml(res.error)}</p>`;
    return;
  }

  const tags = [];
  if (res.understood && res.understood.dates) tags.push(`📅 ${res.understood.dates}`);
  if (res.understood && res.understood.sources && !source) tags.push(`📁 ${res.understood.sources.map((s) => SOURCE_LABELS[s] || s).join(', ')}`);
  if (tags.length || res.note) {
    memoryUnderstood.innerHTML = (tags.length ? `Searching${tags.map((t) => ` <span class="understood-tag">${escapeHtml(t)}</span>`).join('')}` : '') +
      (res.note ? `${tags.length ? ' — ' : ''}${escapeHtml(res.note)}` : '');
    memoryUnderstood.classList.remove('hidden');
  }

  if (res.passages.length === 0) {
    memoryResults.innerHTML = `<p class="memory-empty">Nothing in your memory matches “${escapeHtml(query)}”.<br/>` +
      `Try other words, or a hint like “last year” or “in Claude”.</p>`;
    return;
  }
  for (const p of res.passages) {
    memoryResults.appendChild(memoryResultCard({
      id: p.threadId,
      title: p.title,
      source: p.source,
      sourceName: p.sourceName,
      date: p.date,
      snippetHtml: highlightTerms(p.text, res.understood && res.understood.terms),
      onClick: () => openMemoryThread(p.threadId, p.msgStart, p.msgEnd)
    }));
  }
}

async function loadMoreMemoryList(seq = memorySearchSeq) {
  const source = memorySourceFilter.value || null;
  const res = await window.api.memoryList({ source, offset: memoryListOffset, limit: 50 });
  if (seq !== memorySearchSeq) return;
  if (!res.success) {
    memoryResults.innerHTML = `<p class="memory-empty">Could not load your memory: ${escapeHtml(res.error)}</p>`;
    return;
  }
  if (res.total === 0) {
    memoryResults.innerHTML = '<p class="memory-empty">Your memory is empty.<br/>Import a ChatGPT, Claude or Gemini export with “Import chat history” in the sidebar — or just start chatting.' +
      '<br/><button class="text-btn export-guide-link" type="button" data-doc="export-guide">How do I export my chats?</button></p>';
    return;
  }
  for (const t of res.items) {
    memoryResults.appendChild(memoryResultCard({
      id: t.id,
      title: t.title,
      source: t.source,
      sourceName: t.sourceName,
      date: t.date,
      meta: `${t.messageCount} messages`,
      snippetHtml: t.preview ? escapeHtml(t.preview) : '',
      onClick: () => openMemoryThread(t.id)
    }));
  }
  memoryListOffset += res.items.length;
  memoryLoadMore.classList.toggle('hidden', memoryListOffset >= res.total);
  memoryLoadMore.textContent = `Load more (${(res.total - memoryListOffset).toLocaleString()} more)`;
}

/** Opens a past conversation in the viewer, scrolled to (and highlighting) messages msgStart..msgEnd. */
async function openMemoryThread(threadId, msgStart = null, msgEnd = null) {
  if (memoryView.classList.contains('hidden')) showMemoryView({ refresh: false });
  const res = await window.api.memoryGet(threadId);
  if (!res.success) { alert(res.error); return; }
  const thread = res.thread;
  memoryCurrentThread = thread;

  memoryListPane.classList.add('hidden');
  memoryThreadPane.classList.remove('hidden');
  memoryThreadTitle.textContent = thread.title;
  const date = thread.createTime ? new Date(thread.createTime * 1000).toLocaleDateString() : 'unknown date';
  memoryThreadMeta.textContent = `${SOURCE_LABELS[thread.source] || thread.sourceName} · ${date} · ${thread.messages.length} messages`;
  memoryAskBtn.disabled = false;

  closeFilePanel();
  threadFiles = new Map();
  memoryThreadMessages.innerHTML = '';
  let firstHighlight = null;
  const end = msgEnd === null || msgEnd === undefined ? msgStart : msgEnd;
  thread.messages.forEach((m, i) => {
    const bubble = createMessageBubble(m.role, m.text, [], [], { markdown: true });
    if (thread.source === 'claude') {
      const textEl = bubble.querySelector('.message-text');
      if (textEl) compactToolBlocks(textEl);
    }
    if (msgStart !== null && msgStart !== undefined && i >= msgStart && i <= end) {
      bubble.classList.add('memory-highlight');
      if (!firstHighlight) firstHighlight = bubble;
    }
    memoryThreadMessages.appendChild(bubble);
  });
  if (firstHighlight) firstHighlight.scrollIntoView({ block: 'center' });
  else memoryThreadMessages.scrollTop = 0;
}

// ── Compact commands, files and long text ────────────────────────────────────
// The Claude importer writes commands as a ```bash block (+ "Output:" block),
// files as "**Created|Edited|Artifact|Attached|Shared `path`**" + a code block.
// Here they become a collapsed command row and a small file card that opens
// in a viewer (next to the conversation in Memory, in a window in a chat).
// Long text pasted into a prompt (any chat) becomes a card the same way.

const TOOL_ICONS = {
  terminal: svgIcon('<path d="M5 17l5-5-5-5M12 18h7"/>'),
  chevron: svgIcon('<path d="M9 6l6 6-6 6"/>')
};
const TOOL_NOTE_RE = /^(Viewed|Searched the web|Opened|Shared|Asked you|Used|Tried to) /;
const FILE_ACTION_RE = /^(Created|Edited|Artifact|Updated artifact|Attached|Shared) (.+)$/;
const FILE_ACTION_LABEL = { Created: 'Created file', Edited: 'Edited file', Artifact: 'Artifact', 'Updated artifact': 'Updated artifact', Attached: 'Attached file', Shared: 'Shared file' };

// The files of the conversation being shown, by name: Claude often writes in
// /home/claude and copies to /mnt/user-data/outputs, and uploads get a number
// in front. Each keeps its text as it is at that point in the conversation —
// the created (or uploaded) file with the edits after it applied — so a
// "Shared" card opens the version Claude shared.
let threadFiles = new Map(); // key → { text, lang, edits, broken, from: 'created' | 'uploaded' }
const fileKey = (path) => fileBaseName(String(path).replace(/\\_/g, '_')).replace(/^\d{6,}_/, '').toLowerCase();

/** Applies an edit card's diff ("- old" lines, then "+ new" lines) to a file's text; null if it doesn't fit. */
function applyDiff(text, diff) {
  if (/… \([\d,]+ more characters\)\s*$/.test(diff)) return null; // a shortened edit can't be applied
  // Windows line endings (an uploaded file) vs Claude's edits: compared without them
  text = String(text).replace(/\r\n/g, '\n');
  const lines = String(diff).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const oldStr = lines.filter((l) => l.startsWith('-')).map((l) => l.replace(/^- ?/, '')).join('\n');
  const newStr = lines.filter((l) => l.startsWith('+')).map((l) => l.replace(/^\+ ?/, '')).join('\n');
  if (!oldStr || !String(text).includes(oldStr)) return null;
  return text.replace(oldStr, () => newStr);
}

/** Follows a file through the conversation (in the order its cards appear). */
function trackFile({ action, path, text, lang }) {
  const key = fileKey(path);
  const entry = threadFiles.get(key);
  if (/^(Created|Artifact)$/.test(action) && text !== null) {
    threadFiles.set(key, { text, lang, edits: 0, applied: 0, broken: false, from: 'created' });
  } else if (action === 'Attached' && text !== null && !entry) {
    threadFiles.set(key, { text, lang, edits: 0, applied: 0, broken: false, from: 'uploaded' });
  } else if (action === 'Edited' && text !== null) {
    if (!entry) { threadFiles.set(key, { text: null, lang: '', edits: 1, broken: true, from: null }); return; }
    entry.edits += 1;
    if (!entry.broken) {
      const next = applyDiff(entry.text, text);
      if (next === null) entry.broken = true; else { entry.text = next; entry.applied += 1; }
    }
  }
}

/** The "_description_" paragraph the importer writes just above a command. */
function toolDescriptionBefore(el) {
  const prev = el.previousElementSibling;
  if (!prev || prev.tagName !== 'P' || prev.children.length !== 1) return null;
  const em = prev.firstElementChild;
  if (em.tagName !== 'EM' || prev.textContent.trim() !== em.textContent.trim()) return null;
  return TOOL_NOTE_RE.test(em.textContent) ? null : prev;
}

const codeLang = (pre) => {
  const code = pre && pre.querySelector('code');
  const m = code && /language-([\w+-]+)/.exec(code.className);
  return m ? m[1] : '';
};

function compactToolBlocks(root) {
  const containers = root.classList.contains('has-blocks') ? [...root.querySelectorAll(':scope > .msg-part')] : [root];
  for (const box of containers) compactToolBlocksIn(box);
}

/** "<strong>Shared <code>path</code></strong>" in its own paragraph. */
function fileLine(action, path) {
  const p = document.createElement('p');
  const strong = document.createElement('strong');
  const code = document.createElement('code');
  code.textContent = path;
  strong.append(`${action} `, code);
  p.appendChild(strong);
  return p;
}

// Chats imported before the file cards: "_Shared a, b_", "**Attached file: x**", "**Attached: x**"
const OLD_SHARED_RE = /^Shared ((?:\/|[A-Za-z]:\\)[\s\S]+)$/;
const OLD_ATTACHED_RE = /^Attached(?: file)?: (.+)$/;

function compactToolBlocksIn(root) {
  // Older imports: "_Shared /mnt/…/a.py, /mnt/…/b.py_" → one file line each
  for (const p of Array.from(root.querySelectorAll(':scope > p'))) {
    const em = p.children.length === 1 && p.firstElementChild.tagName === 'EM' ? p.firstElementChild : null;
    const m = em && p.textContent.trim() === em.textContent.trim() && OLD_SHARED_RE.exec(em.textContent.trim());
    if (m) p.replaceWith(...m[1].split(/,\s*(?=\/|[A-Za-z]:\\)/).map((path) => fileLine('Shared', path.trim())));
  }
  // Older imports: "**Attached file: x**" / "**Attached: x**" → "Attached `x`"
  for (const strong of Array.from(root.querySelectorAll(':scope > p > strong'))) {
    const m = !strong.querySelector('code') && OLD_ATTACHED_RE.exec(strong.textContent.trim());
    if (m && strong.parentElement.lastElementChild === strong) strong.replaceWith(fileLine('Attached', m[1].trim()).firstElementChild);
  }

  // File lines sharing a paragraph with other lines ("**Shared `a`**<br>**Shared `b`**<br>**What changed:**"):
  // each file line becomes its own paragraph, the other lines stay together around them
  const isFileLine = (nodes) => {
    const real = nodes.filter((n) => !(n.nodeType === Node.TEXT_NODE && !n.textContent.trim()));
    return real.length === 1 && real[0].nodeName === 'STRONG' && real[0].querySelector('code') && FILE_ACTION_RE.test(real[0].textContent.trim());
  };
  for (const p of Array.from(root.querySelectorAll(':scope > p'))) {
    if (!p.querySelector(':scope > br') || !p.querySelector(':scope > strong > code')) continue;
    const lines = [[]];
    for (const n of [...p.childNodes]) { if (n.nodeName === 'BR') lines.push([]); else lines[lines.length - 1].push(n); }
    if (!lines.some(isFileLine)) continue;
    const out = [];
    let rest = null;
    for (const line of lines) {
      if (isFileLine(line)) {
        rest = null;
        const one = document.createElement('p');
        one.append(...line);
        out.push(one);
      } else {
        if (!rest) { rest = document.createElement('p'); out.push(rest); } else rest.appendChild(document.createElement('br'));
        rest.append(...line);
      }
    }
    p.replaceWith(...out.filter((x) => x.childNodes.length));
  }

  // Files: <p>[<em>desc</em><br>]<strong>Created|Edited|… <code>path</code></strong></p>[<pre>…</pre>]
  for (const strong of Array.from(root.querySelectorAll(':scope > p > strong'))) {
    const m = FILE_ACTION_RE.exec(strong.textContent.trim());
    const p = strong.parentElement;
    if (!m || !strong.querySelector('code') || p.lastElementChild !== strong) continue;
    const next = p.nextElementSibling;
    const pre = next && next.tagName === 'PRE' ? next : null;
    // Created/Edited/Artifact always come with their code; Attached/Shared may not (not in the export)
    if (!pre && !/^(Attached|Shared)$/.test(m[1])) continue;
    const em = p.querySelector(':scope > em');
    if (pre) pre.remove();
    const file = { action: m[1], path: m[2], description: em ? em.textContent.trim() : '', text: pre ? pre.textContent : null, lang: codeLang(pre) };
    trackFile(file);
    // A shared file: the version Claude had at this point, if the conversation has it
    if (file.action === 'Shared') {
      const entry = threadFiles.get(fileKey(file.path));
      file.shared = entry ? { ...entry } : null;
    }
    p.replaceWith(createFileCard(file));
  }

  // Commands: [<p><em>desc</em></p>]<pre><code class="language-bash">…</code></pre>[<p>Output:|Error:</p><pre>…</pre>]
  for (const code of Array.from(root.querySelectorAll(':scope > pre > code.language-bash'))) {
    const pre = code.parentElement;
    const desc = toolDescriptionBefore(pre);
    let label = pre.nextElementSibling;
    let output = null;
    let isError = false;
    if (label && label.tagName === 'P' && /^(Output|Error):$/.test(label.textContent.trim()) &&
        label.nextElementSibling && label.nextElementSibling.tagName === 'PRE') {
      isError = label.textContent.trim() === 'Error:';
      output = label.nextElementSibling;
    } else {
      label = null;
    }
    const spot = document.createComment('');
    pre.before(spot); // the row takes the <pre> inside itself
    spot.replaceWith(createCommandRow({ description: desc ? desc.textContent.trim() : '', pre, label, output, isError }));
    if (desc) desc.remove();
  }
}

function createCommandRow({ description, pre, label, output, isError }) {
  const row = document.createElement('div');
  row.className = 'tool-command' + (isError ? ' is-error' : '');
  const firstLine = pre.textContent.split('\n').find((l) => l.trim()) || 'Command';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'tool-command-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.title = 'Show the command' + (output ? ' and its output' : '');
  toggle.innerHTML = `${TOOL_ICONS.terminal}<span class="tool-command-label${description ? '' : ' mono'}" dir="auto"></span>` +
    (isError ? '<span class="tool-command-status">Error</span>' : '') +
    `<span class="tool-command-chevron">${TOOL_ICONS.chevron}</span>`;
  toggle.querySelector('.tool-command-label').textContent = description || firstLine;

  const body = document.createElement('div');
  body.className = 'tool-command-body';
  body.hidden = true;
  body.appendChild(pre);
  if (output) {
    label.className = 'tool-command-output-label';
    body.appendChild(label);
    body.appendChild(output);
  }

  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.setAttribute('aria-expanded', String(!body.hidden));
    row.classList.toggle('open', !body.hidden);
  });
  row.appendChild(toggle);
  row.appendChild(body);
  return row;
}

const fileBaseName = (path) => path.split(/[\\/]/).filter(Boolean).pop() || path;
const LANG_EXT = { markdown: '.md', html: '.html', svg: '.svg', python: '.py', javascript: '.js', jsx: '.jsx', typescript: '.ts', tsx: '.tsx', json: '.json', css: '.css', bash: '.sh', sql: '.sql', csv: '.csv', yaml: '.yml' };
const lineCount = (text) => String(text || '').replace(/\n$/, '').split('\n').length;
const linesLabel = (text) => { const n = lineCount(text); return `${n.toLocaleString()} line${n === 1 ? '' : 's'}`; };

/** A small card for a file (created, edited, an artifact, attached or shared) that opens it in the viewer. */
function createFileCard({ action, path, description, text, lang, shared = null }) {
  const name = fileBaseName(path);
  const ext = name.includes('.') ? '.' + name.split('.').pop().toLowerCase() : (LANG_EXT[lang] || '');
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'tool-file-card';
  card.title = `Open ${path}`;

  let stats = '';
  if (action === 'Edited' || action === 'Updated artifact') {
    const lines = String(text || '').split('\n');
    const added = lines.filter((l) => l.startsWith('+ ')).length;
    const removed = lines.filter((l) => l.startsWith('- ')).length;
    stats = `<span class="tool-file-stat add">+${added}</span><span class="tool-file-stat del">−${removed}</span>`;
  }
  card.innerHTML = `<span class="tool-file-icon">${getDocumentIcon(ext)}</span>` +
    '<span class="tool-file-text"><span class="tool-file-name"></span><span class="tool-file-action" dir="auto"></span></span>' + stats;
  card.querySelector('.tool-file-name').textContent = name;
  const known = text !== null && text !== undefined;
  // A shared file: the version Claude had when it shared it, if the conversation has it
  const sharedText = shared ? shared.text : null; // when an edit couldn't be matched: the last version that could be rebuilt
  card.querySelector('.tool-file-action').textContent = description || (action === 'Shared'
    ? (sharedText === null ? 'Shared file · not in the export'
      : shared.broken ? `Shared file · partly rebuilt (${shared.applied} of ${shared.edits} edits)` : `Shared file · ${linesLabel(sharedText)}`)
    : `${FILE_ACTION_LABEL[action] || action}${known && !stats ? ` · ${linesLabel(text)}` : ''}`);
  if (action === 'Shared' && sharedText === null) card.classList.add('missing');

  card.addEventListener('click', () => {
    if (card.classList.contains('active')) { closeContentViewer(); return; }
    let meta = action === 'Pasted' ? `${linesLabel(text)} · ${String(text).length.toLocaleString()} characters` : `${FILE_ACTION_LABEL[action] || action} · ${path}`;
    if (sharedText !== null) {
      meta = `Shared · ${path} · ${shared.broken
        ? `the ${shared.from} file with ${shared.applied} of Claude's ${shared.edits} edits — a later edit didn't match it, so what Claude shared may differ`
        : shared.edits
          ? `the ${shared.from} file with Claude's ${shared.edits} edit${shared.edits === 1 ? '' : 's'} applied`
          : `as Claude ${shared.from === 'uploaded' ? 'received' : 'created'} it`}`;
    }
    openContentViewer({
      card,
      name,
      meta,
      text: known ? text : sharedText,
      lang: known ? lang : (shared && shared.lang) || '',
      missing: action !== 'Shared'
        ? 'This file was attached, but the export doesn\'t include its text (for example an image or a scanned PDF).'
        : shared && shared.edits && (shared.broken || shared.text === null)
          ? `Claude changed this file ${shared.edits} time${shared.edits === 1 ? '' : 's'} in this conversation, but the export doesn't include the full file it started from ` +
            '(for example a file you uploaded without its text), so the final version can\'t be rebuilt. The edits themselves are shown as "Edited" cards above.'
          : 'Claude shared this file, but Claude\'s export doesn\'t include its contents — for example a CSV, Word, PDF or zip file made by a script or command. ' +
            'You can download it from the conversation on claude.ai.'
    });
  });
  return card;
}

// ── Long text in a prompt → a card ───────────────────────────────────────────
const LONG_MESSAGE_CHARS = 1200; // shorter messages are shown as they are
const LONG_PIECE_CHARS = 900;    // a code block or paragraph longer than this becomes a card…
const LONG_PIECE_LINES = 18;     // …or with more lines than this
const SHORT_KEEP_CHARS = 280;    // the short lines around a pasted run (usually the question) stay visible

/**
 * Splits a long user message into what stays visible and what becomes a card:
 * long code blocks, long pasted paragraphs, attached files' text, and long
 * runs of pasted paragraphs (keeping the short question before/after them).
 * Returns null when nothing needs to change.
 */
function splitLongText(text) {
  const s = String(text || '');
  const hasAttachment = /^\*\*Attached `[^`]+`\*\*$/m.test(s);
  if (s.length < LONG_MESSAGE_CHARS && !hasAttachment) return null;

  // Pieces: fenced code blocks, and the paragraphs between them
  const pieces = [];
  const fenceRe = /^(`{3,})([^\n`]*)\n([\s\S]*?)\n\1[ \t]*$/gm;
  const pushParas = (chunk) => { for (const p of chunk.split(/\n[ \t]*\n/)) if (p.trim()) pieces.push({ kind: 'para', raw: p }); };
  let last = 0;
  let m;
  while ((m = fenceRe.exec(s))) {
    if (m.index > last) pushParas(s.slice(last, m.index));
    pieces.push({ kind: 'fence', raw: m[0], lang: m[2].trim(), body: m[3] });
    last = m.index + m[0].length;
  }
  pushParas(s.slice(last));

  const big = (t) => t.length > LONG_PIECE_CHARS || lineCount(t) > LONG_PIECE_LINES;
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const att = piece.kind === 'para' && /^\*\*Attached `([^`]+)`\*\*$/.exec(piece.raw.trim());
    if (att && pieces[i + 1] && pieces[i + 1].kind === 'fence') {
      const f = pieces[++i];
      out.push({ block: true, title: att[1], kind: 'Attached', text: f.body, lang: f.lang });
    } else if (piece.kind === 'fence' && big(piece.body)) {
      out.push({ block: true, title: piece.lang ? `Pasted ${piece.lang} code` : 'Pasted code', kind: 'Pasted', text: piece.body, lang: piece.lang });
    } else if (piece.kind === 'para' && big(piece.raw)) {
      out.push({ block: true, title: 'Pasted text', kind: 'Pasted', text: piece.raw, lang: 'prose' });
    } else {
      out.push({ block: false, text: piece.raw });
    }
  }

  // A long run of short paragraphs (a pasted article, an email…): one card, keeping a short question before/after it
  const merged = [];
  for (let i = 0; i < out.length;) {
    if (out[i].block) { merged.push(out[i++]); continue; }
    let j = i;
    while (j < out.length && !out[j].block) j++;
    const run = out.slice(i, j);
    const total = run.reduce((n, r) => n + r.text.length, 0);
    if (total > LONG_MESSAGE_CHARS && run.length >= 3) {
      const head = run[0].text.length <= SHORT_KEEP_CHARS ? [run.shift()] : [];
      const tail = run.length > 1 && run[run.length - 1].text.length <= SHORT_KEEP_CHARS ? [run.pop()] : [];
      merged.push(...head, { block: true, title: 'Pasted text', kind: 'Pasted', text: run.map((r) => r.text).join('\n\n'), lang: 'prose' }, ...tail);
    } else merged.push(...run);
    i = j;
  }
  if (!merged.some((p) => p.block)) return null;

  // Neighbouring visible pieces become one part again
  const parts = [];
  for (const p of merged) {
    const prev = parts[parts.length - 1];
    if (!p.block && prev && !prev.block) prev.text += `\n\n${p.text}`;
    else parts.push({ ...p });
  }
  return parts;
}

/** The card for a long piece of a prompt. */
function createTextBlockCard(piece) {
  // An uploaded file's text is where Claude's later edits to it start from
  if (piece.kind === 'Attached') trackFile({ action: 'Attached', path: piece.title, text: piece.text, lang: piece.lang });
  const card = createFileCard({ action: piece.kind === 'Attached' ? 'Attached' : 'Pasted', path: piece.title, description: '', text: piece.text, lang: piece.lang });
  const firstLine = piece.text.split('\n').find((l) => l.trim()) || '';
  card.querySelector('.tool-file-action').textContent = `${piece.kind === 'Attached' ? 'Attached file' : linesLabel(piece.text)} · ${firstLine.trim().slice(0, 80)}`;
  return card;
}
FILE_ACTION_LABEL.Pasted = 'Pasted';

// ── The viewer: code, or a rendered preview (Markdown, HTML, SVG) ────────────
const PREVIEW_LANGS = { markdown: 'markdown', md: 'markdown', html: 'html', svg: 'svg' };
const docBody = document.getElementById('docBody');
let viewerState = null; // { card, text, lang, mode, inPanel }

/** The viewer's content: the code (diffs coloured), or the rendered file. */
function viewerContent(text, lang, mode) {
  const kind = PREVIEW_LANGS[String(lang || '').toLowerCase()];
  if (mode === 'preview' && kind === 'markdown') {
    const div = document.createElement('div');
    div.className = 'content-preview markdown';
    div.innerHTML = renderMarkdown(text);
    return div;
  }
  if (mode === 'preview' && kind === 'html') {
    // In its own shadow root, so the page's styles stay inside it. Nothing runs: scripts, frames,
    // event handlers and javascript: links are removed (and the app's security policy blocks outside files)
    const host = document.createElement('div');
    host.className = 'content-preview-html';
    const doc = new DOMParser().parseFromString(text, 'text/html');
    for (const el of doc.querySelectorAll('script, iframe, frame, object, embed, link, meta, base, form')) el.remove();
    for (const el of doc.querySelectorAll('*')) {
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || (/^(href|src|action|formaction|xlink:href)$/.test(name) && /^\s*javascript:/i.test(attr.value))) el.removeAttribute(attr.name);
      }
    }
    const styles = [...doc.querySelectorAll('style')].map((s) => s.outerHTML).join('');
    const page = document.createElement('div');
    page.className = 'page';
    page.innerHTML = styles + doc.body.innerHTML;
    for (const attr of doc.body.attributes) if (attr.name === 'style') page.setAttribute('style', attr.value);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>:host{display:block;background:#fff;color:#111;min-height:100%;font-family:system-ui,sans-serif}.page{padding:16px;min-height:100%;box-sizing:border-box}</style>';
    root.appendChild(page);
    return host;
  }
  if (lang === 'prose') {
    // Pasted prose: as text, not as code
    const div = document.createElement('div');
    div.className = 'content-prose';
    div.textContent = text;
    return div;
  }
  if (mode === 'preview' && kind === 'svg') {
    const img = document.createElement('img');
    img.className = 'content-preview-image';
    img.alt = '';
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
    return img;
  }
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  if (lang) code.className = `language-${lang}`;
  if (lang === 'diff') {
    for (const line of String(text).replace(/\n$/, '').split('\n')) {
      const span = document.createElement('span');
      span.className = line.startsWith('+ ') ? 'diff-add' : line.startsWith('- ') ? 'diff-del' : '';
      span.textContent = line + '\n';
      code.appendChild(span);
    }
  } else code.textContent = text;
  pre.appendChild(code);
  return pre;
}

function renderViewer() {
  const { text, lang, mode, inPanel, missing } = viewerState;
  const target = inPanel ? memoryFilePanelBody : docBody.querySelector('.viewer-content');
  target.innerHTML = '';

  if (text === null) {
    const p = document.createElement('p');
    p.className = 'viewer-missing';
    p.textContent = missing;
    target.appendChild(p);
  } else target.appendChild(viewerContent(text, lang, mode));
  const modeBtn = inPanel ? memoryFilePanelMode : docBody.querySelector('.viewer-mode');
  const previewable = text !== null && Boolean(PREVIEW_LANGS[String(lang || '').toLowerCase()]);
  modeBtn.classList.toggle('hidden', !previewable);
  modeBtn.textContent = mode === 'preview' ? 'Code' : 'Preview';
  const copyBtn = inPanel ? memoryFilePanelCopy : docBody.querySelector('.viewer-copy');
  copyBtn.classList.toggle('hidden', text === null);
}

/** Opens a file or pasted text: next to the conversation in Memory, otherwise in a window. */
function openContentViewer({ card, name, meta, text, lang, missing }) {
  closeContentViewer();
  const inPanel = Boolean(memoryFilePanel && card.closest('#memoryThreadMessages'));
  viewerState = { card, text, lang: lang || '', missing, inPanel, mode: PREVIEW_LANGS[String(lang || '').toLowerCase()] ? 'preview' : 'code' };
  card.classList.add('active');
  if (inPanel) {
    memoryFilePanelName.textContent = name;
    memoryFilePanelName.title = meta;
    memoryFilePanelMeta.textContent = meta;
    renderViewer();
    memoryFilePanel.classList.remove('hidden');
    memoryThreadPane.classList.add('has-file-panel');
    memoryFilePanelBody.scrollTop = 0;
  } else {
    document.getElementById('docTitle').textContent = name;
    docBody.className = 'doc-body';
    docBody.innerHTML = '<div class="viewer-bar"><span class="viewer-meta"></span><button type="button" class="secondary-btn viewer-mode hidden"></button>' +
      '<button type="button" class="secondary-btn viewer-copy">Copy</button></div><div class="viewer-content"></div>';
    docBody.querySelector('.viewer-meta').textContent = meta;
    docBody.querySelector('.viewer-mode').addEventListener('click', toggleViewerMode);
    docBody.querySelector('.viewer-copy').addEventListener('click', (e) => copyViewerText(e.target));
    renderViewer();
    docModal.classList.add('viewer');
    docModal.classList.remove('hidden');
  }
}

function toggleViewerMode() {
  if (!viewerState) return;
  viewerState.mode = viewerState.mode === 'preview' ? 'code' : 'preview';
  renderViewer();
}

async function copyViewerText(btn) {
  try {
    await navigator.clipboard.writeText((viewerState && viewerState.text) || '');
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
  } catch { /* clipboard unavailable */ }
}

function closeContentViewer() {
  document.querySelectorAll('.tool-file-card.active').forEach((c) => c.classList.remove('active'));
  if (viewerState && !viewerState.inPanel) { docModal.classList.add('hidden'); docModal.classList.remove('viewer'); }
  if (memoryFilePanel) {
    memoryFilePanel.classList.add('hidden');
    memoryThreadPane.classList.remove('has-file-panel');
  }
  viewerState = null;
}
const closeFilePanel = closeContentViewer; // (used when another conversation opens)

if (memoryFilePanel) {
  memoryFilePanelClose.innerHTML = ICONS.close;
  memoryFilePanelClose.addEventListener('click', closeContentViewer);
  memoryFilePanelCopy.addEventListener('click', () => copyViewerText(memoryFilePanelCopy));
  memoryFilePanelMode.addEventListener('click', toggleViewerMode);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && viewerState && viewerState.inPanel) closeContentViewer();
  });
}

function conversationAsText(thread) {
  return `${thread.title}\n${SOURCE_LABELS[thread.source] || thread.sourceName}\n\n` +
    thread.messages.map((m) => `${m.role === 'user' ? 'You' : 'Assistant'}: ${m.text}`).join('\n\n');
}

memoryBackBtn.addEventListener('click', () => {
  showMemoryList();
  renderMemorySummary();
  if (!memoryResults.children.length) refreshMemoryResults();
});

memoryCopyBtn.addEventListener('click', async () => {
  if (!memoryCurrentThread) return;
  try {
    await navigator.clipboard.writeText(conversationAsText(memoryCurrentThread));
    memoryCopyBtn.textContent = '✓ Copied';
  } catch {
    memoryCopyBtn.textContent = 'Copy failed';
  }
  setTimeout(() => { memoryCopyBtn.textContent = 'Copy'; }, 1500);
});

// Start a new chat with this past conversation attached, so the model can read all of it.
memoryAskBtn.addEventListener('click', async () => {
  if (!memoryCurrentThread) return;
  const thread = memoryCurrentThread;
  memoryAskBtn.disabled = true;
  const { session } = await window.api.chatCreate();
  await loadSessionList();
  await openSession(session.id);
  const res = await window.api.memoryAttachToChat(session.id, thread.id);
  memoryAskBtn.disabled = false;
  if (!res.success) { alert(`Could not attach the conversation: ${res.error}`); return; }
  attachedDocuments.push({ ...res.resource });
  renderDocumentPreviews();
  renderSessionResourcesUI(session.id);
  messageInput.value = /[؀-ۿ]/.test(thread.title)
    ? 'ما الذي ناقشناه في هذه المحادثة، وما الذي تم الاتفاق عليه؟'
    : 'What did we discuss in this conversation, and what was decided?';
  messageInput.focus();
  messageInput.select();
});

memorySearchInput.addEventListener('input', () => {
  clearTimeout(memorySearchTimer);
  memorySearchTimer = setTimeout(refreshMemoryResults, 450);
});
memorySearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { clearTimeout(memorySearchTimer); refreshMemoryResults(); }
});
memorySourceFilter.addEventListener('change', refreshMemoryResults);
memoryLoadMore.addEventListener('click', () => loadMoreMemoryList());
document.getElementById('navMemoryBtn').addEventListener('click', () => showMemoryView());
document.getElementById('emptyMemoryBtn').addEventListener('click', () => showMemoryView());

// ── Your memory in Claude (Athar as an MCP server) ──────────────────────────
const mcpAppsEl = document.getElementById('mcpApps');

function renderMcpApps(st, note = '', ok = false, el = mcpAppsEl) {
  if (!el) return;
  if (!st || !st.success) {
    el.innerHTML = `<p class="gemini-note">${escapeHtml((st && st.error) || 'Couldn\'t check the Claude apps.')}</p>`;
    return;
  }
  const d = st.desktop;
  const state = d.connected ? '<span class="cloud-provider-state">✓ Connected</span>' : '';
  const desktopAction = !d.installed
    ? '<span>Not installed. Get it at <a href="https://claude.ai/download" target="_blank" rel="noopener">claude.ai/download</a>, open it once, then come back.</span>'
    : d.connected
      ? '<span>Not in Claude\'s tools? Quit Claude Desktop from its tray icon, then open it again.</span><button class="text-btn danger" type="button" data-action="disconnect">Disconnect</button>'
      : `<span>${d.outdated ? 'Connected to another copy of Athar.' : 'Quit Claude Desktop first (also from the tray icon), then connect.'}</span><button class="primary-btn" type="button" data-action="connect">${d.outdated ? 'Reconnect' : 'Connect'}</button>`;
  el.innerHTML = `
    <div class="cloud-provider">
      <div class="cloud-provider-head">
        ${modelIcon('anthropic')}
        <div class="cloud-provider-title"><strong>Claude Desktop</strong><span>Anthropic · your Claude plan</span></div>
        ${state}
      </div>
      <div class="cloud-provider-actions">${desktopAction}</div>
      <p class="gemini-note${note ? '' : ' hidden'}${ok ? ' ok' : ''}">${escapeHtml(note)}</p>
    </div>
    <div class="cloud-provider">
      <div class="cloud-provider-head">
        ${modelIcon('local')}
        <div class="cloud-provider-title"><strong>Claude Code</strong><span>Run this once in a terminal</span></div>
      </div>
      <div class="mcp-command"><code>${escapeHtml(st.claudeCode)}</code><button class="text-btn" type="button" data-action="copy">Copy</button></div>
    </div>`;

  const connect = el.querySelector('[data-action="connect"]');
  if (connect) connect.addEventListener('click', async () => {
    connect.disabled = true;
    const res = await window.api.mcpConnectDesktop();
    renderMcpApps(res.success ? res : { ...st, success: true }, res.success
      ? 'Connected. If Claude Desktop is still running (check the tray icon by the clock), right-click it → Quit, then open it again. Then ask it about something from your past chats.'
      : res.error, res.success, el);
  });
  const disconnect = el.querySelector('[data-action="disconnect"]');
  if (disconnect) disconnect.addEventListener('click', async () => {
    const res = await window.api.mcpDisconnectDesktop();
    renderMcpApps(res.success ? res : st, res.success ? 'Disconnected. Restart Claude Desktop to finish.' : res.error, res.success, el);
  });
  el.querySelector('[data-action="copy"]').addEventListener('click', async (e) => {
    try {
      await navigator.clipboard.writeText(st.claudeCode);
      e.target.textContent = 'Copied';
      setTimeout(() => { e.target.textContent = 'Copy'; }, 1500);
    } catch { /* clipboard unavailable */ }
  });
}

async function loadMcpApps(el = mcpAppsEl) {
  try { renderMcpApps(await window.api.mcpStatus(), '', false, el); } catch (err) { renderMcpApps({ success: false, error: err.message }, '', false, el); }
}

// ── Live sync (main/sync/live-sync.js): coding agents' session logs ─────────
const syncSourcesEl = document.getElementById('syncSources');
let syncNote = { source: null, text: '' };

function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

function renderSyncSources(st) {
  if (!syncSourcesEl) return;
  if (!st || !st.success) {
    syncSourcesEl.innerHTML = `<p class="gemini-note">${escapeHtml((st && st.error) || 'Couldn\'t check live sync.')}</p>`;
    return;
  }
  syncSourcesEl.innerHTML = '';
  for (const [source, s] of Object.entries(st.sources)) {
    const row = document.createElement('div');
    row.className = 'cloud-provider';
    const sub = s.enabled
      ? `${s.conversations.toLocaleString()} session${s.conversations === 1 ? '' : 's'} in memory${s.lastSync ? ` · checked ${timeAgo(s.lastSync)}` : ''}`
      : s.found ? 'Found on this computer' : 'Not found on this computer';
    const state = s.enabled ? `<span class="cloud-provider-state">${s.watching ? '● Syncing live' : '✓ On'}</span>` : '';
    row.innerHTML = `
      <div class="cloud-provider-head">
        <span class="mp-icon sync-icon" style="color:${SOURCE_COLORS[source] || SOURCE_COLORS.unknown}" aria-hidden="true">${source === 'codex' ? '◆' : '✳'}</span>
        <div class="cloud-provider-title"><strong>${escapeHtml(s.name)}</strong><span>${escapeHtml(sub)}</span></div>
        ${state}
      </div>
      <div class="cloud-provider-actions">
        <span class="sync-folder" title="${escapeHtml(s.folder)}">${escapeHtml(s.folder)}</span>
        <button class="${s.enabled ? 'text-btn' : 'primary-btn'}" type="button">${s.enabled ? 'Turn off' : 'Turn on'}</button>
      </div>
      <p class="gemini-note${s.error || (syncNote.source === source && syncNote.text) ? '' : ' hidden'}${s.error ? '' : ' ok'}">${escapeHtml(s.error || (syncNote.source === source ? syncNote.text : ''))}</p>`;
    const btn = row.querySelector('button');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      if (!s.enabled) { btn.textContent = 'Reading sessions…'; syncNote = { source, text: '' }; }
      // Let the button repaint before the first read (it runs in the main process and can take a few seconds)
      await new Promise((r) => setTimeout(r, 30));
      const res = await window.api.syncSet(source, !s.enabled);
      if (res.success && !s.enabled) {
        const n = res.sources[source].conversations;
        syncNote = { source, text: res.sources[source].found
          ? `On. ${n.toLocaleString()} session${n === 1 ? '' : 's'} in your memory; new ones appear as you work.`
          : `On. Athar will start syncing when ${s.name} creates its first session.` };
      }
      renderSyncSources(res);
      refreshMemoryAfterSync();
    });
    syncSourcesEl.appendChild(row);
  }
}

async function loadSyncSources() {
  try { renderSyncSources(await window.api.syncStatus()); } catch (err) { renderSyncSources({ success: false, error: err.message }); }
}

/** New or updated synced sessions: counts, the history list and, if it's open, the Memory list. */
async function refreshMemoryAfterSync() {
  const stats = await window.api.memoryStats();
  if (stats.success) { memoryStats = stats; renderMemoryStatus(); }
  renderHistoryTab();
  const listShown = !memoryView.classList.contains('hidden') && !memoryListPane.classList.contains('hidden');
  if (listShown && !memorySearchInput.value.trim() && !memorySelecting) refreshMemoryResults();
}

window.api.onSyncStatus((st) => {
  if (!settingsModal.classList.contains('hidden')) renderSyncSources({ success: true, ...st });
});
window.api.onSynced((result) => {
  const changed = (result.added || 0) + (result.updated || 0);
  if (!changed) return;
  lastImportNote = `${SOURCE_LABELS[result.source] || result.source}: ${[
    result.added ? `${result.added} new` : null,
    result.updated ? `${result.updated} updated` : null
  ].filter(Boolean).join(', ')} (live sync).`;
  refreshMemoryAfterSync();
});

// ── Settings Modal & Sidebar Toggle ──────────────────────────────────────────
function openSettingsModal() {
  if (settingsModal) settingsModal.classList.remove('hidden');
  loadSyncSources();
  loadMcpApps();
  loadCompactMemory();
}

// ── Compact chat memory (Ollama's 8-bit context cache, main/ollama/ollama-config.js) ──
const compactMemorySection = document.getElementById('compactMemorySection');
const compactMemoryState = document.getElementById('compactMemoryState');
const compactMemoryBtn = document.getElementById('compactMemoryBtn');
const compactMemoryNote = document.getElementById('compactMemoryNote');
let compactMemory = null; // { current, saved, compact, canChange }

async function loadCompactMemory() {
  const st = await window.api.ollamaMemoryStatus().catch(() => null);
  if (!st || !st.success || !st.canChange) { compactMemorySection.classList.add('hidden'); return; }
  compactMemorySection.classList.remove('hidden');
  renderCompactMemory(st);
}

function renderCompactMemory(st, note = '') {
  compactMemory = st;
  const savedOn = st.saved === 'q8_0';
  // [dot, what it is now, button, turn on?]. "current" comes from Ollama's log: null when
  // Ollama isn't running or its log can't be read (e.g. it runs as a Windows service).
  const [dot, text, action, turnOn] =
    st.compact ? ['fit-fast', 'On', 'Turn off', false]
      : !st.running ? (savedOn
        ? ['fit-good', 'Saved: applies when Ollama starts (it isn\'t running right now)', 'Turn off', false]
        : ['fit-no', 'Off (Ollama isn\'t running right now)', 'Turn on', true])
        : st.current === null ? ['fit-good', 'Can\'t tell whether it\'s on: Athar can\'t read Ollama\'s log', savedOn ? 'Restart Ollama to apply' : 'Turn on', true]
          : savedOn ? ['fit-good', 'Saved, but Ollama is still running without it', 'Restart Ollama to apply', true]
            : ['fit-no', 'Off', 'Turn on', true];
  compactMemory.turnOn = turnOn;
  compactMemoryState.innerHTML = `<span class="fit-dot ${dot}" aria-hidden="true"></span>${escapeHtml(text)}`;
  compactMemoryBtn.textContent = action;
  compactMemoryBtn.disabled = false;
  compactMemoryNote.textContent = note;
  compactMemoryNote.classList.toggle('hidden', !note);
}

compactMemoryBtn.addEventListener('click', async () => {
  const turnOn = Boolean(compactMemory && compactMemory.turnOn);
  // Restarting stops whatever Ollama is doing, possibly for another app: ask when it has a model loaded
  const fresh = await window.api.ollamaMemoryStatus().catch(() => null);
  const loaded = (fresh && fresh.loaded) || [];
  if (loaded.length && !confirm(`To apply this, Athar restarts Ollama. It has ${loaded.join(', ')} loaded: ` +
    'if another app is using Ollama right now, what it is doing will stop. Ollama starts again with its saved settings.\n\nRestart Ollama now?')) return;
  compactMemoryBtn.disabled = true;
  compactMemoryBtn.textContent = 'Restarting Ollama…';
  const res = await window.api.ollamaSetCompact(turnOn);
  if (!res.success) {
    renderCompactMemory(res.current !== undefined ? res : (compactMemory || {}), res.error);
    return;
  }
  // The colours and requirements follow the new memory use
  if (hardware) hardware.kvCache = res.current || 'f16';
  renderCompactMemory(res, res.compact
    ? 'Ollama restarted with compact chat memory. The model list now shows what fits with it.'
    : 'Ollama restarted with its normal chat memory.');
  await loadModelSelector();
  refreshModelAction();
});

function closeSettingsModal() {
  if (settingsModal) settingsModal.classList.add('hidden');
}

function toggleSidebar() {
  if (!appShell) return;
  const isCollapsed = appShell.classList.toggle('sidebar-collapsed');
  localStorage.setItem('sidebarCollapsed', isCollapsed ? 'true' : 'false');
}

function updateHeaderModelDisplay() {
  if (!headerModelName) return;
  const info = getModelInfo(activeModel);
  headerModelName.textContent = `Model: ${info.label || activeModel}`;
}

if (settingsBtn) settingsBtn.addEventListener('click', openSettingsModal);
if (sidebarSettingsBtn) sidebarSettingsBtn.addEventListener('click', openSettingsModal);

// Version at the bottom of Settings (so testers can say which build they have)
window.api.appVersion().then((v) => { const el = document.getElementById('appVersion'); if (el) el.textContent = v; }).catch(() => {});
if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', closeSettingsModal);
if (settingsBackdrop) settingsBackdrop.addEventListener('click', closeSettingsModal);
if (headerModelPill) headerModelPill.addEventListener('click', openSettingsModal);

if (sidebarToggleBtn) sidebarToggleBtn.addEventListener('click', toggleSidebar);

// License, privacy policy and open-source notices (Settings footer)
const docModal = document.getElementById('docModal');
const DOC_TITLES = { license: 'License: GNU Affero General Public License v3', privacy: 'Privacy policy', notices: 'Third-party notices', 'export-guide': 'How to export your chats' };
const MARKDOWN_DOCS = new Set(['privacy', 'export-guide']);

async function openDocument(name) {
  const body = document.getElementById('docBody');
  document.getElementById('docTitle').textContent = DOC_TITLES[name] || '';
  closeContentViewer();
  body.innerHTML = '';
  body.className = 'doc-body';
  docModal.classList.remove('hidden');
  const res = await window.api.appDocument(name);
  if (!res.success) { body.textContent = `Could not open this document: ${res.error}`; return; }
  if (MARKDOWN_DOCS.has(name)) {
    body.classList.add('markdown', 'message-text');
    // The guide's own title is the window's title
    body.innerHTML = renderMarkdown(name === 'export-guide' ? res.text.replace(/^# .*\n+/, '') : res.text);
  } else {
    const pre = document.createElement('pre');
    pre.className = 'doc-text';
    pre.textContent = res.text;
    body.appendChild(pre);
  }
  body.scrollTop = 0;
}
const closeDocument = () => {
  docModal.classList.add('hidden');
  if (viewerState && !viewerState.inPanel) closeContentViewer();
};

document.querySelectorAll('.settings-about [data-doc]').forEach((btn) => {
  btn.addEventListener('click', () => openDocument(btn.dataset.doc));
});
// "How do I export my chats?" links: in the sidebar, the empty Memory view and import errors
document.addEventListener('click', (e) => {
  const link = e.target.closest('[data-doc="export-guide"]');
  if (link && !link.closest('.settings-about')) { e.preventDefault(); openDocument('export-guide'); }
});
document.getElementById('docCloseBtn').addEventListener('click', closeDocument);
docModal.querySelector('.settings-backdrop').addEventListener('click', closeDocument);

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!docModal.classList.contains('hidden')) { closeDocument(); return; } // the reader first, then Settings
  if (settingsModal && !settingsModal.classList.contains('hidden')) closeSettingsModal();
});

// Restore saved sidebar collapsed state
if (localStorage.getItem('sidebarCollapsed') === 'true' && appShell) {
  appShell.classList.add('sidebar-collapsed');
}

// ── View helpers ──────────────────────────────────────────────────────────────
function showChatView() {
  memoryView.classList.add('hidden');
  navMemoryBtn.classList.remove('active');
  emptyState.classList.add('hidden');
  chatView.classList.remove('hidden');
  updateHeaderModelDisplay();
}

function showEmptyState() {
  if (sessionResourcesBar) sessionResourcesBar.classList.add('hidden');
  memoryView.classList.add('hidden');
  navMemoryBtn.classList.remove('active');
  chatView.classList.add('hidden');
  emptyState.classList.remove('hidden');
  if (headerChatTitle) headerChatTitle.textContent = 'Athar';
  updateHeaderModelDisplay();
}

// ── Init ──────────────────────────────────────────────────────────────────────
checkSetup();