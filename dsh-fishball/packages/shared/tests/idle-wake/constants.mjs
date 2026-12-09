/**
 * Oracle values of fishball-shared's `./idle-wake` cases. Sources, never idle-wake.js's code:
 * - IW-R, the owner's rule of 2026-12-09 ("所有的持续唤醒功能应该都走同一套逻辑，复用一样的代码"), relayed
 *   by the lead with the design doc docs/design/wake-unified and the module's public API:
 *   IDLE_WAKE = frozen {gapMs: 30000}; idleDueAt(endedAt, gapMs) → endedAt + gapMs;
 *   createIdleWake({onDue, gapMs = IDLE_WAKE.gapMs, isIdle = () => true, now = Date.now, timers}) →
 *   frozen {turnStarted, turnEnded(at = now()), request(payload), cancel, poke, dispose};
 *   a request fires onDue once, with {payload, dueAt, still}, when a turn has ended and none is open
 *   since, dueAt = latest end + gap has passed (timer delay clamp(dueAt − now, 0, gap): capped at the
 *   gap when the clock was set back) and isIdle() is true; the order of request / turnEnded does not
 *   matter; with no turnEnded nothing fires; turnStarted clears the timer and keeps the request;
 *   elapsed while not idle, the request waits for poke() (no timer pending, a request, no turn open,
 *   now ≥ dueAt, isIdle()); cancel withdraws; nothing fires after dispose; still() is true only while
 *   not disposed, no turn started since that firing, no turn open and isIdle(); the timer handle is
 *   unref'd when it has unref.
 * - The review update (the lead, dd5a24e8): onDue also gets again(): it re-requests the same payload
 *   (fired after the next turn end + gap) unless request() or cancel() was called since that firing;
 *   the controller has quiet(): true iff no turn open, a turn has ended, now() ≥ latest end + gap and
 *   isIdle().
 * - The lead's worked example: a wake accepted at t, a turn t..t+50 s → the next wake not before
 *   t+80 s; a turn ending 29 999 ms ago → no wake yet, at 30 000 ms → the wake.
 *
 * Steps are the world's script (world.mjs). Times are ms after T0. A fire is [payload, at, dueAt].
 */

/** IW-R: the exports the users import. */
export const EXPORTS = Object.freeze(['IDLE_WAKE', 'idleDueAt', 'createIdleWake'])
/** IW-R: IDLE_WAKE, exactly (the owner's board gap of 2026-12-05). */
export const IDLE_WAKE_VALUE = Object.freeze({ gapMs: 30_000 })
/** IW-R: the controller's methods. */
export const METHODS = Object.freeze(['turnStarted', 'turnEnded', 'request', 'cancel', 'poke', 'dispose', 'quiet'])

const rows = (list) => Object.freeze(list.map((row) => Object.freeze(row)))
const GAP = IDLE_WAKE_VALUE.gapMs
const HOUR = 3_600_000
const fire = (payload, at, dueAt = at) => [payload, at, dueAt]

/** IW-BVA-02: idleDueAt is the end plus the gap. */
export const DUE_AT = rows([
  { label: 'end 0, the board gap', endedAt: 0, gapMs: GAP, expected: GAP },
  { label: 'an epoch instant, the board gap', endedAt: 1_700_000_000_000, gapMs: GAP, expected: 1_700_000_030_000 },
  { label: 'a 5 s heartbeat interval', endedAt: 1_000, gapMs: 5_000, expected: 6_000 },
  { label: 'a gap of 0', endedAt: 42, gapMs: 0, expected: 42 },
])

