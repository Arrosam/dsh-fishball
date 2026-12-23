/** The native ask-user vocabulary, with Fishball's own non-blocking lifecycle. */
import path from 'node:path'
import { SESSION_ROLE } from '../manager/roles.js'
import { APPROVAL_CARD, QUESTION_CARD, QUESTION_IMAGE } from './constants.js'

const string = { type: 'string' }
const arrayOf = (items, bounds = {}) => ({ type: 'array', items, ...bounds })
const objectOf = (properties, required) => ({ type: 'object', properties, ...(required && { required }), additionalProperties: false })
const flag = { type: 'boolean' }
const needsNote = { ...flag, description: QUESTION_CARD.needsNoteDescription }
const option = objectOf({ label: string, description: string, [QUESTION_CARD.needsNoteFlag]: needsNote }, ['label'])
/** The request a question is about (QUESTION_CARD.aboutField). */
const request = objectOf({ [QUESTION_CARD.requestFields.sessionId]: string, [QUESTION_CARD.requestFields.requestId]: string }, Object.values(QUESTION_CARD.requestFields))
const question = objectOf({
  id: string, header: string, question: string, [QUESTION_CARD.invalid.detailField]: string, options: arrayOf(option), multi_select: flag,
  [QUESTION_CARD.choiceRequiredFlag]: flag,
  [QUESTION_CARD.aboutField]: request,
  [QUESTION_CARD.notice.flag]: { type: 'boolean', description: 'true for information that needs no reply: give no options (never invent acknowledgement options); the card shows only Skip. No options or multi_select.' },
}, ['id', 'question'])
const image = objectOf({ path: string, caption: string }, ['path'])

export const QUESTION_PARAMETERS = objectOf({
  [QUESTION_CARD.invalid.contextField]: string,
  [QUESTION_IMAGE.field]: arrayOf(image, { maxItems: QUESTION_CARD.limits.maxImages }),
  questions: arrayOf(question, { minItems: 1 }),
  // Either this alone or questions: checked when the call runs, since DSH's schema subset has no way to say so.
  [APPROVAL_CARD.field]: objectOf({ [APPROVAL_CARD.requestRef]: string, [APPROVAL_CARD.reason]: string }, [APPROVAL_CARD.requestRef, APPROVAL_CARD.reason]),
})
export const WITHDRAW_PARAMETERS = objectOf({ cardId: string, questionIds: arrayOf(string) }, ['cardId'])

const isString = (value) => typeof value === 'string'
export const nonBlank = (value) => isString(value) && value.trim() !== ''
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
/** A refused operation of the ask services: `{ok: false, code, reason?}` (`reason`: QUESTION_CARD.sendRefusal). */
export const refusal = (code, reason) => ({ ok: false, code, ...(reason === undefined ? {} : { reason }) })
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

/** Each of `fields` of `item` that is given but not a boolean. */
const flagProblems = (path, item, fields) => fields.filter((field) => !optional(item[field], isBoolean)).map((field) => at(`${path}.${field}`, RULE.flag))

