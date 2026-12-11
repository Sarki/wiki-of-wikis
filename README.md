# wiki-of-wikis

A bare-metal search page spanning your markdown wikis. No server, no network, no runtime
dependencies — open `index.html` by double-click (or a shortcut) and search everything; clicking
a result opens that page in that wiki's own `index.html#slug`, in a new tab. Same ethos as
[bare-metal-markdown-wiki](../bare-metal-markdown-wiki): the tool must never need infrastructure
to be *used*.

Derived from bare-metal-markdown-wiki (GPLv2) — helpers are copied, not imported.

**[LIMITS.md](LIMITS.md)** maps the boundaries — what it will never do, the browser/matrix, the
scale limits and their tripwire, and where it's a good or bad fit.

## Quick start

1. Copy **`wikis.js.example`** to **`wikis.js`** and edit it — one line per wiki (see *Settings*
   below). `wikis.js` is gitignored on purpose: your real paths stay on your machine.
2. Run the build: **`./build.sh`** (Linux/macOS) or **`build.bat`** (Windows — runs `build.js`
   via cscript, no PowerShell needed).
   Manual by design — no watcher, no scheduler. Re-run it whenever the wikis change.
3. Open **`index.html`**.

The build never touches `wikis.js`; it only writes `search-index.js` (generated — never hand-edit).

## Settings — `wikis.js`

The single maintenance point. The page loads it directly, so `SEARCH` changes need **no rebuild**.

**Format contract** (the build parses the file line by line, without a JS engine):

