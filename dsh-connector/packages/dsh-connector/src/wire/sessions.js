/**
 * The DSH-side ports the V3 modules take for sessions (task C-WIRE): routing's `sessions` source
 * (routing/index.js: `exists`, `rootOf`, `onTurnFinished`, `onState` over root session ids; `rootOf`
 * is what the hand-over service acts on), the `sessionExists` port of C-EXT's `emit`, and K1d
 * `SessionNotes`.
 * All of them read DSH through the services the V2 domain already uses (session-info.js, the
 * session controller), so no session rule is written twice.
 */
import { createUserMessage, boundContextSummary } from '@deepseek-ai/dsh-llm'
import { TURN_FINISHED, TURN_OUTCOME, TURN_PROVENANCE, WORK_LIFECYCLE } from '../../mcp-schema/index.js'
import { isSessionGone, rootSessionOf, storedRootOf, textOfEvent } from '../session-info.js'
import { RUNNING_AGENT } from '../domain/session-port.js'
import { byteLength, cutToBytes } from '../text.js'
import { SESSION_EVENT, STOP_TEXT, SYSTEM_NOTE, TURN_END_REASON } from './constants.js'

/**
 * Whether a session of this DSH has that id (TQ-14): a DSH not-found read is the only "no". A
 * non-string or empty id names no session.
 */
export function sessionExistsIn(ctx) {
  return async (sessionId) => typeof sessionId === 'string' && sessionId.length > 0 && !(await isSessionGone(ctx, sessionId))
}

/**
 * `text` bounded to TURN_FINISHED.finalMessageBytes, the marker included when it is cut. Pure.
 * @returns `{text, truncated}`
 */
export function boundedFinalMessage(text) {
  if (byteLength(text) <= TURN_FINISHED.finalMessageBytes) return { text, truncated: false }
  return { text: cutToBytes(text, TURN_FINISHED.finalMessageBytes, TURN_FINISHED.truncationMarker), truncated: true }
}

/** `stop.message` for a turn that ended with `reason` (a DSH TurnEndReason), not completed. */
function stopMessageOf(reason) {
  if (reason?.kind === TURN_END_REASON.error) return STOP_TEXT.error(reason.error)
  if (reason?.kind === TURN_END_REASON.aborted) return STOP_TEXT.aborted(reason.reason)
  return typeof STOP_TEXT[reason?.kind] === 'string' ? STOP_TEXT[reason.kind] : STOP_TEXT.other(String(reason?.kind))
}

/**
 * Routing's `sessions` source. A subagent's turn counts as its root's (K1c keys are root ids).
 * - `rootOf(id)`: the root Hand over and Take back act on, stopped sessions included
 *   (session-info.js `storedRootOf`; review UI-01), or undefined for no such session;
 * - `onTurnFinished(fn(rootId, facts))`: once per **standstill** of a root's agents, after the root's
 *   turn ended. No agent of the tree may be running or holding queued input, and no subagent run
 *   may still be live. Background jobs do not block this report: a deliverable can depend on a
 *   job staying live (for example, a preview server). A turn end before standstill emits nothing;
 *   the next idle status, subagent end or turn end checks again. `facts` is `{outcome, finalMessage?}`
 *   for a completed last turn (`boundedFinalMessage` of its last assistant text) or
 *   `{outcome: stopped, stop: {kind, message}}` for any other end;
 * - `stoppedByManager(rootId)`: the managing agent is stopping the root's turn itself
 *   (session_stop, the cancel of session_redirect): the turn end that follows reports nothing,
 *   because the manager asked for it and already has its own tool result. Since the manager's
 *   stop stops the whole tree (domain/tree-stop.js, the user's decision of 2026-11-21), it also
 *   covers a root turn end already held behind running subagents: the standstill the stop
 *   brings about is the manager's, not a report. The tree stop marks again each notice-only turn
 *   of the stopped work it swallows on the root, so those report nothing either.
 * DESIGN: the pending standstill per root is in memory only. A row reload or a restart loses an
 * unreported one, which is acceptable: no turn of a session survives a restart either.
 * Each subscription is a row event listener, so it ends with the row.
 */
