/**
 * fishball-shared's one reading of Fishball's wake inputs (owner-approved design
 * docs/design/wake-queue, decisions D1-D6): the fixed wake classes, the origins that decide them,
 * the composite `fishball-wake` message source core hands Fishball, the one typed decoder of that
 * source and of the legacy sources it replaces, and the outcome of a manager turn. Users: fishball-core
 * (its queue, driver, direct replies and pending-request reminder), fishball-taskboard and
 * fishball-heartbeat, which cannot import core. Pure data and pure functions; imports nothing.
 *
 * Classes are fixed meanings of trusted origins (ARCH "One rule"), never a caller's choice:
 * - `ordinary`: restarts the configured delay on every new occurrence;
 * - `immediate` (the design's "0 s wake"): ends the delay, the whole eligible set is due now;
 * - `context` (non-waking, D2): no timer change, rides with the next wake. A card answer is context
 *   with the stricter release `onDeckClose` (D6): only its deck's close makes it eligible.
 * A producer only says whether its occurrence wakes (`wake`); the origin decides how.
 */

/** The three fixed classes (ARCH "One rule"). */
export const WAKE_CLASS = Object.freeze({ ordinary: 'ordinary', immediate: 'immediate', context: 'context' })

/** When a context item becomes eligible: with the next drain, or only once its deck closed (D6). */
export const WAKE_RELEASE = Object.freeze({ withNext: 'with-next', onDeckClose: 'on-deck-close' })

/**
 * Whether an item counts as work for its turn (ARCH "One message": a waking connector event, a
 * schedule occurrence or a validated card reply is work even beside a heartbeat; a board-,
 * heartbeat- or reminder-only batch is not). `waking`: work unless it is context.
 */
export const WAKE_WORK = Object.freeze({ never: 'never', waking: 'waking', always: 'always' })

/** Who an item came from. Core derives it; a caller never names it (ARCH "Input contract"). */
export const WAKE_ORIGIN = Object.freeze({
  connector: 'connector',
  board: 'board',
  pendingRequest: 'pending-request',
  schedule: 'schedule',
  mail: 'mail',
  heartbeat: 'heartbeat',
  owner: 'owner',
  channel: 'channel',
  plugin: 'plugin',
  cardAnswer: 'card-answer',
  deckClose: 'deck-close',
  projectMessage: 'project-message',
})

const O = WAKE_ORIGIN
const K = WAKE_CLASS
const R = WAKE_RELEASE
const WORK = WAKE_WORK

/** One origin's rule. `classes`: its class when it wakes (`wake`) and when it does not (`context`); absent: refused. */
const rule = ({ wake, context, work = WORK.never, release = R.withNext, rendered = true, extension = false }) =>
  Object.freeze({ classes: Object.freeze({ ...(wake ? { wake } : {}), ...(context ? { context } : {}) }), work, release, rendered, extension })

/**
 * Each origin's fixed rule (D1-D6; PLAN inventory):
 * - `classes`: see `rule`;
 * - `work`: `WAKE_WORK`;
 * - `release`: when its context items become eligible;
 * - `rendered`: whether the composite message renders it. An owner input is the host's own prompt,
 *   referenced not copied (ARCH "Direct-message drain"); a deck close is control metadata, never
 *   a second model input (ARCH close step 4);
 * - `extension`: reachable from an extension's `manager.enqueueWake` through its producer id
 *   (`originOfProducer`). The others are core's own producers or trusted adapters only.
 * Mail triage is removed without replacement (DESIGN §41.3): its origin stays only so stored
 * records and old history keep their meaning, and it is not `extension`, so its producer is refused
 * instead of passing as an ordinary plugin notice.
 */
export const WAKE_ORIGIN_RULE = Object.freeze({
  [O.connector]: rule({ wake: K.ordinary, context: K.context, work: WORK.waking }),
  [O.board]: rule({ wake: K.ordinary, context: K.context, extension: true }),
  [O.pendingRequest]: rule({ wake: K.ordinary }),
  [O.schedule]: rule({ wake: K.ordinary, work: WORK.always }),
  [O.mail]: rule({ wake: K.ordinary }),
  [O.heartbeat]: rule({ wake: K.immediate, extension: true }),
  [O.owner]: rule({ wake: K.immediate, work: WORK.always, rendered: false }),
  [O.channel]: rule({ wake: K.immediate, work: WORK.always }),
  [O.plugin]: rule({ wake: K.ordinary, context: K.context, extension: true }),
  [O.cardAnswer]: rule({ context: K.context, work: WORK.always, release: R.onDeckClose }),
  [O.deckClose]: rule({ wake: K.immediate, rendered: false }),
  // Main's coordinator message to a Project session (PS1 §3.2): an immediate wake, but never
  // work/reportable owner input: it must not authorize an owner-facing reply or be counted as
  // the owner's words. Only core's own Project-message port submits it (not extension-reachable).
  [O.projectMessage]: rule({ wake: K.immediate }),
})

