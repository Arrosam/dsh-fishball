/**
 * The board's operations, shared by Fishball's tools (tools.js) and the owner's routes (routes.js),
 * so both enforce one set of rules (contract §3–§4). Each write runs under the store's writer with
 * the observed session states, then asks the scheduler to evaluate the affected edge.
 */
import { randomUUID } from 'node:crypto'
import { ACTIVITY, CLOSE, CLOSED_STATUSES, CODE, END_REASON, HOST, LIMITS, NAMESPACE, ROUTE, SCHEDULE, SESSION_OUTCOME, SESSION_STATE, STATUS, TEXT } from './constants.js'
import { addTasks, changeMemo, checkVersion, extraKey, invalid, isRecord, refusal, updateTask } from './board.js'
import { isTimeZone } from './routine.js'
import { canonicalBoardHost, connectorOrigin } from './embed.js'
import { activeBindings, attach, closeBindings, newEpisode, sameSession, sessionsOf, withActivity, withStatus, withTasks, zoneOf } from './tasks.js'
import { OWNER_CLOSE, instructionOf, ownedTask, ownerArgs, reopenCommit } from './owner.js'
import { closeCommit, closeRecord, isClosed, worthTelling } from './close.js'
import { CLOSE_TEXT } from './wake.js'
import { CAUSE, HOOK, PAYLOAD_LIMIT, checkedText, withCause } from './hooks.js'
import { WORK, requireArm, retireWatches, sameRun, workCall, workProof } from './work-hooks.js'
import { REMINDER_KIND, changeReminder } from './task-reminders.js'
import { boardView } from './view.js'

export const newId = (prefix) => prefix + randomUUID()
const taskIn = (doc, taskId) => {
  if (typeof taskId !== 'string') invalid('taskId')
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task) throw refusal(CODE.notFound, 'taskId')
  return task
}
const closeNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.notice(closed) : undefined)

/**
 * @param deps.store, deps.sessions (sessions.js), deps.stateOf(binding) (the observed state),
 *   deps.scheduler, deps.instance() (the bound core), deps.model (model.js), deps.now.
 */
