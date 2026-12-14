/**
 * What core's chat panels show of the board: the waiting deck's review and feedback questions,
 * and the sidebar's status notices (they follow committed task status, not wakes or close follow-up).
 */
import { createNotifyTransport } from 'fishball-shared/notify-transport'
import { NAMESPACE } from './constants/host.js'
import { ACTIVITY, LOG, REVIEW_CARD } from './constants/presentation.js'
import { STATUS } from './constants/statuses.js'
import { HOOK, pendingHook, unlockBlock } from './blocks.js'
import { activeBindings, unitsOf, withActivity } from './tasks.js'
import { refusalValue } from './input.js'
import { CODE } from './constants/transitions.js'
import { REVIEW, reviewOf } from './reviews.js'
import { stepReviews } from './procedures.js'

const STATUS_NOTICE = Object.freeze({
  label: Object.freeze({ [STATUS.blocked]: 'Blocked', [STATUS.awaitingReview]: 'Awaiting review', [STATUS.done]: 'Done' }),
  heading: (count) => count === 1 ? 'Fishball task board:' : `Fishball task board (${count} changed):`,
  line: ({ status, title }) => `${STATUS_NOTICE.label[status]}: ${title}`,
  stepTitle: (task, step) => `${task.title} · ${step.name}`,
  separator: '\n',
})

function watchStatusNotices({ store, instance, logger, reviewsInPanel = false }) {
  const notify = createNotifyTransport({
    targets: {
      list: () => instance()?.ui?.targets?.list(),
      callTool: (source, name, args) => instance()?.bridge?.(NAMESPACE, [name], source).call(name, args),
    },
    onFailure: (code) => logger?.warn(LOG.statusNoticeFailed, code),
  })
  return store.onChange((after, before, { ownerApprovedTaskId } = {}) => {
    if (after.tasks === before.tasks) return
    // What the owner follows: each task, or each step of a running procedure instead of its derived status.
    const units = (doc) => doc.tasks.flatMap((task) => unitsOf(task).map((unit) => (unit === task ? task : { id: unit.id, status: unit.status, title: STATUS_NOTICE.stepTitle(task, unit) })))
    const prior = new Map(units(before).map((unit) => [unit.id, unit.status]))
    const changed = units(after).filter(({ id, status }) => (
      Object.hasOwn(STATUS_NOTICE.label, status) && prior.has(id) && prior.get(id) !== status
      && !(reviewsInPanel && status === STATUS.awaitingReview)
      && !(id === ownerApprovedTaskId && prior.get(id) === STATUS.awaitingReview && status === STATUS.done)
    ))
    if (changed.length === 0) return
    notify({
      message: [STATUS_NOTICE.heading(changed.length), ...changed.map(STATUS_NOTICE.line)].join(STATUS_NOTICE.separator),
      important: changed.some((task) => task.status === STATUS.awaitingReview),
    })
  })
}

const FEEDBACK_SOURCE = NAMESPACE + ':feedback'
const FEEDBACK = Object.freeze({ received: 'User feedback received' })
const requestOf = (unit) => {
  const hook = pendingHook(unit)
  return hook?.kind === HOOK.feedback && !hook.native ? hook.requestId : undefined
}
/** Each pending owner question of a task or of a step of its running procedure (a step is blocked like a task). */
const questionsOf = ({ tasks }) => tasks.flatMap((task) => unitsOf(task).flatMap((unit) => (requestOf(unit) ? [{ task, unit, cardId: requestOf(unit) }] : [])))

const questionOf = ({ task, unit }, id) => ({ id, header: task.title, question: unit.block.reason, ...unit.block.hook.question })
const cardsOf = (doc) => questionsOf(doc).map((found) => ({ cardId: found.cardId, askedAt: found.unit.block.createdAt ?? found.task.updatedAt, question: questionOf(found, found.cardId) }))

