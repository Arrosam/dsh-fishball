/**
 * Returns of attached sessions (contract §5, §7):
 * - `intercept`: an attached session's turn-finished is the board's (core does not wake Fishball for
 *   it); its report becomes the binding's `lastReport` and one held notice (never a wake).
 * - `observe`: the step judge (the owner, Q8/Q16: the Auto-update model only judges steps). A completed,
 *   current return of a step with auto-judge instructions gets one forced `step_transition` call; done and
 *   redo go through Fishball's own taskboard_step, anything else is handed to Fishball's wake.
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
import { activeBindings, isActive, revisedUnit, runsProcedure, withActivity, withTask } from './tasks.js'
import { currentSteps } from './procedures.js'

const KEY = Object.freeze({ algorithm: 'sha256', encoding: 'hex' })
const receiptOf = (event) => createHash(KEY.algorithm).update(JSON.stringify([event.source?.targetId, event.source?.endpointEpoch, event.eventId])).digest(KEY.encoding)
const clip = (text, max) => [...text].slice(0, max).join('')
const TEXT = Object.freeze({
  report: (sessionId, taskIds, outcome, text) => `Task board: session ${sessionId} (attached to ${taskIds.join(BOARD_TEXT.listSeparator)}) returned (${outcome}). Its report, quoted data: ${JSON.stringify(text)}`,
})

const taskIdsOf = (bindings) => [...new Set(bindings.map((binding) => binding.taskId))]
const boundAt = (doc, event) => activeBindings(doc).filter((binding) => binding.targetId === event.source?.targetId &&
  binding.endpointEpoch === event.source?.endpointEpoch && binding.sessionId === event.payload?.sessionId)

function reportOf(event) {
  const payload = event.payload ?? {}
  const text = typeof payload.finalMessage?.text === 'string' ? payload.finalMessage.text : typeof payload.stop?.message === 'string' ? payload.stop.message : ''
  return { outcome: payload.outcome, text, truncated: payload.finalMessage?.truncated === true }
}
/** Why a return's report cannot be judged (a skip word), or undefined. */
const unusable = (report) => report.outcome !== HOST.outcomeCompleted ? WHY.notCompleted : report.truncated ? WHY.truncated
  : report.text.trim() === '' ? WHY.empty : undefined

/** The legal redo targets (one redo per step ending, Q7): the step itself and every step of an earlier stage. */
const targetsOf = (procedure, step) => procedure.stages.slice(0, procedure.stage + 1).flatMap(({ steps }, stage) =>
  steps.filter((item) => stage < procedure.stage || item.id === step.id).map(({ id, name }) => ({ id, name, stage })))
const requestOf = ({ task, step }, targets, report) => ({
  task: { id: task.id, title: task.title },
  step: { id: step.id, name: step.name, instruction: step.instruction, autoJudge: step.autoJudge, run: step.run ?? PROCEDURE.firstRun, review: step.review },
  targets, report,
})
const unsure = (note) => ({ verdict: JUDGE.verdict.unsure, note })

/** The one call's arguments when they pass the declared schema, re-checked here (the provider may not enforce it); else invalid-output. */
function verdictOf(call, targets) {
  let args
  try { args = JSON.parse(call.arguments) } catch { return unsure(WHY.invalidOutput) }
  const redo = args?.verdict === JUDGE.verdict.redo
  const valid = call.name === JUDGE.tool && isRecord(args) && extraKey(args, JUDGE.keys) === undefined
    && Object.values(JUDGE.verdict).includes(args.verdict)
    && (redo ? targets.some(({ id }) => id === args.redoStepId) : args.redoStepId === undefined)
    && typeof args.note === 'string' && args.note.trim() !== '' && codePoints(args.note) <= PROCEDURE.noteChars.max
  return valid ? { ...args, note: args.note.trim() } : unsure(WHY.invalidOutput)
}

/** The binding's step while the judge may act on it: live binding, current in_progress step with auto-judge instructions. */
function judged(doc, binding) {
  const task = doc.tasks.find((item) => item.id === binding.taskId)
  const step = task && runsProcedure(task) ? currentSteps(task.procedure).find((item) => item.id === binding.stepId) : undefined
  const live = doc.bindings.some((item) => item.bindingId === binding.bindingId && isActive(item))
  return live && step?.status === STATUS.inProgress && step.autoJudge ? { task, step } : undefined
}

