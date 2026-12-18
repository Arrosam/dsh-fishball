/**
 * L00 world ops (child side of ../l00-closing-admission.test.mjs): the C07 ops (../c07/ext.mjs: the S04 stand-in
 * taskSessions, the fake core's recorded calls and its switches) plus a read-only look at the board's task port as
 * the board itself answers Q04/L00: taskStanding(taskId). Harness only; nothing of the admission is faked.
 */
import { ops as c07Ops } from '../c07/ext.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'

export const ops = (input) => ({
  ...c07Ops(input),
  /** The board port's taskStanding(taskId) now, or null. */
  l00Standing({ taskId }) {
    const port = s04State().port
    return port?.taskStanding?.(taskId) ?? null
  },
  /** L00: every fake taskSessions.withdrawInput / restoreInput call recorded since `from`. */
  l00InputCalls({ from = 0 } = {}) { return (s04State().inputCalls ?? []).slice(from) },
  l00InputClear() { s04State().inputCalls = []; return true },
})