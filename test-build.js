'use strict';
/* test-build.js — build against test-fixtures/ and assert search-index.js. Run: node test-build.js.
   Exits non-zero on failure. Plain node, no framework, no browser — the wiki's harness style.
   Tests only ever build against test-fixtures/ and temp dirs, never a real share. */
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = __dirname;
const BUILD = path.join(ROOT, 'build.sh');
const FIX = path.join(ROOT, 'test-fixtures');
let pass = 0, fail = 0;

function test(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').join('\n     ')); }
}
function run(args) { // spawnSync, not execFileSync: stderr must be captured even when the exit status is 0
  const r = spawnSync(BUILD, args, { encoding: 'utf8' });
  return { status: r.status === null ? -1 : r.status, out: r.stdout || '', err: r.stderr || '' };
}
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wow-')); }
function buildTo(wikis, out) {
  const res = run([wikis, out]);
  return { res, text: fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '' };
}
function parseArrays(text) { // round-trip: the output must JSON.parse back, like the page's read-back of a wiki's data.js
  const meta = /window\.WIKIS_META\s*=\s*(\[[\s\S]*?\]);/.exec(text);
  const pages = /window\.PAGES_INDEXED\s*=\s*(\[[\s\S]*?\]);/.exec(text);
  assert.ok(meta, 'WIKIS_META present');
  assert.ok(pages, 'PAGES_INDEXED present');
  return { meta: JSON.parse(meta[1]), pages: JSON.parse(pages[1]) };
}
function statSec(f) { return Math.floor(fs.statSync(f).mtimeMs / 1000); }

// ---------- the main fixture build ----------
test('fixtures: one dead share must not kill the build (exit 0, warn+skip)', () => {
  const out = path.join(tmp(), 'search-index.js');
  const { res, text } = buildTo(path.join(FIX, 'wikis.js'), out);
  assert.equal(res.status, 0, 'exit status: ' + res.err);
  const { meta, pages } = parseArrays(text);
  const byName = Object.fromEntries(meta.map((m) => [m.name, m]));

  // A: data.js fast path wins over the articles/ walk, even though articles/ exists
  assert.equal(byName.A.sourcePath, 'data.js');
  assert.equal(byName.A.dataMtime, 1796130235, 'dataMtime from the PAGES_BUILT_AT stamp');
  assert.equal(byName.A.pages, 2);
  assert.ok(!pages.some((p) => p.slug === 'STALE'), 'data.js wins: the walked-only page must be absent');
  const home = pages.find((p) => p.wiki === 'A' && p.slug === 'Home');
  assert.ok(Buffer.from(home.content, 'base64').toString('utf8').includes('FROM DATA.JS'), 'content round-trips');

  // B: no data.js -> articles/ walked, dataMtime = max page mtime
  assert.equal(byName.B.sourcePath, 'articles/ (walked)');
  assert.equal(byName.B.pages, 2);
  const maxmt = Math.max(statSec(path.join(FIX, 'wiki-b', 'articles', 'Home.md')), statSec(path.join(FIX, 'wiki-b', 'articles', 'Guides', 'Deep.md')));
  assert.equal(byName.B.dataMtime, maxmt, 'dataMtime = max page mtime');

  // Broken: corrupt entry skipped with a warning naming it, rest kept
  assert.equal(byName.Broken.pages, 2);
  assert.ok(res.err.includes('Bad Entry'), 'warning names the corrupt entry');

  // Legacy: unquoted-keys data.js does not parse -> falls back to the walk
  assert.equal(byName.Legacy.sourcePath, 'articles/ (walked)');
  const legacyHome = pages.find((p) => p.wiki === 'Legacy' && p.slug === 'Home');
  assert.ok(Buffer.from(legacyHome.content, 'base64').toString('utf8').includes('LEGACY WALKED'), 'walked content, not the old snapshot');

  // Missing: path is not a directory -> warn + skip, the rest still index
  assert.ok(!byName.Missing, 'missing path skipped');
  assert.ok(res.err.includes('Missing'), 'warning names it');

  // Spacey: derived open URL percent-encodes the space
  assert.ok(byName.Spacey.open.endsWith('/Wiki%20Space/index.html'), 'derived URL: ' + byName.Spacey.open);

  // stamps + report
  assert.match(text, /window\.SEARCH_BUILT_AT=\d+;/, 'build stamp present');
  assert.ok(text.includes('window.WIKIS_MTIME=' + statSec(path.join(FIX, 'wikis.js')) + ';'), 'WIKIS_MTIME = wikis.js mtime');
  assert.ok(res.out.includes('derived open URLs'), 'report prints derived URLs');
});

