/**
 * Verification of one rotation's archives and successor (docs/design/history-trim/ARCHITECTURE.md §2.4,
 * "B7 contract"; block B7). Each failed check is a Verdict, never a throw, so the coordinator records it
 * with its step's failure policy; `reason` names the check, never content.
 *
 * - verifyArchive: archives hold plain text only (no SourceRef, no proseKind; B2), so the plan is the
 *   only source of identities and kinds. Parity rebuilds the archive from the plan with the stored header
 *   and compares digests: one rule (archive-events.js) for what an archive is, whether written or checked.
 *   Discovery follows the manager's `session_search` request (owner decision after G0-3: the manager's
 *   search tools are the only way archives are found), so a probe hit proves the manager can find it.
 * - verifyContext: the successor's model context equals the frozen source's, and the manager's
 *   direct-reply reconstruction accepts the successor before it is ever resumed.
 */
import { isDeepStrictEqual } from 'node:util'
import { Session } from '@deepseek-ai/dsh-session'
import { installDirectReplies } from '../manager/direct-reply.js'
import { archiveEvents } from './archive-events.js'
import { coveredBy } from './coverage.js'
import { project } from './projection.js'
import { HISTORY } from './constants.js'
import { eventsDigest } from './session-store.js'

export const VERIFY = Object.freeze({
  /** Verdict.reason: the check that failed (diagnostics only). */
  reason: Object.freeze({ segments: 'segments', identity: 'identity', parity: 'parity', probe: 'probe', context: 'context', replies: 'replies', state: 'state', owners: 'owners' }),
  /**
   * A word-like token as FTS5's unicode61 tokenizer (dsh-session-query-sqlite) splits text: letters,
   * digits and marks. The term is sent as one quoted phrase, so a mark FTS treats as a separator still
   * matches the same adjacent tokens.
   */
  token: /[\p{L}\p{N}\p{M}]+/gu,
  /** DSH's session-query refusal when content search is off (openAt "never"). */
  searchDisabled: 'SESSION_QUERY_SEARCH_DISABLED',
  /** dsh-tool-session-query's session_search scopes every search to the caller's cwd with this filter. */
  cwdFilter: 'cwd',
})

const { reason: REASON } = VERIFY
const OK = Object.freeze({ ok: true })
const failure = (reason, code = HISTORY.logCode.verifyFailed) => Object.freeze({ ok: false, code, reason })

/** Run checks in order; the first false or throwing one is the verdict. Host errors keep only their code. */
async function firstFailure(checks) {
  for (const [reason, check] of checks) {
    try {
      if (await check()) continue
    } catch (error) {
      if (error?.code === VERIFY.searchDisabled) return failure(reason, HISTORY.logCode.searchDisabled)
    }
    return failure(reason)
  }
  return OK
}

/** Every archive entry of the turns in order: the owner message (its one source) and each assistant entry. */
const entriesOf = (turns) => turns.flatMap(({ user, assistant }) => (user ? [{ blocks: user.blocks, sources: [user.source] }, ...assistant] : assistant))

/** Half-open turn ranges that tile [0, turns.length) in plan order (an empty range is a valid segment). */
const tiles = ({ turns, segments }) => segments.reduce(
  (end, { turnRange: [from, to] }) => (from === end && Number.isInteger(to) && to >= from ? to : Number.NaN), 0) === turns.length

/** Identity dedupe: no original is archived twice (equal text under two identities is two entries). */
function uniqueSources(turns) {
  const refs = entriesOf(turns).flatMap(({ sources }) => sources)
  return new Set(refs.map(({ sessionId, seq }) => JSON.stringify([sessionId, seq]))).size === refs.length
}

/** The stored archive is exactly the plan's segment, written in the manager's cwd. */
async function parity({ sessionId, digest }, turns, store, cwd) {
  const stored = await store.stat(sessionId)
  if (stored?.header.cwd !== cwd) return false
  const planned = eventsDigest(archiveEvents(turns, { id: sessionId, cwd, createdAt: stored.header.createdAt }))
  return planned === digest && eventsDigest(await store.readCold(sessionId)) === planned
}

