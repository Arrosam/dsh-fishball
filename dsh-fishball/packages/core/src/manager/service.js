/**
 * `fishballInstance.manager` (X1, X1a, X2, X10, X11; V3 F-WIRE, was the V2 child's X0-C service in
 * src/slim/child/extensions.js). Only the manager member lives here: the main row composes the
 * service object (apiVersion, events, ui, bridge) around it. Transport adapters own MCP names,
 * authentication and routing.
 *
 * Wake queue (owner-approved design docs/design/wake-queue, card E): only the one queue starts an
 * automatic manager turn. This service is its extension ingress: `enqueueWake` validates an
 * extension's occurrences and hands them to the queue port, `onTurnEnd` forwards the driver's turn
 * facts, and `notify` is the legacy adapter onto the same port (waking notices become ordinary or
 * immediate wakes by origin, non-waking ones context, D2). Neither acceptance path activates the
 * session, sends to it, flushes it or reads its inbox: storage (the notice journal's writer) and
 * session waits are separate, so a stuck session never holds a producer.
 */
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { open, rename, writeFile } from 'node:fs/promises'
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { NOTICES, observeProducers, NO_LEGACY_EVIDENCE, WakeRefusal, callerOf, coreWakeInputOf, journalImports, mapInputs, noticeEventOf, noticeInputOf, ownedRegistration, wakeInputOf } from '../wake-queue/notices.js'
import { PENDING_REQUESTS, reminderKeyOfLegacy } from './pending-requests.js'
import { journalLimits } from './journal-limits.js'
import { ownerInputBlocks } from './owner-input.js'
import { answerCopies } from '../asks/answer-copies.js'
import { isProjectId, isTaskId, sessionIdentity } from './roles.js'
import { PROJECT_SESSION } from '../../contracts/constants.js'
import { MAIN_TARGET } from '../wake-queue/store.js'

const MANAGER_SERVICE = Object.freeze({
  logger: 'fishballInstance',
  file: 'notify-keys.jsonl', fileMode: 0o600, encoding: 'utf8', tempSuffix: '.tmp', missingFile: 'ENOENT',
  services: Object.freeze({ profileContext: 'profileContext' }),
  /**
   * A notice's durable states (pending: journaled, not yet in the queue; accepted: the queue holds it),
   * and the legacy receipts notify() resolves to: queued (stored as a wake), held (stored as context)
   * and duplicate (already known). None is a DSH receipt (ARCH "Input contract").
   */
  state: Object.freeze({ pending: 'pending', accepted: 'accepted' }),
  receipt: Object.freeze({ queued: 'queued', held: 'held', duplicate: 'duplicate' }),
  /** The DSH session event userTexts reads. */
  event: Object.freeze({ userMessage: 'user/message' }),
  userSourceKind: 'user',
  textBlock: 'text',
  retiredGuardedNoticePlugin: 'fishball-taskboard',
  retiredStatusNotices: Object.freeze({
    pluginId: 'fishball-core',
    // Match the IDs of the two former status producers, not the notice text.
    key: /^fishball-status:(?:guards:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|manager-tools:[\da-f]{64})$/,
  }),
  /** ExtensionError codes and members. */
  code: Object.freeze({ queueUnavailable: 'durable-queue-unavailable', closed: 'closed' }),
  member: Object.freeze({
    setup: 'manager.registerSetup', taskSetup: 'manager.registerTaskSetup', projectSetup: 'manager.registerProjectSetup',
    setupTask: 'service.setupTask', setupProject: 'service.setupProject', notify: 'manager.notify', ensure: 'manager.ensureSession', clear: 'manager.clearSession',
    enqueue: 'manager.enqueueWake', turnEnd: 'manager.onTurnEnd', importLegacy: 'service.importLegacy',
    sessionChange: 'manager.onSessionChange',
  }),
  boundsMessage: 'userTexts requires nonnegative integer bounds',
  listenerMessage: 'onTurnEnd requires a listener function',
  sessionListenerMessage: 'onSessionChange requires a listener function',
  setupLabel: 'fishball-core-manager: setup',
  taskReleaseLabel: 'fishball-core-manager: task release',
  taskIdMessage: 'setupTask requires a non-blank taskId',
  projectIdMessage: 'setupProject requires a non-blank projectId',
  projectReleaseLabel: 'fishball-core-manager: project release',
  taskReleaseFailed: 'task setup disposal rejected (%s, task %s); other sessions keep theirs',
  projectReleaseFailed: 'project setup disposal rejected (%s, project %s); other sessions keep theirs',
  abstractCurrent: 'SetupState.current is defined by each role',
  taskChangedMessage: 'setupTask cannot change the task of an initialised task session',
  projectChangedMessage: 'setupProject cannot change the project of an initialised project session',
  releaseFailed: 'manager setup disposal rejected (%s); registration withdrawn',
  turnEndLabel: 'fishball-core-manager: turn-end listener',
  sessionChangeLabel: 'fishball-core-manager: session listener',
  /** The notice journal's name in the queue's migration record (migration.js importSource). */
  migrationSource: 'notice-journal',
  /** Why a pre-queue pending-request reminder is quarantined: its historical key is malformed or names another session. */
  unownedReminder: 'pending-request-key-unowned',
  tooLarge: 'notice journal %s is %s bytes, over its %s-byte start-up bound (noticeJournal.maxMiB); notices are unavailable until a restart with a smaller file or a higher noticeJournal.maxMiB',
})

export class ExtensionError extends Error {
  constructor(code, member) {
    super(`${member}: ${code}`)
    this.name = 'ExtensionError'
    this.code = code
    this.member = member
  }
}

/** A serial section: each `fn` starts after the previous one settled; a failure never poisons the next. */
function createSerial() {
  let tail = Promise.resolve()
  return (fn) => {
    const result = tail.then(fn)
    tail = result.catch(() => {})
    return result
  }
}

