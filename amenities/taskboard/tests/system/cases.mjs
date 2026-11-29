/**
 * Shared helpers of the system rows: one case = one fresh set of tasks on the shared world, retired
 * afterwards (harness only), and the oracle checks every row reuses. Each expected value comes from
 * ./constants.mjs (the requirements), never from the implementation.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CODE, FIXTURE, SUMMARY, TARGET, WAIT } from './constants.mjs'
import { json } from './world.mjs'

/** One system case on the file's shared world; the board is retired afterwards. */
export function row(world, id, part, title, fn) {
  caseTest(id, part, title, { timeout: WAIT.testMs }, async () => {
    const tb = await world()
    try { await fn(tb) } finally { await tb.retire() }
  })
}

/** C §3.1: a refusal {ok: false, code, taskId, from, to, allowed, hint}. */
export function refused(out, code, { taskId, from, to } = {}) {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  assert.equal(out.code, code, 'code: ' + json(out))
  if (taskId !== undefined) assert.equal(out.taskId, taskId)
  if (from !== undefined) assert.equal(out.from, from)
  if (to !== undefined) assert.equal(out.to, to)
  if ([CODE.startViaAttach, CODE.inProgressViaRunning, CODE.stillRunning, CODE.stateUnknown, CODE.notAllowed].includes(code)) {
    assert.ok(Array.isArray(out.allowed), 'allowed: ' + json(out))
    assert.equal(typeof out.hint, 'string', 'hint: ' + json(out))
  }
}

/**
 * One sessions_list summary: `running`, and `runningSubagents` only when given (undefined = a
 * connector without the field, as every row before RUN).
 */
function summaryOf(base, running, runningSubagents) {
  const { [SUMMARY.subagents]: _dropped, ...rest } = base
  return { ...rest, [SUMMARY.running]: running, ...(runningSubagents === undefined ? {} : { [SUMMARY.subagents]: runningSubagents }) }
}
/** A managed remote session on target a (test data), listed by the fake connector. */
export async function worker(tb, { running = false, runningSubagents, target = TARGET.a, title = FIXTURE.remoteTitle } = {}) {
  const sessionId = FIXTURE.remoteSession()
  const others = (tb.listed ??= new Map()).get(target.targetId) ?? []
  const listed = [...others, summaryOf({ sessionId, title }, running, runningSubagents)]
  tb.listed.set(target.targetId, listed)
  await tb.sessions(target, listed)
  return sessionId
}
/** Sets one listed session's running flag and runningSubagents (undefined: no field), or removes it (`gone`). */
export async function setWorker(tb, sessionId, { running, runningSubagents, gone = false, target = TARGET.a } = {}) {
  const listed = (tb.listed.get(target.targetId) ?? []).filter((s) => !(gone && s.sessionId === sessionId)).map((s) => (s.sessionId === sessionId ? summaryOf(s, running, runningSubagents) : s))
  tb.listed.set(target.targetId, listed)
  await tb.sessions(target, listed)
}
/** The task's active session entry for `sessionId`, or undefined. */
export const sessionOf = (task, sessionId) => (task?.sessions ?? []).find((s) => s.sessionId === sessionId)
