/**
 * HT-SST: the successor's session state and title under owner decision Q11 (ARCHITECTURE.md §2.4 "Successor
 * events" item 2, §2.7 "Decisions recorded with B6", §7 Q11, R7): everything but the context carries over. Turn 1
 * re-seeds every goal/change and plan/mode before the cut and the last todo/write, working-directory/change and
 * permission/preset before it (HISTORY.successor.reseed), its copies (request header, context, re-seeded state) all in
 * source seq order, so dsh-plan-mode's fold (activeAtLastHeader reads that order) equals the source's; such events from
 * the cut on travel with the tail. The successor's only title is {title historyTitle(createdAt), messageSeqs [],
 * source user} right after turn 1's turn/end (Q6 refined: 'Fishball：' + its creation as ISO 8601 UTC to the second,
 * the same clock read as its stored header's createdAt; without options.createdAt the cut event's time); source
 * titles are never carried or derived.
 *
 * Black box: successor-events.js is imported bound to the current DSH. Source logs are b3-fixtures.mjs's split
 * turn (the cut is turn 3's start) with state events placed by hooks; the expected layout comes from the same
 * requirement-derived rows as HT-SUC (headRows with reseedSeqs). DSH judges every successor: the stored-V4 check,
 * Session.create, deriveMessages parity, core's installDirectReplies(existingOnly) and dsh-goal's own strict
 * foldGoal and dsh-plan-mode's planProjectionDefinition (no goal round is compacted in these logs, so both folds must
 * equal the source's; a source whose admitted round was compacted away folds differently and must not be published:
 * HT-V3-R5-STATE in t11-keep.mjs, which reuses GoalScript).
 *
 * Techniques: DT (state kinds × multiplicity × position: before the cut, at the cut between turns, in the tail's
 * first turn, later in the tail; goal chains create/edit/pause, clear, complete then a second goal; goal rounds in
 * the tail; source titles), BVA (the last event before the cut vs the event at the cut; createdAt .000 / .999 ms or
 * absent), EP (DSH oracles per row), ST (one rotation over the B6 rig: stored header createdAt = title time).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { FIX, plain } from './b1-log.mjs'
import { historyTitleOf } from './b2-fixtures.mjs'
import {
  REQ, baseOptions, directReplies, dshSession, expectedSuccessor, modelContext, once, pick, reseedSeqs, splitTurn, storable,
  successorModule, tailOracle, titleData,
} from './b3-fixtures.mjs'
import { REQ as B6REQ, Rig } from './b6-fixtures.mjs'

const E = REQ.event
const dshGoal = () => importRuntime('dsh-goal')
const dshPlan = () => importRuntime('dsh-plan-mode')
/** Every event kind Q11 re-seeds, and every kind turn 1 copies (R7: all in source seq order). */
const STATE_KINDS = Object.freeze([...REQ.reseed.all, ...REQ.reseed.latest])
const COPY_KINDS = Object.freeze([E.header, E.context, ...STATE_KINDS])

/** Fixture vocabulary of the state events (shapes: dsh-goal fold.ts, dsh-tool-todo, dsh-working-directory, dsh-permission-presets). */
const STATE = Object.freeze({
  goal: Object.freeze({ id: 'goal-q11-first', second: 'goal-q11-second', objective: 'ship the weekly report', edited: 'ship the weekly report and its slides', maxGoalRounds: 5 }),
  operation: Object.freeze({ create: 'create', edit: 'edit', pause: 'pause', complete: 'complete', clear: 'clear' }),
  phase: Object.freeze({ active: 'active', paused: 'paused', complete: 'complete' }),
  goalSource: 'goal',
  firstRevision: 1,
  round: Object.freeze({ ask: 'continue the report', answer: 'report advanced' }),
  todos: Object.freeze([
    [{ content: 'draft the report', status: 'pending' }],
    [{ content: 'draft the report', status: 'completed' }, { content: 'send the report', status: 'in_progress' }],
    [{ content: 'send the report', status: 'completed' }],
  ]),
  dirs: Object.freeze(['/work/fishball-b3/drafts', '/work/fishball-b3/slides', '/work/fishball-b3/final']),
  presets: Object.freeze(['default', 'auto-review', 'full-access']),
  /** The successor's creation (options.createdAt) and its title as a literal (Q6: milliseconds dropped). */
  createdAt: Date.parse('2026-12-06T03:52:07.999Z'),
  title: 'Fishball\uFF1A2026-12-06T03:52:07Z',
})
/** BVA rows for options.createdAt: [row, createdAt or undefined, the expected title literal or undefined = the cut event's time]. */
const CREATED = Object.freeze([
  ['first ms of a second', Date.parse('2026-12-06T03:52:00.000Z'), 'Fishball\uFF1A2026-12-06T03:52:00Z'],
  ['last ms of a second', Date.parse('2026-12-06T03:52:00.999Z'), 'Fishball\uFF1A2026-12-06T03:52:00Z'],
  ['last ms of a day', Date.parse('2026-12-05T23:59:59.999Z'), 'Fishball\uFF1A2026-12-05T23:59:59Z'],
  ['absent: the cut event\'s time', undefined, undefined],
])
const [T0, T1, T2] = STATE.todos
const [D0, D1, D2] = STATE.dirs
const [P0, P1, P2] = STATE.presets

