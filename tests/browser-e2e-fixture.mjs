// Test-owned web origin for tests/browser-e2e.mjs. It binds 127.0.0.1 on an ephemeral port, serves a few
// fixed pages, sets one persistent cookie, and records every request and every page event. It holds no data
// of the user and reaches nothing else.
//
// Page geometry (CSS px, margin 0): #field 0-80, #link 80-160, #popup 160-240, #pad from 240 down.
import { createServer } from "node:http";

export const FIELD_Y = 40;
export const LINK_Y = 120;
export const POPUP_Y = 200;
export const PAD_Y = 400;
export const COOKIE_NAME = "fx_persist";

/** @param {string} title @param {string} body */
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>html,body{margin:0;padding:0;font:28px sans-serif}.row{box-sizing:border-box;height:80px;display:block;padding:16px}#pad{height:100vh;background:#cde}input{box-sizing:border-box;width:100%;height:80px;font-size:32px}</style></head><body>${body}
<script>
const send = (name, value) => fetch("/__event?name=" + name + (value === undefined ? "" : "&value=" + encodeURIComponent(value)), { keepalive: true });
document.addEventListener("click", (event) => send("click", event.target.id || event.target.tagName));
const field = document.getElementById("field");
if (field) { field.addEventListener("input", () => send("input", field.value)); }
</script></body></html>`;

const PAGES = Object.freeze({
  "/": () => page("Fixture A", `<input id="field" aria-label="field"><a id="link" class="row" href="/b">go to b</a><a id="popup" class="row" target="_blank" href="/popup">open popup</a><div id="pad">tap pad</div>`),
  "/b": () => page("Fixture B", `<a id="back" class="row" href="/c">go to c</a><div id="pad">page b</div>`),
  "/c": () => page("Fixture C", `<div class="row">page c</div><div id="pad">page c pad</div>`),
  "/popup": () => page("Fixture Popup", `<div class="row">popup page</div>`),
  "/find": () => page("Fixture Find", `<p class="row">alpha needle beta</p><p class="row">Needle gamma</p><p class="row">delta NEEDLE</p><p class="row">no match here</p>`),
});

/**
 * @param {{ host?: string }} [options]
 * @returns {Promise<{ origin: string, port: number, requests: Array<{ path: string, cookie: string }>, events: Array<{ name: string, value: string }>, cookieValue: string, clicks(): number, lastInput(): string, close(): Promise<void> }>}
 */
export async function startFixture({ host = "127.0.0.1" } = {}) {
  /** @type {Array<{ path: string, cookie: string }>} */
  const requests = [];
  /** @type {Array<{ name: string, value: string }>} */
  const events = [];
  const cookieValue = `v${Math.random().toString(36).slice(2, 12)}`;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const cookie = String(request.headers.cookie ?? "");
    if (url.pathname === "/__event") {
      events.push({ name: url.searchParams.get("name") ?? "", value: url.searchParams.get("value") ?? "" });
      response.writeHead(204).end();
      return;
    }
    if (url.pathname === "/favicon.ico") {
      response.writeHead(204).end();
      return;
    }
    requests.push({ path: url.pathname, cookie });
    if (url.pathname === "/cookie/set") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": `${COOKIE_NAME}=${cookieValue}; Max-Age=86400; Path=/` }).end(page("Fixture Cookie Set", `<div class="row">cookie set</div>`));
      return;
    }
    if (url.pathname === "/cookie/echo") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page("Fixture Cookie Echo", `<div class="row">${cookie.includes(`${COOKIE_NAME}=`) ? "cookie present" : "cookie absent"}</div>`));
      return;
    }
    const render = PAGES[/** @type {keyof typeof PAGES} */ (url.pathname)];
    if (!render) {
      response.writeHead(404).end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(render());
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve(undefined));
  });
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return {
    origin: `http://${host}:${port}`,
    port,
    requests,
    events,
    cookieValue,
    clicks: () => events.filter((event) => event.name === "click").length,
    lastInput: () => events.filter((event) => event.name === "input").at(-1)?.value ?? "",
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve(undefined));
      }),
  };
}