/** IW-BVA-01: the gap measured from the latest turn end, on and beside its edge. */
export const GAP_EDGES = rows([
  {
    label: 'turn ended now, requested: none at 29 999 ms, the wake at 30 000 ms (lead)',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP - 1], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', GAP)] },
  },
  {
    label: 'turn ended 10 s before the request: the gap still runs from the end (30 000, not 40 000)',
    steps: [['end', 0], ['advance', 10_000], ['request', 'a'], ['advance', GAP - 10_000 - 1], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', GAP)] },
  },
  {
    label: 'turn ended 29 999 ms ago: 1 ms left',
    steps: [['end', 0], ['advance', GAP - 1], ['request', 'a'], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', GAP)] },
  },
  {
    label: 'turn ended 30 000 ms ago: due now (a timer of 0)',
    steps: [['end', 0], ['advance', GAP], ['request', 'a'], ['advance', 0], ['count']],
    expected: { counts: [1], fires: [fire('a', GAP)] },
  },
  {
    label: 'turn ended an hour ago (a long-idle Fishball): due now',
    steps: [['end', 0], ['advance', HOUR], ['request', 'a'], ['advance', 0], ['count']],
    expected: { counts: [1], fires: [fire('a', HOUR, GAP)] },
  },
  {
    label: 'clock set back (the end an hour ahead of now): the delay is capped at the gap',
    steps: [['end', HOUR], ['request', 'a'], ['advance', GAP - 1], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', GAP, HOUR + GAP)] },
  },
  {
    label: 'a 5 s gap: none at 4 999 ms, the wake at 5 000 ms',
    gapMs: 5_000,
    steps: [['end', 0], ['request', 'a'], ['advance', 4_999], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 5_000)] },
  },
])

