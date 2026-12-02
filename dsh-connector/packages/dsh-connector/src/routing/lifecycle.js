import { randomUUID } from 'node:crypto'
import { EVENT_TYPE, REFUSAL, WORK_LIFECYCLE } from '../../mcp-schema/index.js'

const { kind, selector, initialSequence, maxIdentityChars } = WORK_LIFECYCLE
const SELECTORS = new Set(Object.values(selector))
const START = new Set([kind.rootStart, kind.descendantStart])
const identity = (value) => typeof value === 'string' && value.length > 0 && value.length <= maxIdentityChars
const refusal = (code) => ({ ok: false, code })
const unavailable = () => refusal(REFUSAL.featureOff)
const nextGeneration = () => ({ generation: randomUUID(), sequence: initialSequence, runSequence: initialSequence })

/** Per-assignment opt-in and publication. The mailbox is the durable queue; no parallel event transport. */
export function createWorkLifecycle({ sessions, managed, mailbox, authorityEpochOf, onError }) {
  const streams = new Map()
  const listeners = new Set()
  const changed = () => { for (const listener of listeners) { try { listener() } catch (error) { onError(error) } } }
  const current = (sessionId, caller) => managed.state.managerOf(sessionId) === caller.principalKey &&
    authorityEpochOf(caller.principalKey) === caller.generation ? managed.lifecycleAssignmentOf(sessionId) : undefined
  const matches = (stream) => managed.lifecycleAssignmentOf(stream.sessionId)?.id === stream.assignment.id

  function commit(stream, type, fields) {
    const { sessionId, assignment } = stream
    // Reserve the sequence synchronously at observation/tool entry, not after a storage read:
    // a later DSH settlement must queue after an arm already accepted against its live run.
    const watermark = { ...stream.watermark, sequence: stream.watermark.sequence + 1,
      runSequence: stream.watermark.runSequence + (START.has(fields.kind) ? 1 : 0) }
    stream.watermark = watermark
    return mailbox.commit(stream.principalKey, { type, sourceSessionId: sessionId, correlationId: null,
      payload: { sessionId, assignment, watermark, ...fields } })
  }

  function continuityLost(stream, generation) {
    // A single break per failed generation. Old facts already in flight keep their old stamp.
    if (stream.watermark.generation !== generation || streams.get(stream.sessionId) !== stream) return
    stream.watermark = nextGeneration()
    stream.overflowed = true
    stream.grant = undefined
    try { void commit(stream, EVENT_TYPE.workLifecycle, { kind: kind.historyLost }).catch(onError) } catch (error) { onError(error) }
    changed()
  }

  function publish(stream, fields) {
    const generation = stream.watermark.generation
    const lost = () => continuityLost(stream, generation)
    try {
      void commit(stream, EVENT_TYPE.workLifecycle, fields).then((result) => { if (!result.ok) lost() }, (error) => { onError(error); lost() })
    } catch (error) { onError(error); lost() }
  }

  function observed(sessionId, assignment, fields) {
    const stream = streams.get(sessionId)
    if (stream?.assignment.id === assignment.id && !stream.overflowed && matches(stream)) publish(stream, fields)
  }

  const newStream = (sessionId, assignment, principalKey) => ({ sessionId, assignment, principalKey, watermark: nextGeneration() })

  function retire(stream) {
    streams.delete(stream.sessionId)
    publish(stream, { kind: kind.retired })
    changed()
  }

  const off = sessions.onLifecycle?.(observed, managed.lifecycleAssignmentOf)
  const offChanges = managed.state.onChange(() => {
    for (const stream of streams.values()) if (!matches(stream)) retire(stream)
  })

  return Object.freeze({
    restore() {
      if (off === undefined) return
      for (const [sessionId, saved] of managed.subscriptions()) {
        const assignment = managed.lifecycleAssignmentOf(sessionId)
        if (assignment?.id !== saved.assignmentId || streams.has(sessionId)) continue
        const stream = newStream(sessionId, assignment, managed.state.managerOf(sessionId))
        streams.set(sessionId, stream)
        publish(stream, { kind: kind.historyLost })
      }
    },
    optIn(sessionId, caller, enabled = true) {
      if (off === undefined) return unavailable()
      return managed.withState(async () => {
        const assignment = current(sessionId, caller)
        if (assignment === undefined) return refusal(REFUSAL.staleAssignment)
        let stream = streams.get(sessionId)
        const previous = stream
        if (enabled && stream === undefined) {
          stream = newStream(sessionId, assignment, caller.principalKey)
          streams.set(sessionId, stream)
        }
        // Enable immediately for observation, but never report success before persistence.
        try {
          if ((previous === undefined) === enabled) {
            await managed.saveSubscription(sessionId, caller.principalKey, caller.generation, assignment.id, enabled)
          }
        } catch (error) {
          if (previous === undefined && stream !== undefined) retire(stream)
          throw error
        }
        if (current(sessionId, caller)?.id !== assignment.id) {
          if (stream !== undefined) retire(stream)
          return refusal(REFUSAL.staleAssignment)
        }
        if (!enabled && stream !== undefined) { retire(stream); stream = undefined }
        // Only a fresh producer snapshot can bridge the loss. While overflowed there is one
        // pending loss record, not an unbounded series of bypasses of the mailbox capacity.
        if (stream !== undefined) stream.overflowed = false
        return { ok: true, assignment, watermark: stream?.watermark ?? nextGeneration(), ...sessions.workSnapshot(sessionId) }
      })
    },
    watermark: (sessionId) => streams.get(sessionId)?.watermark,
    suppressOrdinaryReturn(sessionId) {
      const stream = streams.get(sessionId)
      return stream !== undefined && matches(stream)
    },
    grant(sessionId, caller, { assignmentId, taskId, bindingId, selectors }) {
      if (!identity(taskId) || !identity(bindingId) || !Array.isArray(selectors) || selectors.length === 0 ||
          selectors.length > SELECTORS.size || new Set(selectors).size !== selectors.length || !selectors.every((value) => SELECTORS.has(value))) return refusal(REFUSAL.invalidArguments)
      const stream = streams.get(sessionId)
      if (stream?.overflowed) return unavailable()
      if (stream === undefined || current(sessionId, caller)?.id !== assignmentId || stream.assignment.id !== assignmentId) {
        return refusal(REFUSAL.staleAssignment)
      }
      // At most one live grant per root. A retry for the same binding/selectors returns the same
      // opaque grant; a different binding must revoke first rather than silently transfer authority.
      const prior = stream.grant
      if (prior !== undefined) {
        if (prior.taskId === taskId && prior.bindingId === bindingId && prior.selectors.size === selectors.length && selectors.every((value) => prior.selectors.has(value))) {
          return { ok: true, grantId: prior.id }
        }
        return refusal(REFUSAL.forbidden)
      }
      const grant = { id: randomUUID(), taskId, bindingId, selectors: new Set(selectors), arms: new Map() }
      stream.grant = grant
      changed()
      return { ok: true, grantId: grant.id }
    },
    revoke(sessionId, caller, { assignmentId, grantId }) {
      const stream = streams.get(sessionId)
      if (stream === undefined || current(sessionId, caller)?.id !== assignmentId || stream.assignment.id !== assignmentId) return refusal(REFUSAL.staleAssignment)
      if (stream.grant?.id !== grantId) return refusal(REFUSAL.expired)
      stream.grant = undefined
      changed()
      return { ok: true, revoked: true }
    },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    canArm: (sessionId) => streams.get(sessionId)?.grant !== undefined,
    async arm(sessionId, actorSessionId, { grantId, selector: selected, runId }) {
      if (!identity(grantId) || !SELECTORS.has(selected) || (runId !== undefined && !identity(runId))) return refusal(REFUSAL.invalidArguments)
      const stream = streams.get(sessionId)
      const grant = stream?.grant
      if (grant === undefined || grant.id !== grantId || !matches(stream) || !grant.selectors.has(selected)) return refusal(REFUSAL.forbidden)
      const run = sessions.armRun(sessionId, stream.assignment, actorSessionId, selected, runId)
      if (run === undefined) return refusal(REFUSAL.staleRun)
      const key = JSON.stringify([selected, run.sessionId, run.id])
      const prior = grant.arms.get(key)
      if (prior !== undefined) return prior
      if (grant.arms.size >= WORK_LIFECYCLE.cleanupReceipts) return refusal(REFUSAL.queueFull)
      const armId = randomUUID()
      const generation = stream.watermark.generation
      const request = commit(stream, EVENT_TYPE.workArmRequest, { kind: WORK_LIFECYCLE.armKind,
        armId, grantId, taskId: grant.taskId, bindingId: grant.bindingId, selector: selected, run, actorSessionId })
        .then((result) => result.ok ? { ok: true, armId } : result)
      grant.arms.set(key, request)
      let stored = false
      try {
        const result = await request
        stored = result.ok
        return result
      } finally {
        // A registration not stored by the mailbox has no effect. Retry is possible if still live.
        if (!stored) {
          grant.arms.delete(key)
          continuityLost(stream, generation)
        }
      }
    },
    close() { off?.(); offChanges(); streams.clear() },
  })
}
