/**
 * Shared helpers of the system rows: one case = one fresh set of tasks on the shared world, retired
 * afterwards (harness only), and the oracle checks every row reuses. Each expected value comes from
 * ./constants.mjs (the requirements), never from the implementation.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { AUTHORED, CODE, FIXTURE, STATUS, SUMMARY, TARGET, TOOL, WAIT } from './constants.mjs'
import { json } from './world.mjs'

/** One system case on the file's shared world; the board is retired afterwards. */
export function row(world, id, part, title, fn) {
  caseTest(id, part, title, { timeout: WAIT.testMs }, async () => {
    const tb = await world()
    try { await fn(tb) } finally { await tb.retire() }
  })
}

/**
 * A table inside one case: runs `fn(...input)` for each input in order; each input's first member is its label, and a
 * failure's message starts with it, so the failing input is named although the inputs share one case.
 */
export async function inputs(table, fn) {
  for (const input of table) {
    try { await fn(...input) } catch (error) { error.message = input[0] + ': ' + error.message; throw error }
  }
}

/** Supply valid evidence even when a transition intentionally exercises a state-based refusal. */
export function statusChange(id, status) {
  if (status === STATUS.blocked) return { id, status, block: AUTHORED.block }
  if (status === STATUS.awaitingReview) return { id, status, review: AUTHORED.review }
  return { id, status }
}

/** C §3.1: a refusal {ok: false, code, taskId, from, to, allowed, hint}. */
export function refused(out, code, { taskId, from, to } = {}) {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  assert.equal(out.code, code, 'code: ' + json(out))
  if (taskId !== undefined) assert.equal(out.taskId, taskId)
  if (from !== undefined) assert.equal(out.from, from)
  if (to !== undefined) assert.equal(out.to, to)
  if ([CODE.startViaAttach, CODE.inProgressViaRunning, CODE.stillRunning, CODE.stateUnknown, CODE.notAllowed, CODE.waitingForOwner].includes(code)) {
    assert.ok(Array.isArray(out.allowed), 'allowed: ' + json(out))
    assert.equal(typeof out.hint, 'string', 'hint: ' + json(out))
  }
}

/**
 * One sessions_list summary: `running`, and `runningSubagents` only when given (undefined = a
 * connector without the field, as every row before RUN).
 */
function summaryOf(base, running, runningSubagents, pendingInteraction) {
  const { [SUMMARY.subagents]: _dropped, [SUMMARY.pending]: _pending, ...rest } = base
  return {
    ...rest, [SUMMARY.running]: running,
    ...(runningSubagents === undefined ? {} : { [SUMMARY.subagents]: runningSubagents }),
    // WAIT (2026-11-30): pendingInteraction only when given (undefined = a connector without the field).
    ...(pendingInteraction === undefined ? {} : { [SUMMARY.pending]: pendingInteraction }),
  }
}
/** A managed remote session on target a (test data; a new id unless `sessionId` lists a known one again), listed by the fake connector. */
export async function worker(tb, { sessionId = FIXTURE.remoteSession(), running = false, runningSubagents, pendingInteraction, target = TARGET.a, title = FIXTURE.remoteTitle } = {}) {
  const others = (tb.listed ??= new Map()).get(target.targetId) ?? []
  const listed = [...others, summaryOf({ sessionId, title }, running, runningSubagents, pendingInteraction)]
  tb.listed.set(target.targetId, listed)
  await tb.sessions(target, listed)
  return sessionId
}
/**
 * Sets one listed session's running flag, runningSubagents and pendingInteraction (undefined: no field), or removes it
 * (`gone`). `quiet`: only a fresh read sees the change (ext.mjs coreSessionsQuiet), the host's observation comes later.
 */
