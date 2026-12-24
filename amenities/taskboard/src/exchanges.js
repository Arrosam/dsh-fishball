/**
 * The manager ↔ Task session exchange (PS1-WORKER; approved PS1-ADVISOR report, 2026-12-22). A Project manages its tasks
 * and a task's own Session leads the engineering, so they talk through the card, never through a worker or a transcript.
 * `task.exchanges` holds durable entries (constants/exchanges.js):
 * - `message`: the manager's words to the Task;
 * - `request`: the Task's question to its manager. `open` until the manager answers it (`answered`, `answer.by` project:
 *   never the owner's words, never proof of a high-risk approval) or escalates it (`escalated`: the waiting unit is
 *   blocked on ONE projected owner question, `block.escalates`, whose answer settles the request, blocks.js).
 * An open request is addressed to the task's manager NOW (`managerAddress`), so a move hands it to the new manager.
 * Pure over the document: service.js runs these inside the board write, board-context.js inside derive and settle.
 */
import { EXCHANGE_BY, EXCHANGE_KIND, EXCHANGE_LIMIT, EXCHANGE_STATE, EXCHANGE_TEXT } from './constants/exchanges.js'
import { ID } from './constants/persistence.js'
import { ACTIVITY } from './constants/presentation.js'
import { FACT_RECIPIENT, SCHEDULE } from './constants/scheduling.js'
import { isClosed, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkNoOwnerQuestion, HOOK, normalizeBlock, unlockBlock } from './blocks.js'
import { nonblank, refusal, taskText } from './input.js'
import {
  factAddress, hasTaskSession, managerAddress, revisedUnit, runsProcedure, settleProcedure, unitOf, unitsOf, withActivity, withExchange, withNotice, withTask, withTasks,
} from './tasks.js'
import { handled } from './failures.js'
import { isOwnerStopped } from './wake.js'

const isOpen = (item) => item.kind === EXCHANGE_KIND.request && item.state === EXCHANGE_STATE.open
/** The open Task→manager requests of `task` (a closed task has none). */
export const openRequests = (task) => (isClosed(task) ? [] : (task.exchanges ?? []).filter(isOpen))
/**
 * Whether `unit` (the task, or one of its steps) waits for the manager: the Task is not nudged about its ongoing work
 * meanwhile. A lifted block or a fired watch is news, not a nudge, so it is still told (the owner's answer above all).
 */
export const awaitsManager = (task, unit) => unit.status === STATUS.inProgress && openRequests(task).some((item) => item.stepId === undefined || item.stepId === unit.id)
/**
 * Whether `exchangeId` may still be handed over: a request while it is unanswered; a message or answer while its task is
 * open (its text is the fact's own, so it is delivered even when the card's bounded list has dropped the entry).
 */
export const exchangeCurrent = (task, exchangeId, toManager) => !isClosed(task) && (!toManager || openRequests(task).some((item) => item.id === exchangeId))
/** The open requests of `tasks` as a manager's live view lists them (prompt.js, project-prompt.js). */
export const requestsView = (tasks) => tasks.flatMap((task) => openRequests(task).map(({ id, text, stepId }) => ({
  taskId: task.id, requestId: id, ...(stepId === undefined ? {} : { stepId }), question: text,
})))

/** Every request that still waits (open, or escalated to the owner) and the newest settled entries, so a card never grows without bound. */
function kept(entries) {
  const waits = (item) => isOpen(item) || item.state === EXCHANGE_STATE.escalated
  const settled = new Set(entries.filter((item) => !waits(item)).slice(-EXCHANGE_LIMIT.settled))
  return entries.filter((item) => waits(item) || settled.has(item))
}
const added = (doc, task, entry, line, at) => withActivity(
  withTask(doc, task, { ...task, exchanges: kept([...(task.exchanges ?? []), entry]) }), task.id, ACTIVITY.exchange, line, at)