export function createReturns({ store, sessions, scheduler, model, step: changeStep, instance, now, logger }) {
  const log = (doc, taskIds, kind, text, at) => taskIds.reduce((next, taskId) => withActivity(next, taskId, kind, text, at), doc)
  const logLine = (taskId, kind, text) => store.change((doc) => ({ doc: log(doc, [taskId], kind, text, now()) })).catch(() => {})
  const isCurrent = async (event, signal) => await instance()?.events?.isCurrentWorkTurn?.(event, { signal }) === true
  /** The bindings of a return whose step the judge takes: the owner's model is set and the step qualifies. */
  const judgedAt = (doc, event) => (doc.updater.model === null ? [] : boundAt(doc, event).filter((binding) => judged(doc, binding)))

  /**
   * Fishball's wakes for a judged step's task wait for the verdict (≤ the model's deadline), so a decided step saves
   * Fishball's judgement turn. A session list can show the step's session idle before its turn-finished arrives, and
   * core starts `observe` a macrotask after `intercept`, whose evaluate could wake first: the idle edge, `intercept`
   * and `observe` all take the hold synchronously (one per binding). It ends with the judge or at the deadline.
   */
  const holds = new Map()
  /** Returns already judged: an `intercept` that runs after its `observe` finished must not hold the task again. */
  const judgedReturns = new Set()
  function holdSteps(doc, bindings) {
    for (const binding of bindings) {
      if (holds.has(binding.bindingId) || !judged(doc, binding)) continue
      const release = scheduler.hold(binding.taskId)
      const timer = setTimeout(() => holds.get(binding.bindingId)?.(), UPDATE_LIMIT.timeoutMs)
      timer.unref?.()
      holds.set(binding.bindingId, () => { clearTimeout(timer); holds.delete(binding.bindingId); release() })
    }
  }
  const releaseSteps = (bindings) => { for (const binding of bindings) holds.get(binding.bindingId)?.() }
  function holdReturn(event) {
    const doc = store.read()
    if (doc.updater.model !== null && !judgedReturns.has(receiptOf(event)) && !unusable(reportOf(event))) holdSteps(doc, boundAt(doc, event))
  }
  function spend(event) {
    const receipt = receiptOf(event)
    judgedReturns.add(receipt)
    setTimeout(() => judgedReturns.delete(receipt), UPDATE_LIMIT.timeoutMs).unref?.()
  }

  /** Record the return and its held report notice in the receipt's commit, so a re-offered event records nothing. */
  async function record(event) {
    const receipt = receiptOf(event)
    const report = reportOf(event)
    const { result } = await store.change((doc) => {
      const bindings = boundAt(doc, event)
      if (bindings.length === 0 || doc.receipts.includes(receipt)) return { bindings: [] }
      const at = now()
      const lastReport = { at, outcome: report.outcome, text: clip(report.text, LIMITS.reportChars), truncated: report.truncated || codePoints(report.text) > LIMITS.reportChars }
      const ids = new Set(bindings.map((binding) => binding.bindingId))
      const taskIds = taskIdsOf(bindings)
      const notice = { noticeId: SCHEDULE.notice.report + receipt, taskIds: [], text: TEXT.report(event.payload.sessionId, taskIds, report.outcome, lastReport.text), wake: false }
      let next = {
        ...doc, receipts: [...doc.receipts, receipt].slice(-LIMITS.receipts), outbox: [...doc.outbox, notice],
        bindings: doc.bindings.map((binding) => ids.has(binding.bindingId) ? { ...binding, lastReport } : binding),
      }
      next = log(next, taskIds, ACTIVITY.return, lastReport.text, at)
      return { doc: next, bindings }
    })
    return result.bindings
  }

  /** A verdict Fishball must act on (Q5, Q6, unsure): kept on the step for its wake line until the step changes status. */
  const handOff = (binding, { verdict, note }) => store.change((doc) => {
    const found = judged(doc, binding)
    if (!found) return { stale: true }
    const at = now()
    return { doc: withTask(doc, found.task, revisedUnit(found.task, found.step, { handoff: { verdict, note, at } }, at)) }
  }).then(({ result }) => (result.stale ? WHY.stale : undefined), () => WHY.stale)

  /** Apply a verdict to the step as it is now; answers a skip word when nothing could be applied. */
  async function apply(event, binding, verdict, signal) {
    if (!await isCurrent(event, signal)) return WHY.notCurrent
    const found = judged(store.read(), binding)
    if (!found) return WHY.stale
    const { task, step } = found
    // An owner-review step's done needs Fishball's review text (Q6); a redo past a pending owner review is the owner's call (Q5).
    const toFishball = verdict.verdict === JUDGE.verdict.unsure || (verdict.verdict === JUDGE.verdict.done && step.review)
      || (verdict.verdict === JUDGE.verdict.redo && currentSteps(task.procedure).some((item) => item.status === STATUS.awaitingReview))
    if (toFishball) return handOff(binding, verdict)
    const redo = verdict.verdict === JUDGE.verdict.redo
    try {
      await changeStep({ taskId: task.id, expectedVersion: task.version, ...(redo
        ? { action: PROCEDURE.stepAction.redo, stepId: verdict.redoStepId, note: verdict.note }
        : { action: PROCEDURE.stepAction.done, stepId: step.id }) })
    } catch (error) {
      // A refusal (the step or task moved meanwhile) is stale; anything else is logged too.
      if (error?.code !== CODE.stale) logger.warn(LOG.updateFailed, error?.code ?? error?.message, LOG.noField)
      return WHY.stale
    }
    return undefined
  }

  /** Judge one binding's step (under the step's hold, `holdSteps`); every call and check shares the model's deadline. */
  async function judge(event, binding, route, report) {
    const found = judged(store.read(), binding)
    if (!found) return
    const why = unusable(report)
    if (why) return logLine(found.task.id, ACTIVITY.skip, why)
    const signal = AbortSignal.timeout(UPDATE_LIMIT.timeoutMs)
    if (!await isCurrent(event, signal)) return logLine(found.task.id, ACTIVITY.skip, WHY.notCurrent)
    let verdict
    try {
      const targets = targetsOf(found.task.procedure, found.step)
      const send = await model.prepare(route, { data: requestOf(found, targets, report.text), tools: [JUDGE.schema(targets.map(({ id }) => id))] }, signal)
      verdict = verdictOf(await send(), targets)
    } catch (error) {
      logger.warn(LOG.updateFailed, error?.code ?? error?.message, error?.field ?? LOG.noField)
      verdict = unsure(Object.values(WHY).includes(error?.code) ? error.code : WHY.modelFailed)
    }
    await logLine(found.task.id, ACTIVITY.update, JUDGE.activity(verdict.verdict, found.step.id, verdict.note))
    const skipped = await apply(event, binding, verdict, signal)
    if (skipped) await logLine(found.task.id, ACTIVITY.skip, skipped)
  }

  const filter = (event) => event?.type === HOST.turnFinished && boundAt(store.read(), event).length > 0

  return Object.freeze({
    registration: Object.freeze({ pluginId: NAMESPACE, types: Object.freeze([HOST.turnFinished]), filter }),
    /** A step session seen going idle (sessions.js): its return will be judged, so Fishball waits for it. */
    awaitReturn(targetId, endpointEpoch, sessionId) {
      const doc = store.read()
      if (doc.updater.model !== null) holdSteps(doc, activeBindings(doc).filter((binding) => binding.targetId === targetId && binding.endpointEpoch === endpointEpoch && binding.sessionId === sessionId))
    },
    async intercept(event, ctl) {
      holdReturn(event)
      if (!await ctl.accept()) return releaseSteps(boundAt(store.read(), event))
      await record(event)
      sessions.stopped(event.source.targetId, event.source.endpointEpoch, event.payload.sessionId)
      void scheduler.evaluate()
    },
    async observe(event) {
      holdReturn(event)
      const doc = store.read()
      const bindings = judgedAt(doc, event)
      try {
        await Promise.all(bindings.map((binding) => judge(event, binding, doc.updater.model, reportOf(event))))
      } finally {
        spend(event)
        releaseSteps(bindings)
      }
      if (bindings.length > 0) void scheduler.evaluate()
    },
  })
}