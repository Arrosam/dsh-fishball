/** The native ask-user vocabulary, with Fishball's own non-blocking lifecycle. */
import path from 'node:path'
import { QUESTION_CARD, QUESTION_IMAGE } from './constants.js'

const string = { type: 'string' }
const arrayOf = (items, bounds = {}) => ({ type: 'array', items, ...bounds })
const objectOf = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
/**
 * `approve`: marks the option that approves a permission request (the user, 2026-11-30: a high-risk
 * allow needs the user's answer). Language-free, so core can tell it apart whatever the label says
 * (src/asks/high-risk.js). At most one per question, and only on a single-choice question.
 */
const option = objectOf({ label: string, description: string, [QUESTION_CARD.approveFlag]: { type: 'boolean' } }, ['label'])
/** The request an approve option authorises (QUESTION_CARD.requestField), or the one a question is about (aboutField): the same shape. */
const request = objectOf({ [QUESTION_CARD.requestFields.sessionId]: string, [QUESTION_CARD.requestFields.requestId]: string }, Object.values(QUESTION_CARD.requestFields))
const question = objectOf({
  id: string, header: string, question: string, [QUESTION_CARD.invalid.detailField]: string, options: arrayOf(option), multi_select: { type: 'boolean' },
  [QUESTION_CARD.requestField]: request, [QUESTION_CARD.aboutField]: request,
  [QUESTION_CARD.notice.flag]: { type: 'boolean', description: `true for information that needs no reply: omit options; the card shows one fixed confirm option (${QUESTION_CARD.notice.confirmLabel}). No approve or multi_select.` },
}, ['id', 'question'])
const image = objectOf({ path: string, caption: string }, ['path'])

export const QUESTION_PARAMETERS = objectOf({
  [QUESTION_CARD.invalid.contextField]: string,
  [QUESTION_IMAGE.field]: arrayOf(image, { maxItems: QUESTION_CARD.limits.maxImages }),
  questions: arrayOf(question, { minItems: 1 }),
}, ['questions'])
export const WITHDRAW_PARAMETERS = objectOf({ cardId: string, questionIds: arrayOf(string) }, ['cardId'])

const isString = (value) => typeof value === 'string'
const nonBlank = (value) => isString(value) && value.trim() !== ''
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
/** A refused operation of the ask services: `{ok: false, code}`. */
export const refusal = (code) => ({ ok: false, code })
const optional = (value, valid) => value === undefined || valid(value)
const isBoolean = (value) => typeof value === 'boolean'
const unique = (values) => new Set(values).size === values.length

const RULE = QUESTION_CARD.invalid.rule
const LIMIT = QUESTION_CARD.limits
const { contextField: CONTEXT, detailField: DETAIL } = QUESTION_CARD.invalid
/** One refusal problem, "<path>: <rule>" (also images.js's, for the checks that read the file). */
export const problemAt = (path, rule) => path + QUESTION_CARD.invalid.pathSeparator + rule
const at = problemAt
/** Characters as the user sees them (code points), so an emoji counts once against a cap. */
const characters = (text) => [...text].length
/** An optional Markdown field: a string within `limit` characters, refused (never truncated) otherwise. */
function textProblems(path, value, limit) {
  if (value === undefined) return []
  if (!isString(value)) return [at(path, RULE.optionalText)]
  return characters(value) > limit ? [at(path, RULE.tooLong(limit))] : []
}
/** Each later repeat of a value: [index, index of its first use]. */
function repeats(values) {
  const first = new Map()
  return values.flatMap((value, index) => {
    if (!isString(value)) return []
    if (!first.has(value)) { first.set(value, index); return [] }
    return [[index, first.get(value)]]
  })
}

