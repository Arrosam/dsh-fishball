/**
 * Shared steps of the procedure rows (procedure-library.test.mjs, procedure-flow.test.mjs; TBP3 in ./constants.mjs):
 * procedure bodies as test data, the library and step tools, a task's step views by name, staffing a step with a new
 * session and the oracle checks the rows reuse. Every expected value comes from ./constants.mjs (the requirements),
 * never from the implementation.
 */
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, BLOCKED_REASON, FIXTURE, PROCEDURE, SEND_BACK, STATUS, STORE, TARGET, TOOL, WAIT } from './constants.mjs'
import { worker } from './cases.mjs'
import { json } from './world.mjs'

const { action } = PROCEDURE

// ---------------------------------------------------------------- test data
/** One step; the empty instruction is its lower bound (Q9). */
export const stepOf = (name, { review = false, instruction = '' } = {}) => ({ name, instruction, review })
/** A review step (§2.1: it ends in the owner-review loop). */
export const reviewStep = (name) => stepOf(name, { review: true })
/** Stages from a spec: one array per stage, each item a step name or a step. */
export const stagesOf = (spec) => spec.map((steps) => ({ steps: steps.map((s) => (typeof s === 'string' ? stepOf(s) : s)) }))
/** A procedure body {name, stages} with a unique name. */
export const bodyOf = (label, spec) => ({ name: FIXTURE.name(label), stages: stagesOf(spec) })
/** Test data: a well-formed procedure ID no board holds. */
export const MISSING_PROCEDURE = 'pr_00000000-0000-4000-8000-0000000000ff'

// ---------------------------------------------------------------- the library (taskboard_procedure, owner route)
export const procedureTool = (tb, args) => tb.tool(TOOL.procedure, args)
export const procedureRoute = (tb, body) => tb.post(PROCEDURE.route, body)
/** Creates a library procedure (global, or owned by `projectId`); answers the result's procedure. */
export async function createProcedure(tb, body, projectId) {
  return (await tb.ok(TOOL.procedure, { action: action.create, ...body, ...(projectId === undefined ? {} : { project_id: projectId }) })).procedure
}
/** The list action's procedures (all, or those available to the Project `project`). */
export async function listed(tb, project) {
  return (await tb.ok(TOOL.procedure, { action: action.list, ...(project === undefined ? {} : { project }) })).procedures
}
export const idsOf = (list) => list.map((p) => p.id)

// ---------------------------------------------------------------- a task's procedure
/** A todo task following `procedure` (an ID or an inline body) in `project` (omitted: Default); answers its id. */
export const procedureTask = (tb, label, procedure, project) => tb.addOne(FIXTURE.title(label), { procedure }, project)
/** The task's step views by name (a row's step names are unique). */
export const stepsOf = (task) => Object.fromEntries((task?.procedure?.stages ?? []).flatMap((s) => s.steps).map((s) => [s.name, s]))
export const stepIdOf = (task, name) => stepsOf(task)[name]?.id
/** Asserts the named steps' states (the others are not checked). */
export function assertStates(task, expected, why = 'step states') {
  const views = stepsOf(task)
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((n) => [n, views[n]?.state])), expected, why + ': ' + json(task?.procedure))
}
/** §2.3: the step gate; §2.2: a step waiting on the owner. */
export const gated = (t) => t?.status === STATUS.blocked && t.blockedReason === BLOCKED_REASON.nextStep
export const inStepReview = (t) => t?.status === STATUS.blocked && t.blockedReason === BLOCKED_REASON.stepReview

// ---------------------------------------------------------------- steps and their sessions
/** A new session on target a (`summary` as worker), attached to step `name`; answers {s, bindingId, out}. */
export async function staff(tb, id, name, summary = {}) {
  const s = await worker(tb, summary)
  const out = await tb.ok(TOOL.attach, { taskId: id, sessionId: s, target: TARGET.a.targetId, stepId: stepIdOf(await tb.task(id), name) })
  return { s, bindingId: out.bindingId, out }
}
/** taskboard_step `act` on step `name` of task `id` (`extra` adds members); answers the tool's value. */
export async function stepAct(tb, id, name, act, extra = {}) {
  return tb.tool(TOOL.step, { taskId: id, stepId: stepIdOf(await tb.task(id), name), action: act, ...extra })
}
export async function stepOk(tb, id, name, act, extra) {
  const out = await stepAct(tb, id, name, act, extra)
  assert.equal(out?.ok, true, 'taskboard_step ' + act + ' ' + name + ' succeeds: ' + json(out))
  return out
}
/** Staffs step `name` with a new idle session and records it done (`extra`: e.g. a review payload). */
export async function finish(tb, id, name, extra) {
  const staffed = await staff(tb, id, name)
  return { ...staffed, done: await stepOk(tb, id, name, PROCEDURE.step.done, extra) }
}
/** §2.2 3: a review step's payload (the existing review fields). */
export const STEP_REVIEW = Object.freeze({ review: AUTHORED.review })
/** Staffs review step `name` and files its review; answers {s, bindingId, task, recordId}. */
export async function inReview(tb, id, name) {
  const staffed = await staff(tb, id, name)
  await stepOk(tb, id, name, PROCEDURE.step.done, STEP_REVIEW)
  const task = await tb.task(id)
  const recordId = stepsOf(task)[name]?.review_record?.id
  assert.ok(recordId, 'precondition: the step carries its review record: ' + json(task.procedure))
  return { ...staffed, task, recordId }
}

// ---------------------------------------------------------------- the waiting panel, the stored board, wakes
/** Q8: the task's row in the Waiting-for-you provider (the task review row reused), or undefined. */
export const waitingRow = async (tb, taskId) => (await tb.call('coreWaitingRows', { source: SEND_BACK.source })).find((r) => r.taskId === taskId)
/** Q11: waits until the stored binding has ended and answers it (C §2 Binding; harness timing). */
export async function endedBinding(tb, bindingId) {
  let found
  const ok = await until(async () => {
    const raw = await tb.call('storageUnit', { domain: STORE.domain })
    found = raw === null ? undefined : JSON.parse(raw).global?.bindings?.find((b) => b.bindingId === bindingId)
    return Boolean(found?.endedAt)
  }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, 'the stored binding ended: ' + json(found))
  return found
}
/** The wake notices naming `id` since `mark`. */
export const wakesOf = async (tb, id, mark) => (await tb.noticesOf(id, mark)).filter((n) => n.wake === true)
