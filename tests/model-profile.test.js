// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// Model profiles: helper level, context size per model and computer, thinking models.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test, done, ROOT } = require('./helpers');
const mp = require(path.join(ROOT, 'src/main/ollama/model-profile'));

const GB = 1024 ** 3;
// Shapes of Ollama's /api/show answer (only the fields used)
const qwen7b = {
  capabilities: ['completion', 'tools', 'insert'],
  details: { parameter_size: '7.6B' },
  model_info: { 'general.architecture': 'qwen2', 'qwen2.context_length': 32768, 'qwen2.block_count': 28,
    'qwen2.attention.head_count': 28, 'qwen2.attention.head_count_kv': 4, 'qwen2.embedding_length': 3584 }
};
const qwen14b = {
  capabilities: ['completion', 'tools'],
  details: { parameter_size: '14.8B' },
  model_info: { 'general.architecture': 'qwen2', 'qwen2.context_length': 32768, 'qwen2.block_count': 48,
    'qwen2.attention.head_count': 40, 'qwen2.attention.head_count_kv': 8, 'qwen2.embedding_length': 5120 }
};
const thinker = { capabilities: ['completion', 'tools', 'thinking'], details: { parameter_size: '8.2B' }, model_info: {} };
const tiny = { capabilities: ['completion'], details: { parameter_size: '1B' }, model_info: { 'general.architecture': 'gemma3', 'gemma3.context_length': 8192 } };

test('size and architecture are read from Ollama\'s model description', () => {
  assert.strictEqual(mp.parameterBillions(qwen7b), 7.6);
  assert.strictEqual(mp.parameterBillions({ details: { parameter_size: '500M' } }), 0.5);
  assert.strictEqual(mp.parameterBillions({ model_info: { 'general.parameter_count': 3.2e9 } }), 3.2);
  assert.strictEqual(mp.parameterBillions({}), null);
  assert.strictEqual(mp.kvBytesPerToken(mp.architecture(qwen7b), 7.6), 2 * 28 * 4 * 128 * 2, 'qwen2.5-7B: ~57 KB per token');
});

test('helper level: small models guided, ~14B and up light; override with ATHAR_ASSIST', () => {
  assert.strictEqual(mp.chooseLevel(7.6, ''), 'guided');
  assert.strictEqual(mp.chooseLevel(14.8, ''), 'light');
  assert.strictEqual(mp.chooseLevel(null, ''), 'guided', 'unknown size: guided');
  assert.strictEqual(mp.chooseLevel(7.6, 'light'), 'light');
  assert.strictEqual(mp.chooseLevel(70, 'guided'), 'guided');
});

test('context size fits the computer: 7B in 16 GB keeps 16K; bigger models get less; never more than the model supports', () => {
  const p7 = mp.buildProfile(qwen7b, 4.7 * GB, { totalMemory: 16 * GB, override: '', assistOverride: '' });
  assert.strictEqual(p7.numCtx, 16384, 'your PC with qwen2.5-coder:7b: unchanged');
  assert.strictEqual(p7.level, 'guided');
  assert.strictEqual(p7.tools, true);
  const p14 = mp.buildProfile(qwen14b, 9 * GB, { totalMemory: 16 * GB, override: '', assistOverride: '' });
  assert(p14.numCtx < 16384, `14B in 16 GB: ${p14.numCtx}`);
  assert.strictEqual(p14.level, 'light');
  const p14big = mp.buildProfile(qwen14b, 9 * GB, { totalMemory: 64 * GB, override: '', assistOverride: '' });
  assert.strictEqual(p14big.numCtx, 16384, '14B with 64 GB: full size');
  assert.strictEqual(mp.buildProfile(tiny, 0.8 * GB, { totalMemory: 64 * GB, override: '' }).numCtx, 8192, 'capped at the model\'s own maximum');
  assert.strictEqual(mp.chooseNumCtx({ sizeBytes: 4 * GB, kvPerToken: 60000, totalMemory: 16 * GB, override: '6000' }), 6000, 'OLLAMA_NUM_CTX wins');
});

test('capabilities: tools / vision / thinking; unknown (older Ollama) means "try tools"', () => {
  const t = mp.buildProfile(thinker, 5 * GB, { totalMemory: 16 * GB, override: '' });
  assert(t.thinking && t.tools && !t.vision);
  const unknown = mp.buildProfile(null, null, { totalMemory: 16 * GB, override: '' });
  assert.strictEqual(unknown.tools, true);
  assert.strictEqual(unknown.capabilities, null);
});

test('a thinking model\'s reasoning is removed from finished text', () => {
  assert.strictEqual(mp.stripThinking('<think>\nThe user wants X. Let me…\n</think>\n\nThe answer is 42.'), 'The answer is 42.');
  assert.strictEqual(mp.stripThinking('reasoning without an opening tag…</think>\nAnswer.'), 'Answer.');
  assert.strictEqual(mp.stripThinking('<think>cut off mid-thought'), '');
  assert.strictEqual(mp.stripThinking('Plain answer with <b>html</b>.'), 'Plain answer with <b>html</b>.');
});

