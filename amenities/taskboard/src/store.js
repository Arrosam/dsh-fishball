/**
 * The per-session boards (host-contract.md §一): one row per DSH session id in the storage domain
 * `taskboard_sessions`, keyed by the host-verified session id, never by a title, folder or parent.
 * A row holds that session's board (tasks + memos), its completion reviews, its automation control
 * (switch, route, latched pause, counters, the one continuation intent) and its turn receipts.
 * Every change runs through one queue, so a change always starts from what the previous one
 * committed; a write whose result is unknown stops all later writes until a restart re-reads.
 */
import { CODE, LEGACY, STORE } from './constants.js'
import { assertDocument, emptyBoard, isRecord, refusal } from './board.js'
import { ROUTE_FOLLOW } from './judge-constants.js'

const isInt = (value) => Number.isSafeInteger(value) && value >= 0
/** A schema object in zod's shape (defineDomain probes `safeParse(null)` on a global). */
const schemaOf = (parse) => ({ parse, safeParse: (value) => { try { return { success: true, data: parse(value) } } catch (error) { return { success: false, error } } } })
const broken = () => { throw refusal(CODE.unavailable) }

/** Structural checks only: a later, smaller limit must never make a stored row unreadable. */
function assertRow(value) {
  if (!isRecord(value) || !isRecord(value.control) || !Array.isArray(value.reviews) || !Array.isArray(value.receipts) || !Array.isArray(value.imports)) broken()
  assertDocument(value.board)
  const { control } = value
  if (typeof control.enabled !== 'boolean' || !isInt(control.generation) || !isInt(control.stall) ||
      !(control.route === ROUTE_FOLLOW || (isRecord(control.route) && typeof control.route.provider === 'string' && typeof control.route.model === 'string')) ||
      !(control.pause === null || (isRecord(control.pause) && typeof control.pause.reason === 'string')) ||
      !isRecord(control.highWater) || !Array.isArray(control.credited) || !(control.intent === null || isRecord(control.intent)) ||
      !(control.last === null || isRecord(control.last))) broken()
  if (!value.reviews.every((review) => isRecord(review) && typeof review.reviewId === 'string' && typeof review.taskId === 'string' && isInt(review.reviewVersion))) broken()
  if (!value.receipts.every((receipt) => isRecord(receipt) && typeof receipt.turnKey === 'string')) broken()
  return value
}

function assertGlobal(value) {
  if (!isRecord(value) || typeof value.enabled !== 'boolean' || !(value.legacy === null || isRecord(value.legacy))) broken()
  return value
}

export const emptyControl = () => ({ enabled: true, route: ROUTE_FOLLOW, pause: null, generation: 0, stall: 0, highWater: {}, credited: [], intent: null, last: null })
/** The logical empty board every session has; it is only written on its first change. */
export const emptyRow = () => ({ board: emptyBoard(), reviews: [], control: emptyControl(), receipts: [], imports: [] })
export const emptyGlobal = () => ({ enabled: true, legacy: null })

export const SESSIONS_SPEC = Object.freeze({
  name: STORE.domain, version: STORE.version,
  tables: { [STORE.table]: { valueSchema: schemaOf(assertRow) } },
  global: { schema: schemaOf(assertGlobal), initial: emptyGlobal() },
})

/**
 * The old Fishball board, read only for migration (v1: the bare board; v2: `{board, auto}`). The
 * spec mirrors the old one so the open validates the stored stamp; it is closed after one read and
 * never written, so the original stays sealed for the owner (migration.js).
 */
function assertLegacy(value) {
  if (isRecord(value) && Object.hasOwn(value, 'board')) { assertDocument(value.board); return value }
  return assertDocument(value)
}
export const LEGACY_SPEC = Object.freeze({
  name: LEGACY.domain, version: LEGACY.envelopeVersion, compatibleVersions: [LEGACY.version], tables: {},
  global: { schema: schemaOf(assertLegacy), initial: emptyBoard() },
})

/**
 * @param ctx - the row's context with `ctx.storage.domain`.
 * @param defineDomain - dsh-storage-domain's declaration helper.
 * @returns the store: synchronous reads, queued durable changes, change listeners.
 */
export async function openStore(ctx, { defineDomain }) {
  const domain = await ctx.storage.domain.open(defineDomain(SESSIONS_SPEC))
  const table = domain.table(STORE.table)
  const listeners = new Set()
  let tail = Promise.resolve()
  let writesUncertain = false

  const row = (sessionId) => table.get(sessionId) ?? emptyRow()
  const hasRow = (sessionId) => table.get(sessionId) !== undefined
  const settings = () => domain.global.get()

  /**
   * Run `fn(row, global)` in the queue; it returns `{row?, global?, ...result}`. An omitted or
   * identical `row`/`global` writes nothing. Listeners hear `(sessionId, row)` after a commit.
   * `sessionId` undefined changes the global value only (`row` is then null and ignored).
   */
  function change(sessionId, fn) {
    const result = tail.then(async () => {
      if (writesUncertain) throw refusal(CODE.unavailable)
      const before = sessionId === undefined ? null : row(sessionId)
      const global = settings()
      const { row: proposed = before, global: nextGlobal = global, ...rest } = await fn(before, global)
      const after = sessionId === undefined ? before : proposed
      try {
        if (after !== before) await table.put(sessionId, assertRow(after))
        if (nextGlobal !== global) await domain.global.set(nextGlobal)
      } catch (error) {
        // A JSON backend may publish a rename and then fail fsync: never write another snapshot
        // from a state that may not be the durable one.
        writesUncertain = true
        throw refusal(CODE.unavailable, undefined, error)
      }
      if (after !== before || nextGlobal !== global) {
        for (const listener of listeners) { try { listener(sessionId, after) } catch { /* a page listener never fails a commit */ } }
      }
      return { before, after, global: nextGlobal, result: rest }
    })
    tail = result.catch(() => {})
    return result
  }

  return Object.freeze({
    row, hasRow, settings, change,
    sessions: () => [...table.keys()],
    canWrite: () => !writesUncertain,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    close: () => domain.close(),
  })
}

/** Read the legacy Fishball board once; `undefined` when the domain never held a board. */
export async function readLegacy(ctx, { defineDomain }) {
  const domain = await ctx.storage.domain.open(defineDomain(LEGACY_SPEC))
  try {
    const value = domain.global.get()
    return Object.hasOwn(value, 'board') ? value : { board: value }
  } finally { await domain.close() }
}