// PS1 tests: the fake core's fishballInstance.projectSessions boundary double, restated from core's
// published contracts (contracts/index.d.ts FishballProjectSessions, constants PROJECT_SESSION).
// It records every call, answers reserve deterministically (core's sha256 reservation), binds a
// Project through the board's real port on ensure, and lets a case script ensure/archive/unarchive
// plans (ok, reject, refuse, partial, wait) for failure, hold and restart-recovery rows.
import { createHash } from 'node:crypto'

export const PROJECT_SESSIONS_TEST = Object.freeze({
  sessionPrefix: 'session-fishball-project-',
  digestChars: 32,
  separator: '\u0000',
  defaultProjectId: 'p_default',
  messageIdPrefix: 'fb_project_brief_',
  state: Object.freeze({ queued: 'queued', admitted: 'admitted' }),
})

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const refusal = (code, message = 'fbtest project sessions refused') => Object.assign(new Error(message), { code })

/** Core's reserved Project session id for (requestId, position): deterministic across processes. */
export function reservedProjectSessionId(requestId, position) {
  if (typeof requestId !== 'string' || requestId.trim() === '' || !Number.isSafeInteger(position) || position < 0) {
    throw new TypeError('fbtest project session reserve requires a non-blank requestId and a non-negative integer position')
  }
  const digest = createHash('sha256').update(requestId + PROJECT_SESSIONS_TEST.separator + String(position)).digest('hex').slice(0, PROJECT_SESSIONS_TEST.digestChars)
  return PROJECT_SESSIONS_TEST.sessionPrefix + digest
}

/** A fresh plans/archived/held record for one fake core. */
export function projectSessionsState() {
  return {
    ensure: [], archive: [], unarchive: [], standing: {},
    archived: new Set(), held: [],
  }
}

/**
 * The projectSessions double. `getPort()` answers the board's held port (with project handoff methods);
 * `plans` holds the scripted queues (ensure/archive/unarchive arrays; standing map projectId -> patch);
 * `archived` is the simulated DSH archived Project-session id set; `held` holds the deferred waits.
 * ensure plans: {} (bind then queued), {admitted:true, briefAdmitted?}, {bind:false}, {action:'reject', code, afterBind?},
 * {action:'wait'} (hold before bind), {action:'waitAfterBind'} (hold after bind). hold:true holds a reject or a scripted
 * `answer` first (after bind with afterBind:true); {answer} returns that value as is (a malformed answer).
 * archive/unarchive plans: {} (apply), {action:'refuse', code}, {action:'reject', code}, {action:'partial', archiveCount, code},
 * {action:'wait'} (hold, then apply); hold:true holds any of them first.
 */
