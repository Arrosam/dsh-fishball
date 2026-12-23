/**
 * The owner's only task writes (the user, 2026-11-30): Drop, Approve (a task or step review), Send back
 * and Reopen. Drop and Approve run through the shared close; a review decision is verified against
 * freshly refreshed workers.
 */
import { APPROVE, CLOSE_SOURCE, END_REASON, OWNER } from './constants/closes.js'
import { HOST } from './constants/host.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { LIMITS, TASK_SESSION } from './constants/persistence.js'
import { FACT_RECIPIENT, SCHEDULE } from './constants/scheduling.js'
import { isWatching, SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE, REOPEN_REASON, TRANSITION_CODE } from './constants/transitions.js'
import { finalApprovalRefusal } from './rules.js'
import { checkVersion, codePoints, invalid, isRecord, refusal, refusalValue, revisedTask, taskText, transitionError } from './input.js'
import { activeBindings, factAddress, hasTaskSession, sessionsOf, settleProcedure, withActivity, withChange, withNotice, withStatus, withTask } from './tasks.js'
import { serialQueue } from './store.js'
import { closeNotice, isClosed, stepCloseNotice } from './close.js'
import { ownerApproveIntent, ownerDropIntent, recordDecision, settleCompletion } from './whole-close.js'
import { OWNER_TEXT, wakeEntry } from './wake.js'
import { newId, ownerLifted, sessionsOut, taskAt, taskIn, taskResumed } from './board-context.js'
import { REVIEW, decisionRefusal } from './reviews.js'
import { approvedStep, sentBackStep, stepReviewOf } from './procedures.js'
import { isScheduledWatch, retiredWatch } from './watches.js'

const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), approve: Object.freeze([STATUS.done]) })
/**
 * What a Reopen makes of a closed task (Task Board v4): work goes back to in_progress; a watching task to watching
 * with no arm, so it wakes Fishball with the instruction until it re-arms or drops it. A retired script watch stays
 * marked as one: a cleared arm would read as a card that only has to be armed, whatever still waits for it.
 */
