import { ACTIVITY, NAMESPACE, STATUS } from './constants.js'
import { HOOK } from './blocks.js'
import { withActivity, withStatus } from './tasks.js'

export const FEEDBACK_SOURCE = NAMESPACE + ':feedback'
const FEEDBACK = Object.freeze({ received: 'User feedback received' })

const requestOf = (task) => task.status === STATUS.blocked && !task.hold
  && task.block?.hook?.kind === HOOK.feedback && !task.block.hook.native && task.block.hook.requestId

const cardsOf = ({ tasks }) => tasks.flatMap((task) => {
  const cardId = requestOf(task)
  return cardId ? [{
    cardId, askedAt: task.block.createdAt ?? task.updatedAt,
    question: { id: cardId, header: task.title, question: task.block.reason },
  }] : []
})

export function feedbackProvider(store, now) {
  return {
    list: () => [],
    onChange: (fn) => store.onChange((after, before) => {
      if (after.tasks !== before.tasks && JSON.stringify(cardsOf(after)) !== JSON.stringify(cardsOf(before))) fn()
    }),
    questions: {
      list: () => cardsOf(store.read()),
      async onAnswer({ cardId, questionId, custom }) {
        if (cardId !== questionId || typeof custom !== 'string' || !custom.trim()) return
        await store.change((doc) => {
          // A closed or replaced block is not the question the user answered. No-op on replay too.
          const task = doc.tasks.find((item) => requestOf(item) === cardId)
          if (!task) return {}
          const at = now()
          const next = withActivity(withStatus(doc, task, STATUS.todo, at), task.id, ACTIVITY.owner, FEEDBACK.received, at)
          // The same durable reply already woke or reached Fishball; do not reserve a second wake.
          const wake = next.wakes[task.id] ?? { issued: [] }
          return { doc: { ...next, wakes: { ...next.wakes, [task.id]: { ...wake, todoVersion: task.version + 1 } } } }
        })
      },
    },
  }
}