const noticeOf = (...parts) => SCHEDULE.notice.exchange + parts.join(SCHEDULE.notice.separator)
/** One exchange text handed to the Task's own Session alone, as a requirement addition is. */
const toTask = (doc, task, exchangeId, noticeId, text, stepId) => withNotice(handled(doc, task.id), {
  noticeId, taskIds: [task.id], ...(stepId === undefined ? {} : { stepId }), exchangeId, text, wake: true, recipient: FACT_RECIPIENT.task,
})
/** One telling of open request `item` to the task's manager now; `key` makes the telling its own occurrence. */
export const requestFact = (task, item, ...key) => ({
  noticeId: noticeOf(item.id, ...key), taskIds: [task.id], exchangeId: item.id, wake: true, text: EXCHANGE_TEXT.request(task, item), ...managerAddress(task),
})

/**
 * `told`: how often a request was handed to its manager (`count`) and whether one telling is still queued (`pending`, its
 * notice `noticeId`), for the Project it was last addressed to: at most EXCHANGE_LIMIT.tells, then it only stands in that
 * manager's live view.
 */
const firstTelling = (task, { noticeId }) => ({ count: 0, pending: true, noticeId, projectId: task.project_id })

/** An exchange needs an open task led by its own Session; a manager's refusal says how to start one. */
function checkLed(task) {
  if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
  if (!hasTaskSession(task)) throw refusal(CODE.taskSessionUnavailable, 'taskId', undefined, { hint: EXCHANGE_TEXT.startFirst })
}
/**
 * What a manager may not do while the owner's Stop of the task stands: say anything to it. Refused before anything is
 * written, so nothing of the manager's waits behind that Stop (the owner, 2026-12-22).
 */
export function checkNotOwnerStopped(doc, task, field) {
  if (isOwnerStopped(doc, task.id)) throw refusal(CODE.taskOwnerStopped, field, undefined, { hint: EXCHANGE_TEXT.ownerStopped })
}
const textOf = (value, field) => taskText(value, EXCHANGE_LIMIT.chars, field)

/** The manager's message to the Task: kept on the card and delivered to its Session. */
export function sendMessage(doc, task, { text }, at, newId) {
  checkLed(task)
  const entry = { id: newId(ID.exchange), kind: EXCHANGE_KIND.message, text: textOf(text, 'text'), at, projectId: task.project_id }
  const next = added(doc, task, entry, EXCHANGE_TEXT.activity.message, at)
  return { doc: toTask(next, task, entry.id, noticeOf(entry.id), EXCHANGE_TEXT.message(entry.text)), exchange: entry }
}

/** The Task's question to its manager; `stepId` names the one running step that waits for it, if not the whole task. */
export function askManager(doc, task, { question, stepId }, at, newId) {
  checkLed(task)
  if (stepId !== undefined && (!nonblank(stepId) || stepId === task.id || unitOf(task, stepId) === undefined)) throw refusal(CODE.stepNotFound, 'stepId')
  if (openRequests(task).length >= EXCHANGE_LIMIT.open) throw refusal(CODE.limitReached, 'question')
  const asked = {
    id: newId(ID.exchange), kind: EXCHANGE_KIND.request, state: EXCHANGE_STATE.open, text: textOf(question, 'question'), at,
    ...(stepId === undefined ? {} : { stepId }),
  }
  const fact = requestFact(task, asked)
  const entry = { ...asked, told: firstTelling(task, fact) }
  return { doc: withNotice(added(doc, task, entry, EXCHANGE_TEXT.activity.request(entry.id), at), fact), exchange: entry }
}

function openRequest(task, requestId) {
  checkLed(task)
  const item = (task.exchanges ?? []).find((entry) => entry.id === requestId && entry.kind === EXCHANGE_KIND.request)
  if (item === undefined) throw refusal(CODE.requestNotFound, 'requestId')
  if (!isOpen(item)) throw refusal(CODE.requestSettled, 'requestId')
  return item
}

