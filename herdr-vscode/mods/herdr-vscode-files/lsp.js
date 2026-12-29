// LSP client for the file viewer (P4 spike). The language server runs in a hidden hc terminal behind
// lsp-bridge.mjs on 127.0.0.1; this connects with net.connect, frames JSON-RPC (lsp-core.js), keeps the
// open file in sync (didOpen / didChange) and runs Go to Definition, Find References, Workspace Symbols
// Rename, Go to Type Definition, Call Hierarchy and Quick Fix on the editor's selected_range. codeActionsOnSave
// runs through lspSourceActionsForSave. Diagnostics go to shared LSP_KEY, which the Problems panel
// and the status bar merge with the check runs.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, props, exec, appHome, shared, setShared, openOverlay, closeOverlay, readTextFile, writeTextFile } from "herdr";
import { featureEnabled } from "./settings.js";
import net from "net";
import {
  serverFor, encodeMessage, FrameDecoder, initializeRequest, request, didOpen, didChange, positionParams,
  positionAt, wordAt, diagnosticsToItems, locationRows, symbolRows, workspaceEditFiles, applyEdits,
  lspRootFor, lspFailed, lspMayConnect, LSP_OFF_MESSAGE, pathToUri,
} from "./lsp-core.js";
import {
  withFeatureCapabilities, codeActionParams, codeActions, callRows, diagnosticsAt, quickFixRows, applySaveActions,
} from "./lsp-feature-core.js";
import { workspace, active, spaceCtx } from "./ws.js";
import { TEXT } from "./ui.js";
import { showInViewer } from "./tabs.js";
import { logInfo, logError, toast } from "./log.js";

const MOD = "herdr-vscode-files";
export const LSP_KEY = "herdr-vscode.lsp.diagnostics";
const PORTS_KEY = "herdr-vscode.lsp.ports";
const RENAME_KEY = "herdr-vscode.lsp.rename";
const PICK_KEY = "herdr-vscode.lsp.pick";
const BRIDGE_LABEL = "herdr-vscode.lsp";
const START_WAIT_MS = 90000;
const START_POLL_MS = 200;
const CHANGE_SETTLE_MS = 300;
const ROW = 26;
const LIST_WIDTH = 560;
const LIST_MAX_ROWS = 14;
const LIST_PADDING = 44;
const RENAME_HEIGHT = 84;
const ID_RADIX = 36;
const SAVE_ACTION_MS = 3000;
/** @type {Map<string, number>} Failed starts per server key, this session. */
const failures = new Map();
const commands = /** @type {const} */ ([
  "goToDefinition", "goToImplementation", "goToTypeDefinition", "findReferences", "workspaceSymbols", "rename",
  "callHierarchyIncoming", "callHierarchyOutgoing", "quickFix",
]);

/** @param {any} cx @param {number} ms @returns {Promise<void>} */
const sleep = (cx, ms) => new Promise((resolve) => {
  cx.timer.after(ms, () => resolve());
});

/** @param {string} key */
const portFile = (key) => `${appHome()}/data/herdr-vscode-lsp/${key.replace(/[^\w.-]+/g, "_")}.json`;

/** @param {string} root @param {string} key @param {Record<string, any[]>} files */
function publishDiagnostics(root, key, files) {
  const all = /** @type {Record<string, Record<string, any[]>>} */ (shared(LSP_KEY) ?? {});
  setShared(LSP_KEY, { ...all, [root]: { ...all[root], ...files } });
  logInfo(MOD, `lsp diagnostics ${key}: ${Object.values(files).flat().length}`);
}

