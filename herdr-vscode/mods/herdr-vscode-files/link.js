import { readTextFile } from "herdr";
import { filePreviewKind } from "./fileops-core.js";
import { nativeFileTarget } from "./links-core.js";
import { openPath } from "./links.js";
import { featureEnabled } from "./settings.js";

/** @type {import('herdr').HandleLink} */
export async function handleLink(click) {
  const target = nativeFileTarget(click);
  if (!target || !featureEnabled("fileLinks")) {
    return "pass";
  }
  const kind = filePreviewKind(target.path);
  if (kind !== "source" && kind !== "markdown") {
    return "pass";
  }
  const text = await readTextFile(target.path).catch(/** @returns {null} */ () => null);
  if (text === null || text.includes("\0")) {
    return "pass";
  }
  return await openPath(target.path, target.line, target.col, target.space) ? "handled" : "pass";
}