/** The manager answers within its authority; the Task is told whose answer it is. */
export function answerRequest(doc, task, { requestId, text }, at) {
  const item = openRequest(task, requestId)
  const answer = { by: EXCHANGE_BY.project, projectId: task.project_id, text: textOf(text, 'text'), at }
  const settled = withExchange(doc, task.id, item.id, { state: EXCHANGE_STATE.answered, answer })
  const next = withActivity(settled, task.id, ACTIVITY.exchange, EXCHANGE_TEXT.activity.answered(item.id), at)
  return { doc: toTask(next, task, item.id, noticeOf(item.id, EXCHANGE_STATE.answered), EXCHANGE_TEXT.answer(item, answer.text)) }
}

/**
 * The manager hands an open request to the owner: the waiting unit (the task, or the request's step) is blocked on one
 * projected owner question in this write. Unlike a hand-set block it is taken while the Task's workers run, and running
 * work does not lift it (rules.js forcedInProgress): only what depends on the decision waits. The owner's answer goes to
 * the Task directly through the block's own unlock, and settles the request with it.
 */
export function escalateRequest(doc, task, { requestId, reason, ownerQuestion }, at, newId) {
  const item = openRequest(task, requestId)
  if (item.stepId === undefined && runsProcedure(task)) throw refusal(CODE.stepRequired, 'requestId', undefined, { hint: EXCHANGE_TEXT.stepNeeded })
  const unit = unitOf(task, item.stepId)
  if (unit === undefined) throw refusal(CODE.stepNotOpen, 'requestId')
  if (unit.status !== STATUS.inProgress && unit.status !== STATUS.blocked) throw refusal(CODE.notAllowed, 'taskId')
  checkNoOwnerQuestion(unit)
  const block = { ...normalizeBlock(doc, task, { reason, hook: { kind: HOOK.feedback, question: ownerQuestion } }, at, newId), escalates: item.id }
  const marked = withExchange(doc, task.id, item.id, { state: EXCHANGE_STATE.escalated, blockId: block.id })
  const current = marked.tasks.find((candidate) => candidate.id === task.id)
  const target = unitOf(current, unit.id)
  const written = withTask(marked, current, revisedUnit(current, target, { status: STATUS.blocked, block }, at, unit.status !== STATUS.blocked))
  const next = settleProcedure(withTasks(marked, written.tasks, { at }), task.id, at)
  return { doc: withActivity(handled(next, task.id), task.id, ACTIVITY.exchange, EXCHANGE_TEXT.activity.escalated(item.id), at), blockId: block.id }
}

/**
 * After `task` moved: each open request is told to its new manager (the old lane's copy is obsolete by its stamp). A
 * repeated call for the same move changes nothing.
 */
export const readdressRequests = (doc, task) => openRequests(task).filter((item) => item.told.projectId !== task.project_id).reduce((next, item) => {
  const fact = requestFact(task, item, task.project_id, task.version)
  return withNotice(withExchange(next, task.id, item.id, { told: firstTelling(task, fact) }), fact)
}, doc)

/**
 * The owner's answer to an escalated request: settled as the owner's decision and handed to the Task's Session at once, in
 * the write that lifts the block. A lifted block alone is only told while no worker runs, and an escalation is taken
 * while they do. It goes to the Task alone: neither its manager nor main is woken for it.
 */
export function ownerAnswered(doc, taskId, unitId, exchangeId, answer, at) {
  const settled = withExchange(doc, taskId, exchangeId, { state: EXCHANGE_STATE.answered, answer: { by: EXCHANGE_BY.owner, ...answer, at } })
  const task = settled.tasks.find((item) => item.id === taskId)
  const item = task?.exchanges?.find((entry) => entry.id === exchangeId)
  if (item === undefined || isClosed(task) || !hasTaskSession(task)) return settled
  return toTask(settled, task, item.id, noticeOf(item.id, EXCHANGE_BY.owner), EXCHANGE_TEXT.ownerAnswer(item, answer), unitId === task.id ? undefined : unitId)
}

