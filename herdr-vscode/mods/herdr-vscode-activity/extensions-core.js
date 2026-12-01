// Activity-bar extensions: any mod folder may ship herdr-vscode-extension.json (see docs/extensions.md).
// Pure: manifest checks, the merge with the built-in views, badges, and the layout edit.
export const MANIFEST_FILE = "herdr-vscode-extension.json";
// The name extensions used before the rename; still read when the new one is missing.
export const LEGACY_MANIFEST_FILE = "vx-extension.json";
export const VIEW_PREFIX = "ext-";
const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SAFE_MOD = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
const BADGE_MAX = 999;

/** @param {unknown} value @returns {boolean} */
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** @param {unknown} value @returns {string | null} */
const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

// { manifest } or { error } for the herdr-vscode-extension.json text found in mods/<folder>/.
/** @param {string} source @param {string} folder @returns {{ error?: string, manifest?: any }} */
export function parseManifest(source, folder) {
  /** @type {any} */
  let raw = null;
  try {
    raw = JSON.parse(source);
  } catch (error) {
    return { error: `${folder}/${MANIFEST_FILE}: ${/** @type {Error} */ (error).message}` };
  }
  if (!isObject(raw)) {
    return { error: `${folder}/${MANIFEST_FILE}: not an object` };
  }
  const id = text(raw.id);
  if (!id || !SAFE_ID.test(id)) {
    return { error: `${folder}/${MANIFEST_FILE}: "id" must be letters, digits, - or _` };
  }
  const mod = text(raw.view?.mod) ?? folder;
  if (!SAFE_MOD.test(mod)) {
    return { error: `${folder}/${MANIFEST_FILE}: "view.mod" is not a mod name` };
  }
  const name = text(raw.name) ?? id;
  return {
    manifest: {
      id,
      name,
      title: text(raw.title) ?? name,
      icon: text(raw.icon) ?? `mods/${folder}/icon.svg`,
      view: { mod, props: isObject(raw.view?.props) ? raw.view.props : {} },
      badge: text(raw.badge),
      description: text(raw.description),
      publisher: text(raw.publisher),
      homepage: text(raw.homepage),
      recommended: raw.recommended === true,
      folder,
    },
  };
}

// The built-in views, then one per extension (sorted by id; an id already taken is skipped).
/** @param {any[]} builtins @param {any[]} manifests @returns {any[]} */
export function mergeViews(builtins, manifests) {
  const taken = new Set(builtins.map((view) => view.id));
  const extensions = [];
  for (const manifest of [...manifests].sort((left, right) => left.id.localeCompare(right.id))) {
    const id = `${VIEW_PREFIX}${manifest.id}`;
    if (taken.has(id)) {
      continue;
    }
    taken.add(id);
    extensions.push({ id, icon: manifest.icon, title: manifest.title, name: manifest.name, extension: manifest });
  }
  return [...builtins, ...extensions];
}

// A shared() value as a badge: a non-empty string, or a positive number (capped at 999+).
/** @param {unknown} value @returns {string | null} */
export function badgeText(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    return value > BADGE_MAX ? `${BADGE_MAX}+` : String(Math.floor(value));
  }
  return text(value);
}

/** @param {any} view */
export function stackChild(view) {
  return { id: view.id, type: "block", content: { mod: view.extension.view.mod, props: view.extension.view.props } };
}

// A copy of `tree` whose stack `stackId` has `child` (added, or its content brought up to date),
// or null when nothing needs to change or there is no such stack.
/** @param {any} tree @param {string} stackId @param {any} child @returns {any} */
export function withStackChild(tree, stackId, child) {
  let changed = false;
  /** @param {any} node @returns {any} */
  const walk = (node) => {
    if (node.id === stackId && Array.isArray(node.children)) {
      const at = node.children.findIndex((/** @type {any} */ candidate) => candidate.id === child.id);
      if (at === -1) {
        changed = true;
        return { ...node, children: [...node.children, child] };
      }
      if (JSON.stringify(node.children[at].content) === JSON.stringify(child.content)) {
        return node;
      }
      changed = true;
      return { ...node, children: node.children.map((/** @type {any} */ candidate, /** @type {number} */ index) => (index === at ? { ...candidate, content: child.content } : candidate)) };
    }
    return Array.isArray(node.children) ? { ...node, children: node.children.map(walk) } : node;
  };
  const next = walk(tree);
  return changed ? next : null;
}

/** @param {any[]} manifests @param {unknown} installed @returns {any[]} */
export function recommendedExtensions(manifests, installed) {
  const installedIds = new Set(Array.isArray(installed) ? installed.map(String) : []);
  return manifests.filter((manifest) => manifest.recommended === true && !installedIds.has(manifest.id));
}

/** @param {any[]} manifests @param {string} id @returns {any} */
export const extensionById = (manifests, id) => manifests.find((manifest) => manifest.id === id) ?? null;

/** @param {unknown} ids @param {unknown} split @returns {string[][]} */
export function bisectExtensions(ids, split = 0) {
  const values = Array.isArray(ids) ? [...new Set(ids.map(String).filter(Boolean))] : [];
  if (values.length < 2) {
    return values.length ? [values] : [];
  }
  const middle = Math.max(0, Math.min(values.length - 1, Number(split) || Math.ceil(values.length / 2)));
  return [values.slice(0, middle), values.slice(middle)].filter((group) => group.length > 0);
}
