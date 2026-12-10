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
// so it works from a temp dir) + a fresh data.js. opts patch data.js after the build to fabricate
// staleness / edited-since-build / no-index states — tests never wait for real time to pass.
function makePage(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wow-page-'));
  for (const f of ['index.html', 'app.js', 'style.css']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  const search = { maxResults: opts.maxResults || 200, staleAfterDays: 30, warningsEnabled: opts.warningsEnabled !== false };
  const entries = [
    ['A', path.join(FIX, 'wiki-a')], ['B', path.join(FIX, 'wiki-b')], ['Broken', path.join(FIX, 'wiki-broken')],
    ['Legacy', path.join(FIX, 'wiki-legacy')], ['Spacey', path.join(FIX, 'Wiki Space')],
  ];
  if (opts.liveWiki) entries.push([opts.liveWiki.name, path.join(FIX, 'wiki-b')]); // a 6th wiki whose live folder the test picks (or not)
  fs.writeFileSync(path.join(dir, 'wikis.js'), 'window.WIKIS = [\n'
    + entries.map(function (e) { return '  {"name": "' + e[0] + '", "path": ' + JSON.stringify(e[1]) + '}'; }).join(',\n')
    + '\n];\nwindow.SEARCH = ' + JSON.stringify(search) + ';\n');
  if (!opts.noData) {
    const r = spawnSync(path.join(ROOT, 'build.sh'), [path.join(dir, 'wikis.js'), path.join(dir, 'data.js')], { encoding: 'utf8' });
    assert.equal(r.status, 0, 'fixture build failed: ' + r.stderr);
    let text = fs.readFileSync(path.join(dir, 'data.js'), 'utf8');
    if (opts.staleDays) text = text.replace(/"dataMtime":\d+/g, '"dataMtime":' + (Math.floor(Date.now() / 1000) - opts.staleDays * 86400));
    if (opts.editedSince) text = text.replace(/window\.WIKIS_MTIME=\d+;/, 'window.WIKIS_MTIME=' + (Number(/window\.SEARCH_BUILT_AT=(\d+);/.exec(text)[1]) + 100) + ';');
    fs.writeFileSync(path.join(dir, 'data.js'), text);
  }
  return dir;
}

const tests = [];
function test(name, opts, fn) { tests.push({ name: name, opts: opts, fn: fn }); }

// Fake File System Access API for tests: a directory tree in plain JS behind handle-shaped
// objects. The real API's handles are structured-cloneable, so IndexedDB can hold them; fakes
// carry functions and cannot — the shim below stores the tree as data and rebuilds the handle on
// read, emulating exactly that. Everything else (IndexedDB under file://, the walk, the replace)
// is the real thing. Installed via addInitScript, so it exists before app.js runs its feature check.
function fsaScript(tree, perms, delayMs, ownTree) {
  perms = perms || { query: 'granted', request: 'granted' };
  return `(function () {
    const tree = ${JSON.stringify(tree)}, perms = ${JSON.stringify(perms)}, delay = ${delayMs || 0}, ownTree = ${JSON.stringify(ownTree || {})};
    const written = {}; // the fake disk: what createWritable lands, by file name
    function mkFile(name, text) {
      return {
        kind: 'file', name: name, __fsa: true,
        async getFile() {
          await new Promise(function (r) { setTimeout(r, delay); }); // fake slow shares: let tests interleave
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
    function mkDir(name, node) {
      return {
        kind: 'directory', name: name, __fsa: true, __fsaTree: node,
        async *values() { for (const n of Object.keys(node)) yield typeof node[n] === 'string' ? mkFile(n, node[n]) : mkDir(n, node[n]); },
        async getDirectoryHandle(n) {
          const c = node[n];
          if (typeof c !== 'object' || !c) throw Object.assign(new Error('not a directory'), { name: 'NotFoundError' });
          return mkDir(n, c);
        },
        async getFileHandle(n, o) {
          if (typeof node[n] === 'string' || (o && o.create)) return mkFile(n, typeof node[n] === 'string' ? node[n] : '');
          throw Object.assign(new Error('not a file'), { name: 'NotFoundError' });
        },
        async queryPermission() { return perms.query; },
        async requestPermission() { return perms.request; }
      };
    }
    // the app gives the tool-folder picker an id starting with 't' (wiki pickers use 'w'): route the two pickers to their own trees
    window.showDirectoryPicker = function (o) {
      return Promise.resolve(o && o.id && o.id.charAt(0) === 't' ? mkDir('tool', ownTree) : mkDir('picked', tree));
    };
    const realGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      const r = realGet.call(this, k);
      Object.defineProperty(r, 'result', { configurable: true, get: function () {
        const v = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result').get.call(r);
        return v && v.__fsaTree ? mkDir('picked', v.__fsaTree) : v;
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
          s.put = function (v, k) { return realPut.call(s, v && v.__fsa ? { __fsaTree: v.__fsaTree } : v, k); }; // the handle carries its own tree: wiki and tool folders never mix
        }
        return s;
      };
      return t;
    };
  })();`;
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

test('layout: results run the page width, the search header stays comfortable', {}, async function (page) {
  const dims = await page.evaluate(() => ({
    vw: window.innerWidth,
    main: Math.round(document.querySelector('main').getBoundingClientRect().width),
    header: Math.round(document.querySelector('header').getBoundingClientRect().width),
  }));
  assert.ok(dims.main > dims.vw - 60, 'results nearly full width: ' + JSON.stringify(dims));
  assert.ok(dims.header < 900, 'header stays a comfortable width: ' + JSON.stringify(dims));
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

test('stale snapshots: ⚠ on chip and in the modal, title explains the threshold', { staleDays: 45 }, async function (page) {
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
test('no data.js: the page says to run the build', { noData: true }, async function (page) {
  const t = await page.textContent('#results');
  assert.ok(t.includes('No search index yet'), t);
});

// ---------- live folders (P4): fake File System Access API, real IndexedDB ----------
// Each test's wiki gets its own name: file:// IndexedDB is shared across the whole browser run,
// so a handle remembered by one test must never leak into another's startup.

test('live UI is hidden when showDirectoryPicker is missing (Firefox/Safari)', { noApi: true }, async function (page) {
  await page.click('#statusBtn');
  assert.equal(await page.locator('.liveact').count(), 0, 'no pick/rewalk/forget buttons at all');
  assert.ok(!(await page.textContent('#modalBody')).includes('pick folder'), 'and no trace in the modal');
});

test('live: picking a folder walks it and replaces that wiki\'s built entries', {
  liveWiki: { name: 'Live1', tree: { articles: { 'Home.md': '# Zebra Home\nzebrafromlive home page\n', Notes: { 'Deep.md': '# Deep Zebra\nzebrafromlive deep page\n' }, 'Extra.md': '# Extra Zebra\nzebrafromlive extra\n' } } },
}, async function (page) {
  await page.fill('#q', 'zebrafromlive');
  assert.ok((await page.textContent('#results')).includes('no results'), 'nothing live before the pick');
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'Live1' }).locator('button[data-act="pick"]').click();
  await page.keyboard.press('Escape');
  await typeUntilHit(page, 'zebrafromlive');
  assert.equal(await page.locator('.hit').count(), 3, 'all three live pages, built ones gone');
  assert.ok((await page.locator('.group h2').first().textContent()).includes('Live1'), 'grouped under the live wiki');
  const href = await page.locator('.hit').first().getAttribute('href');
  assert.ok(href.endsWith('/wiki-b/index.html#Home'), 'deep link still uses the wiki\'s own index.html: ' + href);
  const chip = await page.locator('.chip', { hasText: 'Live1' }).innerHTML();
  assert.ok(chip.includes('>3<'), 'chip count follows the live folder: ' + chip);
  await page.click('#statusBtn');
  const modal = await page.textContent('#modalBody');
  assert.ok(modal.includes('live folder (fresh)'), 'modal shows the live source');
  assert.ok(modal.includes('walked'), 'and when it walked');
  assert.equal(await page.locator('[data-act="rewalkall"]').count(), 1, 're-walk all appears once something is live');
});

test('live: the handle is remembered — startup walks it without picking again', {
  liveWiki: { name: 'LiveR', tree: { articles: { 'Home.md': '# Zebra Home\nzebraremembered survives reload\n' } } },
}, async function (page) {
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'LiveR' }).locator('button[data-act="pick"]').click();
  await page.keyboard.press('Escape');
  await typeUntilHit(page, 'zebraremembered');
  await page.reload(); // IndexedDB under file:// is real here: the handle must come back and walk on startup
  await typeUntilHit(page, 'zebraremembered');
});

test('live: forget drops the handle and the built entries come back', {
  liveWiki: { name: 'Live2', tree: { articles: { 'Home.md': '# Zebra Home\nzebratoforget\n' } } },
}, async function (page) {
  await page.fill('#q', 'walked'); // B, Legacy (LEGACY WALKED) and Live2's built copy all match
  const baseline = await page.locator('.group').count();
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'Live2' }).locator('button[data-act="pick"]').click();
  await page.keyboard.press('Escape');
  await typeUntilHit(page, 'zebratoforget');
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'Live2' }).locator('button[data-act="forget"]').click();
  await page.keyboard.press('Escape');
  await page.fill('#q', 'zebratoforget');
  assert.ok((await page.textContent('#results')).includes('no results'), 'the live page is gone');
  await page.fill('#q', 'walked');
  assert.equal(await page.locator('.group').count(), baseline, 'built entries returned to their baseline groups');
});

