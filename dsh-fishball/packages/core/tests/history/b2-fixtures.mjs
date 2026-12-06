/**
 * Shared test data and DSH oracles of block B2's two areas (b2-archive-events.mjs HT-AEV,
 * b2-store.mjs HT-STO). Registration-free. Black box: the B2 modules are imported bound to the current
 * DSH (fishball-test-helpers/bind) and only their exports are used; no implementation source is read.
 *
 * - moduleOf(name): one src/history module, bound; historyOf(): HISTORY.
 * - REQ: the archive and store contract as the block's requirements state it (never read from the implementation).
 * - turn, user, entry, text: ArchiveTurn builders (ARCHITECTURE.md §2.1); SAMPLES: named ArchiveTurn[]
 *   partitions (0, 1 and many turns; with and without an owner message; multi-step).
 * - storedHeaderOf, dshVerdict: DSH's own checks, Session.create and the stored-V4
 *   restoreReleasedV4Artifact (G0-2: the second refuses logs the first accepts).
 * - openHost: an in-process cordis host with DSH's real persistence and workspace (b2-store, b7-verify).
 */
import fs from 'node:fs'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'

/** fishball-core's folder (tests/history/ is two levels below it). */
export const CORE = path.join(import.meta.dirname, '..', '..')
export const moduleOf = (name) => importBound(path.join(CORE, 'src', 'history', name + '.js'))
export const historyOf = async () => (await moduleOf('constants')).HISTORY
/** A value in an assertion message (undefined spelled out). */
export const show = (value) => value === undefined ? 'undefined' : JSON.stringify(value)
export const deepFreeze = (value) => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(deepFreeze)
  return value
}

/** The B2 contract (the block's relayed requirements; ARCHITECTURE.md §2.1, §2.2, §2.4, §7 G0). */
export const REQ = Object.freeze({
  event: Object.freeze({
    turnStart: 'turn/start', turnEnd: 'turn/end', stepStart: 'step/start', stepEnd: 'step/end',
    system: 'system/message', user: 'user/message', assistant: 'assistant/message', title: 'session/title',
  }),
  /** Every message is an unshadowed plain append. */
  append: 'append',
  completed: Object.freeze({ kind: 'completed' }),
  headTurn: 1,
  firstStep: 1,
  systemSource: Object.freeze({ kind: 'system-prompt' }),
  userSource: Object.freeze({ kind: 'user' }),
  titleSource: Object.freeze({ kind: 'user' }),
  /**
   * Owner decision Q6 (refined): every history session's title is the fixed text 'Fishball：' (fullwidth colon
   * U+FF1A) followed by its start as ISO 8601 UTC to the second, YYYY-MM-DDTHH:MM:SSZ; an archive starts at its
   * first turn's time (zero turns: header.createdAt). Never model-written.
   */
  historyTitle: Object.freeze({ prefix: 'Fishball\uFF1A', isoChars: 19, utc: 'Z' }),
  role: Object.freeze({ system: 'system', user: 'user', assistant: 'assistant' }),
  textBlock: 'text',
  modelKind: 'model',
  storedHeader: Object.freeze({ isSeeded: false, delegationDepth: 0 }),
  digest: Object.freeze({ algorithm: 'sha256', encoding: 'hex', pattern: /^[0-9a-f]{64}$/ }),
  leaseAccess: 'write',
  logCode: Object.freeze({ invalidLog: 'history-invalid-log', idConflict: 'history-id-conflict' }),
  /** SessionStore's operations (§2.10 I1: no retire, restore or remove). */
  storeMethods: Object.freeze(['stage', 'readCold', 'lease', 'stat']),
  withdrawnStoreMethods: Object.freeze(['retire', 'restore', 'remove']),
  ownedError: 'SessionAlreadyOwnedError',
  services: Object.freeze({ persistence: 'sessionPersistence', query: 'sessionQuery', workspaces: 'workspaceRegistry' }),
})

/** Test data times (ms): createdAt, then turn times one minute apart. */
export const TIME = Object.freeze({ created: 1765000000000, step: 60000 })
export const at = (n) => TIME.created + TIME.step * n
/** The source sessions' ids carry this marker, so a log that leaks a source is found by its text. */
export const SOURCE_MARKER = 'src-leak-marker-qx7'
export const MANY_TURNS = 64
const KINDS = Object.freeze(['prose', 'direct-reply', 'sent', 'legacy-sent'])

/** The Q6 title for a time (ms): an ISO 8601 UTC string cut to the second (time-zone independent; milliseconds dropped). */
export const historyTitleOf = (time) => REQ.historyTitle.prefix + new Date(time).toISOString().slice(0, REQ.historyTitle.isoChars) + REQ.historyTitle.utc
/** The time an archive's title is dated by: its first turn's, else the header's createdAt (Q6). */
export const titleTimeOf = (turns, header) => turns[0]?.time ?? header.createdAt

