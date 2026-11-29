#!/usr/bin/env node
// Compares the installed herdr-app and hc versions with docs/upstream.json and prints the app
// changelog sections newer than the last review. Exit 1 when something is new.
//   node tools/upstream-check.mjs            report
//   node tools/upstream-check.mjs --accept   record the installed versions as reviewed
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateFile = path.join(repoRoot, "docs", "upstream.json");
const notesFile = path.join(process.env.HERDR_APP_HOME ?? path.join(os.homedir(), ".config", "herdr-app"), "update-notes-cache.md");

const versionOf = (command) => execFileSync(command, ["--version"], { encoding: "utf8" }).match(/\d+\.\d+\.\d+/)?.[0];
const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;

const reviewed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const installed = { app: versionOf("herdr-app"), core: versionOf("hc") };

if (process.argv.includes("--accept")) {
  fs.writeFileSync(stateFile, `${JSON.stringify({ ...installed, reviewedOn: new Date().toISOString().slice(0, 10) }, null, 2)}\n`);
  console.log(`recorded herdr-app ${installed.app}, hc ${installed.core}`);
  process.exit(0);
}

const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, "utf8") : "";
const sections = notes.split(/^## /m).slice(1).filter((section) => {
  const version = section.match(/^\[(\d+\.\d+\.\d+)\]/)?.[1];
  return version && newer(version, reviewed.app);
});
console.log(`reviewed: herdr-app ${reviewed.app}, hc ${reviewed.core} (${reviewed.reviewedOn})`);
console.log(`installed: herdr-app ${installed.app}, hc ${installed.core}`);
if (sections.length) {
  console.log(`\n${sections.length} new herdr-app release(s) since the review:\n\n${sections.map((section) => `## ${section}`).join("\n")}`);
}
const coreNew = newer(installed.core, reviewed.core);
if (coreNew) {
  console.log("\nhc changed: read `hc --help` and ~/sandbox/private/herdr/CHANGELOG.md");
}
if (sections.length || coreNew) {
  console.log("\nUpdate docs/upstream-watch.md, then run: node tools/upstream-check.mjs --accept");
  process.exit(1);
}
console.log("up to date");