test('live: permission denied keeps the built entries and the modal says why', {
  liveWiki: {
    name: 'Live3',
    tree: { articles: { 'Home.md': '# Zebra Home\nzebranoverm\n' } },
  },
  fsaPerms: { query: 'denied', request: 'denied' },
}, async function (page) {
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'Live3' }).locator('button[data-act="pick"]').click();
  await page.waitForFunction(() => document.getElementById('modalBody').textContent.includes('permission denied'));
  assert.ok((await page.textContent('#modalBody')).includes('live walk failed'), 'modal notes the failure');
  await page.keyboard.press('Escape');
  await page.fill('#q', 'walked');
  assert.equal(await page.locator('.group', { hasText: 'Live3' }).count(), 1, 'Live3 still searchable with its built entries');
});

test('live: forgetting mid-walk drops the late result without errors', {
  liveWiki: { name: 'Live4', tree: { articles: { 'Home.md': '# Zebra Home\nzebrainprogress\n' } }, fsaDelay: 600 },
}, async function (page) {
  const errs = [];
  page.on('pageerror', function (e) { errs.push(e.message); });
  page.on('console', function (m) { if (m.type() === 'error') errs.push(m.text()); });
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'Live4' }).locator('button[data-act="pick"]').click();
  await page.waitForTimeout(100); // the walk is in flight (file reads delayed 600ms)
  await page.locator('.wstatus', { hasText: 'Live4' }).locator('button[data-act="forget"]').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900); // …and lands after the forget
  await page.fill('#q', 'zebrainprogress');
  assert.ok((await page.textContent('#results')).includes('no results'), 'the late result was dropped');
  assert.deepEqual(errs, [], 'no page errors: ' + errs.join('; '));
});

