#!/usr/bin/env bash
# wiki-of-wikis build: merge the wikis listed in wikis.js into search-index.js. No network, no server,
# no jq, no node — the same bare-metal promise as bare-metal-markdown-wiki's build.sh.
# Usage: ./build.sh [wikis.js] [search-index.js]   (defaults: both in this folder)
#        ./build.sh --emit-url '<path>'    (print the derived file:// URL for a path; for tests)
set -euo pipefail
export LC_ALL=C # byte semantics for the URL encoder below; filenames pass through untouched

# ---------- helpers ----------
json_str() { # emit a double-quoted JS string from $1: escape backslash, double-quote, CR/LF — any one of them ends a JS string literal early and blanks the whole file (copied from bare-metal-markdown-wiki/build.sh)
  local s=$1
  s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//$'\n'/\\n}"; s="${s//$'\r'/\\r}"
  printf '"%s"' "$s"
}
warn() { printf 'warning: %s\n' "$1" >&2; }
fail() { printf 'error: %s\n' "$1" >&2; exit 1; }
mtime_of() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || date -r "$1" +%s 2>/dev/null; } # epoch seconds of a file's mtime: GNU stat (Linux), BSD stat -f (macOS), GNU date --reference — the wiki's date-||-stat idiom misses macOS, where neither branch works

