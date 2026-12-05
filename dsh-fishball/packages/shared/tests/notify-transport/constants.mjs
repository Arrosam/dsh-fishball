/**
 * Oracle values of fishball-shared's `./notify-transport` cases. Sources, never notify-transport.js's code:
 * - NT-R, the r3 requirements (relayed by the lead, 2026-12-05): best-effort Fishball sidebar notices
 *   over embed-UI that never wake a session or send chat; `NOTIFY_TOOL === 'embed-ui.notify'`;
 *   `createNotifyTransport({targets, onFailure?})` → `dispatch({message, important})`, undefined at
 *   once, never throws; destinations: a listed `parent` view (hosted child) alone whatever its state,
 *   else every `connected` view; a destination whose endpointEpoch is not a string is skipped; one
 *   callTool per destination with source exactly {targetId, endpointEpoch}, never a retry; failures
 *   to onFailure(code): a result whose ok !== true → result?.code, a rejection or a throwing list()
 *   → String(e.code ?? e.name ?? typeof e), never the message text; a throwing onFailure is
 *   swallowed; messages clipped to 4000 Unicode code points (3999 + '…' U+2026) once per dispatch;
 * - the view words: fishball-shared/ui-seam SEAM_TARGETS (K3a-MULTI's oracle, ../ui-seam/constants.mjs):
 *   kind parent / remote, state connected / connecting / failed / not-set.
 */
import { SEAM_TARGETS } from '../ui-seam/constants.mjs'

/** NT-R: the embed-UI tool every notice calls. */
export const NOTIFY_TOOL = 'embed-ui.notify'

/** NT-R: the view words, as the seam's oracle states them. */
export const KIND = SEAM_TARGETS.kind
export const STATE = SEAM_TARGETS.state

/** NT-R: clipping in Unicode code points. */
export const CLIP = Object.freeze({ maxCodePoints: 4000, keptCodePoints: 3999, ellipsis: '\u2026' })

/** A view member the list does not carry (an older or pending endpoint). */
export const ABSENT = Symbol('member absent')

/** Test data: target ids and epochs (any strings). */
export const ID = Object.freeze({ parent: 'fbtest-parent', remote: (n) => `fbtest-remote-${n}` })
export const EPOCH = Object.freeze({ parent: 'fbtest-epoch-parent', remote: (n) => `fbtest-epoch-${n}` })

/** A frozen TargetView; an ABSENT epoch leaves the member out. */
const view = (targetId, kind, state, endpointEpoch) => Object.freeze({ targetId, kind, state, ...(endpointEpoch === ABSENT ? {} : { endpointEpoch }) })
const parent = (state, epoch = EPOCH.parent) => view(ID.parent, KIND.parent, state, epoch)
const remote = (n, state, epoch = EPOCH.remote(n)) => view(ID.remote(n), KIND.remote, state, epoch)
const rows = (list) => Object.freeze(list.map((row) => Object.freeze(row)))

/** NT-DT-01: kind × state × epoch → the target ids that receive exactly one call (sorted). */
export const DESTINATIONS = rows([
  { label: 'hosted: connected parent beside a connected remote → the parent only', views: [parent(STATE.connected), remote(1, STATE.connected)], expected: [ID.parent] },
  { label: 'hosted: failed parent beside a connected remote → still the parent only', views: [parent(STATE.failed), remote(1, STATE.connected)], expected: [ID.parent] },
  { label: 'hosted: not-set parent alone → the parent', views: [parent(STATE.notSet)], expected: [ID.parent] },
  { label: 'hosted: connecting parent listed after two connected remotes → the parent only', views: [remote(1, STATE.connected), remote(2, STATE.connected), parent(STATE.connecting)], expected: [ID.parent] },
  { label: 'hosted: parent without an epoch → nobody (no fallback to the remote)', views: [parent(STATE.connected, ABSENT), remote(1, STATE.connected)], expected: [] },
  { label: 'hosted: parent with a numeric epoch → nobody', views: [parent(STATE.connected, 7), remote(1, STATE.connected)], expected: [] },
  { label: 'standalone: one view per state → only the connected ones', views: [remote(1, STATE.connected), remote(2, STATE.connecting), remote(3, STATE.failed), remote(4, STATE.notSet), remote(5, STATE.connected)], expected: [ID.remote(1), ID.remote(5)] },
  { label: 'standalone: connected remotes with epoch number / null / missing are skipped, the string one is sent', views: [remote(1, STATE.connected, 1), remote(2, STATE.connected, null), remote(3, STATE.connected, ABSENT), remote(4, STATE.connected)], expected: [ID.remote(4)] },
  { label: 'standalone: an empty-string epoch is still a string → sent', views: [remote(1, STATE.connected, '')], expected: [ID.remote(1)] },
])

