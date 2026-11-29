/**
 * The board's operations, shared by Fishball's tools (tools.js) and the owner's routes (routes.js),
 * so both enforce one set of rules (contract §3–§4). Each write runs under the store's writer with
 * the observed session states, then asks the scheduler to evaluate the affected edge.
 */
import { randomUUID } from 'node:crypto'
import { ACTIVITY, CODE, END_REASON, HOST, NAMESPACE, OWNER, ROUTE, SCHEDULE } from './constants.js'
import { addTasks, changeMemo, isRecord, refusal, updateTask } from './board.js'
import { isTimeZone, localDay, normalizeRoutine, usedOn } from './routine.js'
import { attach, closeBindings, newEpisode, sessionsOf, withActivity, withTasks, zoneOf } from './tasks.js'
import { approveCommit, assertDroppable, dropCommit, dropPlan, instructionOf, overtakenRefusal, ownedTask, ownerArgs, reopenCommit } from './owner.js'
import { boardView } from './view.js'

export const newId = (prefix) => prefix + randomUUID()
const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
const taskIn = (doc, taskId) => {
  if (typeof taskId !== 'string') invalid('taskId')
  return doc.tasks.find((task) => task.id === taskId) ?? (() => { throw refusal(CODE.notFound, 'taskId') })()
}
const checkVersion = (task, expected) => {
  if (expected !== undefined && expected !== task.version) throw refusal(CODE.stale, 'expectedVersion')
}
const ROUTINE_ARGS = Object.freeze(['taskId', 'expectedVersion', 'clear', 'maxWakesPerDay', 'minIntervalSeconds', 'durationSeconds', 'unlimited', 'renew'])
const ROUTINE_FIELDS = Object.freeze(['maxWakesPerDay', 'minIntervalSeconds', 'durationSeconds', 'unlimited', 'renew'])

/**
 * @param deps.store, deps.sessions (sessions.js), deps.stateOf(binding) (the observed state),
 *   deps.scheduler, deps.instance() (the bound core), deps.model (model.js), deps.now.
 */
