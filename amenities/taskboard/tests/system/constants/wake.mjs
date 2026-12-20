/**
 * Wakes (C §5, NTW, PW, V3 "Wakes", the wake prompt optimization): the board wake notice's parts, the entry head and
 * its predicates, the wake gap and the stored turn ends a manager setup reads.
 */
/**
 * The wake prompt optimization (the lead, 2026-12-08; design docs/design/wake-prompt-optimization §8.2–§8.6): a board
 * wake is fishball-shared's wake notice. Its headline "Task board: <n> task(s) need(s) you; the longest-standing has
 * woken you <k>× over <age>." (pluralized as the old heading was: "1 task needs you", "2 tasks need you"); "Why now: "
 * (the last turn ended and each task below still needs you); "Clears when: " (a session runs or waits, or its status
 * changes; ending the turn without an option does NOT stop it: the board wakes Fishball again as soon as it is idle
 * after each of its turns — the wake idle trigger, the owner 2026-12-10: no fixed 30 s wait any more); per entry the task id, JSON-quoted title, status, its age in that status, "woken <w>× since <age> ago",
 * the session lines as before, a "Why:" line by unit kind and lettered options listing only the moves allowedTargets
 * permits and the actions valid for the unit kind; "If nothing applies yet: " (choose blocked with a hook or watching
 * rather than ending the turn; ending it changes nothing). The old fixed per-status instruction sentences are gone, so
 * rows tell an entry's kind by its head's status and, for unattended in_progress work, by its offer to attach a session.
 */
/*
 * Superseded in part by the owner's mixed presentation (2026-12-15): one turn is one notice. A turn only one task woke
 * keeps that task's own notice unchanged (its follow-up "Task board: 1 task needs your follow-up." notice, or a watch's
 * fire as its one sentence); from two woken tasks on, one summary heading "Task board: <n> tasks need your follow-up."
 * leads one entry per task (never numbered), each head carrying "; woken <w>×" only when w ≥ 2 and "; unprocessed for
 * <age>" (since its first queued wake of the unhandled run). The old "the longest-standing has woken you <k>× over
 * <age>" headline and the per-entry "woken <w>× since <age> ago" are gone.
 */
const LABEL = Object.freeze({ why: 'Why now: ', clears: 'Clears when: ', options: 'Options:', quiet: 'If nothing applies yet: ', entryWhy: 'Why:' })
export const BOARD_WAKE = Object.freeze({
  label: LABEL,
  /** The heading line of a follow-up (one task) or of a grouped turn (n tasks). */
  heading: (n) => 'Task board: ' + n + (n === 1 ? ' task needs your' : ' tasks need your') + ' follow-up.',
  /** Any such heading line. */
  headingLine: /^Task board: \d+ tasks? needs? your follow-up\.$/,
  /** A grouped entry's tally pieces in its head; the count is written only from `countFrom` on. */
  tally: Object.freeze({ countFrom: 2, count: (w) => '; woken ' + w + '×', unprocessed: (age) => '; unprocessed for ' + age, anyCount: '; woken ', anyAge: '; unprocessed for ' }),
  /** A numbered entry ("1. ", "1) ", "#1 ") at a line start: entries are never numbered. */
  numbered: /^\s*(?:\d+[.)]|#\d+)\s/m,
  /**
   * Ending the turn does NOT stop the wake. Since the wake queue (card H, 53d84c888) the Clears-when line says it as the
   * idle rule below and the quiet exit says it outright; the old "does NOT stop it" wording is gone from Clears when.
   */
  notStopped: 'ending it changes nothing',
  /**
   * The board requests follow-up; core owns the idle handoff. (updated, FIX-WAKELOOP) A manager lane's follow-ups back
   * off after a turn that ends without acting (docs/design/wake-loop-guard); a task's own lane (clearsOwn) is unchanged.
   */
  idleRule: 'The board requests follow-up after completed turns until the work is handled (less often after a turn that ends without acting).',
  /** The prompt guide's wording of the same rule. */
  guideIdle: 'Ending a turn without acting does not clear the work.',
  /** The retired fixed-wait wordings (PW R3 "at least 30s apart", wake-unified "once you have been idle for 30s"): never shown. */
  oldGaps: Object.freeze(['at least 30s apart', 'once you have been idle for', /\b30 ?s\b/]),
  /** The quiet exit names the non-waking choices (v4 §5.2: "choose blocked with a hook"; watching and todo are gone from it). */
  quietChoices: Object.freeze(['blocked']),
  /** An option line (lettered, possibly indented). */
  option: /^\s*[A-Z]\. /,
  /** The tool an unattended in_progress task (no session) or an unstaffed step offers first. */
  attachTool: 'taskboard_attach',
  stepTool: 'taskboard_step',
  /** "repeat <k>" on an owner instruction's wake after its first delivery (k = 1 on its second wake). */
  repeat: (k) => 'repeat ' + k,
})
/**
 * NTW: an in_progress task with no running / waiting / unknown session is due (its view wake.state). Updated, v4 (the
 * owner, 2026-12-09, superseding "todo is passive"): the guide's old todo / watching sentences are gone; it tells
 * Fishball to create work blocked with a hook unless it staffs it now, and to write a watch hook for an outside event.
 * PW: the guide's persistent-wake sentence (the lead's wording of 2026-12-05, verbatim in part).
 */