/** NT-EP-01: the exact call per destination: source {targetId, endpointEpoch}, the tool, {message, important}. */
export const CALL_SHAPE = rows([
  { label: 'standalone, important true, views with extra members', views: [Object.freeze({ ...remote(1, STATE.connected), label: 'fbtest label', identity: 'live' })], notice: Object.freeze({ message: 'fbtest notice', important: true }) },
  { label: 'standalone, important false', views: [remote(1, STATE.connected)], notice: Object.freeze({ message: 'fbtest quiet notice', important: false }) },
  { label: 'hosted parent', views: [parent(STATE.connected)], notice: Object.freeze({ message: 'fbtest parent notice', important: true }) },
])

/** NT-EP-02: lists with no eligible destination → no call and no failure. `list`: the list() answer. */
export const NO_DESTINATION = rows([
  { label: 'list() answers undefined', list: undefined },
  { label: 'list() answers {targets: []}', list: Object.freeze({ targets: Object.freeze([]) }) },
  { label: 'standalone: only connecting / failed / not-set remotes', list: Object.freeze({ targets: Object.freeze([remote(1, STATE.connecting), remote(2, STATE.failed), remote(3, STATE.notSet)]) }) },
  { label: 'standalone: every connected remote lacks an epoch', list: Object.freeze({ targets: Object.freeze([remote(1, STATE.connected, ABSENT), remote(2, STATE.connected, ABSENT)]) }) },
])

/** Scripted callTool outcomes (fake port). */
export const resolves = (value) => Object.freeze({ resolve: value })
export const rejects = (error) => Object.freeze({ reject: error })
export const PENDING = Object.freeze({ pending: true })
export const SUCCESS = resolves(Object.freeze({ ok: true }))

/** Text that must never reach onFailure (NT-R: never the error message text). */
export const SECRET = 'fbtest secret detail'

const errorWith = (ErrorType, extra) => Object.assign(new ErrorType(SECRET), extra)

/** NT-DT-02: a callTool outcome, or a throwing list() (`listThrows`), → onFailure's calls. */
export const FAILURES = rows([
  { label: 'resolves {ok: true} → no failure', outcome: SUCCESS, expected: [] },
  { label: 'resolves {ok: true, code} → no failure', outcome: resolves({ ok: true, code: 'FBTEST_IGNORED' }), expected: [] },
  { label: "resolves {ok: false, code: 'FBTEST_REFUSED'} → that code", outcome: resolves({ ok: false, code: 'FBTEST_REFUSED' }), expected: ['FBTEST_REFUSED'] },
  { label: 'resolves {ok: false} → undefined', outcome: resolves({ ok: false }), expected: [undefined] },
  { label: "resolves {ok: 'true', code} (truthy, not true) → that code", outcome: resolves({ ok: 'true', code: 'FBTEST_TRUTHY' }), expected: ['FBTEST_TRUTHY'] },
  { label: 'resolves {ok: 1} → undefined', outcome: resolves({ ok: 1 }), expected: [undefined] },
  { label: 'resolves undefined → undefined', outcome: resolves(undefined), expected: [undefined] },
  { label: 'resolves null → undefined', outcome: resolves(null), expected: [undefined] },
  { label: "rejects {code: 'ECONNRESET', message} → the code", outcome: rejects({ code: 'ECONNRESET', message: SECRET }), expected: ['ECONNRESET'] },
  { label: 'rejects an Error with code → the code, not its name', outcome: rejects(errorWith(Error, { code: 'E_FBTEST' })), expected: ['E_FBTEST'] },
  { label: 'rejects a RangeError with code null → its name', outcome: rejects(errorWith(RangeError, { code: null })), expected: ['RangeError'] },
  { label: 'rejects a TypeError → its name, not its message', outcome: rejects(new TypeError(SECRET)), expected: ['TypeError'] },
  { label: "rejects {name: 'AbortError'} → that name", outcome: rejects({ name: 'AbortError' }), expected: ['AbortError'] },
  { label: "rejects {code: 7} → the string '7'", outcome: rejects({ code: 7 }), expected: ['7'] },
  { label: 'rejects {} → its type, object', outcome: rejects({}), expected: ['object'] },
  { label: 'rejects a string → its type, never the text', outcome: rejects(SECRET), expected: ['string'] },
  { label: 'rejects 42 → its type, number', outcome: rejects(42), expected: ['number'] },
  { label: "list() throws {code: 'FBTEST_LIST'} → the code", listThrows: { code: 'FBTEST_LIST', message: SECRET }, expected: ['FBTEST_LIST'] },
  { label: 'list() throws a RangeError → its name', listThrows: new RangeError(SECRET), expected: ['RangeError'] },
])

