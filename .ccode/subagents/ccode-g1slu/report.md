AUDIT RESULT: 2 confirmed, reproducible bugs in `shared/edit-core.js` (a pure module — imports nothing outside shared/). All work was read-only; no repo files were touched.

BUG 1 (primary) — Delete All Left at line start leaves a stray CR in CRLF files
File: /workspace/repo/shared/edit-core.js:449 (in `deleteAllSide`, the `dir < 0` branch)
Repro:
  node --input-type=module -e "import {deleteAllSide} from '/workspace/repo/shared/edit-core.js'; console.log(JSON.stringify(deleteAllSide('a\r\nb',{start:3,end:3},-1)))"
Actual:   {"text":"a\rb","start":2,"end":2}
Expected: {"text":"ab","start":1,"end":1}   (the line break CRLF should be removed; the module states "Lines keep their \"\\r\"", and the dir>0 counterpart correctly removes "a\r\nb"→"ab")
Cause: `return line > 0 ? remove(lineStart - 1, lineStart) : ...` deletes only the "\n" code unit; in CRLF the preceding "\r" is left behind, so every Delete-All-Left at a line start corrupts the file with an orphan CR (also the returned caret lands one column too far right). Same defect reproduces at the empty line after a trailing CRLF: deleteAllSide("a\r\n",{start:3,end:3},-1) → "a\r" (expected "a").
One-sentence fix: delete the full line break by also consuming a "\r" before the "\n": `const from = lineStart >= 2 && text[lineStart - 2] === "\r" ? lineStart - 2 : lineStart - 1; return line > 0 ? remove(from, lineStart) : unchanged(text, sel);`.

BUG 2 — Transpose Characters corrupts surrogate pairs
File: /workspace/repo/shared/edit-core.js:422 (in `transposeCharacters`; `const chars = content.split("")`)
Repro:
  node --input-type=module -e "import {transposeCharacters} from '/workspace/repo/shared/edit-core.js'; console.log(JSON.stringify(transposeCharacters('😀',{start:2,end:2})))"
Actual:   {"text":"\ude00\ud83d","start":2,"end":2}   (a lone low surrogate followed by a lone high surrogate — invalid UTF-16; note this is exactly .split("") splitting the code point into two units and swapping the halves)
Expected: {"text":"😀","start":2,"end":2}   (a single character: nothing to swap)
Also for "a😀" at end (col 3) it yields "a\ude00\ud83d" instead of "😀a", and for any cursor at a surrogate boundary (e.g. "x😀y" col 2) it splits the emoji. The module elsewhere deliberately preserves surrogate pairs (see diffSpan lines 583–592 and the test "diff span ... keeps surrogate pairs whole"), so this is a real inconsistency, not a style choice.
One-sentence fix: index by code points instead of UTF-16 code units — e.g. build `const chars = Array.from(content)` (and derive left/right/at in code-point space) so a surrogate pair is transposed as one character and the single-character case returns unchanged.

THIN-TEST BACKUP CANDIDATES (pure modules, verified untested):
- shared/caps-semantic-tokens.js — no test file at all; sole export `semanticTokenCapability(api)` is never referenced by any test.
- shared/vm-scm-web.js — has tests (web-scm-*.test.mjs) but two exported functions are untested: `hunkApplyArgs(patch, {...})` and `hunkActionsOf({...})`.

Other pure modules I probed with no defect reproduced: encoding-core (0 roundtrip mismatches across all code points for iso88591/windows1252), jsonc (10/10 cases), quickopen-core (0 mismatches over 300 paths × 1500 queries), perf-core topK (equals sort+slice), plus hand analysis of git-core, tree-core, problem-filter-core, updates-core, vm-diff, extensions-core. In edit-core.js specifically I also fuzzed diffSpan's rebuild invariant (200k random unicode string pairs, 0 failures).
