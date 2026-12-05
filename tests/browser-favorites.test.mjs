import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { FAVORITES_SEED } from "../shared/browser-favorites-core.js";
import { classifyImportUrl, handleFavoritesBody, handleFavoritesRequest, isBrowserEnabled, mergeFavoritesViaApi, planFavoritesImport } from "../web/server/browser-favorites.js";
import { createNodeHost } from "../web/server/host-node.js";
import { httpSender, parseArgs, runImport } from "../tools/import-browser-favorites.mjs";

const root = mkdtempSync(path.join(tmpdir(), "browser-favorites-"));
const hosts = [];
let counter = 0;
after(() => {
  for (const host of hosts) {
    host.close();
  }
  rmSync(root, { recursive: true, force: true });
});

/** A host on a fresh settings file. `initial` is the file text (omitted: no file). */
async function fixture(initial) {
  const dir = path.join(root, `case-${counter++}`);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "settings.json");
  if (initial !== undefined) {
    writeFileSync(file, typeof initial === "string" ? initial : JSON.stringify(initial, null, 2));
  }
  const events = [];
  const host = createNodeHost({ settingsPath: file, hc: "/nonexistent-hc", emit: (event, payload) => event === "settings" && events.push(payload) });
  hosts.push(host);
  await host.settings.whenReady().catch(() => {});
  return { dir, file, host, events, disk: () => JSON.parse(readFileSync(file, "utf8")) };
}

const list = (host) => handleFavoritesRequest(host, { op: "list" });
const add = (host, revision, name, url) => handleFavoritesRequest(host, { op: "add", revision, args: { name, url } });
const waitFor = async (check, ms = 10000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return check();
};

/**
 * Writes an outside change until the host has seen it. fs.watch on macOS (FSEvents) starts its stream asynchronously,
 * so a write made right after the host is ready can fire no event. Writing the same text again is a no-op for the
 * host (it compares text), so the rewrite only repeats the event.
 */
async function writeOutside(file, text, seen) {
  for (let attempt = 0; attempt < 10; attempt++) {
    writeFileSync(file, text);
    if (await waitFor(seen, 1000)) {
      return true;
    }
  }
  return false;
}

describe("settings transaction (host-node)", () => {
  it("commits atomically: no temp file is left, other settings stay, the file mode is kept", async () => {
    const { dir, file, host, disk } = await fixture({ editor: { fontSize: 14 }, tabs: { wrap: true }, browser: { enabled: true } });
    const modeBefore = statSync(file).mode & 0o777;
    const start = await list(host);
    const result = await add(host, start.body.revision, "Docs", "https://example.com/docs");
    assert.equal(result.status, 200);
    assert.equal(result.body.changed, true);
    assert.deepEqual(readdirSync(dir), ["settings.json"]);
    const saved = disk();
    assert.deepEqual(saved.editor, { fontSize: 14 });
    assert.deepEqual(saved.tabs, { wrap: true });
    assert.equal(saved.browser.enabled, true);
    assert.equal(saved.browser.favPages.length, FAVORITES_SEED.length + 1);
    assert.equal(statSync(file).mode & 0o777, modeBefore);
  });

  it("creates the settings file and its folder when none exists", async () => {
    const dir = path.join(root, `case-${counter++}`, "nested");
    const file = path.join(dir, "settings.json");
    const host = createNodeHost({ settingsPath: file, hc: "/nonexistent-hc" });
    hosts.push(host);
    const start = await list(host);
    assert.equal(start.body.source, "default");
    const result = await add(host, start.body.revision, "Docs", "https://example.com/docs");
    assert.equal(result.status, 200);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).browser.favPages.length, FAVORITES_SEED.length + 1);
  });

  it("settings.set goes through the same queue and keeps the favorites", async () => {
    const { host, disk } = await fixture({ browser: { favPages: [{ id: "a", name: "A", url: "https://example.com/a" }] } });
    await Promise.all([host.settings.set("editor", "fontSize", 15), host.settings.set("tabs", "wrap", true), host.settings.set("editor", "tabSize", 2)]);
    assert.deepEqual(disk(), { browser: { favPages: [{ id: "a", name: "A", url: "https://example.com/a" }] }, editor: { fontSize: 15, tabSize: 2 }, tabs: { wrap: true } });
    await host.settings.set("editor", "fontSize", null);
    assert.deepEqual(disk().editor, { tabSize: 2 });
  });

  it("re-reads the file when an outside writer changes it during a commit and runs the mutation again", async () => {
    const { file, host, disk } = await fixture({ editor: { fontSize: 14 } });
    let calls = 0;
    await host.settings.update("browser", "favPages", (_current, all) => {
      calls += 1;
      if (calls === 1) {
        writeFileSync(file, JSON.stringify({ ...all, tabs: { wrap: true } }));
      }
      return { write: true, value: [] };
    });
    assert.equal(calls, 2);
    assert.deepEqual(disk(), { editor: { fontSize: 14 }, tabs: { wrap: true }, browser: { favPages: [] } });
  });

  it("never overwrites a broken settings file", async () => {
    const { file, host } = await fixture("{ not json");
    const rejected = await handleFavoritesRequest(host, { op: "list" });
    assert.equal(rejected.status, 503);
    assert.equal(rejected.body.code, "settings-unreadable");
    assert.equal(readFileSync(file, "utf8"), "{ not json");
  });
});

