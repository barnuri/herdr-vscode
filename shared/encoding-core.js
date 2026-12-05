// File encodings (ED-26): the byte <-> text step for Reopen with Encoding, Save with Encoding and
// `files.encoding`. Pure: no node, DOM or herdr imports. The web host decodes and encodes here; the
// desktop app has no byte API, so it calls `iconv` with `iconvName()` instead.

/** @typedef {{ id: string, label: string, iconv: string }} EncodingInfo */

/** @type {readonly EncodingInfo[]} Ids follow VS Code's `files.encoding` values. */
export const ENCODINGS = Object.freeze([
  { id: "utf8", label: "UTF-8", iconv: "UTF-8" },
  { id: "utf8bom", label: "UTF-8 with BOM", iconv: "UTF-8" },
  { id: "iso88591", label: "Latin-1 (ISO 8859-1)", iconv: "ISO-8859-1" },
  { id: "windows1252", label: "Western (Windows 1252)", iconv: "WINDOWS-1252" },
  { id: "ascii", label: "ASCII", iconv: "ASCII" },
]);

// The Herdr runtime has no TextEncoder or TextDecoder. Only the web host calls decodeBytes and encodeText.
const { TextDecoder, TextEncoder } = /** @type {any} */ (globalThis);
export const DEFAULT_ENCODING = "utf8";
const BOM = [0xef, 0xbb, 0xbf];
const CHUNK = 8192;
// Windows-1252 code points for bytes 0x80..0x9F. The five undefined bytes map to themselves.
const CP1252 = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];
const CP1252_BYTE = new Map(CP1252.map((point, index) => [point, 0x80 + index]));
const ALIASES = new Map([
  ["utf-8", "utf8"], ["utf8", "utf8"], ["utf8bom", "utf8bom"], ["utf-8-bom", "utf8bom"], ["utf-8 with bom", "utf8bom"],
  ["latin1", "iso88591"], ["latin-1", "iso88591"], ["iso-8859-1", "iso88591"], ["iso88591", "iso88591"],
  ["windows-1252", "windows1252"], ["windows1252", "windows1252"], ["cp1252", "windows1252"],
  ["ascii", "ascii"], ["us-ascii", "ascii"],
]);

/** The known encoding id for a setting value or alias, or `null`. @param {unknown} value */
export function knownEncoding(value) {
  return typeof value === "string" ? ALIASES.get(value.trim().toLowerCase()) ?? null : null;
}

/** The encoding id for a setting value, or UTF-8 when it is unknown. @param {unknown} value */
export function normalizeEncoding(value) {
  return knownEncoding(value) ?? DEFAULT_ENCODING;
}

/** @param {unknown} value */
function info(value) {
  const id = normalizeEncoding(value);
  return /** @type {EncodingInfo} */ (ENCODINGS.find((item) => item.id === id));
}

/** @param {unknown} value */
export const encodingLabel = (value) => info(value).label;

/** The `iconv -f/-t` name the desktop app passes. @param {unknown} value */
export const iconvName = (value) => info(value).iconv;

/** True when the encoding needs more than a plain UTF-8 read or write. @param {unknown} value */
export const isPlainUtf8 = (value) => normalizeEncoding(value) === "utf8";

/**
 * A palette command such as `reopenEncodingIso88591` or `saveEncodingUtf8`.
 * @param {unknown} command
 * @returns {{ action: "reopen" | "save", encoding: string } | null}
 */
export function encodingCommand(command) {
  const match = typeof command === "string" ? /^(reopen|save)Encoding([A-Za-z0-9]+)$/.exec(command) : null;
  const encoding = match ? ENCODINGS.find((item) => item.id.toLowerCase() === match[2].toLowerCase()) : null;
  return match && encoding ? { action: /** @type {"reopen" | "save"} */ (match[1]), encoding: encoding.id } : null;
}

/** The command suffix of an encoding id: `iso88591` -> `Iso88591`. @param {string} id */
export const encodingCommandSuffix = (id) => id.charAt(0).toUpperCase() + id.slice(1);

