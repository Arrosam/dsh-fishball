/**
 * The step judge (C §7 as rewritten by the owner's decision Q16 "去掉，只做步骤判断", relayed by the lead on 2026-12-07,
 * "Procedure auto-judge"; J §n below is that requirement's section): the step field autoJudge, taskboard_step redo's note,
 * the judge request and its one forced tool call, the skip and failure words, the activity line and the wake-line suffixes.
 * The note-append auto-update is gone (J §0): no oracle of it remains.
 */
import { unique } from './harness.mjs'

const VERDICT = Object.freeze({ done: 'done', redo: 'redo', unsure: 'unsure' })
export const JUDGE = Object.freeze({
  /** J §1, §2: autoJudge and a redo note are trimmed strings of 0–1000 code points. */
  autoJudgeMax: 1000, redoNoteMax: 1000,
  field: Object.freeze({ autoJudge: (i, j) => 'stages[' + i + '].steps[' + j + '].autoJudge', note: 'note', inline: 'tasks[0].procedure.' }),
  /**
   * J §4 as narrowed by R3 (the review findings, 2026-12-07): the one user message is exactly {instruction, autoJudge, run,
   * report, targets}; targets are {id, name} with per-request keys S1, S2, … (no real step id, task, stage or review flag).
   */
  userRole: 'user', textBlock: 'text',
  requestKeys: Object.freeze(['autoJudge', 'instruction', 'report', 'run', 'targets']),
  targetKeys: Object.freeze(['id', 'name']),
  targetKey: (n) => 'S' + n,
  realStepId: 'ps_',
  /** J §4: the escaped characters of the user text and their JSON escapes. */
  escaped: Object.freeze([['<', '\\u003c'], ['｜', '\\uff5c']]),
  /** J §4: the one tool and its schema. */
  tool: 'step_transition',
  verdict: VERDICT,
  verdicts: Object.freeze([VERDICT.done, VERDICT.redo, VERDICT.unsure]),
  argKeys: Object.freeze(['note', 'redoStepId', 'verdict']),
  required: Object.freeze(['verdict', 'note']),
  noteMin: 1, noteMax: 1000,
  /** J §4: the input budget (UTF-8 bytes of system + user text + the tools JSON); a ~20 KB report fits. */
  inputBudgetBytes: 32768, fittingReportBytes: 20000,
  /** J §4: the model deadline (≈30 s), J §6: the wake hold is bounded by it. */
  deadlineMs: 30000,
  /** J §3: the skip words (activity kind skip). */
  skip: Object.freeze({ notCompleted: 'not-completed', truncated: 'truncated', emptyReport: 'empty-report', notCurrent: 'not-current', stale: 'stale', off: 'off' }),
  /** R1: the turn's own final message counts only when its turnFinal.reason is this. */
  completedReason: 'completed', maxTokensReason: 'max-tokens',
  /** J §4: model failures handed off as unsure with the word as note. */
  failure: Object.freeze({ modelUnavailable: 'model-unavailable', timeout: 'timeout', rateLimited: 'rate-limited', modelFailed: 'model-failed', inputBudget: 'input-budget', invalidOutput: 'invalid-output' }),
  activityKind: Object.freeze({ skip: 'skip', update: 'update' }),
  /** J §5: the one activity line of a judged outcome. */
  linePrefix: 'step-judge ',
  line: (verdict, stepId, note) => 'step-judge ' + verdict + ' ' + stepId + ' ' + JSON.stringify(note),
  /**
   * J §6: a step line's suffixes in a wake notice, in this order, each only when present (run only above 1); P2b: a
   * handed-off redo names its real target.
   */
  suffix: ({ run, autoJudge, note, handoff }) => [
    run > 1 ? ' · run ' + run : '',
    autoJudge ? ' · auto-judge ' + JSON.stringify(autoJudge) : '',
    note ? ' · redo note ' + JSON.stringify(note) : '',
    handoff ? ' · step judge: ' + handoff.verdict + ' ' + JSON.stringify(handoff.note) + (handoff.redoStepId ? ' (redo ' + handoff.redoStepId + ')' : '') : '',
  ].join(''),
})
/** A step's run count as read: a stored step without run reads 1 (J §2). */
export const runOf = (step) => step?.run ?? 1
/** Test data of the judge rows: the scripted replies' pieces and failures (fake-llm step kinds), texts of a given size. */
export const JUDGE_FIXTURE = Object.freeze({
  failCode: 'fbtest-judge-failure',
  /** DSH dsh-llm error.ts: the canonical rate-limit code, with the HTTP status a provider gives it. */
  rateLimit: Object.freeze({ code: 'RATE_LIMIT', status: 429 }),
  wrongTool: 'taskboard_step', extraKey: 'fbtestExtra', blank: '   ', badVerdict: 'approve',
  reasoning: 'fbtest weighing the report', prose: 'fbtest the step looks done', unknownChunk: 'fbtest-unknown-chunk',
  /** A unique note. */
  note: (label) => 'fbtest verdict ' + label + ' ' + unique(),
  autoJudge: (label) => 'fbtest judge ' + label + ' ' + unique(),
  /** Exactly n code points (an astral symbol each after a unique ASCII head). */
  codePointsOf: (n, symbol = '🐟') => { const head = 'fbtest ' + unique() + ' '; return head + symbol.repeat(n - head.length) },
  /** A report of about n UTF-8 bytes carrying the characters the request escapes. */
  reportOf: (n) => { const head = 'fbtest report <tag> ｜ ' + unique() + ' '; return head + 'r'.repeat(Math.max(0, n - head.length)) },
})