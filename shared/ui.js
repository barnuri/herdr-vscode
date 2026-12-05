// The herdr-vscode look: Herdr's own sizes and colours as small components. Values in, callbacks out.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, settings } from "herdr";
import { iconFor, isLight } from "./icons-core.js";
import { getSetting } from "./settings.js";

export const TEXT = { tiny: 10, caption: 11, small: 12, body: 13, title: 14 };
export const SPIN_MS = 900;
/** @param {string} name */
export const UI = (name) => `mods/herdr-vscode-icons/ui/${name}.svg`;
const DEFAULT_CODE_FONT = "JetBrains Mono";
const DEFAULT_CODE_SIZE = 14;
const DEFAULT_LINE_HEIGHT = 1.55;
const MIN_LINE_HEIGHT = 1;
const MAX_LINE_HEIGHT = 3;
const DEFAULT_TAB_SIZE = 4;
const MAX_TAB_SIZE = 8;
const DEFAULT_TINT_ALPHA = "26";
const HEX_COLOR = /^#[0-9a-f]{6}/i;
const HEX_RGB_LENGTH = 7;
const ICON_SIZE = 14;
const BUTTON_ICON_SIZE = 13;
const ICON_BUTTON_SIZE = 24;
const HEADER_HEIGHT = 40;
const BUTTON_HEIGHT = 30;
const SECTION_HEAD_HEIGHT = 26;
const DOT_SIZE = 7;
const HOVER_OPACITY = 0.88;
const HIDDEN_CONFIRM_ARGS = /^(core|diff)\./;

// Code views follow settings.json "editor" (imported from VS Code), else Herdr's font.
/** @typedef {import('./settings-core.js').SettingsContext|null} CodeContext */
/** @param {CodeContext} [context] */
export const codeFont = (context) => getSetting("editor", "fontFamily", "", context) || settings().font_family || DEFAULT_CODE_FONT;
/** @param {CodeContext} [context] */
export const codeSize = (context) => Number(getSetting("editor", "fontSize", 0, context)) || Number(settings().font_size) || DEFAULT_CODE_SIZE;
/** @param {CodeContext} [context] */
export const codeLineHeight = (context) => Math.min(MAX_LINE_HEIGHT, Math.max(MIN_LINE_HEIGHT, Number(getSetting("editor", "lineHeight", DEFAULT_LINE_HEIGHT, context)) || DEFAULT_LINE_HEIGHT));
/** @param {CodeContext} [context] */
export const tabSpaces = (context) => " ".repeat(Math.min(MAX_TAB_SIZE, Math.max(1, Number(getSetting("editor", "tabSize", DEFAULT_TAB_SIZE, context)) || DEFAULT_TAB_SIZE)));
/** @param {CodeContext} [context] */
export const codeWrap = (context) => getSetting("editor", "wordWrap", false, context) === true;
/**
 * @param {string} color
 * @param {string} [alpha]
 */
export const tint = (color, alpha = DEFAULT_TINT_ALPHA) => (HEX_COLOR.test(color ?? "") ? `${color.slice(0, HEX_RGB_LENGTH)}${alpha}` : color);

/**
 * @param {string} name
 * @param {number} [size]
 */
export const Icon = (name, size = ICON_SIZE) => svg(UI(name)).size(size).flex_none();

// A herdr-vscode-icons name ("files"), or an svg path inside the app home ("mods/<mod>/icon.svg").
/**
 * @param {string} icon
 * @param {number} [size]
 */
export const IconAt = (icon, size = ICON_SIZE) => (icon.includes("/") ? svg(icon).size(size).flex_none() : Icon(icon, size));

// A workspace root, as vscode-icons draws one in VS Code.
export const RootIcon = (open = false, size = ICON_SIZE) => image(`mods/herdr-vscode-icons/icons/root_folder${open ? "_open" : ""}.svg`).size(size).flex_none();

// The plain icon when herdr-vscode-icons' table isn't loaded.
/**
 * @param {any} table
 * @param {string} path
 * @param {{ dir?: boolean, open?: boolean, size?: number, color?: string }} [options]
 */
export function FileIcon(table, path, { dir = false, open = false, size = ICON_SIZE, color } = {}) {
  const t = theme();
  const picture = iconFor(table, path, { dir, open, light: isLight(t.background) });
  return picture ? image(picture).size(size).flex_none() : Icon(dir ? "folder" : "file", size).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (color ?? t.muted)));
}