export function createService({ store, sessions, stateOf, scheduler, instance, model, boardHostSettings, now }) {
  const closingTasks = new Set()
  const timeZone = (doc = store.read()) => zoneOf(doc)
  const sessionsFor = (doc) => (taskId) => sessionsOf(doc, taskId, stateOf)
  const workSnapshot = (binding) => workCall(instance, binding, WORK.read)
  const targetState = (binding) => sessions.targetOf(binding.targetId)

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
      boardHost: boardHostSettings?.(doc.boardHost) ?? { configured: doc.boardHost, effective: doc.boardHost },
      boardOrigins: doc.boardOrigins ?? null,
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
    return write(async (doc, at) => {
      const task = taskIn(doc, args.taskId)
      checkVersion(task, args.expectedVersion)
      // A closed task never has sessions (close.js); reopening it is the owner's.
      if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
      const identity = { targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId }
      if (closingTasks.has(task.id) || (doc.closeIntents ?? []).some((intent) => intent.bindings.some((binding) => sameSession(binding, identity)))) throw refusal(CODE.alreadyBound, 'sessionId')
      if (activeBindings(doc).some((binding) => sameSession(binding, identity) && binding.taskId !== task.id)) throw refusal(CODE.alreadyBound, 'sessionId')
      if (task.status === STATUS.awaitingReview && !activeBindings(doc, task.id).some((binding) => sameSession(binding, identity))) throw refusal(CODE.reviewStale, 'taskId')
      const done = attach(doc, { taskId: task.id, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args.sessionId, title }, { at, newId })
      const proof = workProof(await workSnapshot(identity))
      // An idempotent attach must never change an existing binding's assignment.
      const next = proof && !activeBindings(doc, task.id).includes(done.binding)
        ? { ...done.doc, bindings: done.doc.bindings.map((item) => item === done.binding ? { ...item, work: proof } : item) }
        : done.doc
      return {
        doc: next, bindingId: done.binding.bindingId, from: done.from, to: done.to,
        sessionState: sessions.stateOf(target.targetId, target.endpointEpoch, args.sessionId),
      }
    })
  }

  async function detachSession(args) {
    if (!isRecord(args)) invalid()
    if (typeof args.bindingId !== 'string') invalid('bindingId')
    return write(async (doc, at) => {
      const task = taskIn(doc, args.taskId)
      if (closingTasks.has(task.id)) throw refusal(CODE.stale)
      const binding = activeBindings(doc, task.id).find((item) => item.bindingId === args.bindingId)
      if (!binding) return { closed: false }
      if (binding.work) await workCall(instance, binding, WORK.read, { enabled: false })
      const next = closeBindings(doc, (item) => item === binding, END_REASON.detached, at)
      return { doc: retireWatches(next, [binding], at), closed: true }
    })
  }

  // Persist the detachment and its conditional cleanup intent together. A released root
  // cannot be claimed by another task until the same operation has settled or been reported.
  let closeTail = Promise.resolve()
  function closeTask(close) {
    const run = closeTail.then(() => closeNow(close))
    closeTail = run.catch(() => {})
    return run
  }
  async function cleanup(intent) {
    return Promise.all(intent.bindings.map(async (binding) => {
      const proof = binding.work
      const target = targetState(binding)
      const currentEndpoint = target?.endpointEpoch === binding.endpointEpoch
      const answer = proof && currentEndpoint && target.state === HOST.targetConnected
        ? await workCall(instance, binding, WORK.cleanup, { assignmentId: proof.assignmentId, operationId: intent.id + ':' + binding.bindingId })
        : undefined
      const outcome = answer?.released ? SESSION_OUTCOME.released : answer?.stopped ? SESSION_OUTCOME.stopped : SESSION_OUTCOME.failed
      // On a lost reply, retry the same operation, never acquire a new assignment. A known
      // different endpoint cannot settle the old intent and must never receive its cleanup.
      const pending = Boolean(proof && (!target || currentEndpoint) && (answer == null || CLOSE.retryCodes.includes(answer.code)))
      return { binding, outcome, pending }
    }))
  }
  function settleIntent(doc, intent, results) {
    const bindings = results.filter(({ pending }) => pending).map(({ binding }) => binding)
    const rest = (doc.closeIntents ?? []).filter(({ id }) => id !== intent.id)
    return { ...doc, closeIntents: bindings.length ? [...rest, { ...intent, bindings }] : rest }
  }
  async function closeNow({ taskId, check, endReason, noticePrefix, change, record = (doc) => doc, notice, metadata }) {
    if (closingTasks.has(taskId)) throw refusal(CODE.stale)
    closingTasks.add(taskId)
    const unhold = scheduler.hold(taskId)
    try {
      const id = newId(noticePrefix)
      const { result: { closed, intent } } = await store.change(async (doc) => {
        await check(doc)
        const at = now()
        const closed = closeCommit(doc, { taskId, endReason, at, change })
        if (closed.overtaken) return { closed }
        const intent = { id, taskId, bindings: closed.plan.filter(({ release }) => release).map(({ binding }) => binding) }
        const next = retireWatches(closed.doc, closed.plan.map(({ binding }) => binding), at)
        return { closed, intent, metadata, doc: { ...next, closeIntents: [...(next.closeIntents ?? []), intent] } }
      })
      if (!intent) return { ...closed.extra, ok: true, revision: store.read().revision, results: [], overtaken: true }
      const handled = await cleanup(intent)
      const exclusive = new Map(handled.map((result) => [result.binding.bindingId, result]))
      const results = closed.plan.map(({ binding }) => exclusive.get(binding.bindingId) ?? { binding, outcome: SESSION_OUTCOME.detached })
      const { overtaken, before, extra } = closed
      const done = await write((doc, at) => ({ doc: settleIntent(closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId: intent.id }), intent, handled) }))
      return { ...extra, ok: true, revision: done.revision, results, overtaken }
    } finally {
      closingTasks.delete(taskId)
      unhold()
      void scheduler.evaluate()
    }
  }
  function recoverCloses() {
    const work = closeTail.then(async () => {
      for (const intent of store.read().closeIntents ?? []) {
        const results = await cleanup(intent)
        const settled = results.filter(({ pending }) => !pending)
        if (!settled.length && results.length) continue
        await write((doc, at) => ({ doc: settleIntent(settled.length
          ? withActivity(doc, intent.taskId, ACTIVITY.owner, CLOSE.recovered + settled.map(({ binding, outcome }) => binding.sessionId + ' ' + outcome).join(', '), at)
          : doc, intent, results) }))
      }
    })
    closeTail = work.catch(() => {})
    return work
  }
  const sessionsOut = (results) => results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))

  /**
   * Fishball's taskboard_update. A change to done or dropped is a close (closeTask): its sessions are
   * detached in the close commit and stopped and released only under their assignment. Any other
   * change is one ordinary write; review submission captures the worker runs being reviewed.
   */
  async function updateTaskTool(args) {
    const taskOut = (doc) => doc.tasks.find((item) => item.id === args?.id)
    const apply = (doc, at) => withTasks(doc, updateTask(doc, args, at, sessionsFor(doc), { newId, validateWatch }).doc.tasks, { at })
    const applyWithResult = (doc, at) => { const next = apply(doc, at); return { doc: next, task: taskOut(next) } }
    const closing = isRecord(args) && CLOSED_STATUSES.includes(args.status) && typeof args.id === 'string'
      && store.read().tasks.some((task) => task.id === args.id && task.status !== args.status)
    if (!closing) return write(async (doc, at) => {
      if (closingTasks.has(args?.id)) throw refusal(CODE.stale)
      const next = apply(doc, at)
      if (args.status !== STATUS.awaitingReview) return { doc: next, task: taskOut(next) }
      const task = taskOut(next)
      const work = await Promise.all(activeBindings(doc, task.id).map(async (binding) => {
        const answer = await workSnapshot(binding)
        const proof = workProof(answer)
        if (proof && (answer.running === true || (binding.work && proof.assignmentId !== binding.work.assignmentId))) throw refusal(CODE.reviewStale)
        const verified = proof && proof.assignmentId === binding.work?.assignmentId && answer.running === false
        return { bindingId: binding.bindingId, ...(verified ? proof : undefined) }
      }))
      const reviewed = { ...task, review: { ...task.review, work } }
      return { doc: { ...next, tasks: next.tasks.map((item) => item === task ? reviewed : item) }, task }
    })
    let refused
    const done = await closeTask({
      taskId: args.id, reason: CLOSE.reason.fishball, endReason: END_REASON.closed, noticePrefix: SCHEDULE.notice.close,
      check: (doc) => { apply(doc, now()) },
      change: (doc, at) => {
        try { return applyWithResult(doc, at) } catch (error) { refused = error; return undefined }
      },
      notice: closeNotice,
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
  async function ownerClose(close, body, decision) {
    const args = ownerArgs(body)
    const done = await closeTask({
      taskId: args.taskId, reason: close.reason, endReason: close.endReason, noticePrefix: SCHEDULE.notice.owner,
      metadata: decision && { ownerApprovedTaskId: args.taskId },
      check: async (doc) => { if (decision) await checkApproval(doc, args); close.check(doc, args) },
      change: (doc, at) => {
        const next = close.change(doc, args.taskId, at)
        return next && { doc: decision ? withCause(next, args.taskId, decision.kind, args.reviewId, decision.feedback) : next }
      },
      record: (doc, outcome) => close.record(doc, args.taskId, outcome),
      notice: (closed) => close.notice(closed),
    })
    const sessions = sessionsOut(done.results)
    const task = view({ taskIds: [args.taskId] }).tasks[0]
    // An overtaken close commits neither a status change nor a cleanup intent.
    if (done.overtaken) throw close.refusal(task, sessions)
    return { ok: true, revision: done.revision, task, sessions }
  }
  const drop = (body) => ownerClose(OWNER_CLOSE.drop, body)
  /** The owner's Approve of a task awaiting review (docs/proposals/taskboard-approve/). */
  function reviewTask(doc, args) {
    if (typeof args.reviewId !== 'string') invalid('reviewId')
    const task = taskIn(doc, args.taskId)
    if (task.status !== STATUS.awaitingReview || task.review?.id !== args.reviewId || task.version !== args.expectedVersion) throw refusal(CODE.reviewStale)
    return task
  }
  async function requireIdle(bindings) {
    await Promise.all(bindings.map(async (binding) => {
      if (!await sessions.refresh(binding.targetId, binding.endpointEpoch)) throw refusal(CODE.reviewUnavailable)
    }))
    for (const binding of bindings) {
      const state = stateOf(binding)
      if (state === SESSION_STATE.unknown) throw refusal(CODE.reviewUnavailable)
      if (state !== SESSION_STATE.idle) throw refusal(CODE.reviewStale)
    }
  }
  async function checkApproval(doc, args) {
    const { id, review } = reviewTask(doc, args)
    if (review.approvalBlocked) throw refusal(CODE.reviewUnavailable)
    const bindings = activeBindings(doc, id)
    if (review.work && review.work.length !== bindings.length) throw refusal(CODE.reviewStale)
    await requireIdle(bindings)
    await Promise.all(bindings.map(async (binding) => {
      const reviewed = review.work?.find(({ bindingId }) => bindingId === binding.bindingId)
      if (review.work && !reviewed) throw refusal(CODE.reviewStale)
      if (!reviewed?.assignmentId || !binding.work) throw refusal(CODE.reviewUnavailable)
      const answer = await workSnapshot(binding)
      const current = workProof(answer)
      if (!current || typeof answer.running !== 'boolean') throw refusal(CODE.reviewUnavailable)
      if (current.assignmentId !== reviewed.assignmentId || binding.work.assignmentId !== reviewed.assignmentId || answer.running) throw refusal(CODE.reviewStale)
      if (current.watermark.generation !== reviewed.watermark.generation) throw refusal(CODE.reviewUnavailable)
      if (!sameRun(current.watermark, reviewed.watermark)) throw refusal(CODE.reviewStale)
    }))
    // Recheck the locally observed state after the round trips. This is review admission, not a
    // reservation against native DSH starts: after Done commits, cleanup owns the same assignment
    // even if it reruns, but never a replacement obtained by Take back followed by Hand over.
    for (const binding of bindings) {
      if (stateOf(binding) !== SESSION_STATE.idle) throw refusal(CODE.reviewStale)
    }
  }
  async function approve(body) {
    const args = ownerArgs(body)
    const feedback = args.feedback === undefined ? undefined : checkedText(args.feedback, PAYLOAD_LIMIT.feedback, 'feedback')
    return ownerClose(OWNER_CLOSE.approve, args, { feedback, kind: CAUSE.approve })
  }
  async function sendBack(body) {
    const args = ownerArgs(body)
    const task = reviewTask(store.read(), args)
    await requireIdle(activeBindings(store.read(), task.id))
    const feedback = checkedText(args.feedback, PAYLOAD_LIMIT.feedback, 'feedback')
    const done = await write((doc, at) => {
      const task = reviewTask(doc, args)
      if (closingTasks.has(task.id) || activeBindings(doc, task.id).some((binding) => stateOf(binding) !== SESSION_STATE.idle)) throw refusal(CODE.reviewStale)
      const next = withStatus(doc, task, STATUS.todo, at)
      return { doc: withCause(withActivity(next, task.id, ACTIVITY.review, CAUSE.sendBack + ': ' + feedback, at), task.id, CAUSE.sendBack, task.review.id, feedback) }
    })
    return { ...done, task: view({ taskIds: [args.taskId] }).tasks[0] }
  }
  async function feedback(body) {
    const args = ownerArgs(body)
    const text = checkedText(args.feedback, PAYLOAD_LIMIT.feedback, 'feedback')
    const done = await write((doc, at) => {
      const task = ownedTask(doc, args)
      const hook = task.block?.hook
      if (closingTasks.has(task.id) || hook?.kind !== HOOK.feedback || hook.native || hook.requestId !== args.requestId) throw refusal(CODE.hookStale)
      const next = withStatus(doc, task, STATUS.todo, at)
      return { doc: withCause(withActivity(next, task.id, ACTIVITY.owner, CAUSE.unblock + ': ' + text, at), task.id, CAUSE.unblock, task.block.id, text) }
    })
    return { ...done, task: view({ taskIds: [args.taskId] }).tasks[0] }
  }
  function validateWatch(task, id) { requireArm(store.read(), task, id, stateOf) }
  const watchGrant = (args) => write(async (doc) => {
    const task = taskIn(doc, args?.taskId)
    const binding = activeBindings(doc, task.id).find((item) => item.bindingId === args.bindingId)
    if (!binding?.work || isClosed(task) || task.status === STATUS.awaitingReview || closingTasks.has(task.id)) throw refusal(CODE.watchUnavailable)
    const selectors = args.selectors ?? WORK.selectors
    if (!Array.isArray(selectors) || !selectors.length || selectors.some((item) => !WORK.selectors.includes(item)) || new Set(selectors).size !== selectors.length) invalid('selectors')
    const reply = await workCall(instance, binding, WORK.grant, { assignmentId: binding.work.assignmentId, taskId: task.id, bindingId: binding.bindingId, selectors })
    if (!reply?.ok) throw refusal(CODE.watchUnavailable)
    return { doc: { ...doc, bindings: doc.bindings.map((item) => item === binding ? { ...item, work: { ...item.work, grantId: reply.grantId } } : item) }, grantId: reply.grantId, bindingId: binding.bindingId, selectors }
  })
  const cancelWatch = (args) => write((doc, at) => {
    const task = taskIn(doc, args?.taskId)
    const watch = doc.watches.find(({ id, taskId }) => taskId === task.id && id === args.watch)
    if (!watch) throw refusal(CODE.watchUnavailable)
    let next = { ...doc, watches: doc.watches.filter((item) => item !== watch) }
    if (task.status === STATUS.watching && !next.watches.some(({ taskId }) => taskId === task.id)) next = withStatus(next, task, STATUS.todo, at)
    return { doc: next }
  })
  async function refreshWork() {
    for (const binding of activeBindings(store.read())) {
      if (closingTasks.has(binding.taskId) || sessions.targetOf(binding.targetId)?.state !== HOST.targetConnected) continue
      const proof = workProof(await workCall(instance, binding, WORK.read))
      if (!proof) continue
      await store.change((doc) => {
        const current = activeBindings(doc).find(({ bindingId }) => bindingId === binding.bindingId)
        if (!current?.work) return {}
        const at = now()
        if (current.work.assignmentId !== proof.assignmentId) {
          const next = closeBindings(doc, (item) => item === current, END_REASON.retired, at)
          return { doc: retireWatches(next, [current], at) }
        }
        if (current.work.watermark.generation === proof.watermark.generation) return {}
        return { doc: retireWatches({ ...doc, bindings: doc.bindings.map((item) => item === current ? { ...item, work: proof } : item) }, [current], at) }
      })
    }
  }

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
    notice: closeNotice,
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

  const reminder = (args, kind) => write((doc, at) => {
    const task = taskIn(doc, args?.taskId)
    return { doc: changeReminder(doc, task, args, kind, instance()?.reminderTiming, at, newId) }
  })

  /** The owner's settings: exactly one of updaterModel, resume, enableImported. */
  async function settings(body) {
    const keys = isRecord(body) ? Object.keys(body) : []
    if (keys.length !== 1) invalid()
    const [key] = keys
    const value = body[key]
    if (key === 'boardOrigins') {
      if (value !== null && (!Array.isArray(value) || value.length > LIMITS.embedOrigins || value.some((origin) => !connectorOrigin(origin)))) invalid(key)
      const boardOrigins = value === null ? null : [...new Set(value.map(connectorOrigin))]
      return write((doc) => ({ doc: { ...doc, boardOrigins } }))
    }
    if (key === 'boardHost') {
      const boardHost = value === null ? null : canonicalBoardHost(value)
      if (boardHost === undefined) invalid(key)
      return write((doc) => ({ doc: { ...doc, boardHost } }))
    }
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
    attach: attachSession, detach: detachSession, settings, drop, approve, sendBack, feedback, reopen,
    reminder: (args) => { ownerArgs(args); return reminder(args, REMINDER_KIND.passive) },
    activeReminder: (args) => reminder(args, REMINDER_KIND.active),
    closeTask, sweepClosed, recoverCloses, watchGrant, cancelWatch, refreshWork,
  })
}