/** NT-EP-03: dispatch answers undefined at once and nothing escapes, whatever happens. */
export const NEVER_THROWS = rows([
  { label: 'callTool still pending', outcome: PENDING, onFailure: 'records' },
  { label: 'callTool resolves {ok: false}, onFailure throws', outcome: resolves({ ok: false, code: 'FBTEST_REFUSED' }), onFailure: 'throws' },
  { label: 'callTool rejects, onFailure throws', outcome: rejects(new Error(SECRET)), onFailure: 'throws' },
  { label: 'list() throws, onFailure throws', listThrows: new Error(SECRET), onFailure: 'throws' },
  { label: 'callTool rejects, no onFailure', outcome: rejects(new Error(SECRET)), onFailure: 'omitted' },
  { label: 'list() throws, no onFailure', listThrows: new Error(SECRET), onFailure: 'omitted' },
])

/** Clipping oracles (NT-BVA-01), built from the requirement: at most 4000 code points as is, else 3999 + '…'. */
const ASTRAL = '\u{1F600}'
const BMP = 'a'
const clipped = (keep) => keep + CLIP.ellipsis
export const CLIPPING = rows([
  { label: 'empty message → unchanged', message: '', expected: '' },
  { label: '3999 BMP chars → unchanged', message: BMP.repeat(3999), expected: BMP.repeat(3999) },
  { label: '4000 BMP chars → unchanged', message: BMP.repeat(4000), expected: BMP.repeat(4000) },
  { label: '4001 BMP chars → 3999 + …', message: BMP.repeat(4001), expected: clipped(BMP.repeat(3999)) },
  { label: '4000 astral 😀 (8000 UTF-16 units) → unchanged', message: ASTRAL.repeat(4000), expected: ASTRAL.repeat(4000) },
  { label: '4001 astral 😀 → 3999 😀 + …', message: ASTRAL.repeat(4001), expected: clipped(ASTRAL.repeat(3999)) },
  { label: '3999 BMP + 😀 (4000 code points, 4001 units) → unchanged', message: BMP.repeat(3999) + ASTRAL, expected: BMP.repeat(3999) + ASTRAL },
  { label: '3998 BMP + 😀 + 2 BMP (4001 code points): 😀 is the 3999th, kept whole', message: BMP.repeat(3998) + ASTRAL + BMP.repeat(2), expected: clipped(BMP.repeat(3998) + ASTRAL) },
  { label: '1,000,000 BMP chars → 3999 + …', message: BMP.repeat(1_000_000), expected: clipped(BMP.repeat(3999)) },
])

/** NT-EP-04: the clipped text is computed once and every destination gets the same. */
export const SHARED_CLIP = Object.freeze({
  views: Object.freeze([remote(1, STATE.connected), remote(2, STATE.connected), remote(3, STATE.connected)]),
  message: ASTRAL.repeat(5000),
  expected: clipped(ASTRAL.repeat(3999)),
})

/** NT-ST-01: views and outcomes for the no-retry and no-later-resolution transitions. */
export const ONE_REMOTE = Object.freeze([remote(1, STATE.connected)])
export const LATER = Object.freeze({
  /** At dispatch: connected but no epoch; afterwards: the same remote with an epoch. */
  noEpoch: Object.freeze([remote(1, STATE.connected, ABSENT)]),
  /** At dispatch: still connecting; afterwards: connected. */
  connecting: Object.freeze([remote(1, STATE.connecting)]),
  connected: ONE_REMOTE,
})
