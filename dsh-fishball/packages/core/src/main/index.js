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
 * 2. the durable wake queue, driver and one manager session, before anything that reads its model, and
 *    the board's task-session factory (S03) and Project-session factory/handoff (PS1), whose Sessions
 *    run the task or project role setups;
 * 3. the interception service (F-INTERCEPT) and Fishball's own question cards, once for every target;
 * 4. the target collection (src/targets/, MULTI-1): one link with its credentials, Connect, pairing,
 *    façade and poll pipeline per target epoch (PLAN-MULTI D01), the web callback (Q-A3 B) shared
 *    by state; and status (F-STATUS) over it;
 * 5. the manager-scope contributions: every target's façade tools (namespaced, PLAN-MULTI §4.4), the
 *    message_user tool, the question tools, the private Skills and the turn-end reminder
 *    of undecided managed-session requests (manager/pending-requests.js), registered through X2 so
 *    they reach only the manager; a task Session's own reminder of its workers' requests (W04) is
 *    registered through the task setup; Project Sessions get their own project-ledger contributions
 *    (persona, direct replies, message_user, Project cards, answer copies, lane turns);
 * 6. the routes (the target routes, the web callback, the question cards, the Quick access URL Test); the
 *    session route is its own row.
 *
 * Start order (K3 events.d.ts, F-ASKCARD): links start at once. At app ready, in this order:
 * queue.replayOutcomes(), events.importLegacy(migration), then
 * events.recover(). Their failure guarantees differ:
 * - recovery awaits both steps before connector recovery and intake. A rejection is logged
 *   and retried (`attempt`); failed projections remain pending;
 * - connector recovery (events.recover) is best effort: it logs its own failure and still resolves
 *   its barrier, leaving the records it did not reach for the next start (interception.js), so polled
 *   pages proceed to intake after it settled, not only after it succeeded.
 * Interceptors must be registered before events.recover() re-offers open records: a plugin registers
 * on attach, synchronously when this row publishes its instance, which precedes app ready; it must
 * not wait for its wake migration (fishball-taskboard's `boardQueue.open()` resolves only after this
 * recovery) to register. A change of the client metadata URL or `identity.id` reconnects every link;
 * a change of `identity.name` asks every pairing to send it (R-NAME-03); a change of the instance's
 * target reconnects the parent; a change of this DSH's default model (`agentDefaultModel`, which
 * main follows instead of keeping a model setting) is applied to the live manager and to every open
 * Project Session after its current turn (S07, manager/task-model.js); a change of the task-session
 * model (`taskModel`, or that default while it is unset) likewise to every open task Session; a change of the quick access
 * URL is offered to every target, the parent included (targets/offer.js), and so is each change of
 * main's self-drawn icon the board sets (`mainIcon`, main-icon/index.js).
 */
import path from 'node:path'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { SEAM_BRAND, SEAM_PAGE_STREAM, SEAM_TARGETS, UI_SEAM } from 'fishball-shared/ui-seam'
import { decodeWakeSource, WAKE_ORIGIN, WAKE_REFUSAL, WAKE_SOURCE } from 'fishball-shared/wake-source'
import { ASK_FRAME, OWN_PERMISSION, QUESTION_CARD, QUESTION_IMAGE } from '../asks/constants.js'
import { createApprovalRequests } from '../asks/approval-requests.js'
import { createOwnPermissions } from '../asks/own-permissions.js'
import { createQuestionCards, digest, openQuestionCards } from '../asks/questions.js'
import { isRecord, nonBlank } from '../asks/question-shape.js'
import { createAnswerCopies } from '../asks/answer-copies.js'
import { createAnswerAttachments } from '../asks/attachments.js'
import { createAskNotices } from '../asks/notices.js'
import { createWaitingRows } from '../asks/waiting.js'
import { TASK_CARDS, createTaskCardsMember } from '../asks/task-cards.js'
import { registerAskRoutes } from '../asks/routes.js'
import { HIGH_RISK, createHighRiskGate } from '../asks/high-risk.js'
import { LOG as BRIDGE_LOG } from '../bridge/constants.js'
// The Fishball branch's content of one event, the same for every target's.
import { presentEvent as presentOf } from '../bridge/index.js'
import { codeOf } from '../events/diagnostics.js'
import { HOST, LOG as EVENTS_LOG } from '../events/constants.js'
import { createEvents, messageIdOf, openLedger } from '../events/index.js'
import { sameDshIn } from '../targets/keys.js'
import { openStarts } from '../events/starts-store.js'
import { createStarts } from '../events/starts.js'
import { acceptId, openRecords } from '../identity/index.js'
import { createWebCallback } from '../link/web-callback.js'
import { isLegacyScheduleOccurrence } from '../manager/legacy-schedule.js'
import { isPluginNoticeFrom } from '../manager/notice-source.js'
import { registerMessageTools } from '../manager/message-user.js'
import { createManagerService } from '../manager/service.js'
import { createManagerSession } from '../manager/session.js'
import { applyProjectPersona, applyTaskPersona } from '../manager/persona.js'
import { installDirectReplies } from '../manager/direct-reply.js'
import { createCommitGate } from '../manager/commit-gate.js'
import { isTaskId } from '../manager/roles.js'
import { TASK_SESSION, createTaskSessionResumer, createTaskSessions } from '../manager/task-session.js'
import { createTaskHandoff } from '../manager/task-handoff.js'
import { TASK_BRIEF_GATE, createTaskBriefGate } from '../manager/task-brief-gate.js'
import { createProjectBriefGate, PROJECT_BRIEF_GATE } from '../manager/project-brief-gate.js'
import { createProjectSessions, createProjectSessionResumer } from '../manager/project-session.js'
import { createProjectHandoff } from '../manager/project-handoff.js'
import { createProjectSessionsMember } from '../manager/project-sessions-member.js'
import { createModelFollowers } from '../manager/task-model.js'
import { defaultModelOf, selectionOf } from '../model/selection.js'
import { TASK_SESSIONS, createTaskSessionsMember } from '../manager/task-sessions-member.js'
import { createChecks } from '../manager/check-session.js'
import { checkToolsOf, registerCheckToolRoutes } from '../settings/check-tools.js'
import { PENDING_REQUESTS, RequestScope, TaskRequestScope, watchPendingRequests } from '../manager/pending-requests.js'
import { attachPrivateSkills } from '../manager/skills.js'
import { createPageStream } from '../page/stream.js'
import { createMainIcon, MAIN_ICON } from '../main-icon/index.js'
import { STATUS_MODEL, createStatus } from '../status/index.js'
import { TARGET_SESSIONS, OFFER, TARGET_LOG } from '../targets/constants.js'
import { createTargets } from '../targets/index.js'
import { registerTargetRoutes } from '../targets/routes.js'
import { openTargets } from '../targets/store.js'
import { EXPOSURE } from '../exposure/constants.js'
import { registerExposureRoutes } from '../exposure/routes.js'
import { createTaskTools } from '../task-tools.js'
import { OWN_SCHEDULE } from '../schedule/constants.js'
import { openScheduleOwners } from '../schedule/store.js'
import { createOwnSchedules } from '../schedule/tools.js'
import { APPEARANCE } from '../settings/constants.js'
import { MCP, PROJECT_SESSION, PROJECT_SESSIONS, REASON, TASK_TOOL } from '../../contracts/constants.js'
import { connectorSourceView, createWakeDriver, restoredMessages, WAKE_DRIVER } from '../wake-queue/driver.js'
import { BOARD_QUEUE, createBoardQueue, createProjectTurns, createTaskTurns } from '../wake-queue/board.js'
import { createDirectChannels, DIRECT_CHANNELS } from '../wake-queue/channels.js'
import { createMigration } from '../wake-queue/migration.js'
import { NOTICES, observeProducers, NO_LEGACY_EVIDENCE, noticeRecord } from '../wake-queue/notices.js'
import { createWakeQueue } from '../wake-queue/queue.js'
import { createWakeRecipients } from '../wake-queue/recipients.js'
import { createTaskWakes } from '../wake-queue/task-wakes.js'
import { MAIN_TARGET, openWakeStore, projectTarget, taskTarget, WAKE_STORE, wakeRefusal } from '../wake-queue/store.js'
import { createTaskAdmission } from '../task-admission.js'
import { installTaskDeliveryGate } from '../task-delivery-gate.js'
import { Config, valueAt } from './config.js'
import { openGeneratedId, saveGeneratedId } from './identity.js'
import { MAIN } from './constants.js'

export const name = MAIN.name
export const inject = MAIN.inject
export { Config }

const storageDomain = Object.freeze({ defineDomain, domainTable })
/** `recipients.targetOfTask`'s refusals of a task without a readable binding (W04: no binding to keep reminding on). */
const BINDING_UNREAD = Object.freeze([WAKE_REFUSAL.invalid, WAKE_REFUSAL.unavailable])
const WAKE = Object.freeze({
  heartbeatView: 'fishball/heartbeat-view',
  persistence: 'sessionPersistence', read: 'read', recovery: 'recovering the wake queue', projection: 'applying a wake outcome',
})
/**
 * DSH's durable inbox splice (dsh-agent `agent/inbox/spliced`, `{target, start, removedCount, inserted,
 * outcome}`) as legacyEvidence replays it: its two inboxes and the outcome of an explicit removal.
 */
const INBOX_SPLICE = Object.freeze({ event: 'agent/inbox/spliced', target: Object.freeze({ turn: 'next-turn', step: 'next-step' }), canceled: 'canceled' })
/** C06: the high-risk gate's permission verdicts for a guarded answer call (`authorizeApproval`). */
const ANSWER_CALL = Object.freeze({
  allowed: Object.freeze({ ok: true }),
  forbidden: Object.freeze({ ok: false, code: MCP.refusal.forbidden }),
  /** Whose request it is cannot be told now (the board or a start in flight): not yet, rather than never. */
  unknown: Object.freeze({ ok: false, code: MCP.refusal.operationFailed }),
})

/**
 * Direct-reply presentations of live Project Agents, keyed by Agent (mirrors manager/session.js's
 * per-Agent cache): one presentation per Agent, so repeated role setups never run two reducers that
 * would write duplicate markers. The session route reads the cutover by live Agent id.
 */
const projectReplies = new WeakMap()

/**
 * Install or reuse one Project Agent's direct replies; resolves to its cutover boundary. The presentation's
 * listeners live in `agentCtx`: once that scope is disposed (row unload, Project release) or the install fails,
 * the entry is forgotten, so the next composition of the same Agent installs again and cold-reconciles from the
 * log-owned cutover instead of reusing a presentation whose reducer no longer runs.
 */