export async function setWorker(tb, sessionId, { running, runningSubagents, pendingInteraction, gone = false, target = TARGET.a, quiet = false } = {}) {
  const listed = (tb.listed.get(target.targetId) ?? []).filter((s) => !(gone && s.sessionId === sessionId)).map((s) => (s.sessionId === sessionId ? summaryOf(s, running, runningSubagents, pendingInteraction) : s))
  tb.listed.set(target.targetId, listed)
  if (quiet) await tb.call('coreSessionsQuiet', { targetId: target.targetId, sessions: listed })
  else await tb.sessions(target, listed)
}
/**
 * Lists exactly `count` managed sessions on `target`: the already listed `keep` ids first, then new idle sessions (test
 * data); every other session is left out. Answers {ids, restore}: the listed ids, and a step that lists what was listed
 * before (call it in a finally, so a full page never leaks into the file's later rows).
 */
export async function listPage(tb, count, keep = [], target = TARGET.a) {
  const before = (tb.listed ??= new Map()).get(target.targetId) ?? []
  const kept = before.filter((s) => keep.includes(s.sessionId))
  const added = Array.from({ length: count - kept.length }, () => summaryOf({ sessionId: FIXTURE.remoteSession(), title: FIXTURE.remoteTitle }, false))
  const listed = [...kept, ...added]
  tb.listed.set(target.targetId, listed)
  await tb.sessions(target, listed)
  const restore = async () => { tb.listed.set(target.targetId, before); await tb.sessions(target, before) }
  return { ids: listed.map((s) => s.sessionId), restore }
}
/**
 * NTW: an in_progress task with no attachment (the only kind that wakes with no session): add, attach an idle session
 * (attach starts it, C §3.1 rule 3), detach it (status kept, rule 7). Answers its id.
 */
export async function inProgressUnattached(tb, label) {
  const id = await tb.addOne(FIXTURE.title(label))
  const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  return id
}
/**
 * PW R1 b: a blocked task whose dependency hook resolved (its prerequisite, unattended in_progress work, set done): the
 * status stays blocked with block.unlockedAt set. Answers its id.
 */
export async function unlockedBlocked(tb, label) {
  const prerequisite = await inProgressUnattached(tb, label + ' prerequisite')
  const id = await inProgressUnattached(tb, label)
  await tb.ok(TOOL.update, { id, status: STATUS.blocked, block: { reason: FIXTURE.title(label), hook: { kind: 'dependency', taskId: prerequisite } } })
  await tb.ok(TOOL.update, { id: prerequisite, status: STATUS.done })
  await tb.taskWhen(id, (t) => t.status === STATUS.blocked && Boolean(t.block?.unlockedAt), 'the done dependency unlocks the block in place')
  return id
}
/** NTW, PW: the task's status and wake.state in taskboard_read and in the board view. */
export async function assertWakeView(tb, id, status, state) {
  const view = (await tb.board()).tasks.find((t) => t.id === id)
  for (const [name, t] of [['read', await tb.task(id)], ['board', view]]) {
    assert.equal(t.status, status, name + ' status: ' + json(t.status))
    assert.equal(t.wake?.state, state, name + ' wake: ' + json(t.wake))
  }
}
/** V3: a tool's refusal {ok: false, code} naming `field` (when given). */
export function refusedWith(out, code, field) {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  assert.equal(out.code, code, 'code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, 'field: ' + json(out))
}
/** Every object key anywhere inside `value` (V3: no removed key may appear in a view). */
export function keysDeep(value, into = new Set()) {
  if (Array.isArray(value)) for (const v of value) keysDeep(v, into)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { into.add(k); keysDeep(v, into) }
  return into
}
export const sortedKeys = (value) => Object.keys(value ?? {}).sort()
/** The task's active session entry for `sessionId`, or undefined. */
export const sessionOf = (task, sessionId) => (task?.sessions ?? []).find((s) => s.sessionId === sessionId)
/** C §5: the notice from `from` that names taskId; asserts exactly `count` of them. */
export async function assertWakes(tb, taskId, from, count) {
  const found = await tb.wakesOf(taskId, from)
  assert.equal(found.length, count, count + ' wake notice(s) naming ' + taskId + ': ' + json(found.map((n) => n.text)))
  return found
}
