import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const defaultCandidates = (home) => [
  path.join(home, ".local/bin/hc"),
  path.join(home, ".local/share/herdr-core/bin/hc"),
  path.join(home, ".local/share/herdr-core/active/Herdr Core.app/Contents/MacOS/hc"),
  path.join(home, ".local/share/herdr-core/active/Herdr Core.app/Contents/MacOS/herdr-core"),
];

/**
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, exists?: (file: string) => boolean }} [options]
 */
export function resolveHc({ env = process.env, home = homedir(), exists = isExecutable } = {}) {
  const pathEntries = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const candidates = [
    ...(env.HC ? [env.HC] : []),
    ...pathEntries.map((entry) => path.join(entry, "hc")),
    ...defaultCandidates(home),
  ];
  return candidates.find((candidate) => exists(candidate)) ?? "hc";
}

/** @param {string} file */
function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
