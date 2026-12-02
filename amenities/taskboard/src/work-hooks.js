import { ACTIVITY, CLOSED_STATUSES, CODE, NAMESPACE, STATUS } from './constants.js'
import { refusal } from './board.js'
import { CAUSE, withCause } from './hooks.js'
import { activeBindings, closeBindings, sameSession, withActivity, withStatus } from './tasks.js'

export const WORK = Object.freeze({ read: 'session_lifecycle', grant: 'session_watch_grant', revoke: 'session_watch_revoke', cleanup: 'session_cleanup',
  events: Object.freeze(['work-lifecycle', 'work-arm-request']), selectors: Object.freeze(['tree-settled', 'descendant-settled']),
  starts: Object.freeze(['root-start', 'descendant-start']), loss: 'history-lost', retired: 'retired', arm: 'arm-request', ready: 'armed',
})
export const watermark = (value) => typeof value?.generation === 'string' && Number.isSafeInteger(value.sequence) && Number.isSafeInteger(value.runSequence)
export const sameRun = (left, right) => watermark(left) && watermark(right) && left.generation === right.generation && left.runSequence === right.runSequence
export async function workCall(instance, binding, tool, args = {}) {
  try { return await instance()?.bridge(NAMESPACE, [tool], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch }).call(tool, { sessionId: binding.sessionId, ...args }) }
  catch { return undefined }
}
export function workProof(reply) {
  return reply?.ok && typeof reply.assignment?.id === 'string' && watermark(reply.watermark)
    ? { assignmentId: reply.assignment.id, watermark: reply.watermark } : undefined
}
export function retireWatches(doc, bindings, at) {
  const ids = new Set(bindings.map(({ bindingId }) => bindingId))
  const affected = new Set(doc.watches.filter(({ bindingId }) => ids.has(bindingId)).map(({ taskId }) => taskId))
  if (affected.size === 0) return doc
  let next = { ...doc, watches: doc.watches.filter(({ bindingId }) => !ids.has(bindingId)) }
  for (const task of next.tasks) if (affected.has(task.id)) {
    next = withActivity(next, task.id, ACTIVITY.skip, 'Watch source is no longer available.', at)
    if (task.status === STATUS.watching && !next.watches.some(({ taskId }) => taskId === task.id)) next = withStatus(next, task, STATUS.todo, at)
  }
  return next
}

/** Trusted, ordered facts only. An event never claims a binding by session ID alone. */
export function foldWork(doc, event, at, stateOf) {
  const payload = event.payload
  const identity = { ...event.source, sessionId: payload?.sessionId }
  const binding = activeBindings(doc).find((item) => sameSession(item, identity))
  if (!binding?.work || binding.work.assignmentId !== payload.assignment?.id || !watermark(payload.watermark)) return { doc }
  const task = doc.tasks.find(({ id }) => id === binding.taskId)
  if (!task || CLOSED_STATUSES.includes(task.status)) return { doc }
  const before = binding.work.watermark
  const mark = payload.watermark
  if (before.generation !== mark.generation) {
    if (payload.kind !== WORK.loss) return { doc }
    return { doc: retireWatches({ ...doc, bindings: doc.bindings.map((item) => item === binding ? { ...item, work: { assignmentId: binding.work.assignmentId, watermark: mark } } : item) }, [binding], at), binding }
  }
  if (mark.sequence <= before.sequence) {
    // A replay can finish recording a report if the previous write was interrupted.
    return mark.sequence === before.sequence && payload.kind === WORK.selectors[0] ? { doc, binding, kind: payload.kind } : { doc }
  }
  let next = { ...doc, bindings: doc.bindings.map((item) => item === binding ? { ...item, work: { ...item.work, watermark: mark } } : item) }
  if (mark.sequence !== before.sequence + 1) return { doc: retireWatches(next, [binding], at), binding }
  if (payload.kind === WORK.retired) return { doc: retireWatches(closeBindings(next, (item) => item.bindingId === binding.bindingId, WORK.retired, at), [binding], at), binding }
  if (payload.kind === WORK.arm && payload.bindingId === binding.bindingId && payload.taskId === task.id && payload.grantId === binding.work.grantId &&
    WORK.selectors.includes(payload.selector) && !next.watches.some(({ id }) => id === payload.armId) && task.status !== STATUS.awaitingReview) {
    const watch = { id: payload.armId, taskId: task.id, bindingId: binding.bindingId, runId: payload.run.id, runSessionId: payload.run.sessionId,
      eventSelector: payload.selector, state: WORK.ready }
    next = { ...next, watches: [...next.watches, watch] }
  }
  if (WORK.starts.includes(payload.kind) && stateOf(binding) !== 'waiting') next = withStatus(next, task, STATUS.inProgress, at)
  if (WORK.selectors.includes(payload.kind)) {
    const matched = next.watches.filter((watch) => watch.bindingId === binding.bindingId && watch.eventSelector === payload.kind &&
      (watch.runId === payload.run?.id && watch.runSessionId === payload.run?.sessionId))
    if (matched.length) {
      next = { ...next, watches: next.watches.filter((watch) => !matched.includes(watch)) }
      for (const watch of matched) next = withCause(next, task.id, CAUSE.watch, watch.id, payload.outcome)
      if (task.status === STATUS.watching && !next.watches.some(({ taskId }) => taskId === task.id)) next = withStatus(next, task, STATUS.todo, at)
    }
  }
  return { doc: next, binding, kind: payload.kind }
}

export function requireArm(doc, task, id, stateOf) {
  const watch = doc.watches.find((item) => item.taskId === task.id && item.id === id)
  if (!watch || activeBindings(doc, task.id).some((binding) => ['waiting', 'unknown'].includes(stateOf(binding)))) throw refusal(CODE.watchUnavailable)
}