const taskGeneration = (task) => task?.[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration
const reopenedChange = (task, advanceGeneration = false) => ({
  // A scheduled Watch reopens with its v2 definition preserved but still paused/stopped until an explicit Resume.
  ...(isWatching(task) ? { status: STATUS.watching, ...(isScheduledWatch(task) || retiredWatch(task) ? {} : { watch: undefined }) } : { status: STATUS.inProgress }),
  ...(advanceGeneration && hasTaskSession(task) ? { [TASK_SESSION.generationField]: taskGeneration(task) + TASK_SESSION.generationStep } : {}),
})
/**
 * The part of a reopen's notice that makes it the owner's instruction, repeated until `task` is handled. A retired script
 * watch is never urged, so its Session or manager is told the words once.
 */
const reopenInstruction = (task, instruction) => (retiredWatch(task) ? { retiredArmId: retiredWatch(task).id, reopened: true }
  : { instruction: true, repeatText: OWNER_TEXT.reopenInstruction(instruction), ownerWords: instruction })
/** L08: one stable owner-operation identity per task at the version the owner saw, so a replay cannot queue twice. */
const reopenNoticeId = (taskId, expectedVersion) => [SCHEDULE.notice.reopen + taskId, expectedVersion].join(SCHEDULE.notice.separator)
/** U13a: one settled first-message reopen per submission id, kept until the newest LIMITS.ownerReopens. */
const ownerReopenOf = (doc, submissionId) => (doc.ownerReopens ?? []).find((record) => record.submissionId === submissionId)
const withOwnerReopen = (doc, receipt) => ({ ...doc, ownerReopens: [...(doc.ownerReopens ?? []), receipt].slice(-LIMITS.ownerReopens) })
/** L08: an undelivered old-generation board fact must not be retried under the reopened generation. */
const withoutTaskFacts = (doc, taskId) => {
  if (!isRecord(doc.facts)) return doc
  const stale = Object.keys(doc.facts).filter((id) => doc.facts[id]?.taskIds?.includes(taskId))
  if (stale.length === 0) return doc
  const facts = { ...doc.facts }
  for (const id of stale) delete facts[id]
  return { ...doc, facts }
}
function ownerArgs(body, versioned = true) {
  if (!isRecord(body)) invalid()
  if (typeof body.taskId !== 'string') invalid('taskId')
  if (versioned && !Number.isSafeInteger(body.expectedVersion)) invalid('expectedVersion')
  return body
}
const reviewIdOf = (args) => {
  if (typeof args.reviewId !== 'string' || !args.reviewId) invalid('reviewId')
  return args.reviewId
}

/** The Reopen's required line (a reopen must say why and how to go on): trimmed, one line of 1–OWNER.instructionChars code points. */
function instructionOf(value) {
  if (typeof value !== 'string') invalid('instruction')
  const text = value.trim()
  if (text === '' || OWNER.lineBreak.test(text) || codePoints(text) > OWNER.instructionChars) invalid('instruction')
  return text
}

/** U13a: the first-message reopen's stable submission identity: trimmed, 1–OWNER.submissionChars code points. */
function submissionIdOf(value) {
  if (typeof value !== 'string') invalid('submissionId')
  const id = value.trim()
  if (id === '' || codePoints(id) > OWNER.submissionChars) invalid('submissionId')
  return id
}

const notAllowed = (task, to, hint, code = TRANSITION_CODE.notAllowed) => transitionError({
  ok: false, code, taskId: task.id, from: task.status, to: to[0], allowed: [], hint,
})

/** The parts in which the owner's closes differ; `from(task)` is checked before any stop and again in the commit. */
const OWNER_CLOSE_KIND = Object.freeze({
  drop: Object.freeze({
    source: CLOSE_SOURCE.ownerDrop,
    reason: OWNER.reason, endReason: END_REASON.dropped, from: (task) => !isClosed(task), to: ALLOWED.drop, hint: OWNER.hint.closed,
    activity: OWNER_TEXT.dropActivity, notice: OWNER_TEXT.dropNotice, overtaken: OWNER_TEXT.dropOvertaken,
  }),
  // Approve decides a review, so it is checked like Send back (a running or waiting worker refuses it) plus the version.
  approve: Object.freeze({
    source: CLOSE_SOURCE.ownerApprove,
    reason: APPROVE.reason, endReason: END_REASON.closed, from: (task) => task.status === STATUS.awaitingReview, to: ALLOWED.approve, hint: APPROVE.hint.notAwaiting,
    procedureHint: APPROVE.hint.procedureIncomplete, activity: OWNER_TEXT.approveActivity, overtaken: OWNER_TEXT.approveOvertaken,
  }),
  // A step review's Approve (the owner, Q8): the same route and checks, but it ends the step, not the task.
  approveStep: Object.freeze({
    source: CLOSE_SOURCE.ownerApproveStep,
    reason: PROCEDURE.reason, endReason: END_REASON.closed, to: ALLOWED.approve, hint: APPROVE.hint.stepNotInReview,
    activity: OWNER_TEXT.stepApproveActivity, overtaken: OWNER_TEXT.approveOvertaken,
  }),
})

/** One owner close at the version the owner saw; variants override only `target`, `apply`, `selector`, `decisionBlock` and `settledNotice`. */
class VersionedClose {
  constructor(parts) { this.parts = parts }
  /** Only the owner's task Approve marks its commit, so the sidebar does not announce it back (store.js). */
  get ownerApproval() { return false }
  refusal(task, sessions) {
    const error = notAllowed(task, this.parts.to, this.parts.hint)
    return sessions === undefined ? error : transitionError({ ...error.transition, sessions })
  }
  check(doc, args) { return taskAt(doc, args.taskId, args.expectedVersion) }
  change(doc, task, args, at) {
    const target = this.target(task, args)
    if (!target) return undefined
    checkVersion(task, args.expectedVersion)
    return this.apply(doc, task, target, at)
  }
  selector() { return undefined }
  /** Why this decision cannot apply to `task` beyond the review's own rule (reviews.js decisionRefusal); checked before any stop and in the commit. */
  decisionBlock() { return undefined }
  record(doc, taskId, { results, overtaken, at }) {
    return overtaken ? doc : withActivity(doc, taskId, ACTIVITY.owner, this.parts.activity(results), at)
  }
  notice(closed) {
    if (!closed.overtaken) return this.settledNotice(closed)
    return (closed.results.length > 0 && this.parts.overtaken(closed.before, closed.results)) || undefined
  }
}

class TaskClose extends VersionedClose {
  target(task) { return this.parts.from(task) }
  apply(doc, task, _target, at) { return withStatus(doc, task, this.parts.to[0], at) }
}

/** Not a review decision: its own check refuses a task it cannot drop before any stop. */
class Drop extends TaskClose {
  check(doc, args) {
    const task = super.check(doc, args)
    if (!this.parts.from(task)) throw this.refusal(task)
    return task
  }
  settledNotice({ before, results }) { return this.parts.notice(before, results) }
}

/** The decision wakes Fishball; only a cleanup exception needs separate context. */
class TaskApproval extends TaskClose {
  get ownerApproval() { return true }
  apply(doc, task, _target, at) {
    // The writer has rechecked this review and version. Keep its text, never its decision token.
    const { whatToReview, howToVerify } = task.review
    return withChange(doc, task, { status: this.parts.to[0], approvedReview: { whatToReview, howToVerify } }, at)
  }
  /** A final review closes the task only after its procedure's last stage, even one filed before that was checked (step reviews are StepApproval's). */
  decisionBlock(task) {
    const refused = finalApprovalRefusal(task, this.parts.to[0], this.parts.procedureHint)
    return refused && transitionError(refused)
  }
  settledNotice(closed) { return closeNotice(closed) }
}

/** Only the step's sessions end and the procedure may advance (its gate or completion then wakes Fishball); the task stays open. */
class StepApproval extends VersionedClose {
  target(task, args) { return stepReviewOf(task, args.reviewId) }
  apply(doc, task, step, at) {
    const next = withTask(doc, task, revisedTask(task, { procedure: approvedStep(task.procedure, step.id, at) }, at))
    return settleProcedure(withActivity(next, task.id, ACTIVITY.step, PROCEDURE.activity(PROCEDURE.stepAction.done, step), at), task.id, at)
  }
  selector(doc, args) {
    const step = this.target(doc.tasks.find((task) => task.id === args.taskId), args)
    return (binding) => step !== undefined && binding.stepId === step.id
  }
  settledNotice(closed) { return stepCloseNotice(closed) }
}
const OWNER_CLOSE = Object.freeze({
  drop: new Drop(OWNER_CLOSE_KIND.drop), approve: new TaskApproval(OWNER_CLOSE_KIND.approve), approveStep: new StepApproval(OWNER_CLOSE_KIND.approveStep),
})

export function createOwnerService({ board, inventory, closes, sessionsFor, stateOf, taskOut, instance = () => undefined, onTaskChange = async () => {} }) {
  const reopenQueue = serialQueue()
  /** Refresh the decided task's live workers until the set is stable, then check the decision (a failed refresh: unknown). */
  async function verifyDecision(args) {
    const refreshed = new Map()
    const epochsOf = (doc) => new Map(activeBindings(doc, args.taskId).map((binding) => [TEXT.epochKey(binding.targetId, binding.endpointEpoch), binding]))
    for (let epochs = epochsOf(board.read()); [...epochs.keys()].some((key) => !refreshed.has(key)); epochs = epochsOf(board.read())) {
      await Promise.all([...epochs].filter(([key]) => !refreshed.has(key)).map(async ([key, { targetId, endpointEpoch }]) => {
        refreshed.set(key, await inventory.refresh(targetId, endpointEpoch))
      }))
    }
    const doc = board.read()
    const task = taskIn(doc, args.taskId)
    const current = sessionsFor(doc)(task.id).map((session) => refreshed.get(TEXT.epochKey(session.targetId, session.endpointEpoch)) ? session : { ...session, state: SESSION_STATE.unknown })
    const refused = decisionRefusal(task, args.reviewId, current)
    if (refused) throw refused
  }

  /** Drop or Approve (`decision`: a review decision) as the shared close; the answer names what was done to each session. */
  async function ownerClose(close, args, decision) {
    let refused
    // L09: the whole-task decision is part of the durable close intent before any stop; step approvals only close a step.
    const intent = close.parts.source === CLOSE_SOURCE.ownerDrop ? ownerDropIntent(args)
      : close.parts.source === CLOSE_SOURCE.ownerApprove ? ownerApproveIntent(args, decision) : undefined
    const done = await closes.closeTask({
      taskId: args.taskId, reason: close.parts.reason, endReason: close.parts.endReason, noticePrefix: SCHEDULE.notice.owner, source: close.parts.source,
      ...(intent === undefined ? {} : { intent }),
      ownerApproval: close.ownerApproval, select: close.selector(board.read(), args),
      check: async (doc) => {
        if (!decision) return close.check(doc, args)
        await verifyDecision(args)
        // The board may have changed during the refresh: check the version against the current one.
        const task = close.check(board.read(), args)
        const blocked = close.decisionBlock(task)
        if (blocked) throw blocked
        return task
      },
      change: (doc, at) => {
        // The stops may take time. Recheck this task in the writer, not the board revision.
        const task = taskIn(doc, args.taskId)
        refused = decision && (decisionRefusal(task, args.reviewId, []) || close.decisionBlock(task))
        if (refused) return undefined
        try {
          const next = close.change(doc, task, args, at)
          return next && { doc: decision ? recordDecision(next, args, decision, at) : next }
        } catch (error) {
          if (error.code !== CODE.stale) throw error
          // Keep cleanup for sessions already stopped, without changing the task's status.
          refused = error
          return undefined
        }
      },
      record: (doc, outcome) => {
        const recorded = close.record(doc, args.taskId, outcome)
        return decision?.closed ? settleCompletion(recorded, args.taskId, args.reviewId) : recorded
      },
      notice: (closed) => close.notice(closed),
    })
    const sessions = sessionsOut(done.results)
    // The task changed while its sessions were stopped: the owner hears why it kept its status.
    if (done.overtaken) {
      const current = taskOut(args.taskId)
      if (!refused) throw close.refusal(current, sessions)
      throw sessions.length ? transitionError({ ...refusalValue(refused), sessions }) : refused
    }
    await onTaskChange(args.taskId, { action: close.parts.source === CLOSE_SOURCE.ownerDrop ? 'drop' : 'close' }).catch(() => {})
    const task = taskOut(args.taskId)
    return {
      ok: true, revision: done.revision, task, sessions,
      ...(done.taskSession === undefined ? {} : { taskSession: done.taskSession }),
      ...(done.archive === undefined ? {} : { archive: done.archive }),
    }
  }

  function approve(body) {
    const args = ownerArgs(body)
    reviewIdOf(args)
    const feedback = args.feedback === undefined ? undefined : taskText(args.feedback, REVIEW.feedback, 'feedback')
    const step = stepReviewOf(board.read().tasks.find((task) => task.id === args.taskId), args.reviewId)
    // Not a task close: Fishball hears it once, as information; the gate or completion wakes it.
    if (step) return ownerClose(OWNER_CLOSE.approveStep, args, { action: REVIEW.step.approved, detail: REVIEW.step.approvedDetail(step), stepId: step.id, feedback, wake: false, manager: true })
    // Manager-level completion: recordDecision addresses it to the task's owning Project (p_default -> main at call time).
    return ownerClose(OWNER_CLOSE.approve, args, { action: REVIEW.approved, detail: REVIEW.approvedDetail, feedback, closed: true, manager: true })
  }

  /**
   * Send back by review ID (no version): in_progress, review closed and one owner instruction in one commit; idle workers
   * stay attached. The instruction's fact is keyed by this review (`owner:<reviewId>`), so a refiled review is a new
   * decision and this one's id is then refused (decisionRefusal) and queues nothing. Split task L02: a task with its own
   * Session is told alone (FACT_RECIPIENT.task: core's queue for that Session; main gets no wake); a task without one
   * tells its owning Project manager (PS1 factAddress).
   */
  async function sendBack(body) {
    const args = ownerArgs(body, false)
    reviewIdOf(args)
    const feedback = taskText(args.feedback, REVIEW.feedback, 'feedback')
    await verifyDecision(args)
    const result = await board.write((doc, at) => {
      const task = taskIn(doc, args.taskId)
      const refused = decisionRefusal(task, args.reviewId, sessionsFor(doc)(task.id))
      if (refused) throw refused
      // A step review sent back returns that step to in_progress, as a task Send back does the task; the task's status follows.
      const step = stepReviewOf(task, args.reviewId)
      const next = step
        ? settleProcedure(withTask(doc, task, revisedTask(task, { procedure: sentBackStep(task.procedure, step.id) }, at)), task.id, at)
        : withStatus(doc, task, STATUS.inProgress, at)
      const recipient = factAddress(task)
      const toTask = recipient.recipient === FACT_RECIPIENT.task
      const decision = step
        ? { action: REVIEW.step.sentBack, detail: (toTask ? REVIEW.step.sentBackDetailTask : REVIEW.step.sentBackDetail)(step), stepId: step.id }
        : { action: REVIEW.sentBack, detail: toTask ? REVIEW.sentBackDetailTask : REVIEW.sentBackDetail }
      return { doc: ownerLifted(recordDecision(next, args, { ...decision, feedback, instruction: true, ...recipient }, at), task.id) }
    })
    return { ...result, task: taskOut(args.taskId) }
  }

  /** A task without its own Session, or an older core without the controlled reopen, keeps the original reopen path. */
  async function legacyReopen(args, instruction) {
    const done = await board.write((doc, at) => {
      const task = taskAt(doc, args.taskId, args.expectedVersion)
      if (!isClosed(task)) throw notAllowed(task, [reopenedChange(task).status], OWNER.hint.open)
      let next = withChange(doc, task, reopenedChange(task), at)
      const reopened = next.tasks[doc.tasks.indexOf(task)]
      next = withActivity(next, task.id, ACTIVITY.owner, OWNER_TEXT.reopenActivity(instruction), at)
      const text = OWNER_TEXT.reopenNotice(wakeEntry({ task: reopened, sessions: sessionsOf(next, task.id, stateOf) }), instruction)
      // The legacy main fallback for an older core without controlled reopen keeps its main instruction notice
      // (L07); only a task without its own Session is manager-addressed by its owning Project (PS1).
      return { doc: withNotice(next, { noticeId: newId(SCHEDULE.notice.wake), taskIds: [task.id], text, wake: true, ...reopenInstruction(reopened, instruction), ...(hasTaskSession(reopened) ? {} : factAddress(reopened)) }) }
    })
    await onTaskChange(args.taskId, { action: 'reopen' }).catch(() => {})
    return { ...done, task: taskOut(args.taskId) }
  }

  function reopenFailed(sessionId, code, fallback = REOPEN_REASON.resumeFailed) {
    const reason = typeof code === 'string' && code !== '' ? code : fallback
    return refusal(CODE.reopenFailed, undefined, undefined, { sessionId, reason })
  }

  /**
   * L07/L08: a closed task with its own Session restores that original Session before the board opens the card.
   * Accepted tasks always use this controlled path (missing Session or capability is an explicit failure); a
   * dropped task without them keeps the legacy path. Only a verified restore advances the generation, clears the
   * old generation's wake facts/latch and addresses the owner's new instruction to the task itself.
   */
  async function reopenControlled(args, instruction, submission = undefined) {
    const doc = board.read()
    if (submission !== undefined) {
      const prior = ownerReopenOf(doc, submission.id)
      if (prior) {
        if (prior.taskId !== args.taskId || prior.sessionId !== submission.sessionId
          || prior.expectedVersion !== args.expectedVersion || prior.instruction !== instruction) {
          throw refusal(CODE.stale, 'submissionId')
        }
        return {
          ok: true, revision: doc.revision, task: taskOut(args.taskId),
          submissionId: submission.id, noticeId: prior.noticeId,
        }
      }
    }
    const task = taskAt(doc, args.taskId, args.expectedVersion)
    if (!isClosed(task)) throw notAllowed(task, [reopenedChange(task).status], OWNER.hint.open)
    const member = instance()?.[HOST.taskSessions]
    if (submission !== undefined) {
      if (!hasTaskSession(task)) throw refusal(CODE.taskSessionUnavailable, 'taskId')
      if (task.taskSessionId !== submission.sessionId) throw refusal(CODE.stale, 'sessionId')
      if (typeof member?.reopen !== 'function') throw reopenFailed(task.taskSessionId, REOPEN_REASON.unavailable)
    }
    if (!hasTaskSession(task)) {
      if (task.status === STATUS.dropped) return legacyReopen(args, instruction)
      throw refusal(CODE.taskSessionUnavailable, 'taskId')
    }
    // An older core without the controlled reopen member keeps the original legacy path (same as L08).
    if (typeof member?.reopen !== 'function') return legacyReopen(args, instruction)
    const sessionId = task.taskSessionId
    const generation = taskGeneration(task)
    const noticeId = reopenNoticeId(task.id, args.expectedVersion)
    if (closes.closingFor(task.id, { taskSessionId: sessionId, generation }, doc)) throw refusal(CODE.unavailable)
    let answer
    try { answer = await member.reopen({ taskId: task.id, sessionId, generation }) }
    catch (error) { throw reopenFailed(sessionId, typeof error?.code === 'string' ? error.code : undefined) }
    if (answer?.ok !== true) throw reopenFailed(sessionId, answer?.code)
    if ((answer.taskId !== undefined && answer.taskId !== task.id) || (answer.sessionId !== undefined && answer.sessionId !== sessionId)
      || (answer.generation !== undefined && answer.generation !== generation + TASK_SESSION.generationStep)) throw reopenFailed(sessionId, REOPEN_REASON.mismatch)
    const done = await board.write((liveDoc, at) => {
      const current = taskAt(liveDoc, args.taskId, args.expectedVersion)
      if (!isClosed(current)) throw notAllowed(current, [reopenedChange(current).status], OWNER.hint.open)
      if (current.taskSessionId !== sessionId || taskGeneration(current) !== generation) {
        throw refusal(CODE.stale, 'expectedVersion')
      }
      if (closes.closingFor(current.id, { taskSessionId: sessionId, generation }, liveDoc)) throw refusal(CODE.unavailable)
      let next = withChange(liveDoc, current, reopenedChange(current, true), at)
      const reopened = next.tasks[liveDoc.tasks.indexOf(current)]
      // Old-generation wake/admission state must not carry into the reopened generation.
      const wakes = { ...(next.wakes ?? {}) }
      delete wakes[current.id]
      next = { ...next, wakes }
      next = withActivity(next, current.id, ACTIVITY.owner, OWNER_TEXT.reopenActivity(instruction), at)
      const text = OWNER_TEXT.reopenTaskNotice(instruction)
      const noticed = withNotice(withoutTaskFacts(next, current.id), {
        noticeId, taskIds: [current.id], text, wake: true, ...reopenInstruction(reopened, instruction), ...factAddress(reopened),
      })
      // A verified reopen starts a new generation; the old generation's owner-Stop latch must not hold its instruction.
      const resumed = taskResumed(noticed, current.id, sessionId).doc ?? noticed
      return { doc: submission === undefined ? resumed : withOwnerReopen(resumed, {
        submissionId: submission.id, taskId: current.id, sessionId, expectedVersion: args.expectedVersion, instruction, noticeId,
      }) }
    })
    return {
      ...done, task: taskOut(args.taskId),
      ...(submission === undefined ? {} : { submissionId: submission.id, noticeId }),
    }
  }

  /** Reopen (reopenedChange); the owner's instruction wakes the task's own Session, else Fishball, once. */
  async function reopen(body) {
    const args = ownerArgs(body)
    const instruction = instructionOf(args.instruction)
    return reopenQueue(() => reopenControlled(args, instruction))
  }

  /**
   * U13a: the owner's first formal message sent from a closed task's own session view. The message itself is
   * the formal reopen instruction (no second prompt), and submissionId makes the reopen and its single
   * instruction delivery idempotent across a lost response. The chat first-send never takes the legacy
   * main-wake path: the view was opened for the task's committed Session, so only its controlled restore is valid.
   */
  async function reopenMessage(body) {
    if (!isRecord(body)) invalid()
    const args = ownerArgs(body)
    const sessionId = body.sessionId
    if (typeof sessionId !== 'string' || !HOST.sessionIdPattern.test(sessionId)) invalid('sessionId')
    const submissionId = submissionIdOf(body.submissionId)
    const instruction = instructionOf(body.message)
    return reopenQueue(() => reopenControlled(args, instruction, { id: submissionId, sessionId }))
  }


  return Object.freeze({ drop: (body) => ownerClose(OWNER_CLOSE.drop, ownerArgs(body)), approve, sendBack, reopen, reopenMessage })
}
