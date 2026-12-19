/**
 * The task brief gate (DESIGN §41.1, split task S04a; generalized in PS1 for Project sessions):
 * a session's brief is its first ordinary input, and nothing may be handed to that session (a wake,
 * an instruction, a restored pending input) before the brief is admitted in the Session's own
 * history. An armed record names the exact reserved Session, owner (taskId or projectId), message
 * id and brief blocks; the gate holds that Session's wake lane (`recipients.js`) until a persisted
 * `user/message` carries the same id, source and content. The evidence is the Session log itself,
 * never a flag on the board. task-brief-gate.js and project-brief-gate.js share the same credential
 * and pre-step rules through the small role-parameterized helpers below.
 */
import { isDeepStrictEqual } from 'node:util'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { TASK_BRIEF } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'

export const TASK_BRIEF_GATE = Object.freeze({
  text: Object.freeze({
    admittedFailed: 'a task brief admission could not be settled on the board (%s)',
  }),
})

/** The role-specific part of a brief credential: source kind, owner field and message-id prefix. */
export function briefRoleOf({ sourceKind, ownerField, messageIdPrefix }) {
  return Object.freeze({ sourceKind, ownerField, messageIdPrefix })
}

/** The one brief message identity and shape: id by task, source Fishball's own task-brief kind, exact blocks. */
export function taskBriefMessage({ taskId, messageId, brief }) {
  return freezeMessage({ id: messageId, role: 'user', content: brief, source: { kind: TASK_BRIEF.sourceKind, taskId } })
}

/** Whether a persisted Session event is exactly this brief's admission credential (same generation). */
const briefDataOf = (event, sourceKind) => (event?.type === HOST.userMessage && event.data?.role === 'user'
  && event.data?.source?.kind === sourceKind ? event.data : undefined)

/** Whether a persisted Session event is exactly this role's brief credential (id, owner, message id, source and content). */
export function briefEventMatches(role, record, event) {
  const data = briefDataOf(event, role.sourceKind)
  return data !== undefined && data.id === record.messageId
    && data.source?.[role.ownerField] === record[role.ownerField]
    && isDeepStrictEqual(data.content, record.brief)
}

/** Whether any event in `events` proves this brief has been admitted into the Session's formal history. */
export function briefAdmittedInRole(role, events, record) {
  return Array.isArray(events) && events.some((event) => briefEventMatches(role, record, event))
}

/** Whether a persisted event carries this brief's credential (id, role and source), without its content snapshot. */
export function briefCredentialInRole(role, events, ownerId) {
  return Array.isArray(events) && events.some((event) => {
    const data = briefDataOf(event, role.sourceKind)
    return data !== undefined && data.id === role.messageIdPrefix + ownerId && data.source?.[role.ownerField] === ownerId
  })
}

export function briefEventIs(record, event) {
  return briefEventMatches(TASK_BRIEF_ROLE_OF, record, event)
}

/** Whether any event in `events` proves this brief has been admitted into the Session's formal history. */
export function briefAdmittedIn(events, record) {
  return briefAdmittedInRole(TASK_BRIEF_ROLE_OF, events, record)
}

/** Whether a persisted event carries this task's brief credential (id, role and source), without its content snapshot. */
export function briefCredentialIn(events, taskId) {
  return briefCredentialInRole(TASK_BRIEF_ROLE_OF, events, taskId)
}

const TASK_BRIEF_ROLE_OF = briefRoleOf({ sourceKind: TASK_BRIEF.sourceKind, ownerField: 'taskId', messageIdPrefix: TASK_BRIEF.messageIdPrefix })

/**
 * The shared credential gate: one role arms a record by Session id, watches its Agent events and
 * puts the brief first whenever that Agent's next step would otherwise run input ahead of it.
 * @param {{sourceKind: string, ownerField: 'taskId'|'projectId', messageIdPrefix: string,
 *   messageOf: (record: object) => object, admittedFailed: string}} role
 * @param {{onAdmitted?: Function, logger?: {warn: Function}}} [options]
 */