export function createSessionSource(ctx) {
  const exists = sessionExistsIn(ctx)
  /** root id → the last root turn's end not yet reported: `{reason, byManager}`. */
  const pending = new Map()
  /** Roots whose next turn end the manager caused (`stoppedByManager`). */
  const managerStops = new Set()
  // Only live starts can bind a management generation; retained journal text alone cannot prove it.
  const starts = new Map()
  const settled = new Map()
  let assignmentOf = () => undefined
  let lifecycleAssignmentOf = assignmentOf
  /**
   * runId → root id of each subagent run between `subagent/start` and `subagent/end`. A run counts
   * as moving until its end even while its agent reads idle: DSH queues the child's result into
   * its parent (the hand-back turn) only during the child's teardown, after the child's idle edge
   * and before `subagent/end` (dsh-subagent `finishDisposal`), so the idle child alone would show
   * a false standstill in between. The root is resolved from the child's own id (`info.id`, on
   * every SDK; `parentSessionId` exists only from 0.2.2-rc.3) at the start, while the child is
   * attached, and remembered, because the child may be detached by its end.
   */
  const liveRuns = new Map()
  const treeRuns = new Map()
  const suppressTree = new Set()
  const batches = new Map()
  const lifecycle = new Set()
  const { kind } = WORK_LIFECYCLE
  const runsOf = (root) => [...liveRuns.values()].filter((run) => run.root === root)
  const emit = (root, assignment, fact) => {
    if (assignment !== undefined) for (const listener of lifecycle) listener(root, assignment, fact)
  }
  function startFact(root, assignment, fact) {
    if (assignment !== undefined && treeRuns.get(root)?.assignment.id !== assignment.id) {
      treeRuns.set(root, { assignment, run: fact.run })
    }
    emit(root, assignment, fact)
  }

  const rootOf = (sessionId) => rootSessionOf(ctx, sessionId)
  const treeOf = (root) => ctx.agents.list().filter((agent) => agent.id === root || rootOf(agent.id) === root)
  const moving = (agent) => agent.status === RUNNING_AGENT || agent.inbox?.hasPending === true
  const standsStill = (root) => runsOf(root).length === 0 && !treeOf(root).some(moving)

  /** The root's last assistant text, or undefined; read from the live session. */
  function finalTextOf(root) {
    const events = ctx.sessions.get(root)?.snapshotEvents() ?? []
    for (let index = events.length - 1; index >= 0; index--) {
      if (events[index].type !== SESSION_EVENT.assistantMessage) continue
      const text = textOfEvent(events[index])
      if (text.length > 0) return text
    }
    return undefined
  }

  /** Read the final assistant message, not an earlier step or another turn's message. */
  function turnFinalOf(session, event) {
    const { seq, data } = event
    if (!TURN_END_REASON.completedKinds.includes(data?.reason?.kind) || !Number.isSafeInteger(seq) || !Number.isSafeInteger(data.turn)) return undefined
    const events = session.snapshotEvents()
    let final
    for (let index = events.length - 1; index >= 0; index--) {
      const item = events[index]
      if (!Number.isSafeInteger(item.seq) || item.seq >= seq) continue
      if (item.type === SESSION_EVENT.turnEnd) return undefined
      if (item.type === SESSION_EVENT.turnStart) {
        if (item.data?.turn !== data.turn) return undefined
        const text = final === undefined ? '' : textOfEvent(final)
        return { version: TURN_PROVENANCE.version, turnId: String(data.turn), sequence: seq, reason: data.reason.kind,
          ...(text.trim() === '' || final.data?.interrupted === true ? {} : { messageSeq: final.seq, message: boundedFinalMessage(text) }) }
      }
      if (item.type === SESSION_EVENT.assistantMessage && final === undefined) {
        if (item.data?.turn !== data.turn) return undefined
        final = item
      }
    }
    return undefined
  }

  const boundaryOf = (session) => session?.snapshotEvents().findLast(({ type }) =>
    type === SESSION_EVENT.turnStart || type === SESSION_EVENT.turnEnd)
  const stillLatest = (root, seq) => {
    const boundary = boundaryOf(ctx.sessions.get(root))
    return boundary?.type === SESSION_EVENT.turnEnd && boundary.seq === seq
  }

  function factsOf(root, reason) {
    if (TURN_END_REASON.completedKinds.includes(reason?.kind)) {
      const text = finalTextOf(root)
      return text === undefined ? { outcome: TURN_OUTCOME.completed } : { outcome: TURN_OUTCOME.completed, finalMessage: boundedFinalMessage(text) }
    }
    return { outcome: TURN_OUTCOME.stopped, stop: { kind: String(reason?.kind), message: stopMessageOf(reason) } }
  }

  const listeners = new Set()
  /** Reports each root whose pending end now stands still; a manager's own stop is dropped there. */
  function settle(roots = new Set([...pending.keys(), ...treeRuns.keys()])) {
    for (const root of roots) {
      if (!standsStill(root)) continue
      const end = pending.get(root)
      const tree = treeRuns.get(root)
      const batchId = batches.get(root)
      const suppressed = suppressTree.delete(root)
      pending.delete(root)
      treeRuns.delete(root)
      batches.delete(root)
      // A redirect can start a replacement turn before the cancelled tree reaches idle.
      // Suppress that tree fact, not the replacement turn’s ordinary report.
      if (end?.byManager) continue
      const facts = end === undefined ? {} : factsOf(root, end.reason)
      if (end?.turnFinal !== undefined) facts.turnFinal = end.turnFinal
      if (end?.assignment !== undefined && assignmentOf(root)?.id === end.assignment.id && stillLatest(root, end.sequence)) {
        facts.assignment = end.assignment
        settled.set(root, { sequence: end.sequence, assignmentId: end.assignment.id })
      }
      if (tree !== undefined && !suppressed) {
        const { assignment: _assignment, ...report } = facts
        emit(root, tree.assignment, { ...report, kind: kind.treeSettled, run: tree.run, ...(batchId === undefined ? {} : { batchId }) })
      }
      if (end !== undefined) for (const listener of [...listeners]) listener(root, facts)
    }
  }
  // DSH publishes `turn/end` and `subagent/end` while the agent still reads `running`; its status
  // settles after the publication's own tasks, so a check runs on the next macrotask (both SDKs).
  const later = (roots) => setImmediate(() => settle(roots))

  function onTurnEnd(session, event) {
    const root = rootOf(session.id)
    // Only the root's own turn decides the outcome; a subagent's turn end is a quiet edge only.
    if (session.id === root) {
      const byManager = managerStops.delete(root)
      const start = starts.get(root)
      starts.delete(root)
      settled.delete(root)
      const turnFinal = turnFinalOf(session, event)
      const assignment = start?.turn === event.data?.turn && start?.seq < event.seq &&
        session.snapshotEvents().findLast((item) => item.seq < event.seq &&
          (item.type === SESSION_EVENT.turnStart || item.type === SESSION_EVENT.turnEnd))?.seq === start.seq ? start.assignment : undefined
      pending.set(root, { reason: event.data?.reason, byManager, turnFinal, assignment, sequence: event.seq })
    }
    later([root])
  }

  const disposers = []
  function subscribe() {
    disposers.push(ctx.on(SESSION_EVENT.sessionEvent, (session, event) => {
      if (event.type === SESSION_EVENT.turnEnd) onTurnEnd(session, event)
      if (event.type !== SESSION_EVENT.turnStart || rootOf(session.id) !== session.id) return
      settled.delete(session.id)
      const held = pending.get(session.id)
      if (held !== undefined) held.assignment = undefined
      const assignment = assignmentOf(session.id)
      if (Number.isSafeInteger(event.seq) && Number.isSafeInteger(event.data?.turn)) {
        if (assignment !== undefined) starts.set(session.id, { seq: event.seq, turn: event.data.turn, assignment })
        else starts.delete(session.id)
        // Check a held standstill on the idle edge; starts before it remain in the same tree run,
        // including DSH's hand-back turn, but always advance the individual start watermark.
        const run = { id: String(event.seq), sessionId: session.id }
        startFact(session.id, lifecycleAssignmentOf(session.id), { kind: kind.rootStart, run })
      } else starts.delete(session.id)
    }))
    disposers.push(ctx.on(SESSION_EVENT.agentStatus, ({ agent }) => { if (agent !== undefined) later([rootOf(agent.id)]) }))
    const runRootOf = (info) => rootOf(info.parentSessionId ?? info.id)
    disposers.push(ctx.on(SESSION_EVENT.subagentStart, (info) => {
      if (typeof info?.runId !== 'string' || typeof info.id !== 'string') return
      const root = runRootOf(info)
      const assignment = lifecycleAssignmentOf(root)
      const run = { id: info.runId, sessionId: info.id }
      liveRuns.set(info.runId, { root, assignment, run, local: info.local === true })
      startFact(root, assignment, { kind: kind.descendantStart, run })
    }))
    disposers.push(ctx.on(SESSION_EVENT.subagentEnd, (info) => {
      const observed = liveRuns.get(info?.runId)
      const root = observed?.root ?? (info?.id === undefined ? undefined : runRootOf(info))
      liveRuns.delete(info?.runId)
      if (observed !== undefined && !suppressTree.has(root)) {
        const batchId = observed.run.id
        batches.set(root, batchId)
        emit(root, observed.assignment, { kind: kind.descendantSettled, run: observed.run, batchId,
          ...(typeof info.stopReason === 'string' ? { outcome: info.stopReason } : {}) })
      }
      later(root === undefined ? undefined : [root])
    }))
  }

  return Object.freeze({
    exists,
    setWorkAssignmentSource(source) {
      assignmentOf = source
      return () => { assignmentOf = () => undefined; starts.clear(); settled.clear() }
    },
    onLifecycle(listener, source) {
      lifecycleAssignmentOf = source
      lifecycle.add(listener)
      return () => lifecycle.delete(listener)
    },
    workSnapshot(root) {
      const assignment = lifecycleAssignmentOf(root)
      const tree = treeRuns.get(root)
      return { running: !standsStill(root), ...(tree !== undefined && tree.assignment.id === assignment?.id ? { run: tree.run } : {}) }
    },
    armRun(root, assignment, actorId, selector, runId) {
      // A child's tool scope proves the actor, not its claimed root or another run. A root may
      // name any live descendant in its own tree; a child may arm only its own live run.
      if (actorId !== root && !runsOf(root).some(({ local, run, assignment: bound }) =>
        local && run.sessionId === actorId && bound?.id === assignment.id)) return undefined
      const tree = treeRuns.get(root)
      if (selector === WORK_LIFECYCLE.selector.treeSettled) {
        return tree?.assignment.id === assignment.id && (runId === undefined || runId === tree.run.id) && !standsStill(root) ? tree.run : undefined
      }
      return runsOf(root).find(({ run, assignment: bound }) => bound?.id === assignment.id &&
        (actorId === root ? run.id === runId : run.sessionId === actorId && (runId === undefined || run.id === runId)))?.run
    },
    isLatestSettled(sessionId, sequence, assignmentId) {
      const proof = settled.get(sessionId)
      return proof?.sequence === sequence && proof.assignmentId === assignmentId &&
        assignmentOf(sessionId)?.id === assignmentId && stillLatest(sessionId, sequence) && standsStill(sessionId)
    },
    rootOf: (sessionId) => storedRootOf(ctx, sessionId),
    onTurnFinished(listener) {
      if (disposers.length === 0) subscribe()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        for (const dispose of disposers.splice(0)) dispose?.()
      }
    },
    /**
     * Marks the root's next turn end as its manager's, and a root turn end still held behind its
     * running tree (see above). Only a running root's next turn end counts: a stop of an idle
     * session ends no turn, and a stop aimed at a subagent's own session ends no root turn.
     */
    stoppedByManager(sessionId) {
      if (rootOf(sessionId) !== sessionId) return
      if (!standsStill(sessionId)) suppressTree.add(sessionId)
      const held = pending.get(sessionId)
      if (held !== undefined) held.byManager = true
      if (ctx.agents.get(sessionId)?.status === RUNNING_AGENT) managerStops.add(sessionId)
    },
  })
}

/**
 * K1d `SessionNotes.system(sessionId, note)`: one user message from the connector, sent to the
 * session's agent for its next turn without waking it (W4 Q2 = A: it starts no turn). Rejects for a session DSH does not know (K1d-3), and with DSH's own error when the agent cannot
 * be resolved.
 */
export function createSessionNotes(ctx) {
  return Object.freeze({
    async system(sessionId, note) {
      const resolved = await ctx.sessionController.resolveAgent(sessionId)
      if (resolved.agent === undefined) throw Object.assign(new Error(SYSTEM_NOTE.unknownSession), { code: SYSTEM_NOTE.unknownSession })
      const message = createUserMessage({
        content: [{ type: 'text', text: note }],
        source: { ...SYSTEM_NOTE.source, summary: boundContextSummary(SYSTEM_NOTE.summary) },
      })
      resolved.agent.send(message, SESSION_EVENT.nextTurn, SYSTEM_NOTE.wake)
    },
  })
}