/** The time Log.push gives the builder's next event (b1-log.mjs: t0 + seq × dt). */
const nextTime = (b) => FIX.t0 + b.next * FIX.dt
const lastUser = (b) => b.events.findLast((e) => e.type === E.user).seq

/**
 * Writes dsh-goal changes DSH's strict fold accepts: one revision up per change, counters and createdAt kept,
 * each change dated by its own event time (updatedAt never decreases). The change record's kind is the event type.
 */
export class GoalScript {
  goal
  rounds = 0
  createdAt

  constructor(version) { this.version = version }

  change(b, operation, goal) {
    if (operation === STATE.operation.create) { this.createdAt = nextTime(b); this.rounds = 0 }
    this.goal = goal
    return b.goal({ kind: E.goal, version: this.version, operation, goal, roundsStarted: this.rounds, createdAt: this.createdAt, updatedAt: nextTime(b) })
  }
  next(b, operation, patch) { return this.change(b, operation, { ...this.goal, ...patch, revision: this.goal.revision + 1 }) }

  create(b, id = STATE.goal.id) {
    const { objective, maxGoalRounds } = STATE.goal
    return this.change(b, STATE.operation.create, { id, revision: STATE.firstRevision, objective, phase: STATE.phase.active, maxGoalRounds })
  }
  edit(b) { return this.next(b, STATE.operation.edit, { objective: STATE.goal.edited }) }
  pause(b) { return this.next(b, STATE.operation.pause, { phase: STATE.phase.paused }) }
  complete(b) { return this.next(b, STATE.operation.complete, { phase: STATE.phase.complete }) }
  clear(b) {
    const cleared = { id: this.goal.id, revision: this.goal.revision + 1 }
    this.goal = undefined
    return b.goal({ kind: E.goal, version: this.version, operation: STATE.operation.clear, cleared, clearedAt: nextTime(b) })
  }
  /** One admitted goal round: a whole turn opened by the goal's next round message. */
  round(b) {
    this.rounds += 1
    b.open(STATE.round.ask, { kind: STATE.goalSource, goalId: this.goal.id, revision: this.goal.revision, round: this.rounds })
    return b.close(STATE.round.answer)
  }
}

/** DT rows: name → (goal script) → splitTurn hooks (before: turn 2; edge: between turns 2 and 3, at the cut; atCut: turn 3; tail: after turn 4). */
const ROWS = Object.freeze({
  'no state': () => ({}),
  'goal create, edit, pause before the cut': (g) => ({ before: (b) => { g.create(b); g.edit(b); g.pause(b) } }),
  'goal created, then cleared before the cut': (g) => ({ before: (b) => { g.create(b); g.clear(b) } }),
  'goal completed, then a second goal created before the cut': (g) => ({ before: (b) => { g.create(b); g.complete(b); g.create(b, STATE.goal.second) } }),
  'three todo lists before the cut': () => ({ before: (b) => STATE.todos.forEach((list) => b.todo(list)) }),
  'three working directories before the cut': () => ({ before: (b) => STATE.dirs.forEach((dir) => b.workingDirectory(dir)) }),
  'three permission presets before the cut': () => ({ before: (b) => STATE.presets.forEach((preset) => b.permission(preset)) }),
  'all kinds interleaved before the cut': (g) => ({
    before: (b) => { b.todo(T0); g.create(b); b.workingDirectory(D0); b.permission(P0); b.todo(T1); g.edit(b); b.workingDirectory(D1); b.permission(P1) },
  }),
  'state before the cut and in the tail\'s first turn': (g) => ({
    before: (b) => { g.create(b); b.todo(T0); b.workingDirectory(D0); b.permission(P0) },
    atCut: (b) => { g.edit(b); b.todo(T1); b.workingDirectory(D1); b.permission(P1) },
  }),
  'state only in the tail': (g) => ({ atCut: (b) => { g.create(b); b.todo(T0) }, tail: (b) => { b.workingDirectory(D0); b.permission(P0); g.pause(b) } }),
  'last before the cut, more at the cut between turns': () => ({ before: (b) => { b.todo(T0); b.workingDirectory(D0) }, edge: (b) => { b.todo(T2); b.workingDirectory(D2); b.permission(P2) } }),
  'goal rounds in the tail only': (g) => ({ before: (b) => g.create(b), tail: (b) => { g.round(b); g.round(b); g.pause(b) } }),
  'source titles before and after the cut': () => ({ before: (b) => { b.title(); b.titleRequest(lastUser(b)) }, atCut: (b) => b.title() }),
  // R7 (review P2-B): dsh-plan-mode's plan/mode, re-seeded like goal/change; activeAtLastHeader reads the copies' order
  'plan mode entered and left before the cut': () => ({ before: (b) => { b.planMode(true); b.planMode(false) } }),
  'plan mode still active before the cut': (g) => ({ before: (b) => { g.create(b); b.planMode(true) } }),
  'plan mode entered before the request header change': () => ({ early: (b) => b.planMode(true), before: (b) => b.todo(T0) }),
})