test('streaming: reasoning is held back even when tags are split across chunks', () => {
  const run = (chunks) => {
    const shown = []; let thinking = 0; let discarded = 0;
    const f = mp.createThinkFilter({ onText: (t) => shown.push(t), onThinking: () => thinking++, onDiscard: () => { discarded++; shown.length = 0; } });
    chunks.forEach((c) => f.push(c));
    f.flush();
    return { text: shown.join(''), thinking, discarded };
  };
  let r = run(['<thi', 'nk>Let me think', ' about it</th', 'ink>\n\nHello', ' world']);
  assert.strictEqual(r.text, 'Hello world');
  assert.strictEqual(r.thinking, 1);
  r = run(['Plain ', 'answer with a < sign and <b>bold</b>', '.']);
  assert.strictEqual(r.text, 'Plain answer with a < sign and <b>bold</b>.');
  r = run(['first I reason…', ' still reasoning', '</think>', 'The answer.']);
  assert.strictEqual(r.text, 'The answer.');
  assert.strictEqual(r.discarded, 1);
  r = run(['Answer <', 'think>hidden</think> more']);
  assert.strictEqual(r.text, 'Answer more');
});

test('with a graphics card the model fits on, its memory decides the context size', () => {
  // qwen2.5:3b-like: 36 layers, 2 KV heads → ~36 KB per token
  const kv3b = 2 * 36 * 2 * 128 * 2;
  assert.strictEqual(mp.chooseNumCtx({ sizeBytes: 1.9 * GB, kvPerToken: kv3b, maxContext: 32768, totalMemory: 16 * GB, vramBytes: 6 * GB, override: '' }), 16384,
    '3B on a 6 GB card: room for 16K');
  // Gemma-3-12B-like (8.1 GB, a large ~390 KB per token) on a 16 GB card with 32 GB RAM:
  // RAM alone allowed 16K (6.4 GB of cache), which spilled past the card
  const kv12 = 2 * 48 * 8 * 256 * 2;
  assert.strictEqual(mp.chooseNumCtx({ sizeBytes: 8.1 * GB, kvPerToken: kv12, maxContext: 131072, totalMemory: 32 * GB, override: '' }), 16384, 'no card known: as before');
  const onCard = mp.chooseNumCtx({ sizeBytes: 8.1 * GB, kvPerToken: kv12, maxContext: 131072, totalMemory: 32 * GB, vramBytes: 16 * GB, override: '' });
  assert.strictEqual(onCard, 8192, '12B on a 16 GB card: 8K stays on the card');
  // Never below 8K just for the card: 14B (9 GB) on a 12 GB card can't fit 8K, so RAM decides
  const kv14 = mp.kvBytesPerToken(mp.architecture(qwen14b), 14.8);
  assert.strictEqual(mp.chooseNumCtx({ sizeBytes: 9 * GB, kvPerToken: kv14, maxContext: 32768, totalMemory: 32 * GB, vramBytes: 12 * GB, override: '' }), 16384);
  // A model too big for the card runs partly on the CPU anyway: RAM decides, as before
  const kv7 = mp.kvBytesPerToken(mp.architecture(qwen7b), 7.6);
  assert.strictEqual(mp.chooseNumCtx({ sizeBytes: 4.7 * GB, kvPerToken: kv7, maxContext: 32768, totalMemory: 16 * GB, vramBytes: 6 * GB, override: '' }), 16384,
    '7B on a 6 GB card (doesn\'t fit): unchanged');
  // On the card the cache is in the card's memory: little RAM doesn't shrink it
  assert.strictEqual(mp.chooseNumCtx({ sizeBytes: 1.9 * GB, kvPerToken: kv3b, maxContext: 32768, totalMemory: 4 * GB, vramBytes: 24 * GB, override: '' }), 16384);
  // 14B in 16 GB RAM got less than 16K (test above); on a 16 GB card it all fits
  const p = mp.buildProfile(qwen14b, 9 * GB, { totalMemory: 16 * GB, vramBytes: 16 * GB, override: '', assistOverride: '' });
  assert.strictEqual(p.numCtx, 16384, 'buildProfile passes the card\'s memory on');
});


test('compact chat memory (8-bit cache): read from Ollama\'s log, halves the cache, more fits', () => {
  const cfg = require(path.join(ROOT, 'src/main/ollama/ollama-config'));
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'athar-ollama-log-'));
  const log = (env) => { const f = path.join(dir, `${Math.random()}.log`); fs.writeFileSync(f, `time=x level=INFO source=routes.go:2484 msg="server config" env="map[OLLAMA_HOST:http://127.0.0.1:11434 ${env} OLLAMA_LLM_LIBRARY: OLLAMA_ORIGINS:[http://localhost]]"\nmore lines\n`); return f; };
  assert.strictEqual(cfg.currentCacheType(log('OLLAMA_KV_CACHE_TYPE:')), 'f16', 'not set: full size');
  assert.strictEqual(cfg.currentCacheType(log('OLLAMA_KV_CACHE_TYPE:q8_0')), 'q8_0');
  assert.strictEqual(cfg.currentCacheType(path.join(dir, 'missing.log')), null, 'no log: unknown');

  // Context sizing: qwen3:4b-like on a 6 GB card gets 8K with the full cache, 16K with the compact one
  const kv4 = mp.kvBytesPerToken({ layers: 36, kvHeads: 8, keyLength: 128 }, 4);
  const kv4c = mp.kvBytesPerToken({ layers: 36, kvHeads: 8, keyLength: 128 }, 4, 'q8_0');
  assert(Math.abs(kv4c / kv4 - 34 / 64) < 1e-9, '8-bit cache: 34 bytes per 32 values');
  const ctx = (kv) => mp.chooseNumCtx({ sizeBytes: 2.33 * GB, kvPerToken: kv, maxContext: 40960, totalMemory: 16 * GB, vramBytes: 6 * GB, override: '' });
  assert.strictEqual(ctx(kv4), 8192);
  assert.strictEqual(ctx(kv4c), 16384);
});

done();