/**
 * The owner's answer `{selected, custom?}` resolving the unit's pending userFeedback hook, main's projected question
 * (panels.js) or a task's linked one (service.js feedbackAnswered): unlocked with the answer as its evidence, and logged.
 */
export function answeredBlock(doc, taskId, unitId, at, { selected, custom }) {
  const answer = { selected: [...selected], ...(custom === undefined ? {} : { custom }) }
  // A question its manager escalated (exchanges.js) settles the Task's request too, as the owner's decision.
  const escalated = unitOf(doc.tasks.find((task) => task.id === taskId), unitId)?.block?.escalates
  const resolved = withActivity(unlockBlock(doc, taskId, unitId, at, { answer }), taskId, ACTIVITY.owner, EXCHANGE_TEXT.activity.feedback, at)
  return escalated === undefined ? resolved : ownerAnswered(resolved, taskId, unitId, escalated, answer, at)
}

/** An escalated request whose owner question was replaced by hand (its block is no longer the unit's) waits for nobody: withdrawn. */
export const withdrawStranded = (doc) => doc.tasks.reduce((next, task) => (task.exchanges ?? [])
  .filter((item) => item.state === EXCHANGE_STATE.escalated && !unitsOf(task).concat(task).some((unit) => unit.block?.id === item.blockId))
  .reduce((result, item) => withExchange(result, task.id, item.id, { state: EXCHANGE_STATE.withdrawn }), next), doc)

/**
 * The manager's words (an exchange or a requirement addition) that a turn of the Task took but ended before reading, the
 * owner's Stop above all: DSH drops such a message. They are queued again under a new key, a bounded number of times; the
 * Stop's latch then holds them until the owner continues the task. A retired script watch's notice (watch/retirement.js),
 * which may be its manager's, is too; it goes to whoever is responsible by now. So is what a watch found, to the lane it was on: the
 * manager's, or the Task's while that is open.
 */
export function redeliver(doc, { key, summary, payloadRef: { redelivery = 0, projectId: past, ...ref } }) {
  const { taskIds: [taskId] } = ref
  const task = doc.tasks.find((item) => item.id === taskId)
  const managersFind = ref.foundId !== undefined && past !== undefined
  if (task === undefined || (isClosed(task) && !managersFind) || redelivery >= EXCHANGE_LIMIT.redeliveries) return doc
  return withNotice(doc, {
    ...ref, noticeId: [key, redelivery + 1].join(SCHEDULE.notice.separator), text: summary, wake: true,
    ...(managersFind ? managerAddress(task) : factAddress(task)), redelivery: redelivery + 1,
  })
}

/** The telling with notice `key` left the queue: `admitted` counts it as handed to the manager. */
export function settleTelling(doc, taskId, exchangeId, key, admitted) {
  const item = doc.tasks.find((task) => task.id === taskId)?.exchanges?.find((entry) => entry.id === exchangeId)
  // A task may move away and back: an earlier telling's late outcome is not the present one's.
  if (item?.told?.pending !== true || item.told.noticeId !== key) return doc
  return withExchange(doc, taskId, exchangeId, { told: { ...item.told, count: item.told.count + (admitted ? 1 : 0), pending: false } })
}

/** At the manager's completed turn end `key`: each still open request that turn left unanswered is told again, within the cap. */
export const retoldRequests = (doc, task, key) => openRequests(task)
  .filter(({ told }) => !told.pending && told.count < EXCHANGE_LIMIT.tells)
  .reduce((next, item) => {
    const fact = requestFact(task, item, key)
    return withNotice(withExchange(next, task.id, item.id, { told: { ...item.told, pending: true, noticeId: fact.noticeId } }), fact)
  }, doc)
