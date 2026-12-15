/**
 * Reserve one merged wake per settled coordinator stop while any wake condition holds; retry it under
 * the same dedupe key. A stop reaches `evaluate` as soon as Fishball is idle after its latest turn
 * (fishball-shared's idle wake, index.js), so the plan has no timing of its own.
 */
import { isDeepStrictEqual } from 'node:util'
import { NAMESPACE } from './constants/host.js'
import { ID } from './constants/persistence.js'
import { LOG } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CLOSED_STATUSES, SESSION_STATE, STATUS } from './constants/statuses.js'
import { dependencyStatus, HOOK, resolveBlocks } from './blocks.js'
import { POLL, completePoll, nextPoll, reservePoll, resolveWatches, watchNoticeCurrent } from './watches.js'
import { awaitsFishball, boardNotice, canRemind, isDue, isEligible, ownerStands, WAKE_TEXT, wakeEntry, wokenUnits } from './wake.js'
import { anyIn, forceHostStatuses, sessionsOf, unitOf, unitSessions, unitsOf, withWakeActivity } from './tasks.js'
import { followsSteps } from './rules.js'
import { claimOf } from './projects.js'

const noticeKey = (noticeId) => SCHEDULE.notifyKeyPrefix + noticeId
const batchSeparator = '\n\n'
/**
 * An owner instruction stands while its unit (the task or a step) awaits Fishball and no session runs or waits on it
 * (Task Board v4: a status change or a session at work answers it); `sessions`: all of the task's.
 */
function instructionStands(item, task, sessions) {
  const unit = unitOf(task, item.stepId)
  if (!awaitsFishball(task, unit)) return false
  const own = unitSessions(task, unit, sessions)
  return !anyIn(own, SESSION_STATE.running) && !anyIn(own, SESSION_STATE.waiting)
}
/** Whether a wake item or cause still stands for `task`: an Approve's while done, an owner instruction (instructionStands), else while open; a watch's for its current arm. */
const ownsWake = (item, task, sessions) => item.taskIds?.includes(task.id) && watchNoticeCurrent(item, task)
  && (item.closed ? task.status === STATUS.done
    : item.instruction ? instructionStands(item, task, sessions) : !CLOSED_STATUSES.includes(task.status))
/** A cause with no task (a general notice) always stands; else while one of its tasks, not `held`, owns it. `sessionsOf(taskId)`: its sessions now. */
const causeStands = (cause, byId, sessionsOf, held = new Set()) => !cause.taskIds?.length
  || cause.taskIds.some((id) => !held.has(id) && byId.has(id) && ownsWake(cause, byId.get(id), sessionsOf(id)))

/**
 * One reason a reserved wake was composed, kept on the item so each is checked again before the first
 * handoff: `entry` a task's or a procedure step's (`stepId`) entry of the merged notice (`context`: a dependency
 * change that rides along only beside another cause), else a notice's own text.
 */
const entryCause = (taskId, text, { context, stepId, streak } = {}) => ({ taskIds: [taskId], text, entry: true, ...(context ? { context } : {}), ...(stepId ? { stepId } : {}), ...(streak ? { streak } : {}) })
const causeOf = ({ taskIds = [], text, closed, instruction, watchId, stepId, streak }) => ({
  taskIds, text, ...(closed ? { closed } : {}), ...(instruction ? { instruction } : {}), ...(watchId !== undefined ? { watchId } : {}), ...(stepId ? { stepId } : {}),
  ...(streak ? { streak } : {}),
})
/**
 * A unit's wakes in a row (`wakes[unitId].streak`): `prior` plus this one, or the first since it became due.
 * The plan removes it once the unit is no longer due, so a later wake counts from one again.
 */
const nextStreak = (prior, now) => (prior ? { since: prior.since, count: prior.count + 1 } : { since: now, count: 1 })
/** The heading's longest-standing streak: the highest count and the earliest start among the entries' (none for context only). */
const longest = (streaks) => (streaks.length === 0 ? undefined
  : { count: Math.max(...streaks.map(({ count }) => count)), since: Math.min(...streaks.map(({ since }) => since)) })