describe("favorite list and mutations", () => {
  it("reads defaults when the key is missing and an empty list when it is []", async () => {
    const missing = await fixture({ editor: {} });
    const seeded = await list(missing.host);
    assert.equal(seeded.body.source, "default");
    assert.deepEqual(seeded.body.list.map((entry) => entry.id), FAVORITES_SEED.map((entry) => entry.id));
    assert.equal("browser" in missing.disk(), false, "a read never writes the seed");

    const empty = await fixture({ browser: { favPages: [] } });
    const none = await list(empty.host);
    assert.equal(none.body.source, "stored");
    assert.deepEqual(none.body.list, []);
  });

  it("does not seed again after every favorite is deleted", async () => {
    const { host, disk } = await fixture(undefined);
    let state = await list(host);
    for (const entry of state.body.list) {
      state = await handleFavoritesRequest(host, { op: "delete", revision: state.body.revision, args: { id: entry.id } });
      assert.equal(state.status, 200);
    }
    assert.deepEqual(disk().browser.favPages, []);
    const again = await list(host);
    assert.equal(again.body.source, "stored");
    assert.deepEqual(again.body.list, []);
  });

  it("answers a stale revision with a conflict and the latest list, and writes nothing", async () => {
    const { file, host } = await fixture({ browser: { favPages: [] } });
    const first = await list(host);
    const added = await add(host, first.body.revision, "One", "https://example.com/one");
    assert.equal(added.status, 200);
    const before = readFileSync(file, "utf8");
    const stale = await add(host, first.body.revision, "Two", "https://example.com/two");
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "conflict");
    assert.equal(stale.body.revision, added.body.revision);
    assert.deepEqual(stale.body.list, added.body.list);
    assert.equal(readFileSync(file, "utf8"), before);
  });

  it("lets exactly one of parallel edits on the same revision win", async () => {
    const { host, disk } = await fixture({ browser: { favPages: [] } });
    const { body: { revision } } = await list(host);
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => add(host, revision, `Site ${index}`, `https://example.com/${index}`)));
    assert.equal(results.filter((result) => result.status === 200).length, 1);
    assert.equal(results.filter((result) => result.body.code === "conflict").length, 7);
    assert.equal(disk().browser.favPages.length, 1);
  });

  it("keeps every parallel edit when each client retries on conflict", async () => {
    const { host, disk } = await fixture({ browser: { favPages: [] }, editor: { fontSize: 14 } });
    const addWithRetry = async (index) => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const state = await list(host);
        const result = await add(host, state.body.revision, `Site ${index}`, `https://example.com/${index}`);
        if (result.status !== 409) {
          return result;
        }
      }
      throw new Error("never committed");
    };
    const results = await Promise.all(Array.from({ length: 10 }, (_, index) => addWithRetry(index)));
    assert.ok(results.every((result) => result.status === 200));
    const saved = disk().browser.favPages;
    assert.equal(saved.length, 10);
    assert.equal(new Set(saved.map((entry) => entry.id)).size, 10);
    assert.deepEqual(disk().editor, { fontSize: 14 });
  });

  it("covers update, reorder and delete by stable id", async () => {
    const { host, disk } = await fixture({ browser: { favPages: [] } });
    let state = await list(host);
    for (const name of ["A", "B", "C"]) {
      state = await add(host, state.body.revision, name, `https://example.com/${name}`);
    }
    const ids = state.body.list.map((entry) => entry.id);
    state = await handleFavoritesRequest(host, { op: "update", revision: state.body.revision, args: { id: ids[1], name: "Bee" } });
    state = await handleFavoritesRequest(host, { op: "reorder", revision: state.body.revision, args: { ids: [ids[2], ids[0], ids[1]] } });
    assert.deepEqual(disk().browser.favPages.map((entry) => entry.name), ["C", "A", "Bee"]);
    const bad = await handleFavoritesRequest(host, { op: "reorder", revision: state.body.revision, args: { ids: [ids[0]] } });
    assert.equal(bad.body.code, "bad-reorder");
    state = await handleFavoritesRequest(host, { op: "delete", revision: state.body.revision, args: { id: ids[0] } });
    assert.deepEqual(disk().browser.favPages.map((entry) => entry.name), ["C", "Bee"]);
  });

  it("does not rewrite the file for an unchanged update", async () => {
    const { file, host } = await fixture({ browser: { favPages: [{ id: "a", name: "A", url: "https://example.com/a" }] } });
    const state = await list(host);
    const before = statSync(file).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const result = await handleFavoritesRequest(host, { op: "update", revision: state.body.revision, args: { id: "a", name: "A" } });
    assert.equal(result.body.changed, false);
    assert.equal(statSync(file).mtimeMs, before);
  });

  it("maps body errors to 400 and 413 and refuses a mutation without a revision", async () => {
    const { host } = await fixture(undefined);
    assert.equal((await handleFavoritesBody(host, "{")).status, 400);
    assert.equal((await handleFavoritesBody(host, "x".repeat(70 * 1024))).status, 413);
    assert.equal((await handleFavoritesBody(host, JSON.stringify({ op: "delete", args: { id: "a" } }))).status, 400);
    assert.equal((await handleFavoritesBody(host, JSON.stringify({ op: "list" }))).status, 200);
  });
});