/**
 * Create the manager service over one row context.
 *
 * @param {object} ctx - the owning row's Cordis context (`get`, `on`, optional `logger`).
 * @param {object} [options]
 * @param {{enqueue(events: object|object[]): Promise<void>}} [options.queue] the wake queue's port
 *   (S/wake-queue/queue.js): records contracts CoreWakeInput occurrences durably, an array in one
 *   all-or-none update, and rejects with a WAKE_REFUSAL `code`. Without it every wake is refused
 *   `wake-unavailable`.
 * @param {{owns(kind: string, owner: object): boolean}} [options.channels] private direct-channel registry
 * @param {{importSource: Function}} [options.migration] the queue's import coordinator
 *   (S/wake-queue/migration.js createMigration) for the one-time journal conversion (importLegacy).
 * @param {{onTurnEnd(listener: Function): () => void, pauseDispatch?(paused: boolean, target: object): void}} [options.turns] the driver's turn facts
 *   (S/wake-queue/driver.js); without it `onTurnEnd` is refused `wake-unavailable`.
 * @returns {{manager: Readonly<object>, coreSetup: Readonly<object>, clearSession(): Promise<string>, setup(agentCtx: object, live: object): Promise<void>,
 *   setupTask(agentCtx: object, live: object, request: {taskId: string}): Promise<void>, releaseTask(live: object): Promise<void>,
 *   setupProject(agentCtx: object, live: object, request: {projectId: string}): Promise<void>, releaseProject(live: object): Promise<void>,
 *   unpublished(live: object): void, start(): Promise<void>, close(): void,
 *   markReady(): void, resumePending(): Promise<void>, importLegacy(options?: {evidence?: {admitted, parked, removed, interrupted?}}): Promise<string[]>,
 *   journal(key: string): boolean|null, legacyKey(notificationId: string): string|undefined,
 *   legacyJournal(): readonly Readonly<{notificationId: string, pluginId: string}>[]|null,
 *   bind(session: {activate: Function, activateAttached: Function, clear: Function, sessionId: Function, onChange: Function, ownsSession?: Function, exclusivePrincipalKind?: Function}): void}}
 *   setup is the manager session's option of the same name (main role); setupTask is the task-session
 *   factory's (task-session.js, task role); bind takes the manager session (src/manager/session.js)
 *   before anything activates it.
 */
