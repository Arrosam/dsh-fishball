/**
 * A task session's own permission requests (the owner, 2026-12-25: a task session may ask, but it asks its Project session
 * first, and only what that session cannot decide goes up to him). DSH would show such a request only inside the task
 * session, which nobody watches. Here it is held: the task's managing session (its Project's; main for Default Project) is
 * woken once and refuses it or sends it up; sent up, it is an approval card whose "Allow once" lets exactly that call run.
 *
 * - What a task session can ask for is always full access (it already writes its own folder), so every request is high risk
 *   and no session can allow one (high-risk.js `highRiskNeedsUser` or not).
 * - Nobody waits unseen: a manager that cannot be woken, loses the wake, or ends the turn that read it without an answer
 *   leaves the request to the owner.
 * - A request lives as long as DSH waits for it, in memory: a Stop, the turn's end or a restart ends it, its card and its wake.
 * - Credentials are masked before anything is kept or told (mask.js). What a masked part does cannot be shown, so nobody
 *   can allow such a call, as on any approval card.
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { APPROVAL, MCP, PROJECT_SESSION } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { renderJson } from '../tool-output.js'
import { WAKE_STORE } from '../wake-queue/store.js'
import { APPROVAL_CARD, ASK_LOG, OWN_PERMISSION as P } from './constants.js'
import { maskedTexts } from './mask.js'
import { approvalQuestionOf, isRecord, nonBlank } from './question-shape.js'

/** Who a request waits for. */
const WAITS = Object.freeze({ manager: 'manager', owner: 'owner' })
const NO_REASON = 'reason-required'
const refusal = (code) => ({ ok: false, code, message: P.text.refusal[code] })
const plain = (parts) => parts.map((part) => part.masked ? P.masked : part.text).join('')

/** The arguments of tool call `callId` as the session's log holds them, or undefined when it cannot tell. */
function argumentsOf(session, callId, toolName) {
  if (callId === undefined) return undefined
  for (const event of session.snapshotEvents().toReversed()) {
    if (event.type !== HOST.assistantMessage) continue
    const [block, ...same] = (event.data?.message?.content ?? []).filter((entry) => entry.type === P.toolCall && entry.id === callId)
    if (block === undefined) continue
    // A model server may repeat an id within one message: which of the calls asks cannot be told then, so none is shown.
    if (same.length > 0 || block.name !== toolName) return undefined
    try {
      const value = typeof block.arguments === 'string' ? JSON.parse(block.arguments) : block.arguments
      return isRecord(value) && JSON.stringify(value).length <= P.callChars ? value : undefined
    } catch { return undefined }
  }
  return undefined
}

/** What a card shows of the request (approval-requests.js `assessment`), and the session's reason: both masked. */
function factsOf(req, mode) {
  const { mode: requestedMode, place = '', why = req.reason ?? '' } = P.escalation.exec(req.reason ?? '')?.groups ?? {}
  const args = argumentsOf(req.agent.session, req.callId, req.toolName)
  const given = Object.entries(args ?? {}).filter(([name]) => !P.said.includes(name)).map(([name, value]) => ({ name, text: typeof value === 'string' ? value : JSON.stringify(value) }))
  const [told, ...shown] = maskedTexts(req.toolName, [{ name: P.why, text: why }, ...given])
  const fields = shown.map(({ name, parts }) => ({ name, parts: parts.map((part) => (part.masked ? { mark: APPROVAL_CARD.masked } : part)) }))
  const hides = fields.some(({ parts }) => parts.some(({ mark }) => mark === APPROVAL_CARD.masked))
  const blocked = args === undefined ? 'incomplete' : hides ? 'hidden' : undefined
  const cwd = req.agent.session.header?.cwd
  return {
    why: plain(told.parts).slice(0, P.whyChars),
    assessment: {
      risk: APPROVAL.risk.high, labels: [requestedMode === P.fullAccess ? P.label.full : P.label.unknown], mode,
      ...(requestedMode === undefined ? {} : { requestedMode }), ...(nonBlank(cwd) ? { workdir: cwd + place } : {}), fields,
      ...(blocked === undefined ? {} : { blocked }),
    },
  }
}
const callText = ({ assessment: { fields, blocked } }) => (blocked === 'incomplete' ? '(its arguments cannot be read)'
  : JSON.stringify(Object.fromEntries(fields.map(({ name, parts }) => [name, plain(parts.map((part) => (part.mark ? { masked: true } : part)))]))).slice(0, P.wakeChars))

