// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test, done, ROOT } = require('./helpers');

const catalog = new Function(`${fs.readFileSync(path.join(ROOT, 'src/renderer/model-catalog.js'), 'utf8')}; return MODEL_CATALOG;`)();
const chat = fs.readFileSync(path.join(ROOT, 'src/renderer/chat.js'), 'utf8');
const { parseAdapters } = require(path.join(ROOT, 'src/main/hardware'));
const byName = (n) => catalog.find((m) => m.name === n || (m.aliases || []).includes(n));

test('the whole Ollama library: hundreds of models, every size, each with what it needs', () => {
  assert(catalog.length >= 300, `only ${catalog.length} models`);
  assert.strictEqual(new Set(catalog.map((m) => m.name)).size, catalog.length, 'no duplicates');
  for (const m of catalog) {
    assert(m.name && m.label && m.desc, `${m.name}: name, label and description`);
    assert(m.sizeBytes > 1e7, `${m.name}: download size`);
    assert(m.vram > 0 && m.ram > 0 && m.ramMin > 0 && m.ramMin <= m.ram, `${m.name}: requirements ${m.vram}/${m.ram}/${m.ramMin}`);
    assert(m.vramMin > 2.3 && m.vramMin <= m.vram, `${m.name}: card at 8K ${m.vramMin} vs 16K ${m.vram}`);
    assert(m.ram * 0.75 * 1024 ** 3 > m.sizeBytes * 0.9, `${m.name}: RAM covers the model`);
    assert(typeof m.tools === 'boolean' && typeof m.vision === 'boolean' && typeof m.thinking === 'boolean', m.name);
  }
  for (let i = 1; i < catalog.length; i++) assert(catalog[i].sizeBytes >= catalog[i - 1].sizeBytes, 'smallest first');
  // Every size of a big family
  assert.deepStrictEqual(catalog.filter((m) => m.family === 'qwen3').map((m) => m.name),
    ['qwen3:0.6b', 'qwen3:1.7b', 'qwen3:4b', 'qwen3:8b', 'qwen3:14b', 'qwen3:30b', 'qwen3:32b', 'qwen3:235b']);
});

test('requirements match the architecture (known models)', () => {
  // qwen2.5:7b: 4.7 GB file, 28 layers × 4 KV heads. Ollama's own report on a 6 GB card:
  // 4.7 GB needed at 8K against 4 GB it would use, so it takes a ~7 GB card
  const q = byName('qwen2.5:7b');
  assert(q.vramMin >= 6.8 && q.vramMin <= 7.4, `qwen2.5:7b card at 8K ${q.vramMin}`);
  assert(q.vram >= 7.2 && q.vram <= 7.9, `qwen2.5:7b card at 16K ${q.vram}`);
  // qwen3:8b caches 2.5× more per token than qwen2.5:7b: more memory for the same size class
  assert(byName('qwen3:8b').vram > q.vram + 1.5);
  // A mixture of experts still needs memory for all its experts
  const moe = byName('qwen3:30b');
  assert(moe.experts && moe.vram > 18, `qwen3:30b ${JSON.stringify(moe.experts)} ${moe.vram}`);
  assert(byName('deepseek-r1:671b').ram > 400);
});

test('capabilities come from the models themselves', () => {
  assert(byName('qwen2.5:7b').tools && !byName('qwen2.5:7b').vision);
  assert(byName('qwen3:8b').thinking);
  assert(byName('qwen2.5vl:7b').vision && byName('llama3.2-vision:11b').vision && byName('gemma3:4b').vision);
  assert(!byName('gemma3:1b').vision, 'the 1B Gemma 3 is text only');
  assert(!byName('gemma3:4b').tools, 'Gemma 3 has no tool calling in Ollama');
});

test('a family name alone is its default size ("mistral" = mistral:7b)', () => {
  assert.strictEqual(byName('mistral').name, 'mistral:7b');
  assert.strictEqual(byName('phi4-mini').name, 'phi4-mini:3.8b');
  assert.strictEqual(byName('qwen2.5').name, 'qwen2.5:7b');
});

