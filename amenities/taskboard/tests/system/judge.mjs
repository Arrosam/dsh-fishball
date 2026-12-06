/**
 * Shared steps of the step-judge rows (C §7, the procedure auto-judge; JUDGE in ./constants.mjs): a session's return, the
 * model choice, a scripted step_transition reply, a judged step and the judge's activity lines and handoff.
 */
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, FIXTURE, JUDGE, PROCEDURE, ROUTE, TARGET, WAIT } from './constants.mjs'
import { json } from './world.mjs'
import { finish, staff, stepsOf, taskWith } from './procedures.mjs'

let sequence = 0
/**
 * One managed session's return (CORE turn-finished), test data; `more` passes ext.mjs coreTurnFinished's overrides
 * (message, finalMessage, reason, observe) and a re-offer's own eventId / turnId / sequence. Resolves once every observer
 * and the interceptor have run.
 */
export const sessionReturn = (tb, sessionId, { outcome = FAKE_CORE.outcome.completed, text = FIXTURE.reportText('return'), truncated = false, ...more } = {}) =>
  tb.call('coreTurnFinished', { target: TARGET.a, sessionId, outcome, text, truncated, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: ++sequence, ...more })
/** The ids of a new return event, to offer it again later (R6). */
export const eventIds = () => ({ eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: ++sequence })
export const setModel = (tb, updaterModel) => tb.post(ROUTE.settings, { updaterModel })

// ---------------------------------------------------------------- scripted replies (system/ext.mjs judgeAnswers)
/** The step_transition arguments {verdict, note, redoStepId?}; redoStepId {target: name} is that target's request key. */
export const verdictOf = (verdict, note, redoStepId) => ({ verdict, note, ...(redoStepId === undefined ? {} : { redoStepId }) })
/** The request key of target `name` (ext.mjs resolves it from the request). */
export const keyOf = (name) => ({ target: name })
/** A fake-llm tool-call step of the judge's tool (`name` overrides it). */
export const transition = (args, name = JUDGE.tool) => ({ tool: name, args })
/** A reply of one step_transition call; `extra` adds script-level members (tail, finish, hold). */
export const reply = (args, extra = {}) => ({ script: [transition(args)], ...extra })
/** Raw chunks of one more block of `blockType` (ext.mjs gives them the next block's index). */
export const blockChunks = (blockType, text) => [
  { type: 'block-start', index: 0, blockType },
  { type: blockType + '-delta', index: 0, text },
  { type: 'block-end', index: 0, block: { type: blockType, text } },
]

/** The judge requests made since `from`, once the world is quiet. */
export async function settledCalls(tb, from) { await tb.quiet(); return tb.call('judgeCalls', { from }) }
/** Scripts `answers`, returns the session once, and answers the requests made for it. */
export async function returnWith(tb, s, answers, options) {
  await tb.call('judgeAnswers', { answers })
  const from = await tb.call('judgeCallCount')
  await sessionReturn(tb, s, options)
  return settledCalls(tb, from)
}
/** The request's one user message parsed as JSON, or undefined. */
export function requestOf(call) { try { return JSON.parse(call.user) } catch { return undefined } }

// ---------------------------------------------------------------- a judged step
/**
 * A procedure task of `spec` (see stagesOf) whose steps `done` are staffed and done in order, then step `name` staffed
 * on a new idle session (in_progress); answers {id, s, bindingId, stepId}.
 */
