// Parallel procedure steps (the owner, m06828; the lead's contract PS of 2026-12-06, oracle in system/constants/parallel.mjs):
// each open step of the current stage wakes Fishball on its own entry and is managed on its own; the stage advances only
// when every step is done or skipped. System rows on the real tools and the fake core; the 29 999 / 30 000 ms gap
// boundary is procedure-parallel-gap (scheduler seam). The lead (2026-12-06, later): the owner is changing how a procedure
// task's status follows its steps, so these rows assert no task status, blocked reason or wake view until that contract
// is confirmed; only the per-step wakes (a)–(f), the stage advance (i) and the owner's Stop (k).
import assert from 'node:assert/strict'
import { PARALLEL, PROCEDURE, ROUTE, SESSION_STATE, TARGET, WAKE_ENTRY, WAKE_GAP_MS } from './system/constants.mjs'
import { inputs, row, setWorker } from './system/cases.mjs'
import { finish, staff, stepIdOf, stepOk, stepsOf, taskWith } from './system/procedures.mjs'
import { stateIs } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-procedure-parallel')
const { state, step } = PROCEDURE
/** Test data: [Prep] → [A ‖ B] → [Z] (the parallel stage is stage index 1) and a three-way stage. */
const SPEC = [['Prep'], ['A', 'B'], ['Z']]
const THREE_SPEC = [['Prep'], ['A', 'B', 'C'], ['Z']]
const STAGE = 1
const PREP = ['Prep', 'done']

// ---------------------------------------------------------------- reading a notice (PS §2)
/** V3 "Wakes": how every entry's head (WAKE_ENTRY.head) starts. */
const HEAD = '- Task '
/** The notice's entries: each the lines from one head up to the next head. */
function entriesOf(text) {
  const out = []
  for (const line of String(text).split('\n')) {
    if (line.startsWith(HEAD)) out.push([line])
    else out.at(-1)?.push(line)
  }
  return out
}
const entriesOfStep = (notice, stepId) => entriesOf(notice.text).filter((lines) => lines.some((l) => l.trim().startsWith(PARALLEL.stepPrefix(stepId))))
const entriesOfTask = (notice, id) => entriesOf(notice.text).filter(([head]) => head.startsWith(HEAD + id + ' '))
function assertHeading(notice, n) {
  assert.ok(notice.text.startsWith(PARALLEL.heading(n)), 'the heading counts ' + n + ' entries: ' + notice.text)
}
/**
 * PS §2: step `name` of `task` (as read before the stop) has exactly one entry: the head, its own idle sessions
 * `sessionIds` (on target a), its step line and its instruction; no other step or session line (no sibling).
 */
function assertStepEntry(notice, task, name, sessionIds = []) {
  const stepId = stepIdOf(task, name)
  const found = entriesOfStep(notice, stepId)
  assert.equal(found.length, 1, 'one entry for step ' + name + ': ' + notice.text)
  const expected = PARALLEL.entry({ head: WAKE_ENTRY.head(task.id, task.title, task.status), stepId, name, sessions: sessionIds.map((s) => [s, TARGET.a.targetId]) })
  const [lines] = found
  // PS §2 fixes the bullets' two-space indent; the instruction line is compared without its indent.
  const got = lines.slice(0, expected.length).map((l, i) => (i === expected.length - 1 ? l.trim() : l))
  assert.deepEqual(got, expected, 'the entry of step ' + name + ': ' + notice.text)
  assert.deepEqual(lines.slice(expected.length).filter((l) => l.trim().startsWith(PARALLEL.bullet)), [], 'no sibling step or session line in the entry of ' + name)
}
const assertNotNamed = (notice, task, name) => assert.deepEqual(entriesOfStep(notice, stepIdOf(task, name)), [], 'step ' + name + ' is not named: ' + notice.text)

// ---------------------------------------------------------------- steps and their sessions
/** What a row does to one step; the session ops leave that step's own session in that state. */
const OPS = Object.freeze({
  idle: (tb, id, n) => staff(tb, id, n),
  running: (tb, id, n) => staff(tb, id, n, { running: true }),
  done: (tb, id, n) => finish(tb, id, n),
  skip: (tb, id, n) => stepOk(tb, id, n, step.skip),
})
const SESSION_OPS = Object.freeze([SESSION_STATE.idle, SESSION_STATE.running])
/** Runs `ops` ([name, op]) on a new task of `spec`; answers {id, staffed: {name: {op, s}}}. */
async function built(tb, label, spec, ops) {
  const id = await taskWith(tb, label, spec)
  const staffed = {}
  for (const [name, op] of ops) {
    const r = await OPS[op](tb, id, name)
    if (SESSION_OPS.includes(op)) staffed[name] = { op, s: r.s }
  }
  return { id, staffed }
}
/** Waits until each staffed step's session reads its op's state. */
async function settled(tb, { id, staffed }) {
  for (const [name, { op, s }] of Object.entries(staffed)) await tb.taskWhen(id, stateIs(s, op), 'step ' + name + '\'s session reads ' + op)
}
const idleOf = (staffed, name) => (staffed[name]?.op === SESSION_STATE.idle ? [staffed[name].s] : [])

