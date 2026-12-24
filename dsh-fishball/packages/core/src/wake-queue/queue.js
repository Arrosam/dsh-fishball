/**
 * The one wake queue (owner-approved design docs/design/wake-queue, decisions D1-D6; ARCH "One
 * rule", "The only driver", "Persistence and failure boundaries"): the durable ordered set of
 * pending wake records across main and task sessions, the synchronous
 * take of one destination’s eligible set and the one-update settlement of its members. It decides nothing
 * about idleness, activation or sending: the driver asks `dueAt` and `take`; the host observations
 * call `settle`, `restore` and `applied`.
 *
 * Record lifecycle: `enqueue` (durable) -> pending -> `take` (in memory only: the record stays
 * durable and pending, hidden from later takes) -> `settle` (durable: removed from pending, a
 * terminal outcome recorded) -> `applied` (durable: the outcome's domain projections are done).
 * `restore` returns handed members to pending; `discard` withdraws unhanded ones. A registered
 * source view (`registerSource`) vets its records' currency and receives their outcomes. A crash before
 * settlement replays the members at the next start (ARCH "Atomicity limit").
 *
 * Deterministic: the only clock is the injected `now`, sampled on the storage writer when a
 * record is added (ARCH "Input contract"); no timer lives here.
 */
import { isDeepStrictEqual } from 'node:util'
import { WAKE_CLASS, WAKE_ORIGIN, WAKE_ORIGIN_RULE, WAKE_REFUSAL, WAKE_RELEASE, wakeClassOf } from 'fishball-shared/wake-source'
import { WAKE_QUEUE } from '../../contracts/constants.js'
import { journalLimits } from '../manager/journal-limits.js'
import { isCheck, isTaskWake } from './notices.js'
import { MAIN_TARGET, WAKE_STORE, digest, matchesTarget, newHash, prefixOf, projectMessageIdOf, validDelivery, validRequest, wakeRefusal, wakeTarget } from './store.js'
export { projectMessageIdOf }

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value !== ''
const invalid = () => { throw wakeRefusal(WAKE_REFUSAL.invalid) }
const plainPrototype = (value) => [Object.prototype, null].includes(Object.getPrototypeOf(value))

/**
 * A deep, frozen copy of JSON data with object keys sorted, so equal data has one serialization
 * (the conflict check compares occurrences by it); anything else is refused `wake-invalid`.
 * Taken synchronously, so the caller's later mutation cannot change what is stored.
 */
function jsonSnapshot(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : invalid()
  if (Array.isArray(value)) return Object.freeze(value.map(jsonSnapshot))
  if (!plain(value) || !plainPrototype(value)) invalid()
  return Object.freeze(Object.fromEntries(Object.keys(value).sort().map((key) => [key, jsonSnapshot(value[key])])))
}

// Bind each compact receipt to its exact member without retaining the payload itself.
const bindingOf = ({ target, seq, origin, class: kind, source, key }, ref) =>
  digest(JSON.stringify([target.sessionId, seq, origin, kind, source, key, jsonSnapshot(ref ?? null)]))
// A plugin's task wake is one occurrence wherever it is addressed: its task may get a Session of its own between two tries.
const identityOf = (record) => JSON.stringify([isTaskWake(record) ? null : record.target.sessionId, record.source, record.key])
/** Whether `source` already has an unsettled wake for the task `input` names: a plugin gathers its changes rather than pile them up. */
const wakesTask = (pending, input) => pending.some((record) => isTaskWake(record) && record.source === input.source && record.payloadRef.taskId === input.payloadRef.taskId)
const seqSet = (records) => new Set(records.map((record) => record.seq))
/** One settled entry's identity: its message and member seqs (a member settles once, so no two entries share one). */
const entryKeyOf = (entry) => JSON.stringify([entry.messageId, entry.members.map((member) => member.seq)])

