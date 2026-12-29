# UI/UX Audit: herdr-vscode web workbench

**Browser phase skipped: Chromium is not installed in this sandbox and there is no network to install it.**
`node web/server/server.js --port 3411 --no-token` started and answered `200` on `/`, but
`npx playwright install chrome` and every Chromium path on the machine are absent, so widths,
themes, axe and screenshots could not be captured. This is a source-only audit: every finding below
is backed by a measured value from the CSS/JS source and by a regression test that fails on the
parent commit.

## Audit summary

| Severity | Count | Fixed | Unchanged |
| --- | --- | --- | --- |
| Critical | 0 | 0 | 0 |
| High | 2 | 2 | 0 |
| Medium | 3 | 3 | 0 |
| Low | 3 | 0 | 3 |

No unresolved critical or high findings. The three low findings are listed for a person at the end.

**User tasks picked for the audit** (from the activity bar and title bar, as the unattended run
requires): (1) Explore a repo and open a file, (2) review changes in Source Control and commit,
(3) open Quick Open / the command palette. UI-002 affects all three because every destructive or
text-entry step used a native browser dialog. UI-001 and UI-005 affect (1) and (2); UI-003 affects
all three; UI-004 affects every screen on load.

**Rubric scores: not scored.** The rubric needs the running app at four widths and both themes; a
source-only pass cannot measure hierarchy, spacing or visual balance honestly. Test gaps are listed
at the end.

## Findings

### UI-001 — Secondary text misses 4.5:1, and `--dim` leaked from the standalone SCM page

```yaml
id: UI-001
title: Secondary text is below WCAG AA contrast and --dim is not a theme token
category: accessibility
severity: high
confidence: confirmed
route: all web workbench screens (Explorer, Search, Source Control, Quick Open, Status bar)
component: theme tokens
source: shared/web-theme-core.js:33, web/client/scm/scm.css:2, web/client/shell.css:4
viewport: 1440x900 and 390x844 (values are theme-level, width independent)
theme: dark and light
dir: ltr
state: default
steps: [Open the web workbench, read meta text in the Explorer, Source Control or Quick Open]
expected: Secondary text is at least 4.5:1 on the page, the chrome and a selected row in every theme
actual: --muted maps to the theme's dim colour (3.59:1 on the dark page, 4.33:1 on light chrome), and --dim is defined only by scm.css as a fixed #8b8b8b (3.21:1 on light chrome)
user_impact: Labels, paths, line numbers and meta text are hard to read, especially in light mode
evidence: [measured contrast in the fix table below, tests/web-ui-tokens.test.mjs]
rule: frontend-guidelines.md "Accessibility (WCAG 2.2 AA)" / taste.md "Color"
suggested_fix: Raise the muted values in themes/*.json, derive --dim from the theme tokens, and scope the SCM standalone defaults to pages without data-theme
regression_test: tests/web-ui-tokens.test.mjs
fix_status: FIXED
fix_commit: ab7f33b
```

Measured before and after (`--muted` on the page, chrome and selected row):

| Theme | Surface | Before | After |
| --- | --- | --- | --- |
| dark-modern | `--bg` / `--side` / `--selected` | 3.59 / 3.87 / 2.61 | 6.39 / 6.89 / 4.65 |
| light-modern | `--bg` / `--side` / `--selected` | 4.59 / 4.33 / 3.75 | 5.65 / 5.32 / 4.61 |
| one-monokai | `--bg` / `--side` / `--selected` | 3.73 / 4.10 / 3.48 | 4.87 / 5.36 / 4.55 |
| dark-plus | `--bg` / `--side` / `--selected` | 4.52 / 4.15 / 3.25 | 6.37 / 5.85 / 4.58 |

Fix: `themes/*.json` dim values changed; `web/client/shell.css` derives `--dim`, `--line`, `--add`,
`--del`, `--green`, `--yellow`, `--red` from theme tokens; `scm.css` defaults are now
`:root:not([data-theme])`, so they no longer override a themed workbench page. Text that used
`--dim` (paths, line numbers, empty states, repository labels) uses `--muted`; icons and disabled
controls keep `--dim`.

### UI-002 — Native `window.confirm` / `window.prompt` in the web workbench

```yaml
id: UI-002
title: Destructive and text-entry steps use native browser dialogs
category: design-mismatch
severity: high
confidence: confirmed
route: Explorer, tabs, file editor, Browser favorites
component: workspace.js, tabs.js, files.js, browser.js
source: web/client/views/workspace.js:69-330, web/client/views/tabs.js:15-172, web/client/views/files.js:67, web/client/views/browser.js:304
viewport: any
theme: any
dir: ltr
state: delete, rename, new file, close dirty tab, Save As, delete favorite
steps: [Right-click an Explorer row and choose Delete, or close a dirty tab, or use File: Save As]
expected: A themed in-app dialog that traps focus, closes on Escape, returns focus and names the target
actual: window.prompt / window.confirm opened 13 times; they block the page, ignore the theme, cannot be styled or tested and lose the visual language
user_impact: Every destructive action and every path entry feels native and inconsistent; the danger action is not visually marked
evidence: [tests/web-ui-dialogs.test.mjs, web/client/views/dialog.js]
rule: frontend-guidelines.md "Dialogs & Popups" / taste.md "Custom controls and scrollbars"
suggested_fix: Add one shared in-app dialog and route every call through it
regression_test: tests/web-ui-dialogs.test.mjs
fix_status: FIXED
fix_commit: 64b85b9
```