/**
 * @param {object} options
 * @param {string} options.mode the sandbox mode task sessions run in
 * @param {(taskId: string, sessionId: string) => boolean} options.isBound whether that Session is still the task's
 * @param {(taskId: string) => string|undefined} options.projectOf the task's Project now
 * @param {(projectId: string) => unknown} options.sessionOf that Project's Session id, or nothing before it has one
 * @param {(taskId: string) => string} options.titleOf the task's title
 * @param {(projectId: string) => boolean} options.reachable whether that Project's managing session takes wakes now; may throw
 * @param {(projectId: string, input: object, taskId: string) => Promise<void>} options.enqueueForProject the managing session's lane
 * @param {(taskId: string, input: object) => Promise<void>} options.enqueueForTask the task session's lane
 * @param {{warn: Function}} [options.logger]
 */
export function createOwnPermissions({ mode, isBound, projectOf, sessionOf, titleOf, reachable, enqueueForProject, enqueueForTask, logger }) {
  /** Request id → `{id, taskId, waits, card, resolve}`: exactly the requests DSH waits for now. */
  const open = new Map()
  const listeners = new Set()
  const changed = () => { for (const fn of [...listeners]) fn() }
  const warn = (error) => logger?.warn(ASK_LOG.ownPermission, codeOf(error))
  /** Whose deck shows the task's card: its Project's, or main's (no Project named) while that Project has no Session. */
  const deckOf = (taskId) => {
    const projectId = projectOf(taskId)
    return nonBlank(projectId) && (projectId === PROJECT_SESSION.defaultProjectId || nonBlank(sessionOf(projectId))) ? projectId : PROJECT_SESSION.defaultProjectId
  }
  const wake = (key, summary, payloadRef) => ({ origin: WAKE_ORIGIN.taskPermission, source: P.source, key, wake: true, summary, payloadRef })

  /** Ends the request with DSH's `outcome`, once; whether it still waited. */
  function end(id, outcome) {
    const request = open.get(id)
    if (request === undefined) return false
    open.delete(id)
    request.resolve(outcome)
    if (request.waits === WAITS.owner) changed()
    return true
  }
  /** The owner decides from here on. */
  function sendUp(id) {
    const request = open.get(id)
    if (request?.waits !== WAITS.manager) return false
    request.waits = WAITS.owner
    changed()
    return true
  }
  /** Rejects it, the words on their way to the task session first, so its next step can read them with the refusal. */
  async function reject(request, who, words) {
    // Taken out at once: nothing else can decide it while the words are queued.
    open.delete(request.id)
    if (request.waits === WAITS.owner) changed()
    try {
      await enqueueForTask(request.taskId, wake(request.id + P.refusedKey, P.text.refused(who, request.toolName, words), { taskId: request.taskId }))
    } catch (error) { warn(error) }
    request.resolve(P.outcome.rejected)
  }

  async function tellManager({ id, taskId, toolName, facts }) {
    try {
      const projectId = projectOf(taskId)
      if (nonBlank(projectId) && reachable(projectId)) {
        const access = facts.assessment.requestedMode ?? P.label.unknown
        return await enqueueForProject(projectId, wake(id, P.text.asks({ id, taskId, title: titleOf(taskId), toolName, access, why: facts.why, call: callText(facts) }), { asked: id, taskId }), taskId)
      }
    } catch (error) { warn(error) }
    sendUp(id)
  }

  /** The approval waterfall of task `taskId`'s own Agent. */
  function ask(taskId, req, next) {
    if (!isBound(taskId, req.agent?.id)) return next()
    if (req.signal?.aborted) return P.outcome.cancelled
    const id = P.idPrefix + randomUUID()
    const facts = factsOf(req, mode)
    const { promise, resolve } = Promise.withResolvers()
    const binding = { targetId: P.source, endpointEpoch: id, sessionId: req.agent.id, requestId: id, toolName: req.toolName }
    const request = {
      id, taskId, toolName: req.toolName, facts, waits: WAITS.manager, resolve,
      card: { askedAt: Date.now(), question: approvalQuestionOf(binding), approval: { ...binding, target: P.shownAs, title: titleOf(taskId), at: Date.now(), assessment: facts.assessment, reason: facts.why } },
    }
    open.set(id, request)
    const onAbort = () => end(id, P.outcome.cancelled)
    req.signal?.addEventListener('abort', onAbort, { once: true })
    void tellManager(request)
    return promise.finally(() => req.signal?.removeEventListener('abort', onAbort))
  }

  /** The manager's answer; `projectId`: the Project the calling session manages now. */
  async function answer({ requestId, action, reason }, projectId) {
    const request = open.get(requestId)
    if (request?.waits !== WAITS.manager) return refusal(APPROVAL_CARD.unavailable.ended)
    if (projectId === undefined || projectOf(request.taskId) !== projectId) return refusal(MCP.refusal.forbidden)
    if (action === P.action.askOwner) sendUp(requestId)
    else if (nonBlank(reason)) await reject(request, P.text.refusedBy.manager, reason.trim())
    else return refusal(NO_REASON)
    return { ok: true }
  }

  return Object.freeze({
    /** A task session's setup: its own requests come here, before anything else DSH would ask (`prepend`). */
    hold: (agentCtx, { taskId }) => { agentCtx.on(P.event, (req, next) => ask(taskId, req, next), { prepend: true }) },
    /** A managing session's answer tool; `projectFor(exec)`: the Project the caller manages, or undefined. */
    toolFor: (projectFor) => defineTool({
      name: P.tool, description: P.text.description,
      parameters: {
        requestId: { type: 'string', required: true, description: P.text.requestId },
        action: { type: 'string', required: true, enum: Object.values(P.action), description: P.text.action },
        reason: { type: 'string', description: P.text.reason },
      },
      output: { schema: { type: 'json' }, render: renderJson },
      execute: (args, exec) => answer(args, projectFor(exec)),
    }),
    /** A managing session's turn ended (driver `onTurnEnd`): what it read and left undecided is the owner's. */
    turnEnded({ admitted }) {
      for (const { origin, key } of admitted) if (origin === WAKE_ORIGIN.taskPermission) sendUp(key)
    },
    /** The wakes' source view: a request is told only while its manager may decide it. */
    wakeSource: Object.freeze({
      origin: WAKE_ORIGIN.taskPermission,
      isCurrent: ({ payloadRef: { asked } }) => asked === undefined || open.get(asked)?.waits === WAITS.manager,
      settle({ payloadRef: { asked } }, outcome) { if (asked !== undefined && outcome !== WAKE_STORE.outcome.admitted) sendUp(asked) },
    }),
    /** The owner's cards, as a provider of the waiting deck. */
    cards: Object.freeze({
      list: () => [],
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      questions: Object.freeze({
        // `direct`: the answer goes to `onAnswer` at once; the task session is inside the call and could not read it.
        list: () => [...open.values()].filter(({ waits }) => waits === WAITS.owner)
          .map(({ id, taskId, card }) => ({ cardId: id, projectId: deckOf(taskId), direct: true, ...card })),
        /** Core took the answer by the approval card's rules (questions.js `answer`): a click and a call shown whole for an allow, words for a rejection. */
        async onAnswer({ cardId, selected, custom }) {
          const request = open.get(cardId)
          if (request?.waits !== WAITS.owner) return
          if (selected.length === 1 && selected[0] === APPROVAL_CARD.allow) end(cardId, P.outcome.allowed)
          else await reject(request, P.text.refusedBy.owner, custom ?? '')
        },
      }),
    }),
    /** Core stops: DSH's calls end as cancelled. */
    close() { for (const id of [...open.keys()]) end(id, P.outcome.cancelled) },
  })
}
