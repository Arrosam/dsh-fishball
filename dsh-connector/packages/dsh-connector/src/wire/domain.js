/**
 * C-TOOLS' `domain` port (mcp/tools/index.js) bound to this DSH (tasks C-WIRE, C-WIRE-2): the
 * session port, the permission broker, the question router, the prompts already showing, the
 * standing grants and the managed sessions' `message_agent`, all over the V3 state. K1c
 * `ManagedState` is the only owner of who manages a session.
 *
 * - `sessions.read` returns K1's neutral roles (READ_ROLE, requirements 1.41 Q-G8 = B): a message
 *   the connector delivered (`senderSessionId` = DOMAIN.senderId) reads `principal`, whichever
 *   principal sent it.
 * - Every end of management (release, Take back, revocation) retires the session's offers in
 *   routing, which reports them (`onLeft`): each waiting call goes to the user in its session. A
 *   session nobody manages any more has its grants ended (§5e), on every managed-state change.
 */
import { READ_ROLE, REFUSAL, TOOL, TOOLS, parseOfferId } from '../../mcp-schema/index.js'
import { SESSION_INFO } from '../constants.js'
import { openGrantStore, createGrants } from '../domain/grants.js'
import { createPermissions } from '../domain/permissions.js'
import { SESSIONS_SERVICE, createDelegates } from '../delegates/index.js'
import { createPromptGate } from '../domain/prompt-gate.js'
import { createPrompts } from '../domain/prompts.js'
import { createQuestions } from '../domain/questions.js'
import { placeOf } from '../domain/folder.js'
import { createDiscovery } from '../domain/discovery.js'
import { createSessionPort } from '../domain/session-port.js'
import { createSessionTools } from '../domain/session-tools.js'
import { createWording } from '../domain/wording.js'
import { rootSessionOf, storedRootOf, titleOf } from '../session-info.js'
import { DOMAIN } from './constants.js'
import { RESULT_FIELD } from '../contrib/constants.js'
import { LOG } from '../domain/constants.js'
import { RefusalError, diagnosticOf } from '../errors.js'
import { argumentsRefusal } from '../schema-value/refusal.js'
import { payloadRefusal } from '../mcp/tools/payload-rules.js'
import { refusalMessage, startFolderAdvice, startManaged } from '../mcp/tools/start.js'
import { EMPTY_ARRAYS } from '../mcp/tools/constants.js'

/** The port's role words → K1 READ_ROLE: only the connector's own sender is renamed. */
const ROLE_OF = Object.freeze({ [SESSION_INFO.roles.fishball]: READ_ROLE.principal })
/** A read message in K1's words: its role, and its author where the port wrote the role there. */
function neutral(message) {
  const role = ROLE_OF[message.role] ?? message.role
  return { ...message, role, author: message.author === message.role ? role : message.author }
}

const refused = (code, message) => Object.freeze(message === undefined ? { ok: false, code } : { ok: false, code, message })

const START_TOOL = TOOLS.find((definition) => definition.name === TOOL.sessionStart)
/** session_start's K1 input schema: what `dshConnectorSessions.start` takes as `args` (frozen). */
const START_INPUT = START_TOOL.inputSchema
/**
 * session_start's K1 success branch without `ok`: the data schema of a plugin tool that answers
 * what session_start answers (a shadow of it, docs/design/override-name-shadowing ARCH §4.5). C-EXT
 * adds `ok` itself and refuses a data schema that declares it.
 */
const START_OUTPUT = (() => {
  const success = START_TOOL.outputSchema.oneOf.find((branch) => branch.properties[RESULT_FIELD.ok].const === true)
  const notOk = (key) => key !== RESULT_FIELD.ok
  return Object.freeze({
    ...success,
    properties: Object.freeze(Object.fromEntries(Object.entries(success.properties).filter(([key]) => notOk(key)))),
    required: Object.freeze(success.required.filter(notOk)),
  })
})()

/**
 * @param ctx - the connector row's context
 * @param deps.storageDomain - `{defineDomain, domainTable}` of the running SDK
 * @param deps.readLimits - the connector's live limits (src/config.js)
 * @param deps.routing - the routing composition
 * @param deps.stoppedByManager - the session source's mark for a stop the port makes for the manager
 * @param deps.logger - the row's logger
 * @returns `{sessions, interactions, attachments, models, workspaces, presets, provide(ctx), close}`: `provide` serves `dshConnectorSessions`
 */