export async function judgedStep(tb, label, spec, { name = 'A', done = [] } = {}) {
  const id = await taskWith(tb, label, spec)
  for (const n of done) await finish(tb, id, n)
  const staffed = await staff(tb, id, name)
  return { id, ...staffed, stepId: stepsOf(await tb.task(id))[name].id }
}
/** Diagnostics only: a row's steps as labelled offsets from its start (epoch ms), for failure messages. */
export function timeline() {
  const start = Date.now()
  const marks = []
  return { at: (label) => { marks.push(label + ' +' + (Date.now() - start) + 'ms') }, toString: () => 'start ' + start + ': ' + marks.join(', ') }
}
/** The task's step-judge lines (kind update, J §5). */
export const judgeLines = (task) => (task?.activity ?? []).filter((a) => a.kind === JUDGE.activityKind.update && String(a.text ?? '').startsWith(JUDGE.linePrefix)).map((a) => a.text)
const SKIP_WORDS = Object.freeze(Object.values(JUDGE.skip))
/** The task's judge skip lines (kind skip naming a J §3 / §5 word). */
export const skipLines = (task) => (task?.activity ?? []).filter((a) => a.kind === JUDGE.activityKind.skip && SKIP_WORDS.some((w) => String(a.text ?? '').includes(w))).map((a) => a.text)
/** No judge request since `from`, and the task has no judge line of either kind. */
export async function assertNotJudged(tb, id, from) {
  assert.deepEqual(await settledCalls(tb, from), [], 'no judge request')
  const t = await tb.task(id)
  assert.deepEqual([judgeLines(t), skipLines(t)], [[], []], 'no judge activity: ' + json(t.activity))
}
/** Waits until step `name` carries a handoff, and answers the task. */
export const handedOff = (tb, id, name, waitMs = WAIT.untilMs) => taskWhenWithin(tb, id, (t) => Boolean(stepsOf(t)[name]?.handoff), 'step ' + name + ' handed off', waitMs)
/** tb.taskWhen with its own bound (the judge's deadline outlasts WAIT.untilMs). */
export async function taskWhenWithin(tb, id, predicate, label, waitMs) {
  let last
  const ok = await until(async () => { last = await tb.task(id); return predicate(last) }, waitMs, WAIT.pollMs)
  assert.ok(ok, label + ': ' + json(last))
  return last
}
/**
 * J §5: step `name` stays in_progress with the handoff {verdict, note, at[, redoStepId]} (`at` a number; P2b: a redo's
 * real target `redoStepId`) and the task has exactly one step-judge line: the verdict, the step and the note.
 */
export function assertHandoff(task, name, verdict, note, redoStepId) {
  const step = stepsOf(task)[name]
  assert.deepEqual([step?.status, step?.handoff?.verdict, step?.handoff?.note, typeof step?.handoff?.at, step?.handoff?.redoStepId], [PROCEDURE.status.inProgress, verdict, note, 'number', redoStepId], 'the handoff of ' + name + ': ' + json(step))
  assert.deepEqual(judgeLines(task), [JUDGE.line(verdict, step.id, note)], 'one step-judge line')
}

// ---------------------------------------------------------------- every commit (ext.mjs coreWatch frames)
const PAGE_TOPIC = Object.freeze({ kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })
/** From now on, records task `id` as the page topic's change listener sees it: once inside every board commit. */
export async function watchCommits(tb, id) {
  assert.ok(await tb.call('coreWatch', { ...PAGE_TOPIC, taskId: id }), 'precondition: the page topic offers onChange')
}
/**
 * J §5, one commit: every recorded state of the watched task in which `shows(task)` holds (a handoff, an applied
 * verdict) also carries the step-judge `line`; at least one recorded state shows it.
 */
export async function assertLinedCommits(tb, shows, line) {
  const seen = (await tb.call('coreWatchFrames', PAGE_TOPIC)).filter((t) => t !== null && shows(t))
  assert.ok(seen.length > 0, 'precondition: a commit shows the judged step')
  const bare = seen.filter((t) => !judgeLines(t).includes(line))
  const brief = (t) => [Object.values(stepsOf(t)).map((s) => [s.name, s.status, s.handoff ?? null]), judgeLines(t)]
  assert.equal(bare.length, 0, bare.length + ' of ' + seen.length + ' states a change listener saw show the judged step without its line ' + JSON.stringify(line) + ': ' + json(bare.map(brief)))
}