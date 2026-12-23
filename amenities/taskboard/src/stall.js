/**
 * The wake-loop guard (FIX-WAKELOOP, owner decision 2026-12-20; docs/design/wake-loop-guard): a manager that answers a
 * unit's wake by ending its turn with nothing about the task changed gave an ineffective answer. The unit's next
 * follow-up then backs off (STALL.backoff) and carries a strengthened line (wake.js WAKE_TEXT.stalled); at
 * STALL.blockAfter a unit the status rules let block is blocked on a projected owner question, and a unit that cannot
 * be blocked stops being followed up at STALL.maxIneffective. Pure: board-context.js derive applies it to `wakes`.
 * That is for manager lanes (main, Project sessions). A task's own Session lane counts the same way (`remindedAgain`) but ends
 * differently (owner decision 2026-12-22): no backoff and no block; at STALL.taskReminders it is reminded no more and its
 * manager is told once. The two never meet: a task with its own Session is followed up on that Session's lane alone.
 */
import { ACTIVITY, STALL_CARD } from './constants/presentation.js'
import { STALL } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { HOOK, normalizeBlock } from './blocks.js'
import { transitionRefusal } from './rules.js'
import { activeBindings, revisedUnit, settleProcedure, withActivity, withTasks, withTask } from './tasks.js'

/**
 * What a manager's handling of `task` changes: its version (any task or step change: status, block and hook, note,
 * additions, review, Project, a resolved hook), its attachments (attach and detach raise no version) or an attached
 * session's return (its binding's lastReport: a prompted session may run and return between two observations, so
 * its run alone may never be seen). The owner's rule: any such change is handling and resets the count.
 */
export const handlingMark = (doc, task) => JSON.stringify([task.version,
  activeBindings(doc, task.id).map((binding) => [binding.bindingId, binding.lastReport?.at ?? null])])

/**
 * The manager guides' rule (main's prompt.js and the Project's project-prompt.js; core's personas say the same): waiting
 * for the owner is a block with a hook, never a turn ended on a task that still wakes the manager.
 */
export const HOLD_OFF_RULE = `When the owner says to wait or hold off on a task, or you choose not to act on it this turn, set it ${STATUS.blocked} with a hook ("${HOOK.feedback}" to ask the owner, "${HOOK.time}" or "${HOOK.dependency}") before ending the turn; never end a turn while a task you manage still wakes you. A task whose wakes you answer without acting is woken less often, then the board blocks it itself on a question card to the owner.`

/** The delay of a unit's next follow-up after its `count`-th ineffective answer. */
export const backoffMs = (count) => Math.min(STALL.backoff.maxMs, STALL.backoff.firstMs * STALL.backoff.factor ** (count - 1))

/**
 * Whether the unit's last admitted wake (`wake.admission`, board-context.js settleFact) still waits for its judgement:
 * `wake.judgedSeq` is the admission last judged, or consumed unjudged by a lane turn end that was stopped, failed or
 * cut, or by a restart (board-context.js withConsumedTurn, derive): a turn the manager never completed is no answer.
 */
export const unjudged = (wake) => wake.admission !== undefined && wake.admission !== wake.judgedSeq
/** `wake` with its last admission consumed without a judgement (see unjudged). */
export const consumed = (wake) => (unjudged(wake) ? { ...wake, judgedSeq: wake.admission } : wake)

/**
 * The unit's stall after its lane's completed turn end at `at` judged its unjudged admission (`wake`: its wake
 * record; `mark`: handlingMark now, against `wake.admittedMark` from settleFact): unchanged, one more ineffective
 * answer with its follow-up due after the backoff; changed, the task was handled and the stall ends (undefined).
 * `seq` records the judged admission for diagnosis only; wake.judgedSeq decides what is judged next.
 */
export function judged(wake, mark, at) {
  if (wake.admittedMark !== mark) return undefined
  const count = (wake.stall?.count ?? 0) + 1
  return { count, seq: wake.admission, mark, dueAt: at + backoffMs(count) }
}

/**
 * What counts as progress of a task led by its own Session: everything `handlingMark` sees (a change of the task or a step,
 * a binding or its report, the task's own report), and the last exchange with its manager, whose words are new input.
 */
export const leadMark = (doc, task) => JSON.stringify([handlingMark(doc, task), task.exchanges?.at(-1)?.id ?? null, task.exchanges?.at(-1)?.state ?? null])
/**
 * A task Session's reminder is judged when the turn that took it in is over, however it ended: one cut by a restart or an
 * error was given too, and left uncounted such turns would let the reminders go on without end. Unchanged since it was
 * handed over: one more in vain; undefined otherwise. `told`: the manager heard of this run of them.
 */
