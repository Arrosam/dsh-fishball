/**
 * Shared steps of the procedure rows (TBP3 in ./constants.mjs): procedure bodies as test data, the library and step
 * tools, a task's step views by name, staffing a step with a new session and the checks the rows reuse.
 */
import assert from 'node:assert/strict'
import { AUTHORED, FIXTURE, JUDGE, PARALLEL, PROCEDURE, TARGET, TOOL, WAKE_ENTRY } from './constants.mjs'
import { worker } from './cases.mjs'
import { json } from './world.mjs'

const { action } = PROCEDURE

// ---------------------------------------------------------------- test data
/** One step; the empty instruction is its lower bound (Q9); autoJudge only when given (omitted is stored ''). */
export const stepOf = (name, { review = false, instruction = '', autoJudge } = {}) => ({ name, instruction, review, ...(autoJudge === undefined ? {} : { autoJudge }) })
/** A review step (§2.1: it ends in the owner-review loop). */
export const reviewStep = (name) => stepOf(name, { review: true })
/** Stages from a spec: one array per stage, each item a step name or a step. */
export const stagesOf = (spec) => spec.map((steps) => ({ steps: steps.map((s) => (typeof s === 'string' ? stepOf(s) : s)) }))
/** A procedure body {name, stages} with a unique name. */
export const bodyOf = (label, spec) => ({ name: FIXTURE.name(label), stages: stagesOf(spec) })
/** Test data: a well-formed procedure ID no board holds. */
export const MISSING_PROCEDURE = 'pr_00000000-0000-4000-8000-0000000000ff'

// ---------------------------------------------------------------- the library (taskboard_procedure, owner route)
/**
 * TB2a: main's taskboard_procedure modifies only Default-owned procedures; global procedures are owner-managed.
 * This legacy helper keeps the library mechanics rows on the old value shape by using the owner route for all
 * procedure mutations (its JSON body is the same {ok, revision, procedure/deleted} or refusal shape).
 */
export async function procedureTool(tb, args) {
  const r = await procedureRoute(tb, args)
  return r.json ?? { ok: false, code: 'http-' + r.status }
}
export const procedureRoute = (tb, body) => tb.post(PROCEDURE.route, body)
/** Creates a library procedure (global through the owner route, or owned by `projectId` through its Project session); answers the result's procedure. */
export async function createProcedure(tb, body, projectId) {
  if (projectId === undefined) {
    const r = await procedureRoute(tb, { action: action.create, ...body })
    assert.equal(r.status, 200, 'owner global procedure create: ' + r.text)
    return r.json.procedure
  }
  return (await tb.ok(TOOL.procedure, { action: action.create, ...body, project_id: projectId })).procedure
}
/** The list action's procedures (all, or those available to the Project `project`). */
export async function listed(tb, project) {
  if (project !== undefined) return (await tb.ok(TOOL.procedure, { action: action.list, project })).procedures
  // TB2a: main's list is Default-scoped; legacy rows that ask for every procedure read the owner board view.
  return (await tb.board()).procedures
}
export const idsOf = (list) => list.map((p) => p.id)

// ---------------------------------------------------------------- a task's procedure
/**
 * A task following `procedure` (an ID or an inline body) in `project` (omitted: Default), created in_progress (v4: stage
 * 1 opens at once, its steps in_progress with no session) unless `extra.status` says otherwise; answers its id.
 */
export const procedureTask = (tb, label, procedure, project, extra = {}) => tb.addOne(FIXTURE.title(label), { procedure, ...extra }, project)
/** The task's step views by name (a row's step names are unique). */
export const stepsOf = (task) => Object.fromEntries((task?.procedure?.stages ?? []).flatMap((s) => s.steps).map((s) => [s.name, s]))
export const stepIdOf = (task, name) => stepsOf(task)[name]?.id
/** §0: a procedure view without its steps' wake views (host-derived and time-dependent: lastAt moves at any stop). */
export const withoutWakes = (procedure) => procedure && { ...procedure, stages: procedure.stages.map((s) => ({ ...s, steps: s.steps.map(({ wake: _wake, ...step }) => step) })) }
/** §0: asserts the named steps' statuses (the others are not checked). */
export function assertStatuses(task, expected, why = 'step statuses') {
  const views = stepsOf(task)
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((n) => [n, views[n]?.status])), expected, why + ': ' + json(task?.procedure))
}
/** A task (in_progress unless `extra.status`) with an inline procedure of `spec` (see stagesOf); answers its id. */
export const taskWith = (tb, label, spec, extra) => procedureTask(tb, label, bodyOf(label, spec), undefined, extra)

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

