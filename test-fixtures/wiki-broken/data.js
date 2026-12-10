/* FIXTURE: one corrupt entry (non-numeric mtime, non-base64 content) — must be skipped with a warning */
window.PAGES_BUILT_AT=1796200000;
window.PAGES_BUNDLED=[
  {"slug":"Good One","mtime":1796150000,"content":"QSBoZWFsdGh5IGVudHJ5IGZyb20gdGhlIGJyb2tlbiB3aWtpLg=="},
  {"slug":"Bad Entry","mtime":"nope","content":"!!!not base64!!!"},
  {"slug":"Good Two","mtime":1796150002,"content":"QW5vdGhlciBoZWFsdGh5IGVudHJ5Lg=="}
];