export const remindedAgain = (wake, mark) => (wake.admittedMark === mark
  ? { count: (wake.stall?.count ?? 0) + 1, seq: wake.admission, mark, ...(wake.stall?.told === true ? { told: true } : {}) } : undefined)
/** `wake` with its unjudged reminder judged so. */
export function reminderJudged(wake, mark) {
  const { stall: _before, ...rest } = { ...wake, judgedSeq: wake.admission }
  const stall = remindedAgain(wake, mark)
  return stall === undefined ? rest : { ...rest, stall }
}
/** Whether a task Session has been reminded of the unit as often as it is. */
export const remindedOut = (stall) => (stall?.count ?? 0) >= STALL.taskReminders

/** Whether the stall still stands: any handling since its judgement (a changed mark) ends it. */
export const stands = (stall, mark) => stall !== undefined && stall.mark === mark
/** Whether the unit's follow-up is held: its backoff has not elapsed, or (a unit that cannot be blocked) its hard cap is reached. */
export const backingOff = (stall, at) => stall !== undefined && (stall.count >= STALL.maxIneffective || stall.dueAt > at)
/** Whether the unit's backoff elapsed at `at` with its follow-up not yet queued. */
export const elapsed = (stall, at) => stall?.dueAt !== undefined && stall.dueAt <= at && stall.count < STALL.maxIneffective
/** Whether the unit's wake entry carries the strengthened line. */
export const strengthened = (stall) => (stall?.count ?? 0) >= STALL.promptAfter
/**
 * The earliest backoff deadline after `since` (the scheduler's timer), else undefined. `since`: when the last
 * evaluation that could resume a unit started (scheduler.js). A deadline already passed but not yet seen by such an
 * evaluation keeps its turn (a zero delay): recomputing the timer never loses it, as a strictly future filter did when
 * a reschedule cleared the timer between the deadline and its callback. One that was seen and still waits is held for
 * another reason (a pending follow-up, a hold, its sessions), whose own change evaluates again, so it is not
 * rescheduled: no zero-delay spin. Never scheduled: a unit at its hard cap, or any while the owner's Stop pauses the
 * board (lifting it is a board write, which evaluates).
 */
export function nextDue(doc, since) {
  if (doc.paused) return undefined
  const times = Object.values(doc.wakes).map((wake) => wake.stall)
    .filter((stall) => stall !== undefined && stall.count < STALL.maxIneffective && Number.isFinite(stall.dueAt) && stall.dueAt > since)
    .map((stall) => stall.dueAt)
  return times.length ? Math.min(...times) : undefined
}

/**
 * Whether the board may block `unit` of `task` itself now (`own`: the unit's own sessions): exactly when the status
 * rules let its manager do so (a task's move, an unlocked unit's same-status re-block, or a step's block).
 */
export const blockable = (task, unit, own) => transitionRefusal({ task: unit, to: STATUS.blocked, sessions: own }) === undefined

/** Whether `count` ineffective answers make the board block the unit now. */
export const blocksNow = (stall) => stall !== undefined && stall.count >= STALL.blockAfter

const nameOf = (task, unit) => JSON.stringify(task.title) + (unit === task ? '' : ' · ' + JSON.stringify(unit.name))

/**
 * `doc` with `unit` of `task` blocked by the board on one projected owner question (the ordinary userFeedback hook,
 * normalizeBlock), after `count` ineffective answers, worded in `language` (en/zh, src/language.js). A standing owner
 * instruction's own words (`instruction`: Send back or Reopen, wake.owner.words) are quoted in the question, since the block ends
 * its repeats. A step's status follows its procedure in the same commit (settleProcedure), as a manager's step block does.
 */
export function stallBlocked(doc, task, unit, { count, at, newId, language, instruction }) {
  const copy = STALL_CARD.copy[language]
  const question = copy.question(nameOf(task, unit)) + (instruction === undefined ? '' : copy.instruction(instruction))
  const block = normalizeBlock(doc, task, { reason: copy.reason(count), hook: { kind: HOOK.feedback, question: { question } } }, at, newId)
  // A step's move drops its old payloads (procedures.js changedStep); an unlocked step's re-block keeps them, as taskboard_step does.
  const revised = revisedUnit(task, unit, { status: STATUS.blocked, block }, at, unit !== task && unit.status !== STATUS.blocked)
  const next = withTasks(doc, withTask(doc, task, revised).tasks, { at })
  return withActivity(unit === task ? next : settleProcedure(next, task.id, at), task.id, ACTIVITY.status, copy.reason(count), at)
}
