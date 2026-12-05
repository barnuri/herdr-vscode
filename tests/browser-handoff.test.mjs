// Browser handoff in the web client: #view=browser&favorite=<id> is kept at route resolution, taken once by the
// Browser mount, resolved against the current favorites by the view, and the disposer is returned to the shell.
// views/index.js imports DOM views and "/shared/..." URLs: a loader maps the shared URLs to the repo and stubs
// every view except the Browser, which is a recording fake.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { FAVORITES_SEED, isFavoriteId, resolveHandoffFavorite } from "../shared/browser-favorites-core.js";

const sharedDir = pathToFileURL(new URL("../shared/", import.meta.url).pathname).href;
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("/shared/")) return { url: ${JSON.stringify(sharedDir)} + specifier.slice(8), shortCircuit: true };
  if (context.parentURL?.includes("/web/client/views/index.js")) {
    if (specifier === "./browser.js") return { url: "stub:browser", shortCircuit: true };
    if (specifier.startsWith("./")) return { url: "stub:view/" + specifier.slice(2), shortCircuit: true };
  }
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (url === "stub:browser") return { format: "module", source: "export const browserView = (...args) => globalThis.fakeBrowserView(...args);", shortCircuit: true };
  if (url.startsWith("stub:view/")) return { format: "module", source: "export default {};", shortCircuit: true };
  return next(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

let instance = 0;
// A fresh module instance per test: the captured handoff is module state.
const loadIndex = () => import(`../web/client/views/index.js?instance=${instance++}`);

const calls = [];
globalThis.fakeBrowserView = (options) => {
  const call = { options, disposed: 0 };
  calls.push(call);
  options.container.className = "browser-view";
  options.container.replaceChildren("browser");
  return () => {
    call.disposed += 1;
    options.container.className = "";
  };
};

const fakeElement = () => ({
  className: "editor-body",
  children: [],
  replaceChildren(...nodes) { this.children = nodes; },
});

const mountBrowser = (views, { onTitle } = {}) => {
  const element = fakeElement();
  const routes = [];
  const dispose = views.viewById("browser").mount(element, { onTitle, setRoute: (id) => routes.push(id) });
  return { element, dispose, routes, call: calls.at(-1) };
};

test("valid favorite ID reaches the Browser mount and the route drops it", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser&favorite=my-apps");
  const { call, routes } = mountBrowser(views);
  assert.equal(call.options.favoriteId, "my-apps");
  assert.deepEqual(routes, ["browser"]);
  assert.equal(resolveHandoffFavorite(FAVORITES_SEED, "my-apps").ok, true);
});

test("an encoded valid ID is decoded", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser&favorite=my%2Dapps");
  assert.equal(mountBrowser(views).call.options.favoriteId, "my-apps");
});

test("an absent favorite opens the Browser with no favorite and leaves the route alone", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser");
  const { call, routes } = mountBrowser(views);
  assert.equal(call.options.favoriteId, null);
  assert.deepEqual(routes, []);
  views.captureBrowserHandoff("");
  assert.equal(mountBrowser(views).call.options.favoriteId, null);
});

test("malformed or hostile favorite values become an ID no favorite has, so the tab stays blank with the notice", async () => {
  const views = await loadIndex();
  const hashes = [
    "#view=browser&favorite=",
    "#view=browser&favorite=My%20Apps",
    "#view=browser&favorite=https%3A%2F%2Fa.com",
    "#view=browser&favorite=..%2Fx",
    "#view=browser&favorite=%E0%A4%A",
    "#view=browser&favorite=a&favorite=b",
    "#view=browser&favorite=my-apps&token=abc",
    `#view=browser&favorite=${"a".repeat(300)}`,
  ];
  for (const hash of hashes) {
    views.captureBrowserHandoff(hash);
    const { call } = mountBrowser(views);
    const id = call.options.favoriteId;
    assert.equal(typeof id, "string", hash.slice(0, 50));
    assert.equal(isFavoriteId(id), false, hash.slice(0, 50));
    const resolved = resolveHandoffFavorite(FAVORITES_SEED, id);
    assert.equal(resolved.ok, false);
    assert.equal(resolved.favorite, null);
    assert.match(resolved.notice, /no longer exists/u);
  }
});

