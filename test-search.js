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
  ].map(function (e) { return '  {"name": "' + e[0] + '", "path": ' + JSON.stringify(e[1]) + '}'; }).join(',\n');
  fs.writeFileSync(path.join(dir, 'wikis.js'), 'window.WIKIS = [\n' + entries + '\n];\nwindow.SEARCH = ' + JSON.stringify(search) + ';\n');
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

async function main() {
  const browser = await chromium.launch();
  let pass = 0, fail = 0;
  for (const t of tests) {
    const dir = makePage(t.opts);
    const page = await browser.newPage();
    try {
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