/** The segment's rarest token, case-insensitive; ties go to the longest, then the first seen. */
function probeTerm(turns) {
  const counts = new Map()
  for (const { blocks } of entriesOf(turns)) {
    for (const { text } of blocks) {
      for (const [token] of text.matchAll(VERIFY.token)) {
        const key = token.toLowerCase()
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
  }
  let best
  for (const [token, count] of counts) {
    const length = [...token].length
    if (best === undefined || count < best.count || (count === best.count && length > best.length)) best = { token, count, length }
  }
  return best?.token
}

/** The manager's session_search request (cwd-scoped, no event filters), paged until it names the archive. */
async function discoverable(sessionId, turns, query, cwd) {
  const term = probeTerm(turns)
  // Nothing searchable (no turns, whitespace or punctuation only): parity is the whole proof (§2.4).
  if (term === undefined) return true
  const request = { query: term, sessionFilters: [{ kind: VERIFY.cwdFilter, values: [cwd] }] }
  let cursor
  do {
    const page = await query.searchSessions(cursor === undefined ? request : { ...request, cursor })
    if (page.items.some((hit) => hit.header.id === sessionId)) return true
    cursor = page.nextCursor
  } while (cursor !== undefined)
  return false
}

/** The archive checks in contract order; lazy, so segments are only sliced once they tile. */
function* archiveChecks(plan, { store, query, cwd }) {
  yield [REASON.segments, () => tiles(plan)]
  yield [REASON.identity, () => uniqueSources(plan.turns)]
  for (const segment of plan.segments) {
    const turns = plan.turns.slice(...segment.turnRange)
    yield [REASON.parity, () => parity(segment, turns, store, cwd)]
    yield [REASON.probe, () => discoverable(segment.sessionId, turns, query, cwd)]
  }
}

/**
 * @param {import('./types.js').ArchivePlan} plan
 * @param {{store: import('./types.js').SessionStore, query: {searchSessions: Function}, cwd: string}} ports
 *   `query` is DSH's sessionQuery service, `cwd` the manager's header.cwd
 * @returns {Promise<import('./types.js').Verdict & {reason?: string}>}
 */
export const verifyArchive = (plan, ports) => firstFailure(archiveChecks(plan, ports))

/** The model-facing history: derived messages without the system head; message ids may be fresh in a successor. */
const modelContext = (session) => {
  const messages = session.deriveMessages()
  return (messages[0]?.role === HISTORY.archive.role.system ? messages.slice(1) : messages).map(({ id, ...message }) => message)
}

/**
 * installDirectReplies' host port for a dry run: flushing succeeds and nothing subscribes, so the detached
 * replay is only read (a missing marker it would append stays in the throwaway Session).
 */
const DRY_RUN = Object.freeze({ get: () => Object.freeze({ flush: async () => true }), on: () => undefined })

/**
 * @param {object[]} sourceFrozen the source log at the frozen head, from seq 0
 * @param {{id: string, events: object[]}} successor the staged successor
 * @param {readonly object[]} [projections] the host's message projections (sessions.messageProjections)
 * @param {{checkpoint(session: object): Record<string, {val: unknown}>}} [operational] DSH's session projection registry:
 *   the successor's native unit states (HISTORY.successor.state: goal rounds, plan mode, todos, …; the folded state that
 *   drives behaviour, e.g. dsh-plan-mode's `entered`, not the client view) must equal the source's. Without the registry
 *   equivalence is unproven and the rotation is declined; a unit this DSH does not register drives nothing here.
 * @returns {Promise<import('./types.js').Verdict & {reason?: string}>}
 */
export function verifyContext(sourceFrozen, { id, events }, projections = [], operational) {
  // The id only names the detached replays; derivation never reads it.
  const replay = (log) => Session.create(id, log, undefined, undefined, projections)
  const state = (session) => {
    const rows = operational.checkpoint(session)
    return HISTORY.successor.state.map((key) => rows[key]?.val)
  }
  let source
  let successor
  return firstFailure([
    [REASON.context, () => {
      source = replay(sourceFrozen)
      successor = replay(events)
      return isDeepStrictEqual(modelContext(source), modelContext(successor))
    }],
    [REASON.state, () => operational != null && isDeepStrictEqual(state(source), state(successor))],
    [REASON.replies, async () => {
      await installDirectReplies(DRY_RUN, { id, session: successor }, undefined, { existingOnly: true })
      return true
    }],
  ])
}

/**
 * I3 (§2.10): every owner-visible occurrence of the frozen source (each owner message and each assistant reply or send,
 * as projection.js reads the page's rules) is accounted for before the switch, by occurrence and in order: in this
 * plan's archive turns or carried by the successor (its own projection, through its SeqMap) with the same blocks, each
 * list in the source's order, or archived by an earlier generation (`previous.sources`); and the two lists hold nothing
 * else. Anything else (e.g. shadowed by the checkpoint of a compaction that then failed, or a copy twice) is a gap.
 * @param {object[]} sourceFrozen the source log at the frozen head, from seq 0
 * @param {{origin: object, previous?: import('./types.js').Coverage, turns: import('./types.js').ArchiveTurn[]}} plan
 * @param {{id: string, events: object[], seqMap: import('./types.js').SeqMap}} successor the built successor
 * @returns {import('./types.js').Verdict & {reason?: string}}
 */
export function verifyOwners(sourceFrozen, { origin, previous = { sources: [] }, turns }, { id, events, seqMap }) {
  const key = ({ sources: [{ sessionId, seq }] }) => JSON.stringify([sessionId, seq])
  const earlier = coveredBy(previous)
  // Each list is consumed from its head in the source's order, so a copy serves one occurrence (multiplicity) in order.
  const lists = [entriesOf(turns), entriesOf(project(events, { sessionId: id, seqMap }))].map((list) => ({ list, next: 0 }))
  const kept = (entry) => {
    const at = lists.find(({ list, next }) => next < list.length && key(list[next]) === key(entry))
    if (at === undefined) return entry.sources.every(earlier)
    at.next += 1
    return isDeepStrictEqual(at.list[at.next - 1].blocks, entry.blocks)
  }
  // Nothing else: a copy left over (an extra message, one SourceRef in both lists or twice, out of order) is a gap too.
  const exact = entriesOf(project(sourceFrozen, origin)).every(kept) && lists.every(({ list, next }) => next === list.length)
  return exact ? OK : failure(REASON.owners, HISTORY.logCode.ownerGap)
}