// ---------- live mode refreshing our own data.js (the wiki's mirror logic) ----------

function liveDataJs(stamp) { // a wiki-shaped data.js: PAGES_BUILT_AT + PAGES_BUNDLED, build.sh conventions
  return 'window.PAGES_BUILT_AT=' + stamp + ';\nwindow.PAGES_BUNDLED=[\n'
    + '{"slug":"Home","mtime":1796130235,"content":"' + Buffer.from('# Fresh From Data\nfreshfromdatalive page\n').toString('base64') + '"}\n];\n';
}

test('live: a data.js newer than the build refreshes the index and offers to write data.js', {
  liveWiki: { name: 'LiveD', tree: { 'data.js': liveDataJs(Math.floor(Date.now() / 1000) + 86400) } },
}, async function (page) {
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'LiveD' }).locator('button[data-act="pick"]').click();
  await typeUntilHit(page, 'freshfromdatalive');
  assert.ok((await page.locator('.group h2').first().textContent()).includes('LiveD'), 'the data.js page replaced the built ones');
  const modal = await page.textContent('#modalBody');
  assert.ok(modal.includes('data.js (live)'), 'source shows the fast path');
  assert.ok(modal.includes('1 of 6 wikis updated since the build'), 'refresh noted');
  await page.waitForFunction(() => document.querySelector('[data-act="writeown"]')); // the button appears once the IDB check lands
  assert.equal(await page.locator('[data-act="writeown"]').count(), 1, 'write offered');
});