/** @param {ArrayLike<number>} codes */
function stringOf(codes) {
  let text = "";
  for (let start = 0; start < codes.length; start += CHUNK) {
    text += String.fromCharCode.apply(null, /** @type {number[]} */ (Array.prototype.slice.call(codes, start, start + CHUNK)));
  }
  return text;
}

/**
 * Bytes to text. UTF-8 keeps a BOM as U+FEFF; "utf8bom" drops it.
 * @param {Uint8Array} bytes @param {unknown} encoding
 */
export function decodeBytes(bytes, encoding) {
  const id = normalizeEncoding(encoding);
  if (id === "utf8" || id === "utf8bom") {
    const bom = id === "utf8bom" && BOM.every((byte, index) => bytes[index] === byte);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes);
  }
  if (id === "windows1252") {
    return stringOf(Array.from(bytes, (byte) => (byte >= 0x80 && byte <= 0x9f ? CP1252[byte - 0x80] : byte)));
  }
  return stringOf(bytes);
}

/**
 * Text to bytes. A character the encoding cannot hold throws; it never turns into "?".
 * @param {string} text @param {unknown} encoding
 * @returns {Uint8Array}
 */
export function encodeText(text, encoding) {
  const id = normalizeEncoding(encoding);
  if (id === "utf8" || id === "utf8bom") {
    const body = new TextEncoder().encode(text);
    if (id === "utf8") {
      return body;
    }
    const out = new Uint8Array(body.length + BOM.length);
    out.set(BOM);
    out.set(body, BOM.length);
    return out;
  }
  const limit = id === "ascii" ? 0x7f : 0xff;
  /** @type {number[]} */
  const bytes = [];
  for (const char of text) {
    const point = /** @type {number} */ (char.codePointAt(0));
    const mapped = id === "windows1252" && point > 0x7f ? CP1252_BYTE.get(point) ?? (point <= 0xff && !(point >= 0x80 && point <= 0x9f) ? point : undefined) : point <= limit ? point : undefined;
    if (mapped === undefined) {
      throw new Error(`U+${point.toString(16).toUpperCase().padStart(4, "0")} cannot be saved as ${encodingLabel(id)}`);
    }
    bytes.push(mapped);
  }
  return Uint8Array.from(bytes);
}

/** The text as the UTF-8 file holds it: "utf8bom" files start with U+FEFF. @param {string} text @param {unknown} encoding */
export const withBom = (text, encoding) => (normalizeEncoding(encoding) === "utf8bom" ? `\uFEFF${text}` : text);

/** The text a read returns without the BOM of a "utf8bom" file. @param {string} text @param {unknown} encoding */
export const withoutBom = (text, encoding) => (normalizeEncoding(encoding) === "utf8bom" && text.startsWith("\uFEFF") ? text.slice(1) : text);

export const WRITE_STALE_EXIT = 3;
export const WRITE_ENCODE_EXIT = 4;

/**
 * Desktop write through iconv. Arguments: file, encoding the file is read with (iconv name), encoding to write,
 * a UTF-8 file holding the expected text ("-" when the file must not exist), a UTF-8 file holding the new text,
 * and a temp folder that the script removes. Exit 3: the file changed since it was read. Exit 4: the text does
 * not fit the encoding. The check and the rename are two steps, so a write between them is not caught.
 */
export const WRITE_SCRIPT = [
  'f=$1; from=$2; to=$3; exp=$4; new=$5; dir=$6',
  'trap \'rm -rf -- "$dir"\' EXIT',
  'if [ -e "$f" ]; then',
  '  [ "$exp" != "-" ] && iconv -f "$from" -t UTF-8 -- "$f" 2>/dev/null | cmp -s -- - "$exp" || { echo "the file changed outside Herdr since it was read" >&2; exit 3; }',
  'elif [ "$exp" != "-" ]; then echo "the file changed outside Herdr since it was read" >&2; exit 3; fi',
  'tmp="$f.herdr-$$.tmp"',
  '[ -e "$f" ] && { cp -p -- "$f" "$tmp" || exit 5; }',
  'iconv -f UTF-8 -t "$to" -- "$new" > "$tmp" || { rm -f -- "$tmp"; exit 4; }',
  'mv -- "$tmp" "$f"',
].join("\n");