// ---------------------------------------------------------------- PS §1, §2: one stop, rows (a)–(f)
/** [label, spec, ops, due steps]: the lead's rows (a)–(f); a sibling's running session or finished step never silences one. */
const STEP_TABLE = Object.freeze([
  ['(a) A done, B unstaffed', SPEC, [PREP, ['A', 'done']], ['B']],
  ['(b) A done, B idle', SPEC, [PREP, ['B', 'idle'], ['A', 'done']], ['B']],
  ['(c) A running, B unstaffed', SPEC, [PREP, ['A', 'running']], ['B']],
  ['(d) A running, B idle', SPEC, [PREP, ['A', 'running'], ['B', 'idle']], ['B']],
  ['(e) A idle, B unstaffed', SPEC, [PREP, ['A', 'idle']], ['A', 'B']],
  ['(f) A running, B running', SPEC, [PREP, ['A', 'running'], ['B', 'running']], []],
].map(([label, spec, ops, due]) => Object.freeze({ label, spec, ops, due })))

row(world, 'TBPS-DT-01', 'one stop, per step', 'PS §1, §2 at one settled stop over ' + STEP_TABLE.length + ' procedure tasks (' + STEP_TABLE.map((r) => r.label).join('; ') + '): ONE wake whose heading counts every entry; each due step its own entry (its own sessions, its own instruction, no sibling step or session); no other step named', async (tb) => {
  const rows = []
  for (const r of STEP_TABLE) rows.push({ r, ...(await built(tb, r.label, r.spec, r.ops)) })
  const cases = rows.map((x) => [x.r.label, x])
  await inputs(cases, async (label, x) => { await settled(tb, x); x.before = await tb.task(x.id) })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakes(mark)
  assert.equal(wakes.length, 1, 'one merged wake: ' + json(wakes.map((n) => n.text)))
  const [notice] = wakes
  assertHeading(notice, rows.reduce((n, x) => n + x.r.due.length, 0))
  await inputs(cases, async (label, x) => {
    assert.equal(entriesOfTask(notice, x.id).length, x.r.due.length, 'one entry per due step: ' + notice.text)
    for (const name of x.r.due) assertStepEntry(notice, x.before, name, idleOf(x.staffed, name))
    for (const name of Object.keys(stepsOf(x.before)).filter((n) => !x.r.due.includes(n))) assertNotNamed(notice, x.before, name)
  })
})

