// The web Search view's options, read from and saved to the search.* settings. Defaults come from
// shared/settings-schema.js, the same list the app's Search view reads.
import { SETTINGS } from "./settings-schema.js";

export const SEARCH_TOGGLES = Object.freeze(["caseSensitive", "word", "regex", "ignoreFiles"]);

/** @param {string} key @returns {unknown} */
const schemaDefault = (key) => SETTINGS.find((spec) => spec.section === "search" && spec.key === key)?.default;

// get(section, key, fallback) reads a setting. The result is the options the view draws and passes
// to the search. exclude is the search.exclude glob map, not the Files to exclude text.
/** @param {(section: string, key: string, fallback: unknown) => unknown} get */
export function searchOptionsFrom(get) {
  const flag = (key) => get("search", key, schemaDefault(key)) === true;
  const exclude = get("search", "exclude", schemaDefault("exclude"));
  return {
    caseSensitive: flag("caseSensitive"),
    word: flag("word"),
    regex: flag("regex"),
    ignoreFiles: flag("ignoreFiles"),
    exclude: exclude && typeof exclude === "object" && !Array.isArray(exclude) ? exclude : {},
  };
}

// Returns a copy with one boolean option flipped. Other keys are kept as they are.
/** @param {{caseSensitive: boolean, word: boolean, regex: boolean, ignoreFiles: boolean, exclude: object}} options @param {string} name */
export function toggleOption(options, name) {
  if (!SEARCH_TOGGLES.includes(name)) throw new TypeError(`not a search toggle: ${name}`);
  return { ...options, [name]: !options[/** @type {keyof typeof options} */ (name)] };
}
