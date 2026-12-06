#!/usr/bin/env node
// fake-hc.mjs: a stand-in for `hc` (Herdr Core) for the web QA sandbox. State is one JSON file ($QA_HC_STATE).
// Supports what the web server calls: ls --json, run --bg --json, read, send, keys, kill, put, attach (interactive echo).
// `send` runs nothing: it echoes `echo X` lines as a shell would. Any other command fails with exit 1.
// Seed and clear rows for the Running cases: fake-hc.mjs --qa seed|clear
import fs from "node:fs";

const file = process.env.QA_HC_STATE ?? (process.env.QA_OUT ? `${process.env.QA_OUT}/fixture/hc-state.json` : undefined);
const args = process.argv.slice(2);
const json = args.includes("--json");
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const die = (message) => {
  if (json) out({ error: { message } }); else process.stderr.write(`${message}\n`);
  process.exit(1);
};
if (!file) die("export QA_OUT or QA_HC_STATE first");
const load = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { next: 1, terminals: [] }; } };
const save = (state) => fs.writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
const state = load();
const find = (address) => state.terminals.find((terminal) => terminal.address === address) ?? die(`no terminal ${address}`);
const info = ({ screen, ...rest }) => rest;
const [command, ...rest] = args.filter((arg) => arg !== "--json");

if (command === "--qa") {
  state.terminals = state.terminals.filter((terminal) => !terminal.name?.startsWith("qa-fixture"));
  if (rest[0] === "seed") {
    const cwd = process.env.QA_HC_CWD ?? (process.env.QA_OUT ? `${process.env.QA_OUT}/fixture/one` : "/");
    state.terminals.push({ address: `qa-fixture-${state.next++}`, name: "qa-fixture", cwd, state: "live", status: null, screen: "$ ", program: { name: "zsh", shell: true, icon: null, tint: false, agent: false } });
    if (process.env.QA_PARITY === "1") {
      state.terminals.push({ address: `qa-fixture-agent-${state.next++}`, name: "qa-fixture-agent", cwd, state: "live", status: "working", screen: "Claude Code\n> ", program: { name: "Claude Code", shell: false, icon: "claude", tint: false, agent: true } });
    }
  } else if (rest[0] !== "clear") die("usage: --qa seed|clear");
  save(state);
  console.log(`OK fake hc ${rest[0]}`);
} else if (command === "ls") {
  out({ terminals: state.terminals.map(info) });
} else if (command === "run") {
  const option = (name) => { const at = rest.indexOf(name); return at < 0 ? null : rest[at + 1]; };
  const address = `qa-term-${state.next++}`;
  const terminal = { address, name: option("--name") ?? address, cwd: option("--cwd") ?? "/", state: "live", status: null, screen: "$ " };
  state.terminals.push(terminal);
  save(state);
  out(info(terminal));
} else if (command === "read") {
  out({ text: find(rest[0]).screen });
} else if (command === "send") {
  const terminal = find(rest[0]);
  const text = rest.slice(1).join(" ");
  const echoed = /^echo\s+(.*)$/u.exec(text)?.[1]?.replace(/^(["'])(.*)\1$/u, "$2");
  terminal.screen = `${terminal.screen}${text}\n${echoed === undefined ? "" : `${echoed}\n`}$ `;
  save(state);
  out({ ok: true });
} else if (command === "keys" || command === "put") {
  find(rest[0]);
  out({ ok: true });
} else if (command === "attach") {
  // Interactive stand-in for `hc attach`: shows the screen, echoes typed characters, runs `echo X` lines on Enter.
  const terminal = find(rest.filter((arg, i) => !arg.startsWith("--") && rest[i - 1] !== "--history").at(-1));
  process.stdout.write(terminal.screen.replace(/\n/gu, "\r\n"));
  let line = "";
  process.stdin.setRawMode?.(true);
  process.stdin.on("data", (chunk) => {
    for (const char of chunk.toString()) {
      if (char === "\r" || char === "\n") {
        const echoed = /^echo\s+(.*)$/u.exec(line)?.[1]?.replace(/^(["'])(.*)\1$/u, "$2");
        process.stdout.write(`\r\n${echoed === undefined ? "" : `${echoed}\r\n`}$ `);
        line = "";
      } else if (char === "\u0003") {
        process.exit(0);
      } else {
        line += char;
        process.stdout.write(char);
      }
    }
  });
} else if (command === "kill") {
  find(rest[0]);
  state.terminals = state.terminals.filter((terminal) => terminal.address !== rest[0]);
  save(state);
  out({ ok: true });
} else {
  die(`fake hc: unsupported command ${command}`);
}
