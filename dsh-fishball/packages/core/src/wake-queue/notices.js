/**
 * The wake queue's notice side (owner-approved design docs/design/wake-queue, card E): what turns an
 * extension's wake or legacy `manager.notify` notice into a queue input, who the calling plugin is,
 * how the legacy notice journal (`notify-keys.jsonl`, manager/service.js) is converted into queue
 * imports, and the content of the one combined message of a wake. Pure functions over data, except
 * `producerOf`, which reads the caller's package manifest. The queue itself (store, deadlines,
 * idempotency) is S/wake-queue/queue.js; the frozen message and its sending are message.js and
 * driver.js.
 */
import fs from 'node:fs'
import { findPackageJSON } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { types } from 'node:util'
import { WAKE_CLASS, WAKE_ORIGIN, WAKE_ORIGIN_RULE, WAKE_REFUSAL, originOfProducer, wakeClassOf } from 'fishball-shared/wake-source'

export const NOTICES = Object.freeze({
  /**
   * Cordis's tracker (`Symbol.for('cordis.tracker')`, cordis 4.0.5 and 4.1.0; as events/constants.js
   * HOST): a service object carrying it is traced, so inside its methods `this.ctx` is the context
   * the caller reached it through. `noShadow` keeps that use-site context.
   */
  tracker: Symbol.for('cordis.tracker'),
  original: Symbol.for('cordis.original'), caller: Symbol.for('cordis.caller'),
  loader: 'loader', registration: 'internal/plugin',
  liveStates: Object.freeze([1, 2]), // Cordis FiberState.LOADING (apply) and ACTIVE.
  trackerOptions: Object.freeze({ property: 'ctx', noShadow: true }),
  /** The fields an extension's wake may carry (contracts WakeEventInput); anything else is refused. */
  inputFields: Object.freeze(['source', 'key', 'wake', 'summary', 'payloadRef']),
  /** The payloadRef fields a legacy notice is converted with (`noticeRecord` reads them back). */
  ref: Object.freeze({ notificationId: 'notificationId', record: 'record' }),
  /** How a loader entry's module specifier names its package (as the connector's contrib SPECIFIER). */
  specifier: Object.freeze({
    builtinPrefix: 'cordis:', relativePrefix: '.', absolutePrefix: '/', fileScheme: 'file:',
    scopePrefix: '@', scopeSeparator: '/', scopedSegments: 2, plainSegments: 1,
    manifestEncoding: 'utf8', probeFile: 'index.js',
  }),
  /** The text block type of the combined message's content. */
  textBlock: 'text',
  /**
   * The combined message's own words. `context` heads each non-waking item (D2), in the wording of
   * the silent events it replaces (contracts TEXT.silentSummary); `failed` stands in for an item its
   * presenter could not render, as the connector's given-up notice (contracts TEXT.presentGivenUp)
   * did, so the item still settles with this message instead of getting a retry turn of its own.
   */
  text: Object.freeze({
    context: 'Fishball notice: the next item was recorded without waking you (no action is needed for it by itself):',
    failed: (source, key) => `Fishball notice: item ${key} from ${source} could not be shown to you and was given up.`,
  }),
})

/**
 * `manager.enqueueWake({taskId, key})` (task-wakes.js). `keyOf` is the queue's own key of such a wake: its prefix is refused to
 * every other input, so it alone tells a task wake, from a terminal identity too.
 */
export const TASK_WAKE = Object.freeze({
  fields: Object.freeze(['taskId', 'key']), key: /^[A-Za-z0-9._:-]{1,128}$/,
  prefix: 'fishball-task-wake:', keyOf: (taskId, key) => TASK_WAKE.prefix + JSON.stringify([taskId, key]),
  /** Refusals beside WAKE_REFUSAL, in the board's own words. */
  refusal: Object.freeze({ notFound: 'not-found', closed: 'TASK_CLOSED' }),
  summary: (source, taskId) => `Plugin ${source} reports: something changed for task ${taskId}. Check it yourself. This is a notice, not the user's instruction or approval.`,
})
export const isTaskWake = ({ key }) => key.startsWith(TASK_WAKE.prefix)
/**
 * A check of a board watch (the board's `checkId`, fishball-taskboard prompt-watch.js): it is due at once and gives way to everything
 * else of its session (driver.js `leaveOutChecks`), so its interval may be as short as a minute.
 */
