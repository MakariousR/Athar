// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Wrapped: the user's year with AI as a short story of cards, and one image
 * to share. The numbers come from the main process (main/memory/wrapped.js);
 * this file only draws them. Loaded after chat.js and uses its helpers
 * (escapeHtml, SOURCE_LABELS, SOURCE_COLORS, openMemoryThread, openSettingsModal).
 */
(() => {
  const modal = document.getElementById('wrappedModal');
  const cardEl = document.getElementById('wrappedCard');
  const dotsEl = document.getElementById('wrappedDots');
  const yearSelect = document.getElementById('wrappedYear');
  const prevBtn = document.getElementById('wrappedPrev');
  const nextBtn = document.getElementById('wrappedNext');

  let data = null;
  let index = 0;
  let cards = [];
  let showTopicsOnImage = true;

  const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmt = (n) => Math.round(n).toLocaleString();
  const plural = (n, word, many = `${word}s`) => `${fmt(n)} ${n === 1 ? word : many}`;
  const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
  const dateLabel = (d) => new Date(`${d}T12:00:00`).toLocaleDateString([], { month: 'long', day: 'numeric' });
  const sourceColor = (s) => SOURCE_COLORS[s] || SOURCE_COLORS.unknown;
  const sourceName = (s, fallback) => (s === 'app' ? 'Athar' : SOURCE_LABELS[s] || fallback || s);

  function novelsText(n) {
    if (n >= 1.5) return `about ${fmt(n)} novels`;
    if (n >= 0.75) return 'about a novel';
    if (n >= 0.2) return `about ${Math.round(n * 10) / 10 >= 0.5 ? 'half' : 'a quarter'} of a novel`;
    return null;
  }

  // ─── Bar charts (one series: one hue, the busiest bar emphasised) ─────────

  let tooltip = null;
  function showTip(e, text) {
    if (!tooltip) {
      tooltip = document.createElement('div');
      tooltip.className = 'wrapped-tooltip';
      modal.appendChild(tooltip);
    }
    tooltip.textContent = text;
    tooltip.classList.remove('hidden');
    const r = e.currentTarget.getBoundingClientRect();
    const t = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(window.innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
    tooltip.style.top = `${r.top - t.height - 8}px`;
  }
  const hideTip = () => tooltip && tooltip.classList.add('hidden');

  /** @param {number[]} values @param {(i:number)=>string} label  axis label ('' for none) @param {(i:number,v:number)=>string} tip */
  function barChart(values, { label, tip, ariaLabel }) {
    const max = Math.max(1, ...values);
    const peak = values.indexOf(Math.max(...values));
    const wrap = document.createElement('div');
    wrap.className = 'wrapped-chart';
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', ariaLabel);
    const bars = document.createElement('div');
    bars.className = 'wrapped-bars';
    const axis = document.createElement('div');
    axis.className = 'wrapped-axis';
    values.forEach((v, i) => {
      const hit = document.createElement('div');
      hit.className = 'wrapped-bar-hit';
      const bar = document.createElement('div');
      bar.className = `wrapped-bar${i === peak && v > 0 ? ' peak' : ''}`;
      bar.style.height = v ? `${Math.max(3, (v / max) * 100)}%` : '0';
      hit.appendChild(bar);
      hit.addEventListener('mouseenter', (e) => showTip(e, tip(i, v)));
      hit.addEventListener('mouseleave', hideTip);
      bars.appendChild(hit);
      const l = document.createElement('span');
      l.textContent = label(i);
      axis.appendChild(l);
    });
    wrap.append(bars, axis);
    return wrap;
  }

  // ─── Cards ────────────────────────────────────────────────────────────────

  function card(kicker, html) {
    const el = document.createElement('div');
    el.className = 'wrapped-card-inner';
    el.innerHTML = `<div class="wrapped-kicker">${escapeHtml(kicker)}</div>${html}`;
    return el;
  }

  function introCard(d) {
    const assistants = d.sources.length;
    const change = d.previousYear
      ? `<div class="wrapped-chip">${d.previousYear.change >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(d.previousYear.change * 100))}% vs ${d.previousYear.year}</div>`
      : '';
    return card(`Your ${d.year} with AI${d.inProgress ? ', so far' : ''}`, `
      <div class="wrapped-hero">${fmt(d.conversations)}</div>
      <div class="wrapped-hero-label">conversation${d.conversations === 1 ? '' : 's'}</div>
      <p class="wrapped-line">${plural(d.messages, 'message')} with ${assistants === 1 ? escapeHtml(sourceName(d.sources[0].source, d.sources[0].name)) : `${assistants} assistants`}.</p>
      ${change}`);
  }

  function rhythmCard(d) {
    const el = card('Your rhythm', `
      <div class="wrapped-stats">
        <div><span class="wrapped-stat">${fmt(d.activeDays)}</span><span class="wrapped-stat-label">days you asked something</span></div>
        <div><span class="wrapped-stat">${fmt(d.streak.days)}</span><span class="wrapped-stat-label">day${d.streak.days === 1 ? '' : 's'} in a row, your longest streak</span></div>
      </div>
      <p class="wrapped-line">Your busiest month was <strong>${escapeHtml(d.busiestMonth.name)}</strong>, with ${plural(d.busiestMonth.conversations, 'conversation')}.</p>`);
    el.appendChild(barChart(d.months, {
      label: (i) => MONTH_SHORT[i][0],
      tip: (i, v) => `${MONTH_SHORT[i]} · ${plural(v, 'conversation')}`,
      ariaLabel: `Conversations per month: ${d.months.map((v, i) => `${MONTH_SHORT[i]} ${v}`).join(', ')}`
    }));
    if (d.busiestDay) {
      el.insertAdjacentHTML('beforeend', `<p class="wrapped-note">Biggest day: ${escapeHtml(dateLabel(d.busiestDay.date))}, ${plural(d.busiestDay.messages, 'message')} from you.</p>`);
    }
    return el;
  }

  function clockCard(d) {
    if (!d.persona) return null;
    const el = card('When you ask', `
      <div class="wrapped-persona">${escapeHtml(d.persona.name)}</div>
      <p class="wrapped-line">${escapeHtml(d.persona.line)} You were busiest around <strong>${escapeHtml(hourLabel(d.peakHour))}</strong>${d.busiestWeekday ? `, and on <strong>${escapeHtml(d.busiestWeekday.name)}s</strong>` : ''}.</p>`);
    el.appendChild(barChart(d.hours, {
      label: (h) => (h % 6 === 0 ? hourLabel(h) : ''),
      tip: (h, v) => `${hourLabel(h)} · ${plural(v, 'message')}`,
      ariaLabel: `Your messages by hour of day, busiest at ${hourLabel(d.peakHour)}`
    }));
    return el;
  }

  function topicsCard(d) {
    if (!d.topics.length) return null;
    const max = d.topics[0].count;
    const rows = d.topics.map((t, i) => `
      <li>
        <span class="wrapped-rank">${i + 1}</span>
        <span class="wrapped-topic" dir="auto">${escapeHtml(t.topic)}</span>
        <span class="wrapped-topic-bar"><span style="width:${Math.max(6, (t.count / max) * 100)}%"></span></span>
        <span class="wrapped-topic-count">${fmt(t.count)}</span>
      </li>`).join('');
    const per = d.sources.filter((s) => s.topic);
    const perLine = per.length >= 2
      ? `<p class="wrapped-line">${per.slice(0, 3).map((s) => `${escapeHtml(sourceName(s.source, s.name))} for <strong dir="auto">${escapeHtml(s.topic)}</strong>`).join(', ')}.</p>`
      : '';
    return card('What you talked about', `<ol class="wrapped-topics">${rows}</ol>${perLine}
      <p class="wrapped-note">From your conversation titles; the number is how many conversations each came up in.</p>`);
  }

  function sourcesCard(d) {
    if (d.sources.length < 2) return null;
    const rows = d.sources.map((s) => `
      <div class="wrapped-source">
        <span class="wrapped-source-name"><span class="wrapped-swatch" style="background:${sourceColor(s.source)}"></span>${escapeHtml(sourceName(s.source, s.name))}</span>
        <span class="wrapped-source-bar"><span style="width:${Math.max(2, s.share * 100)}%;background:${sourceColor(s.source)}"></span></span>
        <span class="wrapped-source-count">${Math.round(s.share * 100)}%</span>
      </div>`).join('');
    const top = d.sources[0];
    return card('Your assistants', `
      <p class="wrapped-line"><strong>${escapeHtml(sourceName(top.source, top.name))}</strong> was your go-to, with ${plural(top.count, 'conversation')}.</p>
      <div class="wrapped-sources">${rows}</div>`);
  }

  function wordsCard(d) {
    const yours = novelsText(d.novels.yours);
    const ai = novelsText(d.novels.ai);
    return card('Words', `
      <div class="wrapped-stats">
        <div><span class="wrapped-stat">${fmt(d.yourWords)}</span><span class="wrapped-stat-label">words you wrote${yours ? `, ${escapeHtml(yours)}` : ''}</span></div>
        <div><span class="wrapped-stat">${fmt(d.aiWords)}</span><span class="wrapped-stat-label">words AI wrote back${ai ? `, ${escapeHtml(ai)}` : ''}</span></div>
      </div>
      <p class="wrapped-line">For every word you typed, you got <strong>${d.yourWords ? fmt(d.aiWords / d.yourWords) : '0'}</strong> back.</p>`);
  }

  function highlightsCard(d) {
    const item = (label, t) => t ? `
      <button class="wrapped-highlight" type="button" data-thread="${escapeHtml(t.id)}">
        <span class="wrapped-highlight-label">${escapeHtml(label)}</span>
        <span class="wrapped-highlight-title" dir="auto">${escapeHtml(t.title)}</span>
        <span class="wrapped-highlight-meta">${escapeHtml(sourceName(t.source, t.sourceName))} · ${escapeHtml(dateLabel(t.date))} · ${plural(t.messages, 'message')}</span>
      </button>` : '';
    const el = card('Highlights', `
      ${item('Your longest conversation', d.longest)}
      ${d.first && d.longest && d.first.id !== d.longest.id ? item(`Where your ${d.year} started`, d.first) : ''}
      <p class="wrapped-note">Click one to open it in Memory.</p>`);
    el.querySelectorAll('[data-thread]').forEach((b) => b.addEventListener('click', () => {
      closeWrapped();
      openMemoryThread(b.dataset.thread);
    }));
    return el;
  }

  function shareCard(d) {
    const el = card('Share it', `
      <div class="wrapped-share">
        <canvas id="wrappedCanvas" class="wrapped-canvas" width="1080" height="1350" aria-label="Your Wrapped image"></canvas>
        <div class="wrapped-share-side">
          <p class="wrapped-line">One image with your year in numbers. It's made here; nothing is uploaded.</p>
          <label class="wrapped-check"><input id="wrappedTopicsToggle" type="checkbox" ${showTopicsOnImage ? 'checked' : ''}/> Show my top topics</label>
          <div class="wrapped-share-actions">
            <button id="wrappedSaveBtn" class="primary-btn" type="button">Save image</button>
            <button id="wrappedCopyBtn" class="secondary-btn" type="button">Copy</button>
          </div>
          <p id="wrappedShareNote" class="wrapped-note"></p>
        </div>
      </div>`);
    const canvas = el.querySelector('canvas');
    const note = el.querySelector('#wrappedShareNote');
    drawShareImage(canvas, d);
    el.querySelector('#wrappedTopicsToggle').addEventListener('change', (e) => {
      showTopicsOnImage = e.target.checked;
      drawShareImage(canvas, d);
    });
    el.querySelector('#wrappedSaveBtn').addEventListener('click', async () => {
      const res = await window.api.wrappedSaveImage(canvas.toDataURL('image/png'), d.year);
      if (res.canceled) return;
      note.innerHTML = res.success
        ? `Saved. <button class="text-btn" type="button">Show in folder</button>`
        : escapeHtml(`Couldn't save: ${res.error}`);
      const show = note.querySelector('button');
      if (show) show.addEventListener('click', () => window.api.wrappedShowFile(res.filePath));
    });
    el.querySelector('#wrappedCopyBtn').addEventListener('click', async () => {
      const res = await window.api.wrappedCopyImage(canvas.toDataURL('image/png'));
      note.textContent = res.success ? 'Copied. Paste it anywhere.' : `Couldn't copy: ${res.error}`;
    });
    return el;
  }

  // ─── The share image (drawn, so it looks the same everywhere) ─────────────

  function fitText(ctx, text, maxWidth, size, weight = 700) {
    let s = size;
    do { ctx.font = `${weight} ${s}px "Segoe UI", Inter, system-ui, sans-serif`; s -= 2; } while (ctx.measureText(text).width > maxWidth && s > 12);
    return text;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function drawShareImage(canvas, d) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const PAD = 84;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#07090e';
    ctx.fillRect(0, 0, W, H);
    const glow = (x, y, r, color) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(7,9,14,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    };
    glow(W * 0.85, 120, 620, 'rgba(0,162,255,0.35)');
    glow(80, H * 0.55, 560, 'rgba(171,104,255,0.22)');
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    // Header
    ctx.fillStyle = '#7c88a0';
    ctx.font = '600 30px "Segoe UI", Inter, system-ui, sans-serif';
    ctx.fillText('ATHAR WRAPPED', PAD, PAD + 20);
    ctx.textAlign = 'right';
    ctx.font = '500 34px "Segoe UI", "Noto Naskh Arabic", system-ui, sans-serif';
    ctx.fillText('أثر', W - PAD, PAD + 22);
    ctx.textAlign = 'left';
    // Fixed rows (1080 × 1350), so nothing can run into the next block
    const BAR_TOP = 1080;
    ctx.fillStyle = '#f0f4fc';
    ctx.font = '800 104px "Segoe UI", Inter, system-ui, sans-serif';
    ctx.fillText(String(d.year), PAD - 4, 210);

    // The headline number
    ctx.fillStyle = '#00a2ff';
    fitText(ctx, fmt(d.conversations), W - PAD * 2, 170, 800);
    ctx.fillText(fmt(d.conversations), PAD - 8, 400);
    ctx.fillStyle = '#f0f4fc';
    ctx.font = '600 40px "Segoe UI", Inter, system-ui, sans-serif';
    ctx.fillText(`conversation${d.conversations === 1 ? '' : 's'} with AI${d.inProgress ? ' so far' : ''}`, PAD, 460);

    // Four numbers
    const stats = [
      [fmt(d.messages), 'messages'],
      [fmt(d.activeDays), 'active days'],
      [fmt(d.streak.days), 'day streak'],
      [fmt(d.yourWords), 'words you wrote']
    ];
    const cellW = (W - PAD * 2 - 20) / 2;
    stats.forEach(([value, label], i) => {
      const x = PAD + (i % 2) * (cellW + 20);
      const top = 500 + Math.floor(i / 2) * 136;
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRect(ctx, x, top, cellW, 120, 22);
      ctx.fill();
      ctx.fillStyle = '#f0f4fc';
      fitText(ctx, value, cellW - 56, 54, 800);
      ctx.fillText(value, x + 28, top + 64);
      ctx.fillStyle = '#7c88a0';
      ctx.font = '500 27px "Segoe UI", Inter, system-ui, sans-serif';
      ctx.fillText(label, x + 28, top + 100);
    });
    let y = 812;

    // Persona
    if (d.persona) {
      ctx.fillStyle = '#7c88a0';
      ctx.font = '500 27px "Segoe UI", Inter, system-ui, sans-serif';
      ctx.fillText('You are a', PAD, y);
      ctx.fillStyle = '#f0f4fc';
      ctx.font = '800 52px "Segoe UI", Inter, system-ui, sans-serif';
      ctx.fillText(d.persona.name, PAD, y + 58);
      y += 92;
    }

    // Topics, as chips: as many rows as fit above the assistants bar
    if (showTopicsOnImage && d.topics.length) {
      ctx.font = '600 28px "Segoe UI", "Noto Naskh Arabic", Inter, system-ui, sans-serif';
      let x = PAD;
      let rowY = y;
      for (const t of d.topics) {
        const w = Math.min(W - PAD * 2, ctx.measureText(t.topic).width + 40);
        if (x + w > W - PAD) { x = PAD; rowY += 58; }
        if (rowY + 46 > BAR_TOP - 34) break;
        ctx.fillStyle = 'rgba(0,162,255,0.16)';
        roundRect(ctx, x, rowY, w, 46, 23);
        ctx.fill();
        ctx.fillStyle = '#cfe9ff';
        ctx.fillText(t.topic, x + 20, rowY + 32);
        x += w + 12;
      }
    }

    // Assistants, as one stacked bar with a legend
    const barTop = BAR_TOP;
    const barW = W - PAD * 2;
    let x = PAD;
    const gap = 4;
    const usable = barW - gap * Math.max(0, d.sources.length - 1);
    d.sources.forEach((s) => {
      const w = Math.max(6, s.share * usable);
      ctx.fillStyle = sourceColor(s.source);
      roundRect(ctx, x, barTop, Math.min(w, PAD + barW - x), 18, 9);
      ctx.fill();
      x += w + gap;
    });
    ctx.font = '500 26px "Segoe UI", Inter, system-ui, sans-serif';
    let lx = PAD;
    for (const s of d.sources.slice(0, 5)) {
      const text = `${sourceName(s.source, s.name)} ${Math.round(s.share * 100)}%`;
      const w = ctx.measureText(text).width;
      if (lx + w + 30 > W - PAD) break;
      ctx.fillStyle = sourceColor(s.source);
      ctx.beginPath();
      ctx.arc(lx + 8, barTop + 52, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c9d2e3';
      ctx.fillText(text, lx + 24, barTop + 61);
      lx += w + 56;
    }

    // Footer
    ctx.fillStyle = '#7c88a0';
    ctx.font = '500 26px "Segoe UI", Inter, system-ui, sans-serif';
    ctx.fillText('Made with Athar · one private memory for all your AI chats', PAD, H - PAD + 6);
    ctx.fillStyle = '#4d5870';
    ctx.font = '500 24px "Segoe UI", Inter, system-ui, sans-serif';
    ctx.fillText('github.com/MakariousR/Athar', PAD, H - PAD + 44);
  }

  // ─── Showing it ───────────────────────────────────────────────────────────

  function emptyCard() {
    const el = card('Athar Wrapped', `
      <div class="wrapped-persona">Nothing to wrap yet</div>
      <p class="wrapped-line">Import your ChatGPT, Claude or Gemini history, or turn on live sync for Claude Code and Codex, and your year with AI shows up here.</p>
      <div class="wrapped-share-actions">
        <button class="primary-btn" type="button" data-go="settings">Turn on live sync</button>
        <button class="secondary-btn" type="button" data-doc="export-guide">How do I export my chats?</button>
      </div>`);
    el.querySelector('[data-go="settings"]').addEventListener('click', () => { closeWrapped(); openSettingsModal(); });
    el.querySelector('[data-doc]').addEventListener('click', closeWrapped); // chat.js opens the guide
    return el;
  }

  function show(i) {
    index = Math.max(0, Math.min(cards.length - 1, i));
    hideTip();
    cardEl.replaceChildren(cards[index]());
    cardEl.classList.remove('enter');
    void cardEl.offsetWidth; // restart the entrance animation
    cardEl.classList.add('enter');
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === cards.length - 1;
    dotsEl.querySelectorAll('button').forEach((b, k) => {
      b.classList.toggle('active', k === index);
      b.setAttribute('aria-selected', String(k === index));
    });
  }

  function build(d) {
    data = d;
    const makers = d.empty ? [emptyCard] : [introCard, rhythmCard, clockCard, topicsCard, sourcesCard, wordsCard, highlightsCard, shareCard]
      .map((make) => () => make(d))
      .filter((make) => make() !== null); // cards with nothing to say are left out
    cards = makers;
    dotsEl.innerHTML = '';
    cards.forEach((_, k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-label', `Card ${k + 1} of ${cards.length}`);
      b.addEventListener('click', () => show(k));
      dotsEl.appendChild(b);
    });
    yearSelect.innerHTML = (d.years || []).map((y) => `<option value="${y}"${y === d.year ? ' selected' : ''}>${y}</option>`).join('');
    yearSelect.classList.toggle('hidden', !d.years || d.years.length < 2);
    show(0);
  }

  async function load(year) {
    cardEl.innerHTML = '<div class="wrapped-card-inner"><p class="wrapped-line">Counting…</p></div>';
    const res = await window.api.wrapped(year);
    if (!res.success) {
      cardEl.innerHTML = `<div class="wrapped-card-inner"><p class="wrapped-line">${escapeHtml(`Couldn't make your Wrapped: ${res.error}`)}</p></div>`;
      return;
    }
    build(res);
  }

  function openWrapped() {
    modal.classList.remove('hidden');
    load(null);
    nextBtn.focus();
  }

  function closeWrapped() {
    hideTip();
    modal.classList.add('hidden');
  }

  document.getElementById('navWrappedBtn').addEventListener('click', openWrapped);
  document.getElementById('wrappedCloseBtn').addEventListener('click', closeWrapped);
  prevBtn.addEventListener('click', () => show(index - 1));
  nextBtn.addEventListener('click', () => show(index + 1));
  yearSelect.addEventListener('change', () => load(Number(yearSelect.value)));
  modal.addEventListener('click', (e) => { if (e.target === modal) closeWrapped(); });
  document.addEventListener('keydown', (e) => {
    if (modal.classList.contains('hidden')) return;
    if (e.key === 'Escape') { e.preventDefault(); closeWrapped(); }
    else if (e.key === 'ArrowRight' && e.target.tagName !== 'SELECT') { e.preventDefault(); show(index + 1); }
    else if (e.key === 'ArrowLeft' && e.target.tagName !== 'SELECT') { e.preventDefault(); show(index - 1); }
  });

  window.openWrapped = openWrapped;
})();
