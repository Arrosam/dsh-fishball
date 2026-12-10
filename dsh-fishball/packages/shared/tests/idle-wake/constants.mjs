/**
 * Oracle values of fishball-shared's `./idle-wake` cases. Sources, never idle-wake.js's code:
 * - IW-R, the owner's rule of 2026-12-09 ("所有的持续唤醒功能应该都走同一套逻辑，复用一样的代码"), relayed
 *   by the lead with the design doc docs/design/wake-unified and the module's public API.
 * - IW-I, the owner's directive of 2026-12-10 ("不应该是回合结束 30s 后这种固定的机制，重新设计，改成只要
 *   会话是 idle 状态就发出"; docs/design/wake-idle-trigger), relayed by the lead as the behaviour contract:
 *   IDLE_WAKE = deeply frozen {gapMs: 0}; idleDueAt(endedAt, gapMs) → endedAt + gapMs;
 *   createIdleWake({onDue, gapMs = IDLE_WAKE.gapMs (0), isIdle = () => true, now = Date.now,
 *   timers = globalThis}) → frozen {turnStarted, turnEnded(at = now()), request(payload), cancel, quiet,
 *   poke, dispose}. "Idle" = no turn open (a turnEnded after the latest turnStarted, at least one
 *   turnEnded) and isIdle(). With the default gap a request plus a turn end (either order) fires onDue
 *   once on the next timer tick (a zero-delay setTimeout via `timers`, never synchronously inside
 *   turnEnded / request) when isIdle() is true at that tick; otherwise nothing, and a later poke() fires
 *   it once isIdle() is true. poke() does nothing while a turn is open, without a request, before any
 *   turn end, while the zero-delay timer is still pending, or when isIdle() is false. turnStarted()
 *   withdraws a pending firing and keeps the request; the next turnEnded re-arms it. cancel() and
 *   dispose() withdraw. A newer request replaces the older. quiet() iff no turn open, a turn has ended
 *   (and the gap since it passed — at once with gap 0) and isIdle(). onDue gets {payload, dueAt = endedAt
 *   + gap, still(), again()}: still() true only while no turn started since the firing, not disposed and
 *   isIdle(); again() re-requests the same payload (fires when next idle) unless request() or cancel()
 *   was called since that firing, or disposed. A caller-supplied gapMs > 0 (the heartbeat's interval)
 *   still fires at endedAt + gapMs, not before; a set-back clock waits at most gapMs.
 * - The lead's source update (cb354303): IDLE_WAKE is deeply frozen {gapMs: 0, statusEvent:
 *   'agent/status', idle: 'idle'}; agentIdle(agent) is agent?.status === 'idle'; onAgentIdle(agentCtx,
 *   agent, listener) listens on 'agent/status' and calls listener only for that agent with status
 *   'idle'; poke() no longer compares the clock: once the armed timer has fired, a waiting request fires
 *   on poke when isIdle(), so a wall clock set back between the turn end and the idle edge does not block
 *   it (with a caller gap, poke still does nothing while that gap's timer is pending).
 *
 * Steps are the world's script (world.mjs). Times are ms after T0. A fire is [payload, at, dueAt].
 */

/** IW-R: the exports the users import. */
export const EXPORTS = Object.freeze(['IDLE_WAKE', 'idleDueAt', 'createIdleWake', 'agentIdle', 'onAgentIdle'])
/** IW-I, cb354303: IDLE_WAKE, exactly: no wait after a turn, DSH's agent status event and its idle status. */
export const IDLE_WAKE_VALUE = Object.freeze({ gapMs: 0, statusEvent: 'agent/status', idle: 'idle' })
/** IW-R: the controller's methods. */
export const METHODS = Object.freeze(['turnStarted', 'turnEnded', 'request', 'cancel', 'poke', 'dispose', 'quiet'])

const rows = (list) => Object.freeze(list.map((row) => Object.freeze(row)))
/** IW-I: a caller's own wait (the heartbeat passes its interval); 30 s is just a sample value. */
const CALLER_GAP = 30_000
const HOUR = 3_600_000
const fire = (payload, at, dueAt = at) => [payload, at, dueAt]