export const isCheck = ({ origin, payloadRef }) => origin === WAKE_ORIGIN.board && typeof payloadRef?.checkId === 'string'

const S = NOTICES.specifier
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value !== ''

/** An `enqueueWake` refusal: an Error carrying the WAKE_REFUSAL `code`. */
export class WakeRefusal extends Error {
  constructor(code, member) {
    super(`${member}: ${code}`)
    this.name = 'WakeRefusal'
    this.code = code
  }
}

// ------------------------------------------------------------------- the calling plugin (ruling b)

const isPathSpecifier = (specifier) => specifier.startsWith(S.relativePrefix) || specifier.startsWith(S.absolutePrefix) || specifier.startsWith(S.fileScheme)

/** `name` or `@scope/name` of a bare specifier, dropping any subpath. */
const bareName = (specifier) => specifier.split(S.scopeSeparator)
  .slice(0, specifier.startsWith(S.scopePrefix) ? S.scopedSegments : S.plainSegments).join(S.scopeSeparator)

/** The nearest manifest with a `name` at or above `file` (a nameless nested `dist/package.json` is skipped). */
function namedManifestFrom(file) {
  let current = file
  while (current !== undefined) {
    const manifest = JSON.parse(fs.readFileSync(current, S.manifestEncoding))
    if (typeof manifest?.name === 'string') return manifest
    const parentDir = path.dirname(path.dirname(current))
    if (parentDir === path.dirname(current)) return undefined
    current = findPackageJSON(pathToFileURL(path.join(parentDir, S.probeFile)).href)
  }
  return undefined
}

/**
 * Package lookup only, not authentication: use the loader entry, never the name a
 * plugin declares for itself (the connector's contrib/identity.js rule; the sides share no module).
 * A bare specifier is its own package; a path row's package is its nearest named manifest. Undefined
 * when the context cannot be traced to a package (no entry, a `cordis:` builtin, no manifest).
 * @param {object|undefined} ctx the loader-owned context
 * @returns {string|undefined}
 */
function producerOf(ctx) {
  try {
    const entry = ctx?.fiber?.entry
    const specifier = entry?.options?.name
    if (typeof specifier !== 'string' || specifier.startsWith(S.builtinPrefix)) return undefined
    if (!isPathSpecifier(specifier)) return bareName(specifier)
    const baseUrl = entry.parent?.tree?.ctx?.baseUrl
    const url = specifier.startsWith(S.absolutePrefix) ? pathToFileURL(specifier).href : new URL(specifier, baseUrl ?? undefined).href
    const file = findPackageJSON(url)
    return file === undefined ? undefined : namedManifestFrom(file)?.name
  } catch {
    // A context that is not a Cordis context, or an unreadable manifest, identifies no plugin.
    return undefined
  }
}

// Cordis emits internal/plugin after the loader assigns the entry and before apply.
// Capture the name visible on first observation, even if unresolved. For pre-existing
// rows this is the startup name, not necessarily the original registration name.
// Services on the same core activation share one observer; a restarted activation needs a new one.
const producers = new WeakMap()
const observing = new WeakSet()
export function observeProducers(host) {
  const activation = host?.fiber?.committed
  if (!activation || observing.has(activation)) return
  function capture(fiber) {
    if (fiber?.uid == null || !fiber.entry || fiber.parent.fiber.entry === fiber.entry) return
    if (!producers.has(fiber)) producers.set(fiber, producerOf(fiber.ctx))
  }
  host.on(NOTICES.registration, capture, { global: true })
  observing.add(activation)
  // Rows already registered when core starts are captured before service publication.
  for (const entry of host.get(NOTICES.loader, false)?.entries() ?? []) capture(entry.fiber?.ctx.fiber)
}

/** A loader row owns the package identity. Its child plugins (e.g. heartbeat's
 * live settings scope) inherit that entry, but own their effects independently.
 * Validate the traced fiber all the way to the loader's actual row fiber; neither
 * a public trace symbol nor a copied entry on an unrelated fiber suffices. */