test('live: writing data.js produces the build format, and a fresh page loads it back', {
  liveWiki: { name: 'LiveD', tree: { 'data.js': liveDataJs(Math.floor(Date.now() / 1000) + 86400) } },
}, async function (page, dir) {
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'LiveD' }).locator('button[data-act="pick"]').click();
  await typeUntilHit(page, 'freshfromdatalive');
  await page.waitForFunction(() => document.querySelector('[data-act="writeown"]'));
  await page.click('[data-act="writeown"]'); // the fake picker routes ids starting with 't' to the tool's own folder
  await page.waitForFunction(() => (window.__writes || []).length > 0);
  const written = await page.evaluate(() => window.__writes[window.__writes.length - 1]);
  assert.ok(written.includes('window.SEARCH_BUILT_AT='), 'build stamp');
  assert.ok(written.includes('window.WIKIS_META=['), 'meta section');
  const m = /window\.PAGES_INDEXED=\[([\s\S]*?)\n\];/.exec(written);
  assert.ok(m, 'pages section');
  const list = JSON.parse('[' + m[1] + ']');
  const home = list.filter(function (p) { return p.wiki === 'LiveD' && p.slug === 'Home'; });
  assert.equal(home.length, 1, 'the refreshed page is in there');
  assert.ok(Buffer.from(home[0].content, 'base64').toString().includes('freshfromdatalive'), 'content round-trips');
  assert.ok((await page.textContent('#modalBody')).includes('data.js rewritten'), 'modal says so');
  // the real round trip: a brand-new page loads exactly this file
  const dir2 = makePage({});
  fs.writeFileSync(path.join(dir2, 'data.js'), written);
  const p2 = await page.context().browser().newPage(); // the implicit context refuses newPage(); the browser is happy
  try {
    await p2.goto(pathToFileURL(path.join(dir2, 'index.html')).href);
    await p2.fill('#q', 'freshfromdatalive');
    assert.equal(await p2.locator('.hit').count(), 1, 'the written data.js loads and searches');
  } finally { await p2.close(); }
});

test('live: a data.js older than the build changes nothing and writes nothing', {
  liveWiki: { name: 'LiveO', tree: { 'data.js': liveDataJs(1700000000) } },
}, async function (page) {
  await page.click('#statusBtn');
  await page.locator('.wstatus', { hasText: 'LiveO' }).locator('button[data-act="pick"]').click();
  await page.waitForFunction(() => document.getElementById('modalBody').textContent.includes('nothing newer'));
  assert.equal(await page.locator('[data-act="writeown"]').count(), 0, 'no write offered');
  assert.ok((await page.textContent('#modalBody')).includes('up to date'), 'the refresh line says up to date');
  await page.keyboard.press('Escape');
  await page.fill('#q', 'walked');
  assert.ok((await page.locator('.group').count()) >= 1, 'the built entries are what they were');
});

async function main() {
  const browser = await chromium.launch();
  let pass = 0, fail = 0;
  for (const t of tests) {
    const dir = makePage(t.opts);
    const page = await browser.newPage();
    try {
      // headless chromium exposes showDirectoryPicker natively, so "no API" has to be simulated:
      // shadow it with undefined, exactly the Firefox/Safari shape the app's feature check sees
      if (t.opts.noApi) await page.addInitScript(function () { Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true, writable: true }); });
      if (t.opts.liveWiki) await page.addInitScript(fsaScript(t.opts.liveWiki.tree, t.opts.fsaPerms, t.opts.fsaDelay, t.opts.ownTree));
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