/** IW-BVA-02: idleDueAt is the end plus the gap. */
export const DUE_AT = rows([
  { label: 'end 0, the default gap (0)', endedAt: 0, gapMs: IDLE_WAKE_VALUE.gapMs, expected: 0 },
  { label: 'an epoch instant, the default gap (0)', endedAt: 1_700_000_000_000, gapMs: 0, expected: 1_700_000_000_000 },
  { label: 'an epoch instant, a 30 s caller gap', endedAt: 1_700_000_000_000, gapMs: CALLER_GAP, expected: 1_700_000_030_000 },
  { label: 'a 5 s heartbeat interval', endedAt: 1_000, gapMs: 5_000, expected: 6_000 },
  { label: 'a 1 ms gap', endedAt: 42, gapMs: 1, expected: 43 },
])

/** IW-BVA-01: the default gap — the next timer tick after the latest turn end, never synchronous. */
export const NEXT_TICK = rows([
  {
    label: 'turn ended, then requested: nothing inside request(); the wake on the next tick (0 ms later)',
    steps: [['end', 0], ['request', 'a'], ['count'], ['advance', 0], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 0)] },
  },
  {
    label: 'requested, then the turn ends: nothing inside turnEnded(); the wake on the next tick',
    steps: [['request', 'a'], ['end', 0], ['count'], ['advance', 0], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 0)] },
  },
  {
    label: 'turn ended an hour ago (a long-idle Fishball): the request fires on the next tick',
    steps: [['end', 0], ['advance', HOUR], ['request', 'a'], ['count'], ['advance', 0], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', HOUR, 0)] },
  },
  {
    label: 'turn ended 1 ms ago: the next tick, no wait',
    steps: [['end', 0], ['advance', 1], ['request', 'a'], ['advance', 0], ['count']],
    expected: { counts: [1], fires: [fire('a', 1, 0)] },
  },
  {
    label: 'clock set back (the end an hour ahead of now): still the next tick (the wait is capped at the gap, 0)',
    steps: [['end', HOUR], ['request', 'a'], ['advance', 0], ['count']],
    expected: { counts: [1], fires: [fire('a', 0, HOUR)] },
  },
  {
    label: 'fired once: an hour more fires nothing else',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['advance', HOUR], ['count']],
    expected: { counts: [1], fires: [fire('a', 0)] },
  },
])

/** IW-BVA-03: a caller's own gap (the heartbeat's interval) is still waited from the latest turn end. */
export const CALLER_GAP_EDGES = rows([
  {
    label: 'a 30 s caller gap: none at 29 999 ms, the wake at 30 000 ms',
    gapMs: CALLER_GAP,
    steps: [['end', 0], ['request', 'a'], ['advance', CALLER_GAP - 1], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', CALLER_GAP)] },
  },
  {
    label: 'a 30 s caller gap, turn ended 10 s before the request: still 30 000 ms from the end',
    gapMs: CALLER_GAP,
    steps: [['end', 0], ['advance', 10_000], ['request', 'a'], ['advance', CALLER_GAP - 10_000 - 1], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', CALLER_GAP)] },
  },
  {
    label: 'a 30 s caller gap, clock set back an hour: waits at most the gap',
    gapMs: CALLER_GAP,
    steps: [['end', HOUR], ['request', 'a'], ['advance', CALLER_GAP - 1], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', CALLER_GAP, HOUR + CALLER_GAP)] },
  },
  {
    label: 'a 5 s caller gap, a poke before due fires nothing; a turn inside the gap restarts it from its end',
    gapMs: 5_000,
    steps: [['end', 0], ['request', 'a'], ['advance', 2_000], ['poke'], ['start'], ['advance', 1_000], ['end', 3_000], ['advance', 4_999], ['count'], ['advance', 1], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 8_000)] },
  },
])

/** IW-EP-01: partitions of the request and the turn end (order, absence, default instant, payload). */
export const PARTITIONS = rows([
  {
    label: 'request before the turn end: nothing before the end, fires on the tick after it',
    steps: [['request', 'a'], ['advance', 5_000], ['count'], ['end', 5_000], ['advance', 0]],
    expected: { counts: [0], fires: [fire('a', 5_000)] },
  },
  {
    label: 'request after the turn end: fires on the next tick',
    steps: [['end', 0], ['advance', 5_000], ['request', 'a'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 5_000, 0)] },
  },
  {
    label: 'no turn end ever: nothing fires',
    steps: [['request', 'a'], ['advance', HOUR], ['poke'], ['advance', HOUR]],
    expected: { counts: [], fires: [] },
  },
  {
    label: 'turnEnded() with no instant ends at now()',
    steps: [['advance', 7_000], ['end'], ['request', 'a'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 7_000)] },
  },
  {
    label: 'a turn end and no request: nothing fires',
    steps: [['end', 0], ['advance', HOUR], ['poke']],
    expected: { counts: [], fires: [] },
  },
  {
    label: 'a newer request before the tick replaces the earlier one: one fire, the newer payload',
    steps: [['end', 0], ['request', 'a'], ['request', 'b'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('b', 0)] },
  },
  {
    label: 'a newer request while waiting for idle replaces the earlier one: the idle edge fires the newer only',
    steps: [['idle', false], ['end', 0], ['request', 'a'], ['advance', 1_000], ['request', 'b'], ['advance', 1_000], ['idle', true], ['poke'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('b', 2_000, 0)] },
  },
  {
    label: 'a request fires once: a later turn end without a new request fires nothing',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['start'], ['advance', 1_000], ['end', 1_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 0)] },
  },
])