urlencode() { # percent-encode spaces, #, ?, % and every non-ASCII byte; % first so the % this emits is not re-encoded
  local s=$1 out= i c n
  s=${s//%/%25}
  for (( i=0; i<${#s}; i++ )); do
    c=${s:i:1}
    case $c in
      ' ') out+='%20' ;;
      '#') out+='%23' ;;
      '?') out+='%3F' ;;
      *) n=$(printf '%d' "'$c")
         if (( n < 33 || n > 126 )); then out+=$(printf '%%%02X' "$n"); else out+=$c; fi ;;
    esac
  done
  printf '%s' "$out"
}
derive_file_url() { # a wiki path -> the file:// URL that opens its index.html. UNC \\host\share -> file://host/share
  # (first component = host — the "three slashes are a hostname" quirk the wiki's README documents);
  # C:\foo -> file:///C:/foo; /srv -> file:///srv. Percent-encoded. `open` in wikis.js overrides all of it.
  local p=$1 prefix
  case $p in
    \\*) prefix='file://'; p=${p//\\//}; while [ "${p#/}" != "$p" ]; do p=${p#/}; done ;; # UNC: strip leading backslashes, first component = host
    [A-Za-z]:\\*|[A-Za-z]:/*) prefix='file://'; p="/${p:0:1}:${p:2}"; p=${p//\\//} ;;
    /*) prefix='file://' ;;
    *) return 1 ;;
  esac
  printf '%s%s/index.html\n' "$prefix" "$(urlencode "$p")"
}

# ---------- args (before cd, so they resolve against the caller's cwd) ----------
if [ "${1:-}" = "--emit-url" ]; then
  [ $# -ge 2 ] || { echo "usage: build.sh --emit-url <path>" >&2; exit 2; }
  derive_file_url "$2" || { echo "cannot derive a file:// URL from: $2" >&2; exit 2; }
  exit 0
fi
wikis_arg=${1:-wikis.js}
out_arg=${2:-search-index.js}
case $wikis_arg in /*) ;; *) wikis_arg="$PWD/$wikis_arg" ;; esac
case $out_arg in /*) ;; *) out_arg="$PWD/$out_arg" ;; esac
cd "$(dirname "$0")"

# ---------- read wikis.js (format contract: one strict-JSON entry per line — see README) ----------
# Values are emitted back into search-index.js as raw JSON bodies, so they must be strict-JSON:
# double quotes, backslashes escaped (C:\\foo), no escaped quotes inside names/paths.
[ -f "$wikis_arg" ] || fail "no wikis file at $wikis_arg — copy the example from the README"
start=$(grep -n '^window\.WIKIS[[:space:]]*=' "$wikis_arg" | head -1 | cut -d: -f1) || true
[ -n "$start" ] || fail "$wikis_arg: no 'window.WIKIS = [' line found"
sed -n "${start}p" "$wikis_arg" | grep -q '\[' || fail "$wikis_arg:$start: the window.WIKIS line must end in '['"
end_rel=$(tail -n +"$((start + 1))" "$wikis_arg" | grep -n '^\];' | head -1 | cut -d: -f1) || true
[ -n "$end_rel" ] || fail "$wikis_arg: unterminated WIKIS array — expected a line with just '];'"
end=$((start + end_rel))

entry_re='^[[:space:]]*\{.*"name".*"path".*\}[[:space:]]*,?$'
wikis_dir=$(dirname "$wikis_arg")
names=(); paths=(); opens=(); seen_list='|' # leading pipe: the duplicate check looks for |name| inside it
ln=$start
if [ "$end" -gt "$((start + 1))" ]; then # an empty array has no body — sed ranges like '2,1p' would misbehave
while IFS= read -r line; do
  ln=$((ln + 1))
  [ -n "${line//[[:space:]]/}" ] || continue                      # blank
  case ${line#"${line%%[![:space:]]*}"} in //*) continue ;; esac  # own-line comment
  [[ $line =~ $entry_re ]] || fail "$wikis_arg:$ln: malformed entry line (one strict-JSON object per line, double quotes): $line"
  rest=${line#*'"name"'}; rest=${rest#*'"'}; name=${rest%%'"'*}   # raw JSON body of "name"
  [ -n "$name" ] || fail "$wikis_arg:$ln: entry without a name"
  case $seen_list in *"|$name|"*) fail "$wikis_arg:$ln: duplicate wiki name '$name'" ;; esac
  seen_list+="$name|"
  rest=${line#*'"path"'}; rest=${rest#*'"'}; path=${rest%%'"'*}
  [ -n "$path" ] || fail "$wikis_arg:$ln: entry '$name' without a path"
  open=
  if [[ $line == *'"open"'* ]]; then rest=${line#*'"open"'}; rest=${rest#*'"'}; open=${rest%%'"'*}; fi
  case $path in /*|[A-Za-z]:[\\/]*|\\*) ;; *) path="$wikis_dir/${path#./}" ;; esac # relative paths resolve against wikis.js
  names+=("$name"); paths+=("$path"); opens+=("$open")
done < <(sed -n "$((start + 1)),$((end - 1))p" "$wikis_arg")
fi

# ---------- index every wiki ----------
meta_out=; page_out=
now=$(date +%s)
total_pages=0; ok_wikis=0; derived=()
for (( w=0; w<${#names[@]}; w++ )); do
  name=${names[$w]}; path=${paths[$w]}; open=${opens[$w]} # raw JSON bodies: used as-is on POSIX, emitted raw below
  if [ ! -d "$path" ]; then warn "wiki '$name': '$path' is not a directory — skipped"; continue; fi
  src=''; data_mtime=0; pages=0
  # 1. fast path: the wiki's own data.js — one file read, seconds even on a latency-heavy share
  if [ -f "$path/data.js" ]; then
    stamp=$(sed -n 's/^window\.PAGES_BUILT_AT=\([0-9]*\);.*/\1/p' "$path/data.js" | head -1) || true
    while IFS= read -r line; do
      slug=${line#*'"slug":"'}; [ "$slug" != "$line" ] || continue # no marker: not an entry line we understand
      # pattern in a variable: bash 5.3 mis-parses an inline '..."..."...' pattern in ${var%%...} (strips nothing)
      sep='","mtime":*'
      slug=${slug%%$sep}
      rest=${line#*'"mtime":'}; mt=${rest%%,*}
      content=${line##*'"content":"'}; content=${content%%'"'*}
      if [[ ! $mt =~ ^[0-9]+$ ]] || [[ ! $content =~ ^[A-Za-z0-9+/=]*$ ]]; then
        warn "wiki '$name': skipping an entry in data.js that will not parse (slug '$slug')"
        continue
      fi
      src='data.js'
      page_out+="${page_out:+,}"$'\n'"  {\"wiki\":\"$name\",\"slug\":\"$slug\",\"mtime\":$mt,\"content\":\"$content\"}" # slug/content are raw JSON bodies from the source: already escaped, re-emitted as-is
      pages=$((pages + 1))
    done < <(grep '"slug":' "$path/data.js" || true)
    if [ -n "$src" ]; then # wikis built before the stamp change: fall back to the file's mtime (can lie across copies — documented)
      if [ -z "$stamp" ] || [ "$stamp" = "0" ]; then stamp=$(mtime_of "$path/data.js"); fi
      data_mtime=$stamp
    fi
  fi
  # 2. fallback: walk articles/ (also covers old wikis whose unquoted-keys data.js will not parse)
  if [ -z "$src" ] && [ -d "$path/articles" ]; then
    src='articles/ (walked)'; maxmt=0
    while IFS= read -r -d '' f; do
      rel=${f#"$path/articles"/}; slug=${rel%.md}
      mt=$(mtime_of "$f")
      [[ $mt =~ ^[0-9]+$ ]] || { warn "wiki '$name': cannot read the mtime of '$rel' — entry skipped"; continue; }
      page_out+="${page_out:+,}"$'\n'"  {\"wiki\":\"$name\",\"slug\":$(json_str "$slug"),\"mtime\":$mt,\"content\":\"$(base64 < "$f" | tr -d '\n')\"}"
      pages=$((pages + 1))
      (( mt > maxmt )) && maxmt=$mt
    done < <(find "$path/articles" -type f -name '*.md' -print0 | sort -z)
    if [ "$pages" -gt 0 ]; then data_mtime=$maxmt; else src=''; fi # an empty articles/ is nothing to index
  fi
  if [ -z "$src" ]; then warn "wiki '$name': no parseable pages under '$path' — skipped"; continue; fi
  if [[ ! $data_mtime =~ ^[0-9]+$ ]]; then warn "wiki '$name': snapshot time unknown — skipped"; continue; fi # never emit a non-numeric dataMtime: the page would compute a NaN age
  [ -f "$path/index.html" ] || warn "wiki '$name': no index.html at '$path' — deep links will fail — set \"open\" in wikis.js"
  if [ -z "$open" ]; then
    open=$(derive_file_url "$path") || { warn "wiki '$name': cannot derive a file:// URL from '$path' — set \"open\" in wikis.js — skipped"; continue; }
    derived+=("$name -> $open") # printed below, so every derived URL can be eyeballed
  fi
  age=$(( (now - data_mtime) / 86400 )); (( age < 0 )) && age=0
  printf '%s: %d pages from %s (snapshot %d day%s old)\n' "$name" "$pages" "$src" "$age" "$([ "$age" = 1 ] || echo s)"
  meta_out+="${meta_out:+,}"$'\n'"  {\"name\":\"$name\",\"path\":$(json_str "$path"),\"open\":\"$open\",\"sourcePath\":\"$src\",\"dataMtime\":$data_mtime,\"pages\":$pages}"
  total_pages=$((total_pages + pages)); ok_wikis=$((ok_wikis + 1))
done

# ---------- write search-index.js ----------
wikis_mtime=$(mtime_of "$wikis_arg")
{
  echo '/* generated by build.sh — do not hand-edit; edit wikis.js and re-run the build */'
  echo "window.SEARCH_BUILT_AT=$now;"
  echo "window.WIKIS_MTIME=$wikis_mtime;" # wikis.js mtime at build time: the page flags it when wikis.js was edited since
  if [ -n "$meta_out" ]; then printf 'window.WIKIS_META=[%s\n];\n' "$meta_out"; else printf 'window.WIKIS_META=[];\n'; fi
  if [ -n "$page_out" ]; then printf 'window.PAGES_INDEXED=[%s\n];\n' "$page_out"; else printf 'window.PAGES_INDEXED=[];\n'; fi
} > "$out_arg"

# ---------- report ----------
echo
echo "$ok_wikis wikis indexed, $total_pages pages, $(du -h "$out_arg" | cut -f1) -> $out_arg"
if [ "${#derived[@]}" -gt 0 ]; then
  echo 'derived open URLs (check these; set "open" in wikis.js for anything odd):'
  printf '  %s\n' "${derived[@]}"
fi
exit 0