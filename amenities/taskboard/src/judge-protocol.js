/**
 * The judge's closed protocol (host-contract.md §四): build the one request, and validate one
 * response locally, all or nothing. Pure: no storage, clock or network.
 *
 * Fail-closed rules: a response that is not exactly one complete JSON object with the eight keys,
 * that echoes another turn or revision, that patches a task it must not, quotes text not in the
 * final reply verbatim, cites a receipt the host cannot verify, or pairs a decision with anything
 * but its allowed fields, is rejected whole: no board change, no wake, no retry.
 */
import { codePoints, isActionable, isReviewable, refusal } from './board.js'
import { completionOf } from './reviews.js'
import { CODE, ID, LIMITS, STATUS } from './constants.js'
import {
  CONTINUATION_TEXT, DECISION, DECISION_REASONS, EVIDENCE, JUDGE_LIMIT, JUDGE_VERSION, PATCH_FIELDS, PATCH_OPTIONAL, PATCH_REQUIRED,
  REASON, RESPONSE_KEYS,
} from './judge-constants.js'

const reject = (field) => { throw refusal(CODE.invalidInput, field) }
const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const boundedId = (value) => typeof value === 'string' && value.length > 0 && codePoints(value) <= JUDGE_LIMIT.idChars
const taskIdShape = (value) => typeof value === 'string' && value.startsWith(ID.task) && ID.uuid.test(value.slice(ID.task.length))
/** The task statuses a patch may name (a completion is then turned into a review, never written; awaiting_review is never named). */
const PATCH_STATUSES = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.done])
/** The task fields a patch row may set directly (noteAppend is applied separately). */
const TASK_FIELDS = Object.freeze(['status', 'progress'])

/**
 * The request's user content: protocol fields, the final reply and the whole tree, nothing else.
 * A task under review shows as status awaiting_review, its one state (no separate flag).
 */
export function judgeInput({ turnKey, board, finalText }) {
  // Parent-child order: every task after its parent, siblings in board order.
  const ordered = []
  const walk = (parent) => { for (const task of board.tasks) if (task.parentId === parent) { ordered.push(task); walk(task.id) } }
  walk(null)
  return {
    version: JUDGE_VERSION, turnKey, baseRevision: board.revision, finalText,
    tasks: ordered.map(({ id, parentId, title, note, status, progress }) => ({ id, parentId, title, note, status, progress })),
  }
}

/**
 * Parse the model's text strictly: one JSON object, no fence, no prose, no duplicate keys.
 * JSON.parse keeps the last of duplicate keys silently, so keys are counted on a token scan first.
 */
export function parseResponse(text) {
  if (typeof text !== 'string') reject('response')
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) reject('response')
  let value
  try { value = JSON.parse(trimmed) } catch { reject('response') }
  if (!isPlain(value) || hasDuplicateKeys(trimmed)) reject('response')
  return value
}

/** Whether any object in the JSON text repeats a key (a string token followed by a colon). */
function hasDuplicateKeys(text) {
  const stack = []
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '"') {
      let end = index + 1
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
      const token = text.slice(index, end + 1)
      let next = end + 1
      while (/\s/u.test(text[next] ?? '')) next += 1
      if (text[next] === ':' && stack.length > 0) {
        const key = JSON.parse(token)
        const keys = stack.at(-1)
        if (keys !== null) {
          if (keys.has(key)) return true
          keys.add(key)
        }
      }
      index = end + 1
      continue
    }
    if (char === '{') stack.push(new Set())
    else if (char === '[') stack.push(null)
    else if (char === '}' || char === ']') stack.pop()
    index += 1
  }
  return false
}

function exactKeys(value, required, optional, field) {
  if (!isPlain(value)) reject(field)
  const keys = Object.keys(value)
  if (keys.some((key) => !required.includes(key) && !optional.includes(key))) reject(field)
  if (required.some((key) => !Object.hasOwn(value, key))) reject(field)
}