// The bridge's port: shared() first, then its port file, else start it in a hidden terminal.
/** @param {string} key @param {string} root @param {any} server @param {any} cx */
async function bridgePort(key, root, server, cx) {
  if (!featureEnabled("lsp")) {
    throw new Error(LSP_OFF_MESSAGE);
  }
  const known = /** @type {Record<string, number>} */ (shared(PORTS_KEY) ?? {})[key];
  if (known) {
    return known;
  }
  const file = portFile(key);
  const saved = await readTextFile(file).catch(/** @returns {null} */ () => null);
  let port = null;
  try {
    port = saved ? JSON.parse(saved).port : null;
  } catch {
    port = null;
  }
  if (port && await net.connect("127.0.0.1", port).then((socket) => (socket.close(), true), () => false)) {
    setShared(PORTS_KEY, { .../** @type {any} */ (shared(PORTS_KEY)), [key]: port });
    return port;
  }
  const node = (await exec("/bin/zsh", ["-lc", "command -v node"])).stdout?.trim() || "node";
  const bridge = `${appHome()}/mods/${MOD}/lsp-bridge.mjs`;
  await writeTextFile(file, "{}", saved);
  logInfo(MOD, "lsp start bridge", key);
  const started = await exec("hc", ["run", "--json", "--cwd", root, "--label", `${BRIDGE_LABEL}=${key}`, "--", "/bin/zsh", "-lc",
    [node, bridge, file, ...server.cmd, "--", ...server.fallback].map((part) => JSON.stringify(part)).join(" ")]);
  if (started.code !== 0) {
    throw new Error(`hc run failed: ${started.stderr || started.stdout}`);
  }
  for (let waited = 0; waited < START_WAIT_MS; waited += START_POLL_MS) {
    const text = await readTextFile(file).catch(/** @returns {null} */ () => null);
    if (text) {
      try {
        const next = JSON.parse(text).port;
        if (next) {
          setShared(PORTS_KEY, { .../** @type {any} */ (shared(PORTS_KEY)), [key]: next });
          return next;
        }
      } catch {
        // The bridge may still be replacing the startup file.
      }
    }
    await sleep(cx, START_POLL_MS);
  }
  throw new Error(`the ${server.id} bridge did not start in ${START_WAIT_MS / 1000} s`);
}

