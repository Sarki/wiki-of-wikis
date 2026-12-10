# wiki-of-wikis build: merge the wikis listed in wikis.js into search-index.js. No network, no server.
# Usage: .\build.ps1 [[wikis.js] [search-index.js]]   (defaults: both in this folder)
#        .\build.ps1 --emit-url <path>        (print the derived file:// URL for a path; for tests)
# Mirrors build.sh — keep the two in sync.
function Fail([string]$msg) { Write-Error $msg; exit 1 }
function Warn([string]$msg) { Write-Warning $msg }
function Esc([string]$s) { $s.Replace('\', '\\').Replace('"', '\"') } # JSON body escaper, like build.sh's json_str (backslash + quote are all these values carry)
function Encode-Path([string]$p) { # percent-encode each segment: EscapeDataString covers space, #, ?, % and non-ASCII (UTF-8)
  (($p -split '/', -1) | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/'
}
function Derive-FileUrl([string]$p) { # a wiki path -> the file:// URL that opens its index.html. UNC \\host\share -> file://host/share
  # (first component = host — the "three slashes are a hostname" quirk the wiki's README documents);
  # C:\foo -> file:///C:/foo; /srv -> file:///srv. `open` in wikis.js overrides all of it.
  if ($p -like '\\*') { return 'file://' + (Encode-Path ($p.TrimStart('\') -replace '\\', '/')) + '/index.html' }
  if ($p -match '^([A-Za-z]):[\\/](.*)$') { return 'file:///' + $Matches[1] + ':' + (Encode-Path ($Matches[2] -replace '\\', '/')) + '/index.html' }
  if ($p -like '/*') { return 'file://' + (Encode-Path $p) + '/index.html' }
  return $null
}

if ($args.Count -ge 1 -and $args[0] -eq '--emit-url') {
  if ($args.Count -lt 2) { Fail 'usage: build.ps1 --emit-url <path>' }
  $u = Derive-FileUrl $args[1]
  if (-not $u) { Fail "cannot derive a file:// URL from: $($args[1])" }
  Write-Output $u
  exit 0
}
$wikisArg = if ($args.Count -ge 1) { $args[0] } else { 'wikis.js' }
$outArg = if ($args.Count -ge 2) { $args[1] } else { 'search-index.js' }
if (-not [IO.Path]::IsPathRooted($wikisArg)) { $wikisArg = Join-Path $PWD $wikisArg }
if (-not [IO.Path]::IsPathRooted($outArg)) { $outArg = Join-Path $PWD $outArg }
Set-Location -LiteralPath $PSScriptRoot

# ---------- read wikis.js (format contract: one strict-JSON entry per line — see README) ----------
if (-not (Test-Path -LiteralPath $wikisArg -PathType Leaf)) { Fail "no wikis file at $wikisArg — copy the example from the README" }
$lines = Get-Content -LiteralPath $wikisArg
$start = -1
for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '^window\.WIKIS\s*=') { $start = $i; break } }
if ($start -lt 0) { Fail "${wikisArg}: no 'window.WIKIS = [' line found" }
if ($lines[$start] -notmatch '\[') { Fail "${wikisArg}:$($start + 1): the window.WIKIS line must end in '['" }
$end = -1
for ($i = $start + 1; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '^\];') { $end = $i; break } }
if ($end -lt 0) { Fail "${wikisArg}: unterminated WIKIS array — expected a line with just '];'" }

$wikisDir = Split-Path -Parent $wikisArg
$entries = @()
$seen = @{}
for ($i = $start + 1; $i -lt $end; $i++) {
  $line = $lines[$i]
  if ($line -notmatch '\S') { continue }                 # blank
  if ($line.TrimStart() -like '//*') { continue }        # own-line comment
  $json = $line.Trim()
  if ($json.EndsWith(',')) { $json = $json.Substring(0, $json.Length - 1) } # tolerate a trailing comma
  $e = $null
  try { $e = $json | ConvertFrom-Json } catch { Fail "${wikisArg}:$($i + 1): malformed entry line (one strict-JSON object per line, double quotes): $line" }
  if (-not $e.name -or -not $e.path) { Fail "${wikisArg}:$($i + 1): entry without name or path: $line" }
  if ($seen[[string]$e.name]) { Fail "${wikisArg}:$($i + 1): duplicate wiki name '$($e.name)'" }
  $seen[[string]$e.name] = $true
  $p = [string]$e.path
  if ($p -notmatch '^[A-Za-z]:[\\/]' -and $p -notlike '\\*' -and -not [IO.Path]::IsPathRooted($p)) {
    $p = [IO.Path]::GetFullPath((Join-Path $wikisDir $p)) # relative paths resolve against wikis.js
  }
  $entries += [pscustomobject]@{ name = [string]$e.name; path = $p; open = [string]$e.open }
}

# ---------- index every wiki ----------
$epoch = [datetime]::new(1970, 1, 1, 0, 0, 0, [System.DateTimeKind]::Utc)
function EpochOf([datetime]$utc) { [long][Math]::Floor(($utc - $epoch).TotalSeconds) }
$now = EpochOf (Get-Date).ToUniversalTime()
$meta = @(); $pages = @(); $derived = @()
$totalPages = 0; $okWikis = 0
foreach ($e in $entries) {
  if (-not (Test-Path -LiteralPath $e.path -PathType Container)) { Warn "wiki '$($e.name)': '$($e.path)' is not a directory — skipped"; continue }
  $src = ''; $dataMtime = 0; $pageCount = 0
  # 1. fast path: the wiki's own data.js — one file read, seconds even on a latency-heavy share
  $dataJs = Join-Path $e.path 'data.js'
  if (Test-Path -LiteralPath $dataJs -PathType Leaf) {
    $stamp = 0
    if ((Get-Content -LiteralPath $dataJs -Raw) -match 'window\.PAGES_BUILT_AT=(\d+);') { $stamp = [long]$Matches[1] }
    foreach ($dl in (Get-Content -LiteralPath $dataJs)) {
      if ($dl -notmatch '"slug":') { continue }
      $o = $null
      try { $o = ($dl.Trim().TrimEnd(',') | ConvertFrom-Json) } catch { } # a legacy unquoted-keys line will not parse — that is the signal to walk articles/ instead
      if (-not $o -or -not $o.slug) { Warn "wiki '$($e.name)': skipping an entry in data.js that will not parse"; continue }
      if ("$($o.mtime)" -notmatch '^\d+$' -or "$($o.content)" -notmatch '^[A-Za-z0-9+/=]*$') {
        Warn "wiki '$($e.name)': skipping an entry in data.js that will not parse (slug '$($o.slug)')"
        continue
      }
      $src = 'data.js'
      if ($stamp -le 0) { $stamp = EpochOf (Get-Item -LiteralPath $dataJs).LastWriteTimeUtc } # wikis built before the stamp change: fall back to the file's mtime (can lie across copies — documented)
      $pages += [pscustomobject]@{ wiki = $e.name; slug = [string]$o.slug; mtime = [long]$o.mtime; content = [string]$o.content }
      $pageCount++
    }
    if ($src) { $dataMtime = $stamp }
  }
  # 2. fallback: walk articles/ (also covers old wikis whose unquoted-keys data.js will not parse)
  $kb = Join-Path $e.path 'articles'
  if (-not $src -and (Test-Path -LiteralPath $kb -PathType Container)) {
    $src = 'articles/ (walked)'; $maxmt = 0
    foreach ($f in (Get-ChildItem -LiteralPath $kb -Recurse -File -Filter '*.md' | Sort-Object FullName)) {
      $rel = $f.FullName.Substring($kb.Length + 1).Replace('\', '/')
      $slug = $rel.Substring(0, $rel.Length - 3)
      $mt = EpochOf $f.LastWriteTimeUtc
      $pages += [pscustomobject]@{ wiki = $e.name; slug = $slug; mtime = $mt; content = [Convert]::ToBase64String([IO.File]::ReadAllBytes($f.FullName)) }
      $pageCount++
      if ($mt -gt $maxmt) { $maxmt = $mt }
    }
    if ($pageCount -gt 0) { $dataMtime = $maxmt } else { $src = '' } # an empty articles/ is nothing to index
  }
  if (-not $src) { Warn "wiki '$($e.name)': no parseable pages under '$($e.path)' — skipped"; continue }
  if (-not (Test-Path -LiteralPath (Join-Path $e.path 'index.html') -PathType Leaf)) { Warn "wiki '$($e.name)': no index.html at '$($e.path)' — deep links will fail — set `"open`" in wikis.js" }
  $open = $e.open
  if (-not $open) {
    $open = Derive-FileUrl $e.path
    if (-not $open) { Warn "wiki '$($e.name)': cannot derive a file:// URL from '$($e.path)' — set `"open`" in wikis.js — skipped"; continue }
    $derived += "$($e.name) -> $open" # printed below, so every derived URL can be eyeballed
  }
  $age = [int][Math]::Floor(($now - $dataMtime) / 86400); if ($age -lt 0) { $age = 0 } # Floor, not a cast: [int] rounds, build.sh truncates — the two reports must agree
  $dayWord = if ($age -eq 1) { 'day' } else { 'days' }
  Write-Host "$($e.name): $pageCount pages from $src (snapshot $age $dayWord old)"
  $meta += [pscustomobject]@{ name = $e.name; path = $e.path; open = $open; sourcePath = $src; dataMtime = $dataMtime; pages = $pageCount }
  $totalPages += $pageCount; $okWikis++
}

# ---------- write search-index.js ----------
$wikisMtime = EpochOf (Get-Item -LiteralPath $wikisArg).LastWriteTimeUtc
$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine('/* generated by build.ps1 — do not hand-edit; edit wikis.js and re-run the build */')
[void]$sb.AppendLine('window.SEARCH_BUILT_AT=' + $now + ';')
[void]$sb.AppendLine('window.WIKIS_MTIME=' + $wikisMtime + ';') # wikis.js mtime at build time: the page flags it when wikis.js was edited since
if ($meta.Count) {
  $metaLines = foreach ($m in $meta) { '  {"name":"' + (Esc $m.name) + '","path":"' + (Esc $m.path) + '","open":"' + (Esc $m.open) + '","sourcePath":"' + (Esc $m.sourcePath) + '","dataMtime":' + $m.dataMtime + ',"pages":' + $m.pages + '}' }
  [void]$sb.AppendLine('window.WIKIS_META=[')
  [void]$sb.AppendLine(($metaLines -join ",`n")) # comma-joined, no trailing comma: the output must JSON.parse back, like build.sh's
  [void]$sb.AppendLine('];')
} else { [void]$sb.AppendLine('window.WIKIS_META=[];') }
if ($pages.Count) {
  $pageLines = foreach ($p in $pages) { '  {"wiki":"' + (Esc $p.wiki) + '","slug":"' + (Esc $p.slug) + '","mtime":' + $p.mtime + ',"content":"' + $p.content + '"}' }
  [void]$sb.AppendLine('window.PAGES_INDEXED=[')
  [void]$sb.AppendLine(($pageLines -join ",`n"))
  [void]$sb.AppendLine('];')
} else { [void]$sb.AppendLine('window.PAGES_INDEXED=[];') }
[IO.File]::WriteAllText($outArg, $sb.ToString())

# ---------- report ----------
Write-Host ''
Write-Host "$okWikis wikis indexed, $totalPages pages -> $outArg"
if ($derived.Count) {
  Write-Host 'derived open URLs (check these; set "open" in wikis.js for anything odd):'
  foreach ($d in $derived) { Write-Host "  $d" }
}
exit 0