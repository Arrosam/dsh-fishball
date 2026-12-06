/**
 * Verification of archives and successor (ARCHITECTURE.md §2.6, §2.5 I3). A failed check is a Verdict, never a throw;
 * `reason` names the check, never content. Archives hold plain text only, so the plan is the only source of identities;
 * discovery follows the manager's `session_search` request (owner, after G0-3: the only way archives are found).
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
  reason: Object.freeze({ segments: 'segments', identity: 'identity', parity: 'parity', probe: 'probe', context: 'context', replies: 'replies', state: 'state', owners: 'owners' }),
  // A token as FTS5's unicode61 tokenizer (dsh-session-query-sqlite) splits text. The term is sent as one quoted
  // phrase, so a mark FTS treats as a separator still matches the same adjacent tokens.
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
  // Nothing searchable (no turns, whitespace or punctuation only): parity is the whole proof (§2.6).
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

/** §2.6: `plan` is steps.js planOf's plan, `query` DSH's sessionQuery service, `cwd` the manager's header.cwd. */
export const verifyArchive = (plan, ports) => firstFailure(archiveChecks(plan, ports))

/** The model-facing history: derived messages without the system head; message ids may be fresh in a successor. */
const modelContext = (session) => {
  const messages = session.deriveMessages()
  return (messages[0]?.role === HISTORY.archive.role.system ? messages.slice(1) : messages).map(({ id, ...message }) => message)
}

// installDirectReplies' dry-run host port: nothing is flushed or subscribed (a marker it appends stays in the throwaway).
const DRY_RUN = Object.freeze({ get: () => Object.freeze({ flush: async () => true }), on: () => undefined })

/**
 * §2.6. `operational` is DSH's session projection registry: the folded unit states (e.g. dsh-plan-mode's `entered`, not
 * the client view) must equal the source's; without it the rotation is declined. Unregistered units drive nothing.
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
 * §2.5 I3: every owner-visible occurrence of the frozen source is, in order, in this plan's archive turns, carried by the
 * successor with the same blocks, or archived earlier, and nothing else (e.g. shadowed by a failed compaction) is a gap.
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