test('reported age: the build report counts snapshot days exactly', () => {
  const out = path.join(tmp(), 'search-index.js');
  const { res } = buildTo(path.join(FIX, 'wikis.js'), out);
  assert.equal(res.status, 0, res.err);
  const built = Number(/window\.SEARCH_BUILT_AT=(\d+);/.exec(fs.readFileSync(out, 'utf8'))[1]);
  const m = /A: 2 pages from data\.js \(snapshot (\d+) days? old\)/.exec(res.out);
  assert.ok(m, 'report line for wiki A: ' + res.out);
  assert.equal(Number(m[1]), Math.floor((built - 1796130235) / 86400), 'age = (build time - PAGES_BUILT_AT) in whole days');
});

// ---------- URL derivation (the riskiest piece — table-tested per plan §6) ----------
test('URL derivation: nasty paths -> expected file:// URLs', () => {
  const table = [
    ['/srv/my wiki', 'file:///srv/my%20wiki/index.html'],
    ['C:\\foo bar\\wiki', 'file:///C:/foo%20bar/wiki/index.html'],
    ['\\\\nas\\projects-wiki', 'file://nas/projects-wiki/index.html'],
    ['/srv/café-wiki', 'file:///srv/caf%C3%A9-wiki/index.html'],
    ['/srv/a#b?c%d', 'file:///srv/a%23b%3Fc%25d/index.html'],
    ['C:/already/slashed', 'file:///C:/already/slashed/index.html'],
  ];
  for (const [inp, want] of table) assert.equal(run(['--emit-url', inp]).out.trim(), want, 'input: ' + inp);
  assert.notEqual(run(['--emit-url', 'relative/path']).status, 0, 'a relative path has nothing sane to derive');
});

test('URL derivation port (app.js, used by live bootstrap) matches build.sh --emit-url', () => {
  const src = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const g = /function urlencode\(s\) \{[\s\S]*?\n  \}\n/.exec(src);
  const d = /function deriveFileUrl\(p\) \{[\s\S]*?\n  \}\n/.exec(src);
  assert.ok(g && d, 'both functions found in app.js');
  const api = new Function(g[0] + d[0] + '\nreturn { urlencode: urlencode, deriveFileUrl: deriveFileUrl };')();
  const table = [
    ['/srv/my wiki', 'file:///srv/my%20wiki/index.html'],
    ['C:\\foo bar\\wiki', 'file:///C:/foo%20bar/wiki/index.html'],
    ['\\\\nas\\projects-wiki', 'file://nas/projects-wiki/index.html'],
    ['/srv/café-wiki', 'file:///srv/caf%C3%A9-wiki/index.html'],
    ['/srv/a#b?c%d', 'file:///srv/a%23b%3Fc%25d/index.html'],
    ['C:/already/slashed', 'file:///C:/already/slashed/index.html'],
  ];
  for (const [inp, want] of table) assert.equal(api.deriveFileUrl(inp), want, 'input: ' + inp);
  assert.equal(api.deriveFileUrl('relative/path'), null, 'relative: nothing sane to derive');
});