function optionProblems(path, options) {
  if (!Array.isArray(options)) return [at(path, RULE.options)]
  const problems = options.flatMap((item, index) => {
    const here = `${path}[${index}]`
    if (isString(item)) return [at(here, RULE.bareOption)]
    if (!isRecord(item)) return [at(here, RULE.option)]
    return [
      ...(nonBlank(item.label) ? [] : [at(`${here}.label`, RULE.text)]),
      ...(optional(item.description, isString) ? [] : [at(`${here}.description`, RULE.optionalText)]),
      ...(optional(item[QUESTION_CARD.approveFlag], isBoolean) ? [] : [at(`${here}.${QUESTION_CARD.approveFlag}`, RULE.flag)]),
    ]
  })
  const labels = options.map((item) => (isRecord(item) && nonBlank(item.label) ? item.label : undefined))
  return [...problems, ...repeats(labels).map(([index, first]) => at(`${path}[${index}].label`, RULE.distinctLabel(first)))]
}

/**
 * Labels the deck could not write into DSH's composer as they are. Labels that differ only in outer spaces
 * (" Proceed " beside "Proceed"): the deck writes a pick into DSH's composer trimmed (client.asks-model.js
 * textOf), so such options read as one text there and a click on one could be taken for the other, an
 * approving one included. Labels holding a character DSH's composer strips (QUESTION_CARD.composerStripped,
 * R3-M2): the composer would show the pick without it, so neither the pick's identity nor the deck's undo fence
 * would recognise the text. Checked on what is offered (a new ask, a provider's card; offerProblems), never on
 * a stored record: a card an earlier build filed must still load, and the deck then keeps the clicked option's
 * identity and sends ambiguous typed text as custom. Exact repeats are left to optionProblems' own refusal.
 */
function composerLabelProblems(path, options) {
  if (!Array.isArray(options)) return []
  const labels = options.map((item) => (isRecord(item) && nonBlank(item.label) ? item.label : undefined))
  const stripped = labels.flatMap((label, index) => (label !== undefined && QUESTION_CARD.composerStripped.test(label) ? [at(`${path}[${index}].label`, RULE.composerCharacter)] : []))
  return [...stripped, ...repeats(labels.map((label) => label?.trim()))
    .filter(([index, first]) => labels[index] !== labels[first])
    .map(([index, first]) => at(`${path}[${index}].label`, RULE.composerLabel(first)))]
}

/** Whether `value` is a well-formed `{sessionId, requestId}`. */
const isRequest = (value) => isRecord(value) && Object.values(QUESTION_CARD.requestFields).every((field) => nonBlank(value[field]))
/** A well-formed `{sessionId, requestId}` with only its own fields. */
const requestOf = (value) => Object.fromEntries(Object.values(QUESTION_CARD.requestFields).map((field) => [field, value[field]]))

/**
 * The managed-session requests a stored or listed question asks the user about: its `about` and
 * the request its approve option authorises (that question is about it too); both when they differ.
 */
export const aboutOf = (question) => [question?.[QUESTION_CARD.aboutField], question?.[QUESTION_CARD.requestField]].filter(isRequest)

/**
 * An approve-marked option must be the one approving choice of a single-choice question, and such
 * a question must name the one request it approves (and only such a question names one).
 */
function approveProblems(path, { options, multi_select, [QUESTION_CARD.requestField]: approves }) {
  const field = `${path}.${QUESTION_CARD.requestField}`
  const marked = Array.isArray(options) ? options.filter((item) => isRecord(item) && item[QUESTION_CARD.approveFlag] === true).length : 0
  if (marked > 1) return [at(`${path}.options`, RULE.oneApprove)]
  if (approves !== undefined && !isRequest(approves)) return [at(field, RULE.request)]
  if (marked === 0) return approves === undefined ? [] : [at(`${path}.options`, RULE.approveNeeded)]
  if (multi_select === true) return [at(`${path}.multi_select`, RULE.approveSingle)]
  return approves === undefined ? [at(field, RULE.requestNeeded)] : []
}

const NOTICE = QUESTION_CARD.notice
const isNotice = (item) => item[NOTICE.flag] === true
/** The one option of a notice, as questionsOf fills it in. */
const noticeOptions = () => [{ label: NOTICE.confirmLabel }]
const isNoticeOption = (item) => isRecord(item) && Object.keys(item).length === 1 && item.label === NOTICE.confirmLabel
/**
 * A notice has exactly its one fixed confirm option: options omitted (questionsOf fills it in) or that one
 * option as given, so a stored notice re-validates; no multi_select and no approved request.
 */