function feedbackProvider(store, now) {
  return {
    list: () => [],
    onChange: (fn) => store.onChange((after, before) => {
      if (after.tasks !== before.tasks && JSON.stringify(cardsOf(after)) !== JSON.stringify(cardsOf(before))) fn()
    }),
    questions: {
      list: () => cardsOf(store.read()),
      async onAnswer({ cardId, questionId, selected, custom }) {
        if (cardId !== questionId || typeof cardId !== 'string' || !Array.isArray(selected) || (!selected.length && !custom?.trim())) return
        await store.change((doc) => {
          // A closed, replaced or already resolved block is not a current question; replay is a no-op.
          const found = questionsOf(doc).find((item) => item.cardId === cardId)
          if (!found) return {}
          const at = now()
          const answer = { selected: [...selected], ...(custom === undefined ? {} : { custom }) }
          // Core calls only after durable admission, so this resolution never queues a second wake.
          const next = unlockBlock(doc, found.task.id, found.unit.id, at, { answer })
          return { doc: withActivity(next, found.task.id, ACTIVITY.owner, FEEDBACK.received, at) }
        })
      },
    },
  }
}

/**
 * The owner's reviews as question cards in core's waiting deck (the owner, 2026-12-11: the Review card
 * behaves exactly like the question card). Each pending review (a task's own, or a procedure step's) is
 * one projected question: its facts and current roster in the detail, and two options, Accept (a task's final
 * review; Approve for a step's) and Send back (the owner, 2026-12-15, review-card-reply v2). The question requires a
 * choice and Send back needs text (core's general flags), so one send from DSH's composer carries the choice and
 * the text: Accept approves with the text as optional feedback, Send back sends the review back with it as the
 * owner's instruction. It is decided only when core's answer reply is admitted (core calls `onAnswer`); any other
 * answer is refused. A refusal (a worker running, the review replaced) throws, so core gives the answer back and
 * keeps the card pending.
 */
const REVIEW_SOURCE = NAMESPACE + ':review'
const reviewDetail = ({ review, sessions }) => {
  const D = REVIEW_CARD.detail
  return [
    D.whatToReview + D.line + review.whatToReview,
    D.howToVerify + D.line + review.howToVerify,
    ...(sessions.length ? [D.sessions + D.line + sessions.map(D.item).join(D.line)] : []),
  ].join(D.paragraph)
}
/** Each pending review with its current roster: `{task, review, step?, sessions}` (a step's own workers only). */
function pendingReviews(doc, stateOf) {
  return doc.tasks.flatMap((task) => {
    const review = reviewOf(task)
    const bindings = activeBindings(doc, task.id)
    const roster = (list) => list.map((binding) => ({ sessionId: binding.sessionId, title: binding.title, state: stateOf(binding) }))
    return [
      ...(review ? [{ task, review, sessions: roster(bindings) }] : []),
      ...stepReviews(task).map(({ id, name, review_record: { id: reviewId, kind, whatToReview, howToVerify } }) => ({
        task, review: { id: reviewId, kind, whatToReview, howToVerify }, sessions: roster(bindings.filter((binding) => binding.stepId === id)),
        step: { id, name, stage: task.procedure.stage + 1, stages: task.procedure.stages.length },
      })),
    ]
  })
}
const optionOf = ({ step }) => (step ? REVIEW_CARD.option.step : REVIEW_CARD.option.final)
const reviewCard = (found) => ({
  cardId: found.review.id,
  askedAt: found.task.updatedAt,
  question: {
    id: found.review.id, header: found.task.title,
    question: found.step ? REVIEW_CARD.question.step(found.step) : REVIEW_CARD.question.final,
    detail: reviewDetail(found),
    options: [{ label: optionOf(found) }, { label: REVIEW_CARD.option.sendBack, [REVIEW_CARD.needsNoteField]: true }],
    [REVIEW_CARD.choiceRequiredField]: true,
    // The note's bound (REVIEW.feedback, either option's text): the deck holds a longer one back before it is sent.
    [REVIEW_CARD.answerMaxField]: REVIEW.feedback.max,
  },
})

