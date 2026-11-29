/**
 * Oracle values of the fishball-taskboard row cases, each with its source:
 * - SPEC n: the requirements of the per-session rewrite (.runtime-smoke/SPEC.md, relayed by the lead,
 *   2026-11-29), item n;
 * - DOC §n: docs/plugins/fishball-taskboard.md (rewritten 2026-11-29); the board rules (§2 limits,
 *   §3 tool forms, §4 POST, §5 the user-edit message) are those of the old design, kept;
 * - DESIGN: docs/proposals/general-taskboard/ (host-contract.md, goal-continuation.md,
 *   goal-takeover.md);
 * - CORE: fishball-core's published contracts (contracts/index.d.ts, ui.d.ts, ask-card.d.ts);
 * - DSH: the installed DSH's own vocabulary (event types, failure codes, row ids).
 * No file of this package other than package.json and cordis.patch.yml was read, and of index.js
 * only its exported names.
 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

/** The package under test and its public files. */
export const SUBJECT = Object.freeze({
  dir: PACKAGE_DIR,
  name: 'fishball-taskboard',
  entry: path.join(PACKAGE_DIR, 'index.js'),
  /** SPEC 1: the row injects storage, storageDomain, connection and agents. */
  inject: Object.freeze(['agents', 'connection', 'storage', 'storageDomain']),
  patch: path.join(PACKAGE_DIR, 'cordis.patch.yml'),
  manifest: path.join(PACKAGE_DIR, 'package.json'),
  patchRow: Object.freeze({ id: 'fishball-taskboard', name: 'fishball-taskboard' }),
  clientPlatform: 'web',
  clientExport: './client',
  encoding: 'utf8',
})

/** SPEC 12 / DSH: the native Goal rows the bundle patch disables, and the stand-in. */
export const TAKEOVER = Object.freeze({
  disabledRows: Object.freeze([
    Object.freeze({ id: 'goal-round-driver', name: '@deepseek-ai/dsh-goal-round-driver' }),
    Object.freeze({ id: 'ui-goal', name: '@deepseek-ai/dsh-client-ui-goal' }),
  ]),
  command: 'goal',
  commandLine: '/goal fbtest objective for the stand-in',
  definitionId: 'fishball-taskboard:goal',
  success: 'success',
  /** SPEC 12: the stand-in's success text points to the task board. */
  pointsTo: /task board/i,
  goalTools: Object.freeze(['get_goal', 'create_goal', 'update_goal']),
})

/** SPEC 2 / DOC §3: the tools and their refusal codes. */
export const TOOL = Object.freeze({ read: 'taskboard_read', add: 'taskboard_add', update: 'taskboard_update', memo: 'taskboard_memo', resolveReview: 'taskboard_resolve_review' })
export const TOOLS = Object.freeze(Object.values(TOOL))
export const CODE = Object.freeze({
  noSession: 'no-session', invalidInput: 'invalid-input', notFound: 'not-found', limitReached: 'limit-reached',
  stale: 'stale', selfReview: 'self-review', unavailable: 'board-unavailable',
  /** AR 5: any taskboard_update of a task that is awaiting_review. */
  awaitingReview: 'awaiting-review',
})

/**
 * DOC §2 and AR 1 (the awaiting-review change, the lead 2026-11-29, "AR n" below: a task is either
 * awaiting review or in progress, never both; only the owner's confirm makes it done): the statuses.
 */