/** IW-EP-01: partitions of the request and the turn end (order, absence, default instant, payload). */
export const PARTITIONS = rows([
  {
    label: 'request before the turn end: fires a gap after the end',
    steps: [['request', 'a'], ['advance', 5_000], ['end', 5_000], ['advance', GAP - 1], ['count'], ['advance', 1]],
    expected: { counts: [0], fires: [fire('a', 5_000 + GAP)] },
  },
  {
    label: 'request after the turn end: fires a gap after the end',
    steps: [['end', 0], ['advance', 5_000], ['request', 'a'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', GAP)] },
  },
  {
    label: 'no turn end ever: nothing fires',
    steps: [['request', 'a'], ['advance', HOUR], ['poke'], ['advance', HOUR]],
    expected: { counts: [], fires: [] },
  },
  {
    label: 'turnEnded() with no instant ends at now()',
    steps: [['advance', 7_000], ['end'], ['request', 'a'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 7_000 + GAP)] },
  },
  {
    label: 'a turn end and no request: nothing fires',
    steps: [['end', 0], ['advance', HOUR], ['poke']],
    expected: { counts: [], fires: [] },
  },
  {
    label: 'a newer request replaces the earlier one: one fire, the newer payload, the gap from the end',
    steps: [['end', 0], ['request', 'a'], ['advance', 10_000], ['request', 'b'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('b', GAP)] },
  },
  {
    label: 'a request fires once: a later turn and gap without a new request fire nothing',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP], ['start'], ['advance', 1_000], ['end', GAP + 1_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', GAP)] },
  },
])

/**
 * IW-DT-01: at the gap's end — requested? turn ended? turn open? idle? cancelled / disposed? —
 * fires or not. Every row runs to an hour so a later timer would show.
 */
export const AT_DUE = rows([
  { label: 'requested, ended, closed, idle → fires', steps: [['end', 0], ['request', 'a'], ['advance', HOUR]], expected: { counts: [], fires: [fire('a', GAP)] } },
  { label: 'not requested → none', steps: [['end', 0], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested, never ended → none', steps: [['request', 'a'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested, ended, a turn open since → none', steps: [['end', 0], ['request', 'a'], ['advance', 1_000], ['start'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested, ended, closed, not idle → none (waits for poke)', steps: [['idle', false], ['end', 0], ['request', 'a'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested then cancelled → none', steps: [['end', 0], ['request', 'a'], ['advance', 1_000], ['cancel'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested then disposed → none', steps: [['end', 0], ['request', 'a'], ['advance', 1_000], ['dispose'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
])

/** The prefix of every poke row: the gap elapsed while the caller was busy, so the request waits. */
const ELAPSED_BUSY = Object.freeze([['idle', false], ['end', 0], ['request', 'a'], ['advance', GAP + 5_000], ['count']])

/** IW-DT-02: poke() — fires only with no timer pending, a request, no turn open, now ≥ dueAt and idle. */
export const POKE = rows([
  { label: 'elapsed busy, now idle → poke fires at once', steps: [...ELAPSED_BUSY, ['idle', true], ['poke'], ['count']], expected: { counts: [0, 1], fires: [fire('a', GAP + 5_000, GAP)] } },
  { label: 'elapsed busy, still busy → poke fires nothing', steps: [...ELAPSED_BUSY, ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'elapsed busy, a turn open, idle → poke fires nothing', steps: [...ELAPSED_BUSY, ['start'], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'elapsed busy, cancelled, idle → poke fires nothing', steps: [...ELAPSED_BUSY, ['cancel'], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'elapsed busy, disposed, idle → poke fires nothing', steps: [...ELAPSED_BUSY, ['dispose'], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  {
    label: 'before due (idle) → poke fires nothing; the timer fires at the gap',
    steps: [['end', 0], ['request', 'a'], ['advance', 10_000], ['poke'], ['count'], ['advance', HOUR]],
    expected: { counts: [0], fires: [fire('a', GAP)] },
  },
  {
    label: 'the clock past due but the timer still pending → poke fires nothing; the timer fires once',
    steps: [['end', 0], ['request', 'a'], ['clock', GAP + 1_000], ['poke'], ['count'], ['advance', 0], ['count'], ['advance', HOUR]],
    expected: { counts: [0, 1], fires: [fire('a', GAP + 1_000, GAP)] },
  },
  {
    label: 'elapsed busy, a turn started and ended at 40 s, idle → fires a gap after that end (70 s), not on the old due',
    steps: [...ELAPSED_BUSY, ['start'], ['advance', 5_000], ['end', 40_000], ['idle', true], ['poke'], ['count'], ['advance', HOUR]],
    expected: { counts: [0, 0], fires: [fire('a', 40_000 + GAP)] },
  },
])

/** IW-ST-01: request → turnStarted → turnEnded → fire, and the transitions around it. */
export const TRANSITIONS = rows([
  {
    label: 'a wake at 0, a turn 0..50 s: the next not before 80 s (lead: the old gap from the last wake would give 50 s)',
    steps: [['end', 0], ['request', 'a'], ['start'], ['advance', 50_000], ['count'], ['end', 50_000], ['advance', GAP - 1], ['count'], ['advance', 1]],
    expected: { counts: [0, 0], fires: [fire('a', 80_000)] },
  },
  {
    label: 'a turn starts inside the gap (20 s) and ends at 25 s: kept, fires at 55 s',
    steps: [['end', 0], ['request', 'a'], ['advance', 20_000], ['start'], ['advance', 5_000], ['end', 25_000], ['advance', GAP - 1], ['count'], ['advance', 1]],
    expected: { counts: [0], fires: [fire('a', 55_000)] },
  },
  {
    label: 'requested while a turn is open: fires a gap after that turn ends',
    steps: [['end', 0], ['start'], ['advance', 5_000], ['request', 'a'], ['advance', 35_000], ['count'], ['end', 40_000], ['advance', HOUR]],
    expected: { counts: [0], fires: [fire('a', 70_000)] },
  },
  {
    label: 'cancel, a new turn end: none; requested again: fires a gap after the latest end',
    steps: [['end', 0], ['request', 'a'], ['cancel'], ['advance', 10_000], ['start'], ['end', 10_000], ['advance', HOUR], ['count'], ['request', 'b'], ['advance', 0]],
    expected: { counts: [0], fires: [fire('b', 10_000 + HOUR, 10_000 + GAP)] },
  },
  {
    label: 'disposed: a later request, turn end and poke fire nothing',
    steps: [['dispose'], ['end', 0], ['request', 'a'], ['advance', HOUR], ['poke'], ['advance', HOUR]],
    expected: { counts: [], fires: [] },
  },
  {
    label: 'fired, then a new request after a later turn: fires again, a gap after that turn',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP], ['start'], ['advance', 5_000], ['end', GAP + 5_000], ['request', 'b'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', GAP), fire('b', 2 * GAP + 5_000)] },
  },
])

/** IW-ST-02: still() of a firing, through the states after it. */
export const STILL = rows([
  {
    label: 'true at once; false once a turn starts; still false after that turn ends',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP], ['still'], ['start'], ['still'], ['end', GAP + 1_000], ['still']],
    expected: [true, false, false],
  },
  {
    label: 'false while the caller is not idle; true again once idle (no turn started)',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP], ['idle', false], ['still'], ['idle', true], ['still']],
    expected: [false, true],
  },
  {
    label: 'false after dispose',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP], ['dispose'], ['still']],
    expected: [false],
  },
  {
    label: 'a new request or a cancel does not start a turn: still true',
    steps: [['end', 0], ['request', 'a'], ['advance', GAP], ['request', 'b'], ['still'], ['cancel'], ['still']],
    expected: [true, true],
  },
])

/** The prefix of every again() row: 'a' fired at the gap, then a turn starts at 31 s. */
const FIRED_THEN_TURN = Object.freeze([['end', 0], ['request', 'a'], ['advance', GAP], ['advance', 1_000], ['start']])

/** IW-ST-03: again() of a firing (dd5a24e8). */
export const AGAIN = rows([
  {
    label: 'again() during the next turn: the same payload fires a gap after that turn ends (35 s → 65 s)',
    steps: [...FIRED_THEN_TURN, ['again'], ['advance', 4_000], ['end', 35_000], ['advance', GAP - 1], ['count'], ['advance', 1], ['advance', HOUR]],
    expected: { counts: [1], fires: [fire('a', GAP), fire('a', 35_000 + GAP)] },
  },
  {
    label: 'a newer request since the firing: again() changes nothing, only the newer one fires',
    steps: [...FIRED_THEN_TURN, ['request', 'b'], ['again'], ['advance', 4_000], ['end', 35_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', GAP), fire('b', 35_000 + GAP)] },
  },
  {
    label: 'cancel() since the firing (the owner\'s Stop): again() does not undo it',
    steps: [...FIRED_THEN_TURN, ['cancel'], ['again'], ['advance', 4_000], ['end', 35_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', GAP)] },
  },
  {
    label: 'disposed: again() fires nothing',
    steps: [...FIRED_THEN_TURN, ['dispose'], ['again'], ['advance', 4_000], ['end', 35_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', GAP)] },
  },
])

/** IW-DT-03: quiet() — no turn open, a turn ended, the gap passed since it, idle (no request needed). */
export const QUIET = rows([
  { label: 'no turn ended yet → false', steps: [['advance', HOUR], ['quiet']], expected: [false] },
  { label: 'ended, 29 999 ms later → false; at 30 000 ms → true (no request)', steps: [['end', 0], ['advance', GAP - 1], ['quiet'], ['advance', 1], ['quiet']], expected: [false, true] },
  { label: 'the gap passed, then a turn opens → false; it ends → false until a gap after that end', steps: [['end', 0], ['advance', GAP], ['quiet'], ['start'], ['quiet'], ['advance', 5_000], ['end', GAP + 5_000], ['quiet'], ['advance', GAP], ['quiet']], expected: [true, false, false, true] },
  { label: 'the gap passed but the caller is not idle → false; idle again → true', steps: [['end', 0], ['advance', GAP], ['idle', false], ['quiet'], ['idle', true], ['quiet']], expected: [false, true] },
])