function causeText(causes, now) {
  const entries = causes.filter((cause) => cause.entry)
  // The heading counts tasks; a task's due steps are entries of it.
  const notice = () => boardNotice(entries.map(({ text }) => text), {
    // Every woken unit's streak counts, a standing owner instruction's too (it rides beside the entries).
    tasks: new Set(entries.map(({ taskIds }) => taskIds[0])).size, streak: longest(causes.flatMap(({ streak }) => (streak ? [streak] : []))), now,
  })
  return [...(entries.length ? [notice()] : []), ...causes.filter((cause) => !cause.entry).map(({ text }) => text)].filter(Boolean).join(batchSeparator)
}

function dependencyChange(task, byId, prior) {
  const block = task.block
  if (task.status !== STATUS.blocked || block?.hook.kind !== HOOK.dependency || block.unlockedAt != null) return undefined
  const status = dependencyStatus(byId.get(block.hook.taskId))
  const changed = prior?.id === block.id && prior.status !== status
  // Capture the baseline even while no delivery is possible. Keep a change pending until reserved.
  return { id: block.id, status, pending: changed || (prior?.id === block.id && prior.pending === true) }
}

const withoutOwner = ({ owner: _resolved, ...rest }) => rest
const withoutStreak = ({ streak: _ended, ...rest }) => rest
export function plan(doc, { now, stopKey, deliverable, stateOf, newId, held = new Set() }) {
  // Watches fire before hooks resolve, so a dependency on a watching task unlocks in the same plan as its fire.
  const watches = resolveWatches(forceHostStatuses(doc, stateOf, { at: now, held }).doc, { now, held })
  const blocks = resolveBlocks(watches.doc, { now, held })
  // A fired watch opens its task's procedure, and a resolved step hook moves its task: settle both before any wake.
  let next = forceHostStatuses(blocks.doc, stateOf, { at: now, held }).doc
  const byId = new Map(next.tasks.map((task) => [task.id, task]))
  const wakes = { ...next.wakes }
  const available = deliverable && !next.outbox.some((item) => item.cycle)
  // Each settled stop may carry one wake while any condition holds (the owner, 2026-12-05); the stop itself
  // comes once Fishball is idle (the owner, 2026-12-09 and 2026-12-10).
  const canReserve = available && stopKey != null && next.stops !== stopKey
  // Reopen and Send back are new explicit owner instructions, not repeat reminders from an already-spent stop.
  const pending = next.outbox.filter((item) => item.wake && !item.cycle && (canReserve || item.instruction))
  const sessionsNow = (taskId) => sessionsOf(next, taskId, stateOf)
  const actionable = pending.filter((item) => causeStands(item, byId, sessionsNow, held))
  const entries = []
  const context = []
  const standing = []
  const members = new Set(actionable.flatMap((item) => item.taskIds ?? []))
  // A notice covers its own unit (never a sibling step); an owner instruction between stops takes its task's due units along.
  // A fired watch's notice covers nothing: its task's own entry says why the work came back and what may resolve it.
  const covered = new Set(actionable.filter(({ watchId }) => watchId === undefined).flatMap((item) => (item.taskIds ?? []).map((id) => item.stepId ?? id)))
  const riding = new Set(actionable.filter((item) => item.instruction).flatMap((item) => item.taskIds ?? []))
  // Each unit this plan wakes, with its streak and (a standing owner instruction) its repeat count, kept only if the wake is reserved.
  const streaks = new Map()
  const repeats = new Map()
  const counted = (unitId) => {
    const streak = nextStreak(wakes[unitId]?.streak, now)
    streaks.set(unitId, streak)
    return streak
  }
  for (const task of next.tasks) {
    if (held.has(task.id)) continue
    const sessions = sessionsOf(next, task.id, stateOf)
    // Each unit is woken by the same rules (m06860); a work task following its steps itself carries only the owner's Reopen.
    const ownerOnly = followsSteps(task)
    for (const unit of ownerOnly ? [...unitsOf(task), task] : wokenUnits(task)) {
      const step = unit === task ? null : unit
      if (step && held.has(step.id)) continue
      const own = unitSessions(task, unit, sessions)
      const prior = wakes[unit.id] ?? {}
      const dependency = dependencyChange(unit, byId, prior.dependency)
      if (dependency) wakes[unit.id] = { ...prior, dependency }
      const due = (step || !ownerOnly) && isEligible({ task, unit, sessions: own })
      // The owner's instruction stands while its unit awaits Fishball (Task Board v4): a session running or waiting on it,
      // or a status change, ends it; an unknown session only keeps it quiet (a brief disconnect must not erase the owner's words).
      if (prior.owner && (!awaitsFishball(task, unit) || anyIn(own, SESSION_STATE.running) || anyIn(own, SESSION_STATE.waiting))) wakes[unit.id] = withoutOwner(wakes[unit.id])
      // Checked on every plan, not only when a wake may be reserved: a unit that stopped being due ends its streak.
      if (!due && wakes[unit.id]?.streak && !ownerStands({ wakes, outbox: next.outbox }, task, unit)) wakes[unit.id] = withoutStreak(wakes[unit.id])
      if (!(canReserve || riding.has(task.id)) || covered.has(unit.id)) continue
      const consumed = { ...wakes[unit.id], ...(dependency ? { dependency: { ...dependency, pending: false } } : {}) }
      const free = canRemind(unit, own)
      const owner = free ? wakes[unit.id]?.owner : undefined
      if (due || owner) {
        const streak = counted(unit.id)
        if (owner) {
          const repeat = (owner.repeats ?? 0) + 1
          repeats.set(unit.id, repeat)
          standing.push(causeOf({ taskIds: [task.id], text: WAKE_TEXT.ownerRepeated(repeat, owner.text), instruction: true, stepId: step?.id, streak }))
        }
        // The owner's repeated instruction rides beside the unit's own entry, which lists the options valid now.
        if (due) entries.push(entryCause(task.id, wakeEntry({ task, sessions, step, now, streak }), { stepId: step?.id, streak }))
        members.add(task.id)
        wakes[unit.id] = consumed
      } else if (free && dependency?.pending) {
        // A changed dependency that did not resolve the hook is context, never a wake of its own.
        context.push({ unitId: unit.id, consumed, entry: entryCause(task.id, wakeEntry({ task, sessions, step, instruction: WAKE_TEXT.dependencyChanged }), { context: true, stepId: step?.id }) })
      }
    }
  }
  if (entries.length > 0 || standing.length > 0 || actionable.length > 0) {
    for (const { unitId, consumed, entry } of context) {
      entries.push(entry)
      members.add(entry.taskIds[0])
      wakes[unitId] = consumed
    }
  }
  // A step's wake record goes with the step: only current steps keep one (the map never grows with the stages).
  const current = new Set(next.tasks.flatMap(unitsOf).map((unit) => unit.id))
  for (const id of Object.keys(wakes)) if (id.startsWith(ID.step) && !current.has(id)) delete wakes[id]
  let outbox = next.outbox
  if (available && (canReserve || pending.length)) {
    // A fired watch's own text comes last, after the merged entries and the owner's notices.
    const causes = [...entries, ...actionable.filter(({ watchId }) => watchId === undefined).map(causeOf), ...standing,
      ...actionable.filter(({ watchId }) => watchId !== undefined).map(causeOf)]
    const text = causeText(causes, now)
    const kept = outbox.filter((item) => !pending.includes(item) || (
      !actionable.includes(item) && item.taskIds?.some((id) => held.has(id) && byId.has(id) && ownsWake(item, byId.get(id), sessionsNow(id)))))
    // Keep the same list when nothing left it, so a stop that reserves nothing stays a no-op (F3).
    if (kept.length !== outbox.length) outbox = kept
    if (text) {
      // A single old notice can preserve its identity across an upgrade or restart, also beside its own fired watch's entry.
      const alone = actionable.length === 1 && standing.length === 0
        && entries.every((entry) => actionable[0].watchId !== undefined && !entry.context && entry.taskIds[0] === actionable[0].taskIds?.[0])
      const noticeId = alone ? actionable[0].noticeId : newId(SCHEDULE.notice.wake)
      for (const taskId of members) {
        next = withWakeActivity(next, taskId, noticeId, now)
        if (byId.has(taskId)) wakes[taskId] = { ...wakes[taskId], lastAt: now }
      }
      // Each woken step's own last wake, as the board shows it per step.
      for (const { stepId } of entries) if (stepId) wakes[stepId] = { ...wakes[stepId], lastAt: now }
      // An owner instruction stands while its unit awaits Fishball: later stops repeat its text until a session runs or the status changes.
      for (const item of actionable) if (item.instruction) for (const id of item.taskIds) {
        const unit = byId.has(id) ? unitOf(byId.get(id), item.stepId) : undefined
        if (awaitsFishball(byId.get(id), unit)) {
          wakes[unit.id] = { ...wakes[unit.id], owner: { text: item.text } }
          if (!streaks.has(unit.id)) counted(unit.id)
        }
      }
      for (const [id, streak] of streaks) wakes[id] = { ...wakes[id], streak }
      for (const [id, repeat] of repeats) wakes[id] = { ...wakes[id], owner: { ...wakes[id].owner, repeats: repeat } }
      outbox = [...outbox, { noticeId, taskIds: [...members], text, cycle: canReserve ? stopKey : noticeId, wake: true, causes }]
      if (canReserve) next = { ...next, stops: stopKey }
    }
  }
  const deadlines = [blocks.nextAt, watches.nextAt].filter(Number.isFinite)
  const nextAt = deadlines.length ? Math.min(...deadlines) : undefined
  const heldStop = stopKey ?? null
  // An evaluation that changed nothing hands back the same document, so the store writes and pushes
  // nothing (review 2026-12-08 F3): `wakes` is always a fresh copy, so it is compared by value.
  if (next === doc && outbox === doc.outbox && heldStop === doc.heldStop && isDeepStrictEqual(wakes, doc.wakes)) return { doc, nextAt }
  return { doc: { ...next, wakes, outbox, heldStop }, nextAt }
}