export const STATUS = Object.freeze({ todo: 'todo', inProgress: 'in_progress', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped' })
export const STATUSES = Object.freeze(Object.values(STATUS))
/** AR 7: unfinished counts awaiting_review too. */
export const UNFINISHED = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview])
/** AR 5: what an agent's tools may write directly (done is a review; awaiting_review is never the agent's). */
export const AGENT_WRITTEN = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.dropped])
/** AR 5: every tool description that names awaiting_review. */
export const AWAITING_MENTION = new RegExp(STATUS.awaitingReview)
/** SPEC 7: what a continue may target. */
export const ACTIONABLE = Object.freeze([STATUS.todo, STATUS.inProgress])
export const NOT_A_STATUS = 'finished'
export const TASK_DEFAULT = Object.freeze({ status: STATUS.todo, progress: 0, note: '', parentId: null })
export const TASK_KEYS = Object.freeze(['createdAt', 'id', 'note', 'parentId', 'progress', 'status', 'title', 'updatedAt'])
export const MEMO_KEYS = Object.freeze(['createdAt', 'id', 'text', 'updatedAt'])
export const CREATED_KEYS = Object.freeze(['id', 'parentId', 'title'])
/** DOC §3: taskboard_read's members. */
export const READ_KEYS = Object.freeze(['memos', 'ok', 'reviews', 'revision', 'tasks', 'unfinished'])
/** SPEC 4: GET board's members. */
export const BOARD_KEYS = Object.freeze(['judgeVersion', 'memos', 'ok', 'reviews', 'revision', 'sessionId', 'tasks', 'unfinished'])
/** SPEC 4: the board view the SSE default frames carry (GET's body). */
export const POST_TASK_KEYS = Object.freeze(['id', 'parentId', 'title', 'note', 'status', 'progress'])
export const POST_MEMO_KEYS = Object.freeze(['id', 'text'])
export const SAVE_KEYS = Object.freeze(['changed', 'notified', 'ok', 'revision'])
export const REVISION = Object.freeze({ initial: 0, step: 1 })

/** SPEC 3: a review as read and GET list it. */
export const REVIEW = Object.freeze({
  keys: Object.freeze(['createdAt', 'reviewId', 'reviewVersion', 'suggestion', 'taskId', 'proposedBy']),
  optionalKeys: Object.freeze(['evidence']),
  by: Object.freeze({ tool: 'tool', judge: 'judge', legacy: 'legacy' }),
  decision: Object.freeze({ confirm: 'confirm', reject: 'reject' }),
})

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
export const ID = Object.freeze({ task: new RegExp('^t_' + UUID + '$'), memo: new RegExp('^m_' + UUID + '$'), taskPrefix: 't_', memoPrefix: 'm_' })

/** DOC §2 limits (PENDING (limits)), code points after trimming; depth: top level = 1. */
export const LIMIT = Object.freeze({
  title: Object.freeze({ min: 1, max: 200 }),
  note: Object.freeze({ min: 0, max: 2000 }),
  memo: Object.freeze({ min: 1, max: 4000 }),
  tasks: 500,
  memos: 200,
  depth: 5,
  progress: Object.freeze({ min: 0, max: 100 }),
})

/** DOC §3/§4: the refusal field paths. */
export const FIELD = Object.freeze({
  tasks: 'tasks', memos: 'memos', depth: 'depth', id: 'id', parentId: 'parentId', text: 'text', delete: 'delete',
  title: 'title', note: 'note', status: 'status', progress: 'progress', baseRevision: 'baseRevision', session: 'session',
  updateNone: 'title|note|status|progress',
  nested: (indexes, key) => 'tasks' + indexes.map((index, level) => (level === 0 ? '' : '.subtasks') + '[' + index + ']').join('') + (key === undefined ? '' : '.' + key),
  item: (list, index, key) => list + '[' + index + '].' + key,
  anyParentId: /^tasks\[\d+\]\.parentId$/,
})
export const UNKNOWN_KEY = 'colour'