describe("outside file changes", () => {
  it("picks up an outside edit, reports it and treats it as a new revision", async () => {
    const { file, host, events } = await fixture({ browser: { favPages: [] } });
    const seen = [];
    host.settings.onChange((state) => seen.push(state));
    const before = await list(host);
    const outside = JSON.stringify({ browser: { favPages: [{ id: "x", name: "X", url: "https://example.com/x" }] }, editor: { fontSize: 20 } });
    assert.ok(await writeOutside(file, outside, () => seen.length > 0), "the watcher reports the outside write");
    assert.equal(host.settingsSnapshot().editor.fontSize, 20);
    assert.ok(events.some((snapshot) => snapshot.editor?.fontSize === 20));
    const stale = await add(host, before.body.revision, "Late", "https://example.com/late");
    assert.equal(stale.body.code, "conflict");
    assert.deepEqual(stale.body.list.map((entry) => entry.id), ["x"]);
  });

  it("sees an outside edit on the next request even before the watcher fires", async () => {
    const { file, host, disk } = await fixture({ browser: { favPages: [] } });
    const before = await list(host);
    writeFileSync(file, JSON.stringify({ browser: { favPages: [] }, tabs: { wrap: true } }));
    const result = await add(host, before.body.revision, "One", "https://example.com/one");
    assert.equal(result.status, 200, "the favorites are unchanged, so the revision still matches");
    assert.deepEqual(disk().tabs, { wrap: true }, "the outside setting survives the write");
  });

  it("fails closed while the file is broken and recovers when it is fixed", async () => {
    const { file, host } = await fixture({ browser: { enabled: true, favPages: [] } });
    assert.equal(isBrowserEnabled(host), true);
    const secretUrl = "https://private.example.net/secret-path";
    assert.ok(await writeOutside(file, `{"browser": {"favPages": [{"url": "${secretUrl}"`, () => host.settings.status().error !== null));
    await host.settings.refresh().catch(() => false);
    assert.equal(isBrowserEnabled(host), false);
    const blocked = await list(host);
    assert.equal(blocked.status, 503);
    assert.equal(JSON.stringify(blocked.body).includes("private.example.net"), false, "an error never quotes the file");
    assert.ok(await writeOutside(file, JSON.stringify({ browser: { enabled: true, favPages: [] } }), () => host.settings.status().error === null));
    await host.settings.refresh().catch(() => false);
    assert.equal(isBrowserEnabled(host), true);
    assert.equal((await list(host)).status, 200);
  });

  it("reports browser.enabled=false from disk and refuses every operation", async () => {
    const { file, host } = await fixture({ browser: { favPages: [] } });
    const states = [];
    host.settings.onChange(() => states.push(isBrowserEnabled(host)));
    assert.ok(await writeOutside(file, JSON.stringify({ browser: { enabled: false, favPages: [] } }), () => states.includes(false)));
    assert.equal(isBrowserEnabled(host), false);
    const refused = await list(host);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, "browser-disabled");
  });

  it("refresh() reads the disk on demand and says whether anything changed", async () => {
    const { file, host } = await fixture({ editor: { fontSize: 14 } });
    assert.equal(await host.settings.refresh(), false);
    writeFileSync(file, JSON.stringify({ editor: { fontSize: 16 } }));
    assert.equal(await host.settings.refresh(), true);
    assert.equal(host.settings.get("editor", "fontSize"), 16);
  });
});