function noticeProblems(path, item) {
  if (!optional(item[NOTICE.flag], isBoolean)) return [at(`${path}.${NOTICE.flag}`, RULE.flag)]
  if (!isNotice(item)) return []
  const { options } = item
  return [
    ...(options === undefined || (Array.isArray(options) && options.length === 1 && isNoticeOption(options[0])) ? [] : [at(`${path}.options`, RULE.noticeOptions(NOTICE.confirmLabel))]),
    ...['multi_select', QUESTION_CARD.requestField].filter((field) => item[field] !== undefined).map((field) => at(`${path}.${field}`, RULE.noticeOnly)),
  ]
}

/**
 * Every problem of an ask_user `questions` argument, each "<path>: <rule>" in the call's own field
 * names (e.g. "questions[1].options[0].label: required, a non-empty string"): each question's
 * fields in order, then repeated ids; empty when valid. Unknown extra fields stay allowed and are dropped by questionsOf,
 * except a known misnaming (QUESTION_CARD.invalid.misnamed), refused so a multi-choice intent is not silently lost.
 */
export function questionProblems(questions, path = QUESTION_CARD.invalid.field) {
  if (!Array.isArray(questions) || questions.length === 0) return [at(path, RULE.questions)]
  const problems = questions.flatMap((item, index) => {
    const here = `${path}[${index}]`
    if (!isRecord(item)) return [at(here, RULE.question)]
    return [
      ...(nonBlank(item.id) ? [] : [at(`${here}.id`, RULE.text)]),
      ...(nonBlank(item.question) ? [] : [at(`${here}.question`, RULE.text)]),
      ...(optional(item.header, isString) ? [] : [at(`${here}.header`, RULE.optionalText)]),
      ...textProblems(`${here}.${DETAIL}`, item[DETAIL], LIMIT.detailChars),
      ...(item.options === undefined ? [] : optionProblems(`${here}.options`, item.options)),
      ...(optional(item.multi_select, isBoolean) ? [] : [at(`${here}.multi_select`, RULE.flag)]),
      ...Object.entries(QUESTION_CARD.invalid.misnamed).filter(([wrong]) => Object.hasOwn(item, wrong)).map(([wrong, right]) => at(`${here}.${wrong}`, RULE.misnamed(right))),
      ...approveProblems(here, item),
      ...noticeProblems(here, item),
      ...(optional(item[QUESTION_CARD.aboutField], isRequest) ? [] : [at(`${here}.${QUESTION_CARD.aboutField}`, RULE.about)]),
    ]
  })
  const ids = questions.map((item) => (isRecord(item) && nonBlank(item.id) ? item.id : undefined))
  return [...problems, ...repeats(ids).map(([index, first]) => at(`${path}[${index}].id`, RULE.distinctId(first)))]
}

/**
 * Every problem of questions about to be offered to the user (an ask_user call, a provider's projected
 * card): questionProblems, then the labels the composer could not tell apart (composerLabelProblems).
 */
export function offerProblems(questions, path = QUESTION_CARD.invalid.field) {
  const composer = Array.isArray(questions)
    ? questions.flatMap((item, index) => (isRecord(item) ? composerLabelProblems(`${path}[${index}].options`, item.options) : []))
    : []
  return [...questionProblems(questions, path), ...composer]
}

/**
 * The shape problems of ask_user's `images`, before any file is read (images.js reads them): at
 * most `maxImages` objects {path, caption?}, each path absolute and each caption one line.
 */
function imageProblems(images) {
  const field = QUESTION_IMAGE.field
  if (images === undefined) return []
  if (!Array.isArray(images)) return [at(field, RULE.images)]
  if (images.length > LIMIT.maxImages) return [at(field, RULE.tooManyImages(LIMIT.maxImages))]
  return images.flatMap((item, index) => {
    const here = `${field}[${index}]`
    if (!isRecord(item)) return [at(here, RULE.image)]
    return [
      ...(isString(item.path) && path.isAbsolute(item.path) ? [] : [at(`${here}.path`, RULE.imageType)]),
      ...(optional(item.caption, (caption) => isString(caption) && !QUESTION_IMAGE.lineBreak.test(caption)) ? [] : [at(`${here}.caption`, RULE.caption)]),
    ]
  })
}

