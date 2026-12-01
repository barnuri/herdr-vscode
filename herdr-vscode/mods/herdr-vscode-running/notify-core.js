// Notification center (NT-02, NT-03): the toasts herdr-vscode posted, newest first, and Do Not Disturb.

export const NOTIFY_KEY = "herdr-vscode.notifications";
export const MAX_NOTIFICATIONS = 50;

/** @typedef {{ title: string, body?: string, level?: string, mod?: string, at: number }} Note */
/** @typedef {{ list: Note[], dnd: boolean, unread: number }} NoteState */

/** @param {unknown} state @returns {NoteState} */
export function noteState(state) {
  const value = /** @type {any} */ (state ?? {});
  return { list: Array.isArray(value.list) ? value.list : [], dnd: Boolean(value.dnd), unread: Number(value.unread) || 0 };
}

// Adds a toast to the history; says whether to show it: Do Not Disturb hides all but errors (as VS Code).
/** @param {unknown} state @param {Note} note @returns {{ state: NoteState, show: boolean }} */
export function addNote(state, note) {
  const current = noteState(state);
  const next = { ...current, list: [note, ...current.list].slice(0, MAX_NOTIFICATIONS), unread: current.unread + 1 };
  return { state: next, show: !current.dnd || note.level === "error" };
}

/** @param {unknown} state @returns {NoteState} */
export const clearNotes = (state) => ({ ...noteState(state), list: /** @type {Note[]} */ ([]), unread: 0 });

/** @param {unknown} state */
export const markRead = (state) => ({ ...noteState(state), unread: 0 });

/** @param {unknown} state */
export const toggleDnd = (state) => ({ ...noteState(state), dnd: !noteState(state).dnd });

// Status bar progress (NT-04): long tasks running now, keyed by id -> { label, mod, at }.
export const PROGRESS_KEY = "herdr-vscode.progress";
// A task older than this is dropped, so a mod that died mid-task leaves no spinner.
export const PROGRESS_MAX_AGE_MS = 10 * 60 * 1000;

/** @typedef {{ label: string, mod?: string, at: number }} Task */

/** @param {unknown} state @param {string} id @param {Task} task @returns {Record<string, Task>} */
export const startTask = (state, id, task) => ({ .../** @type {Record<string, Task>} */ (state), [id]: task });

/** @param {unknown} state @param {string} id @returns {Record<string, Task>} */
export function endTask(state, id) {
  const { [id]: _done, ...rest } = /** @type {Record<string, Task>} */ (state ?? {});
  return rest;
}

// The running tasks, oldest first, without stale ones.
/** @param {unknown} state @param {number} now @returns {Task[]} */
export function runningTasks(state, now) {
  return Object.values(/** @type {Record<string, Task>} */ (state ?? {}))
    .filter((task) => now - task.at < PROGRESS_MAX_AGE_MS)
    .sort((a, b) => a.at - b.at);
}

// Status bar text: "Pushing…" or "Pushing… (+2)".
/** @param {Task[]} tasks */
export const progressText = (tasks) => (tasks.length ? `${tasks[0].label}${tasks.length > 1 ? ` (+${tasks.length - 1})` : ""}` : "");