test("an unknown but well-formed ID passes through so the Browser resolves it against the current favorites", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser&favorite=gone");
  const { call } = mountBrowser(views);
  assert.equal(call.options.favoriteId, "gone");
  assert.equal(resolveHandoffFavorite(FAVORITES_SEED, "gone").ok, false);
});

test("the favorite is consumed once: a remount gets none", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser&favorite=my-apps");
  const first = mountBrowser(views);
  first.dispose();
  const second = mountBrowser(views);
  assert.equal(first.call.options.favoriteId, "my-apps");
  assert.equal(second.call.options.favoriteId, null);
  assert.deepEqual(second.routes, []);
  assert.equal(views.takeBrowserHandoff(), null);
});

test("a later capture replaces an unconsumed one, and another view clears it", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser&favorite=my-apps");
  views.captureBrowserHandoff("#view=browser&favorite=notifications");
  assert.equal(views.takeBrowserHandoff(), "notifications");
  views.captureBrowserHandoff("#view=browser&favorite=my-apps");
  views.captureBrowserHandoff("#view=settings");
  assert.equal(views.takeBrowserHandoff(), null);
});

test("a favorite on any other view is ignored", async () => {
  const views = await loadIndex();
  for (const hash of ["#view=files&favorite=my-apps", "#view=settings", "#favorite=my-apps", "#view=browserx&favorite=my-apps", "#view=Browser&favorite=my-apps", undefined, null]) {
    views.captureBrowserHandoff(hash);
    assert.equal(views.takeBrowserHandoff(), null, String(hash));
  }
});

test("the field order does not matter", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#favorite=my-apps&view=browser");
  assert.equal(views.takeBrowserHandoff(), "my-apps");
});

test("unmount calls the Browser disposer once, restores the body class and empties it", async () => {
  const views = await loadIndex();
  const { element, dispose, call } = mountBrowser(views);
  assert.equal(element.className, "browser-view");
  assert.equal(typeof dispose, "function");
  dispose();
  assert.equal(call.disposed, 1);
  assert.equal(element.className, "editor-body");
  assert.deepEqual(element.children, []);
});

test("a mount without setRoute and without a title callback still works", async () => {
  const views = await loadIndex();
  views.captureBrowserHandoff("#view=browser&favorite=my-apps");
  const element = fakeElement();
  const dispose = views.viewById("browser").mount(element, {});
  assert.equal(calls.at(-1).options.favoriteId, "my-apps");
  dispose();
});

test("the other views keep their ids and areas, and the Browser stays an editor view", async () => {
  const views = await loadIndex();
  assert.equal(views.viewById("browser").area, "editor");
  assert.equal(views.viewById("browser").title, "Browser");
  assert.equal(views.viewById("settings").area, "editor");
  assert.equal(views.viewById("explorer").area, "activity");
  assert.equal(views.viewById("panel").area, "panel");
  assert.equal(views.viewById("projects").area, "activity");
  assert.equal(views.viewById("nope"), null);
  const ids = views.views.map((view) => view.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(views.viewsForArea("service").map((view) => view.id), ["connection", "keyboard"]);
});

test("shell.js captures the fragment before routing on load and on hashchange, and passes setRoute to views", () => {
  const source = readFileSync(new URL("../web/client/shell.js", import.meta.url), "utf8");
  const initial = source.indexOf("captureBrowserHandoff(location.hash);\nconst initialView = routeView();");
  assert.ok(initial > 0, "initial capture precedes the initial route");
  assert.ok(initial < source.indexOf("if (initialViewDef?.area"), "capture precedes the first route use");
  assert.match(source, /addEventListener\("hashchange", \(\) => \{\n {2}captureBrowserHandoff\(location\.hash\);\n {2}const id = routeView\(\);/u);
  assert.match(source, /^ {4}setRoute,$/mu);
  assert.equal(source.match(/captureBrowserHandoff\(/gu).length, 2);
});