export function createManagerService(ctx, { journal = () => undefined, queue, turns, channels, migration, taskWakes } = {}) {
  observeProducers(ctx)
  const { state: STATE, receipt: RECEIPT, code: CODE, member: MEMBER } = MANAGER_SERVICE
  const filename = path.join(ctx.get(MANAGER_SERVICE.services.profileContext).home, MANAGER_SERVICE.file)
  const logger = ctx.logger?.(MANAGER_SERVICE.logger)
  const registrations = new Set()
  const taskRegistrations = new Set()
  const projectRegistrations = new Set()
  /** Live task Agents and their setup ledgers (TaskState), one per Agent instance. */
  const tasks = new Map()
  /** Live Project Agents and their setup ledgers (ProjectState), one per Agent instance. */
  const projects = new Map()
  const warned = new Set()
  const notices = new Map()
  const evictable = new Set()
  /** Only an entry the queue holds may evict: a pending or still-held one must stay to be imported. */
  function remember(entry) {
    notices.delete(entry.dedupeKey)
    notices.set(entry.dedupeKey, entry)
    evictable.delete(entry.dedupeKey)
    if (entry.state === STATE.accepted && !entry.holding) evictable.add(entry.dedupeKey)
  }
  let session
  let current
  // READY gate (final scope §4 READY): `readiness` is resolved only by this generation's
  // actual appReady.onReady (markReady). close(), the disposal path a failed or replaced
  // generation also takes, rejects every page-open wait in `releases` at once, whether it is
  // still before ready or joined to an activation a disposed session may never complete.
  // Per-call releases, each removed when its wait settles, keep no reaction alive for the
  // generation's lifetime, as a shared retirement promise would per POST. One gate per
  // createManagerService call is the generation fence: a restart builds a new service with a
  // fresh gate, so an old signal can neither ready the new generation nor be inherited by it.
  // No timer: a signal that never fires leaves page-open ensures honestly pending.
  const readiness = Promise.withResolvers()
  const releases = new Set()
  // The journal writer never waits for activation, host persistence, or the queue writer.
  const writer = createSerial()
  let dirty = false
  let linked = false
  let closed = false
  /** Records in the journal file (complete lines), to tell its superseded records from its live ones. */
  let records = 0
  /** Start-up found the journal over `noticeJournal.maxMiB`: every journal use is refused until a restart. */
  let refused = false
  const sessionId = () => session?.recordedId?.() ?? session?.sessionId?.() ?? current?.live.id

  async function syncFile(file) {
    const handle = await open(file, 'r')
    try { await handle.sync() } finally { await handle.close() }
  }
  /** Refuse every journal use while start-up refused the file: it is never read, rewritten or appended to. */
  function requireJournal() {
    if (refused) throw new ExtensionError(CODE.queueUnavailable, MEMBER.notify)
  }
  async function compact() {
    requireJournal()
    const temp = filename + MANAGER_SERVICE.tempSuffix
    await writeFile(temp, [...notices.values()].map((entry) => JSON.stringify(entry) + '\n').join(''), { mode: MANAGER_SERVICE.fileMode })
    await syncFile(temp)
    await rename(temp, filename)
    await syncFile(path.dirname(filename))
    linked = true
    dirty = false
    records = notices.size
  }
  async function append(entry) {
    // A failed write never becomes success in memory. Reconcile the whole snapshot
    // before another append if an earlier write/rename had an uncertain outcome.
    requireJournal()
    if (dirty) await compact()
    dirty = true
    const handle = await open(filename, 'a', MANAGER_SERVICE.fileMode)
    try {
      await handle.writeFile(JSON.stringify(entry) + '\n')
      await handle.sync()
    } finally { await handle.close() }
    records += 1
    // Appending changes the inode, not its directory entry. Sync the directory
    // only to establish the initial link (and after compaction's rename).
    if (!linked) {
      await syncFile(path.dirname(filename))
      linked = true
    }
    remember(entry)
    dirty = false
  }
  /**
   * Drop the oldest evictable keys back to the limit once they pass it by the slack (journal-limits.js
   * says why the slack). Evicted entries are already accepted, so dropping them only shortens the dedupe
   * window; the journal is rewritten by the caller's compaction. Returns whether anything was dropped.
   */
  function trim({ keys, compactAbove }) {
    if (evictable.size <= compactAbove) return false
    while (evictable.size > keys) {
      const key = evictable.values().next().value
      evictable.delete(key)
      notices.delete(key)
    }
    return true
  }
  /**
   * Compact when keys are trimmed, or when the file holds more superseded records than the slack: each
   * notice appends several records (pending, accepted, released) and held notices never evict,
   * so counting keys alone would let the file grow without a rewrite. With both rules the file stays
   * within its live entries plus the slack, and each rewrite is paid for by at least `slack` appends.
   */
  function save(entry) { return writer(() => saveNow(entry)) }
  async function saveNow(entry) {
    await append(entry)
    const limits = journalLimits(journal())
    const trimmed = trim(limits)
    if (trimmed || records - notices.size > limits.slack) {
      dirty = true
      await compact()
    }
  }
  /** The whole journal, or undefined when there is none or it is over the start-up bound (then refused). */
  async function readJournal() {
    let handle
    try { handle = await open(filename, 'r') } catch (error) { if (error.code === MANAGER_SERVICE.missingFile) return; throw error }
    try {
      // Checked on the open handle, so the size read is the file read. Only this service writes it.
      const { size } = await handle.stat()
      const { maxBytes } = journalLimits(journal())
      if (size > maxBytes) {
        // Core's other parts keep running; only the journal's users are refused (requireJournal).
        logger?.warn(MANAGER_SERVICE.tooLarge, filename, size, maxBytes)
        refused = true
        return
      }
      return await handle.readFile(MANAGER_SERVICE.encoding)
    } finally { await handle.close() }
  }
  async function start() {
    const text = await readJournal()
    if (text === undefined) return
    // Only complete JSONL records were committed. An interrupted final append
    // cannot have reached queueing; a lost accepted marker is reconciled by ID.
    const lines = text.split('\n')
    if (lines.pop() !== '') dirty = true
    for (const line of lines) {
      if (!line) continue
      records += 1
      const entry = JSON.parse(line)
      const retired = MANAGER_SERVICE.retiredStatusNotices
      // Skip retired notices without rewriting the queue during a live reload. Messages already
      // delivered remain in session history; normal compaction can drop the skipped rows later.
      if (entry.pluginId === retired.pluginId && retired.key.test(entry.dedupeKey)) continue
      // A pending v2 board wake required its scheduler guard. Preserve the dedupe receipt,
      // but never replay the notice without that guard. Do not alter admitted notices.
      if (entry.pluginId === MANAGER_SERVICE.retiredGuardedNoticePlugin && entry.wake === true && entry.guarded === true && entry.state === STATE.pending) {
        remember({ ...entry, state: STATE.accepted, holding: false, wake: false, retired: true })
        dirty = true
      } else remember(withNotificationId(entry))
    }
    // `records` now counts the file's lines, so the first save applies the compaction rules to it; start-up
    // itself rewrites only when it must (as before), never during a live reload for size alone.
    if (dirty) await compact()
  }
  /** A pre-queue entry's stable notification id was its message's id; a new entry has its own. */
  const withNotificationId = (entry) => (entry.notificationId !== undefined ? entry : { ...entry, notificationId: entry.message?.id })
  function warn(pluginId, member) {
    const key = JSON.stringify([pluginId, member])
    if (warned.has(key)) return
    warned.add(key)
    logger?.warn('extension callback failed (%s, %s)', pluginId, member)
  }
  /**
   * One Agent instance's setup ledger (split task S03): the identity its callbacks receive, its mounts
   * by registration (each slot holds its in-flight cancel and its scope fiber) and whether its initial
   * loop still runs. Mounting, disposal and late cleanup are shared; the subclasses differ only in
   * when the instance is current and in how a disposal hands off to a later mount.
   * The base behaviour is a task's: task instances live side by side, so one instance's disposal never
   * defers another's mount (they are separate Agents and scopes).
   */
  class SetupState {
    constructor(agentCtx, live, identity) {
      this.ctx = agentCtx
      this.live = live
      this.identity = identity
      this.mounts = new Map()
      this.settingUp = true
    }
    /** Abstract: whether this ledger is still its role's ledger for the instance. */
    current() { throw new TypeError(MANAGER_SERVICE.abstractCurrent) }
    /** Whether the instance may still mount (its role authority included); by default whether it is current. */
    active() { return this.current() }
    /** Whether `registration` must wait for an earlier disposal before mounting here. */
    defer() { return false }
    /** The disposal still pending for a slot that never got a scope. */
    pending() { return undefined }
    /**
     * A rejected scope disposal or cleanup. A task's is logged and stays with that task: the
     * registration keeps its scopes on the other live tasks and still mounts on new ones, because
     * releasing A must never take down B's or main's setups (task book S03 §4 step 3).
     */
    failed(registration) {
      if (this.identity.projectId !== undefined) logger?.warn(MANAGER_SERVICE.projectReleaseFailed, registration.pluginId, this.identity.projectId)
      else logger?.warn(MANAGER_SERVICE.taskReleaseFailed, registration.pluginId, this.identity.taskId)
    }
    /** Track a scope's disposal; a rejection is `failed`. */
    track(registration, disposal) { return disposal.catch(() => this.failed(registration)) }
  }
  /** Main's ledger: one current generation, retired on every reset (`retire`). */
  class ManagerState extends SetupState {
    current() { return current === this }
    // Initial setup precedes publication and workspace attachment. Check the
    // composition itself and the session authority, not public sessionId().
    active() { return this.current() && session?.ownsSession?.(this.live.id) !== false }
    // I1: a pending handoff follows the registration across any number of resets.
    // Never put it on the shared setup path. Only the latest generation may resume.
    defer(registration) {
      if (!registration.disposing) return false
      registration.resume = this
      return true
    }
    pending(registration) { return registration.disposing }
    // Only the owner can confirm release and register again after a rejection.
    failed(registration) { releaseFailed(registration) }
    track(registration, disposal) { return trackDisposal(registration, super.track(registration, disposal)) }
  }
  /** A task's ledger: current while it is the one recorded for its Agent (`tasks`). */
  class TaskState extends SetupState {
    current() { return tasks.get(this.live) === this }
  }
  /** A Project's ledger: current while it is the one recorded for its Agent (`projects`). */
  class ProjectState extends SetupState {
    current() { return projects.get(this.live) === this }
  }
  /** Where each role's registrations live and which instances they mount on. */
  const ledgers = Object.freeze({
    main: Object.freeze({ registrations, member: MEMBER.setup, states: () => current ? [current] : [] }),
    task: Object.freeze({ registrations: taskRegistrations, member: MEMBER.taskSetup, states: () => tasks.values() }),
    project: Object.freeze({ registrations: projectRegistrations, member: MEMBER.projectSetup, states: () => projects.values() }),
  })
  function mount(registration, state) {
    if (state.mounts.has(registration)) return
    if (state.defer(registration)) return
    const cancelled = Promise.withResolvers()
    const slot = { cancel: cancelled.resolve }
    state.mounts.set(registration, slot)
    // I2: releasing the loop does not abandon the late-cleanup continuation.
    return Promise.race([apply(registration, state, slot), cancelled.promise])
  }
  /** The initial loop over `registrations` (a live Set: it visits additions in order and skips withdrawals). */
  async function mountAll(ledger, state) {
    try {
      for (const registration of ledger.registrations) {
        if (!state.current()) break
        await mount(registration, state)
      }
    } finally { state.settingUp = false }
  }
  // Only the owner can confirm release and register again after a rejection.
  function releaseFailed(registration) {
    removeSetup(registration)
    logger?.warn(MANAGER_SERVICE.releaseFailed, registration.pluginId)
  }
  function dispose(registration, slot, state) {
    slot.cancel()
    if (!slot.fiber) return state.pending(registration)
    const fiber = slot.fiber
    slot.fiber = undefined
    return state.track(registration, Promise.try(() => fiber.dispose()))
  }
  /** Fence first (the caller has made `state` not current), then dispose every mount of it. */
  function disposeMounts(state) {
    const disposals = [...state.mounts].map(([registration, slot]) => dispose(registration, slot, state))
    state.mounts.clear()
    return disposals
  }
  function trackDisposal(registration, guarded) {
    // Late cleanup can overlap fiber disposal. Only the last joined wait may resume setup.
    const pending = registration.disposing ? Promise.all([registration.disposing, guarded]) : guarded
    const handoff = pending.then(() => {
      if (registration.disposing !== handoff) return
      registration.disposing = undefined
      const state = registration.resume
      registration.resume = undefined
      if (state && current === state && !registration.disposed) mountLate(registration, state)
    })
    registration.disposing = handoff
    return handoff
  }
  async function apply(registration, state, slot) {
    const { ctx: agentCtx, live } = state
    const active = () => !closed && state.active() && agentCtx.fiber.uid != null
      && !registration.disposed && (!registration.owner || registration.owner.isLive())
    if (!active()) return
    let failed = false
    try {
      // Cordis defers disposal of a LOADING fiber until apply settles. Start the
      // scope first so owner unload can withdraw its effects even if fn never settles.
      const fiber = slot.fiber = agentCtx.plugin({ apply() {} })
      const { ctx: scope } = await fiber
      const mounted = () => active() && scope.fiber.uid != null
      if (!mounted()) return
      const cleanup = await registration.fn(scope, live, state.identity)
      if (cleanup == null) return
      // Cordis can absorb effect errors; late cleanup has no scope. Guard both here.
      const release = () => Promise.try(cleanup).catch(() => state.failed(registration))
      if (mounted()) scope.effect(() => release, MANAGER_SERVICE.setupLabel)
      else await state.track(registration, release())
    } catch { failed = true; warn(registration.pluginId, registration.ledger.member) }
    finally {
      if (failed || !active()) dispose(registration, slot, state)
    }
  }
  function registerSetup(pluginId, fn) {
    return registerFor(this, MEMBER.setup, ledgers.main, pluginId, fn)
  }
  /**
   * `manager.registerTaskSetup` (split task S03): the task-role counterpart of registerSetup, with
   * the same caller authentication and disposal. `fn(scope, live, identity)` runs once for every task
   * Agent setupTask initialises, never for main, with identity `{role: 'task', sessionId, taskId}`
   * (roles.js); a registration made while task Agents are live mounts on each of them at once.
   */
  function registerTaskSetup(pluginId, fn) {
    return registerFor(this, MEMBER.taskSetup, ledgers.task, pluginId, fn)
  }
  /**
   * `manager.registerProjectSetup` (PS1): the project-role counterpart of registerTaskSetup, with the
   * same caller authentication and disposal. `fn(scope, live, identity)` runs once for every Project
   * Agent setupProject initialises, never for main or a task, with identity
   * `{role: 'project', sessionId, projectId}` (roles.js); a registration made while Project Agents are
   * live mounts on each of them at once. The third ledger is isolated from main's and task's: a Project
   * setup never resets main's or a task's registrations and vice versa.
   */
  function registerProjectSetup(pluginId, fn) {
    return registerFor(this, MEMBER.projectSetup, ledgers.project, pluginId, fn)
  }
  function registerFor(self, member, ledger, pluginId, fn) {
    const owner = callerOf(ctx, manager, self, member)
    if (owner.caller !== pluginId || typeof fn !== 'function') throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, member)
    return ownedRegistration(owner, MANAGER_SERVICE.setupLabel, () => addSetup(ledger, pluginId, fn, owner))
  }
  function addSetup(ledger, pluginId, fn, owner) {
    const registration = { pluginId, fn, owner, ledger, disposed: false }
    // Loader.remove starts disposal synchronously but does not await owner effects.
    // Start withdrawing the separate manager scope on that same disposal event.
    if (owner) registration.unwatch = ctx.on(NOTICES.registration, (fiber) => {
      if (fiber.uid == null && fiber.entry === owner.fiber.entry && !owner.isLive()) return removeSetup(registration)
    }, { global: true })
    ledger.registrations.add(registration)
    for (const state of ledger.states()) if (!state.settingUp) mountLate(registration, state)
    return () => removeSetup(registration)
  }
  function mountLate(registration, state) {
    void mount(registration, state)?.catch(() => { warn(registration.pluginId, registration.ledger.member) })
  }
  function removeSetup(registration) {
    const { ledger } = registration
    if (!ledger.registrations.delete(registration)) return registration.disposing
    registration.disposed = true
    registration.unwatch?.()
    registration.resume = undefined
    const disposals = []
    for (const state of ledger.states()) {
      const slot = state.mounts.get(registration)
      state.mounts.delete(registration)
      if (slot) disposals.push(dispose(registration, slot, state))
    }
    // One disposal (main's only case) is returned as itself, as before task ledgers existed.
    return disposals.length > 1 ? Promise.all(disposals) : disposals[0] ?? registration.disposing
  }
  async function setup(agentCtx, live) {
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setup)
    retire()
    // Until the loop drains only it mounts; afterwards additions use the same ledger.
    const state = new ManagerState(agentCtx, live, sessionIdentity(live))
    current = state
    await mountAll(ledgers.main, state)
    if (closed || current !== state) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setup)
  }
  // Fence before disposing: even reentrant registrations cannot target a retired scope.
  function retire() {
    const state = current
    current = undefined
    if (state) disposeMounts(state)
  }
  /**
   * Role-initialise one task Agent (split task S03): run every task registration once in its own
   * scope with identity `{role: 'task', sessionId: live.id, taskId}`. `taskId` is the trusted id
   * its creator preset (task-session.js), never read from input. Each Agent instance has its own
   * ledger, so a task never retires main's current setup or another task's, and main's resets never
   * reach a task. Re-entry for the same instance, concurrent or later, joins its one initialisation.
   * The instance is released by releaseTask or when its Agent scope is disposed.
   * Throws synchronously: TypeError for a blank or changed taskId, `wake-invalid` for the manager's own
   * session (its composition is main's only), `wake-closed` for a closed service. Otherwise returns the
   * instance's one promise, which rejects `wake-closed` when it is released before its loop drains.
   */
  function setupTask(agentCtx, live, { taskId } = {}) {
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setupTask)
    if (!isTaskId(taskId)) throw new TypeError(MANAGER_SERVICE.taskIdMessage)
    const known = tasks.get(live)
    if (known !== undefined) {
      if (known.identity.taskId !== taskId) throw new TypeError(MANAGER_SERVICE.taskChangedMessage)
      return known.ready
    }
    if (session?.ownsSession?.(live.id) === true) throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.setupTask)
    const state = new TaskState(agentCtx, live, sessionIdentity(live, taskId))
    // The Agent's own disposal (its handle's dispose, a core-row unload) releases the instance too.
    // Installed before the instance is recorded: Cordis refuses an effect on a disposed scope, and a
    // throw here must not leave an unreleasable ledger behind.
    agentCtx.effect(() => () => releaseTask(live, state), MANAGER_SERVICE.taskReleaseLabel)
    tasks.set(live, state)
    state.ready = mountAll(ledgers.task, state).then(() => {
      if (closed || !state.current()) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setupTask)
    })
    return state.ready
  }
  /**
   * Release one task instance: dispose its scopes (their cleanups run) and forget it; main and other
   * tasks keep theirs. With `state`, only that ledger is released, so the effect of an Agent set up
   * again after an explicit release never releases its successor. Resolves once its scopes are disposed.
   */
  function releaseTask(live, state = tasks.get(live)) {
    if (state === undefined || tasks.get(live) !== state) return Promise.resolve()
    tasks.delete(live)
    return Promise.all(disposeMounts(state)).then(() => {})
  }
  /**
   * Role-initialise one Project Agent (PS1): run every project registration once in its own scope with
   * identity `{role: 'project', sessionId: live.id, projectId}`. `projectId` is the trusted id its
   * creator preset (project-session.js), never read from input; p_default is refused because Default
   * Project is owned by main as root Project session and has no separate Project session. Each Agent
   * instance has its own ledger, isolated from main's and every task's. Re-entry for the same instance,
   * concurrent or later, joins its one initialisation; releaseProject or the Agent's disposal releases
   * it. Throws synchronously: TypeError for a blank or changed projectId, `wake-invalid` for the
   * manager's own session or p_default, `wake-closed` for a closed service. Otherwise returns the
   * instance's one promise, which rejects `wake-closed` when released before its loop drains.
   */
  function setupProject(agentCtx, live, { projectId } = {}) {
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setupProject)
    if (!isProjectId(projectId)) throw new TypeError(MANAGER_SERVICE.projectIdMessage)
    if (projectId === PROJECT_SESSION.defaultProjectId) throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.setupProject)
    const known = projects.get(live)
    if (known !== undefined) {
      if (known.identity.projectId !== projectId) throw new TypeError(MANAGER_SERVICE.projectChangedMessage)
      return known.ready
    }
    if (session?.ownsSession?.(live.id) === true) throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.setupProject)
    const state = new ProjectState(agentCtx, live, sessionIdentity(live, { projectId }))
    agentCtx.effect(() => () => releaseProject(live, state), MANAGER_SERVICE.projectReleaseLabel)
    projects.set(live, state)
    state.ready = mountAll(ledgers.project, state).then(() => {
      if (closed || !state.current()) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setupProject)
    })
    return state.ready
  }
  /** Release one Project instance: dispose its scopes and forget it; main, tasks and other Projects keep theirs. */
  function releaseProject(live, state = projects.get(live)) {
    if (state === undefined || projects.get(live) !== state) return Promise.resolve()
    projects.delete(live)
    return Promise.all(disposeMounts(state)).then(() => {})
  }
  function userTexts({ limit, maxChars }) {
    if (!Number.isSafeInteger(limit) || limit < 0 || !Number.isSafeInteger(maxChars) || maxChars < 0) throw new TypeError(MANAGER_SERVICE.boundsMessage)
    if (!current || limit === 0) return []
    return current.live.session.snapshotEvents().filter((event) => event.type === MANAGER_SERVICE.event.userMessage && event.data.source?.kind === MANAGER_SERVICE.userSourceKind).reverse().slice(0, limit).map((event) => {
      const text = (event.data.content ?? []).filter((block) => block.type === MANAGER_SERVICE.textBlock).map((block) => block.text).join('')
      let clipped = text.slice(0, maxChars)
      if (/[\uD800-\uDBFF]$/.test(clipped)) clipped = clipped.slice(0, -1)
      return { text: clipped, at: event.time }
    })
  }
  /** Hand `events` (one CoreWakeInput or an array) to the queue port; resolves once durably recorded. */
  async function enqueue(events, member) {
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, member)
    if (typeof queue?.enqueue !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, member)
    await queue.enqueue(events)
  }
  /** The queue holds `entries` now: mark them accepted, so a repeat is a duplicate and evicts normally. */
  async function markAccepted(entries) {
    for (const entry of entries) await save({ ...entry, state: STATE.accepted, holding: false })
  }

  /**
   * `manager.notify`, the legacy ingress adapter (ARCH "Input contract"): a notice becomes its
   * plugin's wake (`notices.js` wakeInputOf: waking by origin, non-waking as context, D2) through
   * the same queue port as enqueueWake, keyed by its plugin id and dedupe key. The journal keeps the
   * bounded dedupe and the stable notification id: written pending before the queue write and marked
   * accepted after it, so a crash between the two is imported again (importLegacy), never lost. The
   * first text of a key wins, as before. The caller must be an identified Cordis caller and the
   * plugin it names (RULING b, `callerOf`); anything else is refused `wake-invalid`.
   * Resolves to a legacy receipt: queued, held or duplicate, none of them delivery.
   */
  async function notify(input) {
    const options = callerOf(ctx, manager, this, MEMBER.notify)
    if (closed) throw new ExtensionError(CODE.closed, MEMBER.notify)
    requireJournal()
    input = JSON.parse(JSON.stringify(input))
    if (options.caller !== input?.pluginId) throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.notify)
    // Checked and authenticated before the first await, on the snapshot.
    wakeInputOf(noticeEventOf(input), options)
    const entry = await writer(async () => {
      options.assertLive()
      const known = notices.get(input.dedupeKey)
      if (known !== undefined) return known
      // Only the notice's own fields: a caller's extra field never reaches the journal.
      const { pluginId, dedupeKey, text, wake, record } = input
      const fresh = { pluginId, dedupeKey, text, wake, ...(record !== undefined ? { record } : {}), notificationId: randomUUID(), state: STATE.pending }
      await saveNow(fresh)
      return fresh
    })
    // A legacy key is global, not authority to submit a different producer's pending row.
    options.assertLive()
    if (entry.pluginId !== options.caller) throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.notify)
    if (entry.state === STATE.accepted) return { status: RECEIPT.duplicate }
    await enqueue(wakeInputOf(noticeEventOf(entry), options), MEMBER.notify)
    await markAccepted([entry])
    return { status: entry.wake === true ? RECEIPT.queued : RECEIPT.held }
  }
  /**
   * Create or resume THE manager session without a turn (user decision 7.A, 2026-11-09: the
   * native page needs a real Session before its composer is editable). It joins the session's
   * single activation. Any live loader plugin can request this, including the page route.
   * Do not await it from setup or plugin boot: activation and readiness may depend on them. READY
   * (final scope §4): activation waits for this generation's actual appReady signal, so a call
   * before it stays pending and a call after it proceeds without another signal or timer.
   * Concurrent waiters are released together and join the session's single
   * activation. Disposal refuses pending and in-flight calls at once (route: 503); the
   * activation itself is not cancelled, since the session owns it and other callers may share
   * it. After each wait `closed` is checked again, so a stale generation never starts an
   * activation or reports one as finished after it was retired. Only this page-open path is
   * gated. It is also the only caller that requires the workspace attach
   * (session.activateAttached; background activation uses session.activate,
   * which logs a failed attach and proceeds, Fishball's decision 2026-11-11): a failed attach
   * rejects here (route 503) and is retried on the next call. Resolves to the live session id;
   * the route validates it rather than coercing it.
   */
  async function ensureSession() {
    const owner = callerOf(ctx, manager, this, MEMBER.ensure)
    return afterReady(MEMBER.ensure, () => session.activateAttached(), owner)
  }
  /** Only the bound session authority may attest exclusive ownership of a reset target.
   * The current shared manager records only an id and can mix sources, so it supplies no
   * such proof. Neither a registration nor the first/last message can supply it instead. */
  async function clearSession() {
    const owner = callerOf(ctx, manager, this, MEMBER.clear)
    const target = sessionId()
    const kind = target && session.exclusivePrincipalKind?.(target)
    function authorize() {
      if (!kind || sessionId() !== target || session.exclusivePrincipalKind?.(target) !== kind
        || channels?.owns(kind, owner) !== true) throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.clear)
    }
    authorize()
    return resetSession(authorize)
  }
  // Owner resets enter only through the private composition object. A public caller cannot
  // supply the guard, and must still own the same target after each wait before switching.
  function resetSession(authorize) {
    return afterReady(MEMBER.clear, () => {
      authorize?.()
      return session.clear({ around: async (switchSession) => {
        authorize?.()
        // Only main's lane pauses while its identity rotates (S06): every task lane keeps its
        // binding and dispatch, so a task keeps receiving its own wakes through a clear.
        turns?.pauseDispatch?.(true, MAIN_TARGET)
        try {
          await switchSession()
        } finally {
          turns?.pauseDispatch?.(false, MAIN_TARGET)
        }
      } })
    })
  }
  /** ensureSession's gate: wait for appReady, run `activation`, resolve to its session id; refuse once retired. */
  async function afterReady(member, activation, owner) {
    refuseClosed(member)
    const release = Promise.withResolvers()
    const retire = () => release.reject(new ExtensionError(CODE.closed, member))
    // Retire only this caller's wait, never the shared session activation.
    const unbind = owner?.onDispose(release.resolve, member)
    releases.add(retire)
    function check() {
      refuseClosed(member)
      owner?.assertLive()
    }
    try {
      await Promise.race([readiness.promise, release.promise])
      check()
      const live = await Promise.race([activation(), release.promise])
      check()
      return live.id
    } finally {
      releases.delete(retire)
      unbind?.()
    }
  }
  function refuseClosed(member) {
    if (closed) throw new ExtensionError(CODE.closed, member)
  }
  /**
   * The one-time journal conversion (PLAN cutover step 4), through the queue's import coordinator
   * (S/wake-queue/migration.js: one durable update under the shared upgrade window, recorded once by
   * source name): the pre-queue notices of notices.js journalImports, each identified by its
   * notification id. A notice the new rules refuse (a non-waking heartbeat, say) is quarantined
   * there for review and stays untouched here. Cleanup, repeated at every later call, marks the
   * imported, admitted and explicitly cancelled notices accepted: they keep their dedupe
   * ownership and are never imported. Call it before the host releases a restored manager session,
   * with `evidence` the session's own reading of each notice (notices.js NO_LEGACY_EVIDENCE: admitted,
   * parked, removed, interrupted); the native-open and cold-start readings decide alike. Without a recorded
   * session there is no evidence, so resumePending runs it then. Resolves to the imported parked
   * ids, whose copies the caller removes before the release.
   * @param {{evidence?: {admitted: ReadonlySet<string>, parked: ReadonlySet<string>, removed: ReadonlySet<string>, interrupted?: ReadonlySet<string>}}} [options]
   */
  async function importLegacy({ evidence = NO_LEGACY_EVIDENCE } = {}) {
    requireJournal()
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.importLegacy)
    if (typeof migration?.importSource !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, MEMBER.importLegacy)
    const entry = await migration.importSource({ name: MANAGER_SERVICE.migrationSource, collect: () => collectLegacy(evidence),
      cleanup: (imported) => cleanupLegacy(imported, new Set([...evidence.admitted, ...evidence.removed])) })
    return entry.mapping.map(({ legacyId }) => legacyId).filter((id) => evidence.parked.has(id))
  }
  /**
   * One pre-queue notice as its queue input. A pending-request reminder was keyed
   * `<pluginId>:<sessionId>:<turnEndSeq>` before the queue and is keyed `<sessionId>:<turnEndSeq>`
   * now (audit M4): its historical key is read back and converted only when it names the recorded
   * manager session; the journal keeps the old key, the migration's mapping records the new one.
   * Throws a refusal carrying the quarantine reason.
   */
  function legacyInputOf(entry) {
    if (entry.pluginId !== PENDING_REQUESTS.pluginId) return noticeInputOf(entry, MEMBER.importLegacy)
    const key = reminderKeyOfLegacy(entry.dedupeKey, sessionId())
    if (key === undefined) throw new WakeRefusal(MANAGER_SERVICE.unownedReminder, MEMBER.importLegacy)
    return coreWakeInputOf({ ...noticeEventOf(entry), key }, MEMBER.importLegacy)
  }
  function collectLegacy(evidence) {
    const events = []
    const quarantined = []
    for (const entry of journalImports(notices.values(), { evidence, pending: STATE.pending, accepted: STATE.accepted })) {
      try { events.push({ legacyId: entry.notificationId, event: legacyInputOf(entry) }) }
      catch (error) {
        quarantined.push({ legacyId: entry.notificationId, reason: error.code,
          ...(error.code === MANAGER_SERVICE.unownedReminder ? { key: entry.dedupeKey } : {}) })
      }
    }
    return { events, quarantined }
  }
  async function cleanupLegacy({ mapping }, terminal) {
    const ids = new Set([...mapping.map(({ legacyId }) => legacyId), ...terminal])
    await markAccepted([...notices.values()].filter((entry) => !entry.retired && entry.message !== undefined
      && ids.has(entry.notificationId) && (entry.state !== STATE.accepted || entry.holding)))
  }
  /**
   * Notices written since the queue whose queue write a crash cut off (pending, no pre-queue
   * message): replayed as the same occurrences, an idempotent re-enqueue, then marked accepted.
   */
  async function recoverUnqueued() {
    const unqueued = [...notices.values()].filter((entry) => !entry.retired && entry.state === STATE.pending && entry.message === undefined)
    if (unqueued.length === 0) return
    await enqueue(unqueued.map((entry) => noticeInputOf(entry, MEMBER.importLegacy)), MEMBER.importLegacy)
    await markAccepted(unqueued)
  }

  /**
   * `manager.enqueueWake` (contracts FishballWakeManager): an extension's occurrences, checked at
   * this boundary before any await (notices.js wakeInputOf: shape, derived origin, an identified
   * Cordis caller that is the producer it names, RULING b; an untraced or detached call is refused
   * `wake-invalid`), then recorded by the queue port. Resolves once durably recorded; rejects with a
   * WAKE_REFUSAL `code`. An input naming a `taskId` is a plugin's news for that task (wake-queue/task-wakes.js), never one of an array.
   */
  async function enqueueWake(raw) {
    const options = callerOf(ctx, manager, this, MEMBER.enqueue)
    if (!Array.isArray(raw) && raw?.taskId !== undefined) {
      if (taskWakes === undefined) throw new WakeRefusal(WAKE_REFUSAL.unavailable, MEMBER.enqueue)
      return taskWakes.enqueue(raw, { ...options, closed: () => closed })
    }
    const inputs = Array.isArray(raw) ? mapInputs(raw, MEMBER.enqueue, (event) => wakeInputOf(event, options)) : wakeInputOf(raw, options)
    options.assertLive()
    return enqueue(inputs, MEMBER.enqueue)
  }
  // Integrity among trusted plugins: onTurnEnd belongs to the traced activation.
  // Cordis identifies the service context, not the executing code.
  function onTurnEnd(listener) {
    const owner = callerOf(ctx, manager, this, MEMBER.turnEnd)
    if (typeof listener !== 'function') throw new TypeError(MANAGER_SERVICE.listenerMessage)
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.turnEnd)
    if (typeof turns?.onTurnEnd !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, MEMBER.turnEnd)
    return ownedRegistration(owner, MANAGER_SERVICE.turnEndLabel, () => turns.onTurnEnd((fact) => {
      if (owner.isLive()) listener(fact)
    }))
  }
  /**
   * Calls `listener(sessionId)` when main is attached or replaced by a clear (session.js `announce`); returns the
   * unsubscribe, which the calling plugin's disposal also runs. `sessionId()` names main only once it is attached to
   * its workspace, after every `registerSetup` callback has run, so a view that shows the id can only learn it here.
   */
  function onSessionChange(listener) {
    const owner = callerOf(ctx, manager, this, MEMBER.sessionChange)
    if (typeof listener !== 'function') throw new TypeError(MANAGER_SERVICE.sessionListenerMessage)
    if (closed) throw new ExtensionError(CODE.closed, MEMBER.sessionChange)
    return ownedRegistration(owner, MANAGER_SERVICE.sessionChangeLabel, () => session.onChange((id) => {
      if (owner.isLive()) listener(id)
    }))
  }

  function close() {
    closed = true
    for (const retire of releases) retire()
    releases.clear()
    for (const registration of [...registrations, ...taskRegistrations, ...projectRegistrations]) removeSetup(registration)
    retire()
    for (const live of [...tasks.keys()]) releaseTask(live)
    for (const live of [...projects.keys()]) releaseProject(live)
  }
  // Bind wake methods to this service and host, not to a receiver-supplied plugin name.
  // Core's own producers and recovery use the private queue port, never this object.
  const manager = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    sessionId: () => session?.sessionId(), directReply: () => session?.directReply?.(), ensureSession, clearSession, registerSetup, registerTaskSetup, registerProjectSetup, notify, userTexts,
    ownerInputBlocks, answerCopies, enqueueWake, onTurnEnd, onSessionChange,
  })
  return {
    // Only composition holds this port. Core contributions use internal ids, not loader names.
    coreSetup: Object.freeze({
      registerSetup: (pluginId, fn) => addSetup(ledgers.main, pluginId, fn),
      registerTaskSetup: (pluginId, fn) => addSetup(ledgers.task, pluginId, fn),
      registerProjectSetup: (pluginId, fn) => addSetup(ledgers.project, pluginId, fn),
      sessionId: manager.sessionId,
    }),
    manager, start, setup, setupTask, releaseTask, setupProject, releaseProject, close, clearSession: () => resetSession(), importLegacy,
    // Composition only: even terminal dedupe receipts own their key. A refused journal is
    // unknown, not empty; the board must quarantine rather than send those notices again.
    journal(key) { return refused ? null : notices.has(key) },
    // Older quarantines recorded only the notification id. Resolve only reminder keys for diagnostics.
    legacyKey(notificationId) {
      if (refused || typeof notificationId !== 'string') return undefined
      for (const entry of notices.values()) {
        if (entry.notificationId === notificationId && entry.message && !entry.retired && entry.pluginId === PENDING_REQUESTS.pluginId) {
          return typeof entry.dedupeKey === 'string' ? entry.dedupeKey : undefined
        }
      }
    },
    // Snapshot just the identities needed to recognize pre-queue inbox copies. Never expose
    // journal entries or notice text.
    legacyJournal() {
      if (refused) return null
      return Object.freeze([...notices.values()]
        .filter((entry) => entry.message && !entry.retired)
        .map(({ notificationId, pluginId }) => Object.freeze({ notificationId, pluginId })))
    },
    unpublished(live) { if (current?.live === live) retire() },
    /** Wire to this generation's appReady.onReady only; inert once closed (or repeated). */
    markReady() { if (!closed) readiness.resolve() },
    // Never activates the manager: with a recorded session the pre-queue import reads its log
    // (main/index.js recover and prepareRestored); without one there is no log to read.
    async resumePending() {
      await recoverUnqueued()
      if (!session.recordedId?.()) await importLegacy()
    },
    bind(port) { session = port },
  }
}