export function createRoleBriefGate({ sourceKind, ownerField, messageIdPrefix, messageOf, admittedFailed }, { onAdmitted = () => {}, logger } = {}) {
  const role = briefRoleOf({ sourceKind, ownerField, messageIdPrefix })
  /** sessionId → frozen record `{<ownerField>, sessionId, messageId, brief}` while the brief is not yet admitted. */
  const pending = new Map()

  function arm({ sessionId, messageId, brief, ...owner }) {
    const record = Object.freeze({ ...owner, sessionId, messageId, brief: structuredClone(brief) })
    pending.set(sessionId, record)
    return record
  }

  function settle(record, agent) {
    if (pending.get(record.sessionId) !== record) return false
    pending.delete(record.sessionId)
    try { onAdmitted(record, agent) } catch (error) { logger?.warn(admittedFailed, error?.code ?? error?.name ?? error) }
    return true
  }

  function admittedIn(live, record) {
    const session = live?.session
    const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
    return briefAdmittedInRole(role, events, record)
  }

  return Object.freeze({
    arm,
    disarm: (sessionId) => { pending.delete(sessionId) },
    holding: (sessionId) => pending.has(sessionId),
    admittedIn,
    settle,
    /** Observe one role Agent's own Session events; an admission that matches the armed credential clears the gate. */
    watch(agentCtx, live) {
      agentCtx.on(HOST.sessionEvent, (session, event) => {
        if (session !== live.session) return
        const record = pending.get(live.id)
        if (record !== undefined && briefEventMatches(role, record, event)) settle(record, live)
      })
      // No proposed step may admit later input ahead of the brief: while armed and not yet admitted, the brief is
      // put first in that step's messages. DSH claims every next-step message before the first next-turn one and
      // appends decision.messages in order, so any existing copy is replaced by one fresh brief at index 0.
      agentCtx.on(HOST.preStep, async (payload, next) => {
        if (payload?.agent !== undefined && payload.agent !== live) return next()
        const decision = await next()
        if (decision?.kind !== HOST.enter) return decision
        const record = pending.get(live.id)
        if (record === undefined) return decision
        if (admittedIn(live, record)) { settle(record, live); return decision }
        return {
          ...decision,
          messages: [messageOf(record), ...decision.messages.filter((message) => message?.id !== record.messageId)],
        }
      })
    },
    /**
     * Before DSH publishes a resumed Session, make the brief the first pending input when restored input is
     * already waiting: DSH claims next-step before next-turn, so the brief goes to the front of the queue it
     * will be claimed from. A fresh Session with no pending input is left alone; ensure hands the brief after
     * publication.
     */
    prepare(live) {
      const record = pending.get(live.id)
      if (record === undefined) return
      if (admittedIn(live, record)) { settle(record, live); return }
      const nextStep = live.inbox?.nextStep ?? []
      const nextTurn = live.inbox?.nextTurn ?? []
      const queued = [...nextStep, ...nextTurn]
      if (queued.length === 0) return
      // DSH claims next-step[0..] before next-turn[0]: only that first claimed message is safe ahead of the rest.
      const first = nextStep.length > 0 ? nextStep[0] : nextTurn[0]
      if (queued.some((message) => message.id === record.messageId)) {
        if (first?.id === record.messageId) return
        live.inbox.remove(record.messageId)
      }
      const message = messageOf(record)
      const remainingNextStep = nextStep.filter((queuedMessage) => queuedMessage.id !== record.messageId)
      if (remainingNextStep.length > 0) live.inbox.prepend('next-step', message)
      else live.inbox.prepend('next-turn', message)
    },
    close: () => { pending.clear() },
  })
}

const TASK_BRIEF_ROLE = Object.freeze({
  sourceKind: TASK_BRIEF.sourceKind,
  ownerField: 'taskId',
  messageIdPrefix: TASK_BRIEF.messageIdPrefix,
  messageOf: taskBriefMessage,
  admittedFailed: TASK_BRIEF_GATE.text.admittedFailed,
})

/**
 * @param {object} [options]
 * @param {(record: object, agent: object) => void} [options.onAdmitted] - called once when the brief is admitted;
 *   clears the gate before it runs, so one failure never keeps later inputs blocked.
 * @param {{warn: Function}} [options.logger]
 */
export function createTaskBriefGate({ onAdmitted = () => {}, logger } = {}) {
  return createRoleBriefGate(TASK_BRIEF_ROLE, { onAdmitted, logger })
}