/** Each cue as a matcher: ASCII cues by whole word, CJK cues as substrings (EVIDENCE). */
const matcher = (cue) => EVIDENCE.ascii.test(cue) ? EVIDENCE.wordCue(cue) : cue
const MATCH = Object.freeze({
  status: Object.fromEntries(Object.entries(EVIDENCE.status).map(([status, cues]) => [status, cues.map(matcher)])),
  qualifiers: [...EVIDENCE.negations, ...EVIDENCE.conditions].map(matcher),
})
const found = (text, cue) => typeof cue === 'string' ? text.includes(cue) : new RegExp(cue).test(text)
const without = (text, cue) => typeof cue === 'string' ? text.replaceAll(cue, ' ') : text.replace(new RegExp(cue), ' ')
/** No negation and no condition in the text. */
const unqualified = (text) => !MATCH.qualifiers.some((cue) => found(text, cue))

/** Whether a quote supports a status (EVIDENCE). */
function supports(quote, status) {
  const text = quote.replace(EVIDENCE.percentPhrase, ' ')
  const own = MATCH.status[status].filter((cue) => found(text, cue))
  if (own.length === 0 && status !== EVIDENCE.implicit) return false
  const rest = own.reduce(without, text)
  const allowed = EVIDENCE.compatible[status] ?? []
  return unqualified(rest) && Object.entries(MATCH.status)
    .every(([other, cues]) => other === status || allowed.includes(other) || !cues.some((cue) => found(rest, cue)))
}

/**
 * Validate one patch row against the board and the final reply. The quote must be a contiguous,
 * verbatim, non-empty part of the final reply and must itself support each changed value: a
 * status the quote does not name or contradicts (supports), a percentage it does not state, or a
 * negated or conditional statement is rejected; a model's guess is never written.
 */
function checkRow(row, index, { tasks, finalText, receipts }) {
  const field = 'patch[' + index + ']'
  exactKeys(row, PATCH_REQUIRED, PATCH_OPTIONAL, field)
  if (!PATCH_FIELDS.some((name) => Object.hasOwn(row, name))) reject(field)
  const { taskId, evidenceQuote } = row
  if (!taskIdShape(taskId)) reject(field + '.taskId')
  const task = tasks.get(taskId)
  // Awaiting review waits on the owner: the judge may not change it, as an agent may not.
  if (!task || !isReviewable(task)) reject(field + '.taskId')
  if (typeof evidenceQuote !== 'string' || evidenceQuote.trim() === '' || codePoints(evidenceQuote) > JUDGE_LIMIT.quoteChars ||
      !finalText.includes(evidenceQuote)) reject(field + '.evidenceQuote')
  const quote = evidenceQuote
  if (Object.hasOwn(row, 'status') && (!PATCH_STATUSES.includes(row.status) || !supports(quote, row.status))) reject(field + '.status')
  if (Object.hasOwn(row, 'progress')) {
    const { progress } = row
    if (!Number.isInteger(progress) || progress < LIMITS.progress.min || progress > LIMITS.progress.max) reject(field + '.progress')
    // The number must be written in the quote itself, unnegated and unconditional.
    if (!EVIDENCE.percent(progress).test(quote) || !unqualified(quote.toLowerCase())) reject(field + '.progress')
  }
  if (Object.hasOwn(row, 'noteAppend')) {
    const { noteAppend } = row
    if (typeof noteAppend !== 'string' || noteAppend.trim() === '' || codePoints(noteAppend) > JUDGE_LIMIT.noteAppendChars ||
        !quote.includes(noteAppend.trim())) reject(field + '.noteAppend')
    const next = task.note === '' ? noteAppend.trim() : task.note + '\n' + noteAppend.trim()
    if (codePoints(next) > LIMITS.noteChars.max) reject(field + '.noteAppend')
  }
  if (Object.hasOwn(row, 'receiptId')) {
    const { receiptId } = row
    if (!boundedId(receiptId) || !finalText.includes(receiptId)) reject(field + '.receiptId')
    // A cited receipt must be one the host recorded for this session's turn (receipts.js).
    const receipt = receipts.get(receiptId)
    if (receipt === undefined) reject(field + '.receiptId')
  }
  return task
}