/** `settled()`: Fishball is idle after its latest turn (fishball-shared's idle wake, the same reading as a stop). */
export function createScheduler({ store, stateOf, deliverable, settled, notify, now, newId, logger, runPoll }) {
  let timer
  let tail = Promise.resolve()
  const holds = new Map()
  let disposed = false
  let runningPoll
  // A Project deletion's claimed tasks are held too, also before its close loop takes them (and after
  // a restart until it resumes): the store fences them, so planning them would fail the whole commit.
  const heldTasks = (doc = store.read()) => new Set([...holds.keys(), ...(claimOf(doc)?.tasks ?? [])])
  const cancelStalePoll = (doc) => {
    if (runningPoll && !nextPoll(doc, heldTasks(doc), runningPoll.armId)) runningPoll.controller.abort()
  }
  const unwatch = runPoll && store.onChange?.(cancelStalePoll)

  /** Keep tool execution off both queues; only its fenced verdict runs under the writer. */
  async function checkPoll({ watch }) {
    const controller = new AbortController()
    runningPoll = { armId: watch.id, controller }
    try {
      const attemptId = newId(POLL.attemptPrefix)
      const { result } = await store.change((doc) => disposed || controller.signal.aborted ? {}
        : reservePoll(doc, { armId: watch.id, attemptId, held: heldTasks(doc), now: now() }))
      if (disposed || controller.signal.aborted || result.script === undefined) return
      let matched = false
      try { matched = (await runPoll({ armId: watch.id, script: result.script, signal: controller.signal })) === true } catch { /* a failed read is not a match */ }
      if (!disposed && !controller.signal.aborted) await store.change((doc) => {
        if (disposed || controller.signal.aborted) return {}
        return { doc: completePoll(doc, { armId: watch.id, attemptId, held: heldTasks(doc), now: now(), matched }) }
      })
    } catch (error) { logger.warn(LOG.pollWriteFailed, error?.code ?? error?.name) }
    finally { runningPoll = undefined; if (!disposed) void evaluate() }
  }

  function schedule(nextAt) {
    if (disposed) return
    const doc = store.read()
    cancelStalePoll(doc)
    const poll = runPoll && !runningPoll ? nextPoll(doc, heldTasks(doc)) : undefined
    if (poll && poll.watch.dueAt <= now()) void checkPoll(poll)
    else if (poll) nextAt = Math.min(nextAt ?? poll.watch.dueAt, poll.watch.dueAt)
    arm(nextAt)
  }

  /** The board's next deadline (a hook, a watch), a failed notify's retry time and the failed flushes in a row. */
  let deadline
  let retryAt
  let failedFlushes = 0
  const arm = (nextAt) => { deadline = nextAt; rearm() }
  const rearm = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    // A retry time already passed was served by the flush that follows this arm: never a 0 ms re-attempt.
    const due = Math.min(deadline ?? Number.POSITIVE_INFINITY, retryAt > now() ? retryAt : Number.POSITIVE_INFINITY)
    if (disposed || !Number.isFinite(due)) return
    timer = setTimeout(() => { timer = undefined; void evaluate() }, Math.min(Math.max(due - now(), 0), SCHEDULE.maxTimerMs))
    timer.unref?.()
  }
  /** A failed notify stays reserved and nothing else may evaluate soon (an unattended board), so this timer retries it. */
  const retryAfter = (failed) => {
    const { firstMs, maxMs, factor } = SCHEDULE.notifyRetry
    failedFlushes = failed ? failedFlushes + 1 : 0
    retryAt = failed ? now() + Math.min(firstMs * factor ** (failedFlushes - 1), maxMs) : undefined
    rearm()
  }

  /** Retire an accepted item. */
  const retire = (item) => store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== item.noticeId) } }))

  /**
   * A reserved wake as it may be handed off now: before its first handoff only the causes that still
   * stand, under the reserved key; frozen from then on. It waits while a standing cause's task is held.
   */
  async function prepareWake(noticeId) {
    const { result } = await store.change((doc) => {
      const item = doc.outbox.find((entry) => entry.noticeId === noticeId)
      if (!item || !deliverable(doc)) return {}
      const byId = new Map(doc.tasks.map((task) => [task.id, task]))
      // An entry stands only while its task (or step) would still wake Fishball now; it no longer does once a
      // session started running or Fishball moved the task (e.g. to awaiting_review) since the reservation.
      const eligible = (cause) => !cause.entry || cause.context
        || cause.taskIds.some((id) => byId.has(id) && isDue({ task: byId.get(id), sessions: sessionsOf(doc, id, stateOf) }, cause.stepId ?? id))
      const standing = item.causes.filter((cause) => causeStands(cause, byId, (id) => sessionsOf(doc, id, stateOf)) && eligible(cause))
      const current = standing.some((cause) => !cause.context) ? standing : []
      const held = heldTasks(doc)
      if (current.some((cause) => held.has(cause.stepId) || cause.taskIds.some((id) => held.has(id)))) return {}
      // After the first possible handoff, never reuse a dedupe key with another payload.
      if (item.frozen) return { ready: item }
      const text = causeText(current, now())
      const ready = text ? { ...item, taskIds: [...new Set(current.flatMap((cause) => cause.taskIds))], causes: current, text, frozen: true } : undefined
      const outbox = ready ? doc.outbox.with(doc.outbox.indexOf(item), ready) : doc.outbox.filter((entry) => entry !== item)
      // A batch retired before handoff never used its stop. Let other pending causes use it.
      return { doc: { ...doc, outbox, ...(!ready && doc.stops === item.cycle ? { stops: null } : {}) }, ready }
    })
    return result.ready
  }

  /** The stop the next plan may reserve against (null: none, a manager turn started). */
  let currentCycle
  /** Wakes core accepted so far: each one supersedes every stop reported before it (see evaluate). */
  let handoffs = 0
  /**
   * Send what the outbox holds; an accepted item leaves it. A wake waits until Fishball may be told (a
   * held report, `wake: false`, may go now). A failed item stays reserved and is retried under the
   * same dedupe key (core deduplicates), never holding back the others.
   */
  async function flush() {
    let failed = false
    for (const queued of store.read().outbox) {
      if (disposed) return
      if (queued.wake && (!queued.cycle || !deliverable(store.read()) || !mayHandOff(queued))) continue
      const item = queued.causes ? await prepareWake(queued.noticeId) : queued
      if (disposed || !item || (item.wake && !deliverable(store.read()))) continue
      try {
        await notify({ pluginId: NAMESPACE, dedupeKey: noticeKey(item.noticeId), text: item.text, wake: item.wake })
      } catch (error) {
        logger.warn(LOG.notifyFailed, error?.code ?? error?.name)
        failed = true
        if (!item.unconfirmed) await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.map((entry) => entry.noticeId === item.noticeId ? { ...entry, unconfirmed: true } : entry) } }))
        continue
      }
      // An accepted wake starts a Fishball turn, which supersedes the retained stop just as a turn start does
      // (evaluate(null); 87126df8). Without this, evaluate's recovery pass re-reserved the same due tasks under a
      // stop this handoff had just superseded, and that batch then waited for a turn end that never belonged to it.
      if (item.wake) { currentCycle = null; handoffs += 1 }
      await retire(item)
    }
    retryAfter(failed)
  }

  /**
   * A wake reserved at a stop is handed off only while Fishball is idle (`settled`): one left over when a
   * turn started waits until Fishball is idle after that turn, whatever its outcome. An owner instruction's own cycle
   * goes when deliverable.
   */
  const mayHandOff = (item) => item.cycle === item.noticeId || settled()
  /** `stopKey`: a new settled stop; null drops the retained one (a manager turn started); omitted re-evaluates against it. */
  function evaluate(stopKey) {
    // A stop reported while a wake's handoff is in flight runs after that handoff (one evaluation at a time), yet the
    // accepted wake superseded it as well: reserving under it would wait for an idle moment after a turn that never
    // came, and block every later reservation meanwhile (TBSC-ST-01).
    const reportedAt = handoffs
    const run = tail.then(async () => {
      if (disposed || !store.canWrite()) return
      if (stopKey !== undefined) currentCycle = reportedAt === handoffs ? stopKey : null
      const reserve = () => store.change((doc) => {
        const planned = plan(doc, { now: now(), stopKey: currentCycle, deliverable: deliverable(doc), stateOf, newId, held: heldTasks(doc) })
        return { doc: planned.doc, nextAt: planned.nextAt }
      })
      const recovering = store.read().outbox.some((item) => item.cycle)
      const { result } = await reserve()
      schedule(result.nextAt)
      await flush()
      // A recovered or retired batch can make the current stop available to newer pending work.
      const doc = store.read()
      if (recovering && !disposed && deliverable(doc) && doc.stops !== currentCycle && !doc.outbox.some((item) => item.cycle)) {
        const next = await reserve()
        schedule(next.result.nextAt)
        await flush()
      }
    })
    tail = run.catch((error) => logger.warn(LOG.notifyFailed, error?.code ?? error?.message))
    return tail
  }

  return Object.freeze({
    evaluate,
    /**
     * Keep a task (a close: also its host-forced statuses and reserved wake) or a step being judged (its own wake only)
     * from waking Fishball until the returned release, which evaluates again.
     */
    hold(id) {
      holds.set(id, (holds.get(id) ?? 0) + 1)
      cancelStalePoll(store.read())
      let released = false
      return () => {
        if (released) return
        released = true
        const left = holds.get(id) - 1
        if (left > 0) holds.set(id, left)
        else holds.delete(id)
        void evaluate()
      }
    },
    flush: () => evaluate(),
    dispose() { disposed = true; unwatch?.(); runningPoll?.controller.abort(); arm(undefined) },
  })
}