export async function createSessionDomain(ctx, { storageDomain, readLimits, routing, stoppedByManager, logger }) {
  const now = Date.now
  const warn = (error) => logger.warn(LOG.format, LOG.grantWriteFailed, diagnosticOf(error))
  const managerOf = (sessionId) => routing.managed.managerOf(sessionId)
  const titleOfSession = (sessionId) => titleOf(ctx, sessionId)
  const port = createSessionPort(ctx, { senderId: DOMAIN.senderId, readLimits, now, stoppedByManager })
  // Every part is closed in reverse as soon as it exists, so a step that throws leaves nothing
  // open: no storage domain, and no listener routing into closed modules (as openV3's closers).
  const closers = []
  const close = async () => {
    for (const closeOne of closers.splice(0).reverse()) {
      try { await closeOne() } catch (error) { logger.warn(LOG.format, LOG.closeFailed, diagnosticOf(error)) }
    }
  }
  try {
    return await assemble()
  } catch (error) {
    await close()
    throw error
  }

  async function assemble() {
    const grantStore = await openGrantStore(ctx, storageDomain)
    closers.push(() => grantStore.close())
    const grants = createGrants({ table: grantStore.table, managerOf, now, logger })
    closers.push(() => grants.stop())
    const wording = createWording(ctx, logger)
    closers.push(() => wording.close())
    const gate = createPromptGate(ctx, now)
    const delegates = createDelegates({ logger })
    closers.push(() => delegates.close())
    const permissions = createPermissions(ctx, { routing, managerOf, grants, delegates, gate, wording, titleOf: titleOfSession, readLimits, now, logger })
    closers.push(() => permissions.close())
    // An ended question's late answer reaches its session as the connector's own message (questions.js).
    const deliver = (sessionId, message) => port.message({ sessionId, message })
    const questions = createQuestions(ctx, { routing, managerOf, deliver, titleOf: titleOfSession, now, logger })
    closers.push(() => questions.close())
    const prompts = createPrompts({ gate, wording, titleOf: titleOfSession, logger })
    const tools = createSessionTools(ctx, { routing, managed: routing.managed, readLimits, logger })
    closers.push(() => tools.close())

    let sweepQueued = false
    let closing = false
    closers.push(() => { closing = true })
    const disposers = [
      routing.onLeft((offers) => {
        for (const { offerId } of offers) {
          const requestId = parseOfferId(offerId)?.requestId
          if (!permissions.toUser(requestId)) questions.toUser(requestId)
        }
      }),
      // Every management change ends the grants their principal no longer covers (X-08). The sweep
      // runs on the managed chain after the change's own step (review F05): a succession, or its
      // undo, has then moved both the managers and the grant owners, so it never sees one half
      // moved and ends a grant the step is about to give back. Changes queued while a sweep waits
      // share it.
      routing.managed.onChange(() => {
        if (sweepQueued || closing) return
        sweepQueued = true
        // A sweep queued before close finds the grants table closed: skipped, not a logged failure.
        routing.afterChanges(() => { sweepQueued = false; return closing ? undefined : grants.endUnmanaged() }).catch(warn)
      }),
      // Awaited by the succession, which undoes it when a later step fails (R-HOST-09).
      routing.onSucceeded((from, to) => grants.moveOwner(from, to)),
    ]
    closers.push(() => { for (const dispose of disposers.splice(0)) dispose?.() })
    await grants.reconcile()

    const sessions = Object.freeze({
      rootOf: (sessionId) => rootSessionOf(ctx, sessionId),
      storedRootOf: (sessionId) => storedRootOf(ctx, sessionId),
      describe: (sessionId) => port.describe(sessionId),
      async start(args, { onCreated }) {
        const target = await placeOf(ctx, args.folder)
        return port.start({
          target, title: args.title, message: args.message, attachments: args.attachments,
          ...(args.model === undefined ? {} : { model: args.model }),
          ...(args.reasoningEffort === undefined ? {} : { reasoningEffort: args.reasoningEffort }),
          ...(args.preset === undefined ? {} : { preset: args.preset }),
          onCreated,
        })
      },
      message: ({ sessionId, message, attachments, admit }) => port.message({ sessionId, message, attachments, admit }),
      redirect: ({ sessionId, message, attachments, admit }) => port.redirect({ sessionId, message, attachments, admit }),
      stop: (input) => port.stop({ ...input, byManager: true }),
      async read(input) {
        const read = await port.read(input)
        return { messages: read.messages.map(neutral), truncated: read.truncated }
      },
    })

    const interactions = Object.freeze({
      liveOffers: (sessionId) => routing.liveOffers(sessionId),
      answerApproval: ({ approvalId, answer, principalKey }) => permissions.answer({ approvalId, answer, principalKey }),
      answerQuestion: (answer) => questions.answer(answer),
      listPrompts: () => prompts.list(),
      answerPrompt: (answer) => prompts.answer(answer),
      listGrants: async () => grants.list(),
      // A failed durable delete rejects (dispatch answers `operation-failed`, review F01).
      async revokeGrant({ grantId, principalKey }) {
        const code = await grants.revoke(grantId, principalKey)
        return code === undefined ? Object.freeze({ ok: true }) : refused(code)
      },
    })

    const attachments = Object.freeze({
      put: (args) => port.attachment.put(args),
      read: (args) => port.attachment.read(args),
    })

    /**
     * `dshConnectorSessions` (host-services/sessions.d.ts): what a main-DSH plugin needs to act for a
     * session's manager. `stop` is the Stop button (the turn ends, messages still reach the session),
     * with the plugin's `reason` recorded as the turn's cause when given;
     * `read` is `session_read`'s bounded read, neutral roles included. `start` is `session_start`
     * for a principal a plugin acts for (start.js): the same checks (K1 schema, payload rules), the
     * same start, and the plugin's `afterManaged` runs once the session is managed and before its
     * first message (the user, 2026-11-21: Watchdog briefs a session as it is created). A refused
     * argument set answers `message` naming each field, as the `session_start` tool does.
     */
    async function start({ principalKey, args, afterManaged }) {
      // The tool's folder advice too, so a stand-in for session_start refuses in its words (ARCH §3.3).
      const argumentRefusal = argumentsRefusal(START_INPUT, args, { rule: (checked) => payloadRefusal(TOOL.sessionStart, checked, now()), invalidCode: REFUSAL.invalidArguments, advice: startFolderAdvice, emptyArrays: EMPTY_ARRAYS })
      if (argumentRefusal !== undefined) return refused(argumentRefusal.code, argumentRefusal.message)
      try {
        // manageWorkNow: the native start's work assignment (routing/index.js), so checkTurn holds.
        return Object.freeze(await startManaged({ sessions, managed: routing.managed, logger, manage: routing.manageWorkNow }, args, principalKey, afterManaged))
      } catch (error) {
        if (error instanceof RefusalError) return refused(error.code, refusalMessage(error))
        logger.warn(LOG.format, LOG.pluginStartFailed, diagnosticOf(error))
        return refused(REFUSAL.operationFailed)
      }
    }
    const service = Object.freeze({
      apiVersion: SESSIONS_SERVICE.apiVersion,
      delegates: Object.freeze({ register: (definition) => delegates.register(definition) }),
      rootOf: (sessionId) => rootSessionOf(ctx, sessionId),
      managerOf: (sessionId) => managerOf(rootSessionOf(ctx, sessionId)),
      read: ({ sessionId, maxMessages, maxBytes }) => sessions.read({ sessionId, maxMessages, maxBytes }),
      stop: async ({ sessionId, reason }) => { await port.stop({ sessionId, reason }) },
      startInput: START_INPUT,
      startOutput: START_OUTPUT,
      // The built-in's own text, so a shadow extends it without a second copy that could drift.
      startDescription: START_TOOL.description,
      start,
    })
    const provide = (target) => target.effect(() => target.provide(SESSIONS_SERVICE.name, service), SESSIONS_SERVICE.label)

    const { models, workspaces, presets } = createDiscovery(ctx)
    return Object.freeze({ sessions, interactions, attachments, models, workspaces, presets, provide, close })
  }
}