/** Each image:n the context places must name one of the card's images (n is 1-based). */
function referenceProblems(context, images) {
  if (!isString(context)) return []
  const count = Array.isArray(images) ? images.length : 0
  const named = new Set([...context.matchAll(QUESTION_IMAGE.reference)].map(([, n]) => Number(n)))
  return [...named].filter((n) => n < 1 || n > count).map((n) => at(CONTEXT, RULE.imageReference(n)))
}

/**
 * Every problem of an ask_user call that needs no file read: its questions, then `context`, the
 * images its context places, and the shape of `images`. Empty when the call may go on to read its images.
 */
export function askProblems(input) {
  const { questions, [CONTEXT]: context, [QUESTION_IMAGE.field]: images } = isRecord(input) ? input : {}
  return [
    ...offerProblems(questions),
    ...textProblems(CONTEXT, context, LIMIT.contextChars),
    ...referenceProblems(context, images),
    ...imageProblems(images),
  ]
}

export function questionsOf(questions) {
  if (questionProblems(questions).length > 0) return undefined
  return questions.map(({ id, header, question, [DETAIL]: detail, options: given, multi_select, [QUESTION_CARD.requestField]: approves, [QUESTION_CARD.aboutField]: about, [NOTICE.flag]: notice }) => {
    const options = notice === true ? noticeOptions() : given
    return {
      id, question,
      ...(notice === true ? { [NOTICE.flag]: true } : {}),
      ...(header === undefined ? {} : { header }),
      ...(detail === undefined ? {} : { [DETAIL]: detail }),
      ...(options === undefined ? {} : { options: options.map(({ label, description, [QUESTION_CARD.approveFlag]: approve }) => ({ label, ...(description === undefined ? {} : { description }), ...(approve === true ? { [QUESTION_CARD.approveFlag]: true } : {}) })) }),
      ...(multi_select === undefined ? {} : { multi_select }),
      ...(approves === undefined ? {} : { [QUESTION_CARD.requestField]: requestOf(approves) }),
      ...(about === undefined ? {} : { [QUESTION_CARD.aboutField]: requestOf(about) }),
    }
  })
}

/** A withdrawal's `{cardId, questionIds?}` (duplicates dropped), or undefined when malformed. */
export function withdrawalOf(input) {
  if (!isRecord(input) || !isString(input.cardId) || !optional(input.questionIds, (ids) => Array.isArray(ids) && ids.every(isString))) return undefined
  return { cardId: input.cardId, ...(input.questionIds === undefined ? {} : { questionIds: [...new Set(input.questionIds)] }) }
}

/** A skipped answer: no option and no text (the persona's "empty selections ... mean skipped"). */
export const isSkip = ({ selected, custom }) => selected.length === 0 && !custom

/** Normalize submitted answers in question order. An empty item is a skip, not permission. */
export function answersOf(questions, answers) {
  if (!Array.isArray(answers) || answers.length === 0 || !answers.every((item) => isRecord(item)
    && isString(item.id) && Array.isArray(item.selected) && item.selected.every(isString)
    && unique(item.selected) && optional(item.custom, isString))) return undefined
  const byId = new Map(answers.map((item) => [item.id, item]))
  const checked = []
  for (const { id, options, multi_select } of questions) {
    const answer = byId.get(id)
    if (answer === undefined) continue
    const { selected } = answer
    const custom = answer.custom?.trim()
    if (multi_select !== true && selected.length + (custom ? 1 : 0) > 1) return undefined
    if (selected.some((label) => !options?.some((option) => option.label === label))) return undefined
    checked.push({ id, selected: [...selected], ...(custom ? { custom } : {}) })
  }
  return checked.length === answers.length ? checked : undefined
}