// ---------------------------------------------------------------- PS §3: persistence, handoff, the owner's Stop
row(world, 'TBPS-ST-01', '(a) persists until running', 'PS §3 with A done (released by taskboard_step) and B unstaffed: a stop wakes B (one entry, no-session instruction); a stop inside the gap wakes B again at the gap\'s end (a new key, >= ' + WAKE_GAP_MS + ' ms later, the same entry); B attached idle: the next stop wakes B with its session and the idle instruction; B running: the next stop wakes nothing', async (tb) => {
  const { id } = await built(tb, 'persist', SPEC, [PREP, ['A', 'done']])
  const gate = await tb.task(id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [first] = await tb.wakesOf(id, mark)
  assert.ok(first, 'a wake for B')
  assertHeading(first, 1)
  assertStepEntry(first, gate, 'B')
  assertNotNamed(first, gate, 'A')
  await tb.turnNow()
  assert.ok(Date.now() - first.at < WAKE_GAP_MS, 'precondition: the second stop is inside the gap')
  assert.equal((await tb.wakesOf(id, mark)).length, 1, 'no wake inside the gap')
  const wakes = await tb.wakesUntil(id, mark, 2)
  assert.equal(wakes.length, 2, 'the held stop wakes at the gap\'s end')
  assert.ok(wakes[1].dedupeKey !== first.dedupeKey && wakes[1].at - first.at >= WAKE_GAP_MS, 'a new key, the gap apart')
  assertStepEntry(wakes[1], gate, 'B')
  const b = await staff(tb, id, 'B')
  await tb.taskWhen(id, stateIs(b.s, SESSION_STATE.idle), 'B idle')
  const staffed = await tb.task(id)
  await tb.quiet()
  let later = await tb.noticeMark()
  await tb.ownerTurn()
  const idle = await tb.wakesOf(id, later)
  assert.equal(idle.length, 1, 'B idle still wakes: ' + json(idle.map((n) => n.text)))
  assertStepEntry(idle[0], staffed, 'B', [b.s])
  await setWorker(tb, b.s, { running: true })
  await tb.taskWhen(id, stateIs(b.s, SESSION_STATE.running), 'B runs')
  await tb.quiet()
  later = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual((await tb.wakesOf(id, later)).map((n) => n.text), [], 'a running step no longer wakes')
})
row(world, 'TBPS-ST-02', '(e) handoff drops a step', 'PS §3 with A idle and B unstaffed: a stop wakes both (two entries, "2 tasks"); a stop inside the gap, then A\'s session runs before the gap ends: the gap\'s wake carries B\'s entry only ("1 task")', async (tb) => {
  const { id, staffed } = await built(tb, 'handoff', SPEC, [PREP, ['A', 'idle']])
  await settled(tb, { id, staffed })
  const t = await tb.task(id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [first] = await tb.wakesOf(id, mark)
  assert.ok(first, 'a wake for A and B')
  assertHeading(first, 2)
  assertStepEntry(first, t, 'A', [staffed.A.s])
  assertStepEntry(first, t, 'B')
  await tb.turnNow()
  assert.ok(Date.now() - first.at < WAKE_GAP_MS, 'precondition: the second stop is inside the gap')
  await setWorker(tb, staffed.A.s, { running: true })
  await tb.taskWhen(id, stateIs(staffed.A.s, SESSION_STATE.running), 'A runs')
  const wakes = await tb.wakesUntil(id, mark, 2)
  assert.equal(wakes.length, 2, 'the held stop wakes at the gap\'s end')
  assertHeading(wakes[1], 1)
  assertStepEntry(wakes[1], await tb.task(id), 'B')
  assertNotNamed(wakes[1], t, 'A')
})
row(world, 'TBPS-ST-03', '(k) owner Stop', 'PS §3 in a three-way stage (A running, B unstaffed, C idle): the owner\'s Stop pauses the board; A\'s session going idle meanwhile wakes nothing; Resume: the next stop wakes all three in one notice (three entries)', async (tb) => {
  const { id, staffed } = await built(tb, 'paused', THREE_SPEC, [PREP, ['A', 'running'], ['C', 'idle']])
  await settled(tb, { id, staffed })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  await setWorker(tb, staffed.A.s, { running: false })
  await tb.taskWhen(id, stateIs(staffed.A.s, SESSION_STATE.idle), 'A idle')
  await tb.wakeGap()
  await tb.quiet()
  assert.deepEqual((await tb.wakesOf(id, mark)).map((n) => n.text), [], 'nothing wakes while paused')
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  const t = await tb.task(id)
  await tb.quiet()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 1, 'one wake after Resume: ' + json(wakes.map((n) => n.text)))
  assertHeading(wakes[0], 3)
  assertStepEntry(wakes[0], t, 'A', [staffed.A.s])
  assertStepEntry(wakes[0], t, 'B')
  assertStepEntry(wakes[0], t, 'C', [staffed.C.s])
})

// ---------------------------------------------------------------- PS §5: the stage advances only when all are finished
/** [label, [step, act, stage after]] — act done / skip; Z stays pending until the stage advances. */
const ADVANCE = Object.freeze([
  ['done, then done', [['A', 'done', STAGE], ['B', 'done', STAGE + 1]]],
  ['(i) done, then skip', [['A', 'done', STAGE], ['B', 'skip', STAGE + 1]]],
  ['skip, then done', [['B', 'skip', STAGE], ['A', 'done', STAGE + 1]]],
  ['skip, then skip', [['A', 'skip', STAGE], ['B', 'skip', STAGE + 1]]],
])
row(world, 'TBPS-ST-04', '(i) stage advance', 'PS §5 on [Prep] → [A ‖ B] → [Z]: ' + ADVANCE.map(([l]) => l).join('; ') + ': after the first finished step the stage holds (the other step open, Z pending); it advances (Z open) only when both are done or skipped', async (tb) => {
  await inputs(ADVANCE, async (label, acts) => {
    const { id } = await built(tb, label, SPEC, [PREP])
    for (const [name, act, stage] of acts) {
      await OPS[act](tb, id, name)
      const t = await tb.task(id)
      const other = name === 'A' ? 'B' : 'A'
      const expected = stage === STAGE ? { [name]: act === 'done' ? state.done : state.skipped, [other]: state.open, Z: state.pending } : { Z: state.open }
      assert.deepEqual([t.procedure.stage, Object.fromEntries(Object.keys(expected).map((n) => [n, stepsOf(t)[n].state]))], [stage, expected], name + ' ' + act + ': ' + json(t.procedure))
    }
  })
})