/** SPEC 4: the routes (each takes ?session=ID) and the HTTP answers. */
export const ROUTE = Object.freeze({
  board: '/api/fishball-taskboard/board',
  events: '/api/fishball-taskboard/events',
  review: '/api/fishball-taskboard/review',
  judge: '/api/fishball-taskboard/judge',
  settings: '/api/fishball-taskboard/judge/settings',
  resume: '/api/fishball-taskboard/judge/resume',
  sessionParam: 'session',
  contentType: 'content-type',
  json: 'application/json',
  get: 'GET',
  post: 'POST',
  status: Object.freeze({ ok: 200, badRequest: 400, notFound: 404, conflict: 409, unavailable: 503 }),
  judgeEvent: 'judge',
  sse: Object.freeze({ data: 'data:', event: 'event:', frameEnd: '\n\n', lineEnd: '\n' }),
})
/** SPEC 4: GET judge's members, and its nested members. */
export const JUDGE_VIEW = Object.freeze({
  keys: Object.freeze(['gates', 'global', 'intent', 'last', 'mode', 'models', 'ok', 'pause', 'session', 'sessionId', 'stall']),
  gates: Object.freeze(['goal', 'humanFirst']),
  gateKeys: Object.freeze(['missing', 'ok']),
  modelKeys: Object.freeze(['model', 'name', 'provider', 'providerName']),
  mode: Object.freeze({ automatic: 'automatic', manual: 'manual' }),
  follow: 'follow',
  stallLimit: 3,
  outcome: Object.freeze({ accepted: 'accepted', rejected: 'rejected', skipped: 'skipped' }),
  /** SPEC 7, SPEC 10, DOC §8: the reasons the requirements name. */
  reason: Object.freeze({ invalidOutput: 'invalid-output', paused: 'paused', busy: 'busy', superseded: 'superseded' }),
  /** SPEC 10: the latched pause reasons. */
  pause: Object.freeze({ human: 'human', interrupt: 'interrupt', waiting: 'waiting', error: 'error', quota: 'quota', stall: 'stall', waitHuman: 'wait-human', goalImport: 'goal-import', deliveryUnknown: 'delivery-unknown' }),
})
/** Session ids a route refuses: malformed (400) and well formed but unknown (404). */
export const SESSION_ID = Object.freeze({
  malformed: Object.freeze(['..%2Fetc', '%20', 'a%2Fb']),
  unknown: () => 'session-' + randomUUID(),
})

/** SPEC 6 / 7: the judge protocol. */
export const JUDGE = Object.freeze({
  version: 1,
  inputKeys: Object.freeze(['baseRevision', 'finalText', 'tasks', 'turnKey', 'version']),
  /** AR 6: no pendingReview flag; awaiting is visible as the status awaiting_review. */
  taskKeys: Object.freeze(['id', 'note', 'parentId', 'progress', 'status', 'title']),
  /** AR 6: the refused field of a patch row or continue naming an awaiting_review task. */
  patchTaskField: (i) => 'patch[' + i + '].taskId',
  targetField: 'targetTaskId',
  responseKeys: Object.freeze(['version', 'turnKey', 'baseRevision', 'patch', 'decision', 'reason', 'targetTaskId', 'continuationText']),
  decision: Object.freeze({ continue: 'continue', stop: 'stop' }),
  reason: Object.freeze({ actionable: 'actionable', noAction: 'no-action', waitHuman: 'wait-human' }),
  /** SPEC 7: the two whitelisted continuation sentences, verbatim. */
  advance: '请读取本会话任务板，推进指定任务。',
  verify: '请读取本会话任务板，核验指定任务的产物。',
  maxRows: 20,
  /** SPEC 8: the continuation's source kind; its text is sentence + newline + task id. */
  continuationKind: 'taskboard-continuation',
  continuationText: (sentence, taskId) => sentence + '\n' + taskId,
})