/**
 * The plugin ids whose notices have an origin of their own. The taskboard's id is restated from
 * fishball-taskboard's `NAMESPACE` because this library imports no V3 package; change both together.
 * Heartbeat's `NAMESPACE` and core's `PENDING_REQUESTS.pluginId` are read from here. This map owns the
 * retired fishball-mail-triage's id (design §41.3, F08), kept so its stored notices still decode;
 * the Fishball page's `HIDDEN_INPUT` restates it.
 * Any other plugin id is `WAKE_ORIGIN.plugin`.
 */
export const WAKE_PRODUCER = Object.freeze({
  'fishball-taskboard': O.board,
  'fishball-heartbeat': O.heartbeat,
  'fishball-mail-triage': O.mail,
  'fishball-core-pending-requests': O.pendingRequest,
})

/**
 * The composite message's source (ARCH "One message"): `{kind, version, items}`, `items` ordered by
 * `seq`, each `{seq, origin, class, source, key, ref?, blocks?}`. `blocks` is the item's
 * half-open range `[start, end)` of the message's content blocks.
 * `legacy`: the source words of the messages this replaces, read by `decodeWakeSource` so old
 * history keeps its meaning: core's event batch, a plugin notice (its `form`), a scheduled
 * occurrence (its occurrence field, whose value is the message's own id) and DSH's typed message.
 */
export const WAKE_SOURCE = Object.freeze({
  kind: 'fishball-wake',
  version: 1,
  legacy: Object.freeze({
    eventBatch: 'fishball-event',
    notice: 'fishball-notice',
    noticeForm: 'plugin',
    schedule: 'schedule',
    occurrenceField: 'fishballOccurrence',
    user: 'user',
  }),
})

/**
 * Why `enqueueWake` refused (ARCH "Input contract"): an invalid shape or an origin/wake pair its
 * rule refuses; the same identity reused for a different occurrence; a closed binding; storage
 * that could not durably record it (never a successful receipt).
 */
export const WAKE_REFUSAL = Object.freeze({
  invalid: 'wake-invalid',
  conflict: 'wake-conflict',
  closed: 'wake-closed',
  unavailable: 'wake-unavailable',
})

/**
 * How a manager turn ended (ARCH "Board repeats"): only `completed` is a completed turn. `stopped`
 * is the owner's Stop and `teardown` an owner teardown; `interrupted` is any other end (an error,
 * a block, a cancel by a parent or a hook). `host`: DSH's `turn/end` reason words they are read
 * from (dsh-session `AgentCancelCause`; core's events/constants.js HOST restates them).
 */
export const TURN_OUTCOME = Object.freeze({
  completed: 'completed',
  stopped: 'stopped',
  teardown: 'teardown',
  interrupted: 'interrupted',
  host: Object.freeze({ completed: 'completed', aborted: 'aborted', causeUser: 'user', causeDisposed: 'disposed' }),
})

const has = (object, key) => Object.hasOwn(object, key)
const text = (value) => typeof value === 'string' && value !== ''
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const count = (value) => Number.isSafeInteger(value) && value >= 0

/**
 * The class an occurrence of `origin` gets, by whether it wakes; undefined when its rule refuses
 * that pair (an unknown origin, a non-waking owner message, a waking card answer).
 * @param {string} origin
 * @param {boolean} wake
 * @returns {string|undefined}
 */
export function wakeClassOf(origin, wake) {
  if (!has(WAKE_ORIGIN_RULE, origin) || typeof wake !== 'boolean') return undefined
  const { classes } = WAKE_ORIGIN_RULE[origin]
  return wake ? classes.wake : classes.context
}

/**
 * The origin of an extension's occurrence, from its producer (plugin) id: its own origin when it
 * has one, else `plugin`. Undefined for a missing id. Authenticating the id is the caller's job.
 * @param {string} producer
 */
export const originOfProducer = (producer) => (text(producer) ? (has(WAKE_PRODUCER, producer) ? WAKE_PRODUCER[producer] : O.plugin) : undefined)

/** Whether `blocks` is a half-open range `[start, end)` of whole indices. */
const blockRange = (blocks) => Array.isArray(blocks) && blocks.length === 2 && count(blocks[0]) && count(blocks[1]) && blocks[0] <= blocks[1]