export const NTW = Object.freeze({
  wakeState: Object.freeze({ notActionable: 'not-actionable', due: 'due' }),
  guide: Object.freeze({
    /** v4/P01: the main guide's persistent-follow-up and idle-rule sentence. */
    persistent: 'After a completed turn, the board normally queues one ordinary follow-up per unhandled task, including all its due steps and outstanding instructions (the persistent wake). The one exception is backoff: when a turn after the wake of a task ends with nothing about that task changed, its next follow-up waits for a growing delay instead, and if that keeps happening the board blocks it itself on a question card to the owner (a task it cannot block stops being followed up until it changes). Ending a turn without acting does not clear the work.',
    /** v4 §5.2: what the guide must say ("Create as in_progress only what you staff in this turn. Create everything else blocked with a hook…"). */
    names: Object.freeze([
      ['taskboard_project_message', /taskboard_project_message/],
      ['in_progress only for work that should start now', /in_progress only work that should start now|in_progress only what you staff/i],
      ['everything else blocked with a hook', /everything else blocked with a hook/],
    ]),
    /** The v3.2 sentences now gone. */
    gone: Object.freeze([
      'todo is passive: it is listed in your context and never starts a turn by itself, unless the user reopened it or sent it back (below).',
      'you are woken with the user\'s instruction (a reopen always has one) after each of your turns until it leaves todo',
      'for a todo or in_progress task',
      'you are woken once with the user\'s instruction',
    ]),
  }),
})
/**
 * PW R2 (the owner, 2026-12-05, revised by the lead): the stored turn/end reasons a manager setup reads. completed, and
 * a turn the host cut (aborted with cause disposed, or interrupted), are a settled stop; an error and the owner's Stop
 * (aborted with cause user, DSH.userKind) are not. `failure` is test data: the scripted model's error code.
 */
export const TURN_END = Object.freeze({ completed: 'completed', aborted: 'aborted', interrupted: 'interrupted', disposed: 'disposed', error: 'error', failure: 'fbtest-turn-failure' })
/**
 * The wake idle trigger (the owner, 2026-12-10: "不应该是回合结束 30s 后这种固定的机制…只要会话是 idle 状态就发出"): a
 * stop is evaluated as soon as Fishball is idle after its latest turn; the fixed 30 s gap (PW R3, wake-unified) is gone
 * and the board defines no gap of its own. OLD_GAP_MS is that retired gap, kept only as a bound: a wake that comes well
 * inside it proves there is no fixed wait any more.
 */
export const OLD_GAP_MS = 30_000
/** Test data: a spacing between stops or a hook interval on a fake clock (any value; once the old gap's 30 s). */
export const TEST_INTERVAL_MS = 30_000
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
})/**
 * Task Board v4 ("Decisions taken in the build" and the lead's precise requirements, 2026-12-09): the exact pieces of a
 * fired watching task's wake entry, a reopened (unarmed) one, a dependent unlocked by a fire, a migrated todo task and
 * the owner's repeated instruction.
 */
export const WATCH_WAKE = Object.freeze({
  /** The entry head of a watching task: '- Task <id> "<title>" (watching…):'. */
  head: (id, title) => HEAD + id + ' ' + JSON.stringify(title) + ' (watching',
  /** Why: its watch "<hook title>" (<hook kind>) fired <age> ago: <evidence>. */
  firedStart: (hookTitle, hookKind) => 'Why: its watch ' + JSON.stringify(hookTitle) + ' (' + hookKind + ') fired ',
  firedEvidence: (evidence) => ' ago: ' + evidence + '.',
  reaction: (note) => ' Your reaction when it fires (quoted): ' + JSON.stringify(note),
  noNote: ' It has no reaction note: react as its title says.',
  option: Object.freeze({
    /** The required task start (2026-12-16): a new session through a start (which attaches it), or an existing one attached. */
    react: 'React now → start a new session with session_start or watchdog_session_start and its taskId and, on its procedure, its stepId (the start attaches it), or taskboard_attach an existing session not yet on the task, and brief it with the reaction.',
    reactPrompt: (sessionIds) => 'React → prompt session ' + sessionIds.join(', '),
    keep: 'Reacted, keep watching → status "watching" with watch {hookId',
    drop: 'No longer wanted → status "dropped".',
  }),
  /** A watching task without an arm. Updated, A01 (the lead, 2026-12-19): new (created unarmed by taskboard_add) or reopened. */
  unarmed: 'it has no armed watch (it is new, or the owner reopened it).',
  /** A work task (or step) unlocked by the fire of watching task <id>. */
  lifted: 'the constraint you set was lifted',
  liftedBy: (id) => '(watching task ' + id + ' fired), but it is still blocked.',
  /**
   * A work task's option for an outside event (it replaced the watching option). Updated, A01 (the lead, 2026-12-19):
   * the watching task is created by taskboard_add, no longer by taskboard_write_watch_hook {task}.
   */
  workWaitOption: 'Must wait for an outside event → taskboard_add a watching task (kind and status "watching"), then status "blocked" with a "dependency" hook on it',
  /** The Why of a task migrated from todo begins with this. */
  migratedTodo: 'it was To do before Task Board v4 (no backlog status): start it, block it with a hook, or drop it; ',
  /** The owner's instruction repeated after each settled stop while its unit awaits Fishball. */
  ownerRepeat: (k) => 'Task board: repeat ' + k + " of the owner's instruction below",
  /** A fired watch notice to the card's own task Session: the watch, how it fired, its task, and P01's task callable follow-up. */
  notice: ({ hookTitle, hookKind, evidence, id, title, note }) => 'Task board: watch ' + JSON.stringify(hookTitle) + ' fired for watching task ' + id + ' '
    + JSON.stringify(title) + ' (' + hookKind + '): ' + evidence + '.' + (note ? ' Reaction (quoted): ' + JSON.stringify(note) : ' React as its title says.')
    + ' Check the external state yourself, carry out the reaction, then re-arm with taskboard_watch_own.',
  /** The watch notice's wake-cause prefix (one cause per fire: watch:<armId>). */
  cause: (armId) => 'watch:' + armId,
})
