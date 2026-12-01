import assert from "node:assert/strict";
import { test } from "node:test";
import { browserProxyUrl, createBrowserViewModel, decodeBrowserOrigin, encodeBrowserOrigin, normalizeBrowserUrl, pushBrowserHistory } from "../shared/browser-core.js";
import { requestHeaders, rewriteBrowserHtml } from "../web/server/browser-proxy.js";

test("browser URLs normalize input and reject unsupported schemes", () => {
  assert.equal(normalizeBrowserUrl("example.com/path"), "https://example.com/path");
  assert.equal(normalizeBrowserUrl("http://example.com/a#section"), "http://example.com/a");
  assert.throws(() => normalizeBrowserUrl("file:///tmp/private"), /only http and https/u);
});

test("browser origins round-trip and proxy URLs retain path and query", () => {
  const encoded = encodeBrowserOrigin("https://example.com/path");
  assert.equal(decodeBrowserOrigin(encoded), "https://example.com");
  assert.equal(browserProxyUrl("https://example.com/a?q=1"), `/browser/${encoded}/a?q=1`);
  assert.throws(() => decodeBrowserOrigin(Buffer.from("javascript:alert(1)").toString("base64url")), /invalid/u);
});

test("browser history is bounded and does not duplicate adjacent entries", () => {
  assert.deepEqual(pushBrowserHistory(["a"], "a"), ["a"]);
  const long = Array.from({ length: 51 }, (_, index) => String(index));
  assert.equal(pushBrowserHistory(long, "next").length, 50);
  assert.equal(pushBrowserHistory(long, "next").at(-1), "next");
});

test("browser view model uses a fake host and reports navigation failures", async () => {
  const opened = [];
  const model = createBrowserViewModel({
    open: async (url) => {
      opened.push(url);
      return url;
    },
    title: (url) => new URL(url).hostname,
  }, { initialUrl: "https://start.example" });
  assert.equal((await model.navigate("next.example/page")).url, "https://next.example/page");
  assert.equal(model.snapshot().title, "next.example");
  assert.deepEqual(opened, ["https://next.example/page"]);

  const failure = createBrowserViewModel({ open: async () => { throw new Error("offline"); } });
  const state = await failure.navigate("https://example.com");
  assert.equal(state.error, "offline");
  assert.equal(state.busy, false);
});

test("proxy requests strip local credentials and framing headers", () => {
  assert.deepEqual(requestHeaders({
    authorization: "Bearer secret",
    cookie: "herdr_vscode_token=secret",
    origin: "http://localhost",
    connection: "keep-alive",
    "content-type": "text/html",
  }), { "content-type": "text/html" });
});

test("HTML rewriting keeps relative and absolute browser traffic behind the proxy", () => {
  const origin = Buffer.from("https://example.com").toString("base64url");
  const html = rewriteBrowserHtml(
    '<head><link href="/style.css"></head><a href="next">Next</a><a href="../page">Up</a><img src="https://example.com/image.png">',
    new URL("https://example.com/dir/start"),
  );
  assert.match(html, new RegExp(`href="/browser/${origin}/style\\.css"`, "u"));
  assert.match(html, new RegExp(`href="/browser/${origin}/dir/next"`, "u"));
  assert.match(html, new RegExp(`href="/browser/${origin}/page"`, "u"));
  assert.match(html, new RegExp(`src="/browser/${origin}/image\\.png"`, "u"));
  assert.match(html, /browser-nav/u);
});
