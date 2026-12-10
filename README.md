# wiki-of-wikis

A bare-metal search page spanning your markdown wikis. No server, no network, no runtime
dependencies — open `index.html` by double-click (or a shortcut) and search everything; clicking
a result opens that page in that wiki's own `index.html#slug`, in a new tab. Same ethos as
[bare-metal-markdown-wiki](../bare-metal-markdown-wiki): the tool must never need infrastructure
to be *used*.

Derived from bare-metal-markdown-wiki (GPLv2) — helpers are copied, not imported. See
`AGENTS.md` for the working rules and `implementation_plan.md` for the design.

## Quick start

1. Edit **`wikis.js`** — one line per wiki (see *Settings* below).
2. Run the build: **`./build.sh`** (Linux/macOS) or **`build.bat`** / `build.ps1` (Windows).
   Manual by design — no watcher, no scheduler. Re-run it whenever the wikis change.
3. Open **`index.html`**.

The build never touches `wikis.js`; it only writes `data.js` (generated — never hand-edit).

## Settings — `wikis.js`

The single maintenance point. The page loads it directly, so `SEARCH` changes need **no rebuild**.

**Format contract** (the build parses the file line by line, without a JS engine):

- one wiki per line inside the `WIKIS` array, **strict JSON object, double quotes**
- `"name"` — required, unique: the chip label, and the key live folders would be remembered under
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
```

**Interface language** — optional `window.WIKI_UI` in `wikis.js`, same pattern as the wiki's
`config.js`: `{ language: 'fr', ui: { key: 'override' }, languages: { fr: {…} } }`. Built-in
pack: `en` (the fallback). Add a language by adding a pack.

## How it works

```
wikis.js ──build.sh/build.ps1──▶ data.js ──▶ index.html (wikis.js → data.js → app.js)
```

Per wiki, the build takes the first source that works:

1. **`<path>/data.js` exists** → fast path: one file read, seconds even on a latency-heavy
   share. The wiki's own snapshot always wins over `articles/`, even when both exist; the
   staleness badge makes an old snapshot visible.
2. **`<path>/articles/` exists** → walk it (`*.md`, slug = path minus `.md`, content base64).
   Also the fallback for old wikis whose `data.js` won't parse.
3. Neither → warn + skip.

`data.js` carries `SEARCH_BUILT_AT`, `WIKIS_MTIME` (wikis.js mtime at build — the page flags
⚠ "edited since build" when wikis.js is newer), per-wiki `WIKIS_META` and the merged
`PAGES_INDEXED`. Output conventions match the wiki's: build stamp, quoted keys, one entry per
line — so it parses back with `JSON.parse`.

On the page: substring search (no ranking, no fuzzy — enough at this scale), results grouped by
wiki with `<mark>` highlighting and running the full page width, chips to toggle wikis, per-wiki
collapse/expand (click a group header) plus **collapse all / expand all** above the results, a
status modal (ⓘ / the "built at" line / every ⚠) with paths, sources, snapshot ages, and ⌘K /
Ctrl+K to focus the search. The theme
button (the wiki's System/Light/Dark icons) cycles **System → Light → Dark** and is remembered
across sessions; by default the page follows the OS theme. Ages ("15 days ago", ⚠ badges) are
measured against your browser's clock — keep the machine that builds and the machine that views
in sync and they stay honest.

## Browsers

Build mode works in **Firefox, Safari, Chrome, Edge**. The live-folder overlay needs the File
System Access API — **Chromium/Edge only**; on the other browsers the live buttons are simply
hidden and everything else works as usual.

## Live folders (Chromium/Edge)

The build's `data.js` is a snapshot — it goes stale the moment someone rebuilds a wiki. On
Chromium/Edge you can point a wiki at its **live folder** and the page keeps up on its own:

1. Open the status modal (ⓘ) and press **pick folder…** on the wiki's row.
2. Pick the wiki's root folder — the one holding `data.js`, `articles/` and its `index.html`.
3. The page reads that wiki's **own `data.js`** first (one file read — the same fast path the
   build takes). When its stamp is newer than the last build, the refreshed pages replace that
   wiki's built entries. Wikis without a readable `data.js` fall back to walking `articles/`.

Checks happen on startup, when the tab regains focus, and on **↻** (re-walk this wiki; the modal
also has re-walk-all and **forget** per wiki).

**Writing `data.js` back.** When a wiki's data.js has advanced since the build, the modal's
*live refresh* line offers **write data.js…** — the refreshed merged index is written to this
tool's own `data.js`, in build.sh's exact format, debounced the same way the wiki mirrors its own
folder. The first time you pick this tool's folder (once, then remembered); after that the write
happens on the fly. A wiki rebuild therefore refreshes everyone opening the page from that
folder — no `build.sh` run needed, though re-running it any time still gives the canonical build.

Handles are remembered in the browser (IndexedDB), so the next visit checks them again — Chrome
may ask permission once per wiki per session; that's the API, not a bug. A failed walk or write
leaves what was on screen in place and the modal says why. Live-sourced wikis are never flagged
stale.

Notes: the picker **cannot preselect a path** — you navigate to the folder yourself. The wiki
folders are opened **read-only**; the only file the tool ever writes is its own `data.js`. Under
`file://` the browser keeps one IndexedDB for all local pages, so two copies of this tool with
same-named wikis share live folders — harmless, but know it.

## Tests

```sh
node test-build.js     # build against test-fixtures/, assert data.js — no browser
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
- **"No search index yet"** — `data.js` doesn't exist: run the build.

### Manual checklist (before trusting it on real shares)

- [ ] real shares: SMB/UNC paths, accented and spaced folder names — check the printed derived URLs
- [ ] `build.ps1` parity: it mirrors `build.sh` but is only exercised on Windows
- [ ] open `index.html` in Firefox and Safari
- [ ] live folders (Chromium/Edge): pick a real wiki folder, reload, note the permission
      re-prompts; then forget it and confirm the built entries come back
- [ ] build timing on a slow share (fast path should stay seconds)

## License

GPLv2 — matching `bare-metal-markdown-wiki`. See `LICENSE`.