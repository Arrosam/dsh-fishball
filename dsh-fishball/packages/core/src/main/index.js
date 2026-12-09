/**
 * fishball-core's main row (task F-WIRE; design §5a.1, §6.3, §6.3a, §6.4; R-FB-02…14; K3
 * `contracts/index.d.ts`, K3a `link.d.ts`, `connect.d.ts`, `ui.d.ts`; MULTI-1 `targets.d.ts`). It
 * composes every core module once per row life and provides `fishballInstance` (apiVersion 2) and
 * `fishballStatus`; it replaced the V2 child app and its loopback server (src/slim/, deleted: V2 was
 * never deployed, the user's rule 2026-11-16). The same row runs in a standalone DSH and in a hosted
 * child: nothing here needs the instance, its `nativeRuntime` or any wire channel.
 *
 * Composition, in order:
 * 1. the durable tables (identity records, acceptance ledger, question cards, target records and
 *    tool bindings), each closed with the row;
 * 2. the one manager session (src/manager/), before anything that reads its model;
 * 3. the interception service (F-INTERCEPT) and Fishball's own question cards, once for every target;
 * 4. the target collection (src/targets/, MULTI-1): one link with its credentials, Connect, pairing,
 *    façade and poll pipeline per target epoch (PLAN-MULTI D01), the web callback (Q-A3 B) shared
 *    by state; and status (F-STATUS) over it;
 * 5. the manager-scope contributions: every target's façade tools (namespaced, PLAN-MULTI §4.4), the
 *    reminder tools, message_user, the question tools, the private Skills and the turn-end reminder
 *    of undecided managed-session requests (manager/pending-requests.js), registered through X2 so
 *    they reach only the manager;
 * 6. the routes (the target routes, the web callback, the question cards, the Quick access URL Test); the
 *    session route is its own row.
 *
 * Start order (K3 events.d.ts, F-ASKCARD): each link starts at once; `events.recover()` runs once at
 * app ready, when the plugins of this DSH have registered, and polled pages wait for it before any
 * intake. A change of the client metadata URL or `identity.id` reconnects every link;
 * a change of `identity.name` asks every pairing to send it (R-NAME-03); a change of the instance's
 * target reconnects the parent; a change of `model` is applied to the live manager; a change of the
 * quick access URL is offered to every target, the parent included (targets/offer.js).
 */
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { SEAM_PAGE_STREAM, SEAM_TARGETS, UI_SEAM } from 'fishball-shared/ui-seam'
import { QUESTION_CARD } from '../asks/constants.js'
import { createQuestionCards, openQuestionCards } from '../asks/questions.js'
import { createAskNotices } from '../asks/notices.js'
import { createWaitingRows } from '../asks/waiting.js'
import { registerAskRoutes } from '../asks/routes.js'
import { HIGH_RISK, createHighRiskGate } from '../asks/high-risk.js'
import { LOG as BRIDGE_LOG } from '../bridge/constants.js'
// The Fishball branch's content of one event, the same for every target's.
import { presentEvent as presentOf } from '../bridge/index.js'
import { codeOf } from '../events/diagnostics.js'
import { LOG as EVENTS_LOG } from '../events/constants.js'
import { createEvents, openLedger } from '../events/index.js'
import { acceptId, openRecords } from '../identity/index.js'
import { createWebCallback } from '../link/web-callback.js'
import { hasManagerMailGuard } from '../manager/mail-guard.js'
import { registerMessageTools } from '../manager/message-user.js'
import { createReminders } from '../manager/reminders.js'
import { createManagerService } from '../manager/service.js'
import { createManagerSession } from '../manager/session.js'
import { HISTORY } from '../history/constants.js'
import { createHistory } from '../history/index.js'
import { thresholdBytes } from '../history/config.js'
import { watchPendingRequests } from '../manager/pending-requests.js'
import { attachPrivateSkills } from '../manager/skills.js'
import { createPageStream } from '../page/stream.js'
import { STATUS_MODEL, createStatus } from '../status/index.js'
import { TARGET_LOG } from '../targets/constants.js'
import { createTargets } from '../targets/index.js'
import { registerTargetRoutes } from '../targets/routes.js'
import { openTargets } from '../targets/store.js'
import { EXPOSURE } from '../exposure/constants.js'
import { registerExposureRoutes } from '../exposure/routes.js'
import { Config, valueAt } from './config.js'
import { openGeneratedId, saveGeneratedId } from './identity.js'
import { MAIN } from './constants.js'

