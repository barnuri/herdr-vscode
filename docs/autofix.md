# Auto fix

Run `node tools/autofix.mjs` before a commit. It is deterministic: it applies oxlint's safe fixes to
`shared/`, `tools/` and `tests/`, then runs `npm run lint` (also the mods' own files) and
`npm run typecheck` (`tsc` on `shared/` and on each mod). It exits 1 when either still fails.

## What it fixes

- Style rules oxlint can rewrite: `startsWith` instead of a caret regex, `toSorted`, unused imports.
- Nothing in `mods/`: the generated copies of `shared/` are rewritten by `node tools/build.mjs`, and lint
  skips them (they are gitignored). Fix lint errors in the mods' own files by hand.

## What it cannot fix

Type errors (`tsc`) need a type choice. Fix them by hand, with JSDoc only (Herdr loads `.js`):

- Color props want `` `#${string}` ``: `/** @type {`#${string}`} */ (x)`.
- `shared("key")` returns `unknown`: cast with a `@typedef`.
- Host objects (`el`, `cx`, `theme`, events) and callback parameters: `any`.
- Never add `?.` or remove code to satisfy `tsc`: behavior must not change.

## Known conflicts

- oxlint `no-useless-fallback-in-spread` removes `?? {}` in `{ ...x ?? {} }`. `tsc` then rejects the
  spread of a possibly-undefined value. Keep the fallback and add
  `// oxlint-disable-next-line unicorn/no-useless-fallback-in-spread -- <reason>`.
- Run `npx oxlint --fix` only on `shared tools tests`. Run `tsc` after every fix pass.

## Mods

`npm run typecheck` runs `tsc -p mods/<mod>/jsconfig.json` for each mod; each must report 0 errors.
Herdr generates `gpui-kit.d.ts` and the mods' `jsconfig.json` (`herdr-app check mods/<mod>/`), and git
ignores them, so a project without them is skipped with a message. Use `npx tsc`, the local
TypeScript 7, not a global `tsc`.