Fix: new `web/client/views/dialog.js` (`confirmAction`, `promptAction`) renders a labelled
`role="alertdialog"`/`role="dialog"` with `aria-modal`, `aria-labelledby`, a focus trap, Escape to
cancel and focus return. Destructive answers use `.dialog-danger` and start on Cancel. All 13 native
calls were replaced; the test walks every web client JS file and fails on `window.confirm`,
`window.prompt` or `window.alert`.

### UI-003 — Interactive targets under 24x24

```yaml
id: UI-003
title: Tree rows, tab close, search toggles and SCM actions are 18-22px
category: accessibility
severity: medium
confidence: confirmed
route: Explorer, Search, tabs, bottom panel, Source Control
component: shell.css, views.css, scm.css
source: web/client/views/views.css:7,121; web/client/shell.css:76,86-87; web/client/scm/scm.css:19,27,82
viewport: 1440x900
theme: any
dir: ltr
state: default
steps: [Try to close a tab or toggle Match Case with a mouse or a touch screen]
expected: Every pointer target is at least 24x24 CSS px (44px on touch)
actual: tab close 18px, search toggles 20px, tree and list rows 22px, SCM row actions 20px, split divider 8px wide
user_impact: Small targets are hard to hit, a WCAG 2.2 AA failure
evidence: [tests/web-ui-targets.test.mjs]
rule: frontend-guidelines.md "Accessibility (WCAG 2.2 AA)" / WCAG 2.5.8
suggested_fix: Raise the desktop sizes to 24px and widen the split divider's hit area while keeping its 2px visual line
regression_test: tests/web-ui-targets.test.mjs
fix_status: FIXED
fix_commit: 62e3580
```

Fix: tab close, tree/workspace rows, search rows and toggles, view rows, settings checkboxes,
terminal tabs, panel actions, breadcrumbs, SCM rows/actions and the split divider are now at least
24px on their interactive axis. The 44px touch sizes in the existing media blocks are unchanged.

### UI-004 — Dark flash before the theme is applied

```yaml
id: UI-004
title: The page paints data-theme=dark and switches after the module runs
category: design-mismatch
severity: medium
confidence: confirmed
route: all screens on load
component: web/client/index.html, web/client/shell.js
source: web/client/index.html:2-13, web/client/shell.js:66-76
viewport: any
theme: light, autoDetectColorScheme on
dir: ltr
state: first load and reload
steps: [Set window.autoDetectColorScheme on a light OS, open the workbench]
expected: The first paint is already the resolved theme and the page declares color-scheme
actual: index.html hardcodes the dark theme; applyTheme() runs only after the WebSocket connects, so light users see a dark flash on every load
user_impact: A visible flash on every load, and the wrong scrollbar/control scheme until the socket is ready
evidence: [tests/web-ui-theme-boot.test.mjs]
rule: taste.md "Interaction and accessibility" 4 / frontend-guidelines.md "Light and dark themes"
suggested_fix: Add a head script that paints the cached resolved theme (OS scheme on a first visit), cache the resolved name in shell.js, and add the color-scheme meta
regression_test: tests/web-ui-theme-boot.test.mjs
fix_status: FIXED
fix_commit: 89ab855
```

Fix: `index.html` has `<meta name="color-scheme" content="dark light">` and one inline head script
before the stylesheets. It reads `herdr-vscode.theme` from localStorage (a runtime cache, not a
setting) and falls back to the OS scheme, using the layout's own theme names. `applyTheme()` writes
the resolved name back after it settles the fallback. A returning user gets no flash; a first visit
follows the OS.

### UI-005 — Dark-only colours break the light theme

```yaml
id: UI-005
title: Selected graph row, current find match and Markdown links are unreadable in light mode
category: accessibility
severity: medium
confidence: confirmed
route: Git History, file editor find bar, Markdown preview
component: views.css
source: web/client/views/views.css:88,110,138,155-157
viewport: 1440x900
theme: light
dir: ltr
state: selected row, current match, Markdown link
steps: [Open Git History in light mode and select a commit; press Cmd+F and jump to a match; open a Markdown file]
expected: Text stays readable in both themes and colours come from the tokens
actual: selected graph row is #3b3b3b on #04395e (1.07:1), find current is 1.65:1, Markdown links are #3794ff on white (3.07:1)
user_impact: The selected commit and the current match look blank; links are hard to read
evidence: [measured contrast below, tests/web-ui-light-theme.test.mjs]
rule: frontend-guidelines.md "Light and dark themes" / taste.md "Color"
suggested_fix: Use --selected, --selection, --accent, the ANSI tokens and --shadow-color instead of fixed dark colours
regression_test: tests/web-ui-light-theme.test.mjs
fix_status: FIXED
fix_commit: 89fe407
```