test('the default and every recommended model are in the catalog, with tools', () => {
  const order = JSON.parse(chat.match(/const RECOMMENDED_ORDER = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  const def = chat.match(/const CHAT_MODEL\s*=\s*'([^']+)'/)[1];
  for (const n of [def, ...order]) assert(byName(n) && byName(n).tools, `${n} missing or without tools`);
});

test('how a model runs on a computer: on the card, mostly on it, or on the processor', () => {
  // The window's own code, from chat.js
  const block = chat.slice(chat.indexOf('const CARD_FIXED_GB'), chat.indexOf('const FIT_SHORT'));
  const fitOn = (hardware) => new Function('hardware', `${block}; return { modelFit, runsFast, FIT_LEVELS };`)(hardware);
  // The colour scale people see: every fit belongs to exactly one level, best first
  const levels = fitOn(null).FIT_LEVELS;
  assert.deepStrictEqual(levels.map((l) => l.name), ['Fast', 'Good', 'Slow', 'Barely fits', 'Too big']);
  const fits = levels.flatMap((l) => l.fits);
  assert.deepStrictEqual([...fits].sort(), ['gpu', 'gpu8', 'mostly', 'no', 'ram', 'tight']);
  const order = JSON.parse(chat.match(/const RECOMMENDED_ORDER = (\[[^\]]+\])/)[1].replace(/'/g, '"'));

  // A laptop with a 6 GB card and 16 GB RAM (measured: qwen2.5:7b 76% on the card, 16–22 words/s)
  const laptop = fitOn({ ramGB: 16, gpu: { name: 'Laptop GPU', vramGB: 6 } });
  const on = (name) => laptop.modelFit(byName(name));
  assert.strictEqual(on('qwen3:4b'), 'gpu8', 'all of it on the card with 8K');
  assert.strictEqual(on('qwen2.5:7b'), 'mostly');
  assert.strictEqual(on('qwen3:8b'), 'ram', 'only ~60% would fit on the card');
  assert.strictEqual(on('gpt-oss:20b'), 'ram', 'the card holds part of it, so it fits in 16 GB of RAM');
  assert.strictEqual(on('qwen3:30b'), 'no');
  assert.strictEqual(order.find((n) => laptop.runsFast(on(n))), 'qwen2.5:7b', 'recommended: the strongest that runs fast');

  // A 24 GB card holds a 14B model and the search model
  assert.strictEqual(fitOn({ ramGB: 32, gpu: { name: 'RTX 4090', vramGB: 24 } }).modelFit(byName('qwen3:14b')), 'gpu');
  // No graphics card: RAM decides
  const cpu = fitOn({ ramGB: 16, gpu: null });
  assert.strictEqual(cpu.modelFit(byName('qwen2.5:7b')), 'ram');
  assert.strictEqual(cpu.modelFit(byName('qwen3:14b')), 'tight');
});

test('graphics cards from the Windows registry: dedicated memory only', () => {
  const lines = [
    'Intel(R) Iris(R) Xe Graphics||0',
    'NVIDIA GeForce RTX 3060 Laptop GPU|6439305216|4293918720',
    'Microsoft Basic Display Adapter||0',
    'AMD Radeon RX 580||4294967295',
    'NVIDIA GeForce GT 710||1073741824'
  ].join('\r\n');
  assert.deepStrictEqual(parseAdapters(lines), [
    { name: 'NVIDIA GeForce RTX 3060 Laptop GPU', vramGB: 6 },
    { name: 'AMD Radeon RX 580', vramGB: 4 },
    { name: 'NVIDIA GeForce GT 710', vramGB: 1 }
  ]);
  assert.deepStrictEqual(parseAdapters(''), []);
});


test('with Ollama\'s compact chat memory, models need less and some move up a colour', () => {
  const block = chat.slice(chat.indexOf('const CARD_FIXED_GB'), chat.indexOf('const FIT_SHORT'));
  const on = (hardware) => new Function('hardware', `${block}; return { modelFit, requirementsFor };`)(hardware);
  const full = on({ ramGB: 16, gpu: { name: 'Laptop GPU', vramGB: 6 }, kvCache: 'f16' });
  const compact = on({ ramGB: 16, gpu: { name: 'Laptop GPU', vramGB: 6 }, kvCache: 'q8_0' });
  const q4 = byName('qwen3:4b');
  assert.strictEqual(full.modelFit(q4), 'gpu8');
  assert.strictEqual(compact.modelFit(q4), 'gpu', 'qwen3:4b: fully on the card at 16K');
  const need = compact.requirementsFor(q4);
  assert(need.vram < q4.vram && need.ram < q4.ram && need.ramMin <= q4.ramMin, JSON.stringify(need));
  // qwen2.5:7b stays Good (measured: 23–25 of its 29 layers on the card with the compact cache)
  assert.strictEqual(compact.modelFit(byName('qwen2.5:7b')), 'mostly');
  // Unknown cache (no log): the catalog's own figures
  assert.deepStrictEqual(on({ ramGB: 16, gpu: null }).requirementsFor(q4), { vram: q4.vram, vramMin: q4.vramMin, ram: q4.ram, ramMin: q4.ramMin });
});


test('Apple Silicon Macs: the GPU uses the Mac\'s own memory, so models run fast there (not "on the processor")', () => {
  const { appleSiliconGpu } = require(path.join(ROOT, 'src/main/hardware'));
  const GiB = 1024 ** 3;
  assert.deepStrictEqual(appleSiliconGpu({ platform: 'darwin', cpuModel: 'Apple M2', totalBytes: 16 * GiB }), { name: 'Apple M2', vramGB: 10.7, shared: true });
  assert.strictEqual(appleSiliconGpu({ platform: 'darwin', cpuModel: 'Apple M3 Max', totalBytes: 64 * GiB }).vramGB, 48, 'over 36 GB: 3/4');
  assert.strictEqual(appleSiliconGpu({ platform: 'darwin', cpuModel: 'Intel(R) Core(TM) i7-9750H', totalBytes: 16 * GiB }), null, 'Intel Mac: no');
  assert.strictEqual(appleSiliconGpu({ platform: 'win32', cpuModel: 'Apple M2', totalBytes: 16 * GiB }), null);

  const block = chat.slice(chat.indexOf('const CARD_FIXED_GB'), chat.indexOf('const FIT_SHORT'));
  const mac = (ramGB) => new Function('hardware', `${block}; return { modelFit, fitText };`)({ ramGB, gpu: appleSiliconGpu({ platform: 'darwin', cpuModel: 'Apple M2', totalBytes: ramGB * GiB }) });
  const m16 = mac(16);
  assert.strictEqual(m16.modelFit(byName('qwen2.5:7b')), 'gpu', 'a 16 GB Mac runs a 7B model on its GPU');
  assert(/your Mac's graphics/.test(m16.fitText('gpu')), m16.fitText('gpu'));
  assert.strictEqual(mac(64).modelFit(byName('qwen3:30b')), 'gpu', 'a 64 GB Mac runs the 30B mixture of experts on its GPU');
  // The GPU's share doesn't free the Mac's memory: a model too big for it is judged on memory alone
  assert.notStrictEqual(m16.modelFit(byName('qwen3:32b')), 'mostly');
});


test('the window, the catalog script and the main process use the same graphics-card rules', () => {
  const mp = require(path.join(ROOT, 'src/main/ollama/model-profile'));
  const GiB = 1024 ** 3;
  const script = fs.readFileSync(path.join(ROOT, 'scripts/update-model-catalog.js'), 'utf8');
  const num = (src, name) => {
    const m = new RegExp(`const ${name}\\s*=\\s*([^;\\n]+)`).exec(src);
    assert(m, `${name} not found`);
    return new Function(`const GiB = ${GiB}; return ${m[1].replace(/\/\/.*$/, '')};`)();
  };
  const close = (a, b, what) => assert(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
  // Window (chat.js)
  close(num(chat, 'CARD_FIXED_GB'), (mp.CARD_FIXED_BYTES + mp.COMPUTE_BYTES) / GiB, 'chat.js CARD_FIXED_GB');
  close(num(chat, 'SHARED_CARD_GB'), mp.SHARED_CARD_GB, 'chat.js SHARED_CARD_GB');
  close(num(chat, 'SEARCH_MODEL_CARD_GB'), mp.SEARCH_MODEL_CARD_BYTES / GiB, 'chat.js SEARCH_MODEL_CARD_GB');
  assert.deepStrictEqual(num(chat, 'CACHE_SCALE'), mp.CACHE_SCALE, 'chat.js CACHE_SCALE');
  // Catalog script
  close(num(script, 'CARD_EXTRA'), (mp.CARD_FIXED_BYTES + mp.COMPUTE_BYTES), 'update-model-catalog.js CARD_EXTRA');
  close(num(script, 'CTX_CARD_MIN'), mp.GPU_MIN_CTX, 'update-model-catalog.js CTX_CARD_MIN');
});

done();
