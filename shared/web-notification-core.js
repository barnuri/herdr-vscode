// The host's notifications (save, rename, delete, copy, errors) and what the shell does with them:
// a small queue with a deadline and a repeat count. Pure, so the queue is tested without a DOM.

export const NOTIFICATION_TTL_MS = 6000;
export const NOTIFICATION_MAX = 4;

const LEVELS = new Set(["info", "success", "warning", "error"]);

/** @param {any} note @returns {"info" | "success" | "warning" | "error"} */
export function notificationLevel(note) {
  return LEVELS.has(note?.level) ? note.level : "info";
}

/** The one line a toast shows: title, then body, each present as it exists. @param {any} note */
export function notificationText(note) {
  return [note?.title, note?.body].map((part) => String(part ?? "").trim()).filter(Boolean).join(": ");
}

let sequence = 0;

/** @typedef {{ id: string, title: string, body: string, text: string, level: string, expiresAt: number, count: number }} Toast */

/**
 * Adds a note to the stack. An empty note is ignored, and a note already showing counts up instead
 * of stacking a second copy: the same "File saved" ten times is one toast with a count.
 * @param {Toast[]} list
 * @param {any} note
 * @param {number} now
 * @returns {Toast[]}
 */
export function addNotification(list, note, now) {
  const text = notificationText(note);
  if (!text) {
    return list;
  }
  const expiresAt = now + NOTIFICATION_TTL_MS;
  const shown = list.find((entry) => entry.text === text);
  if (shown) {
    return list.map((entry) => (entry === shown ? { ...entry, expiresAt, count: entry.count + 1 } : entry));
  }
  const title = String(note?.title ?? "").trim();
  const body = String(note?.body ?? "").trim();
  const entry = { id: typeof note?.id === "string" && note.id ? note.id : `toast-${++sequence}`, title, body, text, level: notificationLevel(note), expiresAt, count: 1 };
  return [...list, entry].slice(-NOTIFICATION_MAX);
}

/** @param {Toast[]} list @param {string} id @returns {Toast[]} */
export function dismissNotification(list, id) {
  return list.filter((entry) => entry.id !== id);
}

/** @param {Toast[]} list @param {number} now @returns {Toast[]} */
export function visibleNotifications(list, now) {
  return list.filter((entry) => entry.expiresAt > now);
}
