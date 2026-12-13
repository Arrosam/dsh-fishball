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
import { WAKE_CLASS, WAKE_ORIGIN_RULE, WAKE_REFUSAL, originOfProducer, wakeClassOf } from 'fishball-shared/wake-source'

export const NOTICES = Object.freeze({
  /**
   * Cordis's tracker (`Symbol.for('cordis.tracker')`, cordis 4.0.5 and 4.1.0; as events/constants.js
   * HOST): a service object carrying it is traced, so inside its methods `this.ctx` is the context
   * the caller reached it through. `noShadow` keeps that use-site context.
   */
  tracker: Symbol.for('cordis.tracker'),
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
 * The real plugin id of a traced caller: the package of its context's loader entry, never the name a
 * plugin declares for itself (the connector's contrib/identity.js rule; the sides share no module).
 * A bare specifier is its own package; a path row's package is its nearest named manifest. Undefined
 * when the context cannot be traced to a package (no entry, a `cordis:` builtin, no manifest).
 * @param {object|undefined} ctx the traced use-site context (`this.ctx`)
 * @returns {string|undefined}
 */
export function producerOf(ctx) {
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

// ------------------------------------------------------------------- extension and notice inputs

/**
 * The queue input (contracts CoreWakeInput) of one occurrence an extension submits, or a
 * `wake-invalid` refusal. Checked synchronously at the boundary, on a JSON snapshot of the caller's
 * data, before any await:
 * - `caller`: the traced caller's real plugin id (`producerOf`). When the call was traced the
 *   `source` must be that id and its origin's rule must admit extensions (MANAGER RULING b); a
 *   traced call whose package cannot be identified is refused. An untraced call (null) is trusted,
 *   the interim rule until the cutover traces fishballInstance (card O); then only core's own
 *   callers are untraced.
 * - the origin is derived from `source` (`originOfProducer`), never named by the caller; the class
 *   it gets for `wake` must exist (`wakeClassOf`): a non-waking heartbeat, say, is refused.
 * @param {unknown} raw
 * @param {{caller: string|undefined|null, member: string}} options `caller` null: untraced
 * @returns {Readonly<object>} the CoreWakeInput
 */
export function wakeInputOf(raw, { caller, member }) {
  const refuse = () => new WakeRefusal(WAKE_REFUSAL.invalid, member)
  let input
  try { input = JSON.parse(JSON.stringify(raw)) } catch { throw refuse() }
  if (!plain(input) || Object.keys(input).some((field) => !NOTICES.inputFields.includes(field))) throw refuse()
  const { source, key, wake, summary, payloadRef } = input
  if (!text(source) || !text(key) || typeof wake !== 'boolean' || typeof summary !== 'string') throw refuse()
  if (payloadRef !== undefined && !plain(payloadRef)) throw refuse()
  const origin = originOfProducer(source)
  if (wakeClassOf(origin, wake) === undefined) throw refuse()
  if (caller !== null && (caller !== source || !WAKE_ORIGIN_RULE[origin].extension)) throw refuse()
  return Object.freeze({ origin, source, key, wake, summary, ...(payloadRef !== undefined ? { payloadRef } : {}) })
}

/**
 * A legacy notice's wake input (ARCH "Input contract": notify is only an ingress adapter). Its
 * namespace is its plugin id, its key the notice's dedupe key, its summary the notice text; the
 * stable notification id and the optional plugin record ride in `payloadRef`, so the record is
 * written when the notice is admitted (`noticeRecord`), not when it is queued.
 * @param {{pluginId: string, dedupeKey: string, text: string, wake: boolean, record?: object, notificationId: string}} entry
 */
export function noticeInputOf(entry, options) {
  const { ref: R } = NOTICES
  const payloadRef = { [R.notificationId]: entry.notificationId, ...(entry.record !== undefined ? { [R.record]: entry.record } : {}) }
  return wakeInputOf({ source: entry.pluginId, key: entry.dedupeKey, wake: entry.wake === true, summary: entry.text, payloadRef }, options)
}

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
 * What the legacy notice journal hands the queue (PLAN cutover step 4), from its entries folded by
 * key (the journal's in-memory map; mail entries excluded, they keep their own stronger evidence):
 * - a pending notice (written, never queued): imported with its own wake bit;
 * - a held notice (accepted without a wake, not yet injected): imported as context (D2);
 * - an accepted waking notice whose notification id (its legacy message id) is in `parked` (positively identified by the caller
 *   as still parked, unadmitted, in the restored host inbox): imported once, and its id returned in
 *   `remove` so that owned copy is taken out before the host releases restored work.
 * An accepted notice is never replayed merely because it has a wake bit. Returns the entries
 * imported (to mark accepted once the queue holds them), their inputs in journal order, and `remove`.
 * @param {Iterable<object>} entries
 * @param {{parked?: ReadonlySet<string>, isMail: (entry: object) => boolean, pending: string, accepted: string}} options
 */
export function journalImports(entries, { parked = new Set(), isMail, pending, accepted }) {
  const imported = []
  const remove = []
  for (const entry of entries) {
    if (isMail(entry) || entry.retired) continue
    const parkedCopy = entry.state === accepted && entry.wake === true && !entry.holding && parked.has(entry.notificationId)
    if (entry.state === pending || (entry.state === accepted && entry.holding) || parkedCopy) imported.push(entry)
    if (parkedCopy) remove.push(entry.notificationId)
  }
  return { imported, remove }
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
 * @param {readonly {seq: number, origin: string, class: string, source: string, key: string, summary: string, payloadRef?: object}[]} records
 * @param {(record: object) => object[]|undefined} [present]
 * @returns {{content: object[], items: object[]}} `items` as `wakeSource` stores them, `blocks` their `[start, end)` ranges
 */
export function assembleWake(records, present = () => undefined) {
  const content = []
  const items = records.map((record) => {
    const { seq, origin, class: wakeClass, source, key, payloadRef } = record
    const item = { seq, origin, class: wakeClass, source, key, ...(payloadRef !== undefined ? { ref: payloadRef } : {}) }
    if (!WAKE_ORIGIN_RULE[origin]?.rendered) return item
    const start = content.length
    if (wakeClass === WAKE_CLASS.context) content.push(textBlock(NOTICES.text.context))
    content.push(...blocksOf(record, present))
    return { ...item, blocks: [start, content.length] }
  })
  return { content, items }
}

function blocksOf(record, present) {
  try { return present(record) ?? [textBlock(record.summary)] }
  catch { return [textBlock(NOTICES.text.failed(record.source, record.key))] }
}