/** DOC §5: the user-edit message after a save of the Fishball manager's board. */
const QUOTE_CUT = 160
const ELLIPSIS = '…'
const ARROW = ' → '
const MAX_LINES = 40
const cut = (text) => { const points = [...text]; return points.length > QUOTE_CUT ? points.slice(0, QUOTE_CUT).join('') + ELLIPSIS : text }
const quote = (text) => JSON.stringify(cut(text))
export const NOTICE = Object.freeze({
  pluginId: 'fishball-taskboard',
  dedupeKey: new RegExp('^fishball-taskboard:user-edit:' + UUID + '$'),
  wake: true,
  quoteCut: QUOTE_CUT,
  maxLines: MAX_LINES,
  heading: (revision) => 'The user edited your task board in the UI (revision ' + revision + '):',
  footer: 'Call taskboard_read for the whole board.',
  addedTask: (title, parent) => '- added task ' + quote(title) + (parent === undefined ? '' : ' under ' + quote(parent)),
  deletedTask: (title, descendants = 0) => '- deleted task ' + quote(title) + (descendants === 0 ? '' : ' and its ' + descendants + (descendants === 1 ? ' subtask' : ' subtasks')),
  changedTask: (oldTitle, parts) => '- changed task ' + quote(oldTitle) + ': ' + parts.join('; '),
  part: Object.freeze({
    title: (a, b) => 'title ' + quote(a) + ARROW + quote(b),
    note: (a, b) => 'note ' + quote(a) + ARROW + quote(b),
    status: (a, b) => 'status ' + a + ARROW + b,
    progress: (a, b) => 'progress ' + a + '%' + ARROW + b + '%',
    movedUnder: (parent) => 'moved under ' + quote(parent),
    movedTop: 'moved to the top level',
  }),
  reorderedTasks: '- reordered the tasks',
  addedMemo: (text) => '- added memo ' + quote(text),
  changedMemo: (a, b) => '- changed memo ' + quote(a) + ARROW + quote(b),
  deletedMemo: (text) => '- deleted memo ' + quote(text),
  reorderedMemos: '- reordered the memos',
  more: (n) => '- …and ' + n + (n === 1 ? ' more change' : ' more changes'),
  text(revision, lines) {
    const shown = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), NOTICE.more(lines.length - MAX_LINES)] : lines
    return [NOTICE.heading(revision), ...shown, NOTICE.footer].join('\n')
  },
})

/** DOC §3a: the prompt guide section in every agent's scope. */
export const GUIDE = Object.freeze({ name: 'fishball-taskboard', orderAnchor: 'DEPLOYMENT_PERSONA_PREFIX', offset: 2 })

/** SPEC 15 / DOC §6: the memo block after a compaction. */
export const MEMOS = Object.freeze({
  header: 'Task board memos (your own notes)',
  limit: 4000,
  unfinished: /\b\d+\s+unfinished\s+tasks?\b/gi,
  omitted: /\bomitted\b/i,
  omittedCount: /\b(?:2\s+(?:older\s+)?memos?[^\n]*omitted|omitted[^\n]*\b2\s+(?:older\s+)?memos?)\b/i,
})

/** SPEC 14 / DOC §10: the old global board and core's manager record. */
/**
 * AR 9: the package as it was before the awaiting-review change (the worktree's base commit), booted
 * first so that a later boot of this package meets its stored rows (pending reviews on open tasks).
 */
export const OLD_PACKAGE = Object.freeze({ rev: 'd6c92160', here: '.', prefix: 'fbtest-old-taskboard-', maxBuffer: 1 << 28 })

export const LEGACY = Object.freeze({
  domain: 'fishball_taskboard',
  /** The old domain's unit versions: 1 the bare board, 2 the {board, auto} envelope. */
  v1: 1,
  v2: 2,
  storagesDir: 'storages',
  unitFile: (name) => name + '.json',
  recordDir: 'fishball',
  recordFile: 'chat.json',
  oldReviewPending: 'pending',
  /** Malformed manager records (test data): not JSON, and JSON without a sessionId. */
  badRecord: '{not json',
  noSessionRecord: '{"session":"x"}',
  oldNotice: 'none',
  oldModelDefault: 'default',
})

/** DSH: the failure codes a scripted turn error carries (dsh-llm LLM_FAILURE_CODES). */
export const FAILURE = Object.freeze({ plain: 'INVALID_REQUEST', quota: 'QUOTA', rateLimit: 'RATE_LIMIT' })

/** The scripted model's names (fishball-test-helpers/fake-llm FAKE, FAKE_MODELS). */
export const SCRIPT = Object.freeze({ maxTokens: 'max-tokens', unknownModel: 'fbtest-no-such-model', unknownProvider: 'fbtest-no-such-provider' })