describe("import planning", () => {
  const config = { secret: "never-read", browser: { favPages: [
    { name: "Mail", url: "https://mail.example.com/" },
    { name: "Wiki", url: "https://wiki.example.com/home?a=1#top" },
    { name: "Login", url: "https://user:pw@sso.example.com/" },
    { name: "Auto", url: "https://sso.example.com/autologin?next=1" },
    { name: "Token", url: "https://app.example.com/?access_token=abc" },
    { name: "Local", url: "http://localhost:3000/" },
    { name: "Bad", url: "ftp://example.com/" },
    { name: "", url: "https://example.com/noname" },
  ] } };
  const standalone = [
    { title: "Wiki (standalone)", url: "https://WIKI.example.com/home?a=1#top" },
    { title: "News", url: "https://news.example.com/" },
    { title: "Mail", url: "https://mail.example.com" },
  ];

  it("merges the two sources: standalone wins on an equal URL and source order is kept", () => {
    const { entries, counts } = planFavoritesImport({ config, standalone });
    assert.deepEqual(entries.map((entry) => entry.name), ["Mail", "Wiki (standalone)", "News"]);
    assert.equal(entries[1].url, "https://wiki.example.com/home?a=1#top", "query and fragment are kept");
    assert.deepEqual(counts, { configRead: 8, standaloneRead: 3, invalid: 2, duplicates: 2, skippedCredentials: 3, skippedInternal: 1, importable: 3 });
  });

  it("imports internal entries only when asked, credentials never", () => {
    const { entries, counts } = planFavoritesImport({ config, standalone, includeInternal: true });
    assert.ok(entries.some((entry) => entry.name === "Local"));
    assert.equal(counts.skippedInternal, 0);
    assert.equal(counts.skippedCredentials, 3);
    assert.equal(entries.some((entry) => ["Login", "Auto", "Token"].includes(entry.name)), false);
  });

  it("tolerates missing or malformed sources", () => {
    assert.deepEqual(planFavoritesImport({ config: null, standalone: null }).entries, []);
    assert.deepEqual(planFavoritesImport({ config: { browser: { favPages: "x" } }, standalone: { not: "an array" } }).counts.importable, 0);
    assert.equal(planFavoritesImport({ config: { browser: {} }, standalone: [null, 3, "x"] }).counts.invalid, 3);
  });

  it("classifies URLs", () => {
    for (const href of ["http://127.0.0.1/", "http://10.1.2.3/", "http://192.168.1.1/", "http://172.20.0.1/", "http://100.100.1.1/", "http://169.254.1.1/", "http://[::1]/", "http://intranet/", "https://wiki.corp/", "https://x.local/", "http://0x7f.1/"]) {
      assert.equal(classifyImportUrl(new URL(href).href), "internal", href);
    }
    for (const href of ["https://a.example.com/?token=1", "https://a.example.com/?apiKey=1", "https://a.example.com/#id_token=1", "https://a.example.com/x?sig=1", "https://u@a.example.com/"]) {
      assert.equal(classifyImportUrl(new URL(href).href), "credentials", href);
    }
    for (const href of ["https://github.com/pulls", "https://example.com/?q=search&page=2", "http://172.32.0.1/", "https://monkey.example.com/?monkey=1"]) {
      assert.equal(classifyImportUrl(new URL(href).href), null, href);
    }
  });
});

