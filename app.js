/* app.js — wiki-of-wikis: the search page. Plain script, loaded after wikis.js and search-index.js;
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
  function b64Utf8(s) { /* [app.js:1032] */ // build.sh's base64 from the browser, in chunks: one apply() over a whole file blows the stack
    const bytes = new TextEncoder().encode(s); let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(out);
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
  function snippet(t, q) { // the matching line plus the line before and after — grep -B1 -A1 context; adapted from the wiki's flat slice [bare-metal-markdown-wiki/app.js:861] so results show real context
    const lines = t.split('\n');
    const i = t.toLowerCase().indexOf(q);
    if (i < 0) return lines.slice(0, 3).join('\n');
    let off = 0, li = lines.length - 1;
    for (let k = 0; k < lines.length; k++) { if (i < off + lines[k].length) { li = k; break; } off += lines[k].length + 1; }
    return lines.slice(Math.max(0, li - 1), li + 2).join('\n');
  }

  // ---------- interface language ----------
  // Pattern copied from bare-metal-markdown-wiki: uiDict [app.js:112], tr [app.js:224]. en is the
  // fallback; add a language through window.WIKI_UI in wikis.js: { language: 'fr', languages: { fr: {…} } }.
  function uiDict() { // every word the app itself shows
    return {
      en: {
        searchPlaceholder: 'Search pages…',
        focusKeys: '(%1 to focus)', // %1 = the platform's shortcut, filled at render (⌘K on mac, Ctrl+K elsewhere)
        clearSearch: 'Clear search',
        chipsLabel: 'Wikis',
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
        sourceLiveData: 'data.js (live)',
        refreshedLabel: 'refreshed',
        collapseAll: 'collapse all',
        expandAll: 'expand all',
        collapseGroup: 'collapse this wiki\'s results',
        expandGroup: 'expand this wiki\'s results',
        liveBtn: 'live',
        liveTitle: 'live mode: refresh from each wiki\'s data.js and keep search-index.js up to date — asks once where to write',
        liveOnTitle: 'live mode on — click to turn off',
        livePerm: 'write permission needed — click live to allow it',
        liveRefreshRow: 'live refresh',
        refreshedNote: '%1 of %2 wikis updated since the build',
        upToDate: 'up to date',
        writtenNote: 'search-index.js rewritten',
        writeFailed: 'write failed',
        builtLabel: 'built',
        staleTitle: 'snapshot is older than %1 days',
        close: 'Close',
        themeTitle: 'Theme: %1 (click for %2)', themeSystem: 'System', themeLight: 'Light', themeDark: 'Dark', // strings as in bare-metal-markdown-wiki/app.js:118
        noIndex: 'No search index yet — run the build (build.sh or build.bat), then reload this page.',
        noIndexLive: 'No search index yet — press live to build it from the wikis\' own data.js (Chromium), or run the build (build.sh / build.bat) and reload.',
      },
      // fr: placeholder/theme/noResults copied verbatim from the wiki's fr pack [bare-metal-markdown-wiki/app.js, GPLv2];
      // the rest translated 2026-12-10. To add another language: copy the en key list below, translate the
      // values, keep the keys — and register it in wikis.js: window.WIKI_UI = { language: 'xx', languages: { xx: {…} } }
      // (a partial pack is fine; missing keys fall back to en).
      fr: {
        searchPlaceholder: 'Rechercher une page…', // [bare-metal-markdown-wiki/app.js fr.search]
        focusKeys: '(%1 pour se concentrer)',
        clearSearch: 'Effacer la recherche', // [bare-metal-markdown-wiki/app.js fr.clearSearch]
        chipsLabel: 'Wikis',
        hintEmpty: 'Saisissez du texte pour chercher dans %1 pages de %2 wikis.',
        noResults: '— aucun résultat —', // [bare-metal-markdown-wiki/app.js fr.noResults]
        matchesNote: 'affichage de %1 sur %2 résultats',
        statusTitle: 'État de la recherche',
        builtAt: 'Index de recherche généré',
        wikisEdited: 'wikis.js modifié pour la dernière fois',
        editedSinceBuild: 'modifié depuis la génération — relancez la build',
        pathLabel: 'chemin',
        sourceLabel: 'source',
        sourceData: 'data.js (instantané)',
        sourceWalked: 'articles/ (parcouru)',
        sourceLiveData: 'data.js (en direct)',
        refreshedLabel: 'actualisé',
        collapseAll: 'tout replier',
        expandAll: 'tout déplier',
        collapseGroup: 'replier les résultats de ce wiki',
        expandGroup: 'déplier les résultats de ce wiki',
        liveBtn: 'direct',
        liveTitle: 'mode en direct : Actualise depuis le data.js de chaque wiki et garde search-index.js à jour — demande une fois où écrire',
        liveOnTitle: 'mode en direct activé — cliquez pour le désactiver',
        livePerm: 'autorisation d\'écriture requise — cliquez sur direct pour l\'accorder',
        liveRefreshRow: 'actualisation en direct',
        refreshedNote: '%1 wikis mis à jour depuis la génération',
        upToDate: 'à jour',
        writtenNote: 'search-index.js réécrit',
        writeFailed: 'l\'écriture a échoué',
        builtLabel: 'généré',
        staleTitle: 'l\'instantané a plus de %1 jours',
        close: 'Fermer',
        themeTitle: 'Thème : %1 (cliquer pour %2)', themeSystem: 'Système', themeLight: 'Clair', themeDark: 'Sombre', // [bare-metal-markdown-wiki/app.js fr.theme*]
        noIndex: 'Pas encore d\'index de recherche — lancez la build (build.sh ou build.bat), puis rechargez cette page.',
        noIndexLive: 'Pas encore d\'index de recherche — appuyez sur direct pour le construire depuis le data.js de chaque wiki (Chromium), ou lancez la build (build.sh / build.bat) puis rechargez.',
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
  // search-index.js arrives via script tag: WIKIS_META + PAGES_INDEXED are already parsed arrays.
  // Title/H1/stem fallback + haystack/plain building adapt buildIndex [bare-metal-markdown-wiki/app.js:296].
  const HERE = decodeURIComponent(location.pathname).replace(/[^/]*$/, ''); // this page's folder, in real bytes — relative wikis.js paths resolve against it, like build.sh does
  function urlencode(s) { // port of build.sh's urlencode [build.sh:19]: % first, then every byte outside 0x21–0x7E except # and ? stay literal — the two are escaped on purpose
    s = s.replace(/%/g, '%25');
    const bytes = unescape(encodeURIComponent(s)); // UTF-8 bytes, surrogate pairs included
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes.charCodeAt(i);
      if (b >= 0x21 && b <= 0x7e && b !== 0x23 && b !== 0x3f) out += String.fromCharCode(b);
      else out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
    }
    return out;
  }
  function deriveFileUrl(p) { // port of build.sh's derive_file_url [build.sh:34]: UNC \\host\share -> file://host/share; C:\foo -> file:///C:/foo; /srv -> file:///srv
    let prefix;
    if (/^\\\\/.test(p)) { prefix = 'file://'; p = p.replace(/\\/g, '/').replace(/^\/+/, ''); }
    else if (/^[A-Za-z]:[\\/]/.test(p)) { prefix = 'file://'; p = '/' + p.charAt(0) + ':' + p.slice(2).replace(/\\/g, '/'); }
    else if (p.charAt(0) === '/') prefix = 'file://';
    else return null; // relative: the caller resolved it against HERE first
    return prefix + urlencode(p) + '/index.html';
  }
  const META = window.WIKIS_META || [];
  function mkPage(p, text) { // one indexed page from {wiki, slug, mtime} + markdown text — title/H1/stem fallback + haystack/plain, the buildIndex logic [bare-metal-markdown-wiki/app.js:296]. Built and live pages go through the same door.
    const fm = parseFrontmatter(text);
    let title = fm.title;
    if (!title) { const h1 = fm.body.match(/^#\s+(.+)$/m); title = h1 ? h1[1].trim() : ''; }
    if (!title) title = p.slug.split('/').pop().replace(/[-_]+/g, ' ').trim();
    const folder = p.slug.indexOf('/') !== -1 ? p.slug.slice(0, p.slug.lastIndexOf('/')) : '';
    return {
      wiki: p.wiki, slug: p.slug, mtime: p.mtime || 0, src: text, // src rides along so live mode can re-serialize search-index.js
      crumb: (folder ? folder + ' / ' : '') + title,
      haystack: (title + ' ' + fm.body).toLowerCase(),
      plain: fm.body.replace(/[#*`>\[\]_~]/g, ' ').split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean).join('\n'), // lines kept, so snippet() can show context
    };
  }
  const PAGES = (window.PAGES_INDEXED || []).map(function (p) { return mkPage(p, b64toUtf8(p.content)); });
  const groups = META.length ? META.map(function (m) {
    const built = PAGES.filter(function (p) { return p.wiki === m.name; });
    return { meta: m, pages: built, on: true, liveStamp: 0 }; // liveStamp: stamp of the data.js a live scan used, 0 = never refreshed
  }) : (window.WIKIS || []).map(function (w) { // bootstrap: no search-index.js yet — live mode fills these from each wiki's own data.js and writes the file (plan §14)
    const abs = /^[A-Za-z]:[\\/]|^\\\\|^\//.test(w.path) ? w.path : HERE + w.path;
    return { meta: { name: w.name, path: w.path, open: w.open || deriveFileUrl(abs), sourcePath: '', dataMtime: 0, pages: 0 }, pages: [], on: true, liveStamp: 0 };
  });

  const el = function (id) { return document.getElementById(id); };
  const staleOf = function (g) { // a wiki a live scan refreshed past its build is fresh: fresh from disk beats any threshold
    return warningsEnabled && !(g.liveStamp > (g.meta.dataMtime || 0)) && (Date.now() / 1000 - (g.meta.dataMtime || 0)) > staleAfterDays * 86400;
  };
  const fmtDate = function (sec) { return sec ? new Date(sec * 1000).toLocaleString() : '—'; }; // no locale/options: the system's, like the wiki's dates
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }); // ages in words follow the system locale too ("yesterday", "il y a 3 jours"…)
  const daysAgoText = function (sec) {
    const d = Math.floor((Date.now() / 1000 - sec) / 86400);
    return escapeHtml(rtf.format(-d, 'day'));
  };

  // ---------- render ----------
  function renderChips() {
    el('chips').innerHTML = groups.map(function (g, i) {
      const stale = staleOf(g);
      return '<button type="button" class="chip" data-i="' + i + '" aria-pressed="' + g.on + '"'
        + (stale ? ' title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '"' : '') + '>'
        + escapeHtml(g.meta.name) + ' <span class="count">' + g.pages.length + '</span>'
        + (stale ? ' <span class="warnmark" aria-hidden="true">⚠</span>' : '') + '</button>';
    }).join('');
  }
  function hueOf(name) { // a stable hue per wiki name, so each group keeps its color across renders (the CSS shades it with light-dark())
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return h;
  }
  function renderResults() { // substring scan, the way the wiki's doSearch does it — no ranking, no debounce [bare-metal-markdown-wiki/app.js:899]
    const q = el('q').value.trim().toLowerCase();
    const box = el('results');
    if (!q) {
      const n = groups.reduce(function (a, g) { return a + g.pages.length; }, 0); // effective count: live folders may have replaced built entries
      box.innerHTML = '<p class="hint">' + escapeHtml(tr('hintEmpty').replace('%1', n).replace('%2', groups.length)) + '</p>';
      return;
    }
    let shown = 0, total = 0;
    const parts = [];
    groups.forEach(function (g, gi) {
      if (!g.on) return;
      const hits = g.pages.filter(function (p) { return p.haystack.indexOf(q) !== -1; });
      total += hits.length;
      if (!hits.length) return;
      let html = '<section class="group' + (g.closed ? ' closed' : '') + '" data-i="' + gi + '" style="--gh:' + hueOf(g.meta.name) + '"><h2>'
        + '<button type="button" class="grouphdr" aria-expanded="' + !g.closed + '" title="' + escapeHtml(g.closed ? tr('expandGroup') : tr('collapseGroup')) + '">'
        + '<span aria-hidden="true">' + (g.closed ? '▸' : '▾') + '</span> ' + escapeHtml(g.meta.name) + ' <span class="count">' + hits.length + '</span></button>'
        + (staleOf(g) ? '<button type="button" class="warnlink" title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '">⚠</button>' : '')
        + '</h2>';
      if (!g.closed) { // a collapsed group renders no hits: the DOM stays small and the state survives every re-render
        html += '<div class="gitems">';
        hits.forEach(function (p) {
          if (shown >= maxResults) return;
          shown++;
          html += '<a class="hit" href="' + escapeHtml(g.meta.open) + '#' + encodeURIComponent(p.slug) + '" target="_blank" rel="noopener">'
            + '<span class="crumb">' + markHits(p.crumb, q) + '</span>'
            + '<span class="snip">' + markHits(snippet(p.plain, q), q) + '</span></a>';
        });
        html += '</div>';
      }
      parts.push(html + '</section>');
    });
    let note = '';
    if (!total) note = '<p class="hint">' + escapeHtml(tr('noResults')) + '</p>';
    else if (total > shown && shown) note = '<p class="note">' + escapeHtml(tr('matchesNote').replace('%1', shown).replace('%2', total)) + '</p>'; // no "showing 0 of N" when every group is collapsed
    const tools = total ? '<div class="resultstools">'
      + '<button type="button" class="linklike" data-all="collapse">' + escapeHtml(tr('collapseAll')) + '</button>'
      + '<button type="button" class="linklike" data-all="expand">' + escapeHtml(tr('expandAll')) + '</button>'
      + '</div>' : '';
    box.innerHTML = tools + parts.join('') + note;
  }
  function renderAll() { renderChips(); renderResults(); renderModal(); }
  function syncClear() { el('clearBtn').classList.toggle('show', !!el('q').value); }
  function renderModal() {
    const built = window.SEARCH_BUILT_AT || 0;
    const wm = window.WIKIS_MTIME || 0;
    let liveRow = '';
    if (CAN_LIVE && liveOn) {
      const refreshed = groups.filter(function (g) { return g.liveStamp > (g.meta.dataMtime || 0); }).length;
      let dd;
      if (writeErr) dd = escapeHtml(tr('writeFailed')) + ' — ' + escapeHtml(writeErr);
      else if (needPerm) dd = escapeHtml(tr('livePerm'));
      else if (refreshed) dd = escapeHtml(tr('refreshedNote').replace('%1', refreshed).replace('%2', groups.length));
      else if (writeAt) dd = escapeHtml(tr('writtenNote')) + ' ' + escapeHtml(fmtDate(writeAt));
      else dd = escapeHtml(tr('upToDate'));
      liveRow = '<dt>' + escapeHtml(tr('liveRefreshRow')) + '</dt><dd>' + dd + '</dd>';
    }
    let html = '<dl class="statusgrid">'
      + '<dt>' + escapeHtml(tr('builtAt')) + '</dt><dd>' + escapeHtml(fmtDate(built)) + '</dd>'
      + '<dt>' + escapeHtml(tr('wikisEdited')) + '</dt><dd>' + escapeHtml(fmtDate(wm))
      + (wm > built ? ' <span class="warnmark" title="' + escapeHtml(tr('editedSinceBuild')) + '">⚠</span>' : '') + '</dd>'
      + liveRow + '</dl>';
    groups.forEach(function (g) {
      const m = g.meta;
      const src = escapeHtml(g.liveStamp ? tr('sourceLiveData') : (m.sourcePath === 'data.js' ? tr('sourceData') : tr('sourceWalked')));
      const age = g.liveStamp
        ? '<dt>' + escapeHtml(tr('refreshedLabel')) + '</dt><dd>' + escapeHtml(fmtDate(g.liveStamp)) + ' · ' + daysAgoText(g.liveStamp) + '</dd>'
        : '<dt>' + escapeHtml(tr('builtLabel')) + '</dt><dd>' + escapeHtml(fmtDate(m.dataMtime)) + ' · ' + daysAgoText(m.dataMtime) + '</dd>';
      html += '<div class="wstatus"><h3>' + escapeHtml(m.name)
        + (staleOf(g) ? ' <span class="warnmark" title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '">⚠</span>' : '')
        + '</h3><dl class="statusgrid">'
        + '<dt>' + escapeHtml(tr('pathLabel')) + '</dt><dd>' + escapeHtml(m.path) + '</dd>'
        + '<dt>' + escapeHtml(tr('sourceLabel')) + '</dt><dd>' + src + '</dd>'
        + age
        + '</dl></div>';
    });
    el('modalBody').innerHTML = html;
  }
  function openModal() { el('modal').classList.remove('hidden'); el('modalClose').focus(); }
  function closeModal() { el('modal').classList.add('hidden'); }

  // ---------- live mode (File System Access API — Chromium/Edge only; plan §14) ----------
  // Strictly additive: nothing here exists without the API. One folder is ever picked — this tool's
  // own, readwrite, so a refreshed index can be written back to search-index.js. The wikis need no
  // handle at all: their data.js is read over <script src="file://…"> tags (Chromium/Edge load
  // file→file scripts — probed 2026-12-10), so there are no per-wiki pickers and no "live wikis".
  const CAN_LIVE = typeof showDirectoryPicker === 'function';
  const IDB = { // handle persistence, pattern copied [bare-metal-markdown-wiki/app.js:1854]; DB name = repo name, record key = this page's folder (plan §14).
    db: null,   // under file:// one IndexedDB is shared machine-wide: two copies of this tool key their handle by folder, so they never mix.
    open() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise(function (res, rej) {
        const r = indexedDB.open('wiki-of-wikis', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { IDB.db = r.result; res(IDB.db); };
        r.onerror = function () { rej(r.error); };
      });
    },
    async get(k) { const d = await this.open(); return new Promise(function (res) { const g = d.transaction('kv').objectStore('kv').get(k); g.onsuccess = function () { res(g.result); }; }); },
    async set(k, v) { const d = await this.open(); const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); },
    async del(k) { const d = await this.open(); const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); }
  };
  async function readWikiScript(url) { // one wiki's data.js over a script tag: capture the globals it sets, then drop them
    if (!await loadScript(url + '?bust=' + Date.now())) return null; // the bust query defeats the file cache: a re-scan must see a rebuilt data.js
    const stamp = window.PAGES_BUILT_AT, list = window.PAGES_BUNDLED;
    delete window.PAGES_BUILT_AT; delete window.PAGES_BUNDLED; // one wiki's globals must not leak into the next load
    if (!Array.isArray(list)) return null;
    const pages = [];
    list.forEach(function (p) { if (p && p.slug) pages.push({ slug: p.slug, mtime: p.mtime || 0, content: p.content || '' }); });
    return pages.length ? { stamp: +stamp || 0, pages: pages } : null; // legacy unquoted-keys data.js parses for free: a script tag runs it as JS
  }
  function loadScript(src) { // append a <script> and resolve on load or error — the whole story of a file:// read
    return new Promise(function (res) {
      const s = document.createElement('script');
      s.src = src; s.onload = function () { res(true); }; s.onerror = function () { res(false); };
      document.head.appendChild(s);
    });
  }
  async function liveScan() { // every wiki in turn: a data.js newer than the build replaces its entries, in memory
    let dirty = false;
    for (const g of groups) {
      const root = /index\.html$/.test(g.meta.open) ? g.meta.open.slice(0, -10) : null; // the wiki root = its open URL minus "index.html" (the build derived it; anything else is skipped)
      if (!root) continue;
      const wd = await readWikiScript(root + 'data.js');
      if (wd) g.meta.sourcePath = 'data.js'; // what the modal's source line reports; bootstrap groups start empty
      if (wd && wd.stamp > (g.meta.dataMtime || 0)) {
        const pages = [];
        wd.pages.forEach(function (p) { // per-entry skip-on-fail, the build's contract: one bad base64 entry must not kill the wiki (or the scan)
          try { pages.push(mkPage({ wiki: g.meta.name, slug: p.slug, mtime: p.mtime }, b64toUtf8(p.content))); } catch (e) {}
        });
        if (pages.length) { g.pages = pages; g.liveStamp = wd.stamp; dirty = true; }
      }
    }
    renderAll();
    return dirty;
  }

  // ---------- writing search-index.js back (the one file the tool ever writes) ----------
  // The wikis stay read-only (AGENTS.md): the scan reads them, and the only write is our own
  // search-index.js in this tool's folder — the handle below, picked readwrite once, remembered.
  const dirKey = 'self ' + location.pathname.replace(/[^/]*$/, ''); // file:// gives every local page one shared IndexedDB, so key the folder by this page's folder: two installs must not write over each other's search-index.js [bare-metal-markdown-wiki/app.js:1853]
  let liveOn = false, writeBusy = false, writeAt = 0, writeErr = '', needPerm = false;
  function liveStore(v) { try { localStorage.setItem('wow-live', v ? '1' : '0'); } catch (e) {} }
  function applyLiveBtn() {
    el('liveBtn').hidden = !CAN_LIVE;
    el('liveBtn').textContent = tr('liveBtn');
    el('liveBtn').classList.toggle('on', liveOn);
    const t = liveOn ? tr('liveOnTitle') : tr('liveTitle');
    el('liveBtn').title = t;
    el('liveBtn').setAttribute('aria-label', t);
  }
  async function liveGo(gesture) { // scan everything; write the refreshed index when allowed to (gesture = the click may re-ask permission)
    let h = null;
    try { h = await IDB.get(dirKey); } catch (e) {}
    if (!h) {
      let hid = 7; for (const ch of dirKey) hid = (Math.imul(hid, 31) + ch.charCodeAt(0)) >>> 0; // Chrome only accepts short token-ish picker ids [bare-metal-markdown-wiki/app.js:1949–1952]
      try { h = await showDirectoryPicker({ mode: 'readwrite', id: 't' + hid.toString(36) }); } catch (e) { return; } // cancelled: nothing changes
      try { await IDB.set(dirKey, h); } catch (e) {} // storage refused: the scan still works for this session
    }
    needPerm = false; writeErr = '';
    const dirty = await liveScan();
    if (!dirty || writeBusy) { renderAll(); return; } // a write is landing; it serializes the latest state anyway
    writeBusy = true;
    try {
      let perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && gesture) perm = await h.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') await writeIndex(h);
      else needPerm = true; // no gesture available to re-ask: the button click will
    } catch (e) {
      writeErr = String((e && e.message) || e);
    } finally {
      writeBusy = false;
      renderAll();
    }
  }
  async function writeIndex(h) { // serialize the merged index and write <tool folder>/search-index.js — writeSnapshot's shape [bare-metal-markdown-wiki/app.js:1075]
    let wikisMtime = window.WIKIS_MTIME || Math.floor(Date.now() / 1000);
    try { wikisMtime = Math.floor((await (await h.getFileHandle('wikis.js')).getFile()).lastModified / 1000); } catch (e) {} // keep the loaded value when wikis.js is unreadable
    groups.forEach(function (g) { // the baseline the file is about to record — advance BEFORE serializing: a file that keeps the stale dataMtime re-dirties and rewrites on every reload
      if (g.liveStamp > (g.meta.dataMtime || 0)) { g.meta.dataMtime = g.liveStamp; g.meta.pages = g.pages.length; }
    });
    const w = await (await h.getFileHandle('search-index.js', { create: true })).createWritable();
    await w.write(serializeIndex(wikisMtime));
    await w.close();
    writeAt = Math.floor(Date.now() / 1000);
    window.SEARCH_BUILT_AT = writeAt; window.WIKIS_MTIME = wikisMtime;
    el('builtLine').textContent = tr('builtAt') + ': ' + fmtDate(writeAt);
  }
  function serializeIndex(wikisMtime) { // build.sh's output shape exactly, so the two writers stay interchangeable
    const j = JSON.stringify;
    const metaParts = [], pageParts = [];
    groups.forEach(function (g) {
      metaParts.push('  ' + j({ name: g.meta.name, path: g.meta.path, open: g.meta.open, sourcePath: g.meta.sourcePath, dataMtime: g.meta.dataMtime, pages: g.pages.length }));
      g.pages.forEach(function (p) {
        pageParts.push('  ' + j({ wiki: g.meta.name, slug: p.slug, mtime: p.mtime, content: b64Utf8(p.src) }));
      });
    });
    return '/* written by wiki-of-wikis live mode — a merged snapshot of the wikis, refreshed on the fly; re-run build.sh for the canonical build */\n'
      + 'window.SEARCH_BUILT_AT=' + Math.floor(Date.now() / 1000) + ';\n'
      + 'window.WIKIS_MTIME=' + wikisMtime + ';\n'
      + (metaParts.length ? 'window.WIKIS_META=[\n' + metaParts.join(',\n') + '\n];\n' : 'window.WIKIS_META=[];\n')
      + (pageParts.length ? 'window.PAGES_INDEXED=[\n' + pageParts.join(',\n') + '\n];\n' : 'window.PAGES_INDEXED=[];\n');
  }

  // ---------- init ----------
  function init() {
    // ---------- identity: name + logo from window.SITE in wikis.js (the wiki's wikiName/brandIcon pattern) ----------
    const site = window.SITE || {};
    const siteName = (typeof site.name === 'string' && site.name.trim()) ? site.name.trim() : 'wiki-of-wikis';
    document.title = siteName;
    el('brand').textContent = siteName;
    if (typeof site.logo === 'string' && site.logo) { el('brandLogo').src = site.logo; el('brandLogo').hidden = false; } // an image next to index.html, any URL, or a data: URI — same semantics as the wiki's favicon
    el('q').placeholder = tr('searchPlaceholder') + ' ' + tr('focusKeys').replace('%1', /mac/i.test(navigator.platform || '') ? '⌘K' : 'Ctrl+K');
    el('clearBtn').title = el('clearBtn').ariaLabel = tr('clearSearch');
    el('chips').setAttribute('aria-label', tr('chipsLabel'));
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
    // ---------- live mode: the button exists only with the API; a remembered "on" re-scans quietly ----------
    try { liveOn = localStorage.getItem('wow-live') === '1'; } catch (e) {}
    applyLiveBtn();
    if (CAN_LIVE && liveOn) liveGo(false); // scan on load; the write waits for permission (the modal says so, the button supplies the gesture)
    el('q').addEventListener('input', function () { syncClear(); renderResults(); });
    el('clearBtn').addEventListener('click', function () { // house pattern [bare-metal-markdown-wiki/app.js:2439]: clear, re-render, refocus
      el('q').value = ''; syncClear(); renderResults(); el('q').focus();
    });
    syncClear();
    el('chips').addEventListener('click', function (e) {
      const b = e.target.closest('.chip');
      if (!b) return;
      const g = groups[+b.dataset.i];
      g.on = !g.on;
      b.setAttribute('aria-pressed', String(g.on));
      renderResults();
    });
    el('results').addEventListener('click', function (e) { // collapse/expand: per wiki via the group header, or all at once
      const all = e.target.closest('[data-all]');
      if (all) {
        const closed = all.dataset.all === 'collapse';
        groups.forEach(function (g) { g.closed = closed; });
        renderResults();
        return;
      }
      const hdr = e.target.closest('.grouphdr');
      if (!hdr) return;
      const g = groups[+hdr.closest('.group').dataset.i];
      g.closed = !g.closed;
      renderResults();
    });
    el('statusBtn').addEventListener('click', openModal);
    el('builtLine').addEventListener('click', openModal);
    el('modalClose').addEventListener('click', closeModal);
    el('modal').addEventListener('click', function (e) { if (e.target === el('modal')) closeModal(); });
    el('liveBtn').addEventListener('click', async function () { // on: scan now (and re-ask permission); off: stop the focus re-scans
      if (liveOn && needPerm) { // the modal promises a click grants the write — toggling off instead would break that promise
        await liveGo(true);
        if (needPerm) { liveOn = false; liveStore(false); writeErr = ''; needPerm = false; applyLiveBtn(); renderAll(); } // the ask was refused: fall back to off, so the next click starts fresh instead of prompting forever
        return;
      }
      liveOn = !liveOn;
      liveStore(liveOn);
      writeErr = ''; needPerm = '';
      applyLiveBtn();
      renderAll();
      if (liveOn) liveGo(true);
    });
    document.addEventListener('click', function (e) { if (e.target.closest('.warnlink')) openModal(); });
    document.addEventListener('keydown', function (e) {
      if (isSearchShortcut(e, /mac/i.test(navigator.platform || ''))) { e.preventDefault(); el('q').focus(); el('q').select(); }
      else if (e.key === 'Escape' && !el('modal').classList.contains('hidden')) closeModal();
    });
    window.addEventListener('focus', function () { if (CAN_LIVE && liveOn) liveGo(false); }); // re-check the wikis when the tab regains focus — the wiki's refreshLive-on-focus [bare-metal-markdown-wiki/app.js:2409]
    if (window.PAGES_INDEXED === undefined && window.WIKIS_META === undefined) { // fresh clone: nothing built yet — every button above stays live
      el('results').innerHTML = '<p class="hint">' + escapeHtml(tr(CAN_LIVE ? 'noIndexLive' : 'noIndex')) + '</p>';
      if (!CAN_LIVE) el('q').disabled = true; // with the API the search wakes up once live mode has bootstrapped the index
      return;
    }
    renderChips(); renderResults(); renderModal();
  }
  init();
})();