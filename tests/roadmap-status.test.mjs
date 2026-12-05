import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

/** @param {string} text @returns {{importance: string, status: string}[]} */
function roadmapRows(text) {
  return text.split("\n").flatMap((line) => {
    const cells = line.split("|").map((cell) => cell.trim());
    return /^[A-Z]+-\d+$/.test(cells[1] ?? "") ? [{ importance: cells[3], status: cells[4] }] : [];
  });
}

/** @param {{status: string}[]} rows */
const countStatus = (rows) => rows.reduce((counts, { status }) => ({ ...counts, [status]: (counts[status] ?? 0) + 1 }), /** @type {Record<string, number>} */ ({}));

test("roadmap status rollup matches the rows", () => {
  const text = read("docs/vscode-parity-roadmap.md");
  const rows = roadmapRows(text);
  const all = countStatus(rows);
  const must = countStatus(rows.filter((row) => row.importance === "Must"));
  const mustTotal = rows.filter((row) => row.importance === "Must").length;
  const covered = (must.Done ?? 0) + (must.Partial ?? 0);
  const percent = (/** @type {number} */ n) => Math.round((n / mustTotal) * 100);
  assert.ok(text.includes(`**${rows.length} features: Done ${all.Done}, Partial ${all.Partial}, Not Done ${all["Not Done"] ?? 0}, Blocked by API ${all.Blocked}.**`));
  assert.ok(text.includes(`**Must (${mustTotal}): Done ${must.Done} (${percent(must.Done)}%), Partial ${must.Partial}, Not Done ${must["Not Done"] ?? 0}, Blocked ${must.Blocked}. Done or Partial: ${covered} (${percent(covered)}%).`));
  assert.ok(text.includes(`Highest Must coverage the current API allows: ${covered} of ${mustTotal} (${percent(covered)}%).`));
});

test("upstream-watch palette row matches the mod.json files", () => {
  const dir = new URL("../mods/", import.meta.url);
  const names = fs.readdirSync(dir).filter((mod) => fs.existsSync(new URL(`${mod}/mod.json`, dir)));
  const withPalette = names.filter((mod) => JSON.parse(fs.readFileSync(new URL(`${mod}/mod.json`, dir), "utf8")).palette?.length > 0);
  const row = read("docs/upstream-watch.md").split("\n").find((line) => line.includes("`\"palette\"` entries")) ?? "";
  assert.ok(row.includes(`${withPalette.length} of ${names.length} mods declare palette entries: ${withPalette.map((mod) => mod.replace("herdr-vscode-", "")).join(", ")}.`), row);
});
