/**
 * The managing agent's tools (`watchdog_brief`, `_refine`, `_pause`, `_resume`,
 * `watchdog_session_start`, and Watchdog's own `session_start`, `supervisedStart`): data operations
 * that start no run. Only the session's current manager may use them. A policy change revokes the
 * session's lease first (lease.js), so a judgement already in flight under the old brief acts on nothing.
 */
import { CODE, LOG, TEXT, TOOL } from './constants.js'
import { trimmed } from './text.js'

const ok = (data) => Object.freeze({ ok: true, data })
const refused = (code) => Object.freeze({ ok: false, code })
/** Thrown by a check to answer the tool with `code` (BriefCommands.call). */
class Refusal extends Error {
  constructor(code) { super(code); this.code = code }
}
/** A start's success with `ok` dropped (the connector adds it) and `supervised` added. */
const startedOk = ({ ok: _ok, ...fields }, supervised) => ok({ ...fields, supervised })
const view = (brief) => ({ sessionId: brief.sessionId, purpose: brief.purpose, scope: brief.scope, paused: brief.paused })
const requirePurpose = (purpose) => { if (trimmed(purpose) === '') throw new Refusal(CODE.emptyPurpose) }

/**
 * @param deps.store - store.js; @param deps.services - `() => {sessions} | undefined`
 * @param deps.leases - lease.js; @param deps.patrols - patrol.js; @param deps.now - epoch ms
 * @param deps.warn - `(line, error)` (core.js), for a started session that could not be briefed
 */
export class BriefCommands {
  #handlers = Object.freeze({
    [TOOL.brief]: this.brief, [TOOL.refine]: this.refine, [TOOL.pause]: this.pause, [TOOL.resume]: this.resume, [TOOL.sessionStart]: this.sessionStart,
  })

  constructor({ store, services, leases, patrols, now, warn }) {
    Object.assign(this, { store, services, leases, patrols, now, warn })
  }

  /** `(toolName, args, principalKey) → ContributedResult` */
  async call(toolName, args, principalKey) {
    try {
      return await this.#handlers[toolName].call(this, args ?? {}, principalKey)
    } catch (error) {
      if (error instanceof Refusal) return refused(error.code)
      throw error
    }
  }

  /** The root session a manager names, if `principalKey` manages it. */
  managed(sessionId, principalKey) {
    const sessions = this.services()?.sessions
    if (sessions === undefined || typeof sessionId !== 'string' || sessionId === '') throw new Refusal(CODE.forbidden)
    const root = sessions.rootOf(sessionId)
    if (sessions.managerOf(root) !== principalKey) throw new Refusal(CODE.forbidden)
    return root
  }

  /** The caller's own brief of a session it manages (a brief from an earlier manager is not its). */
  own(sessionId, principalKey) {
    const brief = this.store.get(this.managed(sessionId, principalKey))
    if (brief?.principalKey !== principalKey) throw new Refusal(CODE.notBriefed)
    return brief
  }

  async brief({ sessionId, purpose, scope }, principalKey) {
    const root = this.managed(sessionId, principalKey)
    requirePurpose(purpose)
    if (this.store.get(root)?.principalKey === principalKey) throw new Refusal(CODE.conflict)
    // A brief of an earlier manager is replaced: it no longer speaks for anyone.
    const record = {
      sessionId: root, principalKey, purpose: trimmed(purpose), scope: trimmed(scope), paused: false,
      watermark: -1, sideSessionId: null, briefedAt: this.now(),
    }
    this.leases.revoke(root)
    await this.store.put(record)
    this.patrols.arm(root)
    return ok(view(record))
  }

  /** Never moves the patrol timer. */
  async refine({ sessionId, purpose, scope }, principalKey) {
    const { sessionId: root } = this.own(sessionId, principalKey)
    if (purpose === undefined && scope === undefined) throw new Refusal(CODE.nothingToRefine)
    if (purpose !== undefined) requirePurpose(purpose)
    this.leases.revoke(root)
    const change = { ...(purpose === undefined ? {} : { purpose: trimmed(purpose) }), ...(scope === undefined ? {} : { scope: trimmed(scope) }) }
    return ok(view(await this.store.update(root, change)))
  }

  /**
   * "Pause stops the session first" (notes §3). Revoked before the stop and again once paused: a
   * judgement that took a lease while the stop was awaited would otherwise keep its side turn.
   */
  async pause({ sessionId }, principalKey) {
    const { sessionId: root } = this.own(sessionId, principalKey)
    this.leases.revoke(root)
    await this.services().sessions.stop({ sessionId: root, reason: TEXT.paused })
    this.patrols.disarm(root)
    const paused = await this.store.update(root, { paused: true })
    this.leases.revoke(root)
    return ok(view(paused))
  }

  async resume({ sessionId }, principalKey) {
    const { sessionId: root } = this.own(sessionId, principalKey)
    const updated = await this.store.update(root, { paused: false })
    this.patrols.arm(root)
    return ok(view(updated))
  }

  /**
   * `watchdog_session_start` (the user, 2026-11-21: close the gap when the session is created): the
   * connector's own start for the caller (`dshConnectorSessions.start`), whose `afterManaged` runs
   * `brief` once the session is the caller's and before its first message. So the delegate claims
   * the session before its first turn can ask anything; a later watchdog_brief cannot, since the
   * session already runs. An empty purpose is refused before anything starts.
   */
  async sessionStart({ purpose, scope, ...startArgs }, principalKey) {
    requirePurpose(purpose)
    const sessions = this.services()?.sessions
    if (typeof sessions?.start !== 'function') throw new Refusal(CODE.forbidden)
    const { started, supervised } = await this.#startBriefed(sessions, startArgs, principalKey, { purpose, scope })
    if (started.ok !== true) return Object.freeze({ ok: false, code: started.code, message: TEXT.startRefused(started.code, started.message) })
    return startedOk(started, supervised)
  }

  /**
   * Watchdog's own `session_start` (supervise-all.js; docs/design/override-name-shadowing ARCH §4.3):
   * the built-in start in full plus `brief`. Unlike watchdog_session_start nothing is refused
   * before the start (a brief the built-in has no field for must not refuse a start the built-in
   * accepts: an empty purpose only leaves the session unsupervised), and a start refusal passes
   * through as it is, since a shadow may answer session_start's K1 codes.
   * @param sessions - the connector's dshConnectorSessions (the shadow's own sub-scope handle)
   */
  async supervisedStart(sessions, args, principalKey, brief) {
    const { started, supervised } = await this.#startBriefed(sessions, args, principalKey, brief)
    return started.ok === true ? startedOk(started, supervised) : started
  }

  /**
   * The start both tools share: `dshConnectorSessions.start`, whose `afterManaged` briefs the
   * session once it is the caller's and before its first message, so the delegate claims it before
   * its first turn can ask anything (the user, 2026-11-21). This is not a tool call, so it never
   * reaches a shadow of session_start again: no recursion. A brief that is refused or throws never
   * stops the start; it is logged by code and answers `supervised: false`.
   * @returns `{started, supervised}`
   */
  async #startBriefed(sessions, startArgs, principalKey, brief) {
    let supervised = false
    const afterManaged = async (sessionId, managed) => {
      if (!managed) return
      try {
        const briefed = await this.call(TOOL.brief, { sessionId, ...brief }, principalKey)
        supervised = briefed.ok === true
        if (!supervised) this.warn(LOG.startBriefRefused, briefed)
      } catch (error) {
        this.warn(LOG.startBriefFailed, error)
      }
    }
    const started = await sessions.start({ principalKey, args: startArgs, afterManaged })
    return { started, supervised }
  }
}
