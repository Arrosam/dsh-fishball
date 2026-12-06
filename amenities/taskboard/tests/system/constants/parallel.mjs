/**
 * Procedure steps as task-like units (the owner, m06828: "一个 procedure 如果需要平行执行任务，这两个 step 要被视作两个task 来处理，
 * 分别唤醒 fishball，分别管理，区别只是两个都完成了才推进到下一步"; m06860–m06870), docs/design/taskboard-procedure §0 and the
 * lead's wake texts of 2026-12-06: each due step of the current stage is its own wake entry with an instruction by its
 * status. Verbatim texts.
 */
const INDENT = '  '
/** §0: the fixed instruction of a due step, by the step's status (blocked: its hook resolved). */
const INSTRUCTION = Object.freeze({
  // Updated, the procedure auto-judge (the lead's verbatim texts of 2026-12-07, design ARCHITECTURE §4): todo briefs with the
  // redo note; in_progress judges the last report against the instruction.
  todo: 'This procedure step has no session. Attach a new managed session to it (taskboard_attach with stepId) and brief it with the step\'s redo note, if any, or skip or redo it with taskboard_step.',
  in_progress: 'No session of this procedure step is running and the step is not finished. Judge its last report against the step\'s instruction (and the step judge\'s note, if any): met, taskboard_step done; unfinished, prompt its session; the work must be redone, taskboard_step redo the step to rework with a note instead of done, then attach a new session and brief it.',
  blocked: 'Constraint lifted, step still blocked. Attach or prompt its session, or end the step with taskboard_step.',
})
/** R8: the owner's sidebar status notice of one step edge (the task status names of the board). */
const SIDEBAR = Object.freeze({
  op: 'embed-ui.notify',
  label: Object.freeze({ blocked: 'Blocked' }),
  line: (label, title, step) => label + ': ' + title + ' · ' + step,
})
export const PARALLEL = Object.freeze({
  sidebar: SIDEBAR,
  instruction: INSTRUCTION,
  /** The notice's heading counts tasks, not entries (R9: one task with two due steps reads "1 task needs you"). */
  heading: (n) => 'Task board: ' + n + (n === 1 ? ' task needs you.' : ' tasks need you.'),
  /** An entry's session and step lines start with this (two-space indent); `stepPrefix` finds a step's line. */
  bullet: '· ',
  stepPrefix: (stepId) => '· step ' + stepId + ' ',
  /**
   * One due step's entry, line by line: the head, one line per own attached session (all idle when due), the step line
   * with the step's status, the instruction by that status. `sessions`: [[sessionId, targetId, lastReport text?]] (a
   * binding with a recorded return appends '; last report <JSON>', the lead 2026-12-07); `suffix`: the step line's
   * judge suffixes (JUDGE.suffix, the procedure auto-judge of 2026-12-07).
   */
  entry: ({ head, stepId, name, status, sessions, suffix = '' }) => [
    head,
    ...sessions.map(([sessionId, targetId, report]) => INDENT + '· session ' + sessionId + ' on ' + targetId + ': idle' + (report === undefined ? '' : '; last report ' + JSON.stringify(report))),
    INDENT + '· step ' + stepId + ' ' + JSON.stringify(name) + ' (' + status + '): ' + (sessions.length ? sessions.map(([s]) => 'session ' + s).join(', ') : 'no session') + suffix,
    INSTRUCTION[status],
  ],
})