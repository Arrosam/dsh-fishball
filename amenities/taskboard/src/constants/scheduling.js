/** Board facts, domain deadlines and worker observations. Core alone times wake handoff. */
export const PAUSE_REASON = Object.freeze({
  ownerStop: 'owner-stop',
  /** The task's manager stopped it (taskboard_task stop): held until that manager's resume, or the owner's own message there. */
  managerStop: 'manager-stop',
})

/**
 * Core's board queue capability (fishball-core main BOARD_QUEUE, restated: the amenity imports no
 * core module): the `fishballInstance` member core authenticates this plugin through. `open()`
 * gives the one-time import (core names it and checks every occurrence), the ownership lookups and
 * (S05) `taskRecoverable(taskId)` for a restart recovery fact; `setSource(view)` registers or withdraws
 * the board's source view.
 */
export const BOARD_QUEUE = Object.freeze({ member: 'boardQueue' })

/**
 * Who a board fact is published to, kept on the fact (its `recipient`) in the same commit that records it, so a retried
 * publication goes where the first attempt went. `main` (L04: a final approval's completion fact) or absent: main,
 * through `manager.enqueueWake`. `task` (split task L02):
 * only the fact's task's own Session, through core's `boardQueue.enqueueForTask`; never main, not even on a failure.
 * Split task B04: every fact the board derives for a task with its own Session (board-context.js derive) is `task`.
 * Split task A04: a watch fire notice (watches.js fire) is `task` too, addressed by card id with no main fallback.
 * PS1 Project manager facts are `project`: addressed to the task's owning Project session through core's
 * `boardQueue.enqueueForProject(projectId, events, taskId)`, which applies the per-record `{projectId, taskId}`
 * delivery stamp. Default Project (`p_default`) resolves to main at call time inside core, never to a stored
 * main session id, and never falls back to main for a non-Default Project.
 *
 * Manager outcome facts: the final-approval completion (owner.js / whole-close.js), the owner's Drop, and (PS1-WORKER)
 * a task Session's abnormal turn end (board-context.js taskFailed), each only to the owning Project (Default -> main at
 * call time). Gap (not invented here): the design's coordinator-level batched final-acceptance completion summary.
 */
export const FACT_RECIPIENT = Object.freeze({ main: 'main', task: 'task', project: 'project' })

/** L04: internal marker on a final approval's fact until its close is fully recorded (including a verified archive). */
export const COMPLETION = Object.freeze({ pending: 'completionPending' })

export const SCHEDULE = Object.freeze({
  /** Recheck a distant deadline in steps so a woken machine sees clock changes. */
  maxTimerMs: 3_600_000,
  notice: Object.freeze({ wake: 'wake:', report: 'return:', owner: 'owner:', close: 'close:', stop: 'stop:', addition: 'addition:', reopen: 'reopen:', move: 'move:', exchange: 'exchange:', failed: 'failed:', unhandled: 'unhandled:', separator: ':' }),
  /** Re-read attached targets: a session that starts by itself sends no event. */
  pollMs: 15000,
  /** Only for failed durable publication of source facts, never for delivery. */
  notifyRetry: Object.freeze({ firstMs: 5_000, maxMs: 300_000, factor: 2 }),
  /** Publisher key parts: Project facts group per record stamp (projectId + taskId), never one task's stamp for another. */
  group: Object.freeze({ project: '|project', separator: ':' }),
  factFailed: 'Task Board could not persist or publish a source fact (%s)',
})

/**
 * The wake-loop guard (FIX-WAKELOOP, owner decision 2026-12-20; docs/design/wake-loop-guard): a manager's ineffective
 * answers to one unit's wakes (its turn ended with nothing about the task changed). The owner fixed the steps (a
 * strengthened wake, then an automatic block on a question card) but no numbers; these values are this design's.
 * - `promptAfter`: from this many ineffective answers on, the unit's wake entry carries the strengthened line.
 * - `blockAfter`: at this many, a unit the status rules let block is blocked on a projected owner question (hard cap).
 * - `maxIneffective`: hard cap for a unit that cannot be blocked (a watching task): no follow-up until it changes.
 * - `backoff`: the delay of the unit's next follow-up after its n-th ineffective answer, min(maxMs, firstMs·factor^(n−1)).
 */
export const STALL = Object.freeze({
  /** A task's own Session: after this many reminders in a row that changed nothing it is reminded no more and its manager is told. */
  taskReminders: 3,
  promptAfter: 1,
  blockAfter: 2,
  maxIneffective: 4,
  backoff: Object.freeze({ firstMs: 300_000, factor: 2, maxMs: 3_600_000 }),
})
