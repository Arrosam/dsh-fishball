/**
 * Returns of attached sessions (contract §5, §7):
 * - `intercept`: an attached session's turn-finished is the board's first: its report becomes the binding's
 *   `lastReport`. W03 (DESIGN §41.1, the owner 2026-12-18): when every task it is attached to has its own task
 *   Session, the event is then released to Fishball, whose core routes it, payload intact, to that task's Session
 *   only; main gets no report notice. Otherwise (a task without its own Session, or a release that is refused)
 *   the report is one held notice (never a wake) for the task's owning Project manager (PS1-WORKER; main for Default).
 * - `observe`: the step judge (Q8/Q16): a completed, current turn of a step with auto-judge instructions gets one forced
 *   `step_transition` call; done and redo go through the close queue, anything else is handed to Fishball's wake.
 */
import { createHash } from 'node:crypto'
import { HOST, NAMESPACE } from './constants/host.js'
import { LIMITS } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { ACTIVITY, LOG, TEXT as BOARD_TEXT } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { JUDGE, UPDATE_LIMIT, WHY } from './updater-constants.js'
import { codePoints, extraKey, isRecord } from './input.js'
import { activeBindings, hasTaskSession, isActive, managerAddress, runsProcedure, withActivity, withNotice, withTask } from './tasks.js'
import { currentSteps, redoesReview, runOf, withStep } from './procedures.js'

const KEY = Object.freeze({ algorithm: 'sha256', encoding: 'hex' })
const receiptOf = (event) => createHash(KEY.algorithm).update(JSON.stringify([event.source?.targetId, event.source?.endpointEpoch, event.eventId])).digest(KEY.encoding)
/** Ends the receipt of a return that went to its task's own Session; without it the return is its manager's notice. */
const TO_TASK = ':task'
const clip = (text, max) => [...text].slice(0, max).join('')
const TEXT = Object.freeze({
  /** A turn its DSH cut by stopping or restarting. */
  cutByHost: Object.freeze({ before: 'the turn was cancelled (disposed)', text: 'the turn was interrupted: its DSH stopped or restarted, and it did not finish; any request it was waiting on is closed' }),
  report: (sessionId, taskIds, outcome, text) => `Task board: session ${sessionId} (attached to ${taskIds.join(BOARD_TEXT.listSeparator)}) returned (${outcome}). Its report, quoted data: ${JSON.stringify(text)}`,
})

const taskIdsOf = (bindings) => [...new Set(bindings.map((binding) => binding.taskId))]
const boundAt = (doc, event) => activeBindings(doc).filter((binding) => binding.targetId === event.source?.targetId &&
  binding.endpointEpoch === event.source?.endpointEpoch && binding.sessionId === event.payload?.sessionId)

/**
 * W03: whether core delivers this return to its task (released) instead of a main notice: every task `bindings` names
 * has its own task Session. Core applies the same rule when it routes the released event (recipients.js
 * `ownerOfWork`). A bound pair never changes (service.js bindTaskSession), so a re-offered return after a restart
 * decides as its first offer did, unless its task gained a Session in between (then both a main notice and a task
 * delivery are possible; tasks get their Session at creation, before any worker, so this is not expected).
 */
const toOwnSessions = (doc, bindings) => bindings.every((binding) => hasTaskSession(doc.tasks.find((task) => task.id === binding.taskId)))

/**
 * PS1-WORKER (the owner, 2026-12-20): the held report notice goes to the owning Project manager of the returning worker's
 * task (`managerAddress`, stamped with that task; p_default's manager is main), never to main for another Project, as
 * core routes that task's other worker events. A worker key has at most one live binding (tasks.js attach), so the first
 * binding names its one task; with no card left to name, the notice keeps main's legacy address.
 */
function reportAddress(doc, bindings) {
  const task = doc.tasks.find((item) => item.id === bindings[0]?.taskId)
  return task === undefined ? {} : { taskIds: [task.id], ...managerAddress(task) }
}