function optionProblems(path, options) {
  if (!Array.isArray(options)) return [at(path, RULE.options)]
  const problems = options.flatMap((item, index) => {
    const here = `${path}[${index}]`
    if (isString(item)) return [at(here, RULE.bareOption)]
    if (!isRecord(item)) return [at(here, RULE.option)]
    return [
      ...(nonBlank(item.label) ? [] : [at(`${here}.label`, RULE.text)]),
      ...(optional(item.description, isString) ? [] : [at(`${here}.description`, RULE.optionalText)]),
      ...flagProblems(here, item, [QUESTION_CARD.approveFlag, QUESTION_CARD.needsNoteFlag]),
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

/** `reason` as an approval card shows it: one plain line within the bound before and after white space is folded, or undefined. */
function approvalReason(reason) {
  const fits = (text) => text !== '' && characters(text) <= APPROVAL_CARD.reasonChars
  if (!isString(reason) || !fits(reason) || !reason.isWellFormed() || APPROVAL_CARD.reasonRefused.test(reason)) return undefined
  const line = reason.normalize('NFC').trim().replace(/\s+/g, ' ')
  return fits(line) ? line : undefined
}
/**
 * ask_user's approval form as `{requestRef, reason}`, or undefined. Exactly those two fields and nothing beside them
 * (`also`: an argument of the tool itself): a field the system would ignore could make the caller believe the owner agreed
 * to it.
 */
export function approvalAskOf(input, also = []) {
  const { [APPROVAL_CARD.field]: ask, ...rest } = input
  const fields = [APPROVAL_CARD.requestRef, APPROVAL_CARD.reason]
  if (!Object.keys(rest).every((key) => also.includes(key)) || !isRecord(ask) || !Object.keys(ask).every((key) => fields.includes(key))) return undefined
  const reason = approvalReason(ask[APPROVAL_CARD.reason])
  return reason === undefined || !nonBlank(ask[APPROVAL_CARD.requestRef]) ? undefined : { requestRef: ask[APPROVAL_CARD.requestRef], reason }
}
/** The one question of an approval card: its text and options are the system's alone. */
export const approvalQuestionOf = ({ toolName, sessionId, requestId }) => approvalRead({
  id: APPROVAL_CARD.questionId, question: APPROVAL_CARD.question(toolName),
  options: [{ label: APPROVAL_CARD.allow, [QUESTION_CARD.approveFlag]: true }, { label: APPROVAL_CARD.reject }],
  [QUESTION_CARD.requestField]: { sessionId, requestId },
})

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

const CHOICE = QUESTION_CARD.choiceRequiredFlag
const NEEDS_NOTE = QUESTION_CARD.needsNoteFlag
const approves = ({ options }) => Array.isArray(options) && options.some((item) => isRecord(item) && item[QUESTION_CARD.approveFlag] === true)
/**
 * No question a session or a plugin writes can approve a request (the owner, 2026-12-23): only the system's approval card
 * does (approvalQuestionOf). Checked on what is offered, never on a stored record: an earlier build's card must still load.
 */
const approvalOnlyProblems = (path, item) => [
  ...(approves(item) ? [at(`${path}.options`, RULE.approvalOnly)] : []),
  ...(item[QUESTION_CARD.requestField] === undefined ? [] : [at(`${path}.${QUESTION_CARD.requestField}`, RULE.approvalOnly)]),
]
/** Whether `question` of a stored card is an approval an earlier build's session wrote: it approves nothing any more. */
export const isOutdatedApproval = (record, question) => record[APPROVAL_CARD.field] === undefined && approves(question)
/**
 * An approval question as this build reads it. It requires a choice even when an earlier build filed it without the
 * flag (the rule above is checked only on offer, so such a record still loads; upgrade defect 1). And every option but
 * the approving one needs the user's text (the owner, 2026-12-15: only accepting is a bare choice, rejecting needs
 * text), the same general needsNote a Task Board review's Send back carries: so an approval card and a review card take
 * one path, the deck's selection mark stands for accepting only (fishball-ui client.asks-model.js), and core refuses a
 * rejection without text. Read, never required on offer: the model's ask_user call need not spell it.
 */
const approvalRead = (item) => ({
  ...item, [CHOICE]: true,
  options: item.options.map((option) => (isRecord(option) && option[QUESTION_CARD.approveFlag] !== true ? { ...option, [NEEDS_NOTE]: true } : option)),
})
/** One question as this build files and reads it: an approval question as approvalRead, any other as it is. */
const readQuestion = (item) => (isRecord(item) && approves(item) ? approvalRead(item) : item)
/** A stored card's questions as this build reads them (readQuestion): a card filed by an earlier build too. */
const storedQuestions = (record) => (isRecord(record) && Array.isArray(record.questions)
  ? { ...record, questions: record.questions.map(readQuestion) }
  : record)
/** A question that requires a choice must offer one (a notice is refused for the flag itself, noticeProblems). */
function choiceProblems(path, { options, [CHOICE]: required, [QUESTION_CARD.notice.flag]: notice }) {
  if (required !== true || notice === true) return []
  return Array.isArray(options) && options.length > 0 ? [] : [at(`${path}.${CHOICE}`, RULE.choiceOptions)]
}

const NOTICE = QUESTION_CARD.notice
/**
 * A notice has no option at all (the owner, 2026-12-13): options omitted, or the empty list questionsOf stores
 * so a stored notice re-validates; no multi_select and no approved request. Its card's only control is Skip.
 * A question-level `approve` is refused too (otherwise an unknown field, dropped): a notice never approves anything.
 */
function noticeProblems(path, item) {
  if (!optional(item[NOTICE.flag], isBoolean)) return [at(`${path}.${NOTICE.flag}`, RULE.flag)]
  if (item[NOTICE.flag] !== true) return []
  const { options } = item
  return [
    ...(options === undefined || (Array.isArray(options) && options.length === 0) ? [] : [at(`${path}.options`, RULE.noticeOptions)]),
    ...['multi_select', QUESTION_CARD.requestField, QUESTION_CARD.approveFlag, CHOICE].filter((field) => item[field] !== undefined).map((field) => at(`${path}.${field}`, RULE.noticeOnly)),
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
      ...flagProblems(here, item, ['multi_select', CHOICE]),
      ...Object.entries(QUESTION_CARD.invalid.misnamed).filter(([wrong]) => Object.hasOwn(item, wrong)).map(([wrong, right]) => at(`${here}.${wrong}`, RULE.misnamed(right))),
      ...approveProblems(here, item),
      ...choiceProblems(here, item),
      ...noticeProblems(here, item),
      ...(optional(item[QUESTION_CARD.aboutField], isRequest) ? [] : [at(`${here}.${QUESTION_CARD.aboutField}`, RULE.about)]),
    ]
  })
  const ids = questions.map((item) => (isRecord(item) && nonBlank(item.id) ? item.id : undefined))
  return [...problems, ...repeats(ids).map(([index, first]) => at(`${path}[${index}].id`, RULE.distinctId(first)))]
}

/**
 * Every problem of questions about to be offered to the user (an ask_user call, a provider's projected
 * card): questionProblems, then anything only an approval card may hold (approvalOnlyProblems) and the labels
 * the composer could not tell apart (composerLabelProblems).
 */
export function offerProblems(questions, path = QUESTION_CARD.invalid.field) {
  const composer = Array.isArray(questions)
    ? questions.flatMap((item, index) => (isRecord(item)
      ? [...approvalOnlyProblems(`${path}[${index}]`, item), ...composerLabelProblems(`${path}[${index}].options`, item.options)] : []))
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

/** The questions as stored: only their known fields, each read as this build reads it (readQuestion), or undefined when invalid. */
export function questionsOf(questions) {
  if (questionProblems(questions).length > 0) return undefined
  return questions.map(readQuestion).map(({ id, header, question, [DETAIL]: detail, options: given, multi_select, [CHOICE]: choiceRequired, [QUESTION_CARD.requestField]: approves, [QUESTION_CARD.aboutField]: about, [NOTICE.flag]: notice }) => {
    // A notice stores an explicit empty list: the card and the deck read "no options" the same either way.
    const options = notice === true ? [] : given
    return {
      id, question,
      ...(notice === true ? { [NOTICE.flag]: true } : {}),
      ...(header === undefined ? {} : { header }),
      ...(detail === undefined ? {} : { [DETAIL]: detail }),
      ...(options === undefined ? {} : { options: options.map(({ label, description, [QUESTION_CARD.approveFlag]: approve, [NEEDS_NOTE]: needsNote }) => ({
        label, ...(description === undefined ? {} : { description }), ...(approve === true ? { [QUESTION_CARD.approveFlag]: true } : {}), ...(needsNote === true ? { [NEEDS_NOTE]: true } : {}),
      })) }),
      ...(multi_select === undefined ? {} : { multi_select }),
      ...(choiceRequired === true ? { [CHOICE]: true } : {}),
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

/** One answer's readable line (QUESTION_CARD.answerSummary): the reply's summary line and main's silent copy (C05). */
export function answerLine(question, answer) {
  const { answerSummary: S } = QUESTION_CARD
  return isSkip(answer) ? S.skipped(question) : S.answered(question, [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join(S.choiceSeparator))
}

/** The approving option `answer` selects on `question`, or undefined: the one reading of "this answer approves". */
export const approvingOptionOf = (question, { selected }) => question?.options?.find((option) => option[QUESTION_CARD.approveFlag] === true && selected.includes(option.label))

/**
 * Whether any of a send's `answers` (as posted, not yet checked by answersOf) selects an approving option without the
 * click's evidence (QUESTION_CARD.clickedFlag). `selected` alone never approves: core cannot tell a click from an option
 * a client inferred from typed text.
 */
export const approvesUnclicked = (questions, answers) => Array.isArray(answers) && answers.some((item) => Array.isArray(item?.selected)
  && item[QUESTION_CARD.clickedFlag] !== true && approvingOptionOf(questions.find(({ id }) => id === item.id), item) !== undefined)

/** Text with at least one character that shows. */
const SHOWS = /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u
/** A note as core keeps it: trimmed, without the deck's composer mark (QUESTION_CARD.composerMark). */
const noteOf = (custom) => custom?.replaceAll(QUESTION_CARD.composerMark, '').trim()
/**
 * Whether `answer` (`{selected, custom}`, custom normalized) is one `question` takes (the owner, 2026-12-15): its
 * options are the question's, a single-choice question takes at most one, and one option with a note is valid. A skip
 * (no option, no note) is always taken.
 * The two decision rules hold only on an approval or a review (the owner, 2026-12-16; DESIGN "Accept carries the mark"
 * row): `choiceRequired` refuses a note without an option, a `needsNote` option refuses to go without a note. A plain
 * question card holds neither, exactly as the deck does (fishball-ui client.asks-model.js decisionHeldOf runs on an
 * approval and a review only): it takes the user's typed text alone, and a `needsNote` option alone, even when the
 * asker set the flags. Enforcing needsNote here alone made core refuse with invalid-arguments a bare pick the deck had
 * already posted (FIX-CARDERR, a Project card, 2026-12-20). An approval is told by its approve option (approves); a
 * review is a provider's projected card (`projected`): of those, only a Task Board review can carry the flags (a board
 * feedback question takes no such field), so core needs no provider's source name.
 */
function takesAnswer(question, { selected, custom }, projected) {
  const { options, multi_select, [CHOICE]: choiceRequired } = question
  const chosen = selected.map((label) => options?.find((option) => option.label === label))
  if (chosen.includes(undefined) || (multi_select !== true && selected.length > 1)) return false
  if (!projected && !approves(question)) return true
  if (choiceRequired === true && selected.length === 0 && custom) return false
  // Characters nobody can see are no reason for a rejection.
  return (approves(question) ? SHOWS.test(custom ?? '') : custom) ? true : !chosen.some((option) => option[NEEDS_NOTE] === true)
}

/**
 * Normalize submitted answers in question order. An empty item is a skip, not permission. `projected`: the questions
 * are a provider's card (a record with a `source`), read by takesAnswer.
 */
export function answersOf(questions, answers, { projected = false } = {}) {
  if (!Array.isArray(answers) || answers.length === 0 || !answers.every((item) => isRecord(item)
    && isString(item.id) && Array.isArray(item.selected) && item.selected.every(isString)
    && unique(item.selected) && optional(item.custom, isString))) return undefined
  const byId = new Map(answers.map((item) => [item.id, item]))
  const checked = []
  for (const question of questions) {
    const answer = byId.get(question.id)
    if (answer === undefined) continue
    const { selected } = answer
    const custom = noteOf(answer.custom)
    if (!takesAnswer(question, { selected, custom }, projected)) return undefined
    checked.push({ id: question.id, selected: [...selected], ...(custom ? { custom } : {}) })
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

/**
 * A card's issuer (C01; PS1 Project cards): `sessionId` is the session that filed it; a task's card also names the task
 * that session was bound to (`taskId`, non-blank) and may carry the Project binding (`projectId`) stored at issue; a
 * Project card carries `projectId` without `taskId`; a main card carries neither. A provider's projected card
 * (`source`) is the provider's, never a task's, so it carries no task; it may name its owning Project (`projectId`).
 * Older stored cards without `projectId` stay valid.
 */
const validIssuer = ({ taskId, projectId, source }) => optional(projectId, nonBlank)
  && (taskId === undefined || (nonBlank(taskId) && source === undefined))

/** A stored approval card's binding (approval-requests.js), whole or as a settled stub keeps it. */
const isApproval = (value) => isRecord(value) && ['targetId', 'endpointEpoch', 'sessionId', 'requestId'].every((field) => nonBlank(value[field]))
  && optional(value.offerId, nonBlank) && optional(value.bindingId, nonBlank)

export const questionSchema = Object.freeze({
  parse(stored) {
    const value = storedQuestions(stored)
    // Answers already admitted (queued, given back) are checked against the questions as they were filed: a rule this
    // build reads into a stored question (storedQuestions) must not turn an answer taken earlier into a malformed record.
    const filed = isRecord(stored) ? stored.questions : undefined
    if (!isRecord(value) || !nonBlank(value.cardId) || !nonBlank(value.sessionId) || !validIssuer(value)
      || !optional(value[APPROVAL_CARD.field], isApproval)) throw new TypeError(QUESTION_CARD.malformed)
    // A settled stub keeps only the id lists ask_user_withdraw reports from (absent on older stubs).
    if (value.settled === true && value.reply === undefined && value.outbox === undefined) {
      if (![value.answeredIds, value.skippedIds, value.withdrawnIds, value.approvedIds, value.usedApprovalIds].every(idList)) throw new TypeError(QUESTION_CARD.malformed)
      return value
    }
    if (!Number.isSafeInteger(value.askedAt) || questionsOf(value.questions) === undefined
      || !optional(value[CONTEXT], isString) || !optional(value[QUESTION_IMAGE.field], storedImages)) throw new TypeError(QUESTION_CARD.malformed)
    if (value.reply !== undefined) {
      // Older builds kept one full-batch reply. Normalize on read so an upgrade can recover it.
      if (!validReply(filed, value.reply, value.cardId) || value.reply.answers.length !== value.questions.length) throw new TypeError(QUESTION_CARD.malformed)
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
      && (returnedAnswers.length === 0 || answersOf(filed, returnedAnswers.map(({ returnedAt, [QUESTION_CARD.refusedReason]: _reason, ...answer }) => answer)) !== undefined)
    if (!validReturned || !within(answeredIds) || !within(skippedIds) || !within(withdrawnIds) || !within(approvedIds) || !within(usedApprovalIds)
      || !Array.isArray(outbox) || !outbox.every((reply) => validReply(filed, reply, value.cardId))
      || !unique(outbox.map(({ messageId }) => messageId))) throw new TypeError(QUESTION_CARD.malformed)
    const queuedIds = outbox.flatMap(({ answers }) => answers.map(({ id }) => id))
    // A withdrawn question was never answered, and a skipped one was.
    const claimed = new Set([...answeredIds, ...queuedIds])
    if (!unique(queuedIds) || withdrawnIds.some((id) => claimed.has(id)) || !skippedIds.every((id) => claimed.has(id))) throw new TypeError(QUESTION_CARD.malformed)
    return value
  },
})

/**
 * Normalize a viewer argument of the asks list/deck/waiting readers to the contracts
 * `ProjectCardViewerScope` plus `none` (task conversations have no deck). `undefined` keeps the legacy
 * global/main view (all cards incl. Default); `null` is the task/no-deck view. A role identity
 * (`{role:'main'}`, `{role:'project', projectId, projectIds?}`, `{role:'task'}`) is accepted as a
 * convenience. A subtree always includes its own Project id.
 */
export function viewerScopeOf(viewer) {
  const V = QUESTION_CARD.viewerScope
  if (viewer === undefined) return Object.freeze({ kind: V.all })
  if (viewer === null) return Object.freeze({ kind: V.none })
  if (!isRecord(viewer)) return Object.freeze({ kind: V.none })
  const kind = viewer[V.kind] ?? (viewer.role === SESSION_ROLE.main ? V.all
    : viewer.role === SESSION_ROLE.task ? V.none
      : viewer.role === SESSION_ROLE.project || nonBlank(viewer[V.projectId]) ? V.subtree : undefined)
  if (kind === V.all) return Object.freeze({ kind: V.all })
  if (kind !== V.subtree || !nonBlank(viewer[V.projectId])) return Object.freeze({ kind: V.none })
  const projectId = viewer[V.projectId]
  const listed = Array.isArray(viewer[V.projectIds]) ? viewer[V.projectIds].filter(nonBlank) : []
  return Object.freeze({ kind: V.subtree, projectId, projectIds: Object.freeze([...new Set([projectId, ...listed])]) })
}

/** Whether a card/row of owning Project `projectId` (undefined for main-issued, unscoped rows) is in `scope`. */
export function viewerScopeIncludes(scope, projectId) {
  const V = QUESTION_CARD.viewerScope
  if (scope?.[V.kind] === V.all) return true
  if (scope?.[V.kind] !== V.subtree || !nonBlank(projectId)) return false
  return projectId === scope[V.projectId] || (scope[V.projectIds] ?? []).includes(projectId)
}
