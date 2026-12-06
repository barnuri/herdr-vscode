const SUPPORTED_METRICS = new Set(["count", "heightPx", "widthPx", "fontSizePx", "color", "svg"]);
const RESULT_ORDER = new Map([["pass", 0], ["exception", 1], ["fail", 2], ["blocked", 3]]);

function finiteNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`${label} must be a finite number`);
  }
  return number;
}

export function normalizeColor(value) {
  if (typeof value !== "string") {
    throw new Error("color must be a string");
  }
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/u.exec(text);
  if (hex) {
    const raw = hex[1].length <= 4 ? [...hex[1]].map((part) => part + part).join("") : hex[1];
    const alpha = raw.length === 8 ? Number.parseInt(raw.slice(6), 16) / 255 : 1;
    return `rgba(${Number.parseInt(raw.slice(0, 2), 16)}, ${Number.parseInt(raw.slice(2, 4), 16)}, ${Number.parseInt(raw.slice(4, 6), 16)}, ${normalizeAlpha(alpha)})`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/u.exec(text);
  if (!rgb) {
    throw new Error(`unsupported color: ${value}`);
  }
  const channels = rgb.slice(1, 4).map((channel) => {
    const number = finiteNumber(channel, "color channel");
    if (number < 0 || number > 255) {
      throw new Error(`color channel is outside 0..255: ${channel}`);
    }
    return Math.round(number);
  });
  const alpha = rgb[4] === undefined ? 1 : finiteNumber(rgb[4], "color alpha");
  if (alpha < 0 || alpha > 1) {
    throw new Error(`color alpha is outside 0..1: ${alpha}`);
  }
  return `rgba(${channels.join(", ")}, ${normalizeAlpha(alpha)})`;
}

function normalizeAlpha(value) {
  return String(Math.round(value * 1000) / 1000);
}

function normalizeSvg(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("svg must be an object");
  }
  const viewBox = String(value.viewBox ?? "").trim().replace(/\s+/gu, " ");
  const nodes = Array.isArray(value.nodes) ? value.nodes : [];
  const normalizedNodes = nodes.map((node, index) => {
    if (!node || typeof node !== "object" || typeof node.tag !== "string") {
      throw new Error(`svg node ${index} is invalid`);
    }
    const attrs = Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([key]) => !key.startsWith("data-")).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, String(item).trim()]));
    return `${node.tag.toLowerCase()}(${Object.entries(attrs).map(([key, item]) => `${key}=${item}`).join(",")})`;
  }).sort();
  return `viewBox=${viewBox}|${normalizedNodes.join("|")}`;
}

export function normalizeActual(row, actual) {
  if (actual === null || actual === undefined) {
    return { found: false, value: null, reason: "missing selector" };
  }
  if (row.metric === "color") {
    return { found: true, value: normalizeColor(actual), reason: "" };
  }
  if (row.metric === "svg") {
    return { found: true, value: normalizeSvg(actual), reason: "" };
  }
  return { found: true, value: finiteNumber(actual, `actual ${row.key}`), reason: "" };
}

function rowKey(row) {
  return `${row.surface}.${row.element}.${row.state}.${row.metric}@${row.width}`;
}