describe("import merge through the Browser API", () => {
  /** An in-process stand-in for POST /browser/favorites. */
  const senderFor = (host) => (body) => handleFavoritesRequest(host, body);
  const entries = [
    { name: "Mail", url: "https://mail.example.com/" },
    { name: "News", url: "https://news.example.com/" },
  ];

  it("adds new entries, leaves existing ones alone and adds nothing on a second run", async () => {
    const { host, disk } = await fixture({ editor: { fontSize: 14 }, browser: { favPages: [{ id: "mine", name: "My name for mail", url: "https://mail.example.com/" }] } });
    const first = await mergeFavoritesViaApi(senderFor(host), entries);
    assert.deepEqual(first, { added: 1, alreadyPresent: 1, failed: 0, stoppedAtLimit: false });
    assert.deepEqual(disk().browser.favPages.map((entry) => entry.name), ["My name for mail", "News"]);
    assert.deepEqual(disk().editor, { fontSize: 14 });
    const second = await mergeFavoritesViaApi(senderFor(host), entries);
    assert.equal(second.added, 0);
    assert.equal(second.alreadyPresent, 2);
  });

  it("recovers from a conflict caused by a concurrent edit", async () => {
    const { host, disk } = await fixture({ browser: { favPages: [] } });
    let first = true;
    const send = async (body) => {
      if (body.op === "add" && first) {
        first = false;
        const state = await list(host);
        await add(host, state.body.revision, "Concurrent", "https://other.example.com/");
      }
      return handleFavoritesRequest(host, body);
    };
    const result = await mergeFavoritesViaApi(send, entries);
    assert.equal(result.failed, 0);
    assert.equal(result.added, 2);
    assert.equal(disk().browser.favPages.length, 3);
  });

  it("fails every entry when the service refuses (disabled browser)", async () => {
    const { host, disk } = await fixture({ browser: { enabled: false, favPages: [] } });
    const result = await mergeFavoritesViaApi(senderFor(host), entries);
    assert.equal(result.failed, 2);
    assert.deepEqual(disk().browser.favPages, []);
  });
});

describe("import command", () => {
  const files = {
    "/c.json": JSON.stringify({ apiToken: "SECRET-VALUE", browser: { favPages: [{ name: "Mail", url: "https://mail.example.com/" }] } }),
    "/s.json": JSON.stringify([{ title: "News", url: "https://news.example.com/" }]),
    "/broken.json": "{ \"apiToken\": \"SECRET-VALUE\" ",
  };
  const read = async (file) => {
    if (!(file in files)) {
      throw Object.assign(new Error("nope"), { code: "ENOENT" });
    }
    return files[file];
  };

  it("is a dry run by default: no request, counts only, no names or URLs", async () => {
    const lines = [];
    let requests = 0;
    const code = await runImport(["--config", "/c.json", "--standalone", "/s.json"], { read, out: (line) => lines.push(line), send: async () => { requests += 1; } });
    assert.equal(code, 0);
    assert.equal(requests, 0);
    const text = lines.join("\n");
    assert.match(text, /dry run/u);
    assert.match(text, /importable: 2/u);
    assert.doesNotMatch(text, /example\.com|Mail|News|SECRET/u);
  });

  it("merges only with --merge, through the API sender", async () => {
    const { host, disk } = await fixture({ browser: { favPages: [] } });
    const lines = [];
    const code = await runImport(["--config", "/c.json", "--standalone", "/s.json", "--merge"], { read, out: (line) => lines.push(line), send: (body) => handleFavoritesRequest(host, body) });
    assert.equal(code, 0);
    assert.match(lines.join("\n"), /added: 2, already present: 0, failed: 0/u);
    assert.deepEqual(disk().browser.favPages.map((entry) => entry.name), ["Mail", "News"]);
  });

  it("does not quote a file that is not valid JSON or cannot be read", async () => {
    const lines = [];
    assert.equal(await runImport(["--config", "/broken.json"], { read, out: (line) => lines.push(line) }), 1);
    assert.equal(await runImport(["--config", "/missing.json"], { read, out: (line) => lines.push(line) }), 1);
    assert.doesNotMatch(lines.join("\n"), /SECRET/u);
    assert.match(lines.join("\n"), /not valid JSON/u);
  });

  it("requires explicit paths and rejects unknown options", () => {
    assert.ok(parseArgs([]).errors.length > 0);
    assert.ok(parseArgs(["--config"]).errors.length > 0);
    assert.ok(parseArgs(["--config", "/c.json", "--nope"]).errors.length > 0);
    assert.deepEqual(parseArgs(["--config", "/c.json"]).errors, []);
  });

  it("only talks to a loopback http server", () => {
    assert.throws(() => httpSender("http://example.com:3333"), /loopback/u);
    assert.throws(() => httpSender("https://127.0.0.1:3333"), /loopback/u);
    assert.throws(() => httpSender("http://user:pw@127.0.0.1:3333"), /loopback/u);
    assert.equal(typeof httpSender("http://127.0.0.1:3333"), "function");
  });
});