export const text = (value) => ({ type: REQ.textBlock, text: value })
export const user = (texts, seq = 0) => ({ blocks: texts.map(text), source: { sessionId: SOURCE_MARKER, seq } })
export const entry = (texts, kind = KINDS[0], seq = 1) => ({ blocks: texts.map(text), sources: [{ sessionId: SOURCE_MARKER, seq }], kind })
/** One ArchiveTurn {user?, assistant, time}. */
export const turn = ({ owner, replies = [], time }) => ({ ...(owner === undefined ? {} : { user: owner }), assistant: replies, time })

/** Turn n of the generated partitions: an owner line and one reply of a rotating kind. */
const plainTurn = (n) => turn({ owner: user(['owner line ' + n], 2 * n), replies: [entry(['reply ' + n], KINDS[n % KINDS.length], 2 * n + 1)], time: at(n + 1) })
export const turnsOf = (count, from = 0) => Array.from({ length: count }, (_, i) => plainTurn(from + i))

/** Named ArchiveTurn[] partitions (EP) and sizes (BVA: 0, 1, many). */
export const SAMPLES = Object.freeze({
  'zero turns': [],
  'one turn, owner and one reply': turnsOf(1),
  'one turn, owner only': [turn({ owner: user(['only the owner spoke']), time: at(1) })],
  'one turn, reply only': [turn({ replies: [entry(['a reminder reply'], KINDS[2])], time: at(1) })],
  'one turn, three replies': [turn({ owner: user(['ask']), replies: KINDS.slice(0, 3).map((kind, i) => entry(['step reply ' + i], kind, i + 1)), time: at(1) })],
  'several blocks per message': [turn({ owner: user(['first', 'second']), replies: [entry(['para 1', 'para 2', 'para 3'])], time: at(1) })],
  'mixed turns': [
    ...turnsOf(1),
    turn({ replies: [entry(['proactive'], KINDS[2])], time: at(2) }),
    turn({ owner: user(['unanswered']), time: at(3) }),
    turn({ owner: user(['two replies']), replies: [entry(['one'], KINDS[1]), entry(['two'], KINDS[3])], time: at(4) }),
  ],
  ['many turns (' + MANY_TURNS + ')']: turnsOf(MANY_TURNS),
})

export const HEADER = Object.freeze({ id: 'session-fishball-history-b2-test', cwd: '/work/fishball-b2', createdAt: TIME.created })

/** The stored V4 header SessionStore.stage writes for header. */
export async function storedHeaderOf(header) {
  const { SESSION_FORMAT_VERSION } = await importRuntime('dsh-session')
  return { ...header, version: SESSION_FORMAT_VERSION, ...REQ.storedHeader }
}

/**
 * DSH's verdict on a log: {create, stored}, each undefined when accepted, else the thrown message.
 * Each check gets its own copies (DSH adopts the seed it is given).
 */
export async function dshVerdict(events, header) {
  const { Session, KNOWN_SESSION_EVENT_TYPES } = await importRuntime('dsh-session')
  const { restoreReleasedV4Artifact } = await importRuntime('dsh-session-format-v3-to-v4')
  const stored = await storedHeaderOf(header)
  const attempt = (fn) => { try { fn(); return undefined } catch (error) { return String(error?.message ?? error) } }
  return {
    create: attempt(() => Session.create(header.id, structuredClone(events), structuredClone(stored), 0)),
    stored: attempt(() => restoreReleasedV4Artifact({ header: structuredClone(stored), inheritedEventCount: 0, events: structuredClone(events) }, KNOWN_SESSION_EVENT_TYPES)),
  }
}

/** The host's home layout and DSH plugins in load order: [package, loaded as a module row (apply export) or its default class, config(home)]. */
const HOST = Object.freeze({
  dirs: Object.freeze({ storage: 'storage', sessions: 'sessions', cwd: 'work' }),
  plugins: Object.freeze([
    ['dsh-session', false, () => ({})],
    ['dsh-storage', false, () => ({})],
    ['dsh-storage-json', true, (home) => ({ root: path.join(home, HOST.dirs.storage) })],
    ['dsh-storage-domain', true, () => ({ backend: 'json' })],
    ['dsh-session-persistence-jsonl', true, (home) => ({ root: path.join(home, HOST.dirs.sessions), compression: 'none' })],
    ['dsh-workspace', false, () => ({})],
  ]),
})
/** One host over a fresh home (temp prefix) whose session-query row is [package, config], closed and removed after the case. */
export async function openHost(t, prefix, [query, config] = ['dsh-session-query', {}]) {
  const dirs = new TempDirsHelper()
  const home = dirs.make(prefix)
  const cwd = path.join(home, HOST.dirs.cwd)
  fs.mkdirSync(cwd)
  const { Context } = await importRuntime('cordis')
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); dirs.removeAll() })
  for (const [name, row, configOf] of [...HOST.plugins, [query, false, () => config]]) {
    const mod = await importRuntime(name)
    await ctx.plugin(row ? mod : mod.default, configOf(home)).await()
  }
  return { ctx, home, cwd, store: new (await moduleOf('session-store')).SessionStore(ctx) }
}
