/**
 * The core tools' payload rules (task C-WIRE-2; design §3.2: "Input schemas come from the frozen
 * `LIMITS`; byte limits are checked in domain code"). K1's closed input schema has already checked
 * every field's type (dispatch.js step 3); these are the bounds and required texts the schema
 * subset cannot express, V2's contract 1.2 §8 rules unchanged, now keyed by K1 tool name. They
 * moved here from `./contract`'s `validateRequest` when C-WIRE-2 deleted it.
 *
 * `payloadRefusal(name, args, now)` → `{code, problem?}` (a K1 REFUSAL code), or undefined when the
 * arguments pass. A rule that finds a shape K1's schema already admits but V2 refused as a
 * malformed frame (an empty session id, a duplicate list entry) answers `invalid-arguments`, as
 * dispatch.js did for V2's `invalid-envelope`; such a refusal also carries `problem`, one line in
 * the schema check's words (schema-value/arguments.js) naming the field and what it must be, so
 * every `invalid-arguments` names its field (the user, 2026-11-30). The other codes name their
 * bound already and carry none.
 */
import { APPROVAL_DECISION, GRANT_KIND, IMAGE_MEDIA, IMAGE_TYPES, PAYLOAD_LIMITS, REFUSAL, TOOL } from '../../../mcp-schema/index.js'
import { expectedLine } from '../../schema-value/arguments.js'

/** A refusal raised by a rule; caught once in `payloadRefusal`. */
class PayloadRefusal extends Error {
  constructor(code, problem) {
    super(code)
    this.code = code
    this.problem = problem
  }
}
/** A refusal whose code names its bound (limit-exceeded, reason-required, …). */
const fail = (code) => { throw new PayloadRefusal(code) }

/** The argument names the rules refuse (K1 tool input fields). */
const FIELD = Object.freeze({
  attachments: 'attachments', sessionId: 'sessionId', folder: 'folder', model: 'model', reasoningEffort: 'reasoningEffort', preset: 'preset',
  workspaceId: 'workspaceId', limit: 'limit', maxMessages: 'maxMessages', maxBytes: 'maxBytes', checkTurn: 'checkTurn',
  assignmentId: 'assignmentId', turnSeq: 'turnSeq', approvalId: 'approvalId', offerId: 'offerId', questionId: 'questionId',
  answers: 'answers', id: 'id', selected: 'selected', approve: 'approve', feedback: 'feedback', promptId: 'promptId',
  grantId: 'grantId', transferId: 'transferId', name: 'name', total: 'total', mediaType: 'mediaType', chunks: 'chunks',
  attachmentId: 'attachmentId',
})

/**
 * What each rule expects of the field it refuses `invalid-arguments` for; the line around it is the
 * schema check's own (`expectedLine`: `<field>: expected <expectation>`), so both read alike.
 */
const RULE_TEXT = Object.freeze({
  nonEmpty: (field) => expectedLine(field, 'a non-empty string'),
  unique: (field) => expectedLine(field, 'no repeated entries'),
  atLeast: (field, min) => expectedLine(field, `at least ${min}`),
  oneAnswerPart: (parts) => expectedLine(parts.join(' | '), 'at least one of these'),
  exclusive: (field, others) => expectedLine(field, `without ${others.join(' or ')}`),
  zeroWith: (field, other) => expectedLine(field, `0 with ${other}`),
  nonNegativeInteger: (field) => expectedLine(field, 'a whole number 0 or more'),
  name: (field) => expectedLine(field, "a file name without '/', '\\', '://' or NUL"),
  imageType: (field, types) => expectedLine(field, `one of ${JSON.stringify(types)} for an image`),
  item: (field, index) => `${field}[${index}]`,
  property: (field, key) => `${field}.${key}`,
})
/** An `invalid-arguments` refusal naming its field. */
const invalid = (problem) => { throw new PayloadRefusal(REFUSAL.invalidArguments, problem) }

const codePoints = (text) => [...text].length
const nonEmpty = (text, field) => { if (text.length === 0) invalid(RULE_TEXT.nonEmpty(field)) }
const chars = (text, max) => { if (codePoints(text) > max) fail(REFUSAL.limitExceeded) }
const has = (value, key) => Object.hasOwn(value, key)
const unique = (values, field, keyOf = (value) => value) => { if (new Set(values.map(keyOf)).size !== values.length) invalid(RULE_TEXT.unique(field)) }

/** A reason the domain requires: within its bound, and with a visible character (V2's rule). */
function requiredReason(reason) {
  chars(reason, PAYLOAD_LIMITS.reasonChars)
  if (reason.trim().length === 0) fail(REFUSAL.reasonRequired)
}