/**
 * IW-DT-01: at the next tick — requested? turn ended? turn open? idle? cancelled / disposed? —
 * fires or not. Every row runs to an hour so a later timer would show.
 */
export const AT_DUE = rows([
  { label: 'requested, ended, closed, idle → fires', steps: [['end', 0], ['request', 'a'], ['advance', HOUR]], expected: { counts: [], fires: [fire('a', 0)] } },
  { label: 'not requested → none', steps: [['end', 0], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested, never ended → none', steps: [['request', 'a'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested, ended, a turn started before the tick → none (mid-turn)', steps: [['end', 0], ['request', 'a'], ['start'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested, ended, closed, not idle at the tick → none (waits for poke)', steps: [['idle', false], ['end', 0], ['request', 'a'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'not idle when requested, idle again before the tick → fires', steps: [['idle', false], ['end', 0], ['request', 'a'], ['idle', true], ['advance', HOUR]], expected: { counts: [], fires: [fire('a', 0)] } },
  { label: 'requested then cancelled before the tick → none', steps: [['end', 0], ['request', 'a'], ['cancel'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
  { label: 'requested then disposed before the tick → none', steps: [['end', 0], ['request', 'a'], ['dispose'], ['advance', HOUR]], expected: { counts: [], fires: [] } },
])

/** The prefix of every poke row: the tick passed while the caller was busy, so the request waits. */
const ELAPSED_BUSY = Object.freeze([['idle', false], ['end', 0], ['request', 'a'], ['advance', 5_000], ['count']])

/** IW-DT-02: poke() — fires only with no timer pending, a request, a turn ended, none open and idle. */
export const POKE = rows([
  { label: 'busy at the tick, now idle → poke fires at once', steps: [...ELAPSED_BUSY, ['idle', true], ['poke'], ['count']], expected: { counts: [0, 1], fires: [fire('a', 5_000, 0)] } },
  { label: 'busy at the tick, now idle, no poke → nothing (the idle edge is the caller\'s poke)', steps: [...ELAPSED_BUSY, ['idle', true], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'busy, still busy → poke fires nothing', steps: [...ELAPSED_BUSY, ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'busy, a turn open, idle → poke fires nothing', steps: [...ELAPSED_BUSY, ['start'], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'busy, cancelled, idle → poke fires nothing', steps: [...ELAPSED_BUSY, ['cancel'], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'busy, disposed, idle → poke fires nothing', steps: [...ELAPSED_BUSY, ['dispose'], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0, 0], fires: [] } },
  { label: 'a turn ended, no request, idle → poke fires nothing', steps: [['idle', false], ['end', 0], ['advance', 5_000], ['idle', true], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0], fires: [] } },
  { label: 'requested, no turn ended yet, idle → poke fires nothing', steps: [['request', 'a'], ['advance', 5_000], ['poke'], ['advance', HOUR], ['count']], expected: { counts: [0], fires: [] } },
  {
    label: 'the zero-delay timer still pending → poke fires nothing; the timer fires once',
    steps: [['end', 0], ['request', 'a'], ['poke'], ['count'], ['advance', 0], ['count'], ['poke'], ['advance', HOUR], ['count']],
    expected: { counts: [0, 1, 1], fires: [fire('a', 0)] },
  },
  {
    label: 'busy, a turn started and ended at 10 s, idle by then → fires on the tick after that end (no poke needed)',
    steps: [...ELAPSED_BUSY, ['start'], ['advance', 5_000], ['end', 10_000], ['idle', true], ['count'], ['advance', 0], ['count']],
    expected: { counts: [0, 0, 1], fires: [fire('a', 10_000)] },
  },
  {
    label: 'clock set back an hour between the turn end and the idle edge: busy at the tick, idle → poke fires (cb354303)',
    steps: [['idle', false], ['end', HOUR], ['request', 'a'], ['advance', 0], ['count'], ['idle', true], ['poke'], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 0, HOUR)] },
  },
  {
    label: 'a 5 s caller gap, idle before it passed → poke fires nothing while its timer is pending; the timer fires at 5 s',
    gapMs: 5_000,
    steps: [['end', 0], ['request', 'a'], ['advance', 1_000], ['poke'], ['count'], ['advance', 4_000], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 5_000)] },
  },
  {
    label: 'a 5 s caller gap, busy when it passed → poke fires at the idle edge',
    gapMs: 5_000,
    steps: [['idle', false], ['end', 0], ['request', 'a'], ['advance', 6_000], ['count'], ['idle', true], ['poke'], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 6_000, 5_000)] },
  },
  {
    label: 'poked twice after firing → still one fire',
    steps: [...ELAPSED_BUSY, ['idle', true], ['poke'], ['poke'], ['advance', HOUR], ['count']],
    expected: { counts: [0, 1], fires: [fire('a', 5_000, 0)] },
  },
])

/** IW-ST-01: request → turnStarted → turnEnded → fire, and the transitions around it. */
export const TRANSITIONS = rows([
  {
    label: 'requested, a turn starts before the tick and lasts 50 s: nothing mid-turn; fires on the tick after it ends',
    steps: [['end', 0], ['request', 'a'], ['start'], ['advance', 50_000], ['count'], ['end', 50_000], ['count'], ['advance', 0]],
    expected: { counts: [0, 0], fires: [fire('a', 50_000)] },
  },
  {
    label: 'requested while a turn is open: nothing until it ends at 40 s, then the next tick',
    steps: [['end', 0], ['start'], ['advance', 5_000], ['request', 'a'], ['advance', 35_000], ['count'], ['end', 40_000], ['advance', HOUR]],
    expected: { counts: [0], fires: [fire('a', 40_000)] },
  },
  {
    label: 'requested before any turn, a turn starts and ends: fires on the tick after that end',
    steps: [['request', 'a'], ['start'], ['advance', 3_000], ['count'], ['end', 3_000], ['advance', HOUR]],
    expected: { counts: [0], fires: [fire('a', 3_000)] },
  },
  {
    label: 'cancel, a new turn end: none; requested again: fires on the next tick',
    steps: [['end', 0], ['request', 'a'], ['cancel'], ['advance', 10_000], ['start'], ['end', 10_000], ['advance', HOUR], ['count'], ['request', 'b'], ['advance', 0]],
    expected: { counts: [0], fires: [fire('b', 10_000 + HOUR, 10_000)] },
  },
  {
    label: 'disposed: a later request, turn end and poke fire nothing',
    steps: [['dispose'], ['end', 0], ['request', 'a'], ['advance', HOUR], ['poke'], ['advance', HOUR]],
    expected: { counts: [], fires: [] },
  },
  {
    label: 'fired, then a new request after a later turn: fires again on the tick after that turn',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['start'], ['advance', 5_000], ['end', 5_000], ['request', 'b'], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 0), fire('b', 5_000)] },
  },
])