export function normalizeContract(contract, width) {
  if (!contract || !Array.isArray(contract.rows)) {
    throw new Error("contract rows must be an array");
  }
  const rows = contract.rows.filter((row) => row.width === width).map((row) => {
    if (!row || typeof row !== "object") {
      throw new Error("contract row must be an object");
    }
    const normalized = { ...row, key: row.key ?? rowKey(row) };
    for (const field of ["surface", "element", "state", "metric", "source", "selector", "expected", "key"]) {
      if (normalized[field] === undefined || normalized[field] === null || normalized[field] === "") {
        throw new Error(`contract row is missing ${field}`);
      }
    }
    if (!SUPPORTED_METRICS.has(normalized.metric)) {
      throw new Error(`unsupported metric ${normalized.metric}`);
    }
    if (typeof normalized.exception === "string" && !normalized.exception.trim()) {
      throw new Error(`${normalized.key} has an empty exception reason`);
    }
    if (normalized.tolerance !== undefined && finiteNumber(normalized.tolerance, `${normalized.key} tolerance`) < 0) {
      throw new Error(`${normalized.key} tolerance cannot be negative`);
    }
    return normalized;
  });
  const keys = rows.map((row) => row.key);
  if (new Set(keys).size !== keys.length) {
    throw new Error(`duplicate parity key at width ${width}`);
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

export function compareRow(row, actual, options = {}) {
  const normalized = options.normalizedActual ?? normalizeActual(row, actual);
  const diagnostic = options.diagnostic === true;
  if (!normalized.found) {
    return resultFor(row, normalized, "fail", normalized.reason || "missing selector", diagnostic);
  }
  const expected = row.metric === "color" ? normalizeColor(row.expected) : row.metric === "svg" ? normalizeSvg(row.expected) : finiteNumber(row.expected, `${row.key} expected`);
  if (row.exception) {
    return resultFor(row, normalized, "exception", row.exception);
  }
  if (row.metric === "color" || row.metric === "svg") {
    const matches = expected === normalized.value;
    return resultFor(row, normalized, matches ? "pass" : "fail", matches ? "" : `expected ${expected}`);
  }
  const tolerance = finiteNumber(row.tolerance ?? 0, `${row.key} tolerance`);
  const delta = normalized.value - expected;
  const passes = Math.abs(delta) <= tolerance;
  return resultFor(row, { ...normalized, delta }, passes ? "pass" : "fail", passes ? "" : `expected ${expected}`, diagnostic);
}

function resultFor(row, actual, result, reason, diagnostic = false) {
  const delta = actual.delta ?? (typeof actual.value === "number" ? actual.value - Number(row.expected) : "");
  return {
    key: row.key,
    source: row.source,
    expected: row.expected,
    web: actual.value,
    delta,
    result,
    reason,
    diagnostic,
  };
}

export function evaluateContract(contract, actualByKey, options = {}) {
  const rows = normalizeContract(contract, options.width);
  const results = rows.map((row) => {
    const thrown = options.errorsByKey?.[row.key];
    if (thrown) {
      return resultFor(row, { value: null }, "blocked", `measurement error: ${thrown.message ?? String(thrown)}`, options.diagnostic);
    }
    return compareRow(row, actualByKey[row.key], options);
  });
  return results;
}

export function renderJson(report) {
  return `${JSON.stringify({ area: report.area, width: report.width, diagnostic: report.diagnostic, rows: report.rows }, null, 2)}\n`;
}

export function renderMarkdown(report) {
  const escape = (value) => String(value ?? "").replace(/\|/gu, "\\|").replace(/\n/gu, " ");
  const lines = [
    `# Parity ${report.area} @${report.width}`,
    "",
    "| key | native source | expected | web | delta | result | reason |",
    "| --- | --- | --- | --- | ---: | --- | --- |",
    ...report.rows.map((row) => `| ${escape(row.key)} | ${escape(row.source)} | ${escape(row.expected)} | ${escape(row.web)} | ${escape(row.delta)} | ${row.result} | ${escape(row.reason)} |`),
    "",
  ];
  return lines.join("\n");
}

export function summarizeResults(rows) {
  return rows.reduce((summary, row) => {
    summary[row.result] = (summary[row.result] ?? 0) + 1;
    return summary;
  }, {});
}

export function hasOperationalFailure(rows) {
  return rows.some((row) => row.result === "blocked" || row.result === "fail");
}

export function sortResults(rows) {
  return [...rows].sort((a, b) => a.key.localeCompare(b.key) || (RESULT_ORDER.get(a.result) - RESULT_ORDER.get(b.result)));
}