/** The world extension's (ext.mjs) fixed names; test data and DSH vocabulary only. */
export const EXT = Object.freeze({
  coreState: '__fbtestTaskboardCore',
  userRole: 'user', systemRole: 'system', userKind: 'user', textBlock: 'text', rawChars: 2000,
  /** The keys a held judge call is parked under in the scripted model (it has no session id). */
  judgeKeys: Object.freeze([undefined, null]),
  unparsableAnswer: 'fbtest: the judge input was not JSON',
  taskToken: /^\$task:(.+)$/,
  fieldToken: /^\$(turnKey|baseRevision|version)([+-]\d+)?$/,
  rawToken: /\{\{([^}]+)\}\}/g,
  jsonName: 'json', jsonTailName: 'jsonTail', taskPrefix: 'task:',
  validStop: (input) => ({ version: input.version, turnKey: input.turnKey, baseRevision: input.baseRevision, patch: [], decision: 'stop', reason: 'no-action', targetTaskId: null, continuationText: null }),
  callPrefix: 'fbtest-tb-call-', compactCommand: '/compact',
  compactionStart: 'compaction/start', compactionEnd: 'compaction/end', userMessage: 'user/message', turnEnd: 'turn/end', inboxSpliced: 'agent/inbox/spliced',
  claimed: 'agent/inbox/claimed', inserted: 'agent/inbox/inserted', sessionEvent: 'session/event', killSignal: 'SIGKILL', request: 'agent/request', continuationKind: 'taskboard-continuation',
  systemPrompt: 'systemPrompt', orderAnchor: 'DEPLOYMENT_PERSONA_PREFIX',
  goalThen: Object.freeze({ keep: 'keep', pause: 'pause', complete: 'complete', block: 'block' }),
  blockReason: Object.freeze({ code: 'fbtest-blocked', message: 'fbtest: blocked by the test' }),
  frameUrl: 'http://127.0.0.1/api/fishball/page/events',
  /** A scripted judge reasoning block: its stream index (apart from the text's) and its filler. */
  reasoningIndex: 99, reasoningBlock: 'reasoning', reasoningFill: 'r', padChar: ' ', usage: 'usage',
})

/** The fake Fishball core (fake-core.mjs): CORE's service name, apiVersion and topic. */
export const FAKE_CORE = Object.freeze({
  row: 'fbtest-fake-core',
  service: 'fishballInstance',
  apiVersion: 2,
  notify: Object.freeze({ queued: 'queued', held: 'held', reject: 'reject' }),
  refused: 'closed',
  /** SPEC 16: the page-stream topic and its frame's members. */
  topic: 'fishball-taskboard',
  frameKeys: Object.freeze(['board', 'judgeVersion', 'sessionId']),
  /** CORE ask-card.d.ts FishballQuestionCard: an open question card of the manager. */
  questionCard: (sessionId) => ({ kind: 'question', cardId: 'fbtest-card-' + randomUUID(), handle: 'fbtest-handle-' + randomUUID(), sessionId, questions: [{ id: 'q1', question: 'fbtest question?' }], askedAt: Date.now(), state: 'open' }),
})

/** Fixture data; every value is test data. */
export const FIXTURE = Object.freeze({
  goal: 'Plan trip', flights: 'Book flights', hotel: 'Book hotel', oldIdea: 'Old idea',
  passport: 'Passport expires in May', visa: 'Visa needs 3 weeks', note: 'window seat', renamed: 'Plan the trip',
  title: (n) => 'fbtest task ' + n,
  ascii: 'a', astral: '\u{1F600}', blank: '   ',
  pad: (text) => '  ' + text + ' \t',
  progressMid: 30, progressLate: 80,
  taskId: () => ID.taskPrefix + randomUUID(),
  memoId: () => ID.memoPrefix + randomUUID(),
  malformedTaskId: 't_123', malformedMemoId: 'm_x',
  unparsable: '{not json', notAnObject: 'x', fraction: 1.5, numericString: '50', clientTime: 1,
  /** A unique marker a case writes into a final text so the scripted judge and the oracle find its turns. */
  needle: () => 'fbtest-needle-' + randomUUID().slice(0, 8),
  file: (n) => 'fbtest-file-' + n + '.txt',
  fileText: 'fbtest file content',
  shellCommand: 'echo fbtest',
  humanText: (n) => 'fbtest human message ' + n,
  marker: () => 'fbtest-marker-' + randomUUID().slice(0, 8),
  /** A subagent's reply streamed slowly, so the child still works after the parent's turn end (test data). */
  slowChild: Object.freeze({ deltas: 8, delayMs: 500 }),
})

