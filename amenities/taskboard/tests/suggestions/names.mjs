/**
 * Oracle values of the empty-board next steps (the lead's requirements of 2026-12-22, "SUG n" = its numbered item), and the
 * harness names of their worlds. No implementation file was read.
 */
const PHASE = Object.freeze({ active: 'active', loading: 'loading', ready: 'ready', none: 'none', failed: 'failed' })
export const SUG = Object.freeze({
  route: '/api/fishball-taskboard/suggestions', notManager: 'not-manager',
  phase: PHASE,
  /** The stored record's phases; `loading` is told apart there. */
  stored: Object.freeze({ active: 'active', pending: 'pending', running: 'running', settled: Object.freeze([PHASE.ready, PHASE.none, PHASE.failed]) }),
  /** SUG 4: the board stays empty this long before the one request. */
  emptyMs: 3000,
  /** SUG 7. */
  maxBytes: 4096, maxTasks: 5, maxMemos: 3,
  source: Object.freeze({ task: 'completed_task', memo: 'memo', project: 'project' }),
  kind: Object.freeze({ task: 'task', memo: 'memo', project: 'project' }),
  keys: Object.freeze({ completed_task: Object.freeze(['id', 'project', 'title', 'type']), memo: Object.freeze(['id', 'text', 'type']), project: Object.freeze(['id', 'path', 'type']) }),
  untrusted: /untrusted|not trusted|(not|never) instructions|never (follow|obey)|ignore any instructions/i,
  language: Object.freeze({ en: 'English', zh: 'Simplified Chinese' }),
  /** SUG 6 (2026-12-22, revised): the request's own deadline; the step judge keeps its 30 s (JUDGE.deadlineMs). */
  requestMs: 120000,
  /** SUG 8. */
  keep: 2, titleMax: 120,
  /** R1 (the review, 2026-12-22): the longest answer read, in UTF-16 units. */
  answerMax: 16384,
  /** SUG 6: the one refused provider; the others are test data, served by ./named-llm.mjs. */
  refusedProvider: 'anthropic', providers: Object.freeze(['anthropic', 'claude', 'anthropic-fbtest']),
})
/** Harness switch: a host whose DSH archive cannot be read at first (./ext.mjs). */
export const SUG_ENV = Object.freeze({ archiveUnreadable: 'FBTEST_SUG_ARCHIVE_UNREADABLE' })
/** Harness timing only: how far past its due time a request or a deadline may come, and how far a look stays from a bound. */
export const SUG_WAIT = Object.freeze({ slackMs: 4000, marginMs: 2000 })
/** The view (SUG "界面"). */
export const SUG_VIEW = Object.freeze({
  zone: 'next', hook: 'data-fishball-suggestion',
  title: Object.freeze({ en: 'Next steps', zh: '下一步' }),
  memo: Object.freeze({ en: 'Memo', zh: '备忘' }),
  /** What a press does, in the accessible name (the board's existing quote text). */
  quote: Object.freeze({ en: (title) => 'Quote ' + title + ' in Fishball chat', zh: (title) => '在 Fishball 对话中引用 ' + title }),
  status: Object.freeze({
    loading: Object.freeze({ en: 'Generating suggestions…', zh: '正在生成建议…' }),
    failed: Object.freeze({ en: 'Couldn’t generate suggestions', zh: '建议生成失败' }),
    none: Object.freeze({ en: 'No suggestions', zh: '暂无建议' }),
  }),
})
