/**
 * The wake queue's durable state (owner-approved design docs/design/wake-queue, ARCH "Persistence
 * and failure boundaries"): ONE versioned global snapshot in core's profile-local DSH storage
 * domain, written through ONE short serialized storage-only writer. This module owns the storage
 * names, the state's shape, the composite message id prefix and the refusal error; the queue's
 * rules live in queue.js and the one-time import in migration.js.
 *
 * Why a global snapshot and not a table: an array enqueue, a settlement and an import each change
 * several records, and the design requires each to be one all-or-none update. dsh-storage-domain
 * writes a global durably FIRST and only then publishes it in memory; a rejected write leaves
 * memory untouched, so a failed write never poisons the next call. A backend whose commit outcome
 * is unknown quarantines the domain itself (reads and writes reject until it is reopened, that is
 * reloaded at the next start): every later call is then refused `wake-unavailable`, never acknowledged.
 *
 * Nothing runs on the writer but the reducer it is given: no activation, provider, producer
 * callback, journal flush, host flush or session clear (ARCH). Reducers are synchronous.
 */
import { WAKE_ORIGIN_RULE, WAKE_REFUSAL } from 'fishball-shared/wake-source'

/**
 * - `domain`, `version`: the DSH storage domain (one global, no tables) and its format version;
 * - `messageIdPrefix`: the composite `fishball-wake` message's id prefix (legacy batches were
 *   `fbe_`, schedule occurrences `fbr_`); `messageIdDigest*`: how the rest of the id is derived
 *   from its members (queue.js `messageIdOf`);
 * - `outcome`: a settled member's terminal outcome: admitted by a turn (`user/message`), dismissed
 *   (an explicit removal or Stop of its claimed message) or discarded (withdrawn by its source or
 *   obsolete before handoff);
 * - `firstSeq`: the first sequence number a new queue assigns;
 * - `migrationVersion`: the one-time import's version (migration.js);
 * - `deckField`: the `payloadRef` field naming the question round (deckId) of a card answer and
 *   of its deck close (ARCH "Close boundary"): only a pending close of the same round releases an answer.
 */
export const WAKE_STORE = Object.freeze({
  domain: 'fishball_core_wake_queue',
  version: 2,
  messageIdPrefix: 'fbw_',
  messageIdDigest: 'sha256',
  messageIdDigestEncoding: 'hex',
  messageIdDigestChars: 24,
  outcome: Object.freeze({ admitted: 'admitted', dismissed: 'dismissed', discarded: 'discarded' }),
  firstSeq: 1,
  migrationVersion: 1,
  deckField: 'deckId',
  errorName: 'WakeRefusal',
})

const OUTCOMES = new Set(Object.values(WAKE_STORE.outcome))

/** An `enqueueWake` refusal: an Error whose `code` is a `WAKE_REFUSAL` value. */
export function wakeRefusal(code, cause) {
  const error = new Error(code, cause === undefined ? undefined : { cause })
  error.name = WAKE_STORE.errorName
  error.code = code
  return error
}

/**
 * The state before the first write:
 * - `nextSeq`: the next record's sequence number;
 * - `pending`: unsettled records in `seq` order, handed ones included (a handoff lives in memory
 *   only, so a crash before settlement replays it);
 * - `settled`: terminal outcomes whose domain projections (ledger, schedule, board, mail) are not yet
 *   applied, each `{target, messageId, outcome, members}`; replayed after a restart;
 * - `terminal`: compact receipts `{target, seq, source, key, print, outcome, messageId, binding?}`,
 *   oldest first, kept for idempotency;
 * - `awaitingRequests`: one admitted but undispatched step per destination, independent of projections;
 * - `migration`: null until the one-time import recorded its first source (migration.js).
 */
export const emptyQueueState = () => ({ nextSeq: WAKE_STORE.firstSeq, pending: [], settled: [], terminal: [], awaitingRequests: [], migration: null })

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value !== ''
const whole = (value) => Number.isSafeInteger(value) && value >= 0
const broken = () => { throw wakeRefusal(WAKE_REFUSAL.unavailable) }

// Main survives a manager Clear. A task wake belongs to its original ordinary session,
// never to a board id or the connector endpoint carried in payloadRef.targetId.
const TARGET = Object.freeze({ main: 'main', task: 'task' })
export const MAIN_TARGET = Object.freeze({ kind: TARGET.main })
const validTarget = (target) => plain(target) && Object.hasOwn(target, 'kind') && (target.kind === TARGET.main
  ? Object.keys(target).every((key) => Object.hasOwn(MAIN_TARGET, key)) && target.sessionId === undefined
  : target.kind === TARGET.task && Object.hasOwn(target, 'sessionId') && text(target.sessionId)
    && target.sessionId.trim() !== '' && Object.keys(target).every((key) => key === 'kind' || key === 'sessionId'))