/** @param {string} id */
export function Panel(id) {
  const t = theme();
  return v_flex().id(id).size_full().min_w(0).min_h(0).overflow_hidden().bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.background))).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.foreground))).text_size(TEXT.body);
}

/**
 * The root element of a view, announced as a named region. `box` sets the layout (`v_flex` by default).
 * @param {string} id
 * @param {string} label
 * @param {string} [role]
 * @param {() => any} [box]
 */
export function viewRoot(id, label, role = "region", box = v_flex) {
  return box().id(id).role(/** @type {any} */ (role)).accessibility_label(label);
}

export function Header() {
  const t = theme();
  return h_flex().h(HEADER_HEIGHT).flex_none().px(12).gap(6).items_center().border_b(1).border_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.border)));
}

/**
 * @param {unknown} text
 * @param {string} [color]
 */
export function Badge(text, color) {
  const t = theme();
  return div().flex_none().px(5).py(1).rounded(4).border_1().border_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.border))).text_size(TEXT.tiny).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (color ?? t.muted))).child(String(text));
}

/**
 * @param {{ id: string, icon: string, label: string, onClick: (cx: any, event: any) => void, spinning?: boolean, active?: boolean, size?: number, disabled?: boolean }} options
 */
export function IconButton({ id, icon, label, onClick, spinning = false, active = false, size = ICON_BUTTON_SIZE, disabled = false }) {
  const t = theme();
  return div()
    .id(id).size(size).flex_none().flex().items_center().justify_center().rounded(6)
    .text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (active ? t.foreground : t.dim)))
    .when(active, (/** @type {any} */ el) => el.bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.selected))))
    .accessibility_label(label).tooltip(label)
    .when(!disabled, (/** @type {any} */ el) =>
      el.cursor_pointer().hover((/** @type {any} */ style) => style.bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.hover))).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.foreground))))
        .on_mouse_down("left", (/** @type {any} */ _event, /** @type {any} */ cx) => cx.stop_propagation())
        .on_click((/** @type {any} */ event, /** @type {any} */ cx) => {
          cx.stop_propagation();
          onClick(cx, event);
        }))
    .child(spinning ? Icon("spinner", ICON_SIZE).spin(SPIN_MS) : Icon(icon, ICON_SIZE));
}

/**
 * @param {any} t theme
 * @param {boolean} solid
 * @param {boolean} disabled
 */
function buttonTextColor(t, solid, disabled) {
  if (solid) {
    return t.solid_foreground ?? t.background;
  }
  return disabled ? t.dim : t.foreground;
}

/**
 * @param {{ id: string, label: string, onClick: (cx: any) => void, primary?: boolean, danger?: boolean, disabled?: boolean, icon?: string }} options
 */
export function Button({ id, label, onClick, primary = false, danger = false, disabled = false, icon }) {
  const t = theme();
  const solid = (primary || danger) && !disabled;
  const fill = danger ? t.ansi1 : t.solid;
  return h_flex()
    .id(id).h(BUTTON_HEIGHT).flex_none().px(14).gap(6).items_center().justify_center().rounded(8).text_size(TEXT.small)
    .bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (solid ? fill : t.raised))).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (buttonTextColor(t, solid, disabled))) )
    .border_1().border_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (solid ? fill : t.border)))
    .when(!disabled, (/** @type {any} */ el) => el.cursor_pointer().hover((/** @type {any} */ style) => (solid ? style.opacity(HOVER_OPACITY) : style.bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.hover))))).on_click((/** @type {any} */ _event, /** @type {any} */ cx) => onClick(cx)))
    .when(Boolean(icon), (/** @type {any} */ el) => el.child(Icon(icon, BUTTON_ICON_SIZE)))
    .child(label);
}

/**
 * @param {string} text
 * @param {boolean} [error]
 */
export function Message(text, error = false) {
  const t = theme();
  return div().flex_none().px(12).py(8).text_size(TEXT.small).whitespace_normal().text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (error ? t.ansi1 : t.dim))).child(text);
}

/**
 * @param {string} label
 * @param {unknown} [count]
 * @param {unknown} [right]
 */