/** hostRefs from attachment_put: single-use, so a repeated ref could not be consumed twice. */
function attachments(refs) {
  if (refs.length > PAYLOAD_LIMITS.attachmentsPerMessage) fail(REFUSAL.limitExceeded)
  refs.forEach((ref, index) => nonEmpty(ref, RULE_TEXT.item(FIELD.attachments, index)))
  unique(refs, FIELD.attachments)
}

const delivery = (args) => { nonEmpty(args.sessionId, FIELD.sessionId); attachments(args.attachments) }

/** An option label or a header: non-empty and within the label bound. */
const label = (text, field) => { nonEmpty(text, field); chars(text, PAYLOAD_LIMITS.labelChars) }

function answerItems(items) {
  if (items.length === 0 || items.length > PAYLOAD_LIMITS.questionsPerRequest) fail(REFUSAL.limitExceeded)
  unique(items, FIELD.answers, (item) => item.id)
  items.forEach((item, index) => {
    const path = RULE_TEXT.item(FIELD.answers, index)
    nonEmpty(item.id, RULE_TEXT.property(path, FIELD.id))
    const selected = RULE_TEXT.property(path, FIELD.selected)
    unique(item.selected, selected)
    if (item.selected.length > PAYLOAD_LIMITS.selectedLabelsPerAnswer) fail(REFUSAL.limitExceeded)
    item.selected.forEach((text, at) => label(text, RULE_TEXT.item(selected, at)))
    if (has(item, 'custom')) chars(item.custom, PAYLOAD_LIMITS.customChars)
  })
}

/** `approval_answer`'s grant (§7a.8): an exact call or a shell-command prefix with a future end. */
function grantSpec(grant, now) {
  if (!Number.isSafeInteger(grant.expiresAt) || grant.expiresAt < 0) fail(REFUSAL.expiresInvalid)
  if (grant.expiresAt <= now) fail(REFUSAL.expiresPast)
  if (grant.kind !== GRANT_KIND.prefix) {
    if (has(grant, 'prefix')) fail(REFUSAL.grantInvalid)
    return
  }
  if (!has(grant, 'prefix')) fail(REFUSAL.prefixEmpty)
  chars(grant.prefix, PAYLOAD_LIMITS.grantPrefixChars)
  if (grant.prefix.trim().length === 0) fail(REFUSAL.prefixEmpty)
}

/** The decisions whose reason is required when given; `escalate` may carry an empty one. */
const REASONED = Object.freeze([APPROVAL_DECISION.allow, APPROVAL_DECISION.grant, APPROVAL_DECISION.reject])

function approvalAnswer({ sessionId, approvalId, offerId, answer }, now) {
  nonEmpty(sessionId, FIELD.sessionId); nonEmpty(approvalId, FIELD.approvalId); nonEmpty(offerId, FIELD.offerId)
  if (has(answer, 'reason')) {
    if (REASONED.includes(answer.decision)) requiredReason(answer.reason)
    else chars(answer.reason, PAYLOAD_LIMITS.reasonChars)
  }
  if (answer.decision === APPROVAL_DECISION.grant && !has(answer, 'grant')) fail(REFUSAL.grantInvalid)
  if (has(answer, 'grant')) {
    if (answer.decision !== APPROVAL_DECISION.grant) fail(REFUSAL.grantInvalid)
    grantSpec(answer.grant, now)
  }
}

const ANSWER_PARTS = Object.freeze(['answers', 'approve', 'feedback', 'toUser', 'note'])
function questionAnswer(args) {
  nonEmpty(args.sessionId, FIELD.sessionId); nonEmpty(args.questionId, FIELD.questionId); nonEmpty(args.offerId, FIELD.offerId)
  if (!ANSWER_PARTS.some((key) => has(args, key))) invalid(RULE_TEXT.oneAnswerPart(ANSWER_PARTS))
  if (has(args, FIELD.answers)) {
    answerItems(args.answers)
    if (has(args, FIELD.approve) || has(args, FIELD.feedback)) invalid(RULE_TEXT.exclusive(FIELD.answers, [FIELD.approve, FIELD.feedback]))
  }
  if (has(args, 'feedback')) chars(args.feedback, PAYLOAD_LIMITS.feedbackChars)
  if (has(args, 'note')) chars(args.note, PAYLOAD_LIMITS.noteChars)
}

/** attachment_put's lower bounds: one byte, one chunk. */
const ATTACHMENT_MIN = Object.freeze({ total: 1, chunks: 1 })

/** A display name is never a path or a URL (V2 §6.5); the attachment store still sanitizes it. */
const NAME_FORBIDDEN = Object.freeze(['\0', '/', '\\', '://'])