function reportOf(event) {
  const payload = event.payload ?? {}
  // A connector from before this wording names only DSH's cancel cause.
  const stop = payload.stop?.message === TEXT.cutByHost.before ? TEXT.cutByHost.text : payload.stop?.message
  const text = typeof payload.finalMessage?.text === 'string' ? payload.finalMessage.text : typeof stop === 'string' ? stop : ''
  return { outcome: payload.outcome, text, truncated: payload.finalMessage?.truncated === true }
}
/** The judge reads only this normally completed turn's own message (`turnFinal`); `finalMessage` may be an older turn's. */
function turnReport(event) {
  const { outcome, turnFinal } = event.payload ?? {}
  const message = turnFinal?.message
  if (outcome !== HOST.outcomeCompleted || turnFinal?.reason !== HOST.outcomeCompleted) return { why: WHY.notCompleted }
  if (typeof message?.text !== 'string' || message.text.trim() === '') return { why: WHY.empty }
  return message.truncated === false ? { text: message.text } : { why: WHY.truncated }
}

/** The legal redo targets (one redo per step ending, Q7), under per-request keys: the step itself and every earlier stage's step. */
const targetsOf = (procedure, step) => procedure.stages.slice(0, procedure.stage + 1).flatMap(({ steps }, stage) =>
  steps.filter((item) => stage < procedure.stage || item.id === step.id)).map((item, index) => ({ id: JUDGE.targetKey(index), name: item.name, stepId: item.id }))
const unsure = (note) => ({ verdict: JUDGE.verdict.unsure, note })

/** The one call's arguments when they pass the declared `tool`, re-checked here (the provider may not enforce it); else invalid-output. */
function verdictOf(call, tool) {
  let args
  try { args = JSON.parse(call.arguments) } catch { return unsure(WHY.invalidOutput) }
  const { verdict, redoStepId, note } = tool.parameters.properties
  const valid = call.name === tool.name && isRecord(args) && extraKey(args, Object.keys(tool.parameters.properties)) === undefined
    && verdict.enum.includes(args.verdict) && (args.verdict === JUDGE.verdict.redo ? redoStepId.enum.includes(args.redoStepId) : args.redoStepId === undefined)
    && typeof args.note === 'string' && args.note.trim() !== '' && codePoints(args.note) <= note.maxLength
  return valid ? { ...args, note: args.note.trim() } : unsure(WHY.invalidOutput)
}

/** The binding's step while the judge may act on it: a model set, live binding, current in_progress step with auto-judge instructions. */
function judged(doc, binding) {
  const task = doc.tasks.find((item) => item.id === binding.taskId)
  const step = task && runsProcedure(task) ? currentSteps(task.procedure).find((item) => item.id === binding.stepId) : undefined
  const live = doc.bindings.some((item) => item.bindingId === binding.bindingId && isActive(item))
  return doc.updater.model !== null && live && step?.status === STATUS.inProgress && step.autoJudge ? { task, step } : undefined
}
const handedOff = (doc, { task, step }, handoff) => withTask(doc, task, { ...task, procedure: withStep(task.procedure, step.id, (item) => ({ ...item, handoff })) })
/** Fishball's to decide (Q5, Q6, the owner's review): unsure, any verdict on an owner-review or last-stage step, a redo past or to an owner review. */
const forFishball = ({ task, step }, verdict, redoStepId) => verdict === JUDGE.verdict.unsure || step.review || task.procedure.stage === task.procedure.stages.length - 1
  || (verdict === JUDGE.verdict.redo && (currentSteps(task.procedure).some((item) => item.status === STATUS.awaitingReview) || redoesReview(task.procedure, redoStepId)))

/**
 * The returns' interception registration: a bound session's turn-finished. It reads only the board
 * store, so the row can register it before its queue import and the returns themselves exist
 * (index.js: core's connector recovery re-offers a persisted return only to a registered plugin).
 */
export function returnRegistration(store) {
  const filter = (event) => event?.type === HOST.turnFinished && boundAt(store.read(), event).length > 0
  return Object.freeze({ pluginId: NAMESPACE, types: Object.freeze([HOST.turnFinished]), filter })
}

