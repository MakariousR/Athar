// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// Maths in answers: LaTeX found outside code, rendered with the bundled KaTeX.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test, done, ROOT } = require('./helpers');

const chat = fs.readFileSync(path.join(ROOT, 'src/renderer/chat.js'), 'utf8');
const block = chat.slice(chat.indexOf('// ==== Maths'), chat.indexOf('function renderMarkdown'));
const katex = require(path.join(ROOT, 'src/renderer/vendor/katex/katex.min.js'));
const { marked } = require(path.join(ROOT, 'src/renderer/marked.umd.js'));
// The window's own code, with its globals: window.katex, and document for the fallback
const fakeDocument = { createElement: () => ({ set textContent(t) { this.t = t; }, get outerHTML() { return `<code>${this.t}</code>`; } }) };
const math = new Function('window', 'document', `${block}; return { extractMath, renderMath, restoreMath };`)({ katex }, fakeDocument);
const render = (text) => { const { text: t, maths } = math.extractMath(text); return math.restoreMath(marked.parse(t, { breaks: true, gfm: true }), maths); };

test('the way local models write maths: \\( … \\) inline, \\[ … \\] on its own line', () => {
  const answer = 'Solve \\(2x^2 - 3x - 5 = 0\\):\n\\[ x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} \\]\n- \\(a = 2\\)';
  const { maths } = math.extractMath(answer);
  assert.deepStrictEqual(maths.map((m) => [m.tex, m.display]), [
    ['x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', true], ['2x^2 - 3x - 5 = 0', false], ['a = 2', false]
  ]);
  const html = render(answer);
  assert(!/ATHARMATH/.test(html), 'every formula put back');
  assert((html.match(/class="katex"/g) || []).length === 3, 'three formulas rendered');
  assert(/katex-display/.test(html), 'the \\[ \\] one is on its own line');
  assert(!/\(2x\^2/.test(html), 'no raw LaTeX left (Markdown used to eat the backslashes)');
});

test('formulas on lines of their own don\'t get extra line breaks (big gaps between steps)', () => {
  const html = render('Steps:\n\\[ \\Delta = b^2 - 4ac \\]\n\\[ \\Delta = 49 \\]\nso \\(x\\) is\nfound');
  assert(!/<br>\s*<span class="katex-display">|katex-display">[\s\S]*?<\/span>\s*<br>\s*<span class="katex-display/.test(html), html);
  assert.strictEqual((html.match(/katex-display/g) || []).length, 2);
  assert(/<br>\s*found/.test(html), 'a line break next to text (and inline maths) stays');
});

test('$ … $ and $$ … $$ work too; prices stay text', () => {
  assert.strictEqual(math.extractMath('Energy is $E = mc^2$.').maths[0].tex, 'E = mc^2');
  assert.strictEqual(math.extractMath('$$\\int_0^1 x\\,dx$$').maths[0].display, true);
  for (const s of ['It costs $5 and $10.', 'between $10-$20 a month', 'Only $5.', 'a \\$5 fee and \\$6']) {
    assert.strictEqual(math.extractMath(s).maths.length, 0, s);
  }
});

test('code is left alone', () => {
  const s = 'Run `echo $HOME` and:\n```js\nconst re = /\\(x\\)/; const price = "$5 and $x$";\n```\nThen \\(y\\).';
  const { text, maths } = math.extractMath(s);
  assert.deepStrictEqual(maths.map((m) => m.tex), ['y']);
  assert(text.includes('`echo $HOME`') && text.includes('"$5 and $x$"') && text.includes('/\\(x\\)/'));
});

test('a formula KaTeX can\'t read is shown as written, not as an error', () => {
  const html = math.renderMath({ tex: '\\frac{1}{', display: false });
  assert.strictEqual(html, '<code>\\( \\frac{1}{ \\)</code>');
});

done();