async function composeProjectDirectReplies(agentCtx, live, logger) {
  let presentation = projectReplies.get(live)
  if (presentation === undefined) {
    const installed = { ready: installDirectReplies(agentCtx, live, logger) }
    const forget = () => { if (projectReplies.get(live) === installed) projectReplies.delete(live) }
    projectReplies.set(live, installed)
    agentCtx.effect(() => forget)
    installed.ready.catch(forget)
    presentation = installed
  }
  const direct = await presentation.ready
  presentation.cutover = direct.cutover
  return direct
}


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
  observeProducers(ctx)
  const logger = ctx.logger(MAIN.logger)
  const warn = (what) => (error) => logger.warn(MAIN.text.failed, what, codeOf(error))
  const setting = (key) => valueAt(config, MAIN.setting[key])
  /** A group of settings (`MAIN.setting[key]` maps field → path), read live: a save applies at the next read. */
  const settings = (key) => Object.fromEntries(Object.entries(MAIN.setting[key]).map(([field, path]) => [field, valueAt(config, path)]))

  // 1. tables, and the generated id (identity.js)
  let targets, questions
  const own = ownedHandles(ctx, () => Promise.all([targets?.close(), questions?.close()]))
  const [{ table: records }, { table: ledger }, { table: questionTable }, targetTables, generated, scheduleOwners, startStore] = await Promise.all([
    own(openRecords), own(openLedger), own(openQuestionCards), own(openTargets), own(openGeneratedId), own(openScheduleOwners), own((opened, storage) => openStarts(opened, storage, (id) => logger.warn(MAIN.text.failed, MAIN.text.startRecord, id))),
  ])
  const clientId = idInForce(() => setting('id'), generated.id, logger)

  // 2. One queue per row, not per target or session. Its close owns the storage domain.
  const now = Date.now
  const journal = () => settings('noticeJournal')
  const queue = await own(async (ctx, storage) => createWakeQueue({
    store: await openWakeStore(ctx, storage), now, delaySeconds: () => settings('wake').quietWindowSeconds,
    retention: journal, warn: warn(WAKE.projection),
  }))
  const migration = createMigration({ queue, logger, legacyKey: (id) => service.legacyKey?.(id) })
  // Which step inputs are direct (native owner input, or a registered adapter's) is the registry's
  // decision (wake-queue/channels.js). `isDirectInput` is the driver's classification port.
  const channels = createDirectChannels(ctx)
  // Each destination's lane is activated by its own recipient: main by the manager session, a task never through
  // main (wake-queue/recipients.js). Task wakes are addressed through the board's port held in `taskPorts`.
  // Recipients need the driver, so the driver's activate reaches them by a forward reference: it is only called
  // after `driver.start()` (recovery, below), long after both exist.
  const wakeLog = ctx.logger(WAKE_DRIVER.log.name)
  // W03: a registered board port can tell the owners of work events that waited for it (events/delivery.js). The board
  // registers only through the published instance, after `events` below exists, so this never runs before it.
  // Q04: task lanes held while no port could answer their standing are checked again once one is registered.
  // C01: which task cards are current is read through the port, so the owner's card list changes with it.
  // C04: a task's admitted card answer whose report to the board waited for a port is replayed once one is registered.
  // PS1: a Project Session DSH opened before the port could name its Project is composed once a port can (composeRunningRoles).
  const taskPorts = taskPortHolder(() => {
    driver.recheck(); void events.republish(); questions.bindingsChanged(); questions.replayAnswers(); composeRunningRoles()
  }, () => questions.bindingsChanged())
  // L00: DSH's workspace registry, read on use (see MAIN.inject); without one no Session is archived.
  const archivedSession = (sessionId) => ctx.get(MAIN.workspaceRegistry)?.[MAIN.archivedSessions]?.includes(sessionId) === true
  /**
   * PS1 board reads for the asks/answer-copy wiring. A task's current Project comes from the board's
   * committed task read (taskProjectId, or the standing's optional projectId); an older board
   * without either predates Projects, so its tasks are all Default/legacy. A missing board port
   * throws so a copy fails closed instead of assuming Default. Undefined/null/blank means a
   * legacy task with no Project (Default -> main).
   */
  function answerCopyProjectOfTask(taskId) {
    const held = taskPorts.port()
    if (held === undefined) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    if (typeof held.taskProjectId === 'function') return held.taskProjectId(taskId)
    if (typeof held.taskStanding === 'function') {
      const standing = held.taskStanding(taskId)
      if (standing === null || standing === undefined) return undefined
      if (Object.hasOwn(standing, 'projectId')) return standing.projectId
      // A Project-capable board that omits the task's Project cannot be guessed as Default; an older
      // board without any Project methods still owns only Default/legacy tasks.
      if (typeof held.projectHandoffState === 'function' || typeof held.projectSessionIdFor === 'function'
        || typeof held.projectIdForSession === 'function' || typeof held.projectStanding === 'function'
        || typeof held.projects === 'function') throw wakeRefusal(WAKE_REFUSAL.unavailable)
    }
    return undefined
  }
  /** The asks/task-card read of a task's current Project; unknown/unavailable reads as undefined (asks falls back to its stored issue snapshot). */
  const taskProjectOfBoard = (taskId) => {
    try {
      const held = taskPorts.port()
      if (held === undefined) return undefined
      if (typeof held.taskProjectId === 'function') return held.taskProjectId(taskId)
      if (typeof held.taskStanding === 'function') {
        const standing = held.taskStanding(taskId)
        return standing !== null && standing !== undefined && typeof standing.projectId === 'string' ? standing.projectId : undefined
      }
      return undefined
    } catch { return undefined }
  }
  /** The Project a Project Session is committed to now (board's projectIdForSession); undefined when unreadable. */
  const projectOfSession = (sessionId) => {
    try {
      const held = taskPorts.port()
      return typeof held?.projectIdForSession === 'function' ? held.projectIdForSession(sessionId) : null
    } catch { return undefined }
  }
  /** The bound Session id of a non-Default Project (p_default is resolved by asks/answer-copies to main at call time). */
  const projectSessionOf = (projectId) => {
    try {
      const held = taskPorts.port()
      return typeof held?.projectSessionIdFor === 'function' ? held.projectSessionIdFor(projectId) : null
    } catch { return undefined }
  }
  /**
   * PS1 W10: the asks frame's Project tree/session mapping, read from the held board port on each
   * frame (the board owns the committed tree and Project Session ids). A board without the read,
   * a malformed answer or a throwing port leaves the frame without mapping (viewers then resolve
   * to no deck, never a guessed Project); task cards and review/feedback rows are unaffected.
   */
  const EMPTY_PROJECT_MAPPING = Object.freeze({
    [ASK_FRAME.projects]: Object.freeze([]), [ASK_FRAME.projectSessions]: Object.freeze({}), [ASK_FRAME.viewers]: Object.freeze({}),
  })
  function asksProjectMapping() {
    try {
      const held = taskPorts.port()
      if (typeof held?.projects !== 'function') return EMPTY_PROJECT_MAPPING
      const listed = held.projects()
      if (!Array.isArray(listed)) return EMPTY_PROJECT_MAPPING
      const projects = listed.flatMap((row) => {
        if (!isRecord(row) || typeof row[ASK_FRAME.id] !== 'string' || row[ASK_FRAME.id].trim() === '') return []
        const parent = row[ASK_FRAME.parentProjectId]
        const session = row[ASK_FRAME.projectSessionId]
        const bound = typeof session === 'string' && session.trim() !== '' ? session : null
        // PS1-WORKER: the card names its Project by name and icon (never its id) and may open its Project session; the
        // page still validates any open (openProjectSession), these only decide what the card offers.
        const text = (key) => (typeof row[key] === 'string' && row[key].trim() !== '' ? row[key] : null)
        return [Object.freeze({
          [ASK_FRAME.id]: row[ASK_FRAME.id],
          [ASK_FRAME.parentProjectId]: typeof parent === 'string' && parent.trim() !== '' ? parent : null,
          [ASK_FRAME.projectSessionId]: bound,
          [ASK_FRAME.name]: text(ASK_FRAME.name),
          [ASK_FRAME.icon]: text(ASK_FRAME.icon),
          [ASK_FRAME.projectSessionStatus]: text(ASK_FRAME.projectSessionStatus),
          [ASK_FRAME.archived]: bound !== null && archivedSession(bound),
        })]
      })
      // A Project Session id is committed to at most one Project (the board enforces the 1:1 binding).
      const projectSessions = {}
      for (const project of projects) {
        if (project[ASK_FRAME.projectSessionId] !== null) projectSessions[project[ASK_FRAME.projectSessionId]] = project[ASK_FRAME.id]
      }
      // Q10: a Project conversation's scope is its own Project plus every descendant, never a parent
      // or sibling; walking parent_project_id once here keeps the frame the one mapping of the tree.
      const children = new Map()
      for (const project of projects) {
        const parent = project[ASK_FRAME.parentProjectId]
        if (parent === null) continue
        if (!children.has(parent)) children.set(parent, [])
        children.get(parent).push(project[ASK_FRAME.id])
      }
      const viewers = {}
      for (const [sessionId, projectId] of Object.entries(projectSessions)) {
        const ids = new Set([projectId])
        for (const stack = [projectId]; stack.length > 0;) {
          const current = stack.pop()
          for (const child of children.get(current) ?? []) {
            if (ids.has(child)) continue
            ids.add(child)
            stack.push(child)
          }
        }
        viewers[sessionId] = Object.freeze({
          [ASK_FRAME.kind]: ASK_FRAME.subtree, [ASK_FRAME.projectId]: projectId, [ASK_FRAME.projectIds]: Object.freeze([...ids]),
        })
      }
      return Object.freeze({
        [ASK_FRAME.projects]: Object.freeze(projects),
        [ASK_FRAME.projectSessions]: Object.freeze(projectSessions),
        [ASK_FRAME.viewers]: Object.freeze(viewers),
      })
    } catch { return EMPTY_PROJECT_MAPPING }
  }
  /** A Project card round's own lane enqueue; the board binding must still name the issuing Session. */
  async function enqueueForProject(projectId, events, sessionId) {
    if (recipients.targetOfProject(projectId).sessionId !== sessionId) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    return recipients.enqueueForProject(projectId, events)
  }
  // L00: the one admission decision every task-session input path reads (wake driver, schedule resolver, agent gate).
  const admission = createTaskAdmission({ port: taskPorts.port, archived: archivedSession })
  // S04a: a task Session's brief must be admitted before any other input reaches it. The gate holds that Session's
  // wake lane while armed and clears only on the persisted user/message credential; admission also settles the
  // board's handoff journal through the held port (a failure there leaves the journal for the next recovery).
  const briefGate = createTaskBriefGate({
    logger: wakeLog,
    onAdmitted(record) {
      const held = taskPorts.port()
      if (typeof held?.briefAdmitted === 'function') {
        Promise.resolve().then(() => held.briefAdmitted({ taskId: record.taskId, sessionId: record.sessionId, messageId: record.messageId }))
          .catch((error) => wakeLog?.warn(TASK_BRIEF_GATE.text.admittedFailed, codeOf(error)))
      }
      driver.recheck()
    },
  })
  // PS1: the Project brief gate holds nothing before the stored brief is admitted and settles the board's
  // single Project handoff record once the exact credential is in the Project Session history.
  const projectBriefGate = createProjectBriefGate({
    logger: wakeLog,
    onAdmitted(record) {
      const held = taskPorts.port()
      if (typeof held?.projectBriefAdmitted === 'function') {
        Promise.resolve().then(() => held.projectBriefAdmitted({ projectId: record.projectId, sessionId: record.sessionId, messageId: record.messageId }))
          .catch((error) => wakeLog?.warn(PROJECT_BRIEF_GATE.text.admittedFailed, codeOf(error)))
      }
      driver.recheck()
    },
  })
  // Q04: every hand-over to a task Session re-reads that lane's standing through the recipients (forward reference too).
  const driver = createWakeDriver({
    queue, now, activate: (target) => recipients.activate(target), logger: wakeLog, isDirectInput: channels.isDirect,
    standing: (target) => taskWakes.guard(recipients.standing(target)),
  })
  // W03: a live board that opened its queue capability (below) registers its task port soon; until then the owner of
  // a work event is not read as "no board" (wake-queue/recipients.js `ownerOfWork`).
  const boardOpening = { isLive: () => false }
  // Work events of a target wait while a guarded start runs there; `events` exists before any target can start one.
  const starts = createStarts({
    store: startStore,
    warn: (error) => logger.warn(MAIN.text.failed, MAIN.text.startStore, codeOf(error)),
    settled: () => { void events.republish() },
    sameDsh: (...ids) => ports.sameDsh(...ids),
    addedAt: (targetId) => targets?.addedAt(targetId),
    async titles(source) {
      const listed = await targets.callTool(source, MCP.tools.sessionsList, { limit: TARGET_SESSIONS.listLimit })
      return new Map(listed.sessions.map(({ sessionId, title }) => [sessionId, title]))
    },
  })
  const recipients = createWakeRecipients({
    driver, queue, port: taskPorts.port, activateMain: () => session.activate(), activateTask: activateTaskLane,
    activateProject: activateProjectLane, logger: wakeLog, boardStarting: () => boardOpening.isLive() || taskPorts.seen(),
    archived: archivedSession, briefPending: (sessionId) => briefGate.holding(sessionId), admission,
    starts,
    history: {
      handedOverSince: (request) => events.answers.handedOverSince(request),
      routedTask: (worker) => events.answers.routedTask(worker),
      seenBefore: (worker, at) => events.answers.seenBefore(worker, at),
    },
  })
  const taskWakes = createTaskWakes({ port: taskPorts.port, recipients, queue, grants: () => setting('pluginWakes') })
  // L00: the DSH-level gates for input that does not pass the wake driver: native schedules, raw resume and input
  // already in a task Session's inbox.
  const taskGate = installTaskDeliveryGate(ctx, { admission, logger, driver })
  const service = createManagerService(ctx, { queue, turns: driver, channels, migration, journal, taskWakes })
  // C05a: one gate serializes main's Clear switch (the recorded main-id rename) with a task round's formal send
  // (storing its copies and committing its close), so the main a copy pins has a decidable order against the switch.
  const commitGate = createCommitGate()
  // C05: main's silent copy of each task card round sent (asks/answer-copies.js). The question cards store the copies with
  // the round they close (below); they are written into the main pinned at the send and join main's next natural step.
  // C05a: a cold or retired target is written through its stored log without resuming its Agent (agentOf/openLog).
  const rawAnswerCopies = createAnswerCopies({
    known: () => questions.answerCopies(), mainOf: () => session.recordedId(), activateMain: () => session.activate(),
    agentOf: (id) => ctx.get(QUESTION_CARD.services.agents)?.get?.(id),
    openLog: (id, access) => ctx.get(WAKE.persistence).open(id, access),
    titleOf: (taskId) => taskPorts.port()?.taskTitle?.(taskId), idOf: (...parts) => digest(parts),
    flush: () => ctx.get(WAKE.persistence).flush(), logger,
    projectOfTask: answerCopyProjectOfTask, projectSessionOf,
  })
  // Default/legacy task copies keep their pre-Project record shape (the destination is already mainSessionId);
  // naming p_default there would change every existing stored copy and its C05a readers. A non-Default Project
  // copy keeps its projectId, with mainSessionId naming that Project's pinned log as answer-copies.js defines.
  const answerCopies = Object.freeze({
    ...rawAnswerCopies,
    of(round, taskId, answers) {
      return rawAnswerCopies.of(round, taskId, answers).map((copy) => {
        if (copy.projectId !== PROJECT_SESSION.defaultProjectId) return copy
        const { projectId: _defaultProject, ...legacy } = copy
        return legacy
      })
    },
  })
  let published
  const session = createManagerSession(ctx, {
    setup: service.setup, commitGate,
    prepareWake(live) {
      driver.prepare(live, MAIN_TARGET)
      questions.prepare(live)
      removeLegacyCopies(live, ledger)
    },
    async prepareRestored(live) {
      if (!legacy?.length) return
      // This hook is awaited before the host releases either restored inbox, even on a native open.
      const evidence = legacyEvidence(legacy, restoredMessages(live), live.session.snapshotEvents())
      const imported = await service.importLegacy({ evidence })
      for (const id of imported) live.inbox.remove(id)
      if (imported.length) await ctx.get(WAKE.persistence).flush()
    },
    async published(live) {
      if (!session.ownsSession(live.id)) return
      published = live
      // A copy a crash or a failed write left unwritten is written before the driver can hand main anything (C05).
      await answerCopies.recover(live)
      driver.bind(live, MAIN_TARGET)
      if (queue.unapplied().some(({ members }) => members.some((record) => noticeRecord(record)))) {
        await queue.replayOutcomes()
      }
    },
    unpublished(live) {
      service.unpublished(live)
      if (published === live) published = undefined
      driver.unbind(live, MAIN_TARGET)
    },
  })
  service.bind(session)
  // Board tasks' Sessions (DESIGN §41.1, S01/S03/S04): on main's current model, each role-initialised by the
  // service's task setup with the id the board preset, then bound to its card through the board's port and given
  // its brief (task-handoff.js). Only the board reaches it (task-sessions-member.js).
  // Its wake lane (Q03) is prepared in that setup, before DSH releases input, and bound once DSH published it.
  // Its model follows the task-session model, or main's while that is unset, from that setup on, before its first
  // input (S07). Projects always follow main's, so each role has its own followers over its own source.
  const ownTaskModel = () => selectionOf(settings('taskModel'))
  const taskModel = () => ownTaskModel() ?? defaultModelOf(ctx)
  const followersOf = (source, strict) => createModelFollowers({ effective: session.effectiveModelOf(source, strict), sync: session.syncModel })
  // The owner's own choice for tasks is used as it is, or not at all (owner, 2026-12-22): DSH ends a turn whose model does
  // not support the effort in an error (UNSUPPORTED_REASONING_EFFORT) before any request, like an unavailable model's.
  const taskModels = followersOf(taskModel, () => ownTaskModel() !== undefined)
  const projectModels = followersOf(() => defaultModelOf(ctx))
  /** The live Agent of `taskId`'s committed task Session, or undefined when cold/unknown. */
  const liveTaskAgent = (taskId) => {
    const sessionId = taskPorts.port()?.taskSessionIdFor?.(taskId)
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    return ctx.get(TASK_SESSIONS.services.agents)?.get?.(sessionId)
  }
  /**
   * One role setup per live Agent, whether core's factory made it or DSH opened it natively: concurrent callers share the
   * run, and a failed one may be tried again. `compositions` tells which Agents already have theirs.
   */
  const composedOnce = (setup) => {
    const compositions = new WeakMap()
    const compose = (agentCtx, live, request) => {
      let work = compositions.get(live)
      if (work === undefined) {
        work = setup(agentCtx, live, request)
        compositions.set(live, work)
        work.catch(() => { if (compositions.get(live) === work) compositions.delete(live) })
      }
      return work
    }
    return { compositions, compose }
  }
  const { compositions: taskCompositions, compose: composeTaskSession } = composedOnce(async (agentCtx, live, request) => {
    await service.setupTask(agentCtx, live, request)
    briefGate.watch(agentCtx, live)
    recipients.prepareTask(agentCtx, live)
    briefGate.prepare(live)
    await taskModels.follow(agentCtx, live)
  })
  /** Whether `sessionId` is under the id prefix core reserves for task Sessions (task-session.js). */
  const isTaskSessionId = (sessionId) => typeof sessionId === 'string' && sessionId.startsWith(TASK_SESSION.sessionPrefix)
  /**
   * A cold task Session DSH opened itself (the owner opens the task's view) runs as that task's Agent too, before its
   * restored input is released: its tools and lane, and the task-session model in force now. Without a board port to name
   * its task it is composed when one registers.
   */
  async function ensureTaskComposed(live, signal) {
    if (!isTaskSessionId(live?.id) || taskCompositions.has(live)) return
    const taskId = taskIdOfSession(live.id)
    if (!isTaskId(taskId)) return
    try { await composeTaskSession(live.ctx, live, { taskId }) } catch (error) {
      logger.warn(MAIN.text.failed, MAIN.text.taskResume, codeOf(error))
      throw error
    }
    if (signal?.aborted !== true) recipients.publishTask(live)
  }
  const taskSessionOptions = {
    model: () => session.currentModel(),
    setup: (agentCtx, live, request) => composeTaskSession(agentCtx, live, request),
    published: recipients.publishTask,
  }
  const taskSessionControls = Object.freeze({
    ...createTaskSessions(ctx, taskSessionOptions), ...createTaskSessionResumer(ctx, taskSessionOptions),
  })
  // L00: a whole-task close suspends pending inbox input of the task's live Session before stopping anything; handed
  // queue work returns to pending and foreign input is held for the close outcome (restoreInput below).
  const suspendTaskInput = (taskId) => {
    const live = liveTaskAgent(taskId)
    return live === undefined ? 0 : taskGate.suspend(live)
  }
  const restoreTaskInput = (taskId, restore) => {
    const live = liveTaskAgent(taskId)
    if (live === undefined) return 0
    return restore ? taskGate.restore(live) : taskGate.discard(live)
  }
  // L06: a whole-task close's task-session lifecycle through the board-only taskSessions member. The task's original
  // Session is the binding the board committed (never a looked-up worker); its turn is cancelled with a hook cause,
  // and its archive is DSH's own forced archive (stopActivity:true), after this generation's wakes are retired.
  /** The committed task Session id of `taskId` from the held board port, or null when unbound/unreadable. */
  const boundTaskSession = (taskId) => {
    try {
      const held = taskPorts.port()
      const sessionId = typeof held?.taskSessionIdFor === 'function' ? held.taskSessionIdFor(taskId) : null
      return typeof sessionId === 'string' && sessionId !== '' ? sessionId : null
    } catch { return null }
  }
  /** The task's committed generation from the held board port, else the first generation. */
  const taskGeneration = (taskId) => {
    try {
      const held = taskPorts.port()
      const standing = typeof held?.taskStanding === 'function' ? held.taskStanding(taskId) : null
      return Number.isSafeInteger(standing?.generation) ? standing.generation : TASK_SESSION.firstGeneration
    } catch { return TASK_SESSION.firstGeneration }
  }
  /** Retire this task generation's pending wakes and continuation; a queue failure is logged and leaves old wakes gated. */
  const retireTaskWakes = async (taskId, sessionId, generation) => {
    try {
      return await driver.retireDelivery(taskTarget(sessionId), { taskId, generation }, REASON.deliveryRetired)
    } catch (error) {
      wakeLog?.warn(MAIN.text.failed, MAIN.text.taskWakeRetire, codeOf(error))
      return { pending: 0, continuation: false }
    }
  }
  const reopenFailureCode = (error) => {
    const code = error?.code
    return typeof code === 'string' && Object.values(TASK_SESSIONS.reopenError).includes(code)
      ? code : TASK_SESSIONS.reopenError.resumeFailed
  }
  const taskClose = Object.freeze({
    async stopActivity(taskId) {
      const sessionId = boundTaskSession(taskId)
      if (sessionId === null) return { ok: true, taskId, sessionId: null, stopped: false }
      const live = liveTaskAgent(taskId)
      if (live === undefined) return { ok: true, taskId, sessionId: null, stopped: false }
      if (live.status !== TASK_SESSIONS.agent.running) return { ok: true, taskId, sessionId, stopped: false }
      live.cancel(TASK_SESSIONS.cancel)
      const timer = Promise.withResolvers()
      const timeout = setTimeout(timer.resolve, TASK_SESSIONS.stopWaitMs, false)
      const idle = await Promise.race([live.whenIdle().then(() => true), timer.promise]).finally(() => clearTimeout(timeout))
      if (!idle) return { ok: false, taskId, sessionId, code: TASK_SESSIONS.stopTimeout }
      return { ok: true, taskId, sessionId, stopped: true }
    },
    async archiveTask(taskId) {
      const sessionId = boundTaskSession(taskId)
      const generation = taskGeneration(taskId)
      if (sessionId === null) {
        return {
          ok: true, taskId, sessionId: null, generation, cleared: { pending: 0, continuation: false },
          archive: { attempted: false, archived: false, code: TASK_SESSIONS.archiveError.unavailable },
        }
      }
      const cleared = await retireTaskWakes(taskId, sessionId, generation)
      const archive = { attempted: false, archived: false }
      const registry = ctx.get(TASK_SESSIONS.services.workspaceRegistry)
      if (typeof registry?.archiveSession === 'function') {
        archive.attempted = true
        try {
          await registry.archiveSession(sessionId, TASK_SESSIONS.archiveOptions)
          const archived = registry.archivedSessionIds
          archive.archived = Array.isArray(archived) && archived.includes(sessionId)
          if (!archive.archived) archive.code = TASK_SESSIONS.archiveError.unverified
        } catch (error) {
          archive.code = error?.code ?? error?.name ?? TASK_SESSIONS.archiveError.failed
        }
      } else {
        archive.code = TASK_SESSIONS.archiveError.unavailable
      }
      return { ok: true, taskId, sessionId, generation, cleared: { pending: cleared.pending, continuation: cleared.continuation === true }, archive }
    },
    /** L03: retire the approved task generation's wakes before the native approval archive runs. */
    async retireWakes(taskId) {
      const sessionId = boundTaskSession(taskId)
      if (sessionId === null) return { pending: 0, continuation: false }
      return retireTaskWakes(taskId, sessionId, taskGeneration(taskId))
    },
    /**
     * L08: controlled owner reopen of a dropped task's original Session. The board still shows it closed at
     * `generation`; verification happens before unarchiving, then the explicit resume runs with one admission
     * grant for the next generation. Only success returns `{ok: true}`; the board alone opens the card afterwards.
     */
    async reopen({ taskId, sessionId, generation }) {
      const failure = (code) => ({ ok: false, taskId, sessionId, code })
      let standing
      try { standing = taskPorts.port()?.taskStanding?.(taskId) } catch { return failure(TASK_SESSIONS.reopenError.unavailable) }
      if (boundTaskSession(taskId) !== sessionId || standing?.taskSessionId !== sessionId
        || standing?.generation !== generation || standing?.closing === true || standing?.open !== false) {
        return failure(TASK_SESSIONS.reopenError.mismatch)
      }
      let registry
      try { registry = ctx.get(TASK_SESSIONS.services.workspaceRegistry) } catch { return failure(TASK_SESSIONS.reopenError.unavailable) }
      if (typeof registry?.unarchiveSession !== 'function') return failure(TASK_SESSIONS.reopenError.unavailable)
      try { await taskHandoff.checkReopen({ taskId, sessionId, generation }) }
      catch (error) { return failure(reopenFailureCode(error)) }
      let before
      try { before = registry[TASK_SESSIONS.services.archivedSessions] }
      catch { return failure(TASK_SESSIONS.reopenError.archiveFailed) }
      if (!Array.isArray(before)) return failure(TASK_SESSIONS.reopenError.archiveFailed)
      const wasArchived = before.includes(sessionId)
      const restoreArchive = async () => {
        if (wasArchived && typeof registry.archiveSession === 'function') {
          try { await registry.archiveSession(sessionId, TASK_SESSIONS.archiveOptions) } catch { /* card stays closed either way */ }
        }
      }
      try { await registry.unarchiveSession(sessionId) }
      catch { return failure(TASK_SESSIONS.reopenError.archiveFailed) }
      let archived
      try { archived = registry[TASK_SESSIONS.services.archivedSessions] } catch { await restoreArchive(); return failure(TASK_SESSIONS.reopenError.archiveFailed) }
      if (!Array.isArray(archived)) { await restoreArchive(); return failure(TASK_SESSIONS.reopenError.archiveFailed) }
      if (archived.includes(sessionId)) return failure(TASK_SESSIONS.reopenError.archiveFailed)
      const nextGeneration = generation + TASK_SESSION.generationStep
      const releaseGrant = admission.grantReopen({ taskId, sessionId, fromGeneration: generation, toGeneration: nextGeneration })
      let failed
      try {
        await taskHandoff.resumeReopen({ taskId, sessionId, generation })
      } catch (error) {
        failed = failure(reopenFailureCode(error))
      } finally {
        releaseGrant()
      }
      if (failed !== undefined) {
        // A failed explicit resume must not leave the archive lifted; best effort restores the native archive.
        await restoreArchive()
        return failed
      }
      await retireTaskWakes(taskId, sessionId, generation)
      return { ok: true, taskId, sessionId, generation: nextGeneration }
    },
  })
  const taskHandoff = createTaskHandoff(ctx, {
    sessions: taskSessionControls,
    port: taskPorts.port,
    gate: briefGate,
    logger,
  })
  /** One check of a board watch in a new Session, on the task-session model (check-session.js). */
  const runCheck = createChecks(ctx, { model: () => session.currentModel(), follow: taskModels.follow, directory: taskHandoff.directory, named: () => checkToolsOf(setting('checkTools')) })
  const taskSessions = createTaskSessionsMember(ctx, taskHandoff, suspendTaskInput, restoreTaskInput, { ...taskClose, runCheck })
  // PS1: Project Sessions are blank ordinary Sessions under their reserved ids, created/resumed only through the
  // board's fail-closed handoff. Their role setup runs the project ledger (persona, direct replies, message_user,
  // Project cards, silent answer copies), prepares/publishes their own wake lane and follows main's model.
  /** In-flight reply safety-net installs of live Project Agents (ensureProjectReplyFallback), one per Agent. */
  const replyFallbacks = new WeakMap()
  /** The Project role setup, once per live Agent. */
  const { compositions: projectCompositions, compose: composeProjectSession } = composedOnce(async (agentCtx, live, request) => {
    await service.setupProject(agentCtx, live, request)
    projectBriefGate.watch(agentCtx, live)
    recipients.prepareProject(agentCtx, live)
    projectBriefGate.prepare(live)
    await projectModels.follow(agentCtx, live)
  })
  function publishProjectSession(live) {
    if (!recipients.isProjectAgent(live)) return
    // Mirror main's published hook: write a copy pinned to this Project log before the lane is bound, so the
    // driver cannot hand the resumed Project work before the copy record joins its next natural step.
    void Promise.resolve(answerCopies.recover(live)).catch(() => {}).finally(() => recipients.publishProject(live))
  }
  /** Whether `sessionId` is under the id prefix core reserves for Project Sessions (project-session.js). */
  const isProjectSessionId = (sessionId) => typeof sessionId === 'string' && sessionId.startsWith(PROJECT_SESSION.sessionPrefix)
  /**
   * Reply safety net for a live Project-prefixed Agent: install its direct replies (the final-reply fallback that
   * selects a completed turn's last assistant text when no message_user was sent) on its own, without its board
   * binding. The Fishball page hides a Project Session's assistant text until that turn's direct-reply marker
   * exists, so an Agent its role setup has not (yet) composed would otherwise show an endless spinner. The later
   * role setup's direct-reply mount reuses this one presentation (composeProjectDirectReplies is per Agent).
   * The scope is a child of the Agent's context that this row owns, so unloading the row withdraws it like a role
   * mount. Concurrent callers share one install. Never throws: a log the reducer refuses is warned and its scope
   * released, leaving the Agent as it was. Trade-off: from a sweep or lane activation this installs on an Agent that
   * is already running, outside the agent/created boundary direct-reply.js prefers; mid-turn the reducer refuses
   * (warned, retried at the next composition), and a turn ending while it installs may stay unmarked. Both beat a
   * Project Session whose replies can never show.
   */
  function ensureProjectReplyFallback(live) {
    if (projectReplies.has(live)) return Promise.resolve()
    let install = replyFallbacks.get(live)
    if (install === undefined) {
      install = installReplyFallback(live).finally(() => { if (replyFallbacks.get(live) === install) replyFallbacks.delete(live) })
      replyFallbacks.set(live, install)
    }
    return install
  }
  async function installReplyFallback(live) {
    let release
    try {
      const fiber = live.ctx.plugin({ apply() {} })
      release = ctx.effect(() => () => fiber.dispose())
      const { ctx: scope } = await fiber
      // Wrapped, never returned as is: an effect returning another effect's disposer nests that effect in Cordis
      // (effect inertia), which kept the Agent from settling idle after its next turn.
      scope.effect(() => () => { void release() })
      await composeProjectDirectReplies(scope, live, logger)
    } catch (error) {
      logger.warn(MAIN.text.failed, MAIN.text.projectReplyFallback, codeOf(error))
      void Promise.try(() => release?.()).catch(() => {})
    }
  }
  /**
   * PS1: make sure a live Agent bound to a non-Default Project runs as that Project's Agent, whichever path opened
   * it (core's factory, DSH's own session controller, or a native open before the board port was registered):
   * resolve its Project through the held board port, run the Project role setup once and publish its lane. A
   * Project-prefixed Agent always gets the reply safety net first. Resolves whether the Agent is composed; a
   * Project-prefixed Agent left uncomposed is warned (never a silent return), and a setup failure is warned and
   * rethrown to the caller, as the role setup's own failure always was.
   * @param {object} live - the live Agent.
   * @param {AbortSignal} [signal] - agent/created's initialisation signal: an aborted open is not published.
   * @returns {Promise<boolean>}
   */
  async function ensureProjectComposed(live, signal) {
    if (typeof live?.id !== 'string') return false
    const prefixed = isProjectSessionId(live.id)
    if (prefixed) await ensureProjectReplyFallback(live)
    const running = projectCompositions.get(live)
    if (running !== undefined) { await running; return true }
    const projectId = projectIdOfSession(live.id)
    if (projectId === null) {
      if (prefixed) logger.warn(MAIN.text.projectUnbound, live.id, portState())
      return false
    }
    try { await composeProjectSession(live.ctx, live, { projectId }) } catch (error) {
      logger.warn(MAIN.text.projectComposeFailed, live.id, codeOf(error))
      throw error
    }
    if (signal?.aborted) return false
    publishProjectSession(live)
    return true
  }
  /** Diagnostic word for whether a board port is held now (MAIN.text.port). */
  const portState = () => (taskPorts.port() === undefined ? MAIN.text.port.missing : MAIN.text.port.held)
  /**
   * PS1: the Agent resumeForProject hands back, composed first when it is already running uncomposed (one DSH
   * opened natively before its Project could be named; waiting for its publication would wait forever). Undefined
   * when there is none or it cannot run as the Project's Agent. Shared by the wake lane and answer attachments.
   */
  async function resumeProjectAgent(projectId, sessionId) {
    const live = await projectHandoff.resumeForProject({ projectId, sessionId })
    if (live === undefined || !(await ensureProjectComposed(live)) || !recipients.isProjectAgent(live)) return undefined
    return live
  }
  /**
   * PS1: compose every live Agent no role setup has composed yet: Project and task Sessions DSH opened before this row
   * listened for agent/created, or before a board port could name their Project or task. An archived one stays
   * suspended (as its lane does). Each failure is already warned by ensureProjectComposed.
   */
  function composeRunningRoles() {
    let agents
    try { agents = ctx.get(QUESTION_CARD.services.agents)?.list?.() } catch { return }
    if (!Array.isArray(agents)) return
    for (const live of agents) {
      if (projectCompositions.has(live) || archivedSession(live.id)) continue
      void (isTaskSessionId(live.id) ? ensureTaskComposed(live) : ensureProjectComposed(live)).catch(() => {})
    }
  }
  const projectSessionOptions = {
    model: () => session.currentModel(),
    setup: (agentCtx, live, request) => composeProjectSession(agentCtx, live, request),
    published: publishProjectSession,
  }
  const projectSessionControls = Object.freeze({
    ...createProjectSessions(ctx, projectSessionOptions), ...createProjectSessionResumer(ctx, projectSessionOptions),
  })
  const projectHandoff = createProjectHandoff(ctx, {
    sessions: projectSessionControls,
    port: taskPorts.port,
    gate: projectBriefGate,
    onReported: () => driver.recheck(),
    logger,
  })
  const projectSessions = createProjectSessionsMember(ctx, {
    handoff: projectHandoff, port: taskPorts.port, mainSessionId: () => session.sessionId(),
    queue, archived: archivedSession, logger,
  })
  // A Project Session opened natively (the Fishball page's openProjectSession or DSH's own open) is composed by
  // DSH's session controller from the stored `fishball-project` preset, not through projectSessionControls. Its
  // agent/created hook still runs before restored input is released: detect the committed Project binding from the
  // held board port and apply the same Project role setup here, without creating a Session, resending the brief or
  // appending history. Core's own factory already composed its Agent, so the WeakMap makes this a no-op for it.
  // A native open that comes before the board port is registered cannot name its Project yet: it keeps the reply
  // safety net and is composed when the port registers (taskPorts above). The info line records, per Project-
  // prefixed open, that the event arrived and what it resolved to, since Fishball's own logs are not persisted.
  ctx.effect(() => {
    const off = ctx.on(HOST.agentCreated, async ({ agent: live, source, signal } = {}) => {
      if (live === undefined || projectCompositions.has(live)) return
      if (isTaskSessionId(live.id)) return ensureTaskComposed(live, signal)
      if (isProjectSessionId(live.id)) {
        logger.info(MAIN.text.projectCreated, live.id, source, projectIdOfSession(live.id) ?? MAIN.text.unresolved, portState())
      }
      await ensureProjectComposed(live, signal)
    })
    return () => { off?.() }
  })
  // Agents DSH opened before the listener above existed (e.g. across a row reload) never raise agent/created for this
  // row. No board port is held yet, so this only gives Project-prefixed ones their reply safety net (and the
  // not-composed warning); the port registration's sweep composes them.
  composeRunningRoles()
  ctx.effect(() => () => { projectBriefGate.close(); briefGate.close(); driver.close(); session.close(); service.close() })
  await service.start()
  const legacy = service.legacyJournal()

  // 3–4. interception and the question cards (once), over the target collection's ports (bound below).
  // Intake waits for the ledger's recovery (K3 events.d.ts: recover() before intake), which runs at
  // app ready; polls that arrive earlier queue behind it, unacked.
  const recovery = Promise.withResolvers()
  const ports = Object.freeze({
    live: (source) => targets?.live(source) === true,
    retired: (source) => targets?.retired(source) === true,
    sameDsh: sameDshIn(() => (targets?.service.list()?.targets ?? []).map(({ targetId }) => targetId)),
    ack: (receipts, source) => targets.ack(receipts, source),
    isCurrentWorkTurn: (...args) => targets?.isCurrentWorkTurn(...args),
    callTool: (source, toolName, args) => targets.callTool(source, toolName, args),
  })
  // Whether the asking Agent's current model reads images (a task may run on another model than main): the façade's
  // image tools ask for the caller, an answer's images for the receiver. Main's model stands for an unknown Agent.
  const imagesSupported = async ({ agent } = {}) => {
    const selection = selectionOf(agent?.model?.current?.()) ?? session.currentModel()
    if (selection === undefined) return true
    // Read on use (MAIN.inject leaves `llm` out): a property read of a service the row does not inject throws.
    const info = await ctx.get(MAIN.llm)?.resolveModelInfo(selection.provider, selection.model).catch(() => undefined)
    return info?.inputModalities === undefined || info.inputModalities.includes(MAIN.imageModality)
  }
  // A task session's tools are refused unless their taskId is the caller's own binding, read from that port (S02).
  const taskTools = createTaskTools({ port: taskPorts.port })
  /** Whether no Fishball session may answer that request: a grant DSH asks the owner for, or one of a session that may be a Project's. */
  const notFishballs = (request) => events.answers.ownerDecides(request) || events.answers.uncertain(request)
  /**
   * C06: whether the actual caller may decide the request an answer tool names, checked on every guarded
   * call whether approvals.highRiskNeedsUser is on or off. A task answers only its own work request: the
   * bridge admitted the worker's active work binding (`workSession`, including its step) and core's pending
   * offer (`workAnswers.check`) before the guard; here the caller Session must be bound to that task, the
   * request must be the one this call names and still the latest pending offer routed to that task under the
   * admitted binding. Main and plugin scoped clients may decide only a request no active task owns on this
   * target epoch; a task-owned worker's request belongs to that task alone. The high-risk card proof is a
   * separate threshold inside the gate, never the permission to answer. Synchronous: a listed approval card asks it too.
   */
  function authorizeApproval(request, caller) {
    const C = HIGH_RISK.caller
    const task = caller?.[C.task]
    if (task !== undefined) {
      if (!isRecord(task)) return ANSWER_CALL.forbidden
      const taskId = task[C.taskId]
      const taskSessionId = caller?.[C.taskSessionId]
      const targetId = caller?.[C.targetId]
      const endpointEpoch = caller?.[C.endpointEpoch]
      const bindingId = caller?.[C.bindingId]
      const workerSessionId = caller?.[C.workerSessionId]
      const offerId = caller?.[C.offerId]
      const requestId = request?.[QUESTION_CARD.requestFields.requestId]
      const sessionId = request?.[QUESTION_CARD.requestFields.sessionId]
      if (![taskId, taskSessionId, targetId, endpointEpoch, bindingId, workerSessionId, offerId, requestId, sessionId].every(nonBlank)
        || caller?.[C.requestId] !== requestId || sessionId !== workerSessionId) return ANSWER_CALL.forbidden
      if (taskTools.taskOf(taskSessionId) !== taskId) return ANSWER_CALL.forbidden
      const checked = events.answers.check({ taskId, bindingId, targetId, endpointEpoch, sessionId, requestId, offerId })
      if (checked?.ok !== true) return nonBlank(checked?.code) ? { ok: false, code: checked.code } : ANSWER_CALL.forbidden
      return ANSWER_CALL.allowed
    }
    const targetId = caller?.[C.targetId]
    const endpointEpoch = caller?.[C.endpointEpoch]
    if (!nonBlank(targetId) || !nonBlank(endpointEpoch)) return ANSWER_CALL.allowed
    if (notFishballs({ targetId, endpointEpoch, sessionId: request?.[QUESTION_CARD.requestFields.sessionId], requestId: request?.[QUESTION_CARD.requestFields.requestId] })) return ANSWER_CALL.forbidden
    let owner
    try {
      owner = recipients.ownerOfWork({ sourceSessionId: request?.[QUESTION_CARD.requestFields.sessionId], source: { targetId, endpointEpoch } })
    } catch { return ANSWER_CALL.unknown }
    // PS1-WORKER: main still settles a Default task's request while that task has no Session of its own, and one it was
    // itself handed before requests went to a task's manager; every other task's request waits for that task's Session.
    if (owner === null || owner.projectId === PROJECT_SESSION.defaultProjectId) return ANSWER_CALL.allowed
    const routed = { targetId, endpointEpoch, sessionId: request?.[QUESTION_CARD.requestFields.sessionId], requestId: request?.[QUESTION_CARD.requestFields.requestId] }
    return events.answers.heldByMain(routed) ? ANSWER_CALL.allowed : ANSWER_CALL.forbidden
  }
  // The live requests behind approval cards and the gate (asks/approval-requests.js); `events` and `targets` are bound below.
  const approvals = createApprovalRequests({
    answers: {
      offersNamed: (offerId) => events.answers.offersNamed(offerId), standing: (request) => events.answers.standing(request),
      answeredOffer: (request) => events.answers.answeredOffer(request),
    },
    authorize: authorizeApproval, ownerOf: (event) => recipients.ownerOfWork(event), targets: () => targets?.service.list()?.targets ?? [], callTool: ports.callTool, changed: () => questions.bindingsChanged(), logger,
  })
  // Each session manages only the schedules it created (F06): main's copies and each task's (behind the guard
  // above) mount through the role setups below. DSH's scheduler is read on use.
  const ownSchedules = createOwnSchedules({
    owners: scheduleOwners, schedule: () => ctx.get(OWN_SCHEDULE.service), guard: taskTools.register, taskArgument: TASK_TOOL.argument, logger,
  })
  const bridgeOptions = Object.freeze({
    logger: ctx.logger(BRIDGE_LOG.name),
    attachments: () => ctx.get(MAIN.attachments),
    imagesSupported,
    // SEC-M1: read at each (re)registration of a target's tools (volatile fields).
    // An absent or invalid value reads as its default in the bridge (limitsOf), so the bound never lifts.
    toolText: () => settings('toolText'),
    // Every façade derives its tools' block markers from the install's key, so they survive restarts (bridge MARKER).
    markerKey: generated.markerKey,
    // Fishball's high-risk approval gate on every target's approval_answer (asks/high-risk.js).
    guard: createHighRiskGate({
      enabled: () => setting('highRiskNeedsUser') ?? HIGH_RISK.default,
      useApproval: (...args) => questions.useApproval(...args),
      authorize: authorizeApproval,
      inspect: (request, caller) => approvals.inspect(request, caller),
      declined: (request, caller) => questions.declined(request, caller),
      answered: (request, caller) => approvals.answered(request, caller),
    }),
    // The required task start on every target's start tools (bridge/index.js `startTask`). `port` reads the holder
    // on each start because the task board registers and withdraws at any time; while none is held it answers
    // undefined and the bridge refuses the start `board-not-loaded`. No `target` here: each target runtime adds
    // its own epoch after spreading these options.
    taskStart: Object.freeze({ port: taskPorts.port, begin: starts.begin, maybeLost: (target, title) => starts.maybeLost(target, title).some((taskId) => recipients.ofProject(taskId)) }),
    // W03: a task's answer to its worker's request is checked against core's acceptance ledger (events/answers.js)
    // before it is sent. `events` is created below, before any target's façade exists.
    workAnswers: Object.freeze({ check: (request) => events.answers.check(request), answered: (key) => events.answers.answered(key), knownRoot: (request) => events.answers.knownRoot(request), formerWork: (worker) => recipients.formerWork(worker), uncertain: (worker) => events.answers.uncertain(worker), mainMay: authorizeApproval }),
  })
  questions = createQuestionCards({
    table: questionTable, queue, ownsSession: session.ownsSession,
    // A task's cards are its while its Session is bound to that task (C01), read as the bound-task guard reads it.
    taskOf: taskTools.taskOf,
    // C02: a task card's answer goes to the task's own Session, on its own lane, never through main. The board's
    // task -> Session binding must still name the Session that issued the round (read in the same synchronous run as
    // enqueueForTask's own read), so an answer never lands on another Session's lane.
    async enqueueForTask(taskId, events, sessionId) {
      if (recipients.targetOfTask(taskId).sessionId !== sessionId) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      await recipients.enqueueForTask(taskId, events)
      // Sending a stopped task its answers is the owner letting it go on (contracts `ownerContinued`); the lane that
      // holds them would never take them in otherwise.
      if (events.some(({ origin }) => origin === WAKE_ORIGIN.deckClose)) {
        await Promise.resolve(taskPorts.port()?.ownerContinued?.({ taskId, sessionId })).catch((error) => logger.warn(MAIN.text.failed, MAIN.text.taskResume, codeOf(error)))
      }
    },
    // PS1: a Project session's card rounds belong to its committed Project/Session pair and go only on that
    // Project lane (p_default never uses it: main owns Default's cards at call time).
    projectOf: projectOfSession,
    projectSessionOf,
    taskProjectOf: taskProjectOfBoard,
    enqueueForProject,
    // Which cards a Project conversation's deck shows, exactly as the page's own asks frame says it.
    viewerOf: (sessionId) => { const viewers = asksProjectMapping()[ASK_FRAME.viewers]; return Object.hasOwn(viewers, sessionId) ? viewers[sessionId] : null },
    // C04: the owner's answer to a task's card, admitted in its Session, goes to the board's port so a block of that task
    // waiting on exactly that question unlocks. No port yet, or a refusal: rejected, so the outcome waits for a replay
    // (registered above). A port without the method (a board before C04) has no such block to unlock.
    async feedbackAnswered(answered) {
      const port = taskPorts.port()
      if (port === undefined) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      if (typeof port.feedbackAnswered !== 'function') return
      if ((await port.feedbackAnswered(answered))?.ok !== true) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    },
    // An answer's attachments are admitted for the Agent it goes to: the manager's (resumed on demand), a task's
    // own Agent (S05), or a Project's own Agent (resolved under its committed binding when cold).
    resolveAgent: (id) => session.resolveAgent(id, () => activateAnswerAgent(id)),
    logger, waiting: () => waiting, managerSessionId: session.sessionId, copies: answerCopies, commitGate, approvals,
    // Core's private directory under the profile home: it survives a restart.
    imageDirectory: path.join(ctx.get(QUESTION_IMAGE.profileService).home, ...QUESTION_IMAGE.directory),
    // The composer's images and files an answer carries (DSH's attachment and upload services, read on use).
    admitAttachments: createAnswerAttachments({
      attachments: () => ctx.get(MAIN.attachments),
      fileUploads: () => ctx.get(MAIN.fileUploads),
      imagesSupported,
    }).admit,
  })
  // C04/C07: the board's task question cards (isOpen; withdrawTask retracts a closing task's open cards before it unbinds).
  const taskCards = createTaskCardsMember(ctx, questions)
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
  // A task session's own permission requests: its managing session first, then the owner (asks/own-permissions.js).
  const ownPermissions = createOwnPermissions({
    mode: TASK_SESSION.sandbox, isBound: (taskId, sessionId) => taskTools.taskOf(sessionId) === taskId, projectOf: taskProjectOfBoard, sessionOf: projectSessionOf,
    titleOf: (taskId) => taskPorts.port()?.taskTitle?.(taskId) ?? taskId,
    reachable: (projectId) => recipients.standing(recipients.targetOfProject(projectId)).state === WAKE_DRIVER.standing.current,
    enqueueForProject: recipients.enqueueForProject, enqueueForTask: recipients.enqueueForTask, logger,
  })
  ctx.effect(() => ownPermissions.close)
  // Before any plugin can register: only this source may offer approval cards (asks/questions.js liveCards).
  ctx.effect(() => waiting.register(OWN_PERMISSION.source, ownPermissions.cards))
  ctx.effect(() => waiting.onChange(questions.providerChanged))
  /**
   * W03: a connector record queued on `taskId`'s lane. A record queued on main's lane before owners were decided (an
   * upgrade) must not stay pending there too: its unhanded main item is withdrawn, a no-op for every other record.
   */
  async function enqueueWorkForTask(taskId, input) {
    await recipients.enqueueForTask(taskId, input)
    await discardMainWork(input)
  }
  /**
   * PS1-WORKER: a connector record queued on `projectId`'s lane for `taskId`, a task without its own Session: its manager
   * learns of it. Default's lane is main's own: an upgrade's main item of the record has the same identity and reference
   * (events/wake.js `laneTaskOf`), so the enqueue replays it and nothing is withdrawn there.
   */
  async function enqueueWorkForProject(projectId, input, taskId) {
    try { await recipients.enqueueForProject(projectId, input, taskId) } catch (error) {
      void recipients.projectWaits(projectId)
      throw error
    }
    if (projectId !== PROJECT_SESSION.defaultProjectId) await discardMainWork(input)
  }
  /** The unhanded main item of one connector record, once an owner decided later no longer leaves it on main's lane. */
  const discardMainWork = (input) => queue.discard([{ target: MAIN_TARGET, source: input.source, key: input.key }])
  /** `enqueue` of a connector record, then the cards are shown again: it may have ended or replaced an approval card's request. */
  const telling = (enqueue) => async (...args) => { await enqueue(...args); questions.bindingsChanged() }
  const events = createEvents({
    table: ledger,
    link: ports,
    // W03: a work event goes to the task owning its worker (wake-queue/recipients.js `ownerOfWork`), on that task's lane.
    fishball: { enqueueWake: telling(queue.enqueue), enqueueForTask: telling(enqueueWorkForTask), enqueueForProject: telling(enqueueWorkForProject), ownerOf: recipients.ownerOfWork, uncertain: recipients.uncertainWork, present: presentOf, recheck: () => driver.recheck() },
    logger: ctx.logger(EVENTS_LOG.name),
  })
  ctx.effect(() => () => events.close())
  // The page's one live connection (SEAM_PAGE_STREAM), before the targets: their running sessions
  // poll only while a page watches it (targets/sessions.js).
  const page = createPageStream(ctx, logger)
  ctx.effect(() => () => page.dispose())
  // Main's self-drawn icon, before the targets, which offer it to every connector (main-icon/index.js) with main's
  // look: its saved appearance, or the retired logo setting's colour while none is saved (main-icon/look.js).
  const mainIcon = createMainIcon()
  const savedLook = () => ({ [APPEARANCE.setting]: setting('appearance'), [SEAM_BRAND.setting]: setting('brandStyle') })
  targets = createTargets(ctx, {
    tables: targetTables, identityRecords: records, events, recovered: recovery.promise, bridgeOptions, watch: page, mainIcon,
    settings: { clientId, clientMetadataUrl: () => setting('metadataUrl'), name: () => setting('name'), quickAccessUrl: () => setting('quickAccessUrl'), look: savedLook },
    logger: ctx.logger(TARGET_LOG.name),
  })
  ctx.effect(() => mainIcon.onChange(() => targets.offerChanged(OFFER.kind.mainIcon)))
  // A DSH whose address changed or that was removed takes its approval cards' requests with it.
  let epochs = ''
  ctx.effect(() => targets.service.onChange((snapshot) => {
    const now = JSON.stringify(snapshot.targets.map(({ endpointEpoch }) => endpointEpoch))
    if (now === epochs) return
    epochs = now
    questions.bindingsChanged()
  }))
  /** W01: a task scope's work-session tools of every target, each registered through the bound-task guard (S02). */
  function mountWork(tools) {
    // Checked here: a later per-tool failure would only be logged, leaving the task scope silently without tools.
    if (typeof tools?.register !== 'function') throw new TypeError(MAIN.text.workToolsService)
    return targets.mountWork({ register: (definition) => taskTools.register(tools, definition) })
  }
  // 5. Contributions. Each is one X2 registration: only its role's scope receives it (main's, or each task's).
  // A tool registered through the agent's own `tools` goes with the X2 fiber (dsh-tools traces the
  // caller); every target's façade re-registers on its `tools/list`, so the mount's disposer is an
  // effect of that fiber.
  /** A setup that mounts tools into the setup's own scope; `mount(tools)` returns their disposer. */
  const mountingTools = (mount) => (agentCtx) => { agentCtx.effect(() => mount(agentCtx.tools)) }
  ctx.effect(() => service.coreSetup.registerSetup(MAIN.setupId.bridge, mountingTools(targets.mount)))
  // A task Session's own work-session tools (DESIGN §41.1, W01/W02): every target's, each behind the bound-task guard.
  ctx.effect(() => service.coreSetup.registerTaskSetup(MAIN.setupId.work, mountingTools(mountWork)))
  ctx.effect(() => service.coreSetup.registerSetup(MAIN.setupId.message, (agentCtx) => { registerMessageTools(agentCtx.tools) }))
  // C05: main's next natural step carries the task answers copied into its log and not yet read (asks/answer-copies.js).
  ctx.effect(() => service.coreSetup.registerSetup(MAIN.setupId.answerCopies, (agentCtx, live) => answerCopies.install(agentCtx, live)))
  ctx.effect(() => service.coreSetup.registerSetup(MAIN.setupId.questions, (agentCtx, live) => {
    agentCtx.tools.register(questions.toolFor(live.id))
    agentCtx.tools.register(questions.withdrawToolFor(live.id))
  }))
  // A task asks the owner only with Fishball cards (DESIGN §41.2 Q1, C01): its own ask_user and ask_user_withdraw, each
  // behind the bound-task guard (S02), so a card names the calling Session and its own task, never main or another task.
  ctx.effect(() => service.coreSetup.registerTaskSetup(MAIN.setupId.questions, (agentCtx) => {
    for (const definition of questions.taskToolDefinitions()) taskTools.register(agentCtx.tools, definition)
  }))
  // Private skills (K01): all six tools for main; list and read for each task, behind the bound-task guard.
  ctx.effect(() => attachPrivateSkills(ctx, service.coreSetup, { guard: taskTools.register, taskArgument: TASK_TOOL.argument }))
  // Each role's own schedules (F06): main's copies here; a task's in its task role setup (S03), behind the guard.
  ctx.effect(() => service.coreSetup.registerSetup(OWN_SCHEDULE.setupId, mountingTools(ownSchedules.mountMain)))
  ctx.effect(() => service.coreSetup.registerTaskSetup(OWN_SCHEDULE.setupId, mountingTools(ownSchedules.mountTask)))
  // P01: the task role's fixed persona, on create and every resume; the task preset mounts no persona row of its own.
  ctx.effect(() => service.coreSetup.registerTaskSetup(MAIN.setupId.taskPersona, (agentCtx) => { applyTaskPersona(agentCtx.systemPrompt) }))
  // PS1: the Project role's own scope contributions. A Project session talks to the owner with message_user and final
  // replies, asks only with its Fishball cards (never native ask_user_question), receives silent copies of its tasks'
  // card answers, and has its own fixed persona. It has no own_schedule_* or private-skill tools: those stay main's
  // and (private skills read-only) each task's. Direct replies are installed first, as for main.
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectReplies, async (agentCtx, live) => {
    await composeProjectDirectReplies(agentCtx, live, logger)
  }))
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectPersona, (agentCtx) => { applyProjectPersona(agentCtx.systemPrompt) }))
  // Every Project session, nested ones included, gets the safety and status tools of a manager for its own direct tasks'
  // work sessions (contracts `PROJECT_WORK`): every target's, each call refused unless its taskId is a direct task of the caller's Project. The caller
  // is this very Agent while the board still binds its Session to the Project it was set up for; anything else answers
  // no Project, so a call that reaches the definition some other way is refused before anything is sent.
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectWork, (agentCtx, live, identity) => {
    const projectOf = (exec) => (exec?.agent === live && projectOfSession(live.id) === identity.projectId ? identity.projectId : undefined)
    agentCtx.effect(() => targets.mountProject(agentCtx.tools, projectOf))
    // Its tasks' own permission requests, as main's for Default Project below.
    agentCtx.tools.register(ownPermissions.toolFor(projectOf))
    agentCtx.effect(() => driver.onTurnEnd(ownPermissions.turnEnded, projectTarget(live.id)))
  }))
  ctx.effect(() => service.coreSetup.registerSetup(OWN_PERMISSION.setupId, (agentCtx, live) => {
    agentCtx.tools.register(ownPermissions.toolFor((exec) => (exec?.agent === live ? PROJECT_SESSION.defaultProjectId : undefined)))
    agentCtx.effect(() => driver.onTurnEnd(ownPermissions.turnEnded))
  }))
  ctx.effect(() => service.coreSetup.registerTaskSetup(OWN_PERMISSION.setupId, (agentCtx, _live, identity) => ownPermissions.hold(agentCtx, identity)))
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectMessage, (agentCtx) => { registerMessageTools(agentCtx.tools) }))
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectQuestions, (agentCtx, live, identity) => {
    for (const definition of questions.projectToolDefinitions(identity)) agentCtx.tools.register(definition)
  }))
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectAnswerCopies, (agentCtx, live) => answerCopies.install(agentCtx, live)))
  // Undecided managed-session requests at a turn end: one reminder to the Session that owns them, never the user. It
  // names each target's callable answer tool, and leaves out requests its own open card asks about. W04: a request is a
  // task's when its worker's active binding on that target epoch is the task's (the binding W03 routes work events by)
  // and the task's answer check (W03) admits its offer, so a reminder never offers a call the task's answer tool
  // refuses; one answered or ended is nobody's, any other main's. Each role Session reminds only about its own, on its own lane.
  const owners = Object.freeze({
    ownerOf: ({ targetId, endpointEpoch, sessionId }) => recipients.ownerOfWork({ sourceSessionId: sessionId, source: { targetId, endpointEpoch } }),
    check: (request) => events.answers.check(request),
    heldByMain: (request) => events.answers.heldByMain(request),
    ownerDecides: (request) => notFishballs(request),
  })
  /** The Session the board binds `taskId` to now, or undefined when it binds none or cannot be read (`targetOfTask`'s refusals). */
  const taskSessionOf = (taskId) => {
    try { return recipients.targetOfTask(taskId).sessionId } catch (error) {
      if (BINDING_UNREAD.includes(error?.code)) return undefined
      throw error
    }
  }
  /**
   * S05: the task the held board port binds `sessionId` to, or null when none or unreadable.
   */
  function taskIdOfSession(sessionId) {
    const held = taskPorts.port()
    try { return typeof held?.taskIdForSession === 'function' ? held.taskIdForSession(sessionId) : null } catch { return null }
  }
  /**
   * PS1: one prepared conversation's direct-reply cutover boundary for the session route: main's attached manager or a
   * live Project Agent composed by this row. Anything else is null (the route still echoes the requested session id,
   * so the page fails closed on an absent boundary rather than showing ambiguous replies).
   */
  function directReplyOfSession(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return null
    if (sessionId === session.sessionId()) {
      const cutover = session.directReply?.()
      return cutover !== undefined && cutover !== null && cutover.sessionId === sessionId ? cutover : null
    }
    const live = ctx.get(QUESTION_CARD.services.agents)?.get?.(sessionId)
    if (live === undefined) return null
    const cutover = projectReplies.get(live)?.cutover
    return cutover !== undefined && cutover !== null && cutover.sessionId === sessionId ? cutover : null
  }
  /**
   * S05: resume a task's original Session for its wake lane (never main, never a replacement, never ahead of its
   * brief). Undefined leaves the lane waiting quietly for its publication (`WAKE_DRIVER.awaitBinding`).
   */
  async function activateTaskLane(target) {
    const taskId = taskIdOfSession(target.sessionId)
    if (typeof taskId !== 'string' || taskId === '') return WAKE_DRIVER.awaitBinding
    const live = await taskHandoff.resumeForTask({ taskId, sessionId: target.sessionId })
    if (live === undefined) return WAKE_DRIVER.awaitBinding
    // A live Agent whose role setup failed or was skipped (its Session was archived then) is composed now, else nothing would.
    if (!recipients.isTaskAgent(live)) await ensureTaskComposed(live)
    return recipients.isTaskAgent(live) ? live : WAKE_DRIVER.awaitBinding
  }
  /** S05: the task's own Agent for an answer's attachments, resuming its bound Session when cold. */
  async function activateTaskForAnswer(sessionId) {
    const live = ctx.get(QUESTION_CARD.services.agents)?.get?.(sessionId)
    if (live !== undefined) return live
    const taskId = taskIdOfSession(sessionId)
    if (typeof taskId !== 'string' || taskId === '') return undefined
    try {
      return await taskHandoff.resumeForTask({ taskId, sessionId })
    } catch (error) {
      logger.warn(MAIN.text.failed, MAIN.text.taskResume, codeOf(error))
      return undefined
    }
  }
  /** PS1: the non-Default Project the held board port binds this Session to, or null when none/unreadable. */
  function projectIdOfSession(sessionId) {
    try {
      const held = taskPorts.port()
      const projectId = typeof held?.projectIdForSession === 'function' ? held.projectIdForSession(sessionId) : null
      return typeof projectId === 'string' && projectId.trim() !== '' && projectId !== PROJECT_SESSION.defaultProjectId ? projectId : null
    } catch { return null }
  }
  /**
   * PS1: resume a Project's original Session for its wake lane (never a replacement, never main, never ahead of
   * its brief). Undefined leaves the lane waiting quietly for its publication (`WAKE_DRIVER.awaitBinding`).
   */
  async function activateProjectLane(target) {
    const projectId = projectIdOfSession(target.sessionId)
    if (projectId === null) return WAKE_DRIVER.awaitBinding
    // A Project archived in DSH stays suspended: its lane cannot activate or compose a session until unarchive.
    if (archivedSession(target.sessionId)) return WAKE_DRIVER.awaitBinding
    return (await resumeProjectAgent(projectId, target.sessionId)) ?? WAKE_DRIVER.awaitBinding
  }
  /** PS1: a Project Session's own Agent for an answer's attachments, resuming its bound Original Session when cold. */
  async function activateProjectForAnswer(sessionId) {
    const projectId = projectIdOfSession(sessionId)
    if (projectId === null) return undefined
    // An archived Project stays suspended: an attachment answer to one of its cards must never compose or resume
    // the archived Project Agent (the card stays open and answerable without attachments; unarchive resumes it).
    try { if (archivedSession(sessionId) === true) return undefined } catch { return undefined }
    try {
      return await resumeProjectAgent(projectId, sessionId)
    } catch (error) {
      logger.warn(MAIN.text.failed, MAIN.text.projectResume, codeOf(error))
      return undefined
    }
  }
  /** An answer's attachments resolve the issuing Agent: main, a task's or a Project's own (S05/PS1). */
  async function activateAnswerAgent(sessionId) {
    const live = await activateTaskForAnswer(sessionId)
    return live !== undefined ? live : activateProjectForAnswer(sessionId)
  }
  /**
   * S05: whether a task lane has no pending, continuable, executing or in-flight handoff work, so the board's
   * restart recovery may queue one task fact without competing with the queue or a live Session.
   */
  function taskRecoverableFor(taskId) {
    try {
      if (typeof taskId !== 'string' || taskId === '') return false
      const held = taskPorts.port()
      if (typeof held?.taskSessionIdFor !== 'function' || typeof held?.taskIdForSession !== 'function') return false
      const sessionId = held.taskSessionIdFor(taskId)
      if (typeof sessionId !== 'string' || sessionId === '' || taskIdOfSession(sessionId) !== taskId) return false
      const target = taskTarget(sessionId)
      if (recipients.standing(target).state !== WAKE_DRIVER.standing.current) return false
      if (briefGate.holding(sessionId)) return false
      const agents = ctx.get(QUESTION_CARD.services.agents)
      if (typeof agents?.get === 'function' && agents.get(sessionId) !== undefined) return false
      return driver.laneQuiet(target) === true
    } catch { return false }
  }
  /**
   * One watcher of `live`'s turn ends on its own lane (`onTurnEnd`, `enqueueWake`), reminding about `scope`'s requests.
   * It reads only `live`'s own cards (C01): the owner's list also holds other Sessions' cards, which this Session
   * neither asked nor may withdraw, so another's card about a request never quiets this Session's reminder.
   */
  const watchRequests = (agentCtx, live, lane) => watchPendingRequests({
    agentCtx, agent: live, cards: () => questions.list().filter(({ sessionId }) => sessionId === live.id), logger, ...lane,
    targets: { list: () => targets?.service.list(), callTool: ports.callTool, toolName: (source, rawName) => targets?.toolName(source, rawName) },
  })
  ctx.effect(() => service.coreSetup.registerSetup(MAIN.setupId.pendingRequests, (agentCtx, live) => watchRequests(agentCtx, live, {
    onTurnEnd: driver.onTurnEnd, enqueueWake: queue.enqueue, scope: new RequestScope(owners),
  })))
  ctx.effect(() => service.coreSetup.registerTaskSetup(MAIN.setupId.pendingRequests, (agentCtx, live, { taskId }) => watchRequests(agentCtx, live, {
    onTurnEnd: (listener) => driver.onTurnEnd(listener, taskTarget(live.id)),
    enqueueWake: (input) => recipients.enqueueForTask(taskId, input),
    // The board's binding of the task must still name this very Session when the reads return (a resumed or replaced
    // Session has its own watcher); an unreadable binding is no binding.
    scope: new TaskRequestScope({ ...owners, taskId, isBound: () => taskSessionOf(taskId) === live.id }),
  })))

  // Install all settlement handlers before even native session creation can request a replay.
  driver.registerSource(pluginNotices(ctx, () => published))
  driver.registerSource(connectorSourceView(events.wakeSource))
  for (const source of questions.wakeSources) driver.registerSource(source)
  driver.registerSource(ownPermissions.wakeSource)
  driver.registerSource({
    origin: WAKE_ORIGIN.pendingRequest,
    // Main's reminders are current for the recorded manager session. A task's (W04) lane is its Session's, the one its key
    // was made from, so this only guards a key that names another Session; it never retires a task's reminder.
    isCurrent: (record) => record.key.startsWith(PENDING_REQUESTS.key(record.target.sessionId ?? session.recordedId(), '')),
    settle() {},
  })
  driver.registerSource({
    origin: WAKE_ORIGIN.heartbeat,
    isCurrent(record) {
      const live = published
      return live !== undefined && live.ctx.bail(WAKE.heartbeatView, live)?.isCurrent(record) === true
    },
    settle() {},
  })

  // Board migration needs journal ownership (including terminal keys), not just queue membership.
  const journalReady = Promise.withResolvers()
  // B05: each task Session's own turn ends, tagged with the task the role setup initialised it as (never a lookup), for
  // the board's follow-ups and Stop on that task's lane.
  const taskTurns = createTaskTurns(warn(MAIN.text.taskTurnEnd))
  ctx.effect(() => service.coreSetup.registerTaskSetup(MAIN.setupId.taskTurns, (agentCtx, live, { taskId }) => {
    agentCtx.effect(() => driver.onTurnEnd((fact) => taskTurns.publish(taskId, fact), taskTarget(live.id)))
  }))
  // PS1: each Project Session's own turn ends, tagged with its committed projectId (the role setup identity, never a
  // lookup), for the board's Project follow-ups and Stop on that Project's lane.
  const projectTurns = createProjectTurns(warn(MAIN.text.projectTurnEnd))
  ctx.effect(() => service.coreSetup.registerProjectSetup(MAIN.setupId.projectTurns, (agentCtx, live, { projectId }) => {
    agentCtx.effect(() => driver.onTurnEnd((fact) => projectTurns.publish(projectId, fact), projectTarget(live.id)))
  }))
  const boardQueue = createBoardQueue({
    ctx, driver, queue, migration, imported: journalReady.promise, journal: service.journal, warn: warn(WAKE.projection),
    // L02: the board's facts for one task (the owner's send-back) go only to that task's Session, through Q03's entry.
    enqueueForTask: recipients.enqueueForTask,
    taskTurns,
    // PS1: Project-lane manager facts are stamped per record ({projectId, taskId}) by the recipients port.
    enqueueForProject: recipients.enqueueForProject,
    withdrawProjectTask: recipients.withdrawForProjectTask,
    projectTurns,
    taskRecoverable: taskRecoverableFor,
    opened: (isLive) => { boardOpening.isLive = isLive },
    boardChanged: () => { void events.republish(); void taskGate.resumeSchedules() },
  })

  // Cordis traces the caller through both levels. Accessors let it wrap nested services
  // without violating the proxy invariant for a frozen data property.
  const instance = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    apiVersion: MAIN.apiVersion,
    get manager() { return service.manager },
    get events() { return events.service },
    get [BOARD_QUEUE.member]() { return boardQueue },
    get [DIRECT_CHANNELS.member]() { return channels.service },
    // Additive in apiVersion 2 (S03): the board's task-session creation (task-sessions-member.js).
    get [TASK_SESSIONS.member]() { return taskSessions },
    // Additive in apiVersion 2 (C04, C07): the board's task card member, isOpen and withdrawal before close (asks/task-cards.js).
    get [TASK_CARDS.member]() { return taskCards },
    // Additive in apiVersion 2 (PS1): the board's Project-session capability (contracts projectSessions).
    get [PROJECT_SESSIONS.member]() { return projectSessions },
    // Core-row internal lookup for the session route's per-session direct-reply boundary (main or Project).
    get [MAIN.sessionDirectReply]() { return directReplyOfSession },
    waiting: Object.freeze({ register: waiting.register }),
    // Additive in apiVersion 2: the task board's one port (contracts `taskPort`).
    taskPort: Object.freeze({ register: taskPorts.register }),
    // Additive in apiVersion 2: register a task-role tool behind the bound-task guard (contracts `taskTools`), and
    // (W01) mount a task scope's work-session tools of every target, each registered behind that same guard, so the
    // façade's board check always runs for the caller's own task.
    taskTools: Object.freeze({
      register: taskTools.register,
      mountWork,
    }),
    bridge: targets.targetBound.bridge,
    attention: targets.targetBound.attention,
    // Additive in apiVersion 2: the page stream's topic registry (SEAM_PAGE_STREAM.member).
    [SEAM_PAGE_STREAM.member]: Object.freeze({ register: page.register }),
    // Additive in apiVersion 2 (project icon): the board sets main's self-drawn icon (contracts `mainIcon`).
    [MAIN_ICON.member]: Object.freeze({ set: mainIcon.set }),
    [UI_SEAM.member]: Object.freeze({
      managerSessionId: () => session.sessionId(),
      [SEAM_TARGETS.member]: targets.service,
    }),
  })
  // Install the native resume hook as soon as its contributions are registered.
  await session.start()
  // Before app ready, converge the parent's epoch so the hosted attach cannot probe a record
  // core is about to retire (the instance waits for childReadiness).
  await targets.settled()
  const status = createStatus(ctx, { targets: targets.service, brand: () => setting('brandStyle'), mainIcon })

  // 6. routes. Without DSH's web listener there is no web callback; Connect then uses the loopback one.
  const webServer = ctx.get(MAIN.webServer)
  const webCallback = webServer === undefined ? undefined : createWebCallback({ webServer })
  if (webCallback !== undefined) ctx.effect(() => () => webCallback.dispose())
  ctx.effect(() => registerTargetRoutes(ctx, targets, { callbackFor: (request) => webCallback?.callbackFor(request) }))
  ctx.effect(() => registerCheckToolRoutes(ctx))
  ctx.effect(() => registerExposureRoutes(ctx, { clientModules: () => ctx.get(EXPOSURE.probe.clientModules) }))
  const frame = () => {
    const rows = waiting.list()
    return {
      managerSessionId: session.sessionId() ?? null, ...questions.deck(), cards: questions.list(),
      ...(rows.length > 0 ? { rows } : {}), ...asksProjectMapping(),
    }
  }
  const onChange = (fn) => {
    const offCards = questions.onChange(fn)
    const offManager = session.onChange(() => fn())
    return () => { offCards(); offManager() }
  }
  ctx.effect(() => registerAskRoutes(ctx, { service: questions, frame, onChange }))
  ctx.effect(() => page.register(SEAM_PAGE_STREAM.topic.asks, { frame, onChange }))

  // The two services (K3 index.d.ts, MULTI-0 apiVersion 2; F-STATUS).
  ctx.provide(MAIN.service, instance)
  // From when the board can attach (dependants get the service once this row is active, not at `provide`): without
  // one, main's look stops waiting for its drawing (main-icon/look.js).
  ctx.inject([MAIN.service], () => { mainIcon.awaitBoard() })
  ctx.effect(() => mainIcon.dispose)
  ctx.provide(STATUS_MODEL.serviceName, status)

  followSettings(ctx, { targets, session, taskModel, taskModels, projectModels, setting, savedLook, clientId, warn })

  // The instance must be discoverable for plugins to register. Publication to the driver is
  // separate: do not dispatch while the ledger, journal or legacy answer claims are restoring.
  async function recover() {
    await targets.settled()
    await queue.replayOutcomes()
    // Only pre-upgrade work shares the persisted window; new arrivals use queue.enqueue.
    // Retry on rejection, not on retained projections (module header).
    await events.importLegacy(migration)
    // Best effort, never rejects (interception.js recover). Interceptors registered on attach, before
    // app ready, so the board's returns are re-offered to it; its import below is not a precondition.
    await events.recover()
    recovery.resolve()
    // Refusal isolates the journal: the board sees unknown ownership and quarantines its copies.
    if (legacy !== null) {
      const id = session.recordedId()
      if (id && legacy.length) {
        const evidence = await coldLegacyEvidence(ctx.get(WAKE.persistence), id, legacy)
        await service.importLegacy({ evidence })
      }
      // Without a recorded session, resumePending itself imports the journal with no evidence.
      await service.resumePending()
    }
    journalReady.resolve()
    await questions.recover((id) => ctx.get(QUESTION_CARD.services.agents)?.get(id))
    if (closed) return
    await driver.start()
    service.markReady()
  }
  // Recovery is idempotent. Keep a single retry until publication succeeds or this row retires.
  let started = false, closed = false, retry
  ctx.effect(() => () => { closed = true; clearTimeout(retry) })
  function attempt() {
    if (closed) return
    void recover().catch((error) => {
      if (closed) return
      warn(WAKE.recovery)(error)
      retry = setTimeout(attempt, WAKE_DRIVER.retryMs)
      retry.unref?.()
    })
  }
  const ready = () => {
    if (started || closed) return
    started = true
    attempt()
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
 * The one task port core holds (contracts `fishballInstance.taskPort`, `FishballTaskPort`). `register` throws
 * a `TypeError` while a port is held and then registers nothing, so the held port stays. Its returned function
 * withdraws only its own registration: a late or repeated call never removes a port registered after it.
 * `registered()` runs after each accepted registration (W03), `withdrawn()` after the held port is withdrawn (C01).
 */
function taskPortHolder(registered, withdrawn) {
  let held
  let seen = false
  return Object.freeze({
    /** The port held now, or undefined. */
    port: () => held?.port,
    /** Whether a board registered in this process, so a missing port now is one that is rebinding. */
    seen: () => seen,
    register(port) {
      if (held !== undefined) throw new TypeError(MAIN.text.taskPortHeld)
      const registration = { port }
      held = registration
      seen = true
      registered()
      return () => {
        if (held !== registration) return
        held = undefined
        withdrawn()
      }
    },
  })
}

/**
 * Replay DSH's splices for both native and cold opens. Only explicit cancellation has an
 * outcome: claiming removes the input BEFORE user/message, so an interrupted claim must
 * remain importable. A replacement can reuse the same id; admission always wins.
 * Use the live inbox when supplied to identify copies safe to remove after import.
 */
export function legacyEvidence(legacy, messages, events) {
  const owners = new Map(legacy.map(({ notificationId, pluginId }) => [notificationId, pluginId]))
  const owned = (message) => owners.has(message.id) && isPluginNoticeFrom(message, owners.get(message.id))
  const inbox = { [INBOX_SPLICE.target.turn]: [], [INBOX_SPLICE.target.step]: [] }
  const admitted = new Set()
  const departures = new Map()
  for (const { type, data } of events) {
    if (type === HOST.userMessage && owners.has(data?.id)) admitted.add(data.id)
    if (type !== INBOX_SPLICE.event) continue
    const taken = inbox[data.target].splice(data.start, data.removedCount ?? 0, ...data.inserted)
    for (const message of taken) if (owned(message)) departures.set(message.id, data.outcome)
    for (const message of data.inserted) if (owned(message)) departures.delete(message.id)
  }
  const parked = new Set()
  for (const message of messages ?? Object.values(inbox).flat()) {
    if (owned(message) && !admitted.has(message.id)) parked.add(message.id)
  }
  const removed = new Set()
  const interrupted = new Set()
  for (const [id, outcome] of departures) {
    if (admitted.has(id) || parked.has(id)) continue
    if (outcome === INBOX_SPLICE.canceled) removed.add(id)
    else interrupted.add(id)
  }
  return Object.freeze({ admitted, parked, removed, interrupted })
}

/** Inspect the recorded session without creating or waking it. Replay both inboxes: a later
 * removal or admission beats an earlier insertion. A failed read must not commit an empty import. */
async function coldLegacyEvidence(persistence, id, legacy) {
  if (!await persistence.stat(id)) return NO_LEGACY_EVIDENCE
  const handle = await persistence.open(id, WAKE.read)
  try {
    const { events } = await handle.read()
    return legacyEvidence(legacy, undefined, events)
  } finally { await handle.close() }
}

/** Old connector batches used the first key for the id, but the ledger must own every member. */
function removeLegacyCopies(live, ledger) {
  for (const message of restoredMessages(live)) {
    // A retired engine's pending occurrence is dropped undelivered; its stamp alone identifies it,
    // so the old store is never opened. Native (unstamped) schedules stay.
    if (isLegacyScheduleOccurrence(message)) { live.inbox.remove(message.id); continue }
    if (message.source?.kind !== WAKE_SOURCE.legacy.eventBatch) continue
    const items = decodeWakeSource(message)
    if (items.length && items.length === message.source.events?.length && message.id === messageIdOf(items[0].key)
      && items.every(({ key }) => ledger.get(key)?.key === key)) live.inbox.remove(message.id)
  }
}

/** X10 plugin records are a projection of verified admission, never an enqueue receipt.
 * Reapply only to the log that admitted the notice; replay can follow a session clear. */
function pluginNotices(ctx, current) {
  return {
    origin: WAKE_ORIGIN.plugin,
    isCurrent: () => true,
    async settle(record, outcome) {
      const entry = noticeRecord(record)
      if (!entry || outcome !== WAKE_STORE.outcome.admitted) return
      const log = current()?.session
      if (!log) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      let admitted = false
      let recorded = false
      for (const event of log.snapshotEvents()) {
        if (event.type === entry.type && pluginRecordOf(event)?.data?.notificationId === entry.data.notificationId) recorded = true
        if (event.type === HOST.userMessage && decodeWakeSource(event.data).some((item) => !item.legacy
          && item.seq === record.seq && item.source === record.source && item.key === record.key)) admitted = true
      }
      if (!admitted) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      if (!recorded) appendPluginRecord(log, entry.type, entry.data)
      // The driver tracks this projection at session/flush. Never reenter that same barrier.
      await ctx.get(WAKE.persistence).flush()
    },
  }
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
 * fields and this DSH's default model through DSH's loader event, the instance's child settings
 * through the settings document event. The loader event reaches only listeners on the updated
 * row's own fiber, so the default-model follower listens globally while the row's own fields keep
 * the local listener; each change is compared with the last value seen, so an unrelated save
 * changes nothing.
 */
function followSettings(ctx, { targets, session, taskModel, taskModels, projectModels, setting, savedLook, clientId, warn }) {
  // The effective id, so saving the generated one at the first start is no change.
  const snapshot = () => JSON.stringify([setting('metadataUrl'), clientId()])
  let linkKey = snapshot()
  let nameKey = JSON.stringify(setting('name'))
  const quickAccessChanged = changeOf(() => setting('quickAccessUrl'))
  const lookChanged = changeOf(() => JSON.stringify(savedLook()))
  const changed = () => {
    const nextLink = snapshot()
    const nextName = JSON.stringify(setting('name'))
    const link = nextLink !== linkKey
    const name = nextName !== nameKey
    linkKey = nextLink
    nameKey = nextName
    // The instance's target (the parent's URL) and its presence are read by the collection itself.
    targets.settingsChanged({ link, name, quickAccess: quickAccessChanged(), look: lookChanged() })
  }
  ctx.on(MAIN.event.volatileUpdate, changed)
  ctx.on(MAIN.event.settingsUpdated, changed)
  // The DSH default model can change on another row's fiber, so its own follower is global; an
  // unrelated volatile save compares equal and does nothing.
  // Tasks compare their own source: a default change behind a set task-session model is no change for them.
  const defaultChanged = changeOf(() => JSON.stringify(defaultModelOf(ctx)))
  const taskModelChanged = changeOf(() => JSON.stringify(taskModel()))
  const modelChanged = () => {
    const applied = [
      ...(defaultChanged() ? [session.applyModel(), projectModels.changed()] : []),
      ...(taskModelChanged() ? [taskModels.changed()] : []),
    ]
    for (const apply of applied) void apply.catch(warn(MAIN.text.model))
  }
  // DSH updates the default model's volatile config references on the `agent-default-model` fiber
  // and emits `loader/volatile-update` filtered to that fiber; Fishball's own row must receive it
  // globally to follow a default saved by DSH's own picker or by core's settings form.
  ctx.on(MAIN.event.volatileUpdate, modelChanged, { global: true })
  ctx.on(MAIN.event.settingsUpdated, modelChanged)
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
