# LIMITS — what this tool is, and what it isn't

wiki-of-wikis searches across a handful of markdown wikis. The boundaries below are deliberate
(constraints we keep) or physical (scale where the design stops paying for itself). Reading them
up front saves surprises.

## By design — it will never…

- **Need a server or the network.** Everything runs from `file://…/index.html` on a double-click:
  no fetch/XHR of local files, no ES modules, no runtime dependencies — plain script tags only.
- **Write to the wikis.** The wikis and `wikis.js` are read-only; the one file this tool ever
  writes is its own `search-index.js`, in its own folder.
- **Build itself.** Builds are manual (`build.sh` / `build.bat`). No watcher, no scheduler.
- **Track changes by itself.** `search-index.js` is a snapshot: it goes stale the moment a wiki is
  rebuilt. Re-run the build, or press **live** (below) and let the page keep it fresh.

## Browser boundaries

|                          | Firefox | Safari | Chrome | Edge |
|--------------------------|---------|--------|--------|------|
| Search page + build mode | ✅      | ✅     | ✅     | ✅   |
| **live** mode (folder watch + index write-back) | ❌ button hidden | ❌ button hidden | ✅ | ✅ |

Live mode uses the File System Access API — Chromium/Edge only; everywhere else the button hides
and the page works exactly as before. In live mode, write permission **resets in every fresh
browser session** (a browser rule, not ours): the page scans quietly, and the status modal asks
for one **live** press to re-grant the write. The folder pick itself is remembered across
sessions.

## Scale boundaries

The index holds the full text of every page in one generated file. For ~8 KB average pages:

| Pages      | `search-index.js` | What happens |
|------------|-------------------|--------------|
| ~1k        | ~11 MB            | Instant — the realistic range for a personal wiki farm |
| ~10k       | ~107 MB           | Works: the load parses in seconds, search stays snappy; reading the file over a slow share is the first real pain |
| ~50k–100k  | 0.5–1 GB          | Multi-second parse stalls, gigabytes of RAM — past the point where this design pays for itself |

**Tripwire:** the build's last line prints the page count and the size. Revisit the design when
the size crosses ~50 MB, or when the page-load parse becomes noticeable. (Numbers are estimates
from the architecture — the printed size is the truth.)

### Why not SQLite (or any database)

The page cannot read a `.sqlite` file: browsers block local-file fetch on `file://`, and the one
API that could read it is Chromium-only. An in-browser SQLite engine (sql.js) would be a vendored
WASM dependency — against the no-runtime-dependencies rule. A database becomes viable only if a
hard constraint is dropped (run behind a small local server, or a Chromium-only install with
vendored deps). The search here is deliberately dumb — substring matching, no ranking, no index
structures — which is exactly why it scales as far as it does. If the tripwire ever fires, the
first move is splitting content out of the index (search text up front, per-wiki content loaded
only for wikis with hits), not a database.

## Environment boundaries

- **Windows build:** `build.bat` runs `build.js` through `cscript` (JScript) — no PowerShell
  needed. A pure-batch build is physically impossible: cmd.exe caps commands and variable
  expansion at ~8191 characters, which would silently truncate any article over ~6 KB.
- **Fully restricted machines (no scripts at all):** open the page in Chrome/Edge, press **live**,
  pick the folder once — the page builds `search-index.js` itself from the wikis' `data.js`
  files. No shell, no interpreter, nothing installed.
- **Network shares:** wikis may live on SMB/UNC shares; paths with spaces, accents, `#`, `?`, `%`
  are handled by the URL derivation — but check the derived URLs the build prints the first time.
  A dead or unreadable wiki is warned about and skipped, never fatal.

## Format boundaries

- `wikis.js` is parsed **line by line, without a JS engine**: one strict-JSON entry per line
  (double quotes, no escaped quotes inside values) — see the format contract in the README.
- The fast build path reads each wiki's `data.js` — the machine-generated bundle format of
  [bare-metal-markdown-wiki](../bare-metal-markdown-wiki). If that format changes, the build and
  its tests change with it. A wiki without a parseable `data.js` falls back to walking its
  `articles/*.md`.
- Results deep-link into each wiki's own `index.html#slug`. A wiki without an `index.html` gets a
  warning; `"open"` in `wikis.js` overrides the derived URL.

## Good fit / bad fit

**Good fit:** a personal or small-team farm of a handful of markdown wikis on a shared folder or
disk — the kind bare-metal-markdown-wiki produces — searched across from one page, with zero
infrastructure, on any of the four browsers above.

**Bad fit:** corpora of tens of thousands of pages and up; content that changes many times a
minute and needs sub-second freshness (re-run the build, or live mode with its one-press-per-
session grant); access control, permissions or multi-user concurrency — there are none, by design;
wikis in formats this tool doesn't know.

## Failure modes are cheap

Missing wiki, unreadable share, corrupt entry, interrupted index write: each is warned about and
skipped, or self-heals on the next build/scan. The tool writes exactly one file of its own —
delete it and rebuild, and everything recovers. Nothing is stored in the wikis; nothing is cached
beyond the browser's own remembered folder handle.
