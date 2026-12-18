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
 * session waits are separate, so a stuck session never holds a producer. A guarded mail notice
 * leaves its quoted text in the private journal and enqueues only its immutable reference.
 */
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { open, rename, writeFile } from 'node:fs/promises'
import { WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { NOTICES, observeProducers, NO_LEGACY_EVIDENCE, WakeRefusal, callerOf, coreWakeInputOf, journalImports, mapInputs, noticeEventOf, noticeInputOf, wakeInputOf } from '../wake-queue/notices.js'
import { PENDING_REQUESTS, reminderKeyOfLegacy } from './pending-requests.js'
import { journalLimits } from './journal-limits.js'
import { ownerInputBlocks } from './owner-input.js'
import { createMailWake, MAIL_WAKE, trustedOwnerMessage } from './mail-wake.js'

const MANAGER_SERVICE = Object.freeze({
  logger: 'fishballInstance',
  file: 'notify-keys.jsonl', fileMode: 0o600, encoding: 'utf8', tempSuffix: '.tmp', missingFile: 'ENOENT',
  services: Object.freeze({ profileContext: 'profileContext', persistence: 'sessionPersistence' }),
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
    setup: 'manager.registerSetup', notify: 'manager.notify', ensure: 'manager.ensureSession', clear: 'manager.clearSession',
    enqueue: 'manager.enqueueWake', turnEnd: 'manager.onTurnEnd', importLegacy: 'service.importLegacy',
    registerMail: 'manager.registerMailWakePolicy', refreshMail: 'manager.refreshMailWakePolicy',
    resumeMail: 'manager.resumeMailWakeAfterOwnerStop',
  }),
  boundsMessage: 'userTexts requires nonnegative integer bounds',
  listenerMessage: 'onTurnEnd requires a listener function',
  setupLabel: 'fishball-core-manager: setup',
  releaseFailed: 'manager setup disposal rejected (%s); registration withdrawn',
  turnEndLabel: 'fishball-core-manager: turn-end listener',
  mailPolicyLabel: 'fishball-core-manager: mail wake policy',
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
 * @param {{onTurnEnd(listener: Function): () => void, pauseDispatch?(paused: boolean): void}} [options.turns] the driver's turn facts
 *   (S/wake-queue/driver.js); without it `onTurnEnd` is refused `wake-unavailable`.
 * @returns {{manager: Readonly<object>, coreSetup: Readonly<object>, clearSession(): Promise<string>, setup(agentCtx: object, live: object): Promise<void>,
 *   published(live: object): Promise<void>, unpublished(live: object): void, start(): Promise<void>, close(): void,
 *   markReady(): void, resumePending(): Promise<void>, importLegacy(options?: {evidence?: {admitted, parked, removed, interrupted?}}): Promise<string[]>,
 *   journal(key: string): boolean|null, legacyKey(notificationId: string): string|undefined,
 *   legacyJournal(): readonly Readonly<{notificationId: string, pluginId: string}>[]|null,
 *   bind(session: {activate: Function, activateAttached: Function, clear: Function, sessionId: Function, ownsSession?: Function, exclusivePrincipalKind?: Function}): void}}
 *   setup and published are the manager session's options of the same names; bind takes that
 *   session (src/manager/session.js) before anything activates it.
 */
export function createManagerService(ctx, { hasMailGuard = () => false, isOwnerMessage = trustedOwnerMessage, journal = () => undefined, queue, turns, channels, migration } = {}) {
  observeProducers(ctx)
  const { state: STATE, receipt: RECEIPT, code: CODE, member: MEMBER } = MANAGER_SERVICE
  const filename = path.join(ctx.get(MANAGER_SERVICE.services.profileContext).home, MANAGER_SERVICE.file)
  const logger = ctx.logger?.(MANAGER_SERVICE.logger)
  const isMail = (entry) => entry?.pluginId === MAIL_WAKE.pluginId
  const registrations = new Set()
  const warned = new Set()
  const notices = new Map()
  const evictable = new Set()
  /** Only an entry the queue holds may evict: a pending or still-held one must stay to be imported. */
  function remember(entry) {
    notices.delete(entry.dedupeKey)
    notices.set(entry.dedupeKey, entry)
    evictable.delete(entry.dedupeKey)
    if (isMail(entry)) return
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
  let ready = false
  let clearing = false
  let stopRecord
  /** Records in the journal file (complete lines), to tell its superseded records from its live ones. */
  let records = 0
  /** Start-up found the journal over `noticeJournal.maxMiB`: every journal use is refused until a restart. */
  let refused = false
  const sessionId = () => session?.recordedId?.() ?? session?.sessionId?.() ?? current?.live.id
  const mailEntries = () => [...notices.values()].filter((entry) => isMail(entry) && !entry.delivery)
  const mail = createMailWake({ ctx, flush, hasMailGuard, isOwnerMessage, closed: () => closed,
    sessionId, entries: mailEntries, lookup: (key) => notices.get(key), settle: settleMail, recheck: () => turns?.recheck?.(),
    mayRun: () => ready && !clearing, warn: (code) => logger?.warn('%s', code),
    persistStop: (record) => writer(() => append(record)), stopJournal: () => !refused,
  })

  function persistence() {
    const service = ctx.get(MANAGER_SERVICE.services.persistence)
    if (typeof service?.flush !== 'function') throw new ExtensionError(CODE.queueUnavailable, MEMBER.notify)
    return service
  }
  async function flush() { await persistence().flush() }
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
    await writeFile(temp, [stopRecord, ...notices.values()].filter(Boolean).map((entry) => JSON.stringify(entry) + '\n').join(''), { mode: MANAGER_SERVICE.fileMode })
    await syncFile(temp)
    await rename(temp, filename)
    await syncFile(path.dirname(filename))
    linked = true
    dirty = false
    records = notices.size + (stopRecord ? 1 : 0)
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
    if (entry.kind === MAIL_WAKE.journalKind) stopRecord = entry
    else remember(entry)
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
   * notice appends several records (pending, accepted, released) and mail and held notices never evict,
   * so counting keys alone would let the file grow without a rewrite. With both rules the file stays
   * within its live entries plus the slack, and each rewrite is paid for by at least `slack` appends.
   */
  function save(entry) { return writer(() => saveNow(entry)) }
  async function saveNow(entry) {
    await append(entry)
    const limits = journalLimits(journal())
    const trimmed = trim(limits)
    if (trimmed || records - notices.size - (stopRecord ? 1 : 0) > limits.slack) {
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
      if (entry.kind === MAIL_WAKE.journalKind) {
        if (typeof entry.locked !== 'boolean' || typeof entry.sessionId !== 'string' || !Number.isSafeInteger(entry.seq)) throw new ExtensionError(CODE.queueUnavailable, MEMBER.notify)
        stopRecord = entry
        continue
      }
      const retired = MANAGER_SERVICE.retiredStatusNotices
      // Skip retired notices without rewriting the queue during a live reload. Messages already
      // delivered remain in session history; normal compaction can drop the skipped rows later.
      if (entry.pluginId === retired.pluginId && retired.key.test(entry.dedupeKey)) continue
      // A pending v2 board wake required its scheduler guard. Preserve the dedupe receipt,
      // but never replay the notice without that guard. Do not alter admitted notices.
      if (entry.pluginId === MANAGER_SERVICE.retiredGuardedNoticePlugin && entry.wake === true && entry.guarded === true && entry.state === STATE.pending) {
        remember({ ...entry, state: STATE.accepted, holding: false, wake: false, retired: true })
        dirty = true
      } else remember(isMail(entry) ? entry : withNotificationId(entry))
    }
    mail.hydrateStop(stopRecord)
    // `records` now counts the file's lines, so the first save applies the compaction rules to it; start-up
    // itself rewrites only when it must (as before), never during a live reload for size alone.
    if (dirty) await compact()
  }
  /** A pre-queue entry's stable notification id was its message's id; a new entry has its own. */
  const withNotificationId = (entry) => (entry.notificationId !== undefined ? entry : { ...entry, notificationId: entry.message?.id })
  function warn(pluginId) {
    if (warned.has(pluginId)) return
    warned.add(pluginId)
    logger?.warn('extension callback failed (%s, %s)', pluginId, MEMBER.setup)
  }
  // I1: a pending handoff follows the registration across any number of resets.
  // Never put it on the shared setup path. Only the latest generation may resume.
  function mount(registration, state) {
    if (state.mounts.has(registration)) return
    if (registration.disposing) {
      registration.resume = state
      return
    }
    const cancelled = Promise.withResolvers()
    const slot = { cancel: cancelled.resolve }
    state.mounts.set(registration, slot)
    // I2: releasing the loop does not abandon the late-cleanup continuation.
    return Promise.race([apply(registration, state, slot), cancelled.promise])
  }
  // Only the owner can confirm release and register again after a rejection.
  function releaseFailed(registration) {
    removeSetup(registration)
    logger?.warn(MANAGER_SERVICE.releaseFailed, registration.pluginId)
  }
  function dispose(registration, slot) {
    slot.cancel()
    if (!slot.fiber) return registration.disposing
    const fiber = slot.fiber
    slot.fiber = undefined
    return trackDisposal(registration, Promise.try(() => fiber.dispose()))
  }
  function trackDisposal(registration, disposal) {
    // Late cleanup can overlap fiber disposal. Only the last joined wait may resume setup.
    const guarded = disposal.catch(() => releaseFailed(registration))
    const pending = registration.disposing ? Promise.all([registration.disposing, guarded]) : guarded
    const handoff = pending.then(() => {
      if (registration.disposing !== handoff) return
      registration.disposing = undefined
      const state = registration.resume
      registration.resume = undefined
      if (state && current === state && !registration.disposed) mountLate(registration)
    })
    registration.disposing = handoff
    return handoff
  }
  async function apply(registration, state, slot) {
    const { ctx: agentCtx, live } = state
    // Initial setup precedes publication and workspace attachment. Check the
    // composition itself and the session authority, not public sessionId().
    const active = () => !closed && current === state && agentCtx.fiber.uid != null && session?.ownsSession?.(live.id) !== false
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
      const cleanup = await registration.fn(scope, live)
      if (cleanup == null) return
      // Cordis can absorb effect errors; late cleanup has no scope. Guard both here.
      const release = () => Promise.try(cleanup).catch(() => releaseFailed(registration))
      if (mounted()) scope.effect(() => release, MANAGER_SERVICE.setupLabel)
      else await trackDisposal(registration, release())
    } catch { failed = true; warn(registration.pluginId) }
    finally {
      if (failed || !active()) dispose(registration, slot)
    }
  }
  function registerSetup(pluginId, fn) {
    const owner = callerOf(ctx, manager, this, MEMBER.setup)
    if (owner.caller !== pluginId || typeof fn !== 'function') throw new WakeRefusal(WAKE_REFUSAL.invalid, MEMBER.setup)
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setup)
    return ownedRegistration(owner, MANAGER_SERVICE.setupLabel, () => addSetup(pluginId, fn, owner))
  }
  function addSetup(pluginId, fn, owner) {
    const registration = { pluginId, fn, owner, disposed: false }
    // Loader.remove starts disposal synchronously but does not await owner effects.
    // Start withdrawing the separate manager scope on that same disposal event.
    if (owner) registration.unwatch = ctx.on(NOTICES.registration, (fiber) => {
      if (fiber.uid == null && fiber.entry === owner.fiber.entry && !owner.isLive()) return removeSetup(registration)
    }, { global: true })
    registrations.add(registration)
    if (current && !current.settingUp) mountLate(registration)
    return () => removeSetup(registration)
  }
  function mountLate(registration) {
    void mount(registration, current)?.catch(() => { warn(registration.pluginId) })
  }
  function removeSetup(registration) {
    if (!registrations.delete(registration)) return registration.disposing
    registration.disposed = true
    registration.unwatch?.()
    registration.resume = undefined
    const slot = current?.mounts.get(registration)
    current?.mounts.delete(registration)
    return slot ? dispose(registration, slot) : registration.disposing
  }
  async function setup(agentCtx, live) {
    if (closed) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setup)
    retire()
    // The live Set visits additions in registration order and skips withdrawals.
    // Until it drains only this loop mounts; afterwards additions use the same ledger.
    const state = { ctx: agentCtx, live, mounts: new Map(), settingUp: true }
    current = state
    try {
      for (const registration of registrations) {
        if (current !== state) break
        await mount(registration, state)
      }
      if (closed || current !== state) throw new WakeRefusal(WAKE_REFUSAL.closed, MEMBER.setup)
    } finally { state.settingUp = false }
  }
  // Fence before disposing: even reentrant registrations cannot target a retired scope.
  function retire() {
    const state = current
    current = undefined
    if (!state) return
    for (const [registration, slot] of state.mounts) dispose(registration, slot)
    state.mounts.clear()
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
  const mailKey = (key) => typeof key === 'string' && key.startsWith(MAIL_WAKE.prefix) && key.slice(MAIL_WAKE.prefix.length).trim() !== ''
  const invalidMail = () => new ExtensionError(MAIL_WAKE.invalid, MEMBER.notify)
  const textHash = (text) => createHash(MAIL_WAKE.hash).update(text).digest(MAIL_WAKE.hashEncoding)
  const mailInput = (entry) => ({ origin: WAKE_ORIGIN.mail, source: MAIL_WAKE.pluginId, key: entry.dedupeKey,
    wake: true, summary: MAIL_WAKE.summary, payloadRef: { textHash: entry.textHash ?? textHash(entry.text) } })

  // Compact only after durable evidence. A late retry cannot overwrite a terminal outcome.
  function finishMail(entry, delivery) {
    return writer(async () => {
      const { pluginId, dedupeKey } = entry
      const current = notices.get(dedupeKey)
      if (current.delivery) return current.delivery
      await saveNow({ pluginId, dedupeKey, textHash: current.textHash ?? textHash(current.text), state: STATE.accepted, delivery })
      return delivery
    })
  }
  async function settleMail(record, outcome) {
    requireJournal()
    const entry = notices.get(record.key)
    if (!isMail(entry) || entry.textHash !== record.payloadRef?.textHash) throw invalidMail()
    if (entry.delivery) return
    await flush()
    await finishMail(entry, outcome)
  }
  async function mailWakeStatus(key) {
    if (!mailKey(key)) throw invalidMail()
    requireJournal()
    const entry = notices.get(key)
    if (!isMail(entry)) return
    if (entry.delivery) return entry.delivery
    if (!mail.matchesSession(entry)) return MAIL_WAKE.delivery.unresolved
    return MAIL_WAKE.delivery.pending
  }
  // Both entry points use this same authorization. Do not accept caller-selected references:
  // neither arbitrary metadata nor quoted headers belong in the queue or the history source.
  async function reserveMail({ key: dedupeKey, summary: text, wake, payloadRef }, { member, assertLive }) {
    requireJournal()
    assertLive()
    const legacy = member === MEMBER.notify
    const refuse = (code) => { throw legacy ? invalidMail() : new WakeRefusal(code, member) }
    if (!mailKey(dedupeKey) || wake !== true || typeof text !== 'string' || !text.trim() || payloadRef !== undefined) refuse(WAKE_REFUSAL.invalid)
    const hash = textHash(text)
    const validate = (entry) => {
      if (entry && (!isMail(entry) || (entry.textHash ?? textHash(entry.text)) !== hash)) refuse(WAKE_REFUSAL.conflict)
      return entry
    }
    const existing = validate(notices.get(dedupeKey))
    if (existing?.delivery) return existing
    const id = sessionId()
    const fresh = { pluginId: MAIL_WAKE.pluginId, dedupeKey, text, textHash: hash, sessionId: id, state: STATE.pending,
      ...(id && current?.live.id === id ? { sessionCreatedAt: current.live.session.header?.createdAt ?? null } : {}) }
    if (existing?.message || !mail.matchesSession(existing ?? fresh) || !mail.allows(fresh, MAIL_WAKE.phase.handoff)) {
      if (legacy) return undefined
      refuse(WAKE_REFUSAL.unavailable)
    }
    if (existing && !existing.retryRequired) return existing
    return writer(async () => {
      assertLive()
      const entry = validate(notices.get(dedupeKey))
      if (entry && !entry.retryRequired) return entry
      if (closed || clearing || id !== sessionId()) refuse(WAKE_REFUSAL.unavailable)
      await saveNow(fresh)
      return fresh
    })
  }
  async function notifyMail({ dedupeKey, text, wake, record }, options) {
    if (record !== undefined) throw invalidMail()
    const entry = await reserveMail({ key: dedupeKey, summary: text, wake }, options)
    options.assertLive()
    if (!entry) return { status: RECEIPT.held }
    if (entry.delivery || entry.state === STATE.accepted) return { status: RECEIPT.duplicate }
    await enqueueMail([entry], [mailInput(entry)], MEMBER.notify)
    return { status: RECEIPT.queued }
  }
  async function enqueueMail(entries, inputs, member) {
    if (inputs.length === 0) return
    mail.refresh()
    await enqueue(inputs, member)
    for (const entry of entries) if (entry.state !== STATE.accepted) {
      await writer(async () => {
        if (notices.get(entry.dedupeKey) === entry) await saveNow({ ...entry, state: STATE.accepted })
      })
    }
    mail.refresh()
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
    if (isMail(input)) return notifyMail(input, options)
    if (typeof input.dedupeKey === 'string' && input.dedupeKey.startsWith(MAIL_WAKE.prefix)) throw invalidMail()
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
        clearing = true
        turns?.pauseDispatch?.(true)
        try {
          // Snapshot pre-switch cold mail, including journal writes already in flight. A
          // failed switch must leave those rows pending for the original manager.
          const pending = await writer(mailEntries)
          authorize?.()
          await switchSession()
          for (const entry of pending) if (!entry.sessionId) await finishMail(entry, MAIL_WAKE.delivery.unresolved)
        } finally {
          clearing = false
          turns?.pauseDispatch?.(false)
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
    for (const entry of journalImports(notices.values(), { evidence, isMail, pending: STATE.pending, accepted: STATE.accepted })) {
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
    await markAccepted([...notices.values()].filter((entry) => !isMail(entry) && !entry.retired && entry.message !== undefined
      && ids.has(entry.notificationId) && (entry.state !== STATE.accepted || entry.holding)))
  }
  /**
   * Notices written since the queue whose queue write a crash cut off (pending, no pre-queue
   * message): replayed as the same occurrences, an idempotent re-enqueue, then marked accepted.
   */
  async function recoverUnqueued() {
    const unqueued = [...notices.values()].filter((entry) => !isMail(entry) && !entry.retired && entry.state === STATE.pending && entry.message === undefined)
    if (unqueued.length === 0) return
    await enqueue(unqueued.map((entry) => noticeInputOf(entry, MEMBER.importLegacy)), MEMBER.importLegacy)
    await markAccepted(unqueued)
  }

  // A pre-queue mail row is never interpreted as newly delivered (or blindly replayed).
  // Bind a cold reference to the first actual manager log before it can be handed off.
  async function prepareMailWake(live) {
    await mail.prepare(live)
    if (refused) return
    const legacy = mailEntries().filter((entry) => entry.message)
    if (legacy.length && migration) {
      const events = []
      const quarantined = []
      for (const entry of legacy) {
        const delivery = await mail.outcome(entry, live)
        const legacyId = entry.message.id
        if (delivery === MAIL_WAKE.delivery.pending) events.push({ legacyId, event: mailInput(entry) })
        else if (delivery === MAIL_WAKE.delivery.unresolved) quarantined.push({ legacyId, reason: delivery })
        else await finishMail(entry, delivery)
      }
      const imported = await migration.importSource({ name: MAIL_WAKE.migration, collect: () => ({ events, quarantined }), cleanup() {} })
      const ids = new Set(imported.mapping.map(({ legacyId }) => legacyId))
      for (const entry of legacy) {
        if (notices.get(entry.dedupeKey) !== entry) continue
        if (!ids.has(entry.message.id)) await finishMail(entry, MAIL_WAKE.delivery.unresolved)
        else await bindMail(entry, live)
      }
    }
    for (const entry of mailEntries()) {
      if (entry.message || !mail.matchesSession(entry)) continue
      const evidence = mail.evidence(entry)
      if (evidence) {
        await finishMail(entry, evidence)
        await queue?.discard([mailInput(entry)])
      } else if (entry.sessionCreatedAt === undefined) await bindMail(entry, live)
    }
    mail.refresh()
  }
  function bindMail(entry, live) {
    return writer(async () => {
      if (notices.get(entry.dedupeKey) !== entry) return
      const { dedupeKey, pluginId, text } = entry
      await saveNow({ dedupeKey, pluginId, text, textHash: textHash(text), sessionId: live.id,
        sessionCreatedAt: live.session.header?.createdAt ?? null, // Migration preserves ownership, not permission to replay on policy registration.
        ...(entry.message ? { retryRequired: true } : {}), state: entry.message ? STATE.accepted : entry.state })
    })
  }

  /**
   * `manager.enqueueWake` (contracts FishballWakeManager): an extension's occurrences, checked at
   * this boundary before any await (notices.js wakeInputOf: shape, derived origin, an identified
   * Cordis caller that is the producer it names, RULING b; an untraced or detached call is refused
   * `wake-invalid`), then recorded by the queue port. Resolves once durably recorded; rejects with a
   * WAKE_REFUSAL `code`.
   */
  async function enqueueWake(raw) {
    const options = callerOf(ctx, manager, this, MEMBER.enqueue)
    const inputs = Array.isArray(raw) ? mapInputs(raw, MEMBER.enqueue, (event) => wakeInputOf(event, options)) : wakeInputOf(raw, options)
    options.assertLive()
    const list = Array.isArray(inputs) ? inputs : [inputs]
    if (!list.some((input) => input.origin === WAKE_ORIGIN.mail)) return enqueue(inputs, MEMBER.enqueue)
    const entries = []
    const events = []
    for (const input of list) {
      if (input.origin !== WAKE_ORIGIN.mail) { events.push(input); continue }
      const entry = await reserveMail(input, options)
      options.assertLive()
      if (!entry.delivery) {
        entries.push(entry)
        events.push(mailInput(entry))
      }
    }
    await enqueueMail(entries, events, MEMBER.enqueue)
  }
  // Install cleanup before publishing a callback. Registration can synchronously unload
  // the owner (mail projects immediately), before its disposer has even been returned.
  function ownedRegistration(owner, label, register) {
    let release
    const dispose = () => {
      const off = release
      release = undefined
      return off?.()
    }
    const unbind = owner.onDispose(dispose, label)
    try {
      release = register()
      owner.assertLive()
    } catch (error) {
      unbind()
      dispose()
      throw error
    }
    return () => unbind()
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

  function close() {
    closed = true
    for (const retire of releases) retire()
    releases.clear()
    mail.close()
    for (const registration of registrations) removeSetup(registration)
    retire()
  }
  // Integrity among trusted plugins: policy registration, refresh and explicit Resume
  // must come through the mail context. This does not isolate in-process plugins.
  function mailCaller(self, member) {
    const owner = callerOf(ctx, manager, self, member)
    if (owner.caller !== MAIL_WAKE.pluginId) throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
    return owner
  }
  // Bind wake methods to this service and host, not to a receiver-supplied plugin name.
  // Core's own producers and recovery use the private queue port, never this object.
  const manager = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    sessionId: () => session?.sessionId(), directReply: () => session?.directReply?.(), ensureSession, clearSession, registerSetup, notify, userTexts,
    ownerInputBlocks, enqueueWake, onTurnEnd,
    mailWakeStatus,
    registerMailWakePolicy(canWake) {
      const owner = mailCaller(this, MEMBER.registerMail)
      if (typeof canWake !== 'function') throw new TypeError(MAIL_WAKE.invalid)
      return ownedRegistration(owner, MANAGER_SERVICE.mailPolicyLabel, () =>
        mail.register((request) => owner.isLive() && canWake(request) === true && owner.isLive()))
    },
    refreshMailWakePolicy() {
      mailCaller(this, MEMBER.refreshMail)
      mail.refresh()
    },
    // Only the mail amenity handles the owner's explicit Resume action. The journal must
    // still be available even when no Stop is held: a resume must be durable.
    async resumeMailWakeAfterOwnerStop() {
      mailCaller(this, MEMBER.resumeMail)
      requireJournal()
      return mail.resumeAfterStop()
    },
    mailWakeStopped: () => {
      // A refused journal never loaded the durable Stop, so "not stopped" would be a guess: refuse instead.
      requireJournal()
      return mail.stopped()
    },
  })
  return {
    // Only composition holds this port. Core contributions use internal ids, not loader names.
    coreSetup: Object.freeze({ registerSetup: addSetup, sessionId: manager.sessionId }),
    manager, start, setup, close, clearSession: () => resetSession(), prepareMailWake, mailWakeSource: mail.wakeSource, importLegacy,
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
    // journal entries, notice text, or the mail source's separately guarded evidence.
    legacyJournal() {
      if (refused) return null
      return Object.freeze([...notices.values()]
        .filter((entry) => entry.message && !entry.retired && !isMail(entry))
        .map(({ notificationId, pluginId }) => Object.freeze({ notificationId, pluginId })))
    },
    published: prepareMailWake,
    unpublished(live) { if (current?.live === live) retire() },
    /** Wire to this generation's appReady.onReady only; inert once closed (or repeated). */
    markReady() { if (!closed) { ready = true; readiness.resolve(); mail.refresh() } },
    async resumePending() {
      await recoverUnqueued()
      const pending = mailEntries().filter((entry) => !entry.message && entry.state === STATE.pending)
      if (pending.length) await enqueueMail(pending, pending.map(mailInput), MEMBER.importLegacy)
      if (!session.recordedId?.()) await importLegacy()
      // Only old notices need their log to decide if there is work to import. A new
      // reference, even after a crash, leaves activation exclusively to the driver.
      else if (mailEntries().some((entry) => entry.message)) await session.activate()
    },
    bind(port) { session = port },
  }
}