export function createReturns({ store, sessions, scheduler, model, judgeStep, instance, now, logger }) {
  const log = (doc, taskIds, kind, text, at) => taskIds.reduce((next, taskId) => withActivity(next, taskId, kind, text, at), doc)
  const warn = (error, field = LOG.noField) => logger.warn(LOG.updateFailed, error?.code ?? error?.message, field)
  const isCurrent = async (event, signal) => await instance()?.events?.isCurrentWorkTurn?.(event, { signal }) === true
  const judgedAt = (doc, event) => boundAt(doc, event).filter((binding) => judged(doc, binding))

  /**
   * A judged step's own wake waits for its verdict, so a decided step saves Fishball's judgement turn. It can only wake
   * once the board sees its session idle: the hold starts at that edge (sessions.js) and the round's `observe` claims
   * it; unclaimed (no observer, e.g. a re-offer after a restart) it ends at the model deadline.
   */
  const pending = new Map()
  function holdAtEdge(binding) {
    if (pending.has(binding.bindingId)) return
    const release = scheduler.hold(binding.stepId)
    const timer = setTimeout(() => claim(binding)(), UPDATE_LIMIT.timeoutMs)
    timer.unref?.()
    pending.set(binding.bindingId, () => { clearTimeout(timer); release() })
  }
  function claim(binding) {
    const release = pending.get(binding.bindingId) ?? scheduler.hold(binding.stepId)
    pending.delete(binding.bindingId)
    return release
  }

  /**
   * Record the return, and its held report notice unless the return goes to its tasks' own Sessions (`toOwnSessions`),
   * in the receipt's commit, so a re-offered event records nothing again. Resolves to `{toTask, notice}` (the
   * notice main gets when a release falls back), or undefined when the session is no longer attached.
   */
  async function record(event) {
    const receipt = receiptOf(event)
    const report = reportOf(event)
    let outcome
    await store.change((doc) => {
      const bindings = boundAt(doc, event)
      if (bindings.length === 0) return {}
      const text = clip(report.text, LIMITS.reportChars)
      const taskIds = taskIdsOf(bindings)
      const notice = { noticeId: SCHEDULE.notice.report + receipt, taskIds: [], text: TEXT.report(event.payload.sessionId, taskIds, report.outcome, text), wake: false, ...reportAddress(doc, bindings) }
      // A re-offered event (a restart before core's own record closed) keeps the route its first commit chose: the task may
      // have gained its Session since, and the same return must not reach its manager and then the task too.
      const settled = [receipt, receipt + TO_TASK].find((entry) => doc.receipts.includes(entry))
      outcome = { toTask: settled === undefined ? toOwnSessions(doc, bindings) : settled !== receipt, notice }
      if (settled !== undefined) return {}
      const at = now()
      const lastReport = { at, outcome: report.outcome, text, truncated: report.truncated || codePoints(report.text) > LIMITS.reportChars }
      const ids = new Set(bindings.map((binding) => binding.bindingId))
      const next = {
        ...doc, receipts: [...doc.receipts, outcome.toTask ? receipt + TO_TASK : receipt].slice(-LIMITS.receipts),
        bindings: doc.bindings.map((binding) => ids.has(binding.bindingId) ? { ...binding, lastReport } : binding),
      }
      const logged = log(next, taskIds, ACTIVITY.return, lastReport.text, at)
      return { doc: outcome.toTask ? logged : withNotice(logged, notice) }
    })
    return outcome
  }

  /** Judge one binding's step under one deadline, the setting read again before the call; applied or handed off on the close queue. */
  async function judge(event, binding) {
    const start = judged(store.read(), binding)
    if (!start) return
    // A skipped round also drops the last round's handoff (its note would read as this round's) in its line's commit.
    const skip = (why) => store.change((doc) => ({ doc: log(judged(doc, binding) ? handedOff(doc, judged(doc, binding)) : doc, [start.task.id], ACTIVITY.skip, why, now()) })).catch(warn)
    const report = turnReport(event)
    const deadline = AbortSignal.timeout(UPDATE_LIMIT.timeoutMs)
    const route = report.why ? undefined : await isCurrent(event, deadline) ? store.read().updater.model : undefined
    if (!route) return skip(report.why ?? (route === null ? WHY.off : WHY.notCurrent))
    const targets = targetsOf(start.task.procedure, start.step)
    const tool = JUDGE.schema(targets.map(({ id }) => id))
    // Only what the judge needs (Q12): the instruction, the auto-judge instructions, the run, the report and the targets by name.
    const data = { instruction: start.step.instruction, autoJudge: start.step.autoJudge, run: runOf(start.step), report: report.text, targets: targets.map(({ id, name }) => ({ id, name })) }
    let verdict
    try {
      verdict = verdictOf(await model.call(route, { data, tools: [tool] }, deadline), tool)
    } catch (error) {
      warn(error, error?.field)
      verdict = unsure(Object.values(WHY).includes(error?.code) ? error.code : WHY.modelFailed)
    }
    const redoStepId = targets.find(({ id }) => id === verdict.redoStepId)?.stepId
    // The handoff stays on the step for its wake line until the step changes status; bookkeeping, no new task version.
    const handoff = { verdict: verdict.verdict, note: verdict.note, ...(redoStepId ? { redoStepId } : {}), at: now() }
    const change = { taskId: start.task.id, ...(redoStepId ? { action: PROCEDURE.stepAction.redo, stepId: redoStepId, note: verdict.note } : { action: PROCEDURE.stepAction.done, stepId: start.step.id }) }
    // Each try checks the turn (a fresh deadline) before the close queue, as the host may wait, then in it this step's own state
    // and route, never the task version a sibling moves too; a refused step still standing is tried once more, then handed
    // off. The line is in the commit that applies or hands off: a reader never sees one without the other.
    const line = (doc, at = now()) => log(doc, [start.task.id], ACTIVITY.update, JUDGE.activity(verdict.verdict, start.step.id, verdict.note), at)
    for (const last of [false, false, true]) {
      const at = judged(store.read(), binding)
      if (!at || !await isCurrent(event, AbortSignal.timeout(UPDATE_LIMIT.timeoutMs))) break
      const toFishball = last || forFishball(at, verdict.verdict, redoStepId)
      const found = (doc) => [judged(doc, binding)].find((item) => item && (last || forFishball(item, verdict.verdict, redoStepId) === toFishball))
      try {
        return await judgeStep(toFishball ? { handoff: (doc) => found(doc) && line(handedOff(doc, found(doc), handoff)) } : { ready: () => found(store.read()), change, line })
      } catch (error) {
        if (error?.code !== CODE.stale) warn(error)
      }
    }
    return skip(store.read().updater.model === null ? WHY.off : WHY.stale)
  }

  return Object.freeze({
    registration: returnRegistration(store),
    /** A step session seen going idle (sessions.js): its return will be judged, so Fishball waits for it. */
    awaitReturn: (targetId, endpointEpoch, sessionId) => judgedAt(store.read(), { source: { targetId, endpointEpoch }, payload: { sessionId } }).forEach(holdAtEdge),
    async intercept(event, ctl) {
      if (!await ctl.accept()) return
      const outcome = await record(event)
      // W03: released at once, before anything else here can change the board, because core reads the worker's binding
      // again to route it: the release moves the event to core once (its acceptance ledger fences a second move). A
      // refused release (the handler no longer holds it) falls back to the manager's notice, the owner's rule, so the report
      // is not lost.
      try {
        if (outcome?.toTask && !await ctl.release(event, { toFishball: true })) {
          // The receipt follows the fallback, so a later re-offer does not give the task the report its manager now has.
          const receipt = receiptOf(event)
          await store.change((doc) => ({
            doc: withNotice({ ...doc, receipts: doc.receipts.map((entry) => (entry === receipt + TO_TASK ? receipt : entry)) }, outcome.notice),
          }))
        }
      } finally {
        sessions.stopped(event.source.targetId, event.source.endpointEpoch, event.payload.sessionId)
        void scheduler.evaluate()
      }
    },
    async observe(event) {
      const bindings = judgedAt(store.read(), event)
      const releases = bindings.map(claim)
      try {
        await Promise.all(bindings.map((binding) => judge(event, binding)))
      } finally { for (const release of releases) release() }
    },
  })
}