- one wiki per line inside the `WIKIS` array, **strict JSON object, double quotes**
- `"name"` — required, unique: the chip label
- `"path"` — required: the wiki **root** — the folder holding its `index.html`, `data.js` and
  `articles/`. Relative paths resolve against the `wikis.js` folder. The build machine must see
  every path (that's your workstation; shares must be mounted).
- `"open"` — optional: overrides the derived `file://` URL. Use it for http(s) hosts or odd
  layouts. When absent, the build derives `file://…/index.html` from `path` and **prints every
  derived URL** in its report — eyeball them.
- comments only on their own lines; no trailing commas
- a dead path **warns and skips that wiki** — the build carries on with the rest (exit 0).
  Only a malformed `wikis.js` (syntax, missing/duplicate `name`) is a hard fail.

```js
window.WIKIS = [
  {"name": "Ops", "path": "/srv/share/ops-wiki"},
  {"name": "Projects", "path": "\\\\nas\\projects-wiki", "open": "file://nas/projects-wiki/index.html"}
];
window.SEARCH = {
  "maxResults": 200,      // cap on displayed results ("showing X of Y" note)
  "staleAfterDays": 30,   // warn when a wiki's snapshot is older than this
  "warningsEnabled": true // false silences staleness warnings entirely
};
window.SITE = {
  "name": "wiki-of-wikis", // page title + header — personalize me
  "logo": ""               // image next to index.html (e.g. "logo.png"), any URL, or a data: URI; "" = no logo
};
```

**Windows shared folders:** a mapped drive (`"path": "Z:\\wikis\\ops-wiki"`) or a UNC name
(`"path": "\\\\server\\shares\\ops-wiki"`). This file is JSON, so **every backslash is doubled**;
a UNC root needs four (`\\server\…` written as `\\\\server\\…`). The build derives the deep-link
URL from `path` (`file://server/shares/ops-wiki/index.html`) and prints it — if a share confuses
the derivation, pin it yourself with `"open"`. The share must be visible to the build machine
(mapped or reachable by name); a dead path warns and skips, it never kills the build.

**Interface language** — built-in packs: **en** (fallback, the authoritative key list) and
**fr** (fr is used automatically when the browser speaks French — no setup). Beyond that,
optional `window.WIKI_UI` in `wikis.js`, same pattern as the wiki's `config.js`:
`{ language: 'de', ui: { collapseAll: 'alles einklappen' }, languages: { de: {…} } }`.
Precedence: your `ui` overrides → the pack for `language` (or your browser's language if unset) →
`en`. Every interface string goes through it — search hint, status modal, staleness titles, live
mode included. Date formats and age wording ("yesterday", "il y a 3 jours") follow the system
locale regardless of language. **Adding a language:** copy the `en` block from `uiDict()` in
`app.js`, translate the values, keep the keys verbatim, and register it — either by editing
`app.js` (like `fr`) or through `WIKI_UI.languages` (no code change). Any subset works; missing
keys fall back to `en`.

## How it works

```
wikis.js ──build.sh/build.js──▶ search-index.js ──▶ index.html (wikis.js → search-index.js → app.js)
```

Per wiki, the build takes the first source that works:

1. **`<path>/data.js` exists** → fast path: one file read, seconds even on a latency-heavy
   share. The wiki's own snapshot always wins over `articles/`, even when both exist; the
   staleness badge makes an old snapshot visible.
2. **`<path>/articles/` exists** → walk it (`*.md`, slug = path minus `.md`, content base64).
   Also the fallback for old wikis whose `data.js` won't parse. (Build only — live mode reads
   just `data.js` and skips a wiki it cannot read.)
3. Neither → warn + skip.

`search-index.js` carries `SEARCH_BUILT_AT`, `WIKIS_MTIME` (wikis.js mtime at build — the page flags
⚠ "edited since build" when wikis.js is newer), per-wiki `WIKIS_META` and the merged
`PAGES_INDEXED`. Output conventions match the wiki's: build stamp, quoted keys, one entry per
line — so it parses back with `JSON.parse`.

On the page: substring search (no ranking, no fuzzy — enough at this scale), results grouped by
wiki with `<mark>` highlighting — each hit shows the matching line **plus the line before and
after** it (grep-style context) — and running the full page width. Each wiki's group wears its
own color (derived from its name, stable across sessions, light/dark aware) so groups stay
tellable apart; chips to toggle wikis, per-wiki
collapse/expand (click a group header) plus **collapse all / expand all** above the results, a
status modal (ⓘ / the "built at" line / every ⚠) with paths, sources, snapshot ages, and ⌘K /
Ctrl+K to focus the search. The theme
button (the wiki's System/Light/Dark icons) cycles **System → Light → Dark** and is remembered
across sessions; by default the page follows the OS theme. Ages ("15 days ago", ⚠ badges) are
measured against your browser's clock — keep the machine that builds and the machine that views
in sync and they stay honest. Date formats and the age wording ("yesterday", "il y a 3 jours")
follow your system locale.

## Browsers

Build mode works in **Firefox, Safari, Chrome, Edge**. The live-folder overlay needs the File
System Access API — **Chromium/Edge only**; on the other browsers the live buttons are simply
hidden and everything else works as usual.

## Live mode (Chromium/Edge)

The build's `search-index.js` is a snapshot — it goes stale the moment someone rebuilds a wiki.
On Chromium/Edge the **live** button keeps it fresh on its own — and can even **create it from
scratch**: with no `search-index.js` at all (a fresh clone, or a restricted machine where no
build script may run), press **live**, pick the tool's folder once, and the page builds the
merged index itself from every wiki's `data.js` (read over `<script>` tags) and writes
`search-index.js` — no shell, no PowerShell, no node. Wikis without a readable `data.js` are
skipped, exactly like a scan of an existing index.

1. Press **live** (next to the search box). The button wears a **green pill** while the mode
   runs — press it again to leave: the pill goes away and the checks stop. The first time, pick
   **this tool's own folder** — the one holding `index.html` and `search-index.js` — with write
   permission, once; the choice is remembered.
2. The page then checks **every wiki in `wikis.js`**: it reads each wiki's own `data.js` over a
   plain `<script>` read (no folder picking per wiki, no handles per wiki), and whenever a
   wiki's snapshot is newer than what `search-index.js` holds, that wiki's pages replace its
   built entries. A wiki whose `data.js` is missing or unparseable is skipped — its built
   entries stay.
3. If anything was newer, the refreshed merged index is written back to `search-index.js`, in
   the build's exact format, so the next visit — and every reader of this folder — starts from
   the fresh index. Re-running `build.sh` any time still gives the canonical build.

Checks happen when you press **live**, on startup if live mode was left on, and when the tab
regains focus. The modal's *live refresh* line reports what happened (updated wikis, written
back — or, when the browser refuses the write, "write permission needed", fixed by pressing
**live** again).

Notes: the folder picker **cannot preselect a path** — you navigate to the tool's folder
yourself. Chrome may ask permission once per session; that's the API, not a bug. Under
`file://` the browser keeps one IndexedDB for all local pages, so two copies of this tool key
their remembered folder by page folder — they never mix.

## Tests

```sh
node test-build.js     # build against test-fixtures/, assert search-index.js — no browser
node test-search.js    # page behaviour — needs: npm i && npx playwright install chromium
```

Plain node scripts, no framework, exit non-zero on failure. Tests only ever build against
`test-fixtures/` and temp dirs — never a real share, never your `wikis.js`.

`build.sh --emit-url '<path>'` prints the derived `file://` URL for a path — the table-test
hook for the URL deriver.

## Troubleshooting

- **"… is not a directory — skipped"** — the path isn't mounted/visible where the build ran.
- **"no parseable pages under …"** — no `data.js` and no `articles/` (or both empty/unparseable).
- **"skipping an entry in data.js that will not parse"** — one corrupt line in that wiki's
  snapshot; the rest is kept.
- **"no index.html at … — deep links will fail"** — set `"open"` in `wikis.js` for that wiki.
- **⚠ on a chip** — that wiki's snapshot is older than `staleAfterDays`. Re-run the wiki's own
  build, then re-run this one.
- **"No search index yet"** — `search-index.js` doesn't exist: run the build.

### Manual checklist (before trusting it on real shares)

- [ ] real shares: SMB/UNC paths, accented and spaced folder names — check the printed derived URLs
- [ ] `build.js` parity: it mirrors `build.sh` (cscript/JScript — no PowerShell) but is only
      exercised on Windows
- [ ] open `index.html` in Firefox and Safari
- [ ] live mode (Chromium/Edge): press **live**, pick the tool's folder once, rebuild a wiki,
      confirm the refresh and the `search-index.js` write-back; reload and confirm it sticks
- [ ] build timing on a slow share (fast path should stay seconds)

## License

GPLv2 — matching `bare-metal-markdown-wiki`. See `LICENSE`.