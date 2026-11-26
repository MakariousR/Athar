// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What the selected model is and what it needs — worked out from Ollama's own
 * description of the model (/api/show), so any model the user switches to is
 * handled without a hard-coded list:
 *
 *   capabilities  tools / vision / thinking, as Ollama reports them
 *   level         'guided' — a small model: the app helps it (checks whether an
 *                 answer needs the web, handles links and questions about the
 *                 user's chats itself); 'light' — a capable model (about 14B
 *                 parameters and up): it decides more on its own. The safety
 *                 nets (placeholders, hedging, wrong language…) apply to both.
 *   numCtx        context window: as large as fits next to the model (max 16K) —
 *                 in the graphics card's memory when the model fits there, else
 *                 in the computer's memory — never more than the model supports
 *
 * Overrides: ATHAR_ASSIST=guided|light, OLLAMA_NUM_CTX=<tokens>.
 */
const os = require('os');

const DEFAULT_CTX = 16384;
const CTX_STEPS = [16384, 8192, 4096];
const STRONG_MODEL_BILLION_PARAMS = 14;
const GiB = 1024 ** 3;
const RESERVED_BYTES = 1.5 * GiB; // Windows, the app, the search model (bge-m3)

// ─── The graphics card ───────────────────────────────────────────────────────
// One set of rules for what fits on a card, shared with the model catalog
// (scripts/update-model-catalog.js) and the model list (renderer/chat.js):
//   a model fits at a context when  cardNeed()  ≤  cardRoom()
// cardNeed is the card size it needs, so it compares directly with "a 6 GB card".
// From Ollama's own memory report (0.40, a 6 GB laptop card, qwen2.5:7b at 8K): its
// CUDA runtime takes ~850 MiB, it always keeps 1 GiB free ("free memory target"),
// the display ~200 MiB, and compute buffers 150–250 MiB on top of weights + cache.
const CARD_FIXED_BYTES = 2.05 * GiB;   // runtime + free-memory target + display
const COMPUTE_BYTES = 0.25 * GiB;      // compute buffers
// Below this, the chat model usually fills the card, so Athar runs the search model
// on the CPU (see ollama-client.js); from this size up it shares the card (0.69 GB measured)
const SHARED_CARD_GB = 16;
const SEARCH_MODEL_CARD_BYTES = 0.7 * GiB;
// Never shrunk below this just to stay on the card: the instructions and tool
// definitions alone take ~2K tokens, so a 4K window leaves no room for memories,
// files or the conversation — a slower answer is better than one that can't see them
const GPU_MIN_CTX = 8192;

/** The card size a chat model may count on: all of it, less the search model when it shares the card. */
function cardRoom(vramBytes) {
  return vramBytes - (vramBytes / GiB >= SHARED_CARD_GB ? SEARCH_MODEL_CARD_BYTES : 0);
}

/** The card size a model needs to run entirely on it with a given context. */
function cardNeed(sizeBytes, kvPerToken, ctx) {
  return sizeBytes + kvPerToken * ctx + COMPUTE_BYTES + CARD_FIXED_BYTES;
}

/** "7.6B" → 7.6, "500M" → 0.5, or from general.parameter_count. */
function parameterBillions(show) {
  const size = show && show.details && show.details.parameter_size;
  const m = String(size || '').match(/([\d.]+)\s*([BMK])/i);
  if (m) return Number(m[1]) * ({ B: 1, M: 1e-3, K: 1e-6 }[m[2].toUpperCase()]);
  const count = show && show.model_info && show.model_info['general.parameter_count'];
  return Number.isFinite(count) ? count / 1e9 : null;
}

/** Architecture facts from model_info ("qwen2.context_length", "qwen2.block_count", …). */
function architecture(show) {
  const info = (show && show.model_info) || {};
  const arch = info['general.architecture'];
  const get = (key) => (arch && Number.isFinite(info[`${arch}.${key}`]) ? info[`${arch}.${key}`] : null);
  return {
    maxContext: get('context_length'),
    layers: get('block_count'),
    kvHeads: get('attention.head_count_kv') || get('attention.head_count'),
    heads: get('attention.head_count'),
    embedding: get('embedding_length'),
    keyLength: get('attention.key_length')
  };
}

// The context cache's size per value against 16 bits, by Ollama's OLLAMA_KV_CACHE_TYPE
// (q8_0: 34 bytes per 32 values; q4_0: 18). See ollama-config.js.
const CACHE_SCALE = { f16: 1, q8_0: 34 / 64, q4_0: 18 / 64 };
const cacheScale = (cacheType) => CACHE_SCALE[cacheType] || 1;

/** Memory the model's context cache needs per token (bytes), from its architecture; a size-based guess otherwise. */
function kvBytesPerToken(arch, paramsB, cacheType = 'f16') {
  const headDim = arch.keyLength || (arch.embedding && arch.heads ? arch.embedding / arch.heads : null);
  const f16 = arch.layers && arch.kvHeads && headDim
    ? 2 * arch.layers * arch.kvHeads * headDim * 2 // keys + values, 16-bit
    : (paramsB || 7) * 12 * 1024;
  return f16 * cacheScale(cacheType);
}

/**
 * The largest context step that fits next to the model in this computer's memory.
 *
 * With a graphics card the model fits on, the card's memory decides: a context
 * cache that pushes the model past it makes Ollama move layers to the CPU, and
 * answers get several times slower, however much RAM the computer has. Down to
 * 8K only (GPU_MIN_CTX); a model that doesn't fit with even that runs partly on
 * the CPU anyway, so RAM decides as before.
 */