export function projectSessionsDouble({ getPort, plans, archived, held }) {
  const calls = { reserve: [], ensure: [], archive: [], unarchive: [], standing: [], archived: [] }
  const knownSessions = new Map()
  let seq = 0
  const wait = () => new Promise((resolve) => { held.push(resolve) })
  const nextPlan = (queue, request) => {
    if (!Array.isArray(queue) || !queue.length) return {}
    const first = queue[0]
    if (typeof first === 'function') return first(request) ?? {}
    if (first !== null && typeof first === 'object' && first.repeat === true) return first
    return queue.shift()
  }
  const port = () => getPort?.() ?? undefined

  function reserve(request) {
    const call = { request: clone(request), argCount: arguments.length, seq: ++seq }
    calls.reserve.push(call)
    return { sessionId: reservedProjectSessionId(request?.requestId, request?.position) }
  }

  async function ensure(request) {
    const call = { request: clone(request), argCount: arguments.length, at: Date.now(), seq: ++seq, bound: null, briefAdmitted: null, outcome: null }
    calls.ensure.push(call)
    if (typeof request?.projectId === 'string' && typeof request?.sessionId === 'string') knownSessions.set(request.projectId, request.sessionId)
    const spec = nextPlan(plans.ensure, request) ?? {}
    try {
      if (spec.action === 'wait') await wait()
      if (spec.hold === true && !spec.afterBind) await wait()
      if (spec.action === 'reject' && !spec.afterBind) throw refusal(spec.code)
      // Bind through the held registered board port: it carries both task and Project methods.
      if (spec.bind !== false) {
        const heldPort = port()
        if (typeof heldPort?.bindProjectSession !== 'function') throw refusal('project-session-unavailable')
        const bound = await heldPort.bindProjectSession({ projectId: request?.projectId, projectSessionId: request?.sessionId })
        call.bound = clone(bound)
        if (bound?.ok !== true) throw refusal(bound?.code ?? 'project-session-unavailable')
      }
      if (spec.hold === true && spec.afterBind) await wait()
      if (spec.action === 'reject' && spec.afterBind) throw refusal(spec.code)
      if (Object.hasOwn(spec, 'answer')) {
        call.outcome = { status: 'fulfilled', value: clone(spec.answer) }
        return spec.answer
      }
      if (spec.action === 'waitAfterBind') await wait()
      if (spec.briefAdmitted === true && typeof port()?.projectBriefAdmitted === 'function') {
        const answer = await port().projectBriefAdmitted({ projectId: request?.projectId, sessionId: request?.sessionId, messageId: PROJECT_SESSIONS_TEST.messageIdPrefix + request?.projectId })
        call.briefAdmitted = clone(answer)
      }
      const admitted = spec.admitted === true
      const value = { sessionId: request?.sessionId, admitted, state: admitted ? PROJECT_SESSIONS_TEST.state.admitted : PROJECT_SESSIONS_TEST.state.queued }
      call.outcome = { status: 'fulfilled', value: clone(value) }
      return value
    } catch (error) {
      call.outcome = { status: 'rejected', code: error?.code ?? null, message: String(error?.message ?? error) }
      throw error
    }
  }

  function sessionIdsOf(request) {
    return Array.isArray(request?.projectSessionIds) ? request.projectSessionIds.filter((id) => typeof id === 'string') : []
  }
  async function archive(request) {
    const call = { request: clone(request), argCount: arguments.length, at: Date.now(), seq: ++seq, outcome: null }
    calls.archive.push(call)
    const spec = nextPlan(plans.archive, request) ?? {}
    try {
      if (spec.action === 'wait' || spec.hold === true) await wait()
      if (spec.action === 'reject') throw refusal(spec.code ?? 'project-archive-failed')
      const ids = sessionIdsOf(request)
      if (spec.action === 'refuse') {
        const value = { ok: false, code: spec.code ?? 'project-archive-failed', projectId: request?.projectId }
        call.outcome = { status: 'fulfilled', value: clone(value) }
        return value
      }
      if (spec.action === 'partial') {
        const count = Number.isSafeInteger(spec.archiveCount) ? spec.archiveCount : 1
        for (const id of ids.slice(0, count)) archived.add(id)
        const value = { ok: false, code: spec.code ?? 'project-archive-failed', projectId: request?.projectId }
        call.outcome = { status: 'fulfilled', value: clone(value) }
        return value
      }
      for (const id of ids) archived.add(id)
      const value = { ok: true, projectId: request?.projectId, sessions: ids.slice() }
      call.outcome = { status: 'fulfilled', value: clone(value) }
      return value
    } catch (error) {
      call.outcome = { status: 'rejected', code: error?.code ?? null, message: String(error?.message ?? error) }
      throw error
    }
  }

  async function unarchive(request) {
    const call = { request: clone(request), argCount: arguments.length, at: Date.now(), seq: ++seq, outcome: null }
    calls.unarchive.push(call)
    const spec = nextPlan(plans.unarchive, request) ?? {}
    try {
      if (spec.action === 'wait' || spec.hold === true) await wait()
      if (spec.action === 'reject') throw refusal(spec.code ?? 'project-unarchive-failed')
      const ids = sessionIdsOf(request)
      if (spec.action === 'refuse') {
        const value = { ok: false, code: spec.code ?? 'project-unarchive-failed', projectId: request?.projectId }
        call.outcome = { status: 'fulfilled', value: clone(value) }
        return value
      }
      if (spec.action === 'partial') {
        const count = Number.isSafeInteger(spec.archiveCount) ? spec.archiveCount : 1
        for (const id of ids.slice(0, count)) archived.delete(id)
        const value = { ok: false, code: spec.code ?? 'project-unarchive-failed', projectId: request?.projectId }
        call.outcome = { status: 'fulfilled', value: clone(value) }
        return value
      }
      for (const id of ids) archived.delete(id)
      const value = { ok: true, projectId: request?.projectId, sessions: ids.slice() }
      call.outcome = { status: 'fulfilled', value: clone(value) }
      return value
    } catch (error) {
      call.outcome = { status: 'rejected', code: error?.code ?? null, message: String(error?.message ?? error) }
      throw error
    }
  }

  function standing(projectId) {
    const call = { projectId, at: Date.now(), seq: ++seq }
    calls.standing.push(call)
    const base = port()?.projectStanding?.(projectId) ?? null
    const extra = plans.standing?.[projectId]
    if (base === null && extra === undefined) return null
    return { ...(base ?? { projectId }), ...(extra ?? {}) }
  }

  function archivedOf(projectId) {
    calls.archived.push({ projectId, at: Date.now(), seq: ++seq })
    if (projectId === PROJECT_SESSIONS_TEST.defaultProjectId) return false
    const sessionId = port()?.projectSessionIdFor?.(projectId) ?? knownSessions.get(projectId) ?? null
    return typeof sessionId === 'string' && archived.has(sessionId)
  }

  return {
    calls, held,
    projectSessions: Object.freeze({ reserve, ensure, archive, unarchive, standing, archived: archivedOf }),
    release(count = held.length) { for (const resolve of held.splice(0, count)) resolve(); return true },
  }
}
