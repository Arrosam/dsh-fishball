/** C §7: the auto-updater's request and answer, and the scripted updater's test data. */
import { unique } from './harness.mjs'

/**
 * C §7 (the 2026-11-29 rewrite, lines 234-250; the user: "a simple single-turn request that only updates
 * the task board"): the request's user JSON and its rows, the only accepted answer's keys, the bounds of
 * noteAppend, and the fixed skip words of the task's activity.
 */
export const UPDATER = Object.freeze({
  requestKeys: Object.freeze(['report', 'tasks']),
  /** V3: the request's task rows carry no progress. */
  taskKeys: Object.freeze(['id', 'note', 'status', 'title']),
  userRole: 'user',
  noteMaxChars: 400,
  skip: Object.freeze({ invalidOutput: 'invalid-output', stale: 'stale' }),
})
/** Test data of the updater rows (the scripted reply's tool call and error code; fake-llm step kinds). */
export const UPDATER_FIXTURE = Object.freeze({
  tool: 'taskboard_update', failCode: 'fbtest-updater-failure', maxTokens: 'max-tokens',
  /** A note of exactly n characters, unique per call. */
  noteOf: (n) => { const head = 'fbtest note ' + unique() + ' '; return (head + 'x'.repeat(Math.max(0, n - head.length))).slice(0, n) },
  blank: '   ', fence: '```json\n', fenceEnd: '\n```', around: 'fbtest here is the patch: ', extraKey: 'fbtestExtra',
  /** V3: progress in an answer row rejects the whole answer, whatever its value. */
  progressValues: Object.freeze([['0', 0], ['50', 50], ['null', null]]),
})
