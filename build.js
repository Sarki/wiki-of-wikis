// wiki-of-wikis build - Windows / no PowerShell: merge the wikis listed in wikis.js into
// search-index.js. Runs under cscript: cscript //nologo build.js [wikis.js] [search-index.js]
// (defaults: both in the caller's folder). A mirror of build.sh: same parsing, same warn+skip
// contract, same output shape, same error texts. JScript 5.8 / ES3 on purpose: var only, no
// ES5+. Every file is read and written byte-transparent (latin-1 maps bytes 0-255 onto chars
// 1:1), so input bytes - UTF-8 and all - pass straight into the output, exactly like build.sh's
// byte semantics under LC_ALL=C.
//
// Why cscript and not pure batch: cmd.exe caps commands and variable expansion at ~8191 chars
// (KB 830473), which silently truncates any data.js entry line over ~6 KB of article.
// FileSystemObject has no such limit. Probed on the restricted machine 2026-12-11: OK.

// ---------- helpers (pure - test-build.js extracts these and cross-checks them against build.sh) ----------
function json_str(s) { // emit a double-quoted JS string: escape backslash, double-quote, CR/LF - any one of them ends a JS string literal early and blanks the whole file (mirrors build.sh's json_str)
  return '"' + s.split('\\').join('\\\\').split('"').join('\\"').split('\n').join('\\n').split('\r').join('\\r') + '"';
}
function urlencode(s) { // port of build.sh's urlencode [build.sh:19] for byte-transparent strings: % first, then every char outside 0x21-0x7E except # and ? is escaped. Non-ASCII arrives as its UTF-8 bytes (latin-1 chars), so no re-encoding happens here
  s = s.replace(/%/g, '%25');
  var out = '';
  for (var i = 0; i < s.length; i++) {
    var b = s.charCodeAt(i);
    if (b >= 0x21 && b <= 0x7e && b !== 0x23 && b !== 0x3f) out += s.charAt(i);
    else { var h = b.toString(16).toUpperCase(); if (h.length < 2) h = '0' + h; out += '%' + h; }
  }
  return out;
}
function deriveFileUrl(p) { // port of build.sh's derive_file_url [build.sh:34]: UNC \\host\share -> file://host/share; C:\foo -> file:///C:/foo; /srv -> file:///srv; null for relative paths
  var prefix;
  if (/^\\\\/.test(p)) { prefix = 'file://'; p = p.replace(/\\/g, '/').replace(/^\/+/, ''); }
  else if (/^[A-Za-z]:[\\/]/.test(p)) { prefix = 'file://'; p = '/' + p.charAt(0) + ':' + p.slice(2).replace(/\\/g, '/'); }
  else if (/^\//.test(p)) { prefix = 'file://'; }
  else return null;
  return prefix + urlencode(p) + '/index.html';
}
function b64(s) { // base64 of a byte-transparent (latin-1) string - mirrors build.sh's `base64 | tr -d '\n'`: one line, same padding
  var C = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '', i, c1, c2, c3, n = s.length;
  for (i = 0; i < n; i += 3) {
    c1 = s.charCodeAt(i); c2 = s.charCodeAt(i + 1); c3 = s.charCodeAt(i + 2);
    if (i + 2 < n) out += C.charAt(c1 >> 2) + C.charAt(((c1 & 3) << 4) | (c2 >> 4)) + C.charAt(((c2 & 15) << 2) | (c3 >> 6)) + C.charAt(c3 & 63);
    else if (i + 1 < n) out += C.charAt(c1 >> 2) + C.charAt(((c1 & 3) << 4) | (c2 >> 4)) + C.charAt((c2 & 15) << 2) + '=';
    else out += C.charAt(c1 >> 2) + C.charAt((c1 & 3) << 4) + '==';
  }
  return out;
}
function rawField(line, key) { // the raw JSON body of "key" in a wikis.js entry line: strict-JSON contract, no escaped quotes inside
  var rest = line.split('"' + key + '"');
  if (rest.length < 2) return null;
  var q = rest[1].split('"');
  return q.length > 1 ? q[1] : rest[1];
}
function parseEntryLine(line) { // one data.js entry line -> {slug, mt, content} raw JSON bodies, or null when it is not an entry line (no "slug":" marker). Mirrors build.sh's field surgery exactly
  var i = line.indexOf('"slug":"');
  if (i < 0) return null;
  var slug = line.substring(i + 8);
  var j = slug.indexOf('","mtime":');
  if (j >= 0) slug = slug.substring(0, j);
  var k = line.indexOf('"mtime":');
  var mt = k >= 0 ? line.substring(k + 8) : line;
  var c = mt.indexOf(',');
  if (c >= 0) mt = mt.substring(0, c);
  var ci = line.lastIndexOf('"content":"');
  var content = ci >= 0 ? line.substring(ci + 11) : line;
  var q = content.indexOf('"');
  if (q >= 0) content = content.substring(0, q);
  return { slug: slug, mt: mt, content: content };
}
function humanSize(n) { // cosmetic, like du -h: exact block rounding does not matter here
  if (n < 1024) return n + 'B';
  if (n < 1048576) return (n / 1024).toFixed(1) + 'K';
  return (n / 1048576).toFixed(1) + 'M';
}
function epochOf(fso, path) { // epoch seconds of a file's mtime, like build.sh's mtime_of; null when unreadable
  try { return Math.floor(fso.GetFile(path).DateLastModified.getTime() / 1000); } catch (e) { return null; }
}
function warn(msg) { WScript.StdErr.WriteLine('warning: ' + msg); }
function fail(msg) { WScript.StdErr.WriteLine('error: ' + msg); WScript.Quit(1); }

// ---------- IO (the only place touching WSH/FSO/ADODB) ----------
function readText(path) { // byte-transparent whole-file read: latin-1 maps bytes 0-255 to chars 1:1, so \r\n and UTF-8 survive untouched
  var s = new ActiveXObject('ADODB.Stream');
  s.Charset = 'iso-8859-1';
  s.Open();
  s.LoadFromFile(path);
  var t = s.ReadText();
  s.Close();
  return t;
}
function writeText(path, text) {
  var s = new ActiveXObject('ADODB.Stream');
  s.Charset = 'iso-8859-1';
  s.Open();
  s.WriteText(text);
  s.SaveToFile(path, 2); // adSaveCreateOverWrite
  s.Close();
}
function collectMd(folder, out) { // find -type f -name '*.md', recursive, case-sensitive like find
  var e = new Enumerator(folder.Files);
  for (; !e.atEnd(); e.moveNext()) {
    var x = e.item();
    if (/\.md$/.test(x.Name)) out.push(x.Path);
  }
  var s = new Enumerator(folder.SubFolders);
  for (; !s.atEnd(); s.moveNext()) collectMd(s.item(), out);
}

function main() {
  var fso = new ActiveXObject('Scripting.FileSystemObject');
  var args = WScript.Arguments;
  var n = args.Count;
  if (n >= 1 && args.Item(0) === '--emit-url') { // test hook, like build.sh's
    if (n < 2) { WScript.StdErr.WriteLine('usage: build.js --emit-url <path>'); WScript.Quit(2); }
    var u = deriveFileUrl(args.Item(1));
    if (u === null) { WScript.StdErr.WriteLine('cannot derive a file:// URL from: ' + args.Item(1)); WScript.Quit(2); }
    WScript.Echo(u);
    WScript.Quit(0);
  }
  var wikisPath = fso.GetAbsolutePathName(n >= 1 ? args.Item(0) : 'wikis.js'); // relative args resolve against the caller's folder, like build.sh's $PWD defaults
  var outPath = fso.GetAbsolutePathName(n >= 2 ? args.Item(1) : 'search-index.js');

  // ---------- read wikis.js (format contract: one strict-JSON entry per line - see README) ----------
  if (!fso.FileExists(wikisPath)) fail('no wikis file at ' + wikisPath + ' \u2014 copy the example from the README');
  var lines = readText(wikisPath).split('\n');
  var start = -1, i;
  for (i = 0; i < lines.length; i++) if (/^window\.WIKIS\s*=/.test(lines[i])) { start = i; break; }
  if (start < 0) fail(wikisPath + ': no \'window.WIKIS = [\' line found');
  if (lines[start].indexOf('[') < 0) fail(wikisPath + ':' + (start + 1) + ': the window.WIKIS line must end in \'[\'');
  var end = -1;
  for (i = start + 1; i < lines.length; i++) if (/^];/.test(lines[i])) { end = i; break; }
  if (end < 0) fail(wikisPath + ': unterminated WIKIS array \u2014 expected a line with just \'];\'');
  var wikisDir = fso.GetParentFolderName(wikisPath);
  var names = [], paths = [], opens = [];
  for (var ln = start + 1; ln < end; ln++) {
    var line = lines[ln];
    if (/^\s*$/.test(line)) continue; // blank
    if (/^\s*\/\//.test(line)) continue; // own-line comment
    if (!/^\s*\{.*"name".*"path".*\}\s*,?$/.test(line)) fail(wikisPath + ':' + (ln + 1) + ': malformed entry line (one strict-JSON object per line, double quotes): ' + line);
    var name = rawField(line, 'name');
    if (!name) fail(wikisPath + ':' + (ln + 1) + ': entry without a name');
    for (var d = 0; d < names.length; d++) if (names[d] === name) fail(wikisPath + ':' + (ln + 1) + ': duplicate wiki name \'' + name + '\'');
    var path = rawField(line, 'path');
    if (!path) fail(wikisPath + ':' + (ln + 1) + ': entry \'' + name + '\' without a path');
    var open = line.indexOf('"open"') >= 0 ? rawField(line, 'open') : '';
    if (!/^([A-Za-z]:[\/\\]|\\\\|\/)/.test(path)) path = wikisDir + '/' + path.replace(/^\.\//, ''); // relative paths resolve against wikis.js
    names.push(name); paths.push(path); opens.push(open);
  }

  // ---------- index every wiki ----------
  var metaParts = [], pageParts = [], derived = [];
  var now = Math.floor(new Date().getTime() / 1000);
  var totalPages = 0, okWikis = 0;
  for (var w = 0; w < names.length; w++) {
    var wname = names[w], wpath = paths[w], wopen = opens[w];
    if (!fso.FolderExists(wpath)) { warn('wiki \'' + wname + '\': \'' + wpath + '\' is not a directory \u2014 skipped'); continue; }
    var src = '', dataMtime = 0, pages = 0;
    // 1. fast path: the wiki's own data.js - one file read, seconds even on a latency-heavy share
    var dataPath = wpath + '/data.js';
    if (fso.FileExists(dataPath)) {
      var dlines = readText(dataPath).split('\n');
      var stamp = '';
      for (i = 0; i < dlines.length; i++) { // sed ... | head -1: the first match wins
        var sm = /^window\.PAGES_BUILT_AT=([0-9]*);/.exec(dlines[i]);
        if (sm) { stamp = sm[1]; break; }
      }
      for (i = 0; i < dlines.length; i++) { // grep '"slug":' + the entry surgery; slug/content are raw JSON bodies from the source: re-emitted as-is
        var e = parseEntryLine(dlines[i]);
        if (e === null) continue;
        if (!/^[0-9]+$/.test(e.mt) || !/^[A-Za-z0-9+\/=]*$/.test(e.content)) {
          warn('wiki \'' + wname + '\': skipping an entry in data.js that will not parse (slug \'' + e.slug + '\')');
          continue;
        }
        src = 'data.js';
        pageParts.push('  {"wiki":"' + wname + '","slug":"' + e.slug + '","mtime":' + e.mt + ',"content":"' + e.content + '"}');
        pages = pages + 1;
      }
      if (src) { // wikis built before the stamp change: fall back to the file's mtime (can lie across copies - documented)
        if (stamp === '' || stamp === '0') { var fm = epochOf(fso, dataPath); stamp = fm === null ? '' : String(fm); }
        dataMtime = stamp;
      }
    }
    // 2. fallback: walk articles/ (also covers old wikis whose unquoted-keys data.js will not parse)
    if (!src && fso.FolderExists(wpath + '/articles')) {
      src = 'articles/ (walked)';
      var maxmt = 0;
      var files = [];
      collectMd(fso.GetFolder(wpath + '/articles'), files);
      files.sort();
      var artPrefix = fso.GetFolder(wpath + '/articles').Path;
      for (var fi = 0; fi < files.length; fi++) {
        var f = files[fi];
        var rel = f.substring(artPrefix.length);
        if (rel.charAt(0) === '\\' || rel.charAt(0) === '/') rel = rel.substring(1);
        var slug = rel.replace(/\.md$/, '');
        var mt2 = epochOf(fso, f);
        if (mt2 === null) { warn('wiki \'' + wname + '\': cannot read the mtime of \'' + rel + '\' \u2014 entry skipped'); continue; }
        pageParts.push('  {"wiki":"' + wname + '","slug":' + json_str(slug) + ',"mtime":' + mt2 + ',"content":"' + b64(readText(f)) + '"}');
        pages = pages + 1;
        if (mt2 > maxmt) maxmt = mt2;
      }
      if (pages > 0) dataMtime = String(maxmt); else src = ''; // an empty articles/ is nothing to index
    }
    if (!src) { warn('wiki \'' + wname + '\': no parseable pages under \'' + wpath + '\' \u2014 skipped'); continue; }
    if (!/^[0-9]+$/.test(String(dataMtime))) { warn('wiki \'' + wname + '\': snapshot time unknown \u2014 skipped'); continue; } // never emit a non-numeric dataMtime: the page would compute a NaN age
    if (!fso.FileExists(wpath + '/index.html')) warn('wiki \'' + wname + '\': no index.html at \'' + wpath + '\' \u2014 deep links will fail \u2014 set "open" in wikis.js');
    if (!wopen) {
      wopen = deriveFileUrl(wpath);
      if (wopen === null) { warn('wiki \'' + wname + '\': cannot derive a file:// URL from \'' + wpath + '\' \u2014 set "open" in wikis.js \u2014 skipped'); continue; }
      derived.push(wname + ' -> ' + wopen); // printed below, so every derived URL can be eyeballed
    }
    var age = Math.floor((now - Number(dataMtime)) / 86400);
    if (age < 0) age = 0;
    WScript.Echo(wname + ': ' + pages + ' pages from ' + src + ' (snapshot ' + age + ' day' + (age === 1 ? '' : 's') + ' old)');
    metaParts.push('  {"name":"' + wname + '","path":' + json_str(wpath) + ',"open":"' + wopen + '","sourcePath":"' + src + '","dataMtime":' + dataMtime + ',"pages":' + pages + '}');
    totalPages = totalPages + pages; okWikis = okWikis + 1;
  }

  // ---------- write search-index.js ----------
  var wikisMtime = epochOf(fso, wikisPath);
  if (wikisMtime === null) wikisMtime = 0;
  var out = '/* generated by build.js \u2014 do not hand-edit; edit wikis.js and re-run the build */\n'
    + 'window.SEARCH_BUILT_AT=' + now + ';\n'
    + 'window.WIKIS_MTIME=' + wikisMtime + ';\n' // wikis.js mtime at build time: the page flags it when wikis.js was edited since
    + (metaParts.length ? 'window.WIKIS_META=[' + metaParts.join(',\n') + '\n];\n' : 'window.WIKIS_META=[];\n')
    + (pageParts.length ? 'window.PAGES_INDEXED=[' + pageParts.join(',\n') + '\n];\n' : 'window.PAGES_INDEXED=[];\n');
  try { writeText(outPath, out); } catch (e2) { fail('cannot write ' + outPath + ': ' + e2.message); }

  // ---------- report ----------
  WScript.Echo('');
  WScript.Echo(okWikis + ' wikis indexed, ' + totalPages + ' pages, ' + humanSize(fso.GetFile(outPath).Size) + ' -> ' + outPath);
  if (derived.length) {
    WScript.Echo('derived open URLs (check these; set "open" in wikis.js for anything odd):');
    for (var d2 = 0; d2 < derived.length; d2++) WScript.Echo('  ' + derived[d2]);
  }
  WScript.Quit(0);
}
main();