/**
 * §0: a started procedure task: the first stage's one step (its first name) staffed and done, so the task has been
 * attached and the second stage's steps are in_progress with no session (v4). `spec` as stagesOf; answers its id.
 */
export async function startedTask(tb, label, spec) {
  const id = await taskWith(tb, label, spec)
  await finish(tb, id, spec[0][0])
  return id
}

// ---------------------------------------------------------------- a wake notice's entries (§0 wakes per unit)
/** The notice's entries: each the lines from one head up to the next head (WAKE_ENTRY.entries). */
export const entriesOf = (text) => WAKE_ENTRY.entries(text)
export const entriesOfStep = (notice, stepId) => entriesOf(notice.text).filter((lines) => lines.some((l) => l.trim().startsWith(PARALLEL.stepPrefix(stepId))))
export const entriesOfTask = (notice, id) => WAKE_ENTRY.ofTask(notice.text, id)
export function assertHeading(notice, n) {
  const records = notice.items ?? [notice]
  assert.equal(records.length, n, 'one heading per task')
  for (const record of records) assert.ok(record.text.startsWith(PARALLEL.heading), 'one task per heading: ' + record.text)
}
/**
 * Step `name` of `task` (as read before the stop: the head's task status and the step's own status) has exactly one
 * entry: the head, its own sessions `sessionIds` (on target a, with the last report `task` shows), its step line (with
 * the judge suffixes of its run, autoJudge, redo note and handoff as `task` shows them), a "Why:" line and lettered
 * options naming the tools for its status (PARALLEL.optionTools; v4: an in_progress step with no session is `unstaffed`);
 * no other step or session line (no sibling).
 * The wake prompt optimization (2026-12-08) replaced the fixed instruction with Why and options and added the head's age
 * and wake count and the last report's age, so the head, session and step lines are matched by their fixed parts.
 */
export function assertStepEntry(notice, task, name, sessionIds = []) {
  const { id: stepId, status, run, autoJudge, note, handoff } = stepsOf(task)[name]
  const found = entriesOfStep(notice, stepId)
  assert.equal(found.length, 1, 'one entry for step ' + name + ': ' + notice.text)
  const [lines] = found
  assert.ok(lines[0].startsWith(WAKE_ENTRY.head(task.id, task.title, task.status)), 'the head of step ' + name + ': ' + lines[0])
  const sessions = WAKE_ENTRY.sessionLines(lines).map((l) => l.trim())
  assert.equal(sessions.length, sessionIds.length, 'one session line per own session of ' + name + ': ' + notice.text)
  sessionIds.forEach((s, i) => {
    const report = (task.sessions ?? []).find((x) => x.sessionId === s)?.lastReport?.text
    assert.ok(sessions[i].startsWith(PARALLEL.sessionStart(s, TARGET.a.targetId)) && (report === undefined || sessions[i].includes(JSON.stringify(report))), 'the session line of ' + s + ': ' + sessions[i])
  })
  const steps = lines.map((l) => l.trim()).filter((l) => l.startsWith(PARALLEL.bullet + 'step '))
  assert.deepEqual(steps.length, 1, 'one step line, no sibling, in the entry of ' + name + ': ' + notice.text)
  assert.ok(steps[0].startsWith(PARALLEL.stepHead(stepId, name, status)) && steps[0].endsWith(PARALLEL.stepSessions(sessionIds) + JUDGE.suffix({ run, autoJudge, note, handoff })), 'the step line of ' + name + ': ' + steps[0])
  assert.ok(WAKE_ENTRY.why(lines), 'a "Why:" line in the entry of ' + name + ': ' + notice.text)
  const options = WAKE_ENTRY.optionLines(lines).join('\n')
  const tools = PARALLEL.optionTools[status === PROCEDURE.status.inProgress && sessionIds.length === 0 ? 'unstaffed' : status]
  for (const tool of tools) assert.ok(options.includes(tool), 'the options of a ' + status + ' step name ' + tool + ': ' + notice.text)
}
export const assertNotNamed = (notice, task, name) => assert.deepEqual(entriesOfStep(notice, stepIdOf(task, name)), [], 'step ' + name + ' is not named: ' + notice.text)

// ---------------------------------------------------------------- the waiting panel, wakes
/** Q8, updated 2026-12-11: the task's review card in the Waiting-for-you panel (REVIEW_CARD), or undefined. */
export { reviewCard as waitingRow } from './waiting.mjs'