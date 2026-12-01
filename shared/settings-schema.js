// The one list of every herdr-vscode user setting in ~/.config/herdr-vscode/settings.json.
// The Settings editor (herdr-vscode-activity) draws its form from it, and tools/settings-docs.mjs
// writes the CLAUDE.md table and the README "Settings" section from it.
//
// Each entry: section and key (the file's { section: { key } }), type ("boolean" | "number" |
// "string" | "enum" | "array" | "object"), default (what the code uses when the key is missing;
// null when it comes from elsewhere, such as Herdr's font), enum (for "enum"), min / max (for
// "number"), description (the Settings editor and the docs). Optional for the docs table only:
// doc (the What cell, when it differs from description), docDefault (the Default cell, when the
// plain value says too little) and docRow (consecutive
// entries with the same docRow share one table row that uses the first entry's text).

/**
 * @typedef {{
 *   section: string, key: string, type: "boolean" | "number" | "string" | "enum" | "array" | "object",
 *   default: unknown, description: string, enum?: string[], min?: number, max?: number, step?: number,
 *   doc?: string, docDefault?: string, docRow?: string, applied?: boolean,
 * }} SettingSpec
 */

/** @type {Readonly<Record<string, string>>} */
export const SECTION_TITLES = Object.freeze({
  activity: "Activity Bar",
  scm: "Source Control",
  files: "Files",
  explorer: "Explorer",
  editor: "Text Editor",
  tabs: "Tabs",
  search: "Search",
  find: "Find",
  graph: "Git History",
  ci: "CI / CD",
  panel: "Panel",
  ports: "Ports",
  terminal: "Terminal",
  pending: "Pending Repos",
  quickOpen: "Quick Open",
  workbench: "Workbench",
  profiles: "Profiles",
  languages: "Languages",
  extensions: "Extensions",
  features: "Features",
  polling: "Background Polling",
  window: "Window",
  diffEditor: "Diff Editor",
});

const IMPORTED = "Imported from VS Code; not applied (gpui's editor has no such options)";
const IMPORTED_TABS = "Imported from VS Code; not applied yet";