function chooseNumCtx({ sizeBytes, kvPerToken, maxContext, totalMemory = os.totalmem(), vramBytes = null, override = process.env.OLLAMA_NUM_CTX }) {
  if (Number(override) > 0) return Number(override);
  const steps = CTX_STEPS.filter((ctx) => !maxContext || ctx <= maxContext);
  const smallest = Math.min(CTX_STEPS[CTX_STEPS.length - 1], maxContext || Infinity);
  if (!kvPerToken) return steps[0] || smallest;

  const ramBudget = totalMemory * 0.75 - (sizeBytes || 0) - RESERVED_BYTES;
  const fitsRam = (ctx) => kvPerToken * ctx <= ramBudget;
  if (vramBytes && sizeBytes) {
    const room = cardRoom(vramBytes);
    // 8K at least — or the model's own largest step, for a model that supports less
    const onCard = steps.filter((ctx) => ctx >= Math.min(GPU_MIN_CTX, steps[0] || smallest));
    // On the card, the cache lives in the card's memory: RAM doesn't limit it
    const pick = onCard.find((ctx) => cardNeed(sizeBytes, kvPerToken, ctx) <= room);
    if (pick) return pick;
  }
  return steps.find(fitsRam) || smallest;
}

function chooseLevel(paramsB, override = process.env.ATHAR_ASSIST) {
  if (override === 'guided' || override === 'light') return override;
  return paramsB !== null && paramsB >= STRONG_MODEL_BILLION_PARAMS ? 'light' : 'guided';
}

/** Builds a profile from Ollama's /api/show answer and the installed size. */
function buildProfile(show, sizeBytes = null, opts = {}) {
  const capabilities = show && Array.isArray(show.capabilities) ? show.capabilities : null;
  const paramsB = parameterBillions(show);
  const arch = architecture(show);
  return {
    capabilities,
    tools: capabilities === null || capabilities.includes('tools'), // unknown (older Ollama): try tools
    vision: Boolean(capabilities && capabilities.includes('vision')),
    thinking: Boolean(capabilities && capabilities.includes('thinking')),
    paramsB,
    level: chooseLevel(paramsB, opts.assistOverride),
    // opts.cacheType: the running Ollama's context cache (compact = smaller cache, more fits)
    numCtx: chooseNumCtx({ sizeBytes, kvPerToken: kvBytesPerToken(arch, paramsB, opts.cacheType), maxContext: arch.maxContext, ...opts })
  };
}

// ─── Hiding a thinking model's reasoning ─────────────────────────────────────
// Thinking models (Qwen3, DeepSeek-R1…) may write their reasoning inline as
// <think>…</think> before the answer. It must not show up as the answer.

const OPEN = '<think>';
const CLOSE = '</think>';

/** Reasoning removed from a finished text (also a lone "</think>" whose opening tag was in the prompt). */
function stripThinking(text) {
  let s = String(text || '');
  if (!s.includes('<think') && !s.includes(CLOSE)) return s;
  s = s.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  const lone = s.lastIndexOf(CLOSE);
  if (lone !== -1) s = s.slice(lone + CLOSE.length);
  return s.replace(/^\s+/, '');
}

/** How many characters at the end of `s` could be the start of `tag` (held back until we know). */
function partialTagLength(s, tag) {
  for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (s.endsWith(tag.slice(0, k))) return k;
  return 0;
}

/**
 * Streaming filter: passes answer text through, holds back what's inside
 * <think>…</think>. onThinking() when reasoning starts; onDiscard() when a lone
 * "</think>" shows that everything streamed so far was reasoning.
 */
function createThinkFilter({ onText, onThinking = () => {}, onDiscard = () => {} }) {
  let inside = false;
  let pending = '';
  return {
    push(chunk) {
      pending += chunk;
      let out = '';
      for (;;) {
        if (inside) {
          const end = pending.indexOf(CLOSE);
          if (end === -1) { pending = pending.slice(pending.length - partialTagLength(pending, CLOSE)); break; }
          pending = pending.slice(end + CLOSE.length).replace(/^\s+/, '');
          inside = false;
          continue;
        }
        const start = pending.indexOf(OPEN);
        const loneEnd = pending.indexOf(CLOSE);
        if (loneEnd !== -1 && (start === -1 || loneEnd < start)) {
          // "…reasoning…</think> answer": the opening tag was part of the prompt
          out = '';
          onDiscard();
          pending = pending.slice(loneEnd + CLOSE.length).replace(/^\s+/, '');
          continue;
        }
        if (start === -1) {
          const keep = Math.max(partialTagLength(pending, OPEN), partialTagLength(pending, CLOSE));
          out += pending.slice(0, pending.length - keep);
          pending = pending.slice(pending.length - keep);
          break;
        }
        out += pending.slice(0, start);
        pending = pending.slice(start + OPEN.length);
        inside = true;
        onThinking();
      }
      if (out) onText(out);
    },
    flush() {
      if (!inside && pending) onText(pending);
      pending = '';
    }
  };
}

module.exports = {
  buildProfile, chooseNumCtx, chooseLevel, parameterBillions, architecture, kvBytesPerToken,
  stripThinking, createThinkFilter, DEFAULT_CTX, STRONG_MODEL_BILLION_PARAMS,
  cardRoom, cardNeed, cacheScale, SHARED_CARD_GB, GPU_MIN_CTX,
  // copied into renderer/chat.js and scripts/update-model-catalog.js (a test keeps them equal)
  CARD_FIXED_BYTES, COMPUTE_BYTES, SEARCH_MODEL_CARD_BYTES, CACHE_SCALE
};
