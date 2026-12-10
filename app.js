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
        sourceLive: 'live folder (fresh)',
        sourceLiveFailed: 'live walk failed — showing built entries',
        liveDenied: 'permission denied',
        walkedLabel: 'walked',
        walking: 'walking…',
        pickFolder: 'pick folder…',
        collapseAll: 'collapse all',
        expandAll: 'expand all',
        collapseGroup: 'collapse this wiki\'s results',
        expandGroup: 'expand this wiki\'s results',
        rewalkTitle: 're-walk this wiki',
        rewalkAll: 're-walk all live folders',
        forget: 'forget',
        forgetTitle: 'forget this live folder — back to the built entries',
        sourceLiveData: 'data.js (live)',
        sourceLiveIdle: 'live — nothing newer than the build',
        liveRefreshRow: 'live refresh',
        refreshedNote: '%1 of %2 wikis updated since the build',
        upToDate: 'up to date',
        writeBtn: 'write data.js…',
        writeBtnTitle: 'write the refreshed index to data.js in this tool\'s folder (pick it once)',
        writtenNote: 'data.js rewritten',
        writeFailed: 'write failed',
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
  function mkPage(p, text) { // one indexed page from {wiki, slug, mtime} + markdown text — title/H1/stem fallback + haystack/plain, the buildIndex logic [bare-metal-markdown-wiki/app.js:296]. Built and live pages go through the same door.
    const fm = parseFrontmatter(text);
    let title = fm.title;
    if (!title) { const h1 = fm.body.match(/^#\s+(.+)$/m); title = h1 ? h1[1].trim() : ''; }
    if (!title) title = p.slug.split('/').pop().replace(/[-_]+/g, ' ').trim();
    const folder = p.slug.indexOf('/') !== -1 ? p.slug.slice(0, p.slug.lastIndexOf('/')) : '';
    return {
      wiki: p.wiki, slug: p.slug, mtime: p.mtime || 0, src: text, // src rides along so the page can re-serialize data.js (live write-back)
      crumb: (folder ? folder + ' / ' : '') + title,
      haystack: (title + ' ' + fm.body).toLowerCase(),
      plain: fm.body.replace(/[#*`>\[\]_~]/g, ' ').replace(/\s+/g, ' '),
    };
  }
  const PAGES = (window.PAGES_INDEXED || []).map(function (p) { return mkPage(p, b64toUtf8(p.content)); });
  const groups = META.map(function (m) {
    const built = PAGES.filter(function (p) { return p.wiki === m.name; });
    return { meta: m, built: built, pages: built, on: true, live: null }; // live: null | { handle, pages, error, walking } — plan §7
  });

  const el = function (id) { return document.getElementById(id); };
  const staleOf = function (g) { // a wiki whose entries come from a live folder is never stale (plan §7): fresh from disk beats any threshold
    return warningsEnabled && !(g.live && g.live.pages) && (Date.now() / 1000 - (g.meta.dataMtime || 0)) > staleAfterDays * 86400;
  };
  const fmtDate = function (sec) { return sec ? new Date(sec * 1000).toLocaleString() : '—'; };
  const daysAgoText = function (sec) {
    const d = Math.floor((Date.now() / 1000 - sec) / 86400);
    return d < 1 ? tr('today') : escapeHtml(tr('daysAgo').replace('%1', d));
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
      let html = '<section class="group' + (g.closed ? ' closed' : '') + '" data-i="' + gi + '"><h2>'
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
  function renderModal() {
    const built = window.SEARCH_BUILT_AT || 0;
    const wm = window.WIKIS_MTIME || 0;
    let liveRow = '';
    if (CAN_LIVE && groups.some(function (g) { return g.live; })) {
      const refreshed = groups.filter(function (g) { return g.live && g.live.source === 'data' && g.live.stamp > g.meta.dataMtime; }).length;
      let dd;
      if (writeErr) dd = escapeHtml(tr('writeFailed')) + ' — ' + escapeHtml(writeErr);
      else if (writeDirty || needOwnPick) dd = escapeHtml(tr('refreshedNote').replace('%1', refreshed).replace('%2', groups.length))
        + ' <button type="button" class="linklike" data-act="writeown" title="' + escapeHtml(tr('writeBtnTitle')) + '">' + escapeHtml(tr('writeBtn')) + '</button>';
      else if (writeAt) dd = escapeHtml(tr('writtenNote')) + ' ' + escapeHtml(fmtDate(writeAt));
      else dd = escapeHtml(tr('upToDate'));
      liveRow = '<dt>' + escapeHtml(tr('liveRefreshRow')) + '</dt><dd>' + dd + '</dd>';
    }
    let html = '<dl class="statusgrid">'
      + '<dt>' + escapeHtml(tr('builtAt')) + '</dt><dd>' + escapeHtml(fmtDate(built)) + '</dd>'
      + '<dt>' + escapeHtml(tr('wikisEdited')) + '</dt><dd>' + escapeHtml(fmtDate(wm))
      + (wm > built ? ' <span class="warnmark" title="' + escapeHtml(tr('editedSinceBuild')) + '">⚠</span>' : '') + '</dd>'
      + liveRow + '</dl>';
    groups.forEach(function (g, gi) {
      const m = g.meta, live = g.live;
      let src;
      if (live && live.pages && live.source === 'data') src = escapeHtml(tr('sourceLiveData'));
      else if (live && live.pages) src = escapeHtml(tr('sourceLive'));
      else if (live && live.error) src = escapeHtml(tr('sourceLiveFailed')) + (live.error ? ' — ' + escapeHtml(live.error) : '');
      else if (live) src = escapeHtml(tr('sourceLiveIdle'));
      else src = escapeHtml(m.sourcePath === 'data.js' ? tr('sourceData') : tr('sourceWalked'));
      let age;
      if (live && live.walking) age = '<dt>' + escapeHtml(tr('walkedLabel')) + '</dt><dd>' + escapeHtml(tr('walking')) + '</dd>';
      else if (live && live.pages) {
        const newest = live.source === 'data' ? live.stamp : g.pages.reduce(function (a, p) { return Math.max(a, p.mtime); }, 0);
        age = '<dt>' + escapeHtml(tr('walkedLabel')) + '</dt><dd>' + escapeHtml(fmtDate(newest)) + ' · ' + daysAgoText(newest) + '</dd>';
      } else age = '<dt>' + escapeHtml(tr('builtLabel')) + '</dt><dd>' + escapeHtml(fmtDate(m.dataMtime)) + ' · ' + daysAgoText(m.dataMtime) + '</dd>';
      let acts = '';
      if (CAN_LIVE) { // plan §7: the live UI is strictly additive — nothing here exists without the API
        const abtn = function (act, label, title) {
          return '<button type="button" class="linklike liveact" data-act="' + act + '" data-i="' + gi + '"'
            + (title ? ' title="' + escapeHtml(title) + '"' : '') + '>' + escapeHtml(label) + '</button>';
        };
        acts = live
          ? abtn('rewalk', '↻', tr('rewalkTitle')) + abtn('forget', tr('forget'), tr('forgetTitle'))
          : abtn('pick', tr('pickFolder'));
      }
      html += '<div class="wstatus"><h3>' + escapeHtml(m.name)
        + (staleOf(g) ? ' <span class="warnmark" title="' + escapeHtml(tr('staleTitle').replace('%1', staleAfterDays)) + '">⚠</span>' : '')
        + '</h3><dl class="statusgrid">'
        + '<dt>' + escapeHtml(tr('pathLabel')) + '</dt><dd>' + escapeHtml(m.path) + '</dd>'
        + '<dt>' + escapeHtml(tr('sourceLabel')) + '</dt><dd>' + src + '</dd>'
        + age
        + '</dl>'
        + (acts ? '<div class="liveacts">' + acts + '</div>' : '')
        + '</div>';
    });
    if (CAN_LIVE && groups.some(function (g) { return g.live; })) {
      html += '<div class="liveacts"><button type="button" class="linklike" data-act="rewalkall">↻ ' + escapeHtml(tr('rewalkAll')) + '</button></div>';
    }
    el('modalBody').innerHTML = html;
  }
  function openModal() { el('modal').classList.remove('hidden'); el('modalClose').focus(); }
  function closeModal() { el('modal').classList.add('hidden'); }

  // ---------- live folders (File System Access API — Chromium/Edge only; plan §7) ----------
  // Strictly additive: every entry point checks CAN_LIVE, so Firefox/Safari never see a button.
  // Read-only throughout (mode 'read'): this tool never writes to the wikis (AGENTS.md).
  const CAN_LIVE = typeof showDirectoryPicker === 'function';
  const IDB = { // handle persistence, pattern copied [bare-metal-markdown-wiki/app.js:1854]; DB name = repo name, record key = wiki name (plan §7).
    db: null,   // under file:// one IndexedDB is shared machine-wide: two copies of this tool with same-named wikis share handles — fine, noted in README.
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
  async function kbUnder(h) { // copied, simplified [bare-metal-markdown-wiki/app.js:1942]: the picker points at the wiki folder — articles/ when there is one (the same folder build.sh walks), the folder itself otherwise
    try { return await h.getDirectoryHandle('articles'); }
    catch (e) { return h; }
  }
  async function walkKb(kb) { // every *.md under the KB folder; slug = path minus .md — the same shape build.sh's articles/ walk emits
    const out = [];
    async function rec(dir, prefix) {
      for await (const e of dir.values()) {
        if (e.kind === 'directory') { await rec(e, prefix + e.name + '/'); continue; }
        if (!/\.md$/.test(e.name)) continue;
        const f = await e.getFile();
        out.push({ slug: prefix + e.name.slice(0, -3), text: (await f.text()).replace(/\r\n/g, '\n'), mtime: Math.floor(f.lastModified / 1000) });
      }
    }
    await rec(kb, '');
    return out;
  }
  async function readWikiData(h) { // the wiki's own data.js as it sits on the share: { stamp, pages }, or null when absent/unreadable/unparseable — the articles/ walk takes over. Parsing mirrors readSnapshotFile [bare-metal-markdown-wiki/app.js:1051] and build.sh's fast path, the legacy unquoted-keys fallback included
    let text, fileMtime = 0;
    try {
      const f = await (await h.getFileHandle('data.js')).getFile();
      fileMtime = Math.floor(f.lastModified / 1000);
      text = await f.text();
    } catch (e) { return null; }
    const m = /window\.PAGES_BUNDLED\s*=\s*(\[[\s\S]*\]);?\s*$/.exec(text);
    if (!m) return null;
    let list;
    try { list = JSON.parse(m[1]); }
    catch (e) { // data.js built before the wiki could read itself back: its keys were unquoted then, which JSON refuses
      list = []; const re = /\{\s*slug\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*mtime\s*:\s*(\d+)\s*,\s*content\s*:\s*"([^"]*)"\s*\}/g; let e2;
      while ((e2 = re.exec(m[1]))) { try { list.push({ slug: JSON.parse('"' + e2[1] + '"'), mtime: +e2[2], content: e2[3] }); } catch (e3) {} } // an entry that will not decode is left out
      if (!list.length && !/^\s*\[\s*\]\s*$/.test(m[1])) return null; // entries this page cannot make sense of at all: not a file to trust
    }
    const pages = [];
    list.forEach(function (p) { if (p && p.slug) pages.push({ slug: p.slug, mtime: p.mtime || 0, content: p.content || '' }); });
    if (!pages.length) return null;
    const s = /window\.PAGES_BUILT_AT\s*=\s*(\d+)/.exec(text);
    return { stamp: s ? +s[1] : fileMtime, pages: pages };
  }
  function applyLive(g) { g.pages = (g.live && g.live.pages) ? g.live.pages : g.built; } // the live folder is the truth for its wiki; a failed walk leaves the built entries up
  function renderAll() { renderChips(); renderResults(); renderModal(); }
  async function liveWalk(g, h) { // permission → the wiki's data.js fast path, else the articles/ walk → replace this wiki's entries; any failure keeps what is on screen and notes why in the modal (plan §7)
    const prev = g.live;
    const st = { handle: h, pages: prev && prev.pages, error: '', walking: true, source: '', stamp: 0 }; // a re-walk failure keeps the last good live pages; a first-pick failure shows the built ones
    g.live = st;
    renderAll();
    try {
      let perm = await h.queryPermission({ mode: 'read' });
      if (perm !== 'granted') perm = await h.requestPermission({ mode: 'read' }); // Chrome re-prompts once per wiki per session — inherent to the API, documented
      if (perm === 'granted') {
        const wd = await readWikiData(h); // the wiki's own data.js first: one file read, the same fast path build.sh takes
        if (wd) {
          st.source = 'data'; st.stamp = wd.stamp;
          if (wd.stamp > g.meta.dataMtime) { // "updated its data.js since the last build" — the only thing that moves the index and schedules our own write-back
            st.pages = wd.pages.map(function (p) { return mkPage({ wiki: g.meta.name, slug: p.slug, mtime: p.mtime }, b64toUtf8(p.content)); });
            queueWrite();
          }
        } else {
          st.source = 'walk'; // no parseable data.js: the articles/ walk
          const kb = await kbUnder(h);
          st.pages = (await walkKb(kb)).map(function (p) { return mkPage({ wiki: g.meta.name, slug: p.slug, mtime: p.mtime }, p.text); });
        }
      } else st.error = tr('liveDenied');
    } catch (e) {
      st.error = String((e && e.message) || e);
    }
    st.walking = false;
    if (g.live !== st) return; // forgotten or re-picked while walking: drop this result instead of writing over the newer state
    applyLive(g);
    renderAll();
  }
  async function pickLive(g) {
    // Chrome only accepts short token-ish ids (≤32 chars), so hash this wiki's name rather than
    // slug it: the id makes the dialog reopen where this wiki last picked [bare-metal-markdown-wiki/app.js:1949–1952]
    let hid = 7; for (const ch of g.meta.name) hid = (Math.imul(hid, 31) + ch.charCodeAt(0)) >>> 0;
    let h;
    try { h = await showDirectoryPicker({ mode: 'read', id: 'w' + hid.toString(36) }); }
    catch (e) { return; } // the user cancelled: nothing changes
    try { await IDB.set(g.meta.name, h); } catch (e) {} // storage refused: the walk still works for this session
    await liveWalk(g, h);
  }
  async function forgetLive(g) {
    try { await IDB.del(g.meta.name); } catch (e) {}
    g.live = null;
    applyLive(g);
    renderAll();
  }
  async function restoreLive() { // plan §7: built results are already painted; now each remembered handle walks in turn, sequentially
    if (!CAN_LIVE) return;
    for (const g of groups) {
      let h;
      try { h = await IDB.get(g.meta.name); } catch (e) { continue; } // storage unavailable: stay on the built entries
      if (h) await liveWalk(g, h);
    }
  }
  function checkLive() { // the focus path: re-check the handles already live, skipping while a walk is in flight
    if (!CAN_LIVE || groups.some(function (g) { return g.live && g.live.walking; })) return;
    groups.forEach(function (g) { if (g.live) liveWalk(g, g.live.handle); });
  }

  // ---------- writing our own data.js back on the fly (the wiki's mirror logic) ----------
  // The wiki keeps its data.js a live mirror of its folder: reconciled after every scan, written
  // debounced, skipped when nothing moved [bare-metal-markdown-wiki/app.js:1010–1112]. We keep ours
  // a live mirror of the wikis': when a wiki's data.js advances since the build, the refreshed index
  // is written back to this tool's own data.js, so anyone opening the page from this folder gets the
  // fresh index without running build.sh. The wikis themselves stay read-only (AGENTS.md).
  const dirKey = 'self ' + location.pathname.replace(/[^/]*$/, ''); // file:// gives every local page one shared IndexedDB, so key the tool's own folder by this page's folder: two installs must not write over each other's data.js [bare-metal-markdown-wiki/app.js:1853]
  let writeDirty = false, writeQueued = false, writeBusy = false, needOwnPick = false, writeAt = 0, writeErr = '';
  function queueWrite() { // a burst of refreshes is one write, and the write waits for them to land — queueSnapshot's pattern [bare-metal-markdown-wiki/app.js:1068]
    writeDirty = true;
    ownFolder().then(function (h) { needOwnPick = !h; renderAll(); }); // the modal offers the write right away; the button when this folder was never picked
    if (writeQueued || writeBusy) return;
    writeQueued = true;
    setTimeout(function () { writeQueued = false; doWrite(); }, 2500);
  }
  async function ownFolder() {
    try { return await IDB.get(dirKey); } catch (e) { return null; }
  }
  async function doWrite() {
    if (!writeDirty || writeBusy) return;
    writeBusy = true;
    try {
      const h = await ownFolder();
      if (!h) { needOwnPick = true; return; } // no gesture available: the modal's button supplies one
      let perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await h.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') await writeText(h);
      else writeErr = tr('liveDenied');
    } catch (e) {
      writeErr = String((e && e.message) || e);
    } finally {
      writeBusy = false;
      if (writeDirty) queueWrite(); // a refresh that arrived mid-write is not lost
      renderAll();
    }
  }
  async function writeOwn() { // the modal's button: the picker needs the click's user gesture, so this is the one write path that opens it
    let hid = 7; for (const ch of dirKey) hid = (Math.imul(hid, 31) + ch.charCodeAt(0)) >>> 0;
    let h;
    try { h = await showDirectoryPicker({ mode: 'readwrite', id: 't' + hid.toString(36) }); }
    catch (e) { return; } // cancelled
    try { await IDB.set(dirKey, h); } catch (e) {}
    needOwnPick = false;
    writeErr = '';
    await doWrite();
  }
  async function writeText(h) { // serialize the merged index and write <tool folder>/data.js — writeSnapshot's shape [bare-metal-markdown-wiki/app.js:1075]
    let wikisMtime = window.WIKIS_MTIME || Math.floor(Date.now() / 1000);
    try { wikisMtime = Math.floor((await (await h.getFileHandle('wikis.js')).getFile()).lastModified / 1000); } catch (e) {} // keep the loaded value when wikis.js is unreadable
    const text = serializeIndex(wikisMtime);
    // shortcut: the write is not merged against a concurrent build.sh run — both derive from the same
    // sources, so a lost write is recovered by the next one; add a read-merge if that ever bites
    const w = await (await h.getFileHandle('data.js', { create: true })).createWritable();
    await w.write(text);
    await w.close();
    groups.forEach(function (g) { // what we just wrote is the new baseline
      g.built = g.pages;
      if (g.live && g.live.source === 'data' && g.live.stamp > g.meta.dataMtime) { g.meta.dataMtime = g.live.stamp; g.meta.pages = g.pages.length; }
    });
    writeDirty = false; needOwnPick = false; writeErr = ''; writeAt = Math.floor(Date.now() / 1000);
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
    el('modalBody').addEventListener('click', function (e) { // the live action buttons are re-rendered, so they delegate here
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'writeown') { writeOwn(); return; }
      if (act === 'rewalkall') {
        (async function () { for (const g of groups) if (g.live) await liveWalk(g, g.live.handle); })();
        return;
      }
      const g = groups[+b.dataset.i];
      if (!g) return;
      if (act === 'pick') pickLive(g);
      else if (act === 'rewalk') liveWalk(g, g.live.handle);
      else if (act === 'forget') forgetLive(g);
    });
    document.addEventListener('click', function (e) { if (e.target.closest('.warnlink')) openModal(); });
    document.addEventListener('keydown', function (e) {
      if (isSearchShortcut(e, /mac/i.test(navigator.platform || ''))) { e.preventDefault(); el('q').focus(); el('q').select(); }
      else if (e.key === 'Escape' && !el('modal').classList.contains('hidden')) closeModal();
    });
    window.addEventListener('focus', checkLive); // re-check the live folders when the tab regains focus — the wiki's refreshLive-on-focus [bare-metal-markdown-wiki/app.js:2409]
    if (CAN_LIVE) restoreLive(); // built results are already painted; remembered handles walk in behind them
  }
  init();
})();