/** One composite item as stored, or undefined when malformed (unknown origin, class its rule refuses, …). */
function itemOf(raw) {
  if (!plain(raw) || !count(raw.seq) || !has(WAKE_ORIGIN_RULE, raw.origin) || !text(raw.source) || !text(raw.key)) return undefined
  if (!Object.values(WAKE_ORIGIN_RULE[raw.origin].classes).includes(raw.class)) return undefined
  if (raw.ref !== undefined && !plain(raw.ref)) return undefined
  if (raw.blocks !== undefined && !blockRange(raw.blocks)) return undefined
  return Object.freeze({
    seq: raw.seq, origin: raw.origin, class: raw.class, source: raw.source, key: raw.key, legacy: false,
    ...(raw.ref !== undefined ? { ref: raw.ref } : {}),
    ...(raw.blocks !== undefined ? { blocks: Object.freeze([...raw.blocks]) } : {}),
  })
}

/**
 * The composite message source for `items` (in their order), the one writer of the format
 * `decodeWakeSource` reads. Items are taken as given; core validates them before it builds.
 * @param {readonly object[]} items
 */
export const wakeSource = (items) => Object.freeze({ kind: WAKE_SOURCE.kind, version: WAKE_SOURCE.version, items: Object.freeze([...items]) })

const legacyItem = (seq, origin, source, key, ref) => Object.freeze({ seq, origin, class: null, source, key, legacy: true, ...(ref ? { ref } : {}) })

/** A legacy event batch: one connector item per event reference it names (events/delivery.js referenceOf). */
function legacyBatch(message, source) {
  const L = WAKE_SOURCE.legacy
  if (!Array.isArray(source.events)) return [legacyItem(0, O.connector, L.eventBatch, String(message.id ?? ''))]
  return source.events.filter((reference) => plain(reference) && text(reference.key))
    .map((reference, index) => legacyItem(index, O.connector, L.eventBatch, reference.key, Object.freeze({ ...reference })))
}

/**
 * The typed items one session message carries, in order: `{seq, origin, class, source, key, legacy,
 * ref?, blocks?}`. A composite `fishball-wake` message gives its stored items; a malformed item is
 * left out and an unknown version gives none (fail closed: no guessed meaning). A legacy message
 * gives one item per meaning it had, with `class: null` and `legacy: true`: an event batch an item
 * per event reference (`ref` the reference); a plugin notice its producer's origin; a scheduled
 * message `schedule` (`ref.occurrenceId` when core's own occurrence); DSH's typed message `owner`
 * without a `principal` and `channel` with one (core's owner-source.js rule). Anything else
 * (DSH's ambient context, tool output) carries no wake item.
 * @param {{id?: string, source?: object}} message
 * @returns {readonly object[]}
 */
export function decodeWakeSource(message) {
  const source = message?.source
  if (!plain(source)) return Object.freeze([])
  const L = WAKE_SOURCE.legacy
  const id = String(message.id ?? '')
  switch (source.kind) {
    case WAKE_SOURCE.kind:
      if (source.version !== WAKE_SOURCE.version || !Array.isArray(source.items)) return Object.freeze([])
      return Object.freeze(source.items.map(itemOf).filter((item) => item !== undefined))
    case L.eventBatch:
      return Object.freeze(legacyBatch(message, source))
    case L.notice:
      if (source.form !== L.noticeForm || !text(source.pluginId)) return Object.freeze([])
      return Object.freeze([legacyItem(0, originOfProducer(source.pluginId), source.pluginId, id)])
    case L.schedule:
      return Object.freeze([legacyItem(0, O.schedule, L.schedule, id,
        text(id) && source[L.occurrenceField] === id ? Object.freeze({ occurrenceId: id }) : undefined)])
    case L.user:
      return Object.freeze([legacyItem(0, source.principal === undefined ? O.owner : O.channel, L.user, id)])
    default:
      return Object.freeze([])
  }
}

/**
 * Whether a decoded item is work (`WAKE_WORK`). A legacy item has no class, so a legacy event batch
 * stays work, as every batch was before.
 * @param {{origin: string, class: string|null}} item
 */
export function isWorkItem(item) {
  const work = has(WAKE_ORIGIN_RULE, item?.origin) ? WAKE_ORIGIN_RULE[item.origin].work : WORK.never
  return work === WORK.always || (work === WORK.waking && item.class !== K.context)
}

/**
 * The outcome of a turn from its `turn/end` reason (DSH `{kind, reason?}`).
 * @param {{kind?: string, reason?: {kind?: string}}|undefined} reason
 */
export function turnOutcomeOf(reason) {
  const H = TURN_OUTCOME.host
  if (reason?.kind === H.completed) return TURN_OUTCOME.completed
  if (reason?.kind === H.aborted && reason.reason?.kind === H.causeUser) return TURN_OUTCOME.stopped
  if (reason?.kind === H.aborted && reason.reason?.kind === H.causeDisposed) return TURN_OUTCOME.teardown
  return TURN_OUTCOME.interrupted
}
