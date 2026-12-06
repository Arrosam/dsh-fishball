/**
 * HT-SST: the successor's session state and title under Q11 and Q6 (ARCHITECTURE.md §2.6): turn 1 re-seeds every
 * goal/change and plan/mode before the cut and the last todo/write, working-directory/change and permission/preset
 * before it, its copies (request header, context, re-seeded state) in source seq order; such events from the cut on
 * travel with the tail; the only title is historyTitle(options.createdAt) right after turn 1 (without createdAt, the
 * cut event's time). Source logs are b3-fixtures.mjs's split turn with state events placed by hooks; DSH judges every
 * successor (stored-V4, Session.create, deriveMessages, installDirectReplies, dsh-goal foldGoal, dsh-plan-mode's
 * projection). A source whose goal round was compacted away is HT-V3-R5-STATE (t11-keep.mjs, reuses GoalScript).
 * Techniques: DT (state kinds × multiplicity × position), BVA (the last event before the cut vs at the cut).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { FIX, plain } from './b1-log.mjs'
import { historyTitleOf } from './b2-fixtures.mjs'
import {
  REQ, baseOptions, directReplies, dshSession, expectedSuccessor, modelContext, pick, reseedSeqs, splitTurn, storable,
  successorModule, tailOracle, titleData,
} from './b3-fixtures.mjs'

const E = REQ.event
const dshGoal = () => importRuntime('dsh-goal')
const dshPlan = () => importRuntime('dsh-plan-mode')
/** Every event kind Q11 re-seeds, and every kind turn 1 copies (all in source seq order). */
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
  'goal created, then cleared before the cut': (g) => ({ before: (b) => { g.create(b); g.clear(b) } }),
  'goal completed, then a second goal created before the cut': (g) => ({ before: (b) => { g.create(b); g.complete(b); g.create(b, STATE.goal.second) } }),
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
  // dsh-plan-mode's plan/mode, re-seeded like goal/change; activeAtLastHeader reads the copies' order
  'plan mode entered and left before the cut': () => ({ before: (b) => { b.planMode(true); b.planMode(false) } }),
  'plan mode still active before the cut': (g) => ({ before: (b) => { g.create(b); b.planMode(true) } }),
  'plan mode entered before the request header change': () => ({ early: (b) => b.planMode(true), before: (b) => b.todo(T0) }),
})

/** Rows with an event at the cut between turns: its place relative to the relocated checkpoint is open, so no exact layout. */
const OPEN_LAYOUT = Object.freeze(['last before the cut, more at the cut between turns'])

async function built(name) {
  const g = new GoalScript((await dshGoal()).GOAL_CHANGE_VERSION)
  const s = splitTurn(ROWS[name](g))
  const options = baseOptions({ createdAt: STATE.createdAt })
  const oracle = await tailOracle(s.events)
  const expected = s.rows === undefined ? undefined : await expectedSuccessor(s.events, s.rows, options)
  const actual = await (await successorModule()).successorEvents(structuredClone(s.events), options)
  return { s, options, oracle, expected, actual }
}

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
    caseTest('HT-SST-DT-01', name, name + ': turn 1 re-seeds the Q11 state in source seq order; the only session/title is \'' + STATE.title + '\' (options.createdAt) right after turn 1; state from the cut on travels with the tail; ' + (OPEN_LAYOUT.includes(name) ? '' : 'the events equal the contract layout; ') + 'DSH accepts the successor and folds it to the source\'s state', async () => {
      const { s, options, oracle, expected, actual } = await built(name)
      const { Session } = await dshSession()
      Session.create(options.origin.sessionId, structuredClone(s.events))
      // turn 1 is the head turn
      const headEnd = actual.events.find((e) => e.type === E.turnEnd && e.data.turn === REQ.headTurn).seq
      const head = actual.events.slice(0, headEnd + 1)
      // re-seeded state and turn 1's copies (rows name every copy's source seq, already sorted)
      assert.deepEqual(head.filter((e) => STATE_KINDS.includes(e.type)).map(pick), reseedSeqs(s.events, oracle.cut).map((seq) => pick(s.events[seq])), 're-seeded state')
      const moved = s.rows?.filter((r) => r.kind === 'moved').map((r) => r.seq)
      if (moved) assert.deepEqual(head.filter((e) => COPY_KINDS.includes(e.type)).map(pick), moved.map((seq) => pick(s.events[seq])), 'turn 1 copies not in source seq order')
      // the title
      const titles = actual.events.filter((e) => e.type === E.title)
      assert.equal(titles.length, 1, 'session/title events')
      assert.equal(titles[0].seq, headEnd + 1)
      assert.deepEqual(plain(titles[0].data), plain(titleData(STATE.createdAt)))
      assert.equal(titles[0].data.title, STATE.title)
      assert.equal(actual.events.some((e) => e.type === E.titleRequest), false, 'a session/title-llm-request was carried')
      // the tail
      assert.deepEqual(plain(actual.seqMap.seqs.map((e) => e.source)), oracle.carried.map((seq) => ({ sessionId: options.origin.sessionId, seq })))
      const listed = new Map(actual.seqMap.seqs.map((e) => [e.successorSeq, e.source.seq]))
      const after = actual.events.filter((e) => STATE_KINDS.includes(e.type) && e.seq > headEnd)
      for (const e of after) {
        assert.ok(listed.has(e.seq), e.type + ' at successor seq ' + e.seq + ' is not a listed copy')
        assert.deepEqual(pick(e), pick(s.events[listed.get(e.seq)]))
      }
      assert.equal(after.length, oracle.carried.filter((seq) => STATE_KINDS.includes(s.events[seq].type)).length, 'carried state events')
      if (expected !== undefined) assert.deepEqual(plain(actual.events), plain(expected.events))
      // DSH
      await storable(actual.events, options.sessionId)
      assert.deepEqual(await modelContext(options.sessionId, actual.events), await modelContext(options.origin.sessionId, s.events))
      const verdict = await directReplies(options.sessionId, actual.events)
      assert.equal(verdict.error, undefined, verdict.error)
      assert.deepEqual(verdict.appended, [])
      assert.deepEqual(await stateOf(actual.events), await stateOf(s.events))
    })
  }

  caseTest('HT-SST-BVA-01', 'createdAt absent', 'without options.createdAt the only title is historyTitle of the cut event\'s time', async () => {
    const s = splitTurn()
    const { cut } = await tailOracle(s.events)
    const { events } = await (await successorModule()).successorEvents(s.events, baseOptions())
    const [title, ...more] = events.filter((e) => e.type === E.title)
    assert.equal(more.length, 0, 'more than one session/title')
    assert.equal(title.data.title, historyTitleOf(s.events[cut].time))
  })
}