const idList = (value) => value === undefined || (Array.isArray(value) && value.every(nonBlank) && unique(value))
// `cards`: the cardIds of the one message this reply is a share of, its own card among them (absent on
// one-card replies of older builds); `queuedAt`: when it was sent, in ms (absent on older builds).
const validReply = (questions, reply, cardId) => isRecord(reply) && nonBlank(reply.messageId) && answersOf(questions, reply.answers) !== undefined
  && (reply.cards === undefined || (Array.isArray(reply.cards) && reply.cards.every(nonBlank) && unique(reply.cards) && reply.cards.includes(cardId)))
  && optional(reply.queuedAt, Number.isSafeInteger) && optional(reply.contentHash, nonBlank)

const IMAGE_TYPES = new Set(Object.values(QUESTION_IMAGE.format).map(({ type }) => type))
const isSize = (value) => Number.isSafeInteger(value) && value > 0
/** A stored card's images (records of older builds have none): what list() and the image route read. */
const storedImages = (images) => Array.isArray(images) && images.every((item) => isRecord(item)
  && IMAGE_TYPES.has(item.type) && isSize(item.width) && isSize(item.height) && optional(item.caption, isString))

export const questionSchema = Object.freeze({
  parse(value) {
    if (!isRecord(value) || !nonBlank(value.cardId) || !nonBlank(value.sessionId)) throw new TypeError(QUESTION_CARD.malformed)
    // A settled stub keeps only the id lists ask_user_withdraw reports from (absent on older stubs).
    if (value.settled === true && value.reply === undefined && value.outbox === undefined) {
      if (![value.answeredIds, value.skippedIds, value.withdrawnIds, value.approvedIds, value.usedApprovalIds].every(idList)
        || !optional(value.approvedRequests, (requests) => isRecord(requests) && Object.values(requests).every(isRequest))) throw new TypeError(QUESTION_CARD.malformed)
      return value
    }
    if (!Number.isSafeInteger(value.askedAt) || questionsOf(value.questions) === undefined
      || !optional(value[CONTEXT], isString) || !optional(value[QUESTION_IMAGE.field], storedImages)) throw new TypeError(QUESTION_CARD.malformed)
    if (value.reply !== undefined) {
      // Older builds kept one full-batch reply. Normalize on read so an upgrade can recover it.
      if (!validReply(value.questions, value.reply, value.cardId) || value.reply.answers.length !== value.questions.length) throw new TypeError(QUESTION_CARD.malformed)
      const { reply, settled, ...record } = value
      return { ...record, outbox: [reply], answeredIds: settled ? reply.answers.map(({ id }) => id) : [] }
    }
    const { questions, answeredIds = [], outbox = [], skippedIds = [], withdrawnIds = [], returnedAnswers = [], approvedIds = [], usedApprovalIds = [] } = value
    const ids = new Set(questions.map(({ id }) => id))
    const within = (list) => idList(list) && list.every((id) => ids.has(id))
    // Answers DSH did not deliver or a provider refused, kept to be sent again (questions.js `release`,
    // `giveBackAnswers`): valid answers, stamped, with the provider's reason when it gave one.
    const validReturned = Array.isArray(returnedAnswers) && returnedAnswers.every(isRecord)
      && returnedAnswers.every(({ returnedAt, [QUESTION_CARD.refusedReason]: reason }) => Number.isSafeInteger(returnedAt) && optional(reason, isString))
      && (returnedAnswers.length === 0 || answersOf(questions, returnedAnswers.map(({ returnedAt, [QUESTION_CARD.refusedReason]: _reason, ...answer }) => answer)) !== undefined)
    if (!validReturned || !within(answeredIds) || !within(skippedIds) || !within(withdrawnIds) || !within(approvedIds) || !within(usedApprovalIds)
      || !Array.isArray(outbox) || !outbox.every((reply) => validReply(questions, reply, value.cardId))
      || !unique(outbox.map(({ messageId }) => messageId))) throw new TypeError(QUESTION_CARD.malformed)
    const queuedIds = outbox.flatMap(({ answers }) => answers.map(({ id }) => id))
    // A withdrawn question was never answered, and a skipped one was.
    const claimed = new Set([...answeredIds, ...queuedIds])
    if (!unique(queuedIds) || withdrawnIds.some((id) => claimed.has(id)) || !skippedIds.every((id) => claimed.has(id))) throw new TypeError(QUESTION_CARD.malformed)
    return value
  },
})