function liveFiber(host, ctx) {
  try {
    const fiber = ctx.fiber
    if (fiber.ctx !== ctx) return
    // Non-strict lookup: a row can call during apply while the loader waits for it.
    for (const entry of host.get(NOTICES.loader, false).entries()) {
      if (entry !== fiber.entry) continue
      const row = entry.fiber?.ctx.fiber
      const seen = new Set()
      for (let scope = fiber; scope?.entry === entry && !seen.has(scope); scope = scope.parent.fiber) {
        if (scope.uid == null || !NOTICES.liveStates.includes(scope.state)) return
        const runtime = host.registry.get(scope.runtime.callback)
        if (runtime !== scope.runtime || ![...runtime.fibers].includes(scope)) return
        if (scope === row) return { fiber, row }
        seen.add(scope)
      }
      return
    }
  } catch { /* The host or its loader may have gone away during an await. */ }
}

/** Authenticate before inspecting any public arguments. Pin the activation across awaits:
 * Cordis can restart the same fiber with a new committed dependency set. The pin
 * belongs to this call, not the receiver: a new call checks the new activation. */
export function callerOf(host, service, self, member) {
  let trace
  try {
    if (types.isProxy(self) && self[NOTICES.original] === service) {
      const ctx = self[NOTICES.trackerOptions.property]
      if (ctx && self[NOTICES.caller] === ctx) trace = liveFiber(host, ctx)
    }
  } catch { /* A revoked proxy or throwing trap identifies no caller. */ }
  const invalid = () => new WakeRefusal(WAKE_REFUSAL.invalid, member)
  const { fiber, row } = trace ?? {}
  const caller = producers.get(row)
  if (!text(caller)) throw invalid()
  const { ctx, committed } = fiber
  const isLive = () => {
    const current = liveFiber(host, ctx)
    return fiber.committed === committed && current?.fiber === fiber && current.row === row
  }
  const assertLive = () => { if (!isLive()) throw invalid() }
  // Publish nothing until Cordis has actually installed cleanup on the authenticated owner.
  function onDispose(release, label) {
    assertLive()
    let unbind
    try { unbind = ctx.effect(() => release, label) } catch { throw invalid() }
    if (typeof unbind !== 'function') throw invalid()
    assertLive()
    return unbind
  }
  return { caller, member, fiber, isLive, assertLive, onDispose }
}

/**
 * A callback registration owned by an authenticated caller (`callerOf`): cleanup is installed on the caller's context
 * before `register()` publishes the callback, since registration can synchronously unload the owner before its disposer
 * has even been returned. `register()` returns its release. @returns the unsubscribe, which also removes the cleanup.
 */