/** Only new producer inputs may omit a target. Stored records must always name one. */
export function wakeTarget(target = MAIN_TARGET) {
  if (!validTarget(target)) throw wakeRefusal(WAKE_REFUSAL.invalid)
  return target.kind === TARGET.main ? MAIN_TARGET : Object.freeze({ kind: TARGET.task, sessionId: target.sessionId })
}

/** A stored record: see queue.js `recordOf`. Its class must be one its origin's rule allows. */
const validRecord = (record) => plain(record) && validTarget(record.target) && whole(record.seq) && Object.hasOwn(WAKE_ORIGIN_RULE, record.origin)
  && Object.values(WAKE_ORIGIN_RULE[record.origin].classes).includes(record.class)
  && text(record.source) && text(record.key) && typeof record.summary === 'string' && text(record.print)
  && whole(record.timeMs) && (record.dueAtMs === undefined || whole(record.dueAtMs))
  && (record.payloadRef === undefined || plain(record.payloadRef))
const validTerminal = (entry) => plain(entry) && validTarget(entry.target) && whole(entry.seq)
  && text(entry.source) && text(entry.key) && text(entry.print) && OUTCOMES.has(entry.outcome)
  && (entry.messageId === null || (text(entry.messageId) && text(entry.binding)))
const validSettled = (entry) => plain(entry) && validTarget(entry.target) && text(entry.messageId) && OUTCOMES.has(entry.outcome)
  && Array.isArray(entry.members) && entry.members.length > 0
  && entry.members.every((member) => validRecord(member) && member.target.sessionId === entry.target.sessionId)

export const validRequest = (target, request) => plain(request) && text(request.messageId) && text(request.sessionId)
  && (target.sessionId === undefined || request.sessionId === target.sessionId)

/** Structural checks only: corrupt data is refused (never repaired), so nothing is guessed from it. */
function assertState(value) {
  if (!plain(value) || !whole(value.nextSeq) || value.nextSeq < WAKE_STORE.firstSeq) broken()
  if (!Array.isArray(value.awaitingRequests)) broken()
  const awaiting = new Set()
  for (const entry of value.awaitingRequests) {
    if (!plain(entry) || !validTarget(entry.target) || !validRequest(entry.target, entry.request)) broken()
    if (awaiting.has(entry.target.sessionId)) broken()
    awaiting.add(entry.target.sessionId)
  }
  if (!Array.isArray(value.pending) || !value.pending.every((record) => validRecord(record) && record.seq < value.nextSeq)) broken()
  if (!Array.isArray(value.settled) || !value.settled.every(validSettled)) broken()
  if (!Array.isArray(value.terminal) || !value.terminal.every(validTerminal)) broken()
  if (!(value.migration === null || plain(value.migration))) broken()
  return value
}

/** A schema in zod's shape (defineDomain probes `safeParse(null)` on a global, which must fail). */
const schema = Object.freeze({
  parse: assertState,
  safeParse: (value) => { try { return { success: true, data: assertState(value) } } catch (error) { return { success: false, error } } },
})

/** Runs async work one at a time; a failure is its caller's, never the next item's. */
function serialQueue() {
  let tail = Promise.resolve()
  return (work) => {
    const run = tail.then(work)
    tail = run.catch(() => {})
    return run
  }
}

/**
 * Opens the queue's domain. `commit(reduce)` runs `reduce(state)` on the writer over the latest
 * durable state; it returns `{state, value}` (`state` the same object: nothing is written) and
 * `commit` resolves to `value` once the new state is durable and published. A reducer's throw
 * rejects that commit only. `read()` is the published state. After `close()` every call is
 * refused `wake-closed`.
 * @param ctx - a Cordis context with `ctx.storage.domain`.
 * @param storageDomain - `{defineDomain}` from `@deepseek-ai/dsh-storage-domain`.
 */
export async function openWakeStore(ctx, { defineDomain }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: WAKE_STORE.domain, version: WAKE_STORE.version, tables: {},
    global: { schema, initial: emptyQueueState() },
  }))
  const queue = serialQueue()
  let closed = false

  function read() {
    if (closed) throw wakeRefusal(WAKE_REFUSAL.closed)
    try { return domain.global.get() } catch (error) { throw wakeRefusal(WAKE_REFUSAL.unavailable, error) }
  }

  const commit = (reduce) => queue(async () => {
    const before = read()
    const { state, value } = reduce(before)
    if (state === before) return value
    try { await domain.global.set(assertState(state)) } catch (error) {
      throw error?.name === WAKE_STORE.errorName ? error : wakeRefusal(WAKE_REFUSAL.unavailable, error)
    }
    return value
  })

  return Object.freeze({
    read,
    commit,
    close: () => { closed = true; return queue(() => domain.close()) },
  })
}
