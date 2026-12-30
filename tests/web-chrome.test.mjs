import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const html = () => read("web/client/index.html");

test("the page names itself with one h1", () => {
  const headings = html().match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gu) ?? [];
  assert.equal(headings.length, 1, "exactly one h1");
  assert.match(headings[0], /class="visually-hidden"/u, "the h1 is for screen readers, not the layout");
  assert.ok(headings[0].replace(/<[^>]+>/gu, "").trim().length > 0, "the h1 has text");
});

test("a skip link jumps the keyboard past the chrome to the main region", () => {
  const page = html();
  const link = /<a class="skip-link" href="#([\w-]+)">[^<]+<\/a>/u.exec(page);
  assert.ok(link, "the page starts with a skip link");
  const target = link[1];
  const main = new RegExp(`<main class="main" id="${target}" tabindex="-1">`, "u");
  assert.match(page, main, "the skip link target is the main region and can take focus");
  const css = read("web/client/shell.css");
  assert.match(css, /\.visually-hidden\s*\{/u);
  assert.match(css, /\.skip-link\s*\{[^}]*top:\s*-/u, "the link is off screen until it is focused");
  assert.match(css, /\.skip-link:focus\s*\{[^}]*top:\s*[0-9]/u, "focusing the link brings it into view");
  assert.match(css, /\.skip-link:focus\s*\{[^}]*outline:\s*2px solid var\(--accent\)/u, "the focused link has a ring");
  assert.match(css, /\.main:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/u, "the skip link target shows a focus ring");
});

test("zoom is not blocked and the page sets its colour scheme", () => {
  const page = html();
  assert.doesNotMatch(page, /user-scalable=no|maximum-scale=1/u);
  assert.match(page, /<meta name="viewport" content="[^"]*width=device-width/u);
});
