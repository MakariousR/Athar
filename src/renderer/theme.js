// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
// The colour theme: "system" (follows Windows), "light" or "dark". Loaded in
// <head>, before the page is drawn, so it never flashes the other theme.
(function () {
  const KEY = 'athar.theme';
  const media = window.matchMedia('(prefers-color-scheme: light)');
  const saved = () => { try { return localStorage.getItem(KEY) || 'system'; } catch { return 'system'; } };
  function apply(choice = saved()) {
    const light = choice === 'light' || (choice === 'system' && media.matches);
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
  }
  media.addEventListener('change', () => apply());
  window.atharTheme = {
    get: saved,
    set(choice) {
      try { localStorage.setItem(KEY, choice); } catch { /* storage unavailable */ }
      apply(choice);
    }
  };
  apply();
})();