/**
 * One validated, snapshotted occurrence (`CoreWakeInput`): its class derived from its origin's rule
 * (`wakeClassOf`), and `print`, the digest of what makes it this occurrence (origin, class,
 * summary, payloadRef): the same identity with another print is a conflicting reuse.
 * Authenticating the origin is the caller's (the public `enqueueWake` derives it; ruling b).
 * `delivery` (Q04) is a task record's delivery identity, stamped by recipients.js `enqueueForTask` only: a task
 * target's alone, opaque here and outside the occurrence's identity and print (the driver compares it at hand-over).
 */
function inputOf(raw) {
  if (!plain(raw) || !text(raw.source) || !text(raw.key) || typeof raw.summary !== 'string') invalid()
  const target = wakeTarget(raw.target)
  const kind = wakeClassOf(raw.origin, raw.wake)
  if (kind === undefined || !(raw.payloadRef === undefined || plain(raw.payloadRef))) invalid()
  if (raw.delivery !== undefined && !validDelivery(target, raw.delivery)) invalid()
  if (raw.origin === WAKE_ORIGIN.projectMessage) {
    const ref = raw.payloadRef
    // A coordinator message is a project-lane, project-scoped occurrence with no task: its
    // payload names the project and sender, and its stamp is {projectId, taskId: null}.
    if (target.kind !== 'project' || !plain(ref) || !text(ref.projectId) || !text(ref.fromSessionId)
      || raw.delivery === undefined || raw.delivery.projectId !== ref.projectId || raw.delivery.taskId !== null) invalid()
  }
  const payloadRef = raw.payloadRef === undefined ? undefined : jsonSnapshot(raw.payloadRef)
  const delivery = raw.delivery === undefined ? undefined : jsonSnapshot(raw.delivery)
  const print = digest(JSON.stringify([raw.origin, kind, raw.summary, payloadRef ?? null]))
  return Object.freeze({
    target, origin: raw.origin, class: kind, source: raw.source, key: raw.key, summary: raw.summary,
    ...(payloadRef ? { payloadRef } : {}), ...(delivery ? { delivery } : {}), print,
  })
}

/** The inputs of one `enqueue` call, validated and snapshotted before any await. */
export const inputsOf = (events) => Object.freeze((Array.isArray(events) ? events : [events]).map(inputOf))

const SEQUENCE_SEPARATOR = ','
const idFromDigest = (hash, prefix) => prefix + hash.slice(0, WAKE_STORE.messageIdDigestChars)
const ordered = (seqs) => seqs.every((seq, i) => Number.isSafeInteger(seq) && seq >= WAKE_STORE.firstSeq && (!i || seq > seqs[i - 1]))

/**
 * The composite message id of a handoff: the destination prefix plus a digest of its member
 * sequence numbers. The same members give the same id (a retry of an unadmitted handoff, as the
 * legacy batches were redelivered under their id); other members another id.
 * @param {readonly number[]} seqs - in `seq` order.
 */
export const messageIdOf = (seqs, target = MAIN_TARGET) => idFromDigest(digest(seqs.join(SEQUENCE_SEPARATOR)), prefixOf(target))

// Before explicit idSeqs, later arrivals extended the original ordered prefix. Check only
// prefixes (never arbitrary subsets), incrementally so a large batch stays linear.
function matchesOriginalId(id, seqs, target) {
  if (messageIdOf(seqs, target) === id) return true
  const hash = newHash()
  for (const seq of seqs.slice(0, -1)) {
    hash.update(String(seq))
    if (idFromDigest(hash.copy().digest(WAKE_STORE.messageIdDigestEncoding), prefixOf(target)) === id) return true
    hash.update(SEQUENCE_SEPARATOR)
  }
  return false
}

/** Whether `id` is a composite wake message's id (a restored inbox copy core may own). */
export const isWakeMessageId = (id) => typeof id === 'string' && id.startsWith(WAKE_STORE.messageIdPrefix)

/**
 * Adds `inputs` to `state` in order, all or none (the pure reducer of `enqueue` and of the
 * import): each new identity gets the next `seq`, `timeMs` and, when ordinary, `dueAtMs`. An
 * identity already pending (handed included) or retained as terminal with the same print is an
 * idempotent replay (it only stamps a pending record that had no `delivery`); with another print the whole call is refused `wake-conflict`.
 * @returns {{state: object, value: readonly object[]}} the added records (`state` unchanged when none).
 */
