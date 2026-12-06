/**
 * Parallel procedure steps (the owner, m06828: "一个 procedure 如果需要平行执行任务，这两个 step 要被视作两个task 来处理，分别唤醒
 * fishball，分别管理，区别只是两个都完成了才推进到下一步"), with the lead's contract of 2026-12-06 (PS §n): each open step of the
 * current stage wakes Fishball on its own entry (PS §1–§3), steps are managed one by one (PS §4), the stage advances only
 * when every step is done or skipped (PS §5), and each open step carries its own wake view (PS §6). Verbatim texts.
 */
const INDENT = '  '
/** PS §6: a step's wake.state (its reason is the same string). */
const STEP_WAKE = Object.freeze({
  nextStep: 'next-step', due: 'due', running: 'running', waiting: 'waiting-for-owner', unknown: 'unknown',
  paused: 'paused', notActionable: 'not-actionable',
})
/** PS §2: the fixed instruction of a due step with no session (none) and with only idle sessions (idle). */
const INSTRUCTION = Object.freeze({
  none: 'This procedure step has no session. Attach a new managed session to it (taskboard_attach with stepId), or skip or redo it with taskboard_step.',
  idle: 'No session of this procedure step is running and the step is not finished. Prompt its session to continue, or end the step with taskboard_step (done, skip or redo).',
})
export const PARALLEL = Object.freeze({
  wake: STEP_WAKE,
  instruction: INSTRUCTION,
  /** PS §2: the notice's heading counts entries ("2 tasks need you" for two due steps of one task). */
  heading: (n) => 'Task board: ' + n + (n === 1 ? ' task needs you.' : ' tasks need you.'),
  /** PS §2: an entry's session and step lines start with this (two-space indent); `stepPrefix` finds a step's line. */
  bullet: '· ',
  stepPrefix: (stepId) => '· step ' + stepId + ' ',
  /**
   * PS §2: one due step's entry, line by line: the head, one line per own attached session (all idle when due), the step
   * line, the instruction. `sessions`: [[sessionId, targetId]].
   */
  entry: ({ head, stepId, name, sessions }) => [
    head,
    ...sessions.map(([sessionId, targetId]) => INDENT + '· session ' + sessionId + ' on ' + targetId + ': idle'),
    INDENT + '· step ' + stepId + ' ' + JSON.stringify(name) + ' (open): ' + (sessions.length ? sessions.map(([s]) => 'session ' + s).join(', ') : 'no session'),
    sessions.length ? INSTRUCTION.idle : INSTRUCTION.none,
  ],
})