/** Rows with an event at the cut between turns: its place relative to the relocated checkpoint is open, so no exact layout. */
const OPEN_LAYOUT = Object.freeze(['last before the cut, more at the cut between turns'])

const built = once(async (name) => {
  const g = new GoalScript((await dshGoal()).GOAL_CHANGE_VERSION)
  const s = splitTurn(ROWS[name](g))
  const options = baseOptions({ createdAt: STATE.createdAt })
  const oracle = await tailOracle(s.events)
  const expected = s.rows === undefined ? undefined : await expectedSuccessor(s.events, s.rows, options)
  const actual = await (await successorModule()).successorEvents(structuredClone(s.events), options)
  return { s, options, oracle, expected, actual }
})

/** Seq of turn 1's turn/end (turn 1 is the head turn). */
const headEnd = (events) => events.find((e) => e.type === E.turnEnd && e.data.turn === REQ.headTurn).seq

/** The session state DSH folds from a log: dsh-goal's strict goal fold, dsh-plan-mode's plan projection, and the last-wins todos, directory and preset. */
async function stateOf(events) {
  const { foldGoal } = await dshGoal()
  const { planProjectionDefinition: plan } = await dshPlan()
  const last = (type) => plain(events.findLast((e) => e.type === type)?.data)
  return {
    goal: plain(foldGoal(events)), plan: plain(events.reduce(plan.apply, plan.init())),
    todos: last(E.todo), workingDirectory: last(E.workingDirectory), permission: last(E.permission),
  }
}