test('build.js (cscript builder) pure functions match build.sh semantics', () => {
  const src = fs.readFileSync(path.join(__dirname, 'build.js'), 'utf8');
  const grab = function (name) {
    const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(src);
    assert.ok(m, name + ' found in build.js');
    return m[0];
  };
  const api = new Function(['json_str', 'urlencode', 'deriveFileUrl', 'b64', 'rawField', 'parseEntryLine'].map(grab).join('\n')
    + '\nreturn { json_str: json_str, urlencode: urlencode, deriveFileUrl: deriveFileUrl, b64: b64, rawField: rawField, parseEntryLine: parseEntryLine };')();
  // URL derivation — byte-transparent convention: non-ASCII arrives as its UTF-8 bytes (latin-1 chars), like build.sh under LC_ALL=C
  const urlTable = [
    ['/srv/my wiki', 'file:///srv/my%20wiki/index.html'],
    ['C:\\foo bar\\wiki', 'file:///C:/foo%20bar/wiki/index.html'],
    ['\\\\nas\\projects-wiki', 'file://nas/projects-wiki/index.html'],
    ['/srv/caf\u00C3\u00A9-wiki', 'file:///srv/caf%C3%A9-wiki/index.html'],
    ['/srv/a#b?c%d', 'file:///srv/a%23b%3Fc%25d/index.html'],
    ['C:/already/slashed', 'file:///C:/already/slashed/index.html'],
  ];
  for (const [inp, want] of urlTable) assert.equal(api.deriveFileUrl(inp), want, 'input: ' + inp);
  assert.equal(api.deriveFileUrl('relative/path'), null, 'relative: nothing sane to derive');
  // base64 against node's own encoder, over every byte value and past the 8191 wall
  const latin1 = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i)).join('');
  for (const s of ['', 'x', 'foo', latin1, new Array(20001).join('y'), 'a\0b']) assert.equal(api.b64(s), Buffer.from(s, 'latin1').toString('base64'), 'b64, length ' + s.length);
  // json_str: escapes backslash, quote, CR/LF; everything else (non-ASCII bytes included) passes through
  assert.equal(api.json_str('a\\b"c\nd\re'), '"a\\\\b\\"c\\nd\\re"');
  assert.equal(api.json_str('\u00E9'), '"\u00E9"');
  // wikis.js entry fields + data.js entry surgery
  assert.equal(api.rawField('  {"name": "X", "path": "./y"}', 'name'), 'X');
  assert.equal(api.rawField('  {"name": "X", "path": "./y"}', 'open'), null);
  assert.deepEqual(api.parseEntryLine('  {"slug":"Page One","mtime":1796130235,"content":"QSBIaGVsbG8="}'), { slug: 'Page One', mt: '1796130235', content: 'QSBIaGVsbG8=' });
  assert.equal(api.parseEntryLine('window.PAGES_BUNDLED=['), null, 'no marker: not an entry line');
  assert.equal(api.parseEntryLine('{"slug":"X","mtime":1}').content, '{', 'no content marker: whole line up to the first quote, like build.sh');
});

// ---------- wikis.js hard fails (plan §4 table) ----------
test('wikis.js: duplicate name is a hard fail naming it', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'wikis.js'), 'window.WIKIS = [\n  {"name": "X", "path": "./x"},\n  {"name": "X", "path": "./y"}\n];\n');
  const res = run([path.join(dir, 'wikis.js'), path.join(dir, 'search-index.js')]);
  assert.notEqual(res.status, 0);
  assert.match(res.err, /duplicate wiki name 'X'/);
});
test('wikis.js: malformed entry line is a hard fail naming the line', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'wikis.js'), 'window.WIKIS = [\n  {"name": "X"}\n];\n');
  const res = run([path.join(dir, 'wikis.js'), path.join(dir, 'search-index.js')]);
  assert.notEqual(res.status, 0);
  assert.match(res.err, /malformed entry line/);
  assert.ok(res.err.includes(':2:'), 'error carries the line number: ' + res.err);
});
test('wikis.js: missing file is a hard fail', () => {
  const res = run([path.join(tmp(), 'nope.js'), path.join(tmp(), 'search-index.js')]);
  assert.notEqual(res.status, 0);
  assert.match(res.err, /no wikis file/);
});

// ---------- open override + empty list ----------
test('open: explicit override passes through untouched', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'wikis.js'),
    'window.WIKIS = [\n  {"name": "Hosted", "path": ' + JSON.stringify(FIX + '/wiki-b') + ', "open": "https://example.org/index.html"}\n];\n');
  const out = path.join(dir, 'search-index.js');
  const { res } = buildTo(path.join(dir, 'wikis.js'), out);
  assert.equal(res.status, 0, res.err);
  const { meta } = parseArrays(fs.readFileSync(out, 'utf8'));
  assert.equal(meta[0].open, 'https://example.org/index.html');
});
test('empty WIKIS array builds cleanly', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'wikis.js'), 'window.WIKIS = [\n];\n');
  const out = path.join(dir, 'search-index.js');
  const { res } = buildTo(path.join(dir, 'wikis.js'), out);
  assert.equal(res.status, 0, res.err);
  const { meta, pages } = parseArrays(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(meta, []);
  assert.deepEqual(pages, []);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);