export function createService({ store, sessions, stateOf, scheduler, instance, model, now }) {
  const timeZone = (doc = store.read()) => zoneOf(doc)
  const sessionsFor = (doc) => (taskId) => sessionsOf(doc, taskId, stateOf)

  /** One write: `fn(doc, at)` returns `{doc?, ...result}`; then an edge evaluation. */
  async function write(fn) {
    const { after, result } = await store.change((doc) => fn(doc, now()))
    void scheduler.evaluate()
    return { ok: true, revision: after.revision, ...result }
  }

  function view({ taskIds } = {}) {
    const doc = store.read()
    return boardView(doc, {
      stateOf, now: now(), timeZone: timeZone(doc), targets: sessions.targets(), listed: sessions.listed(),
      managerSessionId: instance()?.manager?.sessionId?.(), taskIds,
    })
  }

  /** Where `target` points: a target id or name, or the one connected target when omitted. */
  function resolveTarget(target) {
    const connected = sessions.targets().filter((item) => item.state === HOST.targetConnected)
    if (target === undefined) {
      if (connected.length !== 1) throw refusal(CODE.targetAmbiguous, 'target')
      return connected[0]
    }
    if (typeof target !== 'string') invalid('target')
    const found = sessions.targets().find((item) => item.targetId === target || item.name === target)
    if (!found || found.state !== HOST.targetConnected) throw refusal(CODE.targetUnavailable, 'target')
    return found
  }

  async function attachSession(args) {
    if (!isRecord(args)) invalid()
    if (typeof args.sessionId !== 'string' || !HOST.sessionIdPattern.test(args.sessionId)) invalid('sessionId')
    const target = resolveTarget(args.target)
    // A fresh, complete read proves the session exists there and is managed by this Fishball.
    if (!await sessions.refresh(target.targetId, target.endpointEpoch)) throw refusal(CODE.targetUnavailable, 'target')
    const title = sessions.titleOf(target.targetId, target.endpointEpoch, args.sessionId)
    // Absent from a complete list proves it is not managed here; absent from a full page proves nothing.
    if (title === undefined) throw refusal(sessions.complete(target.targetId, target.endpointEpoch) ? CODE.sessionNotManaged : CODE.targetUnavailable, 'sessionId')
    return write((doc, at) => {
      const task = taskIn(doc, args.taskId)
      checkVersion(task, args.expectedVersion)
      const done = attach(doc, { taskId: task.id, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId, title }, { at, newId })
      return {
        doc: done.doc, bindingId: done.binding.bindingId, from: done.from, to: done.to,
        sessionState: sessions.stateOf(target.targetId, target.endpointEpoch, args.sessionId),
      }
    })
  }

  function detachSession(args) {
    if (!isRecord(args)) invalid()
    if (typeof args.bindingId !== 'string') invalid('bindingId')
    return write((doc, at) => {
      taskIn(doc, args.taskId)
      const next = closeBindings(doc, (binding) => binding.bindingId === args.bindingId && binding.taskId === args.taskId, END_REASON.detached, at)
      return { doc: next, closed: next !== doc }
    })
  }

  function updateTaskTool(args) {
    return write((doc, at) => {
      const { doc: changed, task } = updateTask(doc, args, at, sessionsFor(doc))
      const next = withTasks(doc, changed.tasks, { at })
      return { doc: next, task: next.tasks.find((item) => item.id === task.id) }
    })
  }

  function setRoutine(args) {
    if (!isRecord(args)) invalid()
    const extra = Object.keys(args).find((key) => !ROUTINE_ARGS.includes(key))
    if (extra !== undefined) invalid(extra)
    return write((doc, at) => {
      const task = taskIn(doc, args.taskId)
      checkVersion(task, args.expectedVersion)
      const wake = doc.wakes[task.id] ?? { issued: [] }
      // A routine change is an edge (contract §5): the task's next eligibility is a fresh episode. It
      // also raises the task's version, so a form or call that read an older version is refused stale.
      const index = doc.tasks.indexOf(task)
      const edged = newEpisode({ ...doc, tasks: doc.tasks.with(index, { ...task, version: task.version + 1, updatedAt: at }) }, [task.id])
      if (args.clear === true) {
        // Removing the routine removes both gates and its expiry; the issued history (usage) and the
        // highest period used stay, so clearing and re-adding never refunds or reuses either.
        const { [task.id]: removed, ...routines } = doc.routines
        const lastPeriod = Math.max(wake.lastPeriod ?? 0, removed?.period ?? 0)
        return { doc: { ...edged, routines, wakes: { ...edged.wakes, [task.id]: { ...(edged.wakes[task.id] ?? wake), lastPeriod } } }, routine: null }
      }
      if (args.clear !== undefined) invalid('clear')
      const input = Object.fromEntries(ROUTINE_FIELDS.filter((key) => args[key] !== undefined).map((key) => [key, args[key]]))
      const routine = normalizeRoutine(input, { now: at, previous: doc.routines[task.id], lastPeriod: wake.lastPeriod, expiredPeriod: wake.expiredPeriod })
      return { doc: { ...edged, routines: { ...edged.routines, [task.id]: routine } }, routine }
    }).then((result) => {
      const doc = store.read()
      const task = view({ taskIds: [args.taskId] }).tasks[0]
      const issued = doc.wakes[args.taskId]?.issued ?? []
      return {
        ...result, timeZone: timeZone(doc),
        today: { date: localDay(now(), timeZone(doc)), used: usedOn(issued, now(), timeZone(doc)), limit: result.routine?.maxWakesPerDay ?? null },
        ...(task?.wake.nextAt === undefined ? {} : { nextAt: task.wake.nextAt }), task,
      }
    })
  }

  /**
   * One attached session's part of the owner's Drop, through core's bridge on that target epoch (the
   * same public X12 path the session reads use; the connector's own tree stop and release): stopped
   * (its turn, subagents and background jobs) and then given back to the owner. A stop that worked
   * is reported even when the release did not (`stopped`): Fishball must not think it still runs.
   * Never throws.
   */
  async function stopAndRelease(binding) {
    const client = (() => { try { return instance()?.bridge(NAMESPACE, [HOST.sessionStop, HOST.sessionRelease], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch }) } catch { return undefined } })()
    const call = async (name) => { try { return (await client?.call(name, { sessionId: binding.sessionId, reason: OWNER.reason }))?.ok === true } catch { return false } }
    if (!await call(HOST.sessionStop)) return OWNER.outcome.failed
    return await call(HOST.sessionRelease) ? OWNER.outcome.released : OWNER.outcome.stopped
  }

  /**
   * The owner's Drop (the user, 2026-11-30): the sessions are stopped first, so the rule "no status
   * leaves in_progress while an attached session runs" holds by construction; then one commit closes
   * the attachments, sets dropped and holds Fishball's notice. A session that could not be stopped is
   * still detached, and named in the notice and in the owner's outcome line (the user's decision,
   * 2026-11-30: drop anyway and tell Fishball).
   * Drops run one at a time (`dropTail`): each plans from what the previous one committed, so two
   * drops of tasks that share a session never both leave it running as "shared with an open task".
   * Nothing is stopped while the board cannot be written, so a stop is never left unrecorded.
   */
  let dropTail = Promise.resolve()
  function drop(body) {
    const run = dropTail.then(() => dropNow(body))
    dropTail = run.catch(() => {})
    return run
  }
  async function dropNow(body) {
    const args = ownerArgs(body)
    if (!store.canWrite()) throw refusal(CODE.unavailable)
    const doc = store.read()
    assertDroppable(ownedTask(doc, args))
    const results = []
    // Held from waking until the commit: the stops below make the task look abandoned for a moment.
    const unhold = scheduler.hold(args.taskId)
    let done
    try {
      for (const { binding, release } of dropPlan(doc, args.taskId)) results.push({ binding, outcome: release ? await stopAndRelease(binding) : OWNER.outcome.detached })
      done = await write((current, at) => dropCommit(current, { taskId: args.taskId, results, at, noticeId: newId(SCHEDULE.notice.owner) }))
    } finally { unhold() }
    const sessions = done.results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))
    const task = view({ taskIds: [args.taskId] }).tasks[0]
    // Fishball closed the task while its sessions were stopped: what was done to them is recorded and
    // told, and the owner hears that the task kept its own status.
    if (done.overtaken) throw overtakenRefusal(task, sessions)
    return { ok: true, revision: done.revision, task, sessions }
  }

  /** The owner's Reopen of a done or dropped task, with an optional one-line instruction for Fishball. */
  async function reopen(body) {
    const args = ownerArgs(body)
    const instruction = instructionOf(args.instruction)
    const done = await write((doc, at) => ({
      doc: reopenCommit(doc, { task: ownedTask(doc, args), instruction, at, noticeId: newId(SCHEDULE.notice.wake), stateOf, timeZone: timeZone(doc) }),
    }))
    return { ...done, task: view({ taskIds: [args.taskId] }).tasks[0] }
  }

  /**
   * The owner's close-to-done: the one call an owner action that makes a task done goes through
   * (today only Approve). One commit (owner.js approveCommit): done, Fishball told once, never woken.
   *
   * MERGE POINT (the user's rule, 2026-11-30): a task that becomes done or dropped by any path has its
   * attached sessions stopped, detached and released (one also attached to another open task is only
   * detached). That shared close path is built on branch taskboard-done-ignores-wait; wire it in here,
   * in Drop's shape (dropNow above), not inside this one store write: check status and version before
   * any stop; stop and release outside the store writer, queued on dropTail and under scheduler.hold;
   * then commit, recording what was done to the sessions even if Fishball moved the task meanwhile;
   * approveCommit then loses its running/waiting refusal and the answer gains `sessions` (the client's
   * outcome line must then not call an approval "dropped", client.js outcomeOf).
   * Kept separate from reopen's (identical) write-then-view lines so the two branches merge cleanly.
   */
  async function ownerCloseToDone(args) {
    const done = await write((doc, at) => ({ doc: approveCommit(doc, { task: ownedTask(doc, args), at, noticeId: newId(SCHEDULE.notice.owner), stateOf }) }))
    return { ...done, task: view({ taskIds: [args.taskId] }).tasks[0] }
  }

  /** The owner's Approve of a task awaiting review. */
  const approve = (body) => ownerCloseToDone(ownerArgs(body))

  /** The owner's settings: exactly one of updaterModel, resume, enableImported. */
  async function settings(body) {
    const keys = isRecord(body) ? Object.keys(body) : []
    if (keys.length !== 1) invalid()
    const [key] = keys
    const value = body[key]
    if (key === ROUTE.settingKeys.updaterModel) {
      if (value !== null && !(isRecord(value) && Object.keys(value).length === 2 && typeof value.provider === 'string' && typeof value.model === 'string')) invalid(key)
      // Only a model this DSH can call now may be picked; none picked turns auto-update off.
      if (value !== null && !await model.has(value)) invalid(key)
      return write((doc) => ({ doc: { ...doc, updater: { model: value } } }))
    }
    if (key === ROUTE.settingKeys.resume && value === true) return write((doc) => (doc.paused ? { doc: { ...doc, paused: null } } : {}))
    if (key === ROUTE.settingKeys.enableImported && value === true) {
      return write((doc, at) => {
        if (!doc.tasks.some((task) => task.hold)) return {}
        let next = { ...doc, tasks: doc.tasks.map((task) => { if (!task.hold) return task; const { hold: _hold, ...rest } = task; return rest }) }
        for (const task of doc.tasks.filter((item) => item.hold)) next = withActivity(next, task.id, ACTIVITY.status, ROUTE.settingKeys.enableImported, at)
        return { doc: next }
      })
    }
    return invalid(key)
  }

  /** The owner's page tells its IANA zone; a valid new one is stored (it buckets the daily maximum). */
  function setZone(zone) {
    if (!isTimeZone(zone) || zone === store.read().timeZone || !store.canWrite()) return
    void store.change((doc) => (doc.timeZone === zone ? {} : { doc: { ...doc, timeZone: zone } })).catch(() => {})
  }

  return Object.freeze({
    stateOf, timeZone, view, setZone,
    add: (args) => write((doc, at) => { const { doc: next, created } = addTasks(doc, args, at, newId); return { doc: next, created } }),
    update: updateTaskTool,
    memo: (args) => write((doc, at) => { const { doc: next, ...rest } = changeMemo(doc, args, at, newId); return { doc: next, ...rest } }),
    attach: attachSession, detach: detachSession, setRoutine, settings, drop, approve, reopen,
  })
}
