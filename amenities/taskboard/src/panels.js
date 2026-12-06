/**
 * What core's chat panels show of the board: the waiting panel's review rows and feedback questions,
 * and the sidebar's status notices (they follow committed task status, not wakes or close follow-up).
 */
import { createNotifyTransport } from 'fishball-shared/notify-transport'
import { NAMESPACE } from './constants/host.js'
import { ACTIVITY, LOG } from './constants/presentation.js'
import { STATUS } from './constants/statuses.js'
import { HOOK, pendingHook, unlockBlock } from './blocks.js'
import { activeBindings, unitsOf, withActivity } from './tasks.js'
import { reviewOf } from './reviews.js'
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
 * The chat waiting panel's review rows, with each row's current roster. Rows are republished on any
 * board or session-state change that changes them (a detach of the last worker, an idle attach,
 * inventory reconciliation), keyed by the review ID so the panel keeps the owner's typed feedback.
 */
function reviewProvider({ store, onBoard, stateOf }) {
  const list = () => {
    const doc = store.read()
    const row = (task, review, bindings, step) => ({
      id: review.id, taskId: task.id, title: task.title, version: task.version, review, ...(step ? { step } : {}),
      sessions: bindings.map((binding) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, title: binding.title, state: stateOf(binding) })),
    })
    return doc.tasks.flatMap((task) => {
      const review = reviewOf(task)
      const bindings = activeBindings(doc, task.id)
      return [
        ...(review ? [row(task, review, bindings)] : []),
        // A step review names its stage (n of N) for the owner's "Review stage n/N: <step>" (2026-12-06).
        ...stepReviews(task).map(({ id, name, review_record: { id: reviewId, kind, whatToReview, howToVerify } }) => row(
          task, { id: reviewId, kind, whatToReview, howToVerify }, bindings.filter((binding) => binding.stepId === id),
          { id, name, stage: task.procedure.stage + 1, stages: task.procedure.stages.length })),
      ]
    })
  }
  return {
    list,
    onChange: (fn) => {
      let last = JSON.stringify(list())
      return onBoard(() => {
        const next = JSON.stringify(list())
        if (next === last) return
        last = next
        fn()
      })
    },
  }
}

/** The panels on the bound core (`current()`); answers their disposers. Review rows follow binding and session-state changes too (onBoard hears both). */
export function registerPanels({ instance, current, store, onBoard, stateOf, now, logger }) {
  const reviews = instance.waiting?.register(NAMESPACE, reviewProvider({ store, onBoard, stateOf }))
  const feedback = instance.waiting?.register(FEEDBACK_SOURCE, feedbackProvider(store, now))
  return [reviews, feedback, watchStatusNotices({ store, instance: current, logger, reviewsInPanel: Boolean(reviews) })].filter(Boolean)
}