Measured: graph row 1.07:1 → 9.14:1; current find match 1.65:1 → 7.38:1; Markdown link on
white 3.07:1 → 7.73:1 (and 4.85:1 on the dark page). CI status glyphs, search diff tints, the active
chip and floating shadows now use `--ansi*`, `--accent-fg` and `--shadow-color` too.

## Unfixed findings (for a person)

### UI-006 — Native select and checkbox in the Settings form

```yaml
id: UI-006
title: The Settings editor still renders raw select and checkbox controls
category: design-mismatch
severity: low
confidence: confirmed
route: Settings (Cmd+,)
component: settings.js
source: web/client/views/settings.js:44-56
viewport: 1440x900
theme: dark and light
dir: ltr
state: an enum setting and a boolean setting
steps: [Open Settings and look at any enum or toggle]
expected: A component-bank control with the repo's custom arrow and check mark
actual: document.createElement("select") and input type=checkbox, styled only with accent-color
user_impact: The arrow and check mark look native and differ per OS, but the controls work and are keyboard accessible
evidence: [source only; no browser]
rule: frontend-guidelines.md "Custom controls, no browser defaults"
suggested_fix: Add a small Listbox/Checkbox component to the web client and use it in settings.js and the encoding picker in files.js
fix_status: UNCHANGED
fix_reason: A custom listbox is a larger change than this audit's UI fixes; it needs its own keyboard/ARIA review and tests
```

### UI-007 — No skeleton or slow-state note

```yaml
id: UI-007
title: Data views show plain text while loading and have no 8-second slow note
category: ux-recommendation
severity: low
confidence: needs-review
route: Explorer, Running, Projects, Pending, CI
component: views
source: web/client/views/views.css:163, web/client/views/workspace.js render
viewport: 1440x900
theme: any
dir: ltr
state: first load, slow server
steps: [Open the workbench with a slow or hung git process]
expected: Skeleton rows shaped like the result, then a "Still loading" note with Retry after about 8 s
actual: a text-only .view-empty or .view-error; no deadline
user_impact: A slow repo looks empty rather than loading
evidence: [source only; no browser]
rule: frontend-guidelines.md "Loading, error and slow states"
suggested_fix: Add skeleton rows and a deadline with Retry to the data views
fix_status: UNCHANGED
fix_reason: ux-recommendation; this audit does not change judgment calls without approval
```

### UI-008 — Some inputs keep the default focus ring

```yaml
id: UI-008
title: View toolbar and SCM text inputs rely on the browser focus ring
category: accessibility
severity: low
confidence: confirmed
route: Running, Projects, Source Control commit box
component: views.css, scm.css
source: web/client/views/views.css:135, web/client/scm/scm.css:12,52
viewport: 1440x900
theme: dark and light
dir: ltr
state: keyboard focus
steps: [Tab to a filter input or the commit message]
expected: The token focus ring used by .view-input and .dialog-input
actual: the browser default outline (visible, but not the app's style)
user_impact: Inconsistent focus styling; keyboard focus is still visible
evidence: [source only; no browser]
rule: frontend-guidelines.md "Custom controls, no browser defaults" / taste.md "Interaction and accessibility"
suggested_fix: Add one global :focus-visible rule for input, textarea and select
fix_status: UNCHANGED
fix_reason: low polish; the default ring still passes the WCAG focus-visible requirement
```

## Test gaps

- No Playwright or axe run: Chromium is unavailable and the sandbox has no network to install it.
  The web client also has no browser test harness of its own; `storybook/test-stories.mjs` exists but
  also needs a browser.
- No jsdom dependency, so the new dialog has no DOM unit test. Its contract is covered by a source
  test plus `tests/web-ui-dialogs.test.mjs` importing the module for syntax and exports; the focus
  trap and Escape path need a browser check.
- The five regression tests are static (CSS values, token contrast, source scans). They are
  deterministic and fail on the parent commit, but they cannot replace the four-width matrix.
- Freshly added: `tests/web-ui-tokens.test.mjs`, `tests/web-ui-dialogs.test.mjs`,
  `tests/web-ui-targets.test.mjs`, `tests/web-ui-theme-boot.test.mjs`,
  `tests/web-ui-light-theme.test.mjs`.

## Verification

- `npm test`: 1507 passed, 0 failed, 1 skipped (the skip is the existing environment-dependent one).
- `node tools/build-web-theme.mjs`: `web/client/theme.css` equals the generator output (also checked
  by `tests/web-theme.test.mjs`).
- `npm run typecheck`: 0 of 20 projects checked, 0 failed — every project is skipped because
  `gpui-kit.d.ts` / `jsconfig.json` are generated by `herdr-app check`, which this sandbox does not
  have.
- `npm run lint`: **could not run** — `node_modules/oxlint` crashes with `Bus error` (SIGBUS) in this
  gVisor sandbox, for both the gnu and musl native bindings, even on `--version`. Every changed
  JavaScript file passes `node --check`.
- Screenshots: none; the browser phase was skipped. See `screens/README.md`.