/** IW-ST-02: still() of a firing, through the states after it. */
export const STILL = rows([
  {
    label: 'true at once; false once a turn starts; still false after that turn ends',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['still'], ['start'], ['still'], ['end', 1_000], ['still']],
    expected: [true, false, false],
  },
  {
    label: 'false while the caller is not idle; true again once idle (no turn started)',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['idle', false], ['still'], ['idle', true], ['still']],
    expected: [false, true],
  },
  {
    label: 'false after dispose',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['dispose'], ['still']],
    expected: [false],
  },
  {
    label: 'a new request or a cancel does not start a turn: still true',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['request', 'b'], ['still'], ['cancel'], ['still']],
    expected: [true, true],
  },
])

/** The prefix of every again() row: 'a' fired on the tick after the end at 0, then a turn starts at 1 s. */
const FIRED_THEN_TURN = Object.freeze([['end', 0], ['request', 'a'], ['advance', 0], ['advance', 1_000], ['start']])

/** IW-ST-03: again() of a firing (dd5a24e8). */
export const AGAIN = rows([
  {
    label: 'again() during the next turn: the same payload fires on the tick after that turn ends (5 s)',
    steps: [...FIRED_THEN_TURN, ['again'], ['advance', 4_000], ['count'], ['end', 5_000], ['count'], ['advance', 0], ['advance', HOUR]],
    expected: { counts: [1, 1], fires: [fire('a', 0), fire('a', 5_000)] },
  },
  {
    label: 'again() while still idle (no turn since): the same payload fires on the next tick',
    steps: [['end', 0], ['request', 'a'], ['advance', 0], ['advance', 1_000], ['again'], ['count'], ['advance', 0], ['advance', HOUR]],
    expected: { counts: [1], fires: [fire('a', 0), fire('a', 1_000, 0)] },
  },
  {
    label: 'a newer request since the firing: again() changes nothing, only the newer one fires',
    steps: [...FIRED_THEN_TURN, ['request', 'b'], ['again'], ['advance', 4_000], ['end', 5_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 0), fire('b', 5_000)] },
  },
  {
    label: 'cancel() since the firing (the owner\'s Stop): again() does not undo it',
    steps: [...FIRED_THEN_TURN, ['cancel'], ['again'], ['advance', 4_000], ['end', 5_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 0)] },
  },
  {
    label: 'disposed: again() fires nothing',
    steps: [...FIRED_THEN_TURN, ['dispose'], ['again'], ['advance', 4_000], ['end', 5_000], ['advance', HOUR]],
    expected: { counts: [], fires: [fire('a', 0)] },
  },
])

