/** One durable reservation per settled manager stop; timers only drive explicit hooks/reminders. */
import { ACTIVITY, CLOSED_STATUSES, LOG, NAMESPACE, SCHEDULE, STATUS } from './constants.js'
import { CAUSE, HOOK, withCause } from './hooks.js'
import { advanceReminders, canRemind } from './task-reminders.js'
import { forceHostStatuses, sessionsOf, withActivity, withStatus } from './tasks.js'
import { isEligible, wakeEntry, wakeNotice } from './wake.js'

const keyOf = (id) => SCHEDULE.notifyKeyPrefix + id
const openTask = (task) => task && !CLOSED_STATUSES.includes(task.status)

function resolveBlocks(doc, now, held) {
  let nextAt
  for (const task of doc.tasks) {
    const hook = task.block?.hook
    if (!hook || task.hold || held.has(task.id)) continue
    if (hook.kind === HOOK.time && hook.at > now) nextAt = Math.min(nextAt ?? hook.at, hook.at)
    const resolved = hook.kind === HOOK.time && now >= hook.at || hook.kind === HOOK.dependency && doc.tasks.some((item) => item.id === hook.taskId && item.status === STATUS.done)
    if (!resolved) continue
    doc = withCause(withStatus(doc, task, STATUS.todo, now), task.id, CAUSE.unblock, task.block.id)
  }
  return { doc, nextAt }
}

function memoFor(doc, stateOf, held) {
  const entries = new Map()
  const eligible = new Set()
  for (const task of doc.tasks) {
    if (held.has(task.id) || task.hold) continue
    const sessions = sessionsOf(doc, task.id, stateOf)
    if (isEligible({ task, sessions })) {
      entries.set(task.id, wakeEntry({ task, sessions }))
      eligible.add(task.id)
    }
  }
  const causeIds = []
  for (const cause of doc.causes) {
    const task = doc.tasks.find((item) => item.id === cause.taskId)
    if (cause.reminderId && !canRemind(task)) continue
    if (!task || held.has(task.id) || task.hold || (!openTask(task) && !(task.status === STATUS.done && cause.kind === CAUSE.approve))) continue
    const label = cause.kind + (cause.text ? ': ' + JSON.stringify(cause.text) : '')
    const entry = entries.get(task.id) ?? '- Task ' + task.id + ' ' + JSON.stringify(task.title) + ' (' + task.status + ')'
    entries.set(task.id, entry + '\n  · ' + label)
    causeIds.push(cause.id)
  }
  return { taskIds: [...entries.keys()], causeIds, text: wakeNotice([...entries.values()]), eligible }
}

export function plan(doc, { now, stopKey, deliverable, stateOf, timing, held = new Set() }) {
  const blocked = resolveBlocks(forceHostStatuses(doc, stateOf, { at: now, held }).doc, now, held)
  const reminders = advanceReminders(blocked.doc, now, timing)
  const earliest = Math.min(blocked.nextAt ?? Infinity, reminders.nextAt ?? Infinity)
  const nextAt = Number.isFinite(earliest) ? earliest : undefined
  let next = reminders.doc
  if (!deliverable || !stopKey || next.stops === stopKey || next.outbox.some((item) => item.cycle)) return { doc: next, nextAt }
  const batch = memoFor(next, stateOf, held)
  if (batch.taskIds.length === 0) return { doc: next, nextAt }
  const noticeId = SCHEDULE.notice.wake + stopKey
  for (const taskId of batch.taskIds) next = withActivity(next, taskId, ACTIVITY.wake, noticeId, now)
  const { eligible: _eligible, ...message } = batch
  return { doc: { ...next, outbox: [...next.outbox, { noticeId, cycle: stopKey, wake: true, ...message }] }, nextAt }
}

export function createScheduler({ store, stateOf, deliverable, notify, timing, now, logger }) {
  let timer, currentCycle
  let tail = Promise.resolve()
  let disposed = false
  const holds = new Map()
  const held = () => new Set(holds.keys())
  function arm(nextAt) {
    clearTimeout(timer)
    if (disposed || nextAt === undefined) return
    timer = setTimeout(() => { void evaluate() }, Math.min(Math.max(nextAt - now(), 0), SCHEDULE.maxTimerMs))
    timer.unref?.()
  }
  function guard(dedupeKey, enqueue) {
    return store.change(async (doc) => {
      const item = doc.outbox.find((entry) => keyOf(entry.noticeId) === dedupeKey)
      if (!item) return { verdict: 'retire' }
      if (!deliverable(doc)) return { verdict: 'hold' }
      if (item.cycle) {
        if (item.cycle !== currentCycle) return { verdict: 'retire' }
        const fresh = memoFor(doc, stateOf, held())
        const admitted = fresh.taskIds.length > 0
        if (!admitted) return { verdict: 'retire' }
      }
      if (enqueue) {
        const batch = item.cycle ? memoFor(doc, stateOf, held()) : undefined
        await enqueue(batch?.text)
        if (item.cycle) return { verdict: 'allow', doc: { ...doc, stops: item.cycle, causes: doc.causes.filter(({ id }) => !batch.causeIds.includes(id)) } }
      }
      return { verdict: 'allow' }
    }).then(({ result }) => result.verdict)
  }
  async function flush() {
    for (const item of store.read().outbox) {
      let status
      try {
        if (item.wake) {
          const verdict = await guard(keyOf(item.noticeId))
          if (verdict === 'hold') continue
          if (verdict === 'retire' && !item.cycle) status = 'retired'
        }
        if (!status) status = (await notify({ pluginId: NAMESPACE, dedupeKey: keyOf(item.noticeId), text: item.text, wake: item.wake, ...(item.wake ? { guarded: true } : {}) }))?.status
        if (status === 'held-for-guard') continue
        await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== item.noticeId),
          ...(item.cycle && doc.stops !== item.cycle && status !== 'retired' ? { stops: item.cycle, causes: doc.causes.filter(({ id }) => !item.causeIds.includes(id)) } : {}),
        } }))
      } catch (error) {
        logger.warn(LOG.notifyFailed, error?.code ?? error?.name)
      }
    }
  }
  function evaluate(stopKey) {
    const run = tail.then(async () => {
      if (disposed || !store.canWrite()) return
      if (stopKey !== undefined) currentCycle = stopKey
      for (let attempt = 0; attempt < 2; attempt++) {
        const { result } = await store.change((doc) => plan(doc, { now: now(), stopKey: currentCycle, deliverable: deliverable(doc), stateOf, timing, held: held() }))
        arm(result.nextAt)
        await flush()
      }
    })
    tail = run.catch((error) => logger.warn(LOG.notifyFailed, error?.code ?? error?.name))
    return tail
  }
  return Object.freeze({ evaluate, guard, hold(taskId) {
    holds.set(taskId, (holds.get(taskId) ?? 0) + 1)
    return () => { const left = holds.get(taskId) - 1; if (left > 0) holds.set(taskId, left); else holds.delete(taskId) }
  }, flush: () => evaluate(), dispose() { disposed = true; clearTimeout(timer) } })
}