export function appendTo(state, inputs, { timeMs, dueAtMs }) {
  const known = new Map([...state.terminal, ...state.pending].map((entry) => [identityOf(entry), entry.print]))
  const added = []
  // A record queued before deliveries were stamped takes its replay's stamp (PS1-WORKER upgrade), so a later move or close
  // of its task still withdraws it.
  const stamps = new Map()
  const unstamped = new Set(state.pending.filter((entry) => entry.delivery === undefined).map(identityOf))
  let seq = state.nextSeq
  for (const input of inputs) {
    const print = known.get(identityOf(input))
    if (print === input.print) {
      if (input.delivery !== undefined && unstamped.has(identityOf(input))) stamps.set(identityOf(input), input.delivery)
      continue
    }
    if (print !== undefined) throw wakeRefusal(WAKE_REFUSAL.conflict)
    if (isTaskWake(input) && wakesTask(state.pending, input)) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    known.set(identityOf(input), input.print)
    added.push(Object.freeze({ seq: seq++, ...input, timeMs, ...(input.class === WAKE_CLASS.ordinary ? { dueAtMs: isCheck(input) ? timeMs : dueAtMs } : {}) }))
  }
  if (added.length === 0 && stamps.size === 0) return { state, value: Object.freeze([]) }
  const pending = stamps.size === 0 ? state.pending
    : state.pending.map((entry) => (entry.delivery === undefined && stamps.has(identityOf(entry)) ? Object.freeze({ ...entry, delivery: stamps.get(identityOf(entry)) }) : entry))
  return { state: { ...state, nextSeq: seq, pending: [...pending, ...added] }, value: Object.freeze(added) }
}

const deckOf = (record) => record.payloadRef?.[WAKE_STORE.deckField]
const heldUntilClose = (record) => WAKE_ORIGIN_RULE[record.origin].release === WAKE_RELEASE.onDeckClose

/**
 * The eligible records among `available` (in order) and the ones among them that trigger a wake:
 * - a card answer is eligible only beside a pending close of its round (D6); a close that releases
 *   no answer is control metadata only and triggers nothing (no empty turn: ARCH "Close boundary");
 * - context never triggers; immediate and ordinary records do (`dueAt` says when).
 */
function eligibility(available) {
  const closed = new Set(available.filter((record) => record.origin === WAKE_ORIGIN.deckClose).map(deckOf).filter((deck) => deck !== undefined))
  const eligible = available.filter((record) => !heldUntilClose(record) || closed.has(deckOf(record)))
  const released = new Set(eligible.filter(heldUntilClose).map(deckOf))
  const triggers = eligible.filter((record) => record.class !== WAKE_CLASS.context
    && (record.origin !== WAKE_ORIGIN.deckClose || released.has(deckOf(record))))
  return { eligible, triggers }
}

/** The delay setting (whole seconds) as milliseconds; outside its range it reads as the default (WAKE_QUEUE.delay). */
function delayMsOf(seconds) {
  const D = WAKE_QUEUE.delay
  const valid = Number.isSafeInteger(seconds) && seconds >= D.minSeconds && seconds <= D.maxSeconds
  return (valid ? seconds : D.defaultSeconds) * D.msPerSecond
}

/**
 * Drops the oldest terminal identities past the notice journal's dedupe retention (journal-limits.js:
 * trimmed back to `keys` once they pass `keys` plus the slack), never one whose outcome still waits
 * for its domain projections (ARCH: retain terminal keys until those projections are durable).
 */
function retain(state, limits) {
  if (state.terminal.length <= limits.compactAbove) return state
  const unapplied = new Set(state.settled.map((entry) => entry.messageId))
  let excess = state.terminal.length - limits.keys
  const terminal = []
  for (const entry of state.terminal) {
    if (excess > 0 && !unapplied.has(entry.messageId)) excess -= 1
    else terminal.push(entry)
  }
  return { ...state, terminal }
}

