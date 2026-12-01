import { test } from "node:test";
import assert from "node:assert/strict";
import { noteState, addNote, clearNotes, markRead, toggleDnd, MAX_NOTIFICATIONS, startTask, endTask, runningTasks, progressText, PROGRESS_MAX_AGE_MS } from "../shared/notify-core.js";

test("addNote keeps newest first, caps the list, counts unread", () => {
  let state = noteState(null);
  for (let i = 0; i < MAX_NOTIFICATIONS + 5; i++) {
    state = addNote(state, { title: `n${i}`, at: i }).state;
  }
  assert.equal(state.list.length, MAX_NOTIFICATIONS);
  assert.equal(state.list[0].title, `n${MAX_NOTIFICATIONS + 4}`);
  assert.equal(state.unread, MAX_NOTIFICATIONS + 5);
  assert.equal(markRead(state).unread, 0);
  assert.deepEqual(clearNotes(state).list, []);
});

test("Do Not Disturb hides toasts except errors, but keeps them in the list", () => {
  const dnd = toggleDnd(null);
  assert.equal(dnd.dnd, true);
  const info = addNote(dnd, { title: "saved", level: "info", at: 1 });
  assert.equal(info.show, false);
  assert.equal(info.state.list.length, 1);
  assert.equal(addNote(dnd, { title: "failed", level: "error", at: 2 }).show, true);
  assert.equal(addNote(null, { title: "x", at: 3 }).show, true);
});

test("NT-04 progress: start, end, oldest first, stale dropped, status text", () => {
  let state = startTask(null, "a", { label: "Pushing…", at: 100 });
  state = startTask(state, "b", { label: "Fetching…", at: 50 });
  assert.deepEqual(runningTasks(state, 200).map((task) => task.label), ["Fetching…", "Pushing…"]);
  assert.equal(progressText(runningTasks(state, 200)), "Fetching… (+1)");
  state = endTask(state, "b");
  assert.equal(progressText(runningTasks(state, 200)), "Pushing…");
  assert.deepEqual(runningTasks(state, 100 + PROGRESS_MAX_AGE_MS), [], "a task that never ended times out");
  assert.equal(progressText([]), "");
  assert.deepEqual(endTask(undefined, "x"), {});
});