/** @type {Object<string, any>} */
export const lspMethods = {
  // Called from the viewer's 250 ms timer: connect, open the file, send changes once typing settles.
  /** @param {any} cx */
  lspTick(cx) {
    const file = this.file;
    const server = file && !file.on && !file.untitled ? serverFor(file.rel) : null;
    if (!server || typeof this.text !== "string") {
      return;
    }
    const roots = (workspace()?.roots ?? []).map((/** @type {any} */ root) => root.path);
    if (!lspRootFor(file.root, roots, [active()?.root, spaceCtx().cwd])) {
      return;
    }
    const key = `${server.id}:${file.root}`;
    if (!this.lsp || this.lsp.key !== key) {
      if (!lspMayConnect(featureEnabled("lsp"), failures, key)) {
        return;
      }
      this.lspConnect(key, file.root, server, cx);
      return;
    }
    if (!this.lsp.ready) {
      return;
    }
    const path = `${file.root}/${file.rel}`;
    const text = this.editor ? this.editor.value() : this.text;
    if (this.lsp.doc !== path) {
      this.lsp.doc = path;
      this.lsp.version = 1;
      this.lsp.sent = text;
      this.lspOpenedAt = Date.now();
      this.lspSend(didOpen(path, server.languageId, 1, text));
      return;
    }
    if (text !== this.lsp.sent && Date.now() - (this.editedAt ?? 0) > CHANGE_SETTLE_MS) {
      this.lsp.sent = text;
      this.lsp.version += 1;
      this.lspSend(didChange(path, this.lsp.version, text));
    }
  },

  /** @param {string} key @param {string} root @param {any} server @param {any} cx */
  lspConnect(key, root, server, cx) {
    this.lsp?.socket?.close();
    const lsp = { key, root, server, ready: false, socket: /** @type {any} */ (null), nextId: 1, waiting: new Map(), doc: "", sent: "", version: 0, diagnostics: /** @type {Map<string, any[]>} */ (new Map()) };
    this.lsp = lsp;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const port = await bridgePort(key, root, server, cx);
        lsp.socket = await net.connect("127.0.0.1", port);
        const decoder = new FrameDecoder();
        const init = this.lspRequest("initialize", null, lsp);
        for (;;) {
          const bytes = await lsp.socket.read();
          if (!bytes) {
            break;
          }
          for (const msg of decoder.push(bytes)) {
            this.lspMessage(lsp, msg, cx);
          }
        }
        await init;
      } catch (error) {
        const failed = lspFailed(failures, key);
        logError(MOD, `lsp ${key}`, String(error));
        if (failed.toast) {
          toast(MOD, /** @type {any} */ ({ title: "Language server", body: String(error) }));
        }
      }
      // Dropped: forget the port so the next tick reconnects or restarts the bridge.
      if (this.lsp === lsp) {
        const ports = /** @type {Record<string, number>} */ ({ .../** @type {any} */ (shared(PORTS_KEY)) });
        delete ports[key];
        setShared(PORTS_KEY, ports);
        this.lsp = null;
      }
      cx.notify();
    });
  },

  /** @param {any} lsp @param {any} msg @param {any} cx */
  lspMessage(lsp, msg, cx) {
    if (msg.method === "workspace/applyEdit") {
      this.lspApplyEdit(msg.params?.edit).then(() => true, () => false)
        .then((/** @type {boolean} */ applied) => this.lspSend({ jsonrpc: "2.0", id: msg.id, result: { applied } }));
      return;
    }
    if (msg.method === undefined && msg.id !== undefined && lsp.waiting.has(msg.id)) {
      lsp.waiting.get(msg.id)(msg);
      lsp.waiting.delete(msg.id);
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics") {
      const items = diagnosticsToItems(lsp.root, msg.params);
      const rel = msg.params.uri ? decodeURIComponent(String(msg.params.uri).replace(/^file:\/\//, "")).slice(lsp.root.length + 1) : "";
      if (this.lspOpenedAt && this.file && `${this.file.root}/${this.file.rel}` === `${lsp.root}/${rel}`) {
        logInfo(MOD, "lsp first diagnostics ms", Date.now() - this.lspOpenedAt);
        this.lspOpenedAt = 0;
      }
      lsp.diagnostics.set(String(msg.params.uri), msg.params.diagnostics ?? []);
      publishDiagnostics(lsp.root, lsp.key, { [rel]: items });
      cx.notify();
    }
  },

  /** @this {any} @param {any} msg */
  lspSend(msg) {
    this.lsp?.socket?.write(encodeMessage(msg)).catch((/** @type {any} */ error) => logError(MOD, "lsp write", String(error)));
  },

  // One request; the initialize request also marks the connection ready.
  /** @this {any} @param {string} method @param {any} params @param {any} [lsp] @returns {Promise<any>} */
  lspRequest(method, params, lsp = this.lsp) {
    const id = lsp.nextId++;
    const started = Date.now();
    return new Promise((resolve, reject) => {
      lsp.waiting.set(id, (/** @type {any} */ msg) => {
        logInfo(MOD, `lsp ${method} ${Date.now() - started} ms`);
        if (method === "initialize") {
          lsp.ready = true;
          failures.delete(lsp.key);
          this.lspSend({ jsonrpc: "2.0", method: "initialized", params: {} });
        }
        return msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      });
      const body = method === "initialize" ? withFeatureCapabilities(initializeRequest(id, lsp.root)) : request(id, method, params);
      lsp.socket.write(encodeMessage(body)).catch(reject);
    });
  },

  /** @param {string} command */
  isLspCommand(command) {
    return /** @type {readonly string[]} */ (commands).includes(command);
  },

  // F12 / Shift+F12 / Cmd+T / F2 on the editor's caret (selected_range).
  /** @param {string} command @param {any} cx */
  lspCommand(command, cx) {
    if (!this.lsp?.ready || !this.lsp.doc) {
      toast(MOD, /** @type {any} */ ({ title: "Language server", body: !featureEnabled("lsp") ? LSP_OFF_MESSAGE : this.file && serverFor(this.file.rel) ? "The language server is still starting." : "No language server for this file (TypeScript, JavaScript and Python only)." }));
      return;
    }
    const text = this.editor ? this.editor.value() : this.text;
    const offset = this.editor ? this.editor.selected_range().start : null;
    if (offset === null && command !== "workspaceSymbols") {
      toast(MOD, /** @type {any} */ ({ title: "Language server", body: "Edit the file (⌘E) to place the caret: the viewer has no caret outside the editor." }));
      return;
    }
    this.lspSend(didChange(this.lsp.doc, ++this.lsp.version, text));
    this.lsp.sent = text;
    const where = positionParams(this.lsp.doc, positionAt(text, offset ?? 0));
    const root = this.lsp.root;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        if (command === "goToDefinition") {
          const rows = locationRows(root, await this.lspRequest("textDocument/definition", where));
          this.lspShow("Definitions", rows, true);
        }
        if (command === "goToImplementation") {
          const rows = locationRows(root, await this.lspRequest("textDocument/implementation", where));
          this.lspShow("Implementations", rows, true);
        }
        if (command === "goToTypeDefinition") {
          const rows = locationRows(root, await this.lspRequest("textDocument/typeDefinition", where));
          this.lspShow("Type definitions", rows, true);
        }
        if (command === "callHierarchyIncoming" || command === "callHierarchyOutgoing") {
          const direction = command === "callHierarchyIncoming" ? "incoming" : "outgoing";
          const [item] = (await this.lspRequest("textDocument/prepareCallHierarchy", where)) ?? [];
          const calls = item ? await this.lspRequest(`callHierarchy/${direction}Calls`, { item }) : [];
          this.lspShow(`${direction === "incoming" ? "Incoming" : "Outgoing"} calls: ${wordAt(text, offset ?? 0)}`, callRows(root, direction, calls), false);
        }
        if (command === "quickFix") {
          await this.lspQuickFix(text);
        }
        if (command === "findReferences") {
          const rows = locationRows(root, await this.lspRequest("textDocument/references", { ...where, context: { includeDeclaration: true } }));
          this.lspShow(`References: ${wordAt(text, offset ?? 0)}`, rows, false);
        }
        if (command === "workspaceSymbols") {
          const query = offset === null ? "" : wordAt(text, offset);
          this.lspShow(`Workspace symbols: ${query || "all"}`, symbolRows(root, await this.lspRequest("workspace/symbol", { query })), false);
        }
        if (command === "rename") {
          this.lspRenameTarget = { id: Date.now().toString(ID_RADIX), where };
          openOverlay({ mod: MOD, kind: "popup", width: LIST_WIDTH, height: RENAME_HEIGHT, props: { lspRename: { target: this.lspRenameTarget.id, word: wordAt(text, offset ?? 0) } } });
        }
      } catch (error) {
        toast(MOD, /** @type {any} */ ({ title: "Language server", body: String(error) }));
      }
      cx.notify();
    });
  },

  // Quick Fix: the code actions for the selection and the diagnostics on it, in an overlay list.
  /** @param {string} text */
  async lspQuickFix(text) {
    const selection = this.editor.selected_range();
    const range = { start: positionAt(text, selection.start), end: positionAt(text, selection.end) };
    const diagnostics = diagnosticsAt(this.lsp.diagnostics.get(pathToUri(this.lsp.doc)), range);
    const actions = codeActions(await this.lspRequest("textDocument/codeAction", codeActionParams(this.lsp.doc, range, diagnostics)));
    if (!actions.length) {
      toast(MOD, /** @type {any} */ ({ title: "Quick Fix", body: "No code actions at the caret." }));
      return;
    }
    this.lspPick = { id: Date.now().toString(ID_RADIX), actions };
    this.lspListOverlay("Quick Fix", quickFixRows(actions), this.lspPick.id);
  },

  // The popup posts the chosen row (shared PICK_KEY); the viewer that asked runs the action.
  /** @param {any} cx */
  takeLspPick(cx) {
    const posted = /** @type {{target: string, index: number} | null} */ (shared(PICK_KEY));
    const pick = this.lspPick;
    if (!posted || !pick || posted.target !== pick.id) {
      return;
    }
    this.lspPick = null;
    const action = pick.actions[posted.index];
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const done = await this.lspRunAction(action);
        toast(MOD, /** @type {any} */ ({ title: "Quick Fix", body: done ? action.title : `${action.title}: the server returned no change.` }));
      } catch (error) {
        toast(MOD, /** @type {any} */ ({ title: "Quick Fix", body: String(error) }));
      }
      cx.notify();
    });
  },

  // codeAction/resolve fills in the edit a server leaves out of the list.
  /** @param {any} action @returns {Promise<any>} */
  async lspResolveAction(action) {
    if (action.edit || action.command || action.data === undefined) {
      return action;
    }
    const resolved = await this.lspRequest("codeAction/resolve", { title: action.title, kind: action.kind, diagnostics: action.diagnostics, data: action.data });
    return { ...action, edit: resolved?.edit ?? null, command: resolved?.command ?? null };
  },

  // Applies the action's edit, then runs its command. Returns whether anything ran.
  /** @param {any} action */
  async lspRunAction(action) {
    const resolved = await this.lspResolveAction(action);
    if (resolved.edit) {
      await this.lspApplyEdit(resolved.edit);
    }
    if (resolved.command && typeof resolved.command === "object") {
      await this.lspRequest("workspace/executeCommand", { command: resolved.command.command, arguments: resolved.command.arguments });
    }
    return Boolean(resolved.edit || resolved.command);
  },

  // files.codeActionsOnSave: the text to write after the source actions of `kinds` (for example
  // source.organizeImports) edited it. Edits only: a command-only action is skipped. A slow or failing
  // server keeps the text so far, so a save never waits more than SAVE_ACTION_MS per kind.
  /** @param {any} cx @param {any} file @param {string} text @param {string[]} kinds @returns {Promise<string>} */
  async lspSourceActionsForSave(cx, file, text, kinds) {
    const lsp = this.lsp;
    const path = `${file.root}/${file.rel}`;
    
    // If no code actions requested, return original text
    if (!kinds.length) {
      return text;
    }
    
    // If LSP is not available or not ready, provide feedback and return original text
    if (!lsp?.ready) {
      // Only show toast if we have code actions to run but LSP is disabled
      if (kinds.length > 0) {
        logInfo(MOD, "lsp codeActionsOnSave skipped - LSP not available");
        // Optionally show a notification (but don't spam on every save)
        if (!this.lspWarningShown) {
          toast(MOD, { title: "Code Actions", body: "Language server is disabled. Enable 'features.lsp' to use code actions on save." });
          this.lspWarningShown = true;
        }
      }
      return text;
    }
    
    // If LSP is ready but document path doesn't match, return original text
    if (lsp.doc !== path) {
      logInfo(MOD, "lsp codeActionsOnSave skipped - document path mismatch");
      return text;
    }
    
    let next = text;
    try {
      for (const kind of kinds) {
        this.lspSend(didChange(path, ++lsp.version, next));
        lsp.sent = next;
        const range = { start: { line: 0, character: 0 }, end: positionAt(next, next.length) };
        const answer = await Promise.race([
          this.lspRequest("textDocument/codeAction", codeActionParams(path, range, [], 2, [kind])),
          sleep(cx, SAVE_ACTION_MS).then(() => Promise.reject(new Error(`${kind} took more than ${SAVE_ACTION_MS / 1000} s`))),
        ]);
        const actions = await Promise.all(codeActions(answer).filter((action) => action.kind.startsWith(kind)).map((action) => this.lspResolveAction(action)));
        next = applySaveActions(next, actions, path);
      }
    } catch (error) {
      logError(MOD, "lsp codeActionsOnSave", String(error));
    }
    return next;
  },,

  /** @param {string} title @param {any[]} rows @param {boolean} jumpOne */
  lspShow(title, rows, jumpOne) {
    if (!rows.length) {
      toast(MOD, /** @type {any} */ ({ title, body: "No results." }));
      return;
    }
    if (jumpOne && rows.length === 1) {
      lspOpenRow(rows[0]);
      return;
    }
    this.lspListOverlay(title, rows, "");
  },

  // `pick` is empty for a list of places to open, else the id the chosen row is posted under.
  /** @param {string} title @param {any[]} rows @param {string} pick */
  lspListOverlay(title, rows, pick) {
    const height = Math.min(rows.length, LIST_MAX_ROWS) * ROW + LIST_PADDING;
    openOverlay({ mod: MOD, kind: "popup", width: LIST_WIDTH, height, props: { lspList: { title, rows, pick } } });
  },

  // The rename popup posts the new name (shared RENAME_KEY); the viewer that asked applies the edit.
  /** @param {any} cx */
  takeLspRename(cx) {
    this.takeLspPick(cx);
    const posted = /** @type {{target: string, name: string} | null} */ (shared(RENAME_KEY));
    const target = this.lspRenameTarget;
    if (!posted || !target || posted.target !== target.id) {
      return;
    }
    this.lspRenameTarget = null;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const changed = await this.lspApplyEdit(await this.lspRequest("textDocument/rename", { ...target.where, newName: posted.name }));
        toast(MOD, /** @type {any} */ ({ title: "Rename", body: `Renamed to ${posted.name} in ${changed} file${changed === 1 ? "" : "s"}.` }));
      } catch (error) {
        toast(MOD, /** @type {any} */ ({ title: "Rename", body: String(error) }));
      }
      cx.notify();
    });
  },

  // A WorkspaceEdit: the open file through the editor, other files on disk. Returns the files changed.
  /** @param {any} edit @returns {Promise<number>} */
  async lspApplyEdit(edit) {
    let changed = 0;
    for (const [path, edits] of Object.entries(workspaceEditFiles(edit))) {
      if (path === this.lsp?.doc && this.editor) {
        const before = this.editor.value();
        const next = applyEdits(before, edits);
        const range = this.editor.selected_range();
        this.editor.set_selected_range({ start: 0, end: before.length });
        this.editor.replace(next);
        this.editor.set_selected_range({ start: Math.min(range.start, next.length), end: Math.min(range.end, next.length) });
      } else {
        const before = await readTextFile(path);
        if (before === null) {
          continue;
        }
        await writeTextFile(path, applyEdits(before, edits), before);
      }
      changed += 1;
    }
    return changed;
  },

  // Popup copies: the result list and the rename box.
  initLspPopup(/** @type {any} */ initProps) {
    if (initProps.lspRename) {
      this.lspRename = initProps.lspRename;
      this.lspRenameInput = InputState.new({ value: initProps.lspRename.word });
      this.lspRenameInput.on("submit", () => {
        const name = this.lspRenameInput.value().trim();
        if (name) {
          setShared(RENAME_KEY, { target: this.lspRename.target, name, at: Date.now() });
        }
        closeOverlay(props()?.overlay);
      });
      this.lspRenameInput.focus();
      return true;
    }
    if (initProps.lspList) {
      this.lspList = initProps.lspList;
      return true;
    }
    return false;
  },

  renderLspPopup() {
    const t = /** @type {any} */ (theme());
    const box = v_flex().id("herdr-vscode-lsp").size_full().p(8).gap(6).bg(t.popover ?? t.surface).text_color(t.foreground).text_size(TEXT.small);
    if (this.lspRename) {
      return box.child(div().text_color(t.dim).child(`Rename ${this.lspRename.word}: type the new name, then Enter`)).child(Input.new(this.lspRenameInput));
    }
    const list = this.lspList;
    return box.child(div().text_color(t.dim).child(`${list.title} · ${list.rows.length}`))
      .child(v_flex().id("lsp-rows").flex_1().min_h(0).overflow_y_scrollbar().children(list.rows.map((/** @type {any} */ row, /** @type {number} */ index) => h_flex()
        .id(`lsp-${index}`).h(ROW).flex_none().px(6).gap(8).items_center().rounded(4).cursor_pointer().hover((style) => style.bg(t.hover))
        .on_click(() => {
          if (list.pick) {
            setShared(PICK_KEY, { target: list.pick, index: row.index, at: Date.now() });
          } else {
            lspOpenRow(row);
          }
          closeOverlay(props()?.overlay);
        })
        .child(div().flex_none().max_w(260).truncate().child(row.label))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(row.detail || (row.col ? `Col ${row.col}` : ""))))));
  },
};

/** @param {{root: string, rel: string, line: number}} row */
function lspOpenRow(row) {
  showInViewer(MOD, { root: row.root, on: null, rel: row.rel, line: row.line }, row.rel.split("/").pop() ?? row.rel);
}
