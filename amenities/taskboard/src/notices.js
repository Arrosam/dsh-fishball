/** Sidebar notices follow committed task status, not manager wakes or close follow-up work. */
import { createNotifyTransport } from 'fishball-shared/notify-transport'
import { NAMESPACE } from './constants/host.js'
import { LOG } from './constants/presentation.js'
import { STATUS } from './constants/statuses.js'

const STATUS_NOTICE = Object.freeze({
  label: Object.freeze({ [STATUS.blocked]: 'Blocked', [STATUS.awaitingReview]: 'Awaiting review', [STATUS.done]: 'Done' }),
  heading: (count) => count === 1 ? 'Fishball task board:' : `Fishball task board (${count} changed):`,
  line: (task) => `${STATUS_NOTICE.label[task.status]}: ${task.title}`,
  separator: '\n',
})

export function watchStatusNotices({ store, instance, logger, reviewsInPanel = false }) {
  const notify = createNotifyTransport({
    targets: {
      list: () => instance()?.ui?.targets?.list(),
      callTool: (source, name, args) => instance()?.bridge?.(NAMESPACE, [name], source).call(name, args),
    },
    onFailure: (code) => logger?.warn(LOG.statusNoticeFailed, code),
  })
  return store.onChange((after, before, { ownerApprovedTaskId } = {}) => {
    if (after.tasks === before.tasks) return
    const prior = new Map(before.tasks.map((task) => [task.id, task.status]))
    const changed = after.tasks.filter(({ id, status }) => (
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