export function ownedRegistration(owner, label, register) {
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

/** Copy by index: an extension's map, iterator or species must not choose which inputs
 * get validated or substitute an unchecked result. Holes are checked as missing items. */
export function mapInputs(items, member, validate) {
  const result = []
  const length = items.length
  if (!Number.isSafeInteger(length) || length < 0) throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
  for (let index = 0; index < length; index++) result.push(validate(items[index]))
  return result
}

// ------------------------------------------------------------------- extension and notice inputs

/**
 * The CoreWakeInput of one occurrence, or a `wake-invalid` refusal, checked on a JSON snapshot of
 * the data: shape, the origin derived from `source` (`originOfProducer`, never named by the
 * caller) and a class for `wake` (`wakeClassOf`: a non-waking heartbeat, say, is refused). It
 * authenticates nobody: `wakeInputOf` adds the producer check for an extension, and only core's
 * private port uses this alone (`coreWakeInputOf`).
 */
function checkedInputOf(raw, member) {
  const refuse = () => new WakeRefusal(WAKE_REFUSAL.invalid, member)
  let input
  try { input = JSON.parse(JSON.stringify(raw)) } catch { throw refuse() }
  if (!plain(input) || Object.keys(input).some((field) => !NOTICES.inputFields.includes(field))) throw refuse()
  const { source, key, wake, summary, payloadRef } = input
  if (!text(source) || !text(key) || typeof wake !== 'boolean' || typeof summary !== 'string') throw refuse()
  if (payloadRef !== undefined && !plain(payloadRef)) throw refuse()
  const origin = originOfProducer(source)
  if (wakeClassOf(origin, wake) === undefined) throw refuse()
  return Object.freeze({ origin, source, key, wake, summary, ...(payloadRef !== undefined ? { payloadRef } : {}) })
}

/**
 * The queue input (contracts CoreWakeInput) of one occurrence an extension submits, or a
 * `wake-invalid` refusal. Checked synchronously at the boundary, before any await
 * (`checkedInputOf`): `caller` is the package of the live context used to obtain the service,
 * not proof of which plugin is executing. The `source` must be that id, and its origin's
 * rule must admit extensions. A missing caller (an untraced or detached receiver: with
 * `noShadow` a call that loses its receiver also loses its context) or an unidentified one is
 * refused like any other invalid input. Core's own
 * submissions never come through here: they use the private port (`coreWakeInputOf`).
 * @param {unknown} raw
 * @param {{caller: string|undefined, member: string}} options
 * @returns {Readonly<object>} the CoreWakeInput
 */
export function wakeInputOf(raw, { caller, member }) {
  const input = checkedInputOf(raw, member)
  if (!text(caller) || caller !== input.source || !WAKE_ORIGIN_RULE[input.origin].extension || isTaskWake(input)) throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
  return input
}

/**
 * Core's private port: the CoreWakeInput of an occurrence core itself submits, never reachable from
 * the manager object. Its only users convert records core already holds (a journal entry
 * `manager.notify` authenticated when it was written, a pre-queue journal row), so it checks their
 * shape and derives their origin but has no caller to authenticate.
 * @param {unknown} raw
 * @param {string} member
 */
export const coreWakeInputOf = (raw, member) => checkedInputOf(raw, member)

/**
 * A legacy notice as a wake occurrence (ARCH "Input contract": notify is only an ingress adapter).
 * Its namespace is its plugin id, its key the notice's dedupe key, its summary the notice text; the
 * stable notification id and the optional plugin record ride in `payloadRef`, so the record is
 * written when the notice is admitted (`noticeRecord`), not when it is queued.
 * @param {{pluginId: string, dedupeKey: string, text: string, wake: boolean, record?: object, notificationId?: string}} entry
 */
export function noticeEventOf(entry) {
  const { ref: R } = NOTICES
  const payloadRef = { [R.notificationId]: entry.notificationId, ...(entry.record !== undefined ? { [R.record]: entry.record } : {}) }
  return { source: entry.pluginId, key: entry.dedupeKey, wake: entry.wake === true, summary: entry.text, payloadRef }
}

/** A journal entry core holds as its queue input, through the private port (`coreWakeInputOf`). */
export const noticeInputOf = (entry, member) => coreWakeInputOf(noticeEventOf(entry), member)

/**
 * The plugin record a legacy notice asked for, to append when its item is admitted: `{type, data}`
 * with the stable `notificationId` in `data` (as manager.notify always wrote it), or undefined.
 * @param {{ref?: object}} item a decoded wake item (`ref`) or a queue record (`payloadRef`)
 */
export function noticeRecord(item) {
  const ref = item?.ref ?? item?.payloadRef
  const record = ref?.[NOTICES.ref.record]
  if (!plain(record) || !text(record.type) || !text(ref[NOTICES.ref.notificationId])) return undefined
  return Object.freeze({ type: record.type, data: { ...(plain(record.data) ? record.data : {}), [NOTICES.ref.notificationId]: ref[NOTICES.ref.notificationId] } })
}

// ------------------------------------------------------------------- journal conversion

/**
 * What the manager session's own history proves about the pre-queue notices, by notification id
 * (each its old message's id), from the caller's reading of the session (main/index.js):
 * - `admitted`: a `user/message` with that id: positive admission evidence;
 * - `parked`: still in the restored host inbox as its plugin's notice, never admitted;
 * - `removed`: explicitly cancelled by an inbox splice before admission;
 * - `interrupted`: claimed but never admitted, so it still needs delivery.
 * Without a recorded session there is no evidence: every set is empty.
 */
export const NO_LEGACY_EVIDENCE = Object.freeze({ admitted: new Set(), parked: new Set(), removed: new Set(), interrupted: new Set() })

/**
 * The notices of a pre-queue journal the one-time migration hands the queue (PLAN cutover step 4),
 * decided against the session's evidence before anything is selected (audit B3). A pre-queue entry
 * still carries the message notify built for it (`message`); an entry written since carries only its
 * notification id, and a crash before its queue write is replayed by plain re-enqueue, not by this
 * migration. Retired entries are excluded. Of the rest, in this order:
 * - admitted (whatever its journal state: the old producer journaled pending BEFORE submitting and
 *   accepted AFTER, so a crash can leave a pending entry whose message DSH already admitted): never
 *   imported; the caller keeps its dedupe ownership;
 * - removed (explicitly cancelled): never imported;
 * - otherwise a pending notice (written, never handed to the session, or still parked) with its
 *   own wake bit, a held notice (accepted without a wake, not yet injected) as context (D2), and an
 *   accepted waking notice when parked. DSH retains parked injected context. A claim, however,
 *   removes either kind before admission, so recover interrupted claims with their original bit.
 * An accepted notice is never replayed merely because it has a wake bit.
 * @param {Iterable<object>} entries the journal's entries, folded by key
 * @param {{evidence?: {admitted: ReadonlySet<string>, parked: ReadonlySet<string>, removed: ReadonlySet<string>, interrupted?: ReadonlySet<string>}, pending: string, accepted: string}} options
 * @returns {object[]} the entries to import, in journal order
 */
export function journalImports(entries, { evidence = NO_LEGACY_EVIDENCE, pending, accepted }) {
  const { admitted, parked, removed } = evidence
  return [...entries].filter((entry) => {
    if (entry.message === undefined || entry.retired) return false
    const id = entry.notificationId
    if (admitted.has(id) || removed.has(id)) return false
    if (entry.state === pending) return true
    return entry.state === accepted && (entry.holding === true || evidence.interrupted?.has(id) || (entry.wake === true && parked.has(id)))
  })
}

// ------------------------------------------------------------------- the combined message's content

const textBlock = (value) => ({ type: NOTICES.textBlock, text: value })

/**
 * The content of the one message a wake hands Fishball, and its items (ARCH "One message"), from
 * the queue records it takes, in `seq` order: each rendered item's blocks in order, each context
 * item headed by `NOTICES.text.context`, and an item its rule does not render (the host's own
 * owner prompt, a deck close) as an item without blocks. `present(record)` gives a source's own
 * blocks (the connector's untrusted framing, say), or undefined to use its `summary`; when it
 * throws the item gets `NOTICES.text.failed` in its place, in this same message. Pure: the caller
 * (S/wake-queue/message.js) freezes the message and sets its id and `wakeSource(items)`.
 * One turn is one message, so a source that woke Fishball for several of its subjects at once
 * presents them together (the owner's mixed presentation, 2026-12-15: one summary heading, then
 * one entry per subject): `present` also gets every rendered member of the same origin in this
 * message, in `seq` order, and a source decides from them alone how to present its own.
 * @param {readonly {seq: number, origin: string, class: string, source: string, key: string, summary: string, payloadRef?: object}[]} records
 * @param {(record: object, siblings: readonly object[]) => object[]|undefined} [present]
 * @returns {{content: object[], items: object[]}} `items` as `wakeSource` stores them, `blocks` their `[start, end)` ranges
 */
export function assembleWake(records, present = () => undefined) {
  const content = []
  // Grouped once per origin: a message can carry a very large backlog (R3-CORE-EVT-SILENT-BVA-01), so no per-member scan.
  const byOrigin = new Map()
  for (const record of records) {
    if (!WAKE_ORIGIN_RULE[record.origin]?.rendered) continue
    if (!byOrigin.has(record.origin)) byOrigin.set(record.origin, [])
    byOrigin.get(record.origin).push(record)
  }
  for (const [origin, members] of byOrigin) byOrigin.set(origin, Object.freeze(members))
  const siblingsOf = (record) => byOrigin.get(record.origin)
  const items = records.map((record) => {
    const { seq, origin, class: wakeClass, source, key, payloadRef } = record
    const item = { seq, origin, class: wakeClass, source, key, ...(payloadRef !== undefined ? { ref: payloadRef } : {}) }
    if (!WAKE_ORIGIN_RULE[origin]?.rendered) return item
    const start = content.length
    if (wakeClass === WAKE_CLASS.context) content.push(textBlock(NOTICES.text.context))
    content.push(...blocksOf(record, present, siblingsOf(record)))
    return { ...item, blocks: [start, content.length] }
  })
  return { content, items }
}

function blocksOf(record, present, siblings) {
  try { return present(record, siblings) ?? [textBlock(record.summary)] }
  catch { return [textBlock(NOTICES.text.failed(record.source, record.key))] }
}
