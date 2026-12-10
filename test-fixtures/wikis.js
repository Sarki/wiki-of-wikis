/* wikis.js — FIXTURE for test-build.js / test-search.js (the real one lives in the repo root).
   Format contract (the build parses this line by line, no JS engine — see README):
   one wiki per line inside the WIKIS array, strict JSON object, double quotes,
   comments only on their own lines. Relative paths resolve against this file's folder. */
window.WIKIS = [
  {"name": "A", "path": "./wiki-a"},
  {"name": "B", "path": "./wiki-b"},
  {"name": "Broken", "path": "./wiki-broken"},
  {"name": "Legacy", "path": "./wiki-legacy"},
  {"name": "Spacey", "path": "./Wiki Space"},
  {"name": "Missing", "path": "./does-not-exist"}
];
window.SEARCH = {
  "maxResults": 200,
  "staleAfterDays": 30,
  "warningsEnabled": true
};