export function SectionHead(label, count, right) {
  const t = theme();
  return h_flex().h(SECTION_HEAD_HEIGHT).flex_none().px(12).gap(6).items_center().text_size(TEXT.caption).font_medium().text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.muted)))
    .child(div().child(label.toUpperCase()))
    .when(count !== undefined && count !== null, (/** @type {any} */ el) => el.child(Badge(count)))
    .child(div().flex_1())
    .when(Boolean(right), (/** @type {any} */ el) => el.child(right));
}

/**
 * @param {string} color
 * @param {number} [size]
 */
export const Dot = (color, size = DOT_SIZE) => div().size(size).flex_none().rounded(size / 2).bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (color)));

// A git letter's colour: green new, red gone or conflict, yellow edited.
/**
 * @param {string} [mark]
 * @param {any} [t] theme
 */
export function markColor(mark, t = theme()) {
  if (!mark) {
    return null;
  }
  if (mark === "A" || mark === "?") {
    return t.ansi2;
  }
  if (mark === "D" || mark === "U") {
    return t.ansi1;
  }
  return t.ansi3;
}

/**
 * @param {string} kind
 * @param {any} [t] theme
 */
export function stateLook(kind, t = theme()) {
  /** @type {Record<string, { color: any, glyph: string }>} */
  const looks = {
    success: { color: t.ansi2, glyph: "✓" },
    failure: { color: t.ansi1, glyph: "✕" },
    running: { color: t.ansi4, glyph: "●" },
    queued: { color: t.dim, glyph: "○" },
    manual: { color: t.ansi5, glyph: "▸" },
    canceled: { color: t.dim, glyph: "–" },
    skipped: { color: t.dim, glyph: "–" },
    warning: { color: t.ansi3, glyph: "!" },
  };
  return looks[kind] ?? { color: t.dim, glyph: "·" };
}

/** @param {string} arg */
const isShownConfirmArg = (arg) => !String(arg).startsWith("--no-optional") && arg !== "-c" && !HIDDEN_CONFIRM_ARGS.test(arg);

/**
 * @param {any} t theme
 * @param {{ cmd?: string, command?: string, args?: any[] }} step
 */
function ConfirmStep(t, step) {
  return div().px(8).py(5).rounded(6).bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.raised))).text_size(TEXT.caption).font_family(codeFont()).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.dim))).truncate()
    .child(step.command ? step.command : [step.cmd, ...step.args.filter(isShownConfirmArg)].join(" "));
}

/**
 * @param {any} view
 * @param {{ key: string }} event
 * @param {any} cx
 */
function confirmKeyDown(view, event, cx) {
  if (event.key === "enter") {
    cx.stop_propagation();
    view.confirmYes(cx);
  }
  if (event.key === "escape") {
    cx.stop_propagation();
    view.confirmNo();
  }
}

// The confirm dialog, drawn by a copy opened with props().confirm (see actions.js).
/** @param {any} view */
export function ConfirmView(view) {
  const t = theme();
  const spec = view.confirmSpec;
  const yesLabel = view.confirmBusy ? `${spec.action.doing ?? "Working"}…` : spec.label ?? "OK";
  return v_flex()
    .id("herdr-vscode-confirm").size_full().p(18).gap(10).bg(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.popover ?? t.surface))).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.foreground)))
    .track_focus(view.confirmFocus)
    .on_key_down((/** @type {any} */ event, /** @type {any} */ cx) => confirmKeyDown(view, event, cx))
    .child(div().text_size(TEXT.title).font_semibold().child(spec.title))
    .when(Boolean(spec.detail), (/** @type {any} */ el) => el.child(div().text_size(TEXT.small).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.muted))).whitespace_normal().child(spec.detail)))
    .children((spec.action.steps ?? [spec.action]).map((/** @type {any} */ step) => ConfirmStep(t, step)))
    .child(div().flex_1())
    .child(h_flex().gap(8).justify_end()
      .child(Button({ id: "herdr-vscode-confirm-no", label: "Cancel", onClick: () => view.confirmNo(), disabled: view.confirmBusy }))
      .child(Button({ id: "herdr-vscode-confirm-yes", label: yesLabel, primary: !spec.danger, danger: Boolean(spec.danger), disabled: view.confirmBusy, onClick: (cx) => view.confirmYes(cx) })));
}