/** IW-DT-03: quiet() — no turn open, a turn ended (and a caller gap passed), idle (no request needed). */
export const QUIET = rows([
  { label: 'no turn ended yet → false', steps: [['advance', HOUR], ['quiet']], expected: [false] },
  { label: 'ended → true at once (no wait, no request)', steps: [['end', 0], ['quiet'], ['advance', 1], ['quiet']], expected: [true, true] },
  { label: 'a turn opens → false; it ends → true at once', steps: [['end', 0], ['quiet'], ['start'], ['quiet'], ['advance', 5_000], ['end', 5_000], ['quiet']], expected: [true, false, true] },
  { label: 'ended but the caller is not idle → false; idle again → true', steps: [['end', 0], ['idle', false], ['quiet'], ['idle', true], ['quiet']], expected: [false, true] },
  { label: 'a 30 s caller gap: 29 999 ms after the end → false; 30 000 ms → true', gapMs: CALLER_GAP, steps: [['end', 0], ['advance', CALLER_GAP - 1], ['quiet'], ['advance', 1], ['quiet']], expected: [false, true] },
])

/** IW-EP-02 (cb354303): agentIdle(agent) — only a status of exactly 'idle' reads idle. */
export const AGENT_IDLE = rows([
  { label: "status 'idle' → true", agent: { status: 'idle' }, expected: true },
  { label: "status 'running' → false", agent: { status: 'running' }, expected: false },
  { label: "status 'IDLE' (case differs) → false", agent: { status: 'IDLE' }, expected: false },
  { label: 'no status → false', agent: {}, expected: false },
  { label: 'agent undefined → false', agent: undefined, expected: false },
  { label: 'agent null → false', agent: null, expected: false },
])

/**
 * IW-DT-04 (cb354303): onAgentIdle(agentCtx, agent, listener) — which 'agent/status' payloads call the
 * listener. `who` is 'same' (the agent passed) or 'other' (another agent object, even with the same id).
 */
export const ON_AGENT_IDLE = rows([
  { label: 'the same agent, idle → called', events: [['same', 'idle']], expected: 1 },
  { label: 'the same agent, running → not called', events: [['same', 'running']], expected: 0 },
  { label: 'another agent (same id), idle → not called', events: [['other', 'idle']], expected: 0 },
  { label: 'another agent, running → not called', events: [['other', 'running']], expected: 0 },
  { label: 'running, idle, running, idle of the same agent → called on each idle edge', events: [['same', 'running'], ['same', 'idle'], ['same', 'running'], ['same', 'idle']], expected: 2 },
])
