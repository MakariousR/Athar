// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// Web citations: each page gets one number for the whole answer, so [5] in the answer is a link to one page.
const path = require('path');
const assert = require('assert');
const { test, done, stubElectron, ROOT } = require('./helpers');

stubElectron();

// Searches and page reads, without the internet (stubbed before the client loads them)
const webPath = require.resolve(path.join(ROOT, 'src/main/tools/web-search'));
const real = require(webPath);
const page = (n, title, url, tags = '') => `--- [${n}] ${title}${tags ? ` (${tags})` : ''} ---\nURL: ${url}\nText of ${title}.\n`;
const RESULTS = {
  'richest person': `=== WEB RESEARCH RESULTS FOR: "richest person" ===\n(2 pages)\n\n` +
    page(1, 'Bloomberg Billionaires Index', 'https://www.bloomberg.com/billionaires/', 'bloomberg.com · trusted source') +
    page(2, "Forbes Real-Time Billionaires", 'https://www.forbes.com/real-time-billionaires/', 'forbes.com · trusted source'),
  'musk net worth': `=== WEB RESEARCH RESULTS FOR: "musk net worth" ===\n(2 pages)\n\n` +
    page(1, 'Reuters: Musk wealth', 'https://www.reuters.com/musk', 'reuters.com') +
    page(2, "Forbes Real-Time Billionaires", 'https://www.forbes.com/real-time-billionaires/', 'forbes.com')
};
require.cache[webPath] = {
  loaded: true,
  exports: {
    ...real,
    searchWebTool: async (query) => RESULTS[query],
    fetchPageTool: async (url) => `Page: SpaceX valuation (updated 2026-11-30)\nURL: ${url}\n\nSpaceX is valued at…`
  }
};

const client = require(path.join(ROOT, 'src/main/ollama/ollama-client'));
const { executeTool } = client._internals;

test('pages are numbered across the whole answer; a page seen again keeps its number', async () => {
  const statuses = [];
  const turn = { webAllowed: true, knownUrls: new Set(), signal: null };
  const run = (name, args) => executeTool(name, args, (s) => statuses.push(s), null, async () => true, null, null, null, turn);

  const first = await run('web_search', { query: 'richest person' });
  assert(/--- \[1\] Bloomberg Billionaires Index \(bloomberg\.com · trusted source\) ---/.test(first), first);
  assert(/--- \[2\] Forbes Real-Time Billionaires/.test(first));

  const second = await run('web_search', { query: 'musk net worth' });
  assert(/--- \[3\] Reuters: Musk wealth/.test(second), 'the second search continues at [3], not [1]');
  assert(/--- \[2\] Forbes Real-Time Billionaires/.test(second), 'the same page keeps [2]');

  const read = await run('fetch_web_page', { url: 'https://www.reuters.com/musk' });
  assert(/^\[Web source \[3\]: cite this page as \[3\]\]/.test(read), 'a page read from the results keeps its number');
  const other = await run('fetch_web_page', { url: 'https://example.com/spacex' });
  assert(/^\[Web source \[4\]/.test(other), 'a new page gets the next number');

  const last = statuses.filter((s) => s && s.type === 'web-sources').pop();
  assert.deepStrictEqual(last.sources.map((s) => [s.n, s.title, s.url]), [
    [1, 'Bloomberg Billionaires Index', 'https://www.bloomberg.com/billionaires/'],
    [2, 'Forbes Real-Time Billionaires', 'https://www.forbes.com/real-time-billionaires/'],
    [3, 'Reuters: Musk wealth', 'https://www.reuters.com/musk'],
    [4, 'SpaceX valuation', 'https://example.com/spacex']
  ], 'the list the window gets: titles without the tags');
});

test('the numbered sources are saved with the answer (web addresses only)', () => {
  const store = require(path.join(ROOT, 'src/main/store/chat-store'));
  const session = store.createSession();
  store.appendMessage(session.id, 'assistant', 'Elon Musk [1, 2].', [], [], {
    webSources: [
      { n: 1, title: 'Bloomberg', url: 'https://www.bloomberg.com/billionaires/' },
      { n: 2, title: 'Forbes', url: 'https://www.forbes.com/' },
      { n: 3, title: 'Bad', url: 'javascript:alert(1)' }
    ]
  });
  const saved = store.getSession(session.id).messages.pop();
  assert.deepStrictEqual(saved.webSources.map((s) => s.n), [1, 2], 'a non-web address is dropped');
});

done();