/** attachment_put: one image of at most 4 MiB, or a file; canonical chunks are the image port's. */
function attachmentPut(args) {
  nonEmpty(args.transferId, FIELD.transferId)
  if (has(args, FIELD.name)) {
    nonEmpty(args.name, FIELD.name)
    if (NAME_FORBIDDEN.some((part) => args.name.includes(part))) invalid(RULE_TEXT.name(FIELD.name))
  }
  if (args.total < ATTACHMENT_MIN.total) invalid(RULE_TEXT.atLeast(FIELD.total, ATTACHMENT_MIN.total))
  if (args.mediaType.startsWith(IMAGE_MEDIA.prefix)) {
    if (!IMAGE_TYPES.includes(args.mediaType)) invalid(RULE_TEXT.imageType(FIELD.mediaType, IMAGE_TYPES))
    if (args.total > PAYLOAD_LIMITS.imageBytes) fail(REFUSAL.tooLarge)
  }
  if (args.chunks.length < ATTACHMENT_MIN.chunks) invalid(RULE_TEXT.atLeast(FIELD.chunks, ATTACHMENT_MIN.chunks))
}

/** One rule per tool; a tool absent here has nothing the schema leaves unchecked. */
const RULES = Object.freeze({
  [TOOL.sessionsList]: (args) => {
    if (args.limit < 0) invalid(RULE_TEXT.nonNegativeInteger(FIELD.limit))
    if (args.limit > PAYLOAD_LIMITS.sessionsListed) fail(REFUSAL.limitExceeded)
    if (has(args, FIELD.workspaceId)) nonEmpty(args.workspaceId, FIELD.workspaceId)
  },
  [TOOL.sessionStart]: (args) => {
    nonEmpty(args.folder, FIELD.folder)
    if (has(args, FIELD.model)) nonEmpty(args.model, FIELD.model)
    if (has(args, FIELD.reasoningEffort)) nonEmpty(args.reasoningEffort, FIELD.reasoningEffort)
    if (has(args, FIELD.preset)) nonEmpty(args.preset, FIELD.preset)
    attachments(args.attachments)
  },
  [TOOL.sessionMessage]: delivery,
  [TOOL.sessionRedirect]: delivery,
  [TOOL.sessionStop]: (args) => nonEmpty(args.sessionId, FIELD.sessionId),
  [TOOL.sessionRead]: ({ sessionId, maxMessages, maxBytes, checkTurn }) => {
    nonEmpty(sessionId, FIELD.sessionId)
    if (maxMessages < 0) invalid(RULE_TEXT.nonNegativeInteger(FIELD.maxMessages))
    if (maxBytes < 0) invalid(RULE_TEXT.nonNegativeInteger(FIELD.maxBytes))
    if (checkTurn !== undefined) {
      nonEmpty(checkTurn.assignmentId, RULE_TEXT.property(FIELD.checkTurn, FIELD.assignmentId))
      if (maxMessages !== 0) invalid(RULE_TEXT.zeroWith(FIELD.maxMessages, FIELD.checkTurn))
      if (maxBytes !== 0) invalid(RULE_TEXT.zeroWith(FIELD.maxBytes, FIELD.checkTurn))
      if (!Number.isSafeInteger(checkTurn.turnSeq) || checkTurn.turnSeq < 0) invalid(RULE_TEXT.nonNegativeInteger(RULE_TEXT.property(FIELD.checkTurn, FIELD.turnSeq)))
    }
  },
  [TOOL.sessionRelease]: (args) => { nonEmpty(args.sessionId, FIELD.sessionId); requiredReason(args.reason) },
  [TOOL.approvalsList]: (args) => nonEmpty(args.sessionId, FIELD.sessionId),
  [TOOL.approvalAnswer]: approvalAnswer,
  [TOOL.questionAnswer]: questionAnswer,
  [TOOL.promptAnswer]: (args) => { nonEmpty(args.sessionId, FIELD.sessionId); nonEmpty(args.promptId, FIELD.promptId); requiredReason(args.reason) },
  [TOOL.grantRevoke]: (args) => { nonEmpty(args.grantId, FIELD.grantId); requiredReason(args.reason) },
  [TOOL.attachmentPut]: attachmentPut,
  [TOOL.attachmentRead]: (args) => { nonEmpty(args.sessionId, FIELD.sessionId); nonEmpty(args.attachmentId, FIELD.attachmentId) },
})

/**
 * @param {string} name a core tool name
 * @param {object} args arguments that passed the tool's K1 input schema
 * @param {number} now epoch ms (a grant's end must be in the future)
 * @returns {{code: string, problem?: string} | undefined} the refusal, or undefined
 */
export function payloadRefusal(name, args, now) {
  try {
    RULES[name]?.(args, now)
    return undefined
  } catch (error) {
    if (error instanceof PayloadRefusal) return error.problem === undefined ? { code: error.code } : { code: error.code, problem: error.problem }
    throw error
  }
}