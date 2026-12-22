/**
 * Procedure steps as task-like units (the owner, m06828: "一个 procedure 如果需要平行执行任务，这两个 step 要被视作两个task 来处理，
 * 分别唤醒 fishball，分别管理，区别只是两个都完成了才推进到下一步"; m06860–m06870), docs/design/taskboard-procedure §0 and the
 * lead's wake texts of 2026-12-06: each due step of the current stage is its own wake entry. The wake prompt optimization
 * (the lead, 2026-12-08; design docs/design/wake-prompt-optimization §8.3) replaced each step's fixed instruction with a
 * "Why:" line and lettered options by the step's state: a step with no session gets its task's own session started (PS1-WORKER, 2026-12-22: taskboard_task start)
 * or skips with taskboard_step; an in_progress one is judged and ended with taskboard_step (done / redo / block); a
 * blocked one whose hook resolved is staffed the same way, or ended with taskboard_step.
 */
const LEAD = 'taskboard_task {action: "start"'
const STEP = 'taskboard_step'
/** The tools a due step's options name, by the step's status. */
/**
 * v4 §4: todo is gone; a step with no session in its current run ("Needs a session", an in_progress step) offers the
 * task session's start as well: `unstaffed`.
 */
const OPTION_TOOLS = Object.freeze({ unstaffed: Object.freeze([LEAD, STEP]), in_progress: Object.freeze([STEP]), blocked: Object.freeze([STEP]) })
/** R8: the owner's sidebar status notice of one step edge (the task status names of the board). */
const SIDEBAR = Object.freeze({
  op: 'embed-ui.notify',
  label: Object.freeze({ blocked: 'Blocked' }),
  line: (label, title, step) => label + ': ' + title + ' · ' + step,
})
export const PARALLEL = Object.freeze({
  sidebar: SIDEBAR,
  optionTools: OPTION_TOOLS,
  /** Each task's follow-up has its own heading even with multiple due steps. */
  heading: 'Task board: 1 task needs your follow-up.',
  /** An entry's session and step lines start with this (two-space indent); `stepPrefix` finds a step's line. */
  bullet: '· ',
  stepPrefix: (stepId) => '· step ' + stepId + ' ',
  /** A session line's fixed start (the line goes on with its state and, when known, the last report and its age). */
  sessionStart: (sessionId, targetId) => '· session ' + sessionId + ' on ' + targetId + ':',
  /** A step line's head and its sessions part (before the judge suffixes, JUDGE.suffix). */
  stepHead: (stepId, name, status) => '· step ' + stepId + ' ' + JSON.stringify(name) + ' (' + status + ')',
  stepSessions: (sessionIds) => (sessionIds.length ? sessionIds.map((s) => 'session ' + s).join(', ') : 'no session'),
})