// Edited card answers are dismissed in the SAME commit as their admitted siblings. Both the
// terminal identity and replay must use the member's outcome, not just the message default.
const outcomeOf = (member, outcome) => member.dismissed === true ? WAKE_STORE.outcome.dismissed : outcome
const terminalOf = (outcome, messageId) => (record) => Object.freeze({
  target: record.target, seq: record.seq,
  source: record.source, key: record.key, print: record.print, outcome: outcomeOf(record, outcome), messageId,
  ...(messageId === null ? {} : { binding: bindingOf(record, record.payloadRef) }),
})

/** Removes `records` from pending and retains their terminal identities (`settled`: the outcome awaiting projections, if any). */
function closeOut(state, records, outcome, messageId, settled) {
  const gone = seqSet(records)
  const next = {
    ...state,
    pending: state.pending.filter((record) => !gone.has(record.seq)),
    settled: settled === undefined ? state.settled : [...state.settled, settled],
    terminal: [...state.terminal, ...records.map(terminalOf(outcome, messageId))],
  }
  // Q05: drop a settled message's fallback digest and every digest whose records all left pending.
  if (state.rendered !== undefined) {
    const keep = new Set(next.pending.map((record) => record.seq))
    const rendered = state.rendered.filter((entry) => (messageId === null || entry.messageId !== messageId)
      && entry.seqs.some((seq) => keep.has(seq)))
    if (rendered.length !== state.rendered.length) next.rendered = rendered
  }
  return next
}

/**
 * The queue over an open store (store.js `openWakeStore`).
 * @param options.store - the open store.
 * @param options.now - `() => number`: the injected clock, milliseconds.
 * @param options.delaySeconds - `() => unknown`: the `wake.quietWindowSeconds` setting now; a save
 *   applies from the next ordinary record (its deadline is stored with it).
 * @param options.retention - `() => unknown`: the `noticeJournal` settings whose `keys` bound the
 *   retained terminal identities (journal-limits.js); default its defaults.
 * @param options.warn - `(error) => void`: a source view's failed outcome projection (retried by `replayOutcomes`).
 */