/** @type {ReadonlyArray<SettingSpec>} */
export const SETTINGS = Object.freeze([
  { section: "activity", key: "order", type: "array", default: [], docDefault: "`[]` (built-in order)", description: "Activity bar icon order" },
  { section: "activity", key: "hidden", type: "array", default: [], description: "Hidden activity bar icons" },
  { section: "activity", key: "explorerSections", type: "object", default: null, docDefault: "layout default", description: "Explorer sections shown (`timeline`, `npm`)" },
  { section: "scm", key: "view", type: "enum", enum: ["flat", "tree"], default: "flat", description: "Source Control \"View as List\" (`\"flat\"`) or \"View as Tree\" (`\"tree\"`)" },
  { section: "scm", key: "diffLayout", type: "enum", enum: ["inline", "split"], default: "inline", description: "Diff layout: `\"split\"` (side by side) or `\"inline\"`" },
  { section: "scm", key: "splitRatio", type: "number", default: 0.5, min: 0.15, max: 0.85, step: 0.05, description: "Side by side: the left side's share of the width (0.15–0.85), set by dragging the divider" },
  { section: "scm", key: "editButton", type: "boolean", default: true, description: "Split diff header Edit button: swaps the right side for the whole working file in an editor (not aligned with the left). Temporary until herdr-app#1239 lands; off hides the button" },
  { section: "files", key: "autoSave", type: "enum", enum: ["afterDelay", "off"], default: "afterDelay", description: "Auto Save: `\"afterDelay\"` or `\"off\"`" },
  { section: "files", key: "formatOnSave", type: "boolean", default: false, description: "Format on Save: ⌘S runs the file's formatter (prettier, ruff or black, gofmt, rustfmt) before writing; delayed saves do not format" },
  { section: "files", key: "trimTrailingWhitespace", type: "boolean", default: false, description: "Save: remove trailing whitespace at the end of each line in the file editor" },
  { section: "files", key: "insertFinalNewline", type: "boolean", default: false, description: "Save: end the file with one newline in the file editor" },
  { section: "files", key: "trimFinalNewlines", type: "boolean", default: false, description: "Save: remove extra blank lines at the end of the file in the file editor" },
  { section: "files", key: "blame", type: "boolean", default: false, description: "Blame column in the file viewer" },
  { section: "files", key: "exclude", type: "object", default: {}, docDefault: "`{}`", description: "Glob patterns of files and folders the Explorer hides (VS Code `files.exclude`: `{ \"**/node_modules\": true }`)" },
  { section: "explorer", key: "showHidden", type: "boolean", default: true, description: "Show hidden (dot) files in the Explorer and Files trees" },
  { section: "explorer", key: "indent", type: "number", default: 16, min: 0, max: 40, description: "Tree indent per level in px (0–40), Explorer, Files and Source Control trees" },
  { section: "explorer", key: "restoreWorkspace", type: "boolean", default: false, description: "Reopen the last opened workspace after a restart; off = one-folder mode (the focused repo)" },
  { section: "explorer", key: "indentGuides", type: "enum", enum: ["always", "onHover", "none"], default: "always", description: "Tree indent guides: `\"always\"`, `\"onHover\"` or `\"none\"`" },
  { section: "editor", key: "fontFamily", type: "string", default: null, docDefault: "Herdr's font", description: "Code view font (preview, editor, diff, blame, hashes)" },
  { section: "editor", key: "fontSize", type: "number", default: null, min: 6, max: 100, docDefault: "Herdr's size", description: "Code view font size" },
  { section: "editor", key: "lineHeight", type: "number", default: 1.55, min: 1, max: 3, step: 0.05, description: "Code row height as a multiple of the font size" },
  { section: "editor", key: "tabSize", type: "number", default: 4, min: 1, max: 16, description: "Spaces per tab in previews and diffs" },
  { section: "editor", key: "insertSpaces", type: "boolean", default: true, description: "File editor: Tab inserts spaces when the file's indentation is not detected" },
  { section: "editor", key: "detectIndentation", type: "boolean", default: true, description: "File editor: detect each file's tabs or spaces and size (status bar \"Spaces: N\" / \"Tab Size: N\")" },
  { section: "editor", key: "wordWrap", type: "boolean", default: false, description: "Soft wrap in the file editor" },
  { section: "editor", key: "fontLigatures", type: "boolean", default: false, docRow: "editor.imported", docDefault: "VS Code's", applied: false, description: IMPORTED },
  { section: "editor", key: "renderWhitespace", type: "enum", enum: ["none", "boundary", "selection", "trailing", "all"], default: "selection", docRow: "editor.imported", applied: false, description: IMPORTED },
  { section: "editor", key: "cursorStyle", type: "enum", enum: ["line", "block", "underline", "line-thin", "block-outline", "underline-thin"], default: "line", docRow: "editor.imported", applied: false, description: IMPORTED },
  { section: "editor", key: "cursorBlink", type: "boolean", default: true, docRow: "editor.imported", applied: false, description: IMPORTED },
  { section: "editor", key: "minimap", type: "boolean", default: true, docRow: "editor.imported", applied: false, description: IMPORTED },
  { section: "tabs", key: "sizing", type: "enum", enum: ["fit", "shrink", "fixed"], default: "fit", docRow: "tabs.imported", docDefault: "VS Code's", applied: false, description: IMPORTED_TABS },
  { section: "tabs", key: "wrap", type: "boolean", default: false, docRow: "tabs.imported", applied: false, description: IMPORTED_TABS },
  { section: "tabs", key: "preview", type: "boolean", default: true, docRow: "tabs.imported", applied: false, description: IMPORTED_TABS },
  { section: "search", key: "caseSensitive", type: "boolean", default: false, description: "Search: match case" },
  { section: "search", key: "word", type: "boolean", default: false, description: "Search: whole word" },
  { section: "search", key: "regex", type: "boolean", default: false, description: "Search: regular expression" },
  { section: "search", key: "ignoreFiles", type: "boolean", default: true, description: "Search: skip files git ignores (`.gitignore`)" },
  { section: "ports", key: "visible", type: "array", default: [], docDefault: "`[]` (all ports)", description: "Ports: show ports matching these port numbers, ranges or process-name fragments" },
  { section: "find", key: "caseSensitive", type: "boolean", default: false, docRow: "find", doc: "File find bar (⌘F): match case, whole word, regular expression", description: "File find bar (⌘F): match case" },
  { section: "find", key: "word", type: "boolean", default: false, docRow: "find", description: "File find bar (⌘F): whole word" },
  { section: "find", key: "regex", type: "boolean", default: false, docRow: "find", description: "File find bar (⌘F): regular expression" },
  { section: "graph", key: "allBranches", type: "boolean", default: true, description: "Git History: all branches (`false`: current branch)" },
  { section: "ci", key: "filter", type: "enum", enum: ["all", "running", "failure", "success"], default: "all", description: "CI / CD: run filter" },
  { section: "ci", key: "mine", type: "boolean", default: true, description: "CI / CD: only my runs" },
  { section: "panel", key: "view", type: "enum", enum: ["problems", "terminal", "ports"], default: "terminal", description: "Bottom panel tab: `\"problems\"`, `\"terminal\"` or `\"ports\"`" },
  { section: "panel", key: "visible", type: "boolean", default: true, description: "Bottom panel shown (⌘J / ⌃` toggle it)" },
  { section: "panel", key: "height", type: "number", default: 260, min: 80, max: 2000, description: "Bottom panel height in px (drag its top edge)" },
  { section: "panel", key: "position", type: "enum", enum: ["bottom", "left", "right"], default: "bottom", description: "Last View: Move Panel Left / Right / To Bottom choice (`\"bottom\"`, `\"left\"`, `\"right\"`)" },
  { section: "terminal", key: "inPanel", type: "boolean", default: true, description: "Terminals live in the bottom panel: terminal tabs are hidden from the editor tab bar, and the panel lists and shows every terminal (`false`: only the panel's own shells, terminal tabs in the tab bar)" },
  { section: "terminal", key: "scope", type: "enum", enum: ["space", "all"], default: "space", description: "Terminals the panel lists: the active space's (`\"space\"`) or every space's (`\"all\"`)" },
  { section: "terminal", key: "tabs.location", type: "enum", enum: ["left", "right"], default: "left", description: "Side of the panel's terminal list (shown with 2+ terminals): `\"left\"` or `\"right\"`" },
  { section: "terminal", key: "tabs.width", type: "number", default: 170, min: 40, max: 600, description: "Width of that list in px (drag its edge; narrow shows icons only)" },
  { section: "pending", key: "auditScript", type: "string", default: "", docDefault: "`\"\"` (bundled script)", description: "Pending Repos audit script; falls back to its mod.json `settings`" },
  { section: "pending", key: "root", type: "string", default: "", docDefault: "`\"\"` (`~/code`)", description: "Pending Repos folder to scan; falls back to its mod.json `settings`" },
  { section: "quickOpen", key: "position", type: "enum", enum: ["top", "center"], default: "top", description: "Command palette position" },
  { section: "workbench", key: "layoutControl", type: "boolean", default: true, description: "Show the title bar layout toolbar controls" },
  { section: "workbench", key: "colorCustomizations", type: "object", default: {}, description: "Theme color overrides keyed by Herdr theme color name" },
  { section: "profiles", key: "active", type: "string", default: "", description: "Active settings profile name" },
  { section: "profiles", key: "items", type: "object", default: {}, description: "Named settings profiles stored as section objects" },
  { section: "languages", key: "javascript", type: "object", default: {}, description: "Language-specific overrides for JavaScript files" },
  { section: "languages", key: "typescript", type: "object", default: {}, description: "Language-specific overrides for TypeScript files" },
  { section: "languages", key: "python", type: "object", default: {}, description: "Language-specific overrides for Python files" },
  { section: "extensions", key: "ignoredRecommendations", type: "array", default: [], description: "Recommended extension ids hidden from extension recommendations" },
  { section: "features", key: "activityBar", type: "boolean", default: true, description: "Show and update the Activity Bar" },
  { section: "features", key: "explorer", type: "boolean", default: true, description: "Enable the Explorer view and its file, watcher and decoration updates" },
  { section: "features", key: "search", type: "boolean", default: true, description: "Enable the Search view and file link checks" },
  { section: "features", key: "sourceControl", type: "boolean", default: true, description: "Enable Source Control views, repository polling and SCM integrations" },
  { section: "features", key: "gitHistory", type: "boolean", default: true, description: "Enable Git History views and refreshes" },
  { section: "features", key: "commitMessageEditor", type: "boolean", default: true, description: "Enable the commit message editor buffer" },
  { section: "features", key: "resolveConflictWithAi", type: "boolean", default: true, description: "Enable Resolve with AI for merge-conflicted files" },
  { section: "features", key: "statusBlame", type: "boolean", default: true, description: "Enable the current-line blame summary in the file view" },
  { section: "features", key: "graphTools", type: "boolean", default: true, description: "Enable Git graph compare, rebase and worktree tools" },
  { section: "features", key: "ci", type: "boolean", default: true, description: "Enable CI / CD views and provider subprocess polling" },
  { section: "features", key: "running", type: "boolean", default: true, description: "Enable the Running view, agent probes and repository status polling" },
  { section: "features", key: "projects", type: "boolean", default: true, description: "Enable Projects discovery and refresh" },
  { section: "features", key: "pendingRepos", type: "boolean", default: true, description: "Enable Pending Repos audits and badge updates" },
  { section: "features", key: "scripts", type: "boolean", default: true, description: "Enable NPM Scripts, task detection and task integrations" },
  { section: "features", key: "testing", type: "boolean", default: true, description: "Enable Testing view commands, runners and workspace watching" },
  { section: "features", key: "problems", type: "boolean", default: true, description: "Enable Problems collection, task matchers and checks" },
  { section: "features", key: "ports", type: "boolean", default: true, description: "Enable Ports collection and listening-process subprocesses" },
  { section: "features", key: "output", type: "boolean", default: true, description: "Enable Output log reads and refresh" },
  { section: "features", key: "statusBar", type: "boolean", default: true, description: "Enable status bar items and repository polling" },
  { section: "features", key: "updates", type: "boolean", default: true, description: "Enable update checks and background update worker" },
  { section: "features", key: "extensions", type: "boolean", default: true, description: "Enable extension discovery, recommendations and mod-folder watching" },
  { section: "features", key: "lsp", type: "boolean", default: false, description: "Enable language-server bridge subprocesses and diagnostics" },
  { section: "features", key: "languageIntelligence", type: "boolean", default: true, description: "Enable prepared language-intelligence UI when Herdr provides the required editor capability" },
  { section: "features", key: "editorInlineUi", type: "boolean", default: true, description: "Enable prepared inline widgets, decorations and ghost text when Herdr provides the required editor capability" },
  { section: "features", key: "reviewDecorations", type: "boolean", default: true, description: "Enable prepared pull-request review decorations when Herdr provides the editor decoration capability" },
  { section: "features", key: "inlineAi", type: "boolean", default: true, description: "Enable prepared inline AI and next-edit UI when Herdr provides the required editor capabilities" },
  { section: "features", key: "ai", type: "boolean", default: true, description: "Enable agent, AI and tool integrations in terminals and views" },
  { section: "features", key: "fileLinks", type: "boolean", default: true, description: "Enable clickable file-link detection and existence subprocesses" },
  { section: "features", key: "notifications", type: "boolean", default: true, description: "Enable notifications, notification badges and progress decoration" },
  { section: "features", key: "markdownDiff", type: "boolean", default: true, description: "Show rendered before and after previews for Markdown diffs" },
  { section: "polling", key: "activityMs", type: "number", default: 1500, min: 250, max: 300000, step: 250, description: "Activity Bar badge refresh interval in milliseconds" },
  { section: "polling", key: "ciMs", type: "number", default: 30000, min: 1000, max: 600000, step: 1000, description: "CI / CD list refresh interval in milliseconds" },
  { section: "polling", key: "sourceControlMs", type: "number", default: 10000, min: 1000, max: 600000, step: 1000, description: "Source Control refresh interval in milliseconds" },
  { section: "polling", key: "statusMs", type: "number", default: 8000, min: 1000, max: 600000, step: 1000, description: "Status bar Git refresh interval in milliseconds" },
  { section: "polling", key: "runningMs", type: "number", default: 2000, min: 500, max: 300000, step: 500, description: "Running view refresh interval in milliseconds" },
  { section: "polling", key: "projectsMs", type: "number", default: 300000, min: 10000, max: 3600000, step: 10000, description: "Projects discovery interval in milliseconds" },
  { section: "polling", key: "pendingMs", type: "number", default: 300000, min: 10000, max: 3600000, step: 10000, description: "Pending Repos audit interval in milliseconds" },
  { section: "polling", key: "scriptsMs", type: "number", default: 15000, min: 1000, max: 600000, step: 1000, description: "Script and task detection interval in milliseconds" },
  { section: "polling", key: "portsMs", type: "number", default: 3000, min: 500, max: 300000, step: 500, description: "Ports refresh interval in milliseconds" },
  { section: "polling", key: "outputMs", type: "number", default: 2000, min: 500, max: 300000, step: 500, description: "Output log refresh interval in milliseconds" },
  { section: "polling", key: "appearanceMs", type: "number", default: 3000, min: 500, max: 300000, step: 500, description: "macOS appearance detection interval in milliseconds" },
  { section: "polling", key: "linksMs", type: "number", default: 300, min: 100, max: 30000, step: 100, description: "File-link existence check interval in milliseconds" },
  { section: "diffEditor", key: "ignoreTrimWhitespace", type: "boolean", default: false, description: "Diffs hide leading/trailing whitespace changes (¶ button in the diff header); hunk staging is off while on" },
  { section: "window", key: "autoDetectColorScheme", type: "boolean", default: false, description: "Switch theme when the macOS appearance changes (polls `defaults read -g AppleInterfaceStyle`)" },
  { section: "window", key: "preferredLightColorTheme", type: "string", default: "", docDefault: "`\"\"` (`herdr-vscode-light-modern`)", description: "Theme for light appearance" },
  { section: "window", key: "preferredDarkColorTheme", type: "string", default: "", docDefault: "`\"\"` (`herdr-vscode-dark-modern`)", description: "Theme for dark appearance" },
]);

/** @param {SettingSpec} spec */
export const settingId = (spec) => `${spec.section}.${spec.key}`;

/** @param {string} id */
export const findSetting = (id) => SETTINGS.find((spec) => settingId(spec) === id) ?? null;
