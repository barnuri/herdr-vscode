#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const contractFile = path.join(scriptsDir, "..", "cases", "web", "parity.json");

export function loadParityFile() {
  const loaded = JSON.parse(fs.readFileSync(contractFile, "utf8"));
  if (!Array.isArray(loaded.contracts) || !Array.isArray(loaded.cases)) {
    throw new Error("parity.json must contain contracts and cases arrays");
  }
  return loaded;
}

export function contractForArea(area, seen = new Set()) {
  if (seen.has(area)) throw new Error(`circular parity contract include: ${area}`);
  seen.add(area);
  const loaded = loadParityFile();
  const matches = loaded.contracts.filter((contract) => contract.area === area);
  if (matches.length !== 1) throw new Error(`area ${area} must have exactly one parity contract`);
  const contract = matches[0];
  const rows = (contract.includes ?? []).flatMap((name) => contractForArea(name, new Set(seen)).rows);
  return { ...contract, rows: [...rows, ...(contract.rows ?? [])] };
}

export function contractStates(area) {
  const loaded = loadParityFile();
  const root = loaded.contracts.find((contract) => contract.area === area);
  if (!root) throw new Error(`area ${area} must have exactly one parity contract`);
  const areas = root.includes?.length ? root.includes : [area];
  return areas.map((name) => {
    const matches = loaded.contracts.filter((contract) => contract.area === name);
    if (matches.length !== 1) throw new Error(`area ${name} must have exactly one parity contract`);
    const contract = matches[0];
    return { area: name, view: contract.view, setup: contract.setup, rows: contract.rows ?? [] };
  });
}

export function preparationExpression(state) {
  return `async () => {
    const state = ${JSON.stringify(state)};
    const sleep = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const waitFor = async (selector) => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        const element = document.querySelector(selector);
        if (element) return element;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("missing selector " + selector);
    };
    if (state.view) {
      const labels = { explorer: "Explorer", search: "Search", scm: "Source Control", running: "Running", settings: "Settings", pending: "Pending Repos" };
      const label = labels[state.view];
      if (!label) throw new Error("unsupported parity view " + state.view);
      const button = await waitFor("#activitybar button[aria-label='" + label + "']");
      if (state.view === "explorer" && button.classList.contains("active")) {
        const other = await waitFor("#activitybar button[aria-label='Search']");
        other.click();
        await sleep();
      }
      button.click();
      await sleep();
    }
    if (state.setup?.openPanel && document.querySelector("#panel")?.classList.contains("hidden")) {
      (await waitFor("button[aria-label='Toggle panel']")).click();
    }
    if (state.setup?.click) (await waitFor(state.setup.click)).click();
    if (state.setup?.clickFile) {
      await waitFor(".tree-row");
      let file;
      for (let attempt = 0; attempt < 150; attempt += 1) {
        file = [...document.querySelectorAll(".tree-row")].find((row) => !row.querySelector(".tree-chevron svg"));
        if (file) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!file) throw new Error("missing file row");
      file.click();
    }
    if (state.setup?.fill) {
      const input = await waitFor(state.setup.fill[0]);
      input.value = state.setup.fill[1];
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (state.setup?.wait) await waitFor(state.setup.wait);
    if (state.setup?.waitFileRow) await waitFor(".tree-row");
    await sleep();
    return "ready";
  }`;
}
