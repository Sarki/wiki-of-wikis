/* app.js — wiki-of-wikis: the search page. Plain script, loaded after wikis.js and data.js;
   everything arrives as window.* globals — no modules, no framework, no network, no build step
   to use it. Helpers are copied (not imported) from the sibling repo bare-metal-markdown-wiki
   (GPLv2); the source line is noted at each copy, per AGENTS.md rule 5. */
'use strict';
(function () {

  // ---------- copied from bare-metal-markdown-wiki/app.js (GPLv2) ----------
  function nextTheme(t) { return { system: 'light', light: 'dark', dark: 'system' }[t]; } // the theme button cycles System → Light → Dark [app.js:14]
  function isSearchShortcut(e, mac) { // Cmd K on a Mac, Ctrl K elsewhere; Ctrl K on a Mac keeps its text-field meaning (delete to end of line) [app.js:15]
    return (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
  }
  function escapeHtml(s) { /* [app.js:17] */
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function b64toUtf8(b64) { /* [app.js:23] */
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
    return new TextDecoder('utf-8').decode(bytes);
  }
  function intSetting(v, lo, hi, def) { return Math.min(hi, Math.max(lo, parseInt(v, 10) || def)); } // [app.js:93]
  function parseFrontmatter(src) { /* [app.js:249] */
    const tags = []; let title = ''; let body = src;
    const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (m) {
      const block = m[1]; body = src.slice(m[0].length);
      const t = block.match(/^title:\s*(.+)$/m);
      if (t) title = t[1].trim().replace(/^["']|["']$/g, '');
      const ti = block.match(/^tags:\s*(.*)$/m);
      if (ti) {
        const inline = ti[1].trim();
        if (inline) tags.push.apply(tags, inline.split(',').map(function (s) { return s.trim().replace(/^["']|["']$/g, ''); }).filter(Boolean));
        else { let mm; const list = /^\s*-\s+(.+)$/gm; while ((mm = list.exec(block))) { const v = mm[1].trim().replace(/^["']|["']$/g, ''); if (v) tags.push(v); } }
      }
    }
    return { tags: tags, title: title, body: body };
  }
  function markHits(text, q) { /* [app.js:852] */
    let out = '', i = 0;
    const t = text.toLowerCase();
    for (let j = t.indexOf(q, i); j >= 0; j = t.indexOf(q, i)) {
      out += escapeHtml(text.slice(i, j)) + '<mark>' + escapeHtml(text.slice(j, j + q.length)) + '</mark>';
      i = j + q.length;
    }
    return out + escapeHtml(text.slice(i));
  }
  function snippet(t, q) { /* [app.js:861] */
    const i = t.toLowerCase().indexOf(q);
    return i < 0 ? t.slice(0, 120) : t.slice(Math.max(0, i - 40), i + 90);
  }

  // ---------- interface language ----------
  // Pattern copied from bare-metal-markdown-wiki: uiDict [app.js:112], tr [app.js:224]. en is the
  // fallback; add a language through window.WIKI_UI in wikis.js: { language: 'fr', languages: { fr: {…} } }.
  function uiDict() { // every word the app itself shows
    return {
      en: {
        searchPlaceholder: 'Search pages…',
        hintEmpty: 'Type to search %1 pages across %2 wikis.',
        noResults: '— no results —',
        matchesNote: 'showing %1 of %2 matches',
        statusTitle: 'Search status',
        builtAt: 'Search index built',
        wikisEdited: 'wikis.js last edited',
        editedSinceBuild: 'edited since build — re-run the build',
        pathLabel: 'path',
        sourceLabel: 'source',
        sourceData: 'data.js (snapshot)',
        sourceWalked: 'articles/ (walked)',
        builtLabel: 'built',
        daysAgo: '%1 days ago',
        today: 'today',
        staleTitle: 'snapshot is older than %1 days',
        close: 'Close',
        themeTitle: 'Theme: %1 (click for %2)', themeSystem: 'System', themeLight: 'Light', themeDark: 'Dark', // strings as in bare-metal-markdown-wiki/app.js:118
        noIndex: 'No search index yet — run the build (build.sh or build.bat), then reload this page.',
      },
    };
  }
  function tr(k) { // the word for key k: WIKI_UI.ui (wikis.js) wins, then the pack for the configured/browser language, then en
    var w = window.WIKI_UI || {};
    if (!tr.d) tr.d = uiDict();
    if (!tr.lang) {
      var l = ((w.language || (window.navigator && window.navigator.language) || '') + '').toLowerCase().slice(0, 2);
      tr.lang = tr.d[l] || (w.languages || {})[l] ? l : 'en';
    }
    var o = w.ui || {};
    if (k in o) return o[k];
    var mine = (w.languages || {})[tr.lang];
    if (mine && k in mine) return mine[k];
    var d = tr.d[tr.lang] || {};
    return k in d ? d[k] : tr.d.en[k];
  }

  // ---------- settings (wikis.js; every key has a built-in default) ----------
  const CFG = window.SEARCH || {};
  const maxResults = intSetting(CFG.maxResults, 1, Infinity, 200);
  const staleAfterDays = intSetting(CFG.staleAfterDays, 0, 36500, 30);
  const warningsEnabled = CFG.warningsEnabled !== false; // false silences the age warnings entirely

  // ---------- index ----------
  // data.js arrives via script tag: WIKIS_META + PAGES_INDEXED are already parsed arrays.
  // Title/H1/stem fallback + haystack/plain building adapt buildIndex [bare-metal-markdown-wiki/app.js:296].
  const META = window.WIKIS_META || [];
  const PAGES = [];
  (window.PAGES_INDEXED || []).forEach(function (p) {
    const fm = parseFrontmatter(b64toUtf8(p.content));
    let title = fm.title;
    if (!title) { const h1 = fm.body.match(/^#\s+(.+)$/m); title = h1 ? h1[1].trim() : ''; }
    if (!title) title = p.slug.split('/').pop().replace(/[-_]+/g, ' ').trim();
    const folder = p.slug.indexOf('/') !== -1 ? p.slug.slice(0, p.slug.lastIndexOf('/')) : '';
    PAGES.push({
      wiki: p.wiki, slug: p.slug,
      crumb: (folder ? folder + ' / ' : '') + title,
      haystack: (title + ' ' + fm.body).toLowerCase(),
      plain: fm.body.replace(/[#*`>\[\]_~]/g, ' ').replace(/\s+/g, ' '),
    });
  });
  const groups = META.map(function (m) {
    return { meta: m, pages: PAGES.filter(function (p) { return p.wiki === m.name; }), on: true };
  });

  const el = function (id) { return document.getElementById(id); };
  const staleOf = function (m) { // live-sourced wikis would be exempt; until then the snapshot age is all there is
    return warningsEnabled && (Date.now() / 1000 - (m.dataMtime || 0)) > staleAfterDays * 86400;
  };
  const fmtDate = function (sec) { return sec ? new Date(sec * 1000).toLocaleString() : '—'; };
  const daysAgoText = function (sec) {
    const d = Math.floor((Date.now() / 1000 - sec) / 86400);
    return d < 1 ? tr('today') : escapeHtml(tr('daysAgo').replace('%1', d));
  };

  // ---------- render ----------
  function renderChips() {
    el('chips').innerHTML = groups.map(function (g, i) {
      const stale = staleOf(g.meta);
      return '<button type="button" class="chip" data-i="' + i + '" aria-pressed="' + g.on + '"'
        + (stale ? ' title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '"' : '') + '>'
        + escapeHtml(g.meta.name) + ' <span class="count">' + g.pages.length + '</span>'
        + (stale ? ' <span class="warnmark" aria-hidden="true">⚠</span>' : '') + '</button>';
    }).join('');
  }
  function renderResults() { // substring scan, the way the wiki's doSearch does it — no ranking, no debounce [bare-metal-markdown-wiki/app.js:899]
    const q = el('q').value.trim().toLowerCase();
    const box = el('results');
    if (!q) {
      box.innerHTML = '<p class="hint">' + escapeHtml(tr('hintEmpty').replace('%1', PAGES.length).replace('%2', groups.length)) + '</p>';
      return;
    }
    let shown = 0, total = 0;
    const parts = [];
    groups.forEach(function (g) {
      if (!g.on) return;
      const hits = g.pages.filter(function (p) { return p.haystack.indexOf(q) !== -1; });
      total += hits.length;
      if (!hits.length) return;
      let html = '<section class="group"><h2>' + escapeHtml(g.meta.name) + ' <span class="count">' + hits.length + '</span>'
        + (staleOf(g.meta) ? '<button type="button" class="warnlink" title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '">⚠</button>' : '')
        + '</h2>';
      hits.forEach(function (p) {
        if (shown >= maxResults) return;
        shown++;
        html += '<a class="hit" href="' + escapeHtml(g.meta.open) + '#' + encodeURIComponent(p.slug) + '" target="_blank" rel="noopener">'
          + '<span class="crumb">' + markHits(p.crumb, q) + '</span>'
          + '<span class="snip">' + markHits(snippet(p.plain, q), q) + '</span></a>';
      });
      parts.push(html + '</section>');
    });
    let note = '';
    if (!total) note = '<p class="hint">' + escapeHtml(tr('noResults')) + '</p>';
    else if (total > shown) note = '<p class="note">' + escapeHtml(tr('matchesNote').replace('%1', shown).replace('%2', total)) + '</p>';
    box.innerHTML = parts.join('') + note;
  }
  function renderModal() {
    const built = window.SEARCH_BUILT_AT || 0;
    const wm = window.WIKIS_MTIME || 0;
    let html = '<dl class="statusgrid">'
      + '<dt>' + escapeHtml(tr('builtAt')) + '</dt><dd>' + escapeHtml(fmtDate(built)) + '</dd>'
      + '<dt>' + escapeHtml(tr('wikisEdited')) + '</dt><dd>' + escapeHtml(fmtDate(wm))
      + (wm > built ? ' <span class="warnmark" title="' + escapeHtml(tr('editedSinceBuild')) + '">⚠</span>' : '') + '</dd></dl>';
    groups.forEach(function (g) {
      const m = g.meta;
      html += '<div class="wstatus"><h3>' + escapeHtml(m.name)
        + (staleOf(m) ? ' <span class="warnmark" title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '">⚠</span>' : '')
        + '</h3><dl class="statusgrid">'
        + '<dt>' + escapeHtml(tr('pathLabel')) + '</dt><dd>' + escapeHtml(m.path) + '</dd>'
        + '<dt>' + escapeHtml(tr('sourceLabel')) + '</dt><dd>' + escapeHtml(m.sourcePath === 'data.js' ? tr('sourceData') : tr('sourceWalked')) + '</dd>'
        + '<dt>' + escapeHtml(tr('builtLabel')) + '</dt><dd>' + escapeHtml(fmtDate(m.dataMtime)) + ' · ' + daysAgoText(m.dataMtime) + '</dd>'
        + '</dl></div>';
    });
    el('modalBody').innerHTML = html;
  }
  function openModal() { el('modal').classList.remove('hidden'); el('modalClose').focus(); }
  function closeModal() { el('modal').classList.add('hidden'); }

  // ---------- init ----------
  function init() {
    el('q').placeholder = tr('searchPlaceholder');
    el('statusBtn').title = tr('statusTitle');
    el('statusBtn').setAttribute('aria-label', tr('statusTitle'));
    el('modalTitle').textContent = tr('statusTitle');
    el('modalClose').textContent = tr('close');
    el('builtLine').textContent = tr('builtAt') + ': ' + fmtDate(window.SEARCH_BUILT_AT || 0);
    // ---------- theme: System → Light → Dark, remembered across sessions ----------
    let theme = 'system';
    try {
      const stored = localStorage.getItem('wow-theme');
      if (stored === 'light' || stored === 'dark' || stored === 'system') theme = stored;
    } catch (e) {} // some file:// setups refuse storage: the toggle then lives for this session only
    const themeName = function (t) { return t === 'light' ? tr('themeLight') : t === 'dark' ? tr('themeDark') : tr('themeSystem'); };
    const applyTheme = function () { // the button wears the wiki's icon for the current theme [bare-metal-markdown-wiki/app.js:2413 showTheme]
      if (theme === 'system') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', theme);
      el('themeBtn').dataset.theme = theme;
      el('themeBtn').title = tr('themeTitle').replace('%1', themeName(theme)).replace('%2', themeName(nextTheme(theme)));
      el('themeBtn').setAttribute('aria-label', el('themeBtn').title);
    };
    el('themeBtn').addEventListener('click', function () {
      theme = nextTheme(theme);
      try { localStorage.setItem('wow-theme', theme); } catch (e) {}
      applyTheme();
    });
    applyTheme();
    if (window.PAGES_INDEXED === undefined && window.WIKIS_META === undefined) { // fresh clone: nothing built yet
      el('results').innerHTML = '<p class="hint">' + escapeHtml(tr('noIndex')) + '</p>';
      el('q').disabled = true;
      return;
    }
    renderChips(); renderResults(); renderModal();
    el('q').addEventListener('input', renderResults);
    el('chips').addEventListener('click', function (e) {
      const b = e.target.closest('.chip');
      if (!b) return;
      const g = groups[+b.dataset.i];
      g.on = !g.on;
      b.setAttribute('aria-pressed', String(g.on));
      renderResults();
    });
    el('statusBtn').addEventListener('click', openModal);
    el('builtLine').addEventListener('click', openModal);
    el('modalClose').addEventListener('click', closeModal);
    el('modal').addEventListener('click', function (e) { if (e.target === el('modal')) closeModal(); });
    document.addEventListener('click', function (e) { if (e.target.closest('.warnlink')) openModal(); });
    document.addEventListener('keydown', function (e) {
      if (isSearchShortcut(e, /mac/i.test(navigator.platform || ''))) { e.preventDefault(); el('q').focus(); el('q').select(); }
      else if (e.key === 'Escape' && !el('modal').classList.contains('hidden')) closeModal();
    });
  }
  init();
})();