/**
 * The E2E findings (the lead, 2026-11-29): a string argument of taskboard_add / _update / _memo is decoded
 * only when it encodes a value of that field's kind (tasks, subtasks: an array; progress: an integer;
 * delete: a boolean) and is then treated exactly like that value; text fields are never decoded.
 */
export const ENCODED = Object.freeze({
  object: JSON.stringify({ title: 'fbtest encoded object' }),
  number: JSON.stringify(5),
  notJson: '[{"title": fbtest not json',
  empty: '',
  /** The lab model JSON-encodes every argument (the lead, 2026-11-29): the other fields' strings. */
  subtasksKey: 'subtasks',
  progress: Object.freeze({ integer: '50', integerValue: 50, zero: '0', full: '100', percent: '50%', fraction: '0.5', word: 'abc', over: '101', negative: '-1' }),
  deleteTrue: 'true', deleteFalse: 'false', deleteWord: 'yes',
  /** Text that looks like JSON; text fields are never decoded. */
  text: Object.freeze({ number: '42', array: '[1, 2]', quoted: '"fbtest quoted"', bool: 'true' }),
})

/**
 * The judge output cap (the user's decision, 2026-11-29, relayed by the lead). A judge model that
 * offers the reasoning effort 'off' is asked for reasoning off and maxTokens 1024; one that offers no
 * 'off' is asked for maxTokens 8192 (reasoning headroom) and not for reasoning off. Either way the
 * visible answer (text blocks) is bounded by 1024 tokens' worth of bytes, 128 bytes a token; reported
 * outputTokens above the request's own cap rejects invalid-output; a max-tokens finish rejects whole
 * with last.field 'finish:max-tokens'.
 */
export const JUDGE_CAP = Object.freeze({
  visibleTokens: 1024,
  headroomTokens: 8192,
  bytesPerToken: 128,
  visibleBytes: 1024 * 128,
  off: 'off',
  maxTokensField: 'finish:max-tokens',
})
/** Scripted judge models, one per reasoning partition (test data; DSH's LlmModelReasoningInfo shape). */
export const JUDGE_MODELS = Object.freeze({
  offered: Object.freeze({ id: 'fbtest-judge-offers-off', reasoning: Object.freeze({ efforts: Object.freeze([{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }]) }) }),
  noReasoning: Object.freeze({ id: 'fbtest-judge-no-reasoning', reasoning: null }),
  noOff: Object.freeze({ id: 'fbtest-judge-no-off', reasoning: Object.freeze({ efforts: Object.freeze([{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]) }) }),
  noOffDefault: Object.freeze({ id: 'fbtest-judge-no-off-default', reasoning: Object.freeze({ efforts: Object.freeze([{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]), defaultEffort: 'high' }) }),
  /** The scripted model's context window for these models (test data, large enough for any judge input). */
  window: 128000,
})

/** Harness waits only; never a product oracle. */
/**
 * DSH 0.2.2-rc.3's default model-request retry policy (dsh-llm retry-policy.ts): RATE_LIMIT is retried up
 * to 5 times after the first attempt; a scripted failure on every attempt needs at least 6 scripts.
 */
export const DSH_RETRY = Object.freeze({ attempts: 6, retryMs: 60_000 })

export const WAIT = Object.freeze({ testMs: 240_000, settleMs: 20_000, quietMs: 1_500, pollMs: 100, frameMs: 5_000, askTimeoutSeconds: 1 })