const REFUSED = REVIEW_CARD.refused
/** `error` with the owner-facing `reason` core keeps on the given-back answer (REVIEW_CARD.refused.field). */
const withReason = (error, reason) => Object.assign(error, { [REFUSED.field]: reason })
/** Why the board refused `found`'s decision, from the refusal it threw (code and details), in the card's words. */
function refusedReason(error, found) {
  const refused = refusalValue(error)
  const session = (id) => found.sessions.find((item) => item.sessionId === id)?.title || id
  if (refused.code === CODE.reviewSessionBusy) return REFUSED.busy(session(refused.sessionId), refused.state)
  if (refused.code === CODE.reviewUnavailable) return REFUSED.unreachable(session(refused.sessionId))
  if (refused.code === CODE.invalidInput && refused.field === REFUSED.feedbackField) return REFUSED.tooLong(REVIEW.feedback.max)
  if (refused.code === CODE.stale) return REFUSED.stale
  // refusalValue files a code the board does not list under board-unavailable; the reason names the code thrown.
  return REFUSED.other(typeof error?.code === 'string' ? error.code : refused.code)
}

/** Accept (a step's Approve) approves with the note as optional feedback; Send back sends the review back with it as the reason. */
const approveWith = (service, decision, found, note) => service.approve({ ...decision, expectedVersion: found.task.version, ...(note ? { feedback: note } : {}) })
const sendBackWith = (service, decision, found, note) => service.sendBack({ ...decision, feedback: note })
/** The decision of one review answer's `selected` (exactly one option of `found`'s card), or undefined. */
function decisionOf(found, selected) {
  if (selected?.length !== 1) return undefined
  if (selected[0] === optionOf(found)) return approveWith
  return selected[0] === REVIEW_CARD.option.sendBack ? sendBackWith : undefined
}

function reviewQuestionProvider({ store, onBoard, stateOf, owner }) {
  const cards = () => pendingReviews(store.read(), stateOf).map(reviewCard)
  return {
    list: () => [],
    onChange: (fn) => {
      let last = JSON.stringify(cards())
      return onBoard(() => {
        const next = JSON.stringify(cards())
        if (next === last) return
        last = next
        fn()
      })
    },
    questions: {
      list: cards,
      async onAnswer({ cardId, questionId, selected, custom }) {
        // A review already decided or replaced is no longer listed: a replay is a no-op.
        const found = pendingReviews(store.read(), stateOf).find(({ review }) => review.id === cardId && cardId === questionId)
        if (!found) return
        // An unbound board cannot decide: refused (core gives the answer back with the reason), never a silent no-op.
        const service = owner()
        if (!service) throw withReason(Object.assign(new Error(CODE.unavailable), { code: CODE.unavailable }), REFUSED.boardUnavailable)
        const decision = { taskId: found.task.id, reviewId: found.review.id }
        const note = custom?.trim() || undefined
        const decide = decisionOf(found, selected)
        try {
          // Core admits only an answer the card's own rules take (a choice; Send back with a reason); anything else is refused.
          if (!decide || (decide === sendBackWith && !note)) throw Object.assign(new Error(CODE.invalidInput), { code: CODE.invalidInput })
          await decide(service, decision, found, note)
        } catch (error) {
          throw withReason(error, refusedReason(error, found))
        }
      },
    },
  }
}

/** The panels on the bound core (`current()`); answers their disposers. Review cards follow binding and session-state changes too (onBoard hears both). */
export function registerPanels({ instance, current, store, onBoard, stateOf, now, logger, owner }) {
  const reviews = instance.waiting?.register(REVIEW_SOURCE, reviewQuestionProvider({ store, onBoard, stateOf, owner }))
  const feedback = instance.waiting?.register(FEEDBACK_SOURCE, feedbackProvider(store, now))
  return [reviews, feedback, watchStatusNotices({ store, instance: current, logger, reviewsInPanel: Boolean(reviews) })].filter(Boolean)
}