export function registerSuccessorStateCases() {
  for (const name of Object.keys(ROWS)) {
    caseTest('HT-SST-EP-01', name, name + ': fixture check: DSH accepts the source and dsh-goal folds it; the requirement-derived successor is storable', async () => {
      const { s, options, expected } = await built(name)
      const { Session } = await dshSession()
      Session.create(options.origin.sessionId, structuredClone(s.events))
      await stateOf(s.events)
      if (expected !== undefined) await storable(expected.events, options.sessionId)
    })
    caseTest('HT-SST-DT-01', name, name + ': turn 1 re-seeds every goal/change and plan/mode and the last todo/write, working-directory/change and permission/preset before the cut; its copies (request header, context, re-seeded state) are in source seq order (R7)', async () => {
      const { s, oracle, actual } = await built(name)
      const head = actual.events.slice(0, headEnd(actual.events) + 1)
      const seeded = head.filter((e) => STATE_KINDS.includes(e.type))
      assert.deepEqual(seeded.map(pick), reseedSeqs(s.events, oracle.cut).map((seq) => pick(s.events[seq])), 're-seeded state')
      // rows (when the layout is exact) name every copy's source seq, already sorted
      const moved = s.rows?.filter((r) => r.kind === 'moved').map((r) => r.seq)
      if (moved) assert.deepEqual(head.filter((e) => COPY_KINDS.includes(e.type)).map(pick), moved.map((seq) => pick(s.events[seq])), 'turn 1 copies not in source seq order')
    })
    caseTest('HT-SST-DT-02', name, name + ': the only session/title is {title \'' + STATE.title + '\' (options.createdAt), messageSeqs [], source user} right after turn 1\'s turn/end; no title request is carried', async () => {
      const { actual } = await built(name)
      const titles = actual.events.filter((e) => e.type === E.title)
      assert.equal(titles.length, 1, 'session/title events')
      assert.equal(titles[0].seq, headEnd(actual.events) + 1)
      assert.deepEqual(plain(titles[0].data), plain(titleData(STATE.createdAt)))
      assert.equal(titles[0].data.title, STATE.title)
      assert.equal(actual.events.some((e) => e.type === E.titleRequest), false, 'a session/title-llm-request was carried')
    })
    caseTest('HT-SST-DT-03', name, name + ': state events from the cut on travel with the tail: the SeqMap lists exactly the carried tail, and every state event after turn 1 is one of its copies', async () => {
      const { s, options, actual, oracle } = await built(name)
      assert.deepEqual(plain(actual.seqMap.seqs.map((e) => e.source)), oracle.carried.map((seq) => ({ sessionId: options.origin.sessionId, seq })))
      const listed = new Map(actual.seqMap.seqs.map((e) => [e.successorSeq, e.source.seq]))
      const after = actual.events.filter((e) => STATE_KINDS.includes(e.type) && e.seq > headEnd(actual.events))
      for (const e of after) {
        assert.ok(listed.has(e.seq), e.type + ' at successor seq ' + e.seq + ' is not a listed copy')
        assert.deepEqual(pick(e), pick(s.events[listed.get(e.seq)]))
      }
      assert.equal(after.length, oracle.carried.filter((seq) => STATE_KINDS.includes(s.events[seq].type)).length, 'carried state events')
    })
    if (!OPEN_LAYOUT.includes(name)) {
      caseTest('HT-SST-ST-01', name, name + ': the events equal the contract layout (head with copies and re-seeded state, title, model, cutover, checkpoint, tail)', async () => {
        const { expected, actual } = await built(name)
        assert.deepEqual(plain(actual.events), plain(expected.events))
      })
    }
    caseTest('HT-SST-EP-02', name, name + ': DSH\'s stored-V4 check and Session.create accept the successor under an unseeded header', async () => {
      const { options, actual } = await built(name)
      await storable(actual.events, options.sessionId)
    })
    caseTest('HT-SST-EP-03', name, name + ': deriveMessages() of the successor equals the source\'s (node 0 excluded on both sides)', async () => {
      const { s, options, actual } = await built(name)
      assert.deepEqual(await modelContext(options.sessionId, actual.events), await modelContext(options.origin.sessionId, s.events))
    })
    caseTest('HT-SST-EP-04', name, name + ': installDirectReplies(existingOnly) accepts the successor and adds nothing', async () => {
      const { options, actual } = await built(name)
      const verdict = await directReplies(options.sessionId, actual.events)
      assert.equal(verdict.error, undefined, verdict.error)
      assert.deepEqual(verdict.appended, [])
    })
    caseTest('HT-SST-EP-05', name, name + ': the successor folds to the source\'s state: dsh-goal foldGoal, dsh-plan-mode\'s plan projection (R7), todos, working directory, permission preset', async () => {
      const { s, actual } = await built(name)
      assert.deepEqual(await stateOf(actual.events), await stateOf(s.events))
    })
  }

  for (const [row, createdAt, literal] of CREATED) {
    caseTest('HT-SST-BVA-01', row, 'createdAt ' + row + ' → the title ' + (literal ?? 'of the cut event\'s time'), async () => {
      const s = splitTurn()
      const { cut } = await tailOracle(s.events)
      const { events } = await (await successorModule()).successorEvents(s.events, baseOptions(createdAt === undefined ? {} : { createdAt }))
      const [title, ...more] = events.filter((e) => e.type === E.title)
      assert.equal(more.length, 0, 'more than one session/title')
      assert.equal(title.data.title, literal ?? historyTitleOf(s.events[cut].time))
    })
  }

  // One real rotation over the B6 rig (fake ports, real coordinator): steps.js reads now() once for the header and the title.
  caseTest('HT-SST-ST-02', 'rotation', 'after one rotation each stored history session has one session/title = historyTitle of its stored header.createdAt (successor: its creation; archive: its first turn)', async () => {
    const rig = await Rig.create()
    let proc
    try {
      proc = await rig.start()
      const terminal = [B6REQ.success.at(-1), B6REQ.rolledBack]
      await rig.until(terminal)
      const journal = await rig.latest()
      assert.equal(journal.state, B6REQ.success.at(-1), 'harness: the rotation did not finish')
      for (const id of [journal.successor.sessionId, journal.archives[0].sessionId]) {
        const { header, events } = rig.store.archives.get(id)
        const titles = events.filter((e) => e.type === E.title).map((e) => e.data.title)
        assert.deepEqual(titles, [historyTitleOf(header.createdAt)], id)
      }
    } finally {
      await proc?.rotation.close()
      rig.dispose()
    }
  })
}
