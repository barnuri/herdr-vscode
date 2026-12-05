/** @type {Readonly<Record<string, string>>} */
const IMAGE_TYPES = Object.freeze({
  "image/apng": "apng",
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/webp": "webp",
});

const MAX_IMAGE_NAME_LENGTH = 120;
const DEFAULT_IMAGE_DIRECTORY = "images";

/** @param {unknown} value */
function text(value) {
  return typeof value === "string" ? value : "";
}

/** @param {string} value */
function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

/** @param {string} value */
function stripMarkdownLinePrefix(value) {
  return value.replace(/^\s*(?:#{1,6}\s+|>\s?|[-+*]\s+|\d+[.)]\s+)/, "");
}

/** @param {number} value @param {number} length */
function clampOffset(value, length) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(length, Math.trunc(value)));
}

/**
 * @param {string|{ text?: string, start?: number, end?: number, languageId?: string, html?: string }} selection
 * @returns {{ text: string, html: string, plain: string }}
 */
export function buildRichCopyPayload(selection) {
  if (typeof selection === "string") {
    const value = String(selection);
    return { text: value, html: `<pre>${escapeHtml(value)}</pre>`, plain: value };
  }

  const source = text(selection?.text);
  const start = clampOffset(Number(selection?.start ?? 0), source.length);
  const end = Math.max(start, clampOffset(Number(selection?.end ?? source.length), source.length));
  const selected = source.slice(start, end);
  const suppliedHtml = text(selection?.html);
  const html = suppliedHtml ? suppliedHtml : `<pre>${escapeHtml(selected)}</pre>`;
  return { text: selected, html, plain: selected };
}

/** @param {unknown} mimeType */
export function imageExtensionForType(mimeType) {
  const normalized = text(mimeType).split(";", 1)[0].trim().toLowerCase();
  return IMAGE_TYPES[normalized] ?? null;
}

/** @param {unknown} name */
export function sanitizeImageName(name) {
  const original = text(name).normalize("NFKC").replaceAll("\\", "/").split("/").pop() ?? "";
  const withoutExtension = original.replace(/\.[^.]+$/, "");
  const withoutControlCharacters = [...withoutExtension]
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint > 31 && codePoint !== 127;
    })
    .join("");
  const cleaned = withoutControlCharacters
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^[.]+|[.]+$/g, "")
    .slice(0, MAX_IMAGE_NAME_LENGTH);
  return cleaned || "image";
}

/** @param {unknown} value */
function sanitizePathSegment(value) {
  const segment = text(value).normalize("NFKC").replaceAll("\\", "/").split("/").filter(Boolean).join("-");
  const cleaned = segment.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").replace(/^\.+/, "").slice(0, MAX_IMAGE_NAME_LENGTH);
  return cleaned || DEFAULT_IMAGE_DIRECTORY;
}

/** @param {string} value */
function markdownDestination(value) {
  return value.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)").replaceAll(" ", "%20");
}

/**
 * @param {{ name?: string, type?: string, mimeType?: string, directory?: string, imageDirectory?: string, suggestedName?: string }} metadata
 * @returns {{ markdown: string, targetPath: string, name: string, extension: string, mediaType: string }|null}
 */
export function imageDropMarkdown(metadata) {
  const mediaType = text(metadata?.type || metadata?.mimeType).split(";", 1)[0].trim().toLowerCase();
  const extension = imageExtensionForType(mediaType);
  if (!extension) {
    return null;
  }
  const directory = sanitizePathSegment(metadata?.directory ?? metadata?.imageDirectory ?? DEFAULT_IMAGE_DIRECTORY);
  const name = `${sanitizeImageName(metadata?.name ?? metadata?.suggestedName)}.${extension}`;
  const targetPath = `${directory}/${name}`;
  const label = stripMarkdownLinePrefix(name.replace(new RegExp(`\\.${extension}$`, "i"), ""));
  return {
    markdown: `![${label.replaceAll("[", "\\[").replaceAll("]", "\\]")}](${markdownDestination(targetPath)})`,
    targetPath,
    name,
    extension,
    mediaType,
  };
}

/**
 * Plan for a clipboard image pasted into a Markdown file: the image is saved next to the file.
 * @param {string} fileRel path of the Markdown file inside its root
 * @param {Date} now
 * @returns {{ rel: string, name: string, markdown: string }}
 */
export function pasteImagePlan(fileRel, now) {
  const stamp = now.toISOString().replace(/\D/g, "").slice(0, 17);
  const name = `image-${stamp}.png`;
  const slash = String(fileRel ?? "").lastIndexOf("/");
  const directory = slash < 0 ? "" : fileRel.slice(0, slash + 1);
  return { rel: `${directory}${name}`, name, markdown: `![${name.slice(0, -4)}](${markdownDestination(name)})` };
}

/** @param {string} markdown @returns {{ text: string, descriptors: Array<{ type: "mermaid"|"math", source: string, start: number, end: number }> }} */
export function parseMarkdownRenderBlocks(markdown) {
  const value = String(markdown ?? "");
  const descriptors = [];
  const fence = /^( {0,3})(`{3,}|~{3,})[ \t]*(mermaid|math)[ \t]*\r?\n([\s\S]*?)^\1\2[ \t]*(?:\r?\n|$)/gim;
  let match;
  while ((match = fence.exec(value)) !== null) {
    descriptors.push({
      type: /** @type {"mermaid"|"math"} */ (match[3].toLowerCase()),
      source: match[4].replace(/\r\n/g, "\n"),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return { text: value, descriptors };
}
