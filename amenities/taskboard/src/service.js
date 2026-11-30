/**
 * The board's operations, shared by Fishball's tools (tools.js) and the owner's routes (routes.js),
 * so both enforce one set of rules (contract §3–§4). Each write runs under the store's writer with
 * the observed session states, then asks the scheduler to evaluate the affected edge.
 */
import { randomUUID } from 'node:crypto'
import { ACTIVITY, CLOSE, CLOSED_STATUSES, CODE, END_REASON, HOST, NAMESPACE, ROUTE, SCHEDULE, SESSION_OUTCOME, TEXT } from './constants.js'
import { addTasks, changeMemo, isRecord, refusal, updateTask } from './board.js'
import { isTimeZone, localDay, normalizeRoutine, usedOn } from './routine.js'
import { activeBindings, attach, closeBindings, newEpisode, sessionsOf, withActivity, withTasks, zoneOf } from './tasks.js'
import { OWNER_CLOSE, instructionOf, ownedTask, ownerArgs, reopenCommit } from './owner.js'
import { closeCommit, closePlan, closeRecord, isClosed, worthTelling } from './close.js'
import { CLOSE_TEXT } from './wake.js'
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
      // A closed task never has sessions (close.js); reopening it is the owner's.
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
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
   * The bridge calls of a close, on the session's target epoch (core's per-target bridge, the same
   * public X12 path the session reads use; the connector's own tree stop and release). Never throws:
   * a call that fails or cannot be made answers false.
   */
  async function sessionCall(binding, name, reason) {
    try {
      const client = instance()?.bridge(NAMESPACE, [HOST.sessionStop, HOST.sessionRelease], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch })
      return (await client?.call(name, { sessionId: binding.sessionId, reason }))?.ok === true
    } catch { return false }
  }

  /**
   * The one close of a task to done or dropped (close.js; the user, 2026-11-30), for every closer:
   * Fishball's update, the owner's Drop and Approve, the host's sweep. In the user's order:
   * 1. `check(doc)` throws a refusal before anything is touched;
   * 2. each attached session is stopped (its turn, subagents and background jobs; one shared with
   *    another open task is left running);
   * 3. one commit detaches every attachment and applies `change` (the status);
   * 4. each stopped session is released to the owner (only after its detach, so the release's
   *    unlisting never closes the binding under another reason);
   * 5. one commit records what was done to each (`record`) and the `notice` to Fishball.
   * Outcomes: released; stopped (release failed); failed (stop failed: it may still run, detached
   * anyway); detached (shared, or attached while the close ran). The task is held meanwhile
   * (scheduler.hold: no wake, no host-forced status, no expiry), so the stops cannot move it under the
   * closer. Closes run one at a time (`closeTail`), each planning from what the previous committed;
   * nothing is stopped while the board cannot be written.
   * @param close - `{taskId, check(doc), reason, endReason, noticePrefix, change(doc, at), record(doc, {results, overtaken, at}), notice(args)}`
   * @returns {Promise<{ok, revision, results, overtaken, ...extra}>} `extra`: what `change` returned beside its doc
   */
  let closeTail = Promise.resolve()
  function closeTask(close) {
    const run = closeTail.then(() => closeNow(close))
    closeTail = run.catch(() => {})
    return run
  }
  async function closeNow({ taskId, check, reason, endReason, noticePrefix, change, record = (doc) => doc, notice }) {
    if (!store.canWrite()) throw refusal(CODE.unavailable)
    check(store.read())
    const unhold = scheduler.hold(taskId)
    try {
      const plan = closePlan(store.read(), taskId)
      const stopped = new Map()
      for (const { binding, release } of plan) if (release) stopped.set(binding.bindingId, await sessionCall(binding, HOST.sessionStop, reason))
      let closed
      await store.change((doc) => { closed = closeCommit(doc, { taskId, endReason, at: now(), change }); return { doc: closed.doc } })
      const results = []
      for (const binding of closed.detached) {
        const outcome = !stopped.has(binding.bindingId) ? SESSION_OUTCOME.detached
          : !stopped.get(binding.bindingId) ? SESSION_OUTCOME.failed
            : await sessionCall(binding, HOST.sessionRelease, reason) ? SESSION_OUTCOME.released : SESSION_OUTCOME.stopped
        results.push({ binding, outcome })
      }
      const { overtaken, before, extra } = closed
      const done = await write((doc, at) => ({ doc: closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId: newId(noticePrefix) }) }))
      return { ...extra, ok: true, revision: done.revision, results, overtaken }
    } finally { unhold() }
  }
  const sessionsOut = (results) => results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))

  /**
   * Fishball's taskboard_update. A change to done or dropped is a close (closeTask): its sessions are
   * stopped, detached and released, even while they run or wait. The update is checked before any
   * stop and applied again in the detach commit; the task is held meanwhile, so only a change by
   * someone else (a Drop, another tool call) can refuse it there, and then only the sessions'
   * handling stands (told to Fishball). Any other change is one ordinary write.
   */
  async function updateTaskTool(args) {
    const apply = (doc, at) => withTasks(doc, updateTask(doc, args, at, sessionsFor(doc)).doc.tasks, { at })
    const taskOut = (doc) => doc.tasks.find((item) => item.id === args?.id)
    const closing = isRecord(args) && CLOSED_STATUSES.includes(args.status) && typeof args.id === 'string'
      && store.read().tasks.some((task) => task.id === args.id && task.status !== args.status)
    if (!closing) return write((doc, at) => { const next = apply(doc, at); return { doc: next, task: taskOut(next) } })
    let refused
    const done = await closeTask({
      taskId: args.id, reason: CLOSE.reason.fishball, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close,
      check: (doc) => { apply(doc, now()) },
      change: (doc, at) => {
        try { const next = apply(doc, at); return { doc: next, task: taskOut(next) } } catch (error) { refused = error; return undefined }
      },
      notice: (closed) => (worthTelling(closed) ? CLOSE_TEXT.notice(closed) : undefined),
    })
    // Refused in the commit (the task changed meanwhile): the sessions' handling stands and the notice names it.
    if (refused) throw refused
    return { ok: true, revision: done.revision, task: taskOut(store.read()), sessions: sessionsOut(done.results) }
  }

  /**
   * The owner's Drop and Approve (the user, 2026-11-30; owner.js OWNER_CLOSE): the shared close
   * (closeTask) to dropped or done, with the owner's activity line and one notice to Fishball. The
   * answer names what was done to each session.
   */
  async function ownerClose(close, body) {
    const args = ownerArgs(body)
    const done = await closeTask({
      taskId: args.taskId, reason: close.reason, endReason: close.endReason, noticePrefix: SCHEDULE.notice.owner,
      check: (doc) => close.check(doc, args),
      change: (doc, at) => { const next = close.change(doc, args.taskId, at); return next && { doc: next } },
      record: (doc, outcome) => close.record(doc, args.taskId, outcome),
      notice: (closed) => close.notice(closed),
    })
    const sessions = sessionsOut(done.results)
    const task = view({ taskIds: [args.taskId] }).tasks[0]
    // Fishball changed the task while its sessions were stopped: what was done to them is recorded and
    // told, and the owner hears that the task kept its own status.
    if (done.overtaken) throw close.refusal(task, sessions)
    return { ok: true, revision: done.revision, task, sessions }
  }
  const drop = (body) => ownerClose(OWNER_CLOSE.drop, body)
  /** The owner's Approve of a task awaiting review (docs/proposals/taskboard-approve/). */
  const approve = (body) => ownerClose(OWNER_CLOSE.approve, body)

  /**
   * The host's sweep: a done or dropped task that still has attachments (a board saved before the
   * close rule) is closed the same way, silently unless a session could not be stopped or released.
   * Run when a target connects (and once at start), so the stops can reach it; a task reopened
   * meanwhile is left alone (its check refuses).
   */
  const closedTask = (doc, taskId) => doc.tasks.find((item) => item.id === taskId && isClosed(item))
  /** One closed task's leftover attachments closed by the shared rule; refused when it is open again. */
  const sweepTask = (taskId) => closeTask({
    taskId, reason: CLOSE.reason.sweep, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close,
    check: (doc) => { if (!closedTask(doc, taskId)) throw refusal(CODE.notFound, 'taskId') },
    change: (doc) => (closedTask(doc, taskId) ? { doc } : undefined),
    notice: (closed) => (worthTelling(closed) ? CLOSE_TEXT.notice(closed) : undefined),
  })
  async function sweepClosed() {
    const connected = new Set(sessions.targets().filter((target) => target.state === HOST.targetConnected).map((target) => TEXT.epochKey(target.targetId, target.endpointEpoch)))
    const doc = store.read()
    const due = doc.tasks.filter((task) => isClosed(task) && activeBindings(doc, task.id).some((binding) => connected.has(TEXT.epochKey(binding.targetId, binding.endpointEpoch))))
    // Reopened meanwhile, or the board cannot be written: the next sweep looks again.
    for (const task of due) await sweepTask(task.id).catch(() => {})
  }

  /** The owner's Reopen of a done or dropped task, with its required one-line instruction for Fishball. */
  async function reopen(body) {
    const args = ownerArgs(body)
    const instruction = instructionOf(args.instruction)
    // Leftover attachments of an old board are stopped and released first (the sweep's close), so a
    // reopened task starts with no session and none is left running unmanaged.
    if (closedTask(store.read(), args.taskId) && activeBindings(store.read(), args.taskId).length > 0) await sweepTask(args.taskId).catch(() => {})
    const done = await write((doc, at) => ({
      doc: reopenCommit(doc, { task: ownedTask(doc, args), instruction, at, noticeId: newId(SCHEDULE.notice.wake), stateOf, timeZone: timeZone(doc) }),
    }))
    return { ...done, task: view({ taskIds: [args.taskId] }).tasks[0] }
  }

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
    closeTask, sweepClosed,
  })
}