/**
 * Wakes (C §5, NTW, PW, V3 "Wakes", the wake prompt optimization): the board wake notice's parts, the entry head and
 * its predicates, the wake gap and the stored turn ends a manager setup reads.
 */
/**
 * The wake prompt optimization (the lead, 2026-12-08; design docs/design/wake-prompt-optimization §8.2–§8.6): a board
 * wake is fishball-shared's wake notice. Its headline "Task board: <n> task(s) need(s) you; the longest-standing has
 * woken you <k>× over <age>." (pluralized as the old heading was: "1 task needs you", "2 tasks need you"); "Why now: "
 * (the last turn ended and each task below still needs you); "Clears when: " (a session runs or waits, or its status
 * changes; ending the turn without an option does NOT stop it: it comes back after each of Fishball's turns, at least
 * 30 s apart); per entry the task id, JSON-quoted title, status, its age in that status, "woken <w>× since <age> ago",
 * the session lines as before, a "Why:" line by unit kind and lettered options listing only the moves allowedTargets
 * permits and the actions valid for the unit kind; "If nothing applies yet: " (choose blocked with a hook or watching
 * rather than ending the turn; ending it changes nothing). The old fixed per-status instruction sentences are gone, so
 * rows tell an entry's kind by its head's status and, for unattended in_progress work, by its offer to attach a session.
 */
const LABEL = Object.freeze({ why: 'Why now: ', clears: 'Clears when: ', options: 'Options:', quiet: 'If nothing applies yet: ', entryWhy: 'Why:' })
export const BOARD_WAKE = Object.freeze({
  label: LABEL,
  /** The headline: [whole, n, task(s) need(s), k, age]. */
  headline: /^Task board: (\d+) (task needs|tasks need) you; the longest-standing has woken you (\d+)× over (\d+[smhd](?: \d+[smhd])?)\.$/,
  /** The headline's start for `n` tasks. */
  headlineStart: (n) => 'Task board: ' + n + (n === 1 ? ' task needs you;' : ' tasks need you;'),
  /** Clears when: ending the turn does NOT stop the wake, and the 30 s gap. */
  notStopped: /\bnot stop/i,
  gap: /\b30 ?s\b/,
  /** The quiet exit names the non-waking choices. */
  quietChoices: Object.freeze(['blocked', 'watching']),
  /** "woken <w>× since <age> ago" on an entry. */
  woken: (w, age) => 'woken ' + w + '× since ' + age + ' ago',
  /** An option line (lettered, possibly indented). */
  option: /^\s*[A-Z]\. /,
  /** The tool an unattended in_progress task (no session) or an unstaffed step offers first. */
  attachTool: 'taskboard_attach',
  stepTool: 'taskboard_step',
  /** "repeat <k>" on an owner instruction's wake after its first delivery (k = 1 on its second wake). */
  repeat: (k) => 'repeat ' + k,
})
/**
 * NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): a todo task's view wake.state is not-actionable;
 * an in_progress task with no running / waiting / unknown session is due. PW: the guide's wake sentences (the lead's
 * wording of 2026-12-05, verbatim in part) and the old wordings, now gone.
 */
export const NTW = Object.freeze({
  wakeState: Object.freeze({ notActionable: 'not-actionable', due: 'due' }),
  guide: Object.freeze({
    wakes: 'todo is passive: it is listed in your context and never starts a turn by itself, unless the user reopened it or sent it back (below).',
    persistent: 'Unattended in_progress work and a blocked task whose hook resolved wake you again after each of your turns until you resolve them',
    reopen: 'you are woken with the user\'s instruction (a reopen always has one) after each of your turns until it leaves todo',
    oldWakes: 'for a todo or in_progress task',
    oldReopen: 'you are woken once with the user\'s instruction',
  }),
})
/**
 * PW R2 (the owner, 2026-12-05, revised by the lead): the stored turn/end reasons a manager setup reads. completed, and
 * a turn the host cut (aborted with cause disposed, or interrupted), are a settled stop; an error and the owner's Stop
 * (aborted with cause user, DSH.userKind) are not. `failure` is test data: the scripted model's error code.
 */
export const TURN_END = Object.freeze({ completed: 'completed', aborted: 'aborted', interrupted: 'interrupted', disposed: 'disposed', error: 'error', failure: 'fbtest-turn-failure' })
/** PW R3 (the owner, 2026-12-05; SCHEDULE.wakeGapMs): the minimum time between two board wakes (world.mjs wakeGap). */
export const WAKE_GAP_MS = 30_000
const HEAD = '- Task '
const SESSION_LINE = '· session '
/** Each entry of a wake text: the lines from one head up to the next head. */
const entries = (text) => {
  const out = []
  for (const line of String(text).split('\n')) {
    if (line.startsWith(HEAD)) out.push([line])
    else out.at(-1)?.push(line)
  }
  return out
}
const statusOf = (status) => '" (' + status
const optionLines = (lines) => lines.filter((line) => BOARD_WAKE.option.test(line))
/**
 * V3 "Wakes": a wake entry's head starts "- Task <id> <JSON title> (<status>" (the wake prompt optimization adds the age in
 * that status and the wake count inside the parentheses, design §8.2), and carries no percent. Predicates over a wake text:
 * `has` an entry of that status; `unattended` an in_progress entry with no session line that offers taskboard_attach;
 * `attached` an in_progress entry with a session line.
 */
export const WAKE_ENTRY = Object.freeze({
  head: (id, title, status) => HEAD + id + ' ' + JSON.stringify(title) + ' (' + status,
  percent: '%',
  entries,
  ofTask: (text, id) => entries(text).filter(([head]) => head.startsWith(HEAD + id + ' ')),
  sessionLines: (lines) => lines.filter((line) => line.trim().startsWith(SESSION_LINE)),
  optionLines,
  why: (lines) => lines.find((line) => line.trim().startsWith(LABEL.entryWhy)),
  has: (text, status) => entries(text).some(([head]) => head.includes(statusOf(status))),
  unattended: (text) => entries(text).some((lines) => lines[0].includes(statusOf('in_progress')) && !lines.some((l) => l.trim().startsWith(SESSION_LINE)) && optionLines(lines).some((l) => l.includes(BOARD_WAKE.attachTool))),
  attached: (text) => entries(text).some((lines) => lines[0].includes(statusOf('in_progress')) && lines.some((l) => l.trim().startsWith(SESSION_LINE))),
})
