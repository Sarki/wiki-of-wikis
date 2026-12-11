'use strict';
/* test-search.js — page behaviour, opened via file:// like the wiki's browser tests.
   Needs: npm i && npx playwright install chromium. Run: node test-search.js. Exits non-zero on failure.
   Every test builds a throwaway page dir from test-fixtures/ — never a real share, never the repo's wikis.js. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const ROOT = __dirname;
const FIX = path.join(ROOT, 'test-fixtures');

// Build a throwaway page: copies of the app + a wikis.js pointing at the fixtures (absolute paths,
// so it works from a temp dir) + a fresh search-index.js. opts patch it after the build to fabricate
// staleness / edited-since-build / no-index states — tests never wait for real time to pass.
function makePage(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wow-page-'));
  for (const f of ['index.html', 'app.js', 'style.css']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  const search = { maxResults: opts.maxResults || 200, staleAfterDays: 30, warningsEnabled: opts.warningsEnabled !== false };
  const entries = [
    ['A', path.join(FIX, 'wiki-a')], ['B', path.join(FIX, 'wiki-b')], ['Broken', path.join(FIX, 'wiki-broken')],
    ['Legacy', path.join(FIX, 'wiki-legacy')], ['Spacey', path.join(FIX, 'Wiki Space')],
  ];
  // extra wikis the test owns: temp dirs beside the page (deterministic name: <page dir>/wikis-<name>),
  // seeded with a data.js older than "now" — the test rewrites it before scanning to fake a rebuild
  (opts.extraWikis || []).forEach(function (w) {
    w.dir = path.join(dir, 'wikis-' + w.name);
    fs.mkdirSync(w.dir, { recursive: true });
    entries.push([w.name, w.dir]);
    fs.writeFileSync(path.join(w.dir, 'data.js'), liveDataJs(Math.floor(Date.now() / 1000) - 86400, 'BuiltOld', w.text || 'liveold built page\n'));
  });
  fs.writeFileSync(path.join(dir, 'wikis.js'), 'window.WIKIS = [\n'
    + entries.map(function (e) { return '  {"name": "' + e[0] + '", "path": ' + JSON.stringify(e[1]) + '}'; }).join(',\n')
    + '\n];\nwindow.SEARCH = ' + JSON.stringify(search) + ';\n'
    + (opts.site ? 'window.SITE = ' + JSON.stringify(opts.site) + ';\n' : '')
    + (opts.wikiUi ? 'window.WIKI_UI = ' + JSON.stringify(opts.wikiUi) + ';\n' : ''));
  if (!opts.noData) {
    const r = spawnSync(path.join(ROOT, 'build.sh'), [path.join(dir, 'wikis.js'), path.join(dir, 'search-index.js')], { encoding: 'utf8' });
    assert.equal(r.status, 0, 'fixture build failed: ' + r.stderr);
    let text = fs.readFileSync(path.join(dir, 'search-index.js'), 'utf8');
    if (opts.staleDays) text = text.replace(/"dataMtime":\d+/g, '"dataMtime":' + (Math.floor(Date.now() / 1000) - opts.staleDays * 86400));
    if (opts.editedSince) text = text.replace(/window\.WIKIS_MTIME=\d+;/, 'window.WIKIS_MTIME=' + (Number(/window\.SEARCH_BUILT_AT=(\d+);/.exec(text)[1]) + 100) + ';');
    fs.writeFileSync(path.join(dir, 'search-index.js'), text);
  }
  return dir;
}

const tests = [];
function test(name, opts, fn) { tests.push({ name: name, opts: opts, fn: fn }); }

// Fake File System Access API for tests: only the tool's own folder is ever picked now (live mode
// reads the wikis over <script src="file://…"> tags from real temp dirs), so the shim fakes one
// readwrite handle + its writes. Real handles are structured-cloneable, so IndexedDB can hold them;
// fakes carry functions and cannot — the shim stores the tree as data and rebuilds the handle on
// read, emulating exactly that. IndexedDB under file:// itself is the real thing.
function fsaScript(perms, ownTree) {
  perms = perms || { query: 'granted', request: 'granted' };
  return `(function () {
    const ownTree = ${JSON.stringify(ownTree || {})};
    const perms = ${JSON.stringify(perms)};
    const written = {}; // the fake disk: what createWritable lands, by file name
    function mkFile(name, text) {
      return {
        kind: 'file', name: name, __fsa: true,
        async getFile() {
          const t = (name in written) ? written[name] : text;
          return { text: async function () { return t; }, lastModified: Date.now() };
        },
        async createWritable() {
          const parts = [];
          return {
            async write(t) { parts.push(t); },
            async close() { written[name] = parts.join(''); (window.__writes = window.__writes || []).push(written[name]); }
          };
        }
      };
    }
    function mkDir(node) {
      return {
        kind: 'directory', name: 'tool', __fsa: true, __fsaTree: node,
        async *values() { for (const n of Object.keys(node)) yield typeof node[n] === 'string' ? mkFile(n, node[n]) : mkDir(node[n]); },
        async getDirectoryHandle(n) {
          const c = node[n];
          if (typeof c !== 'object' || !c) throw Object.assign(new Error('not a directory'), { name: 'NotFoundError' });
          return mkDir(c);
        },
        async getFileHandle(n, o) {
          if (typeof node[n] === 'string' || (o && o.create)) return mkFile(n, typeof node[n] === 'string' ? node[n] : '');
          throw Object.assign(new Error('not a file'), { name: 'NotFoundError' });
        },
        async queryPermission() { return perms.query; },
        async requestPermission() { return perms.request; }
      };
    }
    window.showDirectoryPicker = function () { return Promise.resolve(mkDir(ownTree)); }; // the one picker: the tool's own folder, readwrite
    const realGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      const r = realGet.call(this, k);
      Object.defineProperty(r, 'result', { configurable: true, get: function () {
        const v = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result').get.call(r);
        return v && v.__fsaTree ? mkDir(v.__fsaTree) : v;
      } });
      return r;
    };
    const realTx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (nm, mode) {
      const t = realTx.call(this, nm, mode);
      const realOS = t.objectStore.bind(t);
      t.objectStore = function (n) {
        const s = realOS(n);
        if (String(mode).indexOf('readwrite') !== -1) {
          const realPut = s.put.bind(s);
          s.put = function (v, k) { return realPut.call(s, v && v.__fsa ? { __fsaTree: v.__fsaTree } : v, k); }; // the handle carries its own tree
        }
        return s;
      };
      return t;
    };
  })();`;
}

function liveDataJs(stamp, slug, text) { // a wiki-shaped data.js: PAGES_BUILT_AT + PAGES_BUNDLED, build.sh conventions
  return 'window.PAGES_BUILT_AT=' + stamp + ';\nwindow.PAGES_BUNDLED=[\n'
    + '{"slug":"' + slug + '","mtime":1796130235,"content":"' + Buffer.from('# ' + slug + '\n' + text).toString('base64') + '"}\n];\n';
}

async function typeUntilHit(page, q) { // live walks are async (permission round-trip + folder walk): poll until the replacement lands
  for (let i = 0; i < 100; i++) {
    await page.fill('#q', q);
    if (await page.locator('.hit').count()) return;
    await page.waitForTimeout(50);
  }
  assert.fail('no hit for "' + q + '" within 5s');
}

// ---------- build mode: the happy path ----------
test('empty query: hint line with page and wiki counts', {}, async function (page) {
  const t = await page.textContent('#results');
  assert.ok(t.includes('Type to search 8 pages across 5 wikis.'), t);
  assert.equal(await page.locator('.chip').count(), 5, 'one chip per indexed wiki');
});

test('query: grouped results, <mark> highlighting, deep-link href, new tab', {}, async function (page) {
  await page.fill('#q', 'router');
  const hit = page.locator('.hit').first();
  assert.ok(await hit.count() >= 1, 'at least one hit');
  const header = await page.locator('.group h2').first().textContent();
  assert.ok(header.includes('A'), 'grouped under wiki A: ' + header);
  assert.ok((await hit.innerHTML()).includes('<mark>router</mark>'), 'query marked in the snippet');
  const href = await hit.getAttribute('href');
  assert.ok(href.endsWith('/wiki-a/index.html#Home'), 'deep link: ' + href);
  assert.equal(await hit.getAttribute('target'), '_blank');
  assert.equal(await hit.getAttribute('rel'), 'noopener');
});

test('subfolder slug: encoded in the hash, crumb shows folder / title', {}, async function (page) {
  await page.fill('#q', 'subfolder');
  const hit = page.locator('.hit').first();
  assert.equal(await hit.count(), 1);
  assert.ok((await hit.getAttribute('href')).endsWith('#Guides%2FDeep'), 'slug percent-encoded');
  assert.ok((await hit.textContent()).includes('Guides / Deep Guide'), 'crumb: folder / H1 title');
});

test('chip toggle filters that wiki and flips aria-pressed', {}, async function (page) {
  await page.fill('#q', 'page');
  assert.equal(await page.locator('.group').count(), 2, 'A and B match');
  await page.click('.chip[data-i="1"]'); // B off
  assert.equal(await page.getAttribute('.chip[data-i="1"]', 'aria-pressed'), 'false');
  assert.equal(await page.locator('.group').count(), 1, 'B results gone');
  await page.click('.chip[data-i="1"]'); // back on
  assert.equal(await page.locator('.group').count(), 2);
});

test('maxResults cap: note says showing X of Y', { maxResults: 2 }, async function (page) {
  await page.fill('#q', 'page'); // 4 matches across A and B
  assert.equal(await page.locator('.hit').count(), 2, 'capped');
  assert.equal((await page.textContent('.note')).trim(), 'showing 2 of 4 matches');
});

test('layout: title and buttons in the corners, the search column stays comfortable', {}, async function (page) {
  const dims = await page.evaluate(() => ({
    vw: window.innerWidth,
    main: Math.round(document.querySelector('main').getBoundingClientRect().width),
    header: Math.round(document.querySelector('header').getBoundingClientRect().width),
    search: Math.round(document.querySelector('.searchcol').getBoundingClientRect().width),
  }));
  assert.ok(dims.main > dims.vw - 60, 'results nearly full width: ' + JSON.stringify(dims));
  assert.ok(dims.header > dims.vw - 60, 'header spans the width (title/buttons in the corners): ' + JSON.stringify(dims));
  assert.ok(Math.abs(dims.search - dims.vw * 0.6) < 2, 'the search takes ~60% of the window: ' + JSON.stringify(dims));
});

test('results: per-wiki collapse/expand, and the state survives the next query', {}, async function (page) {
  await page.fill('#q', 'page'); // A and B, two hits each
  assert.equal(await page.locator('.hit').count(), 4);
  await page.click('.group[data-i="0"] .grouphdr');
  assert.equal(await page.getAttribute('.group[data-i="0"] .grouphdr', 'aria-expanded'), 'false');
  assert.equal(await page.locator('.hit').count(), 2, "wiki A's hits hidden");
  assert.ok((await page.textContent('.group[data-i="0"] h2')).includes('A'), 'the group header stays');
  await page.click('.group[data-i="0"] .grouphdr');
  assert.equal(await page.locator('.hit').count(), 4, 'expanded again');
  await page.click('.group[data-i="0"] .grouphdr'); // collapse again, then a new query
  await page.fill('#q', 'router'); // only A matches — collapsed, so nothing renders…
  assert.equal(await page.locator('.group').count(), 1, 'the matching group is still there');
  assert.equal(await page.locator('.hit').count(), 0, '…but stays collapsed');
});

test('results: collapse/expand all', {}, async function (page) {
  await page.fill('#q', 'page');
  await page.click('[data-all="collapse"]');
  assert.equal(await page.locator('.hit').count(), 0, 'everything collapsed');
  assert.equal(await page.locator('.grouphdr[aria-expanded="false"]').count(), 2, 'both headers say collapsed');
  await page.click('[data-all="expand"]');
  assert.equal(await page.locator('.hit').count(), 4, 'everything back');
});

test('Ctrl+K focuses the search box', {}, async function (page) {
  await page.keyboard.press('Control+K');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q');
});

test('theme toggle: System → Light → Dark cycle, title explains, survives reload', {}, async function (page) {
  assert.equal(await page.getAttribute('html', 'data-theme'), null, 'system mode sets no attribute');
  assert.ok((await page.getAttribute('#themeBtn', 'title')).includes('Theme: System (click for Light)'));
  assert.ok(await page.locator('.theme-btn .i-system').isVisible(), 'system icon shown'); // the wiki's icons, not misleading glyphs
  await page.click('#themeBtn');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.ok(await page.locator('.theme-btn .i-light').isVisible(), 'light icon shown');
  assert.ok(!(await page.locator('.theme-btn .i-system').isVisible()), 'system icon hidden');
  await page.click('#themeBtn');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.ok(await page.locator('.theme-btn .i-dark').isVisible(), 'dark icon shown');
  const bgDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.click('#themeBtn'); // dark → system
  assert.equal(await page.getAttribute('html', 'data-theme'), null);
  await page.click('#themeBtn'); // system → light, stored
  await page.reload();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light', 'stored theme survives reload');
  assert.ok(await page.locator('.theme-btn .i-light').isVisible(), 'icon follows the stored theme');
  const bgLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.notEqual(bgDark, bgLight, 'forced themes actually repaint the page');
});

// ---------- status modal + staleness (P3) ----------
test('status modal: build info, per-wiki path and source, Esc closes', {}, async function (page) {
  await page.click('#statusBtn');
  assert.equal(await page.locator('#modal.hidden').count(), 0, 'modal open');
  const body = await page.textContent('#modalBody');
  assert.ok(body.includes('Search index built'), 'build stamp line');
  assert.ok(body.includes('wiki-a'), 'per-wiki path shown');
  assert.ok(body.includes('data.js (snapshot)'), 'source shown for the fast-path wiki');
  assert.ok(body.includes('articles/ (walked)'), 'source shown for the walked wiki');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal.hidden').count(), 1, 'Esc closes');
});

test('stale snapshots: ⚠ on chip and in the modal, title explains the threshold', { staleDays: 45, locale: 'en-US' }, async function (page) {
  const chip = await page.innerHTML('.chip[data-i="0"]');
  assert.ok(chip.includes('⚠'), 'chip carries the badge');
  const title = await page.getAttribute('.chip[data-i="0"]', 'title'); // the attribute lives on the button, not in its innerHTML
  assert.ok(title.includes('older than 30 days'), 'title names the threshold: ' + title);
  await page.click('#builtLine');
  const body = await page.textContent('#modalBody');
  assert.ok(body.includes('45 days ago'), 'modal shows the age');
});

test('warningsEnabled: false silences the staleness badge without a rebuild', { staleDays: 45, warningsEnabled: false }, async function (page) {
  const chips = await page.innerHTML('#chips');
  assert.ok(!chips.includes('⚠'), 'no badges');
});

test('wikis.js edited since the build: ⚠ in the modal', { editedSince: true }, async function (page) {
  await page.click('#statusBtn');
  const body = await page.innerHTML('#modalBody');
  assert.ok(body.includes('⚠'), 'badge present');
  assert.ok(body.includes('edited since build — re-run the build'), 'title explains it');
});

// ---------- no index yet ----------
test('no search index: the page says to run the build, buttons still work', { noData: true }, async function (page) {
  const t = await page.textContent('#results');
  assert.ok(t.includes('No search index yet'), t);
  await page.click('#statusBtn'); // without an index these used to be dead: init bailed before wiring them
  assert.equal(await page.locator('#modal.hidden').count(), 0, 'the status button works');
  await page.keyboard.press('Escape');
  await page.click('#themeBtn');
  assert.ok((await page.getAttribute('#themeBtn', 'title')).includes('Light'), 'the theme button works');
});

// ---------- live mode: script-tag reads of each wiki's data.js, one readwrite write-back ----------
// The wikis are real temp dirs here (the scan reads them over <script src="file://…"> tags), so the
// fake FSA only fakes the tool-folder picker and its writes.

test('live UI is hidden when showDirectoryPicker is missing (Firefox/Safari)', { noApi: true }, async function (page) {
  assert.ok(await page.locator('#liveBtn').isHidden(), 'no live button at all');
  await page.click('#statusBtn');
  assert.ok(!(await page.textContent('#modalBody')).includes('live refresh'), 'and no live row in the modal');
});

test('live: a wiki data.js newer than the build refreshes the index and search-index.js is written', {
  extraWikis: [{ name: 'LiveD' }], fsa: {},
}, async function (page, dir) {
  fs.writeFileSync(path.join(dir, 'wikis-LiveD', 'data.js'), liveDataJs(Math.floor(Date.now() / 1000) + 86400, 'Fresh', 'freshfromdata page\n'));
  await page.click('#liveBtn'); // the fake picker grants readwrite on the tool folder
  await typeUntilHit(page, 'freshfromdata');
  assert.equal(await page.locator('.hit').count(), 1, 'the fresh page replaced the built one');
  await page.fill('#q', 'liveold');
  assert.ok((await page.textContent('#results')).includes('no results'), 'the built copy is gone, not added to');
  await page.waitForFunction(() => (window.__writes || []).length > 0); // the write lands after the scan's render
  const written = await page.evaluate(() => (window.__writes || [])[0]);
  assert.ok(written && written.includes('window.SEARCH_BUILT_AT='), 'search-index.js written in build format');
  assert.ok(written.includes(Buffer.from('# Fresh\nfreshfromdata page\n').toString('base64')), 'the fresh content round-trips');
  await page.click('#statusBtn');
  assert.ok((await page.textContent('#modalBody')).includes('search-index.js rewritten'), 'modal says so');
});

test('live: an older wiki data.js changes nothing and nothing is written', {
  extraWikis: [{ name: 'LiveO' }], fsa: {},
}, async function (page, dir) {
  fs.writeFileSync(path.join(dir, 'wikis-LiveO', 'data.js'), liveDataJs(1700000000, 'Stale', 'stale page\n'));
  // the click re-renders synchronously; mark the chips after it, and the scan's end-of-scan re-render
  // (fresh nodes, no mark) is the deterministic "scan finished" signal
  await page.evaluate(function () { document.querySelector('#liveBtn').click(); document.querySelector('.chip').__mark = 1; });
  await page.waitForFunction(() => !document.querySelector('.chip').__mark);
  assert.deepEqual(await page.evaluate(() => window.__writes || []), [], 'nothing written');
  await page.click('#statusBtn');
  assert.ok((await page.textContent('#modalBody')).includes('up to date'), 'the refresh line says up to date');
  await page.keyboard.press('Escape');
  await page.fill('#q', 'liveold');
  assert.equal(await page.locator('.hit').count(), 1, 'the built entry is what it was');
});

test('live: a denied write keeps the in-memory refresh and the modal says why', {
  extraWikis: [{ name: 'LiveP' }], fsa: { perms: { query: 'denied', request: 'denied' } },
}, async function (page, dir) {
  fs.writeFileSync(path.join(dir, 'wikis-LiveP', 'data.js'), liveDataJs(Math.floor(Date.now() / 1000) + 86400, 'Fresh', 'freshdenied page\n'));
  await page.click('#liveBtn');
  await typeUntilHit(page, 'freshdenied'); // the scan reads without permission: the refresh lands even when the write is denied
  await page.waitForFunction(() => document.getElementById('modalBody').textContent.includes('write permission needed'));
  await page.click('#statusBtn');
  assert.ok((await page.textContent('#modalBody')).includes('write permission needed'), 'modal asks for the gesture');
});

test('live: a fresh session where Chrome knows the folder but the write permission reset — the click the modal promises re-asks and writes, it does not toggle off', {
  extraWikis: [{ name: 'PermP', text: 'permgranted page\n' }], fsa: { perms: { query: 'prompt', request: 'granted' } },
}, async function (page, dir) {
  fs.writeFileSync(path.join(dir, 'wikis-PermP', 'data.js'), liveDataJs(Math.floor(Date.now() / 1000) + 86400, 'PermFresh', 'permgranted page\n'));
  await page.click('#liveBtn'); // session 1: pick the folder once, grant, write — Chrome now knows the folder
  await page.waitForFunction(() => (window.__writes || []).length > 0);
  await page.addInitScript(function () { try { localStorage.setItem('wow-live', '1'); } catch (e) {} }); // added after the runner's remove-wow-live script, so it wins on the next navigation
  await page.reload(); // session 2: the handle survives in IndexedDB, but the write permission is back to prompt
  await page.waitForFunction(() => document.getElementById('modalBody').textContent.includes('write permission needed')); // the load scan stalled without a gesture — the trap the modal warns about
  assert.ok(await page.evaluate(() => document.getElementById('liveBtn').classList.contains('on')), 'live is on');
  await page.click('#liveBtn'); // the click the modal promises: it re-asks
  await page.waitForFunction(() => (window.__writes || []).length > 0);
  assert.ok(await page.evaluate(() => document.getElementById('liveBtn').classList.contains('on')), 'and it stayed on — the click asked, it did not toggle off');
});

test('live: refusing the ask falls back to off — no endless prompting', {
  extraWikis: [{ name: 'PermD', text: 'permdenied page\n' }], fsa: { perms: { query: 'denied', request: 'denied' } },
}, async function (page, dir) {
  fs.writeFileSync(path.join(dir, 'wikis-PermD', 'data.js'), liveDataJs(Math.floor(Date.now() / 1000) + 86400, 'PermDen', 'permdenied page\n'));
  await page.click('#liveBtn'); // on: pick, ask — refused
  await page.waitForFunction(() => document.getElementById('modalBody').textContent.includes('write permission needed'));
  await page.click('#liveBtn'); // the modal's promise, answered with a refusal
  await page.waitForFunction(() => !document.getElementById('liveBtn').classList.contains('on'));
  assert.equal(await page.evaluate(() => localStorage.getItem('wow-live')), '0', 'live is off again — the next click starts fresh');
});

test('live: the written index records the stamp the scan used — a stale dataMtime re-dirties and rewrites on every reload', {
  extraWikis: [{ name: 'LoopP', text: 'loop page\n' }], fsa: {},
}, async function (page, dir) {
  const stamp = Math.floor(Date.now() / 1000) + 86400;
  fs.writeFileSync(path.join(dir, 'wikis-LoopP', 'data.js'), liveDataJs(stamp, 'LoopFresh', 'loop page\n')); // newer than the seed makePage built the index from (now−86400)
  await page.click('#liveBtn');
  await page.waitForFunction(() => (window.__writes || []).length > 0);
  const written = await page.evaluate(() => (window.__writes || [])[0]);
  const m = /"name":"LoopP".*?"dataMtime":(\d+)/.exec(written);
  assert.ok(m, 'meta line for LoopP found');
  assert.equal(Number(m[1]), stamp, 'the file carries the scan stamp, not the stale one it was built with');
});

test('results: the snippet shows the line before and after the match', {
  extraWikis: [{ name: 'Ctx', text: 'first line above\nthe router lives here\nlast line below\n' }],
}, async function (page) {
  await page.fill('#q', 'lives here');
  const snip = await page.locator('.hit').first().locator('.snip').textContent();
  assert.ok(snip.includes('first line above'), 'context line before: ' + snip);
  assert.ok(snip.includes('the router lives here'), 'the match line: ' + snip);
  assert.ok(snip.includes('last line below'), 'context line after: ' + snip);
  assert.equal(await page.locator('.hit').first().locator('.snip mark').count(), 1, 'the match still marked');
});

test('live: the button shows and hides its on-state (green pill)', { fsa: {} }, async function (page) {
  await page.click('#liveBtn');
  assert.ok((await page.getAttribute('#liveBtn', 'class')).includes('on'), 'on while live mode runs');
  await page.click('#liveBtn'); // clicking live again leaves the mode
  assert.ok(!(await page.getAttribute('#liveBtn', 'class')).includes('on'), 'the pill goes away when off');
});

test('relative ages follow the system locale, not a fixed English string', { staleDays: 45, locale: 'fr-FR' }, async function (page) {
  await page.click('#statusBtn');
  const body = await page.textContent('#modalBody');
  assert.ok(body.includes('il y a 45 jours'), 'French relative age: ' + body.slice(0, 240));
  assert.ok(!body.includes('45 days ago'), 'no English leak');
});

// ---------- i18n: WIKI_UI overrides → language pack → en fallback ----------

test('i18n: a pack and overrides translate the interface, en fills the gaps', {
  wikiUi: { language: 'de', languages: { de: { searchPlaceholder: 'Seiten suchen…', close: 'Schließen' } }, ui: { collapseAll: 'alles einklappen' } },
}, async function (page) {
  assert.ok((await page.getAttribute('#q', 'placeholder')).startsWith('Seiten suchen…'), 'the pack for the configured language wins');
  assert.ok((await page.getAttribute('#q', 'placeholder')).includes('Ctrl+K to focus'), 'the shortcut hint rides along, in en when untranslated');
  await page.click('#statusBtn');
  assert.equal(await page.textContent('#modalClose'), 'Schließen', 'the pack translates the close button');
  assert.ok((await page.textContent('#modalBody')).includes('Search index built'), 'untranslated keys fall back to en');
  await page.keyboard.press('Escape');
  await page.fill('#q', 'page');
  assert.ok((await page.textContent('.resultstools')).includes('alles einklappen'), 'ui overrides win over everything');
  assert.equal(await page.getAttribute('#chips', 'aria-label'), 'Wikis', 'a key with no de entry falls back to en');
});

test('i18n: a French browser gets the built-in fr pack with no WIKI_UI at all', { locale: 'fr-FR' }, async function (page) {
  assert.ok((await page.getAttribute('#q', 'placeholder')).includes('Rechercher une page… (Ctrl+K pour se concentrer)'));
  await page.click('#statusBtn');
  assert.equal(await page.textContent('#modalClose'), 'Fermer');
  assert.ok((await page.textContent('#modalBody')).includes('Index de recherche généré'), 'the whole modal is French');
  await page.keyboard.press('Escape');
});

test('groups: each wiki gets its own stable hue', { extraWikis: [{ name: 'HueOne' }, { name: 'HueTwo' }] }, async function (page) {
  await page.fill('#q', 'liveold');
  const hues = await page.evaluate(() => Array.from(document.querySelectorAll('.group')).map(s => s.style.getPropertyValue('--gh')));
  assert.equal(hues.length, 2, 'both groups rendered');
  assert.notEqual(hues[0], hues[1], 'the two wikis are told apart by color');
  const cardBorders = await page.evaluate(() => Array.from(document.querySelectorAll('.group .hit')).map(h => getComputedStyle(h).borderLeftColor));
  assert.equal(new Set(cardBorders).size, 2, 'each card\'s left edge wears its wiki\'s color');
});

test('the ✕ clear button shows with text in any browser, and clears + refocuses', {}, async function (page) {
  assert.equal(await page.locator('#clearBtn.show').count(), 0, 'hidden while empty');
  await page.fill('#q', 'wiki');
  assert.ok(await page.locator('#clearBtn').isVisible(), 'visible with text');
  await page.click('h1'); // blur: Chromium's native ✕ would vanish here — ours must not
  assert.ok(await page.locator('#clearBtn').isVisible(), 'still visible after blur');
  await page.click('#clearBtn');
  assert.equal(await page.inputValue('#q'), '', 'value cleared');
  assert.equal(await page.locator('#clearBtn.show').count(), 0, 'hidden again');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q', 'focus returned to the input');
});

test('bootstrap: with no search-index.js, live mode builds and writes it from the wikis\' data.js', { noData: true, fsa: {}, extraWikis: [{ name: 'Boot', text: 'bootstrapped page text\n' }] }, async function (page, dir) {
  fs.writeFileSync(path.join(dir, 'wikis-Boot', 'data.js'), liveDataJs(Math.floor(Date.now() / 1000) + 86400, 'BootPage', 'bootstrapped page text\n'));
  assert.ok((await page.textContent('#results')).includes('press live'), 'the hint points at live while there is no index');
  await page.click('#liveBtn');
  await page.waitForFunction(() => (window.__writes || []).length > 0);
  const written = await page.evaluate(() => (window.__writes || [])[0]);
  assert.ok(written.includes(Buffer.from('# BootPage\nbootstrapped page text\n').toString('base64')), 'the bootstrap wrote the fresh page: ' + written.slice(0, 200));
  assert.ok(written.includes('"name":"Boot"'), 'the meta carries the wiki');
  await typeUntilHit(page, 'bootstrapped'); // the in-memory index works right after the write, no reload needed
  assert.ok((await page.locator('.hit').count()) >= 1, 'the bootstrapped page is searchable');
});

// ---------- SITE: name + logo ----------

test('SITE: name and logo personalize the page', { site: { name: 'Acme Wikis', logo: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E' } }, async function (page) {
  assert.equal(await page.title(), 'Acme Wikis');
  assert.equal((await page.textContent('#brand')).trim(), 'Acme Wikis');
  assert.ok(await page.locator('#brandLogo').isVisible(), 'the logo shows');
});

test('SITE: unset keeps the default name and no logo', {}, async function (page) {
  assert.equal(await page.title(), 'wiki-of-wikis');
  assert.equal((await page.textContent('#brand')).trim(), 'wiki-of-wikis');
  assert.ok(!(await page.locator('#brandLogo').isVisible()), 'no logo without config');
});

async function main() {
  const browser = await chromium.launch();
  let pass = 0, fail = 0;
  for (const t of tests) {
    const dir = makePage(t.opts);
    const page = await browser.newPage({ locale: t.opts.locale || 'en-US' }); // pin the locale: the container's default is French, and fr is a built-in pack now — locale-dependent assertions must opt in
    try {
      // headless chromium exposes showDirectoryPicker natively, so "no API" has to be simulated:
      // shadow it with undefined, exactly the Firefox/Safari shape the app's feature check sees
      if (t.opts.noApi) await page.addInitScript(function () { Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true, writable: true }); });
      if (t.opts.fsa) await page.addInitScript(fsaScript(t.opts.fsa.perms, t.opts.fsa.ownTree));
      await page.addInitScript(function () { try { localStorage.removeItem('wow-live'); } catch (e) {} }); // file:// shares localStorage: one test's live mode must not leak into the next's startup
      await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
      await t.fn(page, dir);
      pass++; console.log('ok   ' + t.name);
    } catch (e) {
      fail++; console.log('FAIL ' + t.name + '\n     ' + String(e.message).split('\n').join('\n     '));
    } finally { await page.close(); }
  }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });