// A change never runs on one click: the mod reopens itself as a dialog with props { confirm: spec }
// and runs the action from there, since closing a copy first could drop the exec in flight.
import { openOverlay, closeOverlay, exec, notify, props, run } from "herdr";
import { markHidden } from "./hidden.js";
import { bump } from "./ws.js";
import { logInfo, logError } from "./log.js";

const DIALOG_WIDTH = 440;
const DIALOG_HEIGHT = 150;
const DIALOG_DETAIL_HEIGHT = 196;
const STEP_ROW_HEIGHT = 26;
const ACTION_TIMEOUT_MS = 120000;
const SUCCESS_TOAST_MS = 3000;
const ERROR_TOAST_MS = 8000;
const ERROR_TAIL_CHARS = 600;

/**
 * @typedef {{ cmd?: string, command?: string, args?: any, cwd?: string, hide?: string }} Step
 * @typedef {{ steps?: Step[], doing?: string, done?: string, cwd?: string, on?: string, timeout?: number, root?: string, toast?: Record<string, any> } & Step} Action
 * @typedef {{ code: number, stdout: string, stderr: string }} StepResult
 */

/**
 * @param {string} mod
 * @param {{ action: Action, detail?: string }} spec
 */
export function askConfirm(mod, spec) {
  const extraSteps = Math.max(0, (spec.action.steps?.length ?? 1) - 1);
  const height = (spec.detail ? DIALOG_DETAIL_HEIGHT : DIALOG_HEIGHT) + extraSteps * STEP_ROW_HEIGHT;
  openOverlay({ mod, kind: "dialog", width: DIALOG_WIDTH, height, props: { confirm: spec } });
}

const LOG_MOD = "actions";

// A step is a program ({ cmd, args }) or a Herdr command ({ command, args }).
/**
 * @param {Step} step
 * @returns {StepResult}
 */
function runHerdrCommand(step) {
  try {
    run(step.command, step.args ?? {});
    return { code: 0, stdout: "", stderr: "" };
  } catch (error) {
    return { code: -1, stdout: "", stderr: String(/** @type {any} */ (error)?.message ?? error) };
  }
}

/**
 * @param {Action} action
 * @param {Step} step
 * @returns {Promise<StepResult>}
 */
function runStep(action, step) {
  if (step.hide) {
    markHidden([step.hide]);
  }
  if (step.command) {
    return Promise.resolve(runHerdrCommand(step));
  }
  return exec(step.cmd, step.args, { cwd: step.cwd ?? action.cwd, on: action.on ?? null, timeout: action.timeout ?? ACTION_TIMEOUT_MS })
    .catch((/** @type {any} */ error) => ({ code: -1, stdout: "", stderr: String(error?.message ?? error) }));
}

/** @param {Step} step */
function describeStep(step) {
  return step.command ? `${step.command} ${JSON.stringify(step.args ?? {})}` : [step.cmd, ...(step.args ?? [])].join(" ");
}

/**
 * @param {Action & { done?: string }} action
 * @param {StepResult} result
 */
function notifyResult(action, result) {
  const text = (result.stderr || result.stdout || "").trim();
  if (result.code === 0) {
    notify({ title: action.done ?? "Done", body: text.split("\n").pop() || undefined, level: "success", timeout: SUCCESS_TOAST_MS, ...action.toast });
    return;
  }
  notify({ title: `${action.doing ?? "It"} failed`, body: text.slice(-ERROR_TAIL_CHARS) || `exit ${result.code}`, level: "error", timeout: ERROR_TOAST_MS });
}

/** @param {Action} action */
export async function runAction(action) {
  let result = null;
  for (const step of action.steps ?? [action]) {
    result = await runStep(action, step);
    if (result.code !== 0) {
      await logError(LOG_MOD, `${action.doing ?? "action"} failed: ${describeStep(step)}`, { code: result.code, stderr: result.stderr, stdout: result.stdout });
      break;
    }
    await logInfo(LOG_MOD, `${action.doing ?? "action"}: ${describeStep(step)}`);
  }
  notifyResult(action, result);
  if (action.root !== undefined) {
    bump(action.root);
  }
  return result;
}

/** @type {any} */
export const confirmMethods = {
  isConfirm() {
    return Boolean(this.confirmSpec);
  },
  /** @param {any} cx host context */
  async confirmYes(cx) {
    if (this.confirmBusy) {
      return;
    }
    this.confirmBusy = true;
    cx.notify();
    try {
      await runAction(this.confirmSpec.action);
    } finally {
      closeOverlay(props()?.overlay ?? this.confirmOverlay);
    }
  },
  confirmNo() {
    closeOverlay(props()?.overlay ?? this.confirmOverlay);
  },
};