export const name = MAIN.name
export const inject = MAIN.inject
export { Config }

const storageDomain = Object.freeze({ defineDomain, domainTable })

/**
 * The row's storage handles, closed with the row. The closer is registered before the first open,
 * so a failed open, or a row disposed while an open is awaited, still closes every handle that did
 * open: dsh-storage-domain keeps an open domain's name reserved, and a leaked one would refuse the
 * next apply of this row (`already-open`) until the process restarts.
 */
function ownedHandles(ctx, drainTargets) {
  const handles = []
  let closed = false
  const close = (handle) => handle.close().catch(() => {})
  // Cordis runs independent disposers concurrently. Keep these tables open until target writes finish.
  ctx.effect(() => async () => {
    closed = true
    try { await drainTargets() } finally { await Promise.all(handles.splice(0).map(close)) }
  })
  /** Opens one handle (`open(ctx, storageDomain)` → `{close, …}`) and owns it. */
  return async (open) => {
    const handle = await open(ctx, storageDomain)
    if (closed) close(handle)
    else handles.push(handle)
    return handle
  }
}

export async function apply(ctx, config) {
  const logger = ctx.logger(MAIN.logger)
  const warn = (what) => (error) => logger.warn(MAIN.text.failed, what, codeOf(error))
  const setting = (key) => valueAt(config, MAIN.setting[key])
  /** A group of settings (`MAIN.setting[key]` maps field → path), read live: a save applies at the next read. */
  const settings = (key) => Object.fromEntries(Object.entries(MAIN.setting[key]).map(([field, path]) => [field, valueAt(config, path)]))

  // 1. tables, and the generated id (identity.js)
  let targets, questions
  const own = ownedHandles(ctx, () => Promise.all([targets?.close(), questions?.close()]))
  const [{ table: records }, { table: ledger }, { table: questionTable }, targetTables, generated] = await Promise.all([
    own(openRecords), own(openLedger), own(openQuestionCards), own(openTargets), own(openGeneratedId),
  ])
  const clientId = idInForce(() => setting('id'), generated.id, logger)

  // 2. The manager service and its one session (before the façades: their image gate reads the model).
  const service = createManagerService(ctx, { hasMailGuard: hasManagerMailGuard, journal: () => settings('noticeJournal') })
  const session = createManagerSession(ctx, {
    setup: service.setup, published: service.published, prepareMailWake: service.prepareMailWake, model: () => setting('model'), ptc: () => setting('ptc'),
  })
  service.bind(session)
  await service.start()
  ctx.effect(() => () => { service.close(); session.close() })

  // 3–4. interception and the question cards (once), over the target collection's ports (bound below).
  // Intake waits for the ledger's recovery (K3 events.d.ts: recover() before intake), which runs at
  // app ready; polls that arrive earlier queue behind it, unacked.
  const recovery = Promise.withResolvers()
  const ports = Object.freeze({
    live: (source) => targets?.live(source) === true,
    ack: (receipts, source) => targets.ack(receipts, source),
    isCurrentWorkTurn: (...args) => targets?.isCurrentWorkTurn(...args),
    callTool: (source, toolName, args) => targets.callTool(source, toolName, args),
  })
  const bridgeOptions = Object.freeze({
    logger: ctx.logger(BRIDGE_LOG.name),
    attachments: () => ctx.get(MAIN.attachments),
    imagesSupported: async () => {
      const selection = session.currentModel()
      if (selection === undefined) return true
      const info = await ctx.llm.resolveModelInfo(selection.provider, selection.model).catch(() => undefined)
      return info?.inputModalities === undefined || info.inputModalities.includes(MAIN.imageModality)
    },
    // SEC-M1: read at each (re)registration of a target's tools (volatile fields).
    // An absent or invalid value reads as its default in the bridge (limitsOf), so the bound never lifts.
    toolText: () => settings('toolText'),
    // Fishball's high-risk approval gate on every target's approval_answer (asks/high-risk.js).
    guard: createHighRiskGate({
      enabled: () => setting('highRiskNeedsUser') ?? HIGH_RISK.default,
      useApproval: (ref, request, give) => questions.useApproval(ref, request, give),
    }),
  })
  questions = createQuestionCards({
    table: questionTable, ownsSession: session.ownsSession,
    resolveAgent: (id) => session.resolveAgent(id, () => undefined),
    flush: (log) => ctx.get(QUESTION_CARD.services.sessions).flush(log),
    watchSession: (fn) => ctx.on(QUESTION_CARD.event.session, fn), logger,
    waiting: () => waiting, managerSessionId: session.sessionId,
  })
  // New question rows get one Fishball notice (asks/notices.js). `targets` is bound below; a notice
  // before then has no target to go to.
  const notices = createAskNotices({
    feed: questions, logger,
    targets: {
      list: () => targets?.service.list(),
      callTool: (source, operation, args) => targets.targetBound.bridge(MAIN.setupId.questions, [operation], source).call(operation, args),
    },
  })
  ctx.effect(() => () => notices.close())
  const waiting = createWaitingRows(notices)
  ctx.effect(() => waiting.onChange(questions.providerChanged))
  const events = createEvents({
    table: ledger,
    link: ports,
    fishball: { activate: () => session.activate(), present: (event) => presentOf(event) },
    logger: ctx.logger(EVENTS_LOG.name),
    // Read at each event (volatile fields), so a save applies to the next one (WAKE).
    batching: () => settings('wake'),
  })
  ctx.effect(() => () => events.close())
  // The page's one live connection (SEAM_PAGE_STREAM), before the targets: their running sessions
  // poll only while a page watches it (targets/sessions.js).
  const page = createPageStream(ctx, logger)
  ctx.effect(() => () => page.dispose())
  targets = createTargets(ctx, {
    tables: targetTables, identityRecords: records, events, recovered: recovery.promise, bridgeOptions, watch: page,
    settings: { clientId, clientMetadataUrl: () => setting('metadataUrl'), name: () => setting('name'), quickAccessUrl: () => setting('quickAccessUrl') },
    logger: ctx.logger(TARGET_LOG.name),
  })
  // 5. Contributions. Each is one X2 registration: only the manager's scope receives it.
  const reminders = createReminders(ctx, { resolveAgent: (id, next) => session.resolveAgent(id, next) })
  ctx.effect(() => () => reminders.close())
  // A tool registered through the agent's own `tools` goes with the X2 fiber (dsh-tools traces the
  // caller); every target's façade re-registers on its `tools/list`, so the mount's disposer is an
  // effect of that fiber.
  ctx.effect(() => service.manager.registerSetup(MAIN.setupId.bridge, (agentCtx) => { agentCtx.effect(() => targets.mount(agentCtx.tools)) }))
  ctx.effect(() => service.manager.registerSetup(MAIN.setupId.reminders, (agentCtx) => { reminders.registerTools(agentCtx.tools) }))
  ctx.effect(() => service.manager.registerSetup(MAIN.setupId.message, (agentCtx) => { registerMessageTools(agentCtx.tools) }))
  ctx.effect(() => service.manager.registerSetup(MAIN.setupId.questions, (agentCtx, live) => {
    agentCtx.tools.register(questions.toolFor(live.id))
    agentCtx.tools.register(questions.withdrawToolFor(live.id))
  }))
  ctx.effect(() => attachPrivateSkills(ctx, service.manager))
  // Undecided managed-session requests at a turn end: one reminder to Fishball, never the user. It
  // names each target's callable answer tool, and leaves out requests an open card asks about.
  ctx.effect(() => service.manager.registerSetup(MAIN.setupId.pendingRequests, (agentCtx, live) => {
    watchPendingRequests({
      agentCtx, agent: live, cards: () => questions.list(), notify: service.manager.notify, logger,
      targets: { list: () => targets?.service.list(), callTool: ports.callTool, toolName: (source, rawName) => targets?.toolName(source, rawName) },
    })
  }))

  // History trim (src/history/, ARCHITECTURE.md §2.7): every holder of the manager's id is a rebind
  // participant, in HISTORY.rebind.participant order. Its recovery runs before the record is read, so
  // no manager is activated over a half-finished rotation, whether trim is enabled or not.
  const history = createHistory(ctx, {
    session: session.historyPort(),
    participants: [...service.participants, reminders.participant, questions.participant],
    // HISTORY-SIZE: read at each attempt, so a save applies from the next compaction on.
    thresholdBytes: () => thresholdBytes(settings('historyTrim')),
    logger: ctx.logger(HISTORY.logger),
  })
  ctx.effect(() => () => { void history.close() })
  ctx.effect(() => service.manager.registerSetup(MAIN.setupId.history, (agentCtx, live) => {
    agentCtx.on(HISTORY.event.sessionEvent, (subject, event) => { if (subject === live.session) history.observe(live, event) })
  }))
  // §2.3: at safe activation the durable log is scanned for a boundary a crash or restart missed (app
  // ready alone finds no live manager when the page or a notice activates it later).
  ctx.effect(() => session.onChange((id) => { if (id !== undefined) history.notice() }))

  // Install the native resume hook as soon as its contributions are registered. Waiting for
  // target convergence first could allow a native resume to run without the mail guard.
  await session.start({ recover: history.recover })
  // Before app ready, converge the parent's epoch so the hosted attach cannot probe a record
  // core is about to retire (the instance waits for childReadiness).
  await targets.settled()
  const status = createStatus(ctx, { targets: targets.service, brand: () => setting('brandStyle') })

  // 6. routes. Without DSH's web listener there is no web callback; Connect then uses the loopback one.
  const webServer = ctx.get(MAIN.webServer)
  const webCallback = webServer === undefined ? undefined : createWebCallback({ webServer })
  if (webCallback !== undefined) ctx.effect(() => () => webCallback.dispose())
  ctx.effect(() => registerTargetRoutes(ctx, targets, { callbackFor: (request) => webCallback?.callbackFor(request) }))
  ctx.effect(() => registerExposureRoutes(ctx, { clientModules: () => ctx.get(EXPOSURE.probe.clientModules) }))
  const frame = () => {
    const rows = waiting.list()
    return { managerSessionId: session.sessionId() ?? null, cards: questions.list(), ...(rows.length > 0 ? { rows } : {}) }
  }
  const onChange = (fn) => {
    const offCards = questions.onChange(fn)
    const offManager = session.onChange(() => fn())
    return () => { offCards(); offManager() }
  }
  ctx.effect(() => registerAskRoutes(ctx, { service: questions, frame, onChange }))
  ctx.effect(() => page.register(SEAM_PAGE_STREAM.topic.asks, { frame, onChange }))

  // The two services (K3 index.d.ts, MULTI-0 apiVersion 2; F-STATUS).
  ctx.provide(MAIN.service, Object.freeze({
    apiVersion: MAIN.apiVersion,
    manager: service.manager,
    events: events.service,
    waiting: Object.freeze({ register: waiting.register }),
    bridge: targets.targetBound.bridge,
    attention: targets.targetBound.attention,
    // Additive in apiVersion 2: the page stream's topic registry (SEAM_PAGE_STREAM.member).
    [SEAM_PAGE_STREAM.member]: Object.freeze({ register: page.register }),
    [UI_SEAM.member]: Object.freeze({
      managerSessionId: () => session.sessionId(),
      [SEAM_TARGETS.member]: targets.service,
    }),
  }))
  ctx.provide(STATUS_MODEL.serviceName, status)

  followSettings(ctx, { targets, session, setting, clientId, warn })

  const ready = () => {
    service.markReady()
    // recover() never rejects (its failure is logged and its barrier settles), so intake always opens.
    // After the parent follows the instance (review m13): its open records are re-offered only
    // while its epoch is live, so recovery must not run before its runtime exists.
    void targets.settled().then(() => events.recover()).catch(warn(MAIN.text.recover)).finally(() => recovery.resolve())
    void service.resumePending().catch(warn(MAIN.text.resume))
    void questions.recover((id) => ctx.get(QUESTION_CARD.services.agents)?.get(id)).catch(warn(MAIN.text.questionRecovery))
    // A started rotation continues (and a missed boundary is found) once the plugins are ready.
    void history.resume().catch(warn(MAIN.text.history))
    // The settings page shows the id in force: an empty `identity.id` gets the generated one (identity.js).
    void saveGeneratedId(ctx, () => setting('id'), generated.id).catch(warn(MAIN.text.saveId))
  }
  // Every DSH launcher provides appReady (both SDKs); a bare Cordis host has no ready moment, so it
  // recovers at once.
  const appReady = ctx.get(STATUS_MODEL.services.appReady)
  if (typeof appReady?.onReady === 'function') ctx.effect(() => appReady.onReady(ready))
  else ready()
}

