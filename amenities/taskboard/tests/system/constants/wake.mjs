/**
 * Wakes (C §5, NTW, PW, V3 "Wakes"): the fixed entry texts, the entry head, the wake gap and the stored turn ends a
 * manager setup reads.
 */
/**
 * C §5: the fixed per-entry instructions, verbatim. PW (the owner's persistent-wake decision of 2026-12-05, the lead's
 * wording of the same day): the todo entry, carried while an owner instruction (Reopen, Send back) stands, and the
 * entry of a blocked task whose hook resolved (it now wakes on its own).
 */
export const WAKE_TEXT = Object.freeze({
  todo: 'Attach a managed session to this task (taskboard_attach) to start it; the host moves it to in_progress on attach, and you cannot set in_progress yourself. Until it leaves todo, the owner\'s instruction wakes you again after each of your turns. You may also mark it dropped.',
  blocked: 'Constraint lifted, task still blocked. Review the condition and move the task forward.',
  inProgress: 'No attached session is running. Mark this task blocked, awaiting_review, done or dropped, or prompt its attached session(s) to continue (a running session keeps the task in_progress).',
  noAttachment: ' Attach a session first if continuing.',
})
/**
 * NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): a todo task never wakes Fishball, whatever its
 * routine; its view wake.state is not-actionable (held / expired / waiting-for-owner still take precedence); only an
 * in_progress task with no running / waiting / unknown session wakes (its view due when nothing gates it). The owner's
 * Reopen sends exactly one wake of its own. Fishball's guide and taskboard_set_routine's description say so (the
 * lead's texts of the same day, quoted verbatim in part).
 */
export const NTW = Object.freeze({
  wakeState: Object.freeze({ notActionable: 'not-actionable', due: 'due' }),
  /** PW (the lead's guide wording of 2026-12-05, verbatim in part). */
  guide: Object.freeze({
    wakes: 'todo is passive: it is listed in your context and never starts a turn by itself, unless the user reopened it or sent it back (below).',
    persistent: 'Unattended in_progress work and a blocked task whose hook resolved wake you again after each of your turns until you resolve them',
    reopen: 'you are woken with the user\'s instruction (a reopen always has one) after each of your turns until it leaves todo',
    /** The old wordings, now gone. */
    oldWakes: 'for a todo or in_progress task',
    oldReopen: 'you are woken once with the user\'s instruction',
  }),
  setRoutine: Object.freeze({ only: 'Only an in_progress task wakes you', todo: 'A todo task never wakes you, with or without a routine.' }),
})
/**
 * PW R2 (the owner, 2026-12-05, revised by the lead the same day): the stored turn/end reasons a manager setup reads.
 * completed, and a turn the host cut (aborted with cause disposed, or interrupted), are a settled stop; an error and the
 * owner's Stop (aborted with cause user, DSH.userKind) are not. `failure` is test data: the scripted model's error code.
 */
export const TURN_END = Object.freeze({ completed: 'completed', aborted: 'aborted', interrupted: 'interrupted', disposed: 'disposed', error: 'error', failure: 'fbtest-turn-failure' })
/**
 * PW R3 (the owner, 2026-12-05; SCHEDULE.wakeGapMs): the minimum time between two board wakes. A stop inside it defers
 * the wake to the gap's end. The harness waits out its remainder before an owner turn (world.mjs wakeGap).
 */
export const WAKE_GAP_MS = 30_000
/**
 * V3 "Wakes": a wake entry's head, with no percent (the title JSON-quoted as before), and the sentences of the manager
 * guide (the lead's wording, verbatim) and the words it must no longer teach.
 */
export const WAKE_ENTRY = Object.freeze({ head: (id, title, status) => '- Task ' + id + ' ' + JSON.stringify(title) + ' (' + status + '):', percent: '%' })
