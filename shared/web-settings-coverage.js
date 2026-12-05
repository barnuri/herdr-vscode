// Settings the web does not apply: the app reads them, no web code does. The web Settings editor marks
// these rows "App only". tests/web-settings-coverage.test.mjs keeps the set in step with the web readers:
// a setting needs a host.settings.get reader under web/ or shared/web-*.js, shared/vm-*.js, or an entry here.
// A setting with applied: false in settings-schema.js shows "Not applied" instead and is not listed here.
import { SETTINGS, settingId } from "./settings-schema.js";

// Sections where no setting is read by the web: the features.* switches and the polling.* intervals.
const APP_ONLY_SECTIONS = new Set(["features", "polling"]);
// The web audits Pending Repos itself, for the activity bar badge (web/client/shell.js).
const WEB_READ = new Set(["features.pendingRepos", "polling.pendingMs"]);

/** @type {ReadonlySet<string>} */
export const WEB_APP_ONLY = Object.freeze(new Set([
  // Formatters run in the app only.
  "files.formatOnSave",
  "files.codeActionsOnSave",
  "files.associations",
  "editor.defaultFormatter",
  // Workbench layout the web does not have or does not restore.
  "activity.explorerSections",
  "explorer.restoreWorkspace",
  "panel.view",
  "panel.position",
  "terminal.inPanel",
  "terminal.scope",
  "scm.editButton",
  // App configuration and services.
  "web.url",
  "extensions.disabled",
  "security.trustedFolders",
  "settingsSync.repo",
  "profiles.active",
  "profiles.items",
  "languages.javascript",
  "languages.typescript",
  "languages.python",
  // Feature switches and refresh intervals of the app's mods.
  ...SETTINGS.filter((spec) => APP_ONLY_SECTIONS.has(spec.section) && !WEB_READ.has(settingId(spec))).map(settingId),
]));