/**
 * The `identity.id` in force (R-ID-02, R-ID-10; R-FIX F09). The user's id wins whenever it holds a
 * value; a blank setting is no value, so the generated id applies. DSH saves a volatile setting
 * without asking the row (its settings service checks only that the path is volatile), so the save
 * rule `acceptId` runs here, on every read: an invalid value is never used or sent, the id in force
 * stays the last valid one (the generated id at first), and the refusal is logged once per value,
 * by its code only.
 * @returns {() => string} the id to connect and pair with
 */
function idInForce(read, generated, logger) {
  let previous = generated
  let refused
  return () => {
    const next = read() || generated
    const accepted = acceptId(next, previous)
    if (accepted.ok) { previous = accepted.id; refused = undefined }
    else if (refused !== next) { refused = next; logger.warn(MAIN.text.failed, MAIN.text.id, accepted.code) }
    return accepted.id
  }
}

/**
 * Follows the settings the links and the manager read (the module header): the row's own volatile
 * fields through DSH's loader event, the instance's child settings through the settings document
 * event. Each change is compared with the last value seen, so an unrelated save changes nothing.
 */
function followSettings(ctx, { targets, session, setting, clientId, warn }) {
  // The effective id, so saving the generated one at the first start is no change.
  const snapshot = () => JSON.stringify([setting('metadataUrl'), clientId()])
  let linkKey = snapshot()
  let nameKey = JSON.stringify(setting('name'))
  let modelKey = JSON.stringify(setting('model'))
  const quickAccessChanged = changeOf(() => setting('quickAccessUrl'))
  const changed = () => {
    const nextLink = snapshot()
    const nextName = JSON.stringify(setting('name'))
    const link = nextLink !== linkKey
    const name = nextName !== nameKey
    linkKey = nextLink
    nameKey = nextName
    // The instance's target (the parent's URL) and its presence are read by the collection itself.
    targets.settingsChanged({ link, name, quickAccess: quickAccessChanged() })
    const nextModel = JSON.stringify(setting('model'))
    if (nextModel !== modelKey) { modelKey = nextModel; void session.applyModel().catch(warn(MAIN.text.model)) }
  }
  ctx.on(MAIN.event.volatileUpdate, changed)
  ctx.on(MAIN.event.settingsUpdated, changed)
}

/** `() => boolean`: whether `read()` differs from its value at the previous call (the first: at creation). */
function changeOf(read) {
  let last = read()
  return () => {
    const next = read()
    const changed = next !== last
    last = next
    return changed
  }
}
