/**
 * Vocabulary for the persona bold-text rule cases (R-B4; README.md beside this file).
 *
 * The requirement: in bold text, Chinese punctuation goes outside the `**` markers, because DSH's
 * chat renderer leaves `**还在进行中：**dsh` unclosed (asterisks shown) and renders
 * `**还在进行中**：dsh` bold. The persona (core's src/persona.js, its PERSONA_ROLE data export) carries
 * the rule line with both forms of the example. Every value here is the requirement's example or
 * fixture text, or the shape of DSH's own shipped web frontend bundle.
 */
import path from 'node:path'

/** fishball-core's folder (tests/persona/ is two levels below it). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

export const PERSONA_BOLD = Object.freeze({
  /** The persona module as the plugin ships it (data exports only are read). */
  module: path.join(PACKAGE_DIR, 'src', 'persona.js'),
  roleExport: 'PERSONA_ROLE',
  lineBreak: '\n',
  /** The bold marker, and the two forms of the requirement's example: to write, and not to write. */
  marker: '**',
  asterisk: '*',
  /** The example's words and its Chinese punctuation mark (the full-width colon, U+FF1A). */
  words: '还在进行中',
  punct: '：',
  good: '**还在进行中**：',
  bad: '**还在进行中：**',
})


/** The mdast node types the bold checks read. */
export const MDAST = Object.freeze({ text: 'text', strong: 'strong' })

/** Characters that may follow the punctuation, by class (the renderer decides by what follows a closing marker). */
export const AFTER_PUNCT = Object.freeze({
  latin: 'dsh',
  upper: 'DSH',
  digit: '1',
  accented: 'é',
  cyrillic: 'ж',
  chinese: '好',
  space: ' dsh',
  end: '',
  asciiPunct: '.',
})
/** After which the unclosed form stays unclosed (a letter or digit follows the closing marker), and after which it closes. */
export const AFTER_WORD = Object.freeze(['latin', 'upper', 'digit', 'accented', 'cyrillic'])
export const AFTER_NON_WORD = Object.freeze(['chinese', 'space', 'end', 'asciiPunct'])

/** Chinese (full-width and CJK) punctuation marks: the persona rule covers these. */
export const CHINESE_PUNCT = Object.freeze(['，', '。', '！', '？', '；', '：', '、', '）', '」', '”', '…', '—', '（', '【', '》'])
/**
 * Required task start (2026-12-16): the start rule the persona and the fishball-task-dispatch skill
 * both state. Names are the requirement's own words.
 */
export const TASK_START_RULE = Object.freeze({
  skillFile: path.join(PACKAGE_DIR, 'src', 'skills', 'fishball-task-dispatch', 'SKILL.md'),
  /** The skill's sections start at a level-2 heading. */
  sectionBreak: '\n## ',
  /** Watchdog's start left with dsh-connector-watchdog (owner decision, PS1-ADVISOR): session_start alone. */
  startTools: Object.freeze(['session_start']),
  /**
   * C3 (the owner, 2026-12-20: "主会话应该是无法开启会话的，而 Project 会话才能开启会话"): main cannot start sessions, so the
   * start rule moved from main's persona to the Project persona (`projectRoleExport`), which names only `session_start`:
   * no role is offered the Watchdog start any more. Main's persona names a start only to say it has none.
   */
  projectRoleExport: 'PROJECT_PERSONA_ROLE',
  projectStartTools: Object.freeze(['session_start']),
  watchdogStart: 'watchdog_session_start',
  /** A main-persona line naming a start may only say main cannot start / has none, and that Project sessions start. */
  mainCannot: /\b(cannot|no)\b[^.]*\bsession_start\b|\bcannot start sessions\b/i,
  projectsStart: /\bonly Project sessions start\b/i,
  /**
   * The skill's rule passage since the same correction: it names only `session_start` (`projectStartTools`), never the
   * Watchdog start, and states who starts sessions: only a Project session or a task's own task session, never main.
   */
  skillWhoStarts: /\bonly a Project session\b[^.]*\btask['’]s own task session\b[^.]*\bstarts sessions\b/i,
  skillMainCannot: /\bmain cannot start sessions\b/i,
  taskId: 'taskId',
  attachTool: 'taskboard_attach',
  genericLoader: /use the skill tool/i,
  /** One rule per row: [row name, pattern a passage of the rule must match]. */
  rules: Object.freeze([
    ['taskId required', /\brequire[sd]?\b[^.]*\btaskId\b/i],
    ['stepId optional', /\bstepId\b[^.]*\boptional\b/i],
    ['stepId follows taskboard_attach', /\bstepId\b[^.]*\bfollows\b[^.]*taskboard_attach/i],
    ['unfinished procedure needs the step', /\bunfinished procedure\b[^.]*\bneeds?\b[^.]*\bstep/i],
    ['the start attaches the new session', /\bstart itself attaches\b[^.]*\bnew session\b/i],
    ['no attach for a session just started', /\bnever call\b[^.]*taskboard_attach[^.]*\bjust started\b/i],
    ['a second attach is refused', /\bsecond attach\b[^.]*\brefused\b/i],
    ['board-not-loaded is retryable', /\bboard-not-loaded\b[^.]*\bretryable\b/i],
    ['no replacement session in another folder', /\bnever start a replacement session in another folder\b/i],
  ]),
  /** A sentence naming the attach tool may only forbid calling it. */
  sentenceBreak: /(?<=[.:;])\s+/,
  forbids: /\b(never|not)\b/i,
  call: /\bcall\b/i,
  /**
   * Rules the change must keep (the Project persona since C3, then the skill). The Watchdog start line ("Pass the same
   * arguments plus purpose and approvable scope.") is gone with C3: no role is offered watchdog_session_start.
   */
  keptPersona: Object.freeze([
    'Never substitute another folder or Ungrouped.',
    'On workspaceError, report the failure and existing session ID; do not start a replacement.',
  ]),
  keptSkill: Object.freeze([
    '(`STEP_ALREADY_STAFFED`)',
    '**its own step**',
    'Omit `stepId` when there is no unfinished procedure.',
    'release it with `session_release`. Never give it a second unit.',
  ]),
})

/** Texts for the sentence-level cases. */
export const BOLD_SENTENCES = Object.freeze({
  midLine: Object.freeze({ text: '状态：**还在进行中**：dsh 继续', strong: Object.freeze(['还在进行中']) }),
  twoBold: Object.freeze({ text: '**还在进行中**：dsh 和 **另一个**：abc', strong: Object.freeze(['还在进行中', '另一个']) }),
  list: Object.freeze({ text: '- **还在进行中**：dsh\n- **完成**：x', strong: Object.freeze(['还在进行中', '完成']) }),
})