export function createWakeQueue({ store, now, delaySeconds, retention = () => undefined, warn = () => {} }) {
  /** In-memory handoffs: message id -> its members (records) in `seq` order. Never persisted. */
  const handoffs = new Map()
  const handed = new Set()
  const listeners = new Set()
  /** Registered source views by origin (`registerSource`). */
  const views = new Map()
  let closed = false

  function distinctTargets(list) {
    const byKey = new Map()
    for (const target of list) byKey.set(target.sessionId, target)
    return Object.freeze([...byKey.values()])
  }
  function emit(targets) {
    for (const listener of listeners) { try { listener(targets) } catch { /* a listener never fails the queue */ } }
  }
  /** Commits `reduce(state, clock)` (clock sampled on the writer) and notifies listeners when it changed the state. */
  async function update(reduce, targets) {
    let changed = false
    let affected = targets
    const value = await store.commit((state) => {
      const result = reduce(state, { nowMs: now(), delayMs: delayMsOf(delaySeconds()) })
      changed = result.state !== state
      if (changed && affected === undefined && result.targets !== undefined) affected = result.targets
      return changed ? { ...result, state: retain(result.state, journalLimits(retention())) } : result
    })
    if (changed) emit(affected)
    return value
  }
  /** Keeps only the members of `messageId`'s handoff outside `gone`, and unhides `gone`. */
  function release(messageId, gone) {
    for (const seq of gone) handed.delete(seq)
    const kept = (handoffs.get(messageId) ?? []).filter((record) => !gone.has(record.seq))
    if (kept.length === 0) handoffs.delete(messageId)
    else handoffs.set(messageId, Object.freeze(kept))
  }
  /** Whether a record's source view (if any) still holds it current; a throwing view fails closed. A retired origin never is. */
  function current(record) {
    // A missing view normally permits delivery. Keep retired Fishball schedules inert on
    // both timer and direct-input takes; native DSH schedules never enter this queue.
    if (record.origin === WAKE_ORIGIN.schedule) return false
    const view = views.get(record.origin)
    try { return view === undefined || view.isCurrent(record) === true } catch (error) { warn(error); return false }
  }
  /** Drops the settled entries `match` accepts from the outcomes awaiting their projections. */
  function appliedWhere(match, targets) {
    return update((state) => {
      const settled = state.settled.filter((entry) => !match(entry))
      return { state: settled.length === state.settled.length ? state : { ...state, settled }, value: undefined }
    }, targets)
  }
  /**
   * Applies one settled outcome to the registered source views of its members (outside the writer,
   * ARCH "Settle"), then records it applied. A failed view (a rejection: a view must reject, never
   * resolve, when its domain write did not land or its store cannot tell) leaves it unapplied for
   * `replayOutcomes`. Members of an origin with no view have no projection here. Only this entry is
   * recorded applied: another settlement of the same message (members settled apart) keeps its own
   * evidence until its own projections land.
   */
  async function project(entry) {
    let complete = true
    const projected = []
    for (const member of entry.members) {
      const view = views.get(member.origin)
      if (view === undefined) continue
      // Start every member's projection synchronously: a view reads per-member context (the driver's dismissal reason)
      // during its call, and that context is dropped once `settle` resolves, before these projections finish.
      try {
        projected.push(Promise.resolve(view.settle(member, outcomeOf(member, entry.outcome), entry.failed === true)).catch((error) => { complete = false; warn(error) }))
      } catch (error) { complete = false; warn(error) }
    }
    await Promise.all(projected)
    const own = entryKeyOf(entry)
    if (complete) await appliedWhere((settled) => entryKeyOf(settled) === own, Object.freeze([entry.target]))
  }

  // Producers share one writer and sequence space. A consumer sees just its destination,
  // including during restart, before any handoffs exist in memory.
  const forTarget = (target) => consumer(wakeTarget(target))

  return Object.freeze({
    ...forTarget(MAIN_TARGET),
    forTarget,
    /**
     * Distinct destinations currently represented in durable state (`pending`, `awaitingRequests`,
     * `settled`), in first-seen order; empty once closed.
     */
    targets() {
      if (closed) return Object.freeze([])
      const { pending, awaitingRequests, settled } = store.read()
      return distinctTargets([
        ...pending.map((record) => record.target),
        ...awaitingRequests.map((entry) => entry.target),
        ...settled.map((entry) => entry.target),
      ])
    },
    /**
     * Durably records one occurrence or an array of them (one storage update, all or none, in order).
     * Resolves once recorded or already known; rejects with a `WAKE_REFUSAL` code.
     * @param {object|readonly object[]} events - `CoreWakeInput`s with optional `target`:
     *   `{kind: "main"}` (default) or `{kind: "task", sessionId}`.
     */
    async enqueue(events) {
      const inputs = inputsOf(events)
      await update((state, { nowMs, delayMs }) => {
        const result = appendTo(state, inputs, { timeMs: nowMs, dueAtMs: nowMs + delayMs })
        if (result.state === state) return result
        return { ...result, targets: distinctTargets(result.value.map((record) => record.target)) }
      })
    },
    /** Moves a pending, unhanded plugin wake to the destination its task has by now; its identity is the same on every lane. */
    readdress: ({ seq }, target, delivery) => update((state) => {
      const record = state.pending.find((entry) => entry.seq === seq)
      if (record === undefined || handed.has(seq) || record.target.sessionId === target.sessionId) return { state }
      const pending = state.pending.with(state.pending.indexOf(record), Object.freeze({ ...record, target, delivery }))
      return { state: { ...state, pending }, targets: distinctTargets([record.target, target]) }
    }),
    /**
     * Withdraws pending, unhanded records by identity (`{target, source, key}`), recording them as terminal
     * `discarded` (a later replay of the same key stays a duplicate); a handed record is never
     * rewritten. Resolves to the discarded records.
     */
    discard(identities) {
      const wanted = new Set(identities.map(({ target, source, key }) => identityOf({ target: wakeTarget(target), source, key })))
      return update((state) => {
        const gone = state.pending.filter((record) => wanted.has(identityOf(record)) && !handed.has(record.seq))
        if (gone.length === 0) return { state, value: Object.freeze([]) }
        return {
          state: closeOut(state, gone, WAKE_STORE.outcome.discarded, null),
          value: Object.freeze(gone),
          targets: distinctTargets(gone.map((record) => record.target)),
        }
      })
    },
    /**
     * Registers a core-internal source view `{origin, isCurrent(record), settle(record, outcome)}`:
     * `isCurrent` (synchronous, no I/O) keeps an obsolete record out of `dueAt` and `take` while it
     * stays durable (the source may `discard` it); `settle` (idempotent) is called once per settled
     * member of its origin, and again by `replayOutcomes` for an outcome not yet applied. One view per
     * origin. Returns the unregister.
     */
    registerSource(view) {
      if (!Object.hasOwn(WAKE_ORIGIN_RULE, view?.origin) || typeof view.isCurrent !== 'function' || typeof view.settle !== 'function' || views.has(view.origin)) invalid()
      views.set(view.origin, view)
      emit()
      return () => { if (views.get(view.origin) === view) views.delete(view.origin) }
    },
    /**
     * Runs a reducer `(state, {nowMs, delayMs}) => {state, value}` on the writer: the one-time
     * import's port (migration.js), never a producer's.
     */
    update: (reduce) => update(reduce),
    /**
     * Calls `listener(targets)` after every change of the pending or handed set; `targets` is the
     * frozen list of affected destinations when known, or `undefined` for whole-queue changes.
     * Returns the unsubscribe.
     */
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    /** Fences the queue: no handoff survives, later takes find nothing and writes are refused `wake-closed`. */
    close() {
      closed = true
      handoffs.clear()
      handed.clear()
      listeners.clear()
      return store.close()
    },
  })

  function consumer(target) {
    const self = Object.freeze([target])
    const here = (record) => record.target.sessionId === target.sessionId
    const trackedBy = (id) => {
      const records = handoffs.get(id)
      return records && here(records[0]) ? records : undefined
    }
    const available = () => closed ? [] : store.read().pending.filter((record) => here(record) && !handed.has(record.seq))
    const unapplied = () => Object.freeze(store.read().settled.filter(here))
    const awaiting = (state) => state.awaitingRequests.find(here)?.request
    const otherRequests = (state) => state.awaitingRequests.filter((entry) => !here(entry))
    const selected = (include) => eligibility(available().filter((record) => current(record) && include(record)))
    const all = () => true

    return Object.freeze({
      /** The pending records not handed, in `seq` order (read-only). */
      pending: () => Object.freeze(available()),
      /**
       * Q05 fallback: durably records what the queue froze for `messageId` (`message.js` `wakeDigest`),
       * tied to its current member seqs. Used when the host Session cannot carry a plugin record. A retry
       * replaces an earlier digest; settling or discarding its records removes it. No handoff is emitted.
       */
      remember(messageId, fingerprint) {
        if (!text(messageId) || !text(fingerprint)) invalid()
        const members = trackedBy(messageId)
        if (members === undefined) return Promise.resolve()
        const seqs = Object.freeze(members.map(({ seq }) => seq))
        return store.commit((state) => {
          const rendered = state.rendered ?? []
          const existing = rendered.find((entry) => entry.messageId === messageId)
          if (existing?.digest === fingerprint && isDeepStrictEqual(existing.seqs, seqs)) return { state, value: undefined }
          const entry = Object.freeze({ messageId, digest: fingerprint, seqs })
          const next = existing === undefined ? [...rendered, entry] : rendered.map((item) => item === existing ? entry : item)
          return { state: { ...state, rendered: next }, value: undefined }
        })
      },
      /** Q05 fallback: the digest recorded for `messageId`, or undefined (e.g. a plugin-record host). */
      rendered(messageId) {
        return (store.read().rendered ?? []).find((entry) => entry.messageId === messageId)?.digest
      },
      /**
       * When the eligible set is due, in clock milliseconds, or null when nothing triggers (empty,
       * context only, or answers of open decks): the earliest arrival of an immediate record (D1, D3,
       * D6: it ends the delay), else the highest-seq ordinary record's stored deadline (ARCH "The only
       * driver"; a changed setting moves no stored deadline).
       * @param include - `(record) => boolean`: the driver's source eligibility (holds, safety); an
       *   excluded record keeps its durable deadline outside the runnable set.
       */
      dueAt(include = all) {
        const { triggers } = selected(include)
        let due = null
        for (const record of triggers) if (record.class === WAKE_CLASS.immediate && (due === null || record.timeMs < due)) due = record.timeMs
        if (due !== null || triggers.length === 0) return due
        return triggers[triggers.length - 1].dueAtMs
      },
      /**
       * Synchronously detaches every eligible record `include` accepts into one handoff and returns
       * `{messageId, members}`, or null when none is eligible. With the `messageId` of a handoff still
       * tracked it extends that handoff (a direct step already carrying a queue message). Records
       * committed later belong to the next take. No I/O: the driver calls it on its synchronous
       * linearization path; whether the set is due is the driver's question (`dueAt`).
       */
      take({ include = all, messageId } = {}) {
        const { eligible } = selected(include)
        if (eligible.length === 0) return null
        const tracked = messageId === undefined ? undefined : trackedBy(messageId)
        // A raw coordinator message always travels alone under its deterministic caller-derived id.
        // Never extend a composite handoff with one, and never mix one with other records.
        if (tracked !== undefined && tracked[0]?.origin === WAKE_ORIGIN.projectMessage) return null
        const raw = eligible.filter((record) => record.origin === WAKE_ORIGIN.projectMessage)
        let id
        let chosen
        if (tracked === undefined && raw.length > 0) {
          const record = raw[0]
          id = projectMessageIdOf(target, record.key)
          if (trackedBy(id) !== undefined) return null
          chosen = [record]
        } else {
          chosen = eligible.filter((record) => record.origin !== WAKE_ORIGIN.projectMessage)
          if (chosen.length === 0) return null
          id = tracked !== undefined ? messageId : messageIdOf(chosen.map((record) => record.seq), target)
        }
        const members = Object.freeze([...(trackedBy(id) ?? []), ...chosen].sort((a, b) => a.seq - b.seq))
        handoffs.set(id, members)
        for (const record of chosen) handed.add(record.seq)
        emit(self)
        return Object.freeze({ messageId: id, members })
      },
      /** The members a handoff still tracks, or an empty list. */
      members: (messageId) => trackedBy(messageId) ?? Object.freeze([]),
      /**
       * Prove every decoded member against durable state, including terminal members under this id.
       * Old compact receipts without a sequence binding cannot authorize deletion.
       */
      ownsCopy(messageId, items, idSeqs) {
        if (closed || !isWakeMessageId(messageId) || !items.length) return false
        const seqs = items.map((item) => item.seq)
        if (!ordered(seqs)) return false
        const { pending, terminal } = store.read()
        const stored = new Map(pending.filter(here).map((record) => [record.seq, record]))
        const ended = new Map(terminal.filter((entry) => here(entry) && entry.messageId === messageId).map((entry) => [entry.seq, entry]))
        if (!items.every((item) => {
          const record = stored.get(item.seq)
          const receipt = record ?? ended.get(item.seq)
          if (!receipt || receipt.source !== item.source || receipt.key !== item.key) return false
          if (!record) return receipt.binding === bindingOf({ ...item, target }, item.ref)
          return record.origin === item.origin && record.class === item.class && isDeepStrictEqual(record.payloadRef, item.ref)
        })) return false
        if (idSeqs === undefined) return matchesOriginalId(messageId, seqs, target)
        // A direct step can insert a previously held (lower seq) record.
        if (!Array.isArray(idSeqs) || !idSeqs.length || !ordered(idSeqs) || messageIdOf(idSeqs, target) !== messageId) return false
        const present = new Set(seqs)
        return idSeqs.every((seq) => present.has(seq))
      },
      /**
       * Returns a handoff's members (those of `seqs`, default all) to pending with their stored
       * deadlines, not a fresh debounce: no admission happened. Returns the restored records.
       */
      restore(messageId, seqs) {
        const tracked = trackedBy(messageId) ?? []
        const chosen = seqs === undefined ? undefined : new Set(seqs)
        const restored = tracked.filter((record) => chosen === undefined || chosen.has(record.seq))
        if (restored.length === 0) return Object.freeze([])
        release(messageId, seqSet(restored))
        emit(self)
        return Object.freeze(restored)
      },
      /**
       * Settles members of a message in ONE durable update: removes them from pending, records their
       * terminal identities and the outcome awaiting its domain projections (`unapplied`). Members:
       * the tracked handoff's (those of `seqs`, default all); for a message this process does not
       * track (a copy restored from before a restart) the pending, unhanded records of `seqs`.
       * Members no longer pending are skipped. Resolves to the settled entry, or null when none was.
       * @param {string} outcome - a `WAKE_STORE.outcome` value.
       * @param {object} [request] - admitted step `{messageId, sessionId, createdAt?}` until dispatch.
       * @param {readonly number[]} dismissed - subset of seqs to return for correction on admission.
       * @param {boolean} failed - their turn ended in an error; stored, so that a replay still tells their source not to send them again.
       */
      async settle(messageId, outcome, seqs, dismissed = [], request, failed = false) {
        if (!text(messageId) || !Object.values(WAKE_STORE.outcome).includes(outcome)) invalid()
        if (!matchesTarget(target, messageId)) return null
        const continuation = request && Object.freeze({ ...request })
        if (continuation && (continuation.messageId !== messageId || !validRequest(target, continuation))) invalid()
        const tracked = trackedBy(messageId)
        if (tracked === undefined && seqs === undefined) return null
        const chosen = new Set(seqs ?? tracked.map((record) => record.seq))
        const returned = new Set(dismissed)
        const ours = tracked === undefined ? undefined : seqSet(tracked)
        const owns = (record) => here(record) && chosen.has(record.seq) && (ours === undefined ? !handed.has(record.seq) : ours.has(record.seq))
        const entry = await update((state) => {
          const members = state.pending.filter(owns).map((record) => returned.has(record.seq)
            ? Object.freeze({ ...record, dismissed: true }) : record)
          if (members.length === 0) return { state, value: null }
          const settled = Object.freeze({ target, messageId, outcome, members: Object.freeze(members), ...(failed ? { failed } : {}) })
          const next = closeOut(state, members, outcome, messageId, settled)
          // Replace only this destination’s step, on the same writer as settlement.
          if (continuation) next.awaitingRequests = [...otherRequests(state), { target, request: continuation }]
          return { state: next, value: settled }
        }, self)
        if (entry !== null && tracked !== undefined) release(messageId, seqSet(entry.members))
        if (entry !== null) project(entry).catch(warn)
        return entry
      },
      awaitingRequest: () => awaiting(store.read()),
      finishRequest: (messageId) => update((state) => {
        if (awaiting(state)?.messageId !== messageId) return { state }
        return { state: { ...state, awaitingRequests: otherRequests(state) } }
      }, self),
      /** Settled outcomes whose domain projections are not yet recorded as applied, oldest first (replayed after a restart). */
      unapplied,
      /**
       * Records that a message's outcome projections are durable (those no source view applies); its
       * terminal identities may then be compacted.
       */
      applied: (messageId) => appliedWhere((entry) => here(entry) && entry.messageId === messageId, self),
      /**
       * Applies every outcome settled but not yet applied, oldest first (ARCH "Restart": replay
       * unapplied outcomes before reconstructing pending work). Register the source views first.
       */
      async replayOutcomes() {
        for (const entry of unapplied()) await project(entry)
      },
    })
  }
}
