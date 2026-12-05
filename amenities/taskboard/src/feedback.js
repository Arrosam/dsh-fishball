import { NAMESPACE } from './constants/host.js'
import { ACTIVITY } from './constants/presentation.js'
import { HOOK, pendingHook, unlockBlock } from './blocks.js'
import { withActivity } from './tasks.js'

export const FEEDBACK_SOURCE = NAMESPACE + ':feedback'
const FEEDBACK = Object.freeze({ received: 'User feedback received' })

const requestOf = (task) => {
  const hook = pendingHook(task)
  return hook?.kind === HOOK.feedback && !hook.native ? hook.requestId : undefined
}

const questionOf = (task, id) => ({ id, header: task.title, question: task.block.reason, ...task.block.hook.question })
const cardsOf = ({ tasks }) => tasks.flatMap((task) => {
  const cardId = requestOf(task)
  return cardId ? [{ cardId, askedAt: task.block.createdAt ?? task.updatedAt, question: questionOf(task, cardId) }] : []
})

export function feedbackProvider(store, now) {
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
          const task = doc.tasks.find((item) => requestOf(item) === cardId)
          if (!task) return {}
          const at = now()
          const answer = { selected: [...selected], ...(custom === undefined ? {} : { custom }) }
          // Core calls only after durable admission, so this resolution never queues a second wake.
          const next = unlockBlock(doc, task, at, { answer })
          return { doc: withActivity(next, task.id, ACTIVITY.owner, FEEDBACK.received, at) }
        })
      },
    },
  }
}