/**
 * Validate a parsed response for one reserved turn. Returns the accepted plan:
 * `{decision, reason, writes: Map<taskId, fields>, reviews: [{taskId, suggestion, evidence}], receipts: Map<taskId, receiptId>, targetTaskId, continuationText}`.
 * The decision is checked after the patch is simulated, so a continue cannot target a task the
 * same patch closes or sends to review.
 * @param value - the parsed response.
 * @param context - `{turnKey, board, finalText, receipts: Map<receiptId, receipt>}`.
 */
export function validateResponse(value, { turnKey, board, finalText, receipts }) {
  exactKeys(value, RESPONSE_KEYS, [], 'response')
  if (value.version !== JUDGE_VERSION) reject('version')
  if (value.turnKey !== turnKey) reject('turnKey')
  if (!Number.isSafeInteger(value.baseRevision) || value.baseRevision < 0 || value.baseRevision !== board.revision) reject('baseRevision')
  const { patch, decision, reason, targetTaskId, continuationText } = value
  if (!Array.isArray(patch) || patch.length > JUDGE_LIMIT.patchRows) reject('patch')
  // Strings only: hasOwn would coerce ['continue'] to 'continue'.
  if (typeof decision !== 'string' || !Object.hasOwn(DECISION_REASONS, decision)) reject('decision')
  if (typeof reason !== 'string' || !DECISION_REASONS[decision].includes(reason)) reject('reason')
  const tasks = new Map(board.tasks.map((task) => [task.id, task]))
  const seen = new Set()
  // A quote supports one task only (no ownership ambiguity across rows).
  const quotes = new Set()
  const writes = new Map()
  const proposed = []
  const cited = new Map()
  patch.forEach((row, index) => {
    const task = checkRow(row, index, { tasks, finalText, receipts })
    if (seen.has(task.id)) reject('patch[' + index + '].taskId')
    if (quotes.has(row.evidenceQuote)) reject('patch[' + index + '].evidenceQuote')
    seen.add(task.id)
    quotes.add(row.evidenceQuote)
    const fields = Object.fromEntries(TASK_FIELDS.filter((name) => Object.hasOwn(row, name)).map((name) => [name, row[name]]))
    if (Object.hasOwn(row, 'receiptId')) cited.set(task.id, row.receiptId)
    // done or 100% only ever becomes a review (host-contract.md §四.4); the row's other fields
    // are written as any other row's.
    const suggestion = completionOf(fields)
    if (suggestion !== undefined) {
      proposed.push({ taskId: task.id, suggestion, evidence: row.evidenceQuote })
      for (const name of Object.keys(suggestion)) delete fields[name]
    }
    if (Object.hasOwn(row, 'noteAppend')) fields.note = task.note === '' ? row.noteAppend.trim() : task.note + '\n' + row.noteAppend.trim()
    const changed = Object.fromEntries(Object.entries(fields).filter(([name, after]) => task[name] !== after))
    if (Object.keys(changed).length > 0) writes.set(task.id, changed)
  })
  // A task already awaiting review is not actionable; one this patch sends to review is not either.
  const reviewing = new Set(proposed.map((item) => item.taskId))
  if (decision === DECISION.continue) {
    if (!taskIdShape(targetTaskId) || !CONTINUATION_TEXT.includes(continuationText)) reject('continuation')
    const target = tasks.get(targetTaskId)
    const after = target && { ...target, ...writes.get(targetTaskId) }
    if (!after || !isActionable(after) || reviewing.has(targetTaskId)) reject('targetTaskId')
  } else if (targetTaskId !== null || continuationText !== null) reject('continuation')
  return { decision, reason, writes, reviews: proposed, receipts: cited, targetTaskId, continuationText,
    waitHuman: decision === DECISION.stop && reason === REASON.waitHuman }
}