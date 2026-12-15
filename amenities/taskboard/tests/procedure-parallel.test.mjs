// Parallel procedure steps (the owner, m06828; docs/design/taskboard-procedure §0, oracle in system/constants/parallel.mjs):
// each due step of the current stage wakes Fishball on its own entry (an instruction by its status) and is managed on its
// own; the stage advances only when every step is done or skipped. System rows on the real tools and the fake core; the
// 29 999 / 30 000 ms gap boundary is procedure-parallel-gap (scheduler seam); the derived status table, step blocks and the
// unstaffed-step wake bound are procedure-steps. v4 §4: a step has no todo; an opened step with no session is in_progress
// ("Needs a session"), written "unstaffed" in the row labels.
import assert from 'node:assert/strict'
import { PROCEDURE, ROUTE, SESSION_STATE, STATUS, OLD_GAP_MS } from './system/constants.mjs'
import { inputs, row, setWorker } from './system/cases.mjs'
import { assertHeading, assertNotNamed, assertStepEntry, entriesOfTask, finish, inReview, reviewStep, staff, stepOk, stepsOf, taskWith } from './system/procedures.mjs'
import { ask, stateIs } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-procedure-parallel')
const { status, step } = PROCEDURE
/** Test data: [Prep] → [A ‖ B] → [Z] (the parallel stage is stage index 1), its review variant and a three-way stage. */
const SPEC = [['Prep'], ['A', 'B'], ['Z']]
const REVIEW_SPEC = [['Prep'], [reviewStep('A'), 'B'], ['Z']]
const THREE_SPEC = [['Prep'], ['A', 'B', 'C'], ['Z']]
const STAGE = 1
const PREP = ['Prep', 'done']

// ---------------------------------------------------------------- steps and their sessions
/** What a row does to one step; the session ops leave that step's own session in that state. */
const OPS = Object.freeze({
  idle: (tb, id, n) => staff(tb, id, n),
  running: (tb, id, n) => staff(tb, id, n, { running: true }),
  waiting: async (tb, id, n) => { const r = await staff(tb, id, n); await ask(tb, r.s); return r },
  review: (tb, id, n) => inReview(tb, id, n),
  done: (tb, id, n) => finish(tb, id, n),
  skip: (tb, id, n) => stepOk(tb, id, n, step.skip),
})
const SESSION_OPS = Object.freeze([SESSION_STATE.idle, SESSION_STATE.running, SESSION_STATE.waiting])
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

// ---------------------------------------------------------------- §0 wakes per unit: one stop, rows (a)–(h)
/**
 * [label, spec, ops, the task's derived status, due steps]: the lead's rows (a)–(h); a sibling's running or waiting
 * session, its review or its finished step never silences an unstaffed or unattended in_progress step.
 */
const STEP_TABLE = Object.freeze([
  ['(a) A done, B unstaffed', SPEC, [PREP, ['A', 'done']], STATUS.inProgress, ['B']],
  ['(b) A done, B idle', SPEC, [PREP, ['B', 'idle'], ['A', 'done']], STATUS.inProgress, ['B']],
  ['(c) A running, B unstaffed', SPEC, [PREP, ['A', 'running']], STATUS.inProgress, ['B']],
  ['(d) A running, B idle', SPEC, [PREP, ['A', 'running'], ['B', 'idle']], STATUS.inProgress, ['B']],
  ['(e) A idle, B unstaffed', SPEC, [PREP, ['A', 'idle']], STATUS.inProgress, ['A', 'B']],
  ['(f) A running, B running', SPEC, [PREP, ['A', 'running'], ['B', 'running']], STATUS.inProgress, []],
  ['(g) A waiting, B unstaffed', SPEC, [PREP, ['A', 'waiting']], STATUS.blocked, ['B']],
  ['(h) A awaiting review, B unstaffed', REVIEW_SPEC, [PREP, ['A', 'review']], STATUS.awaitingReview, ['B']],
].map(([label, spec, ops, derived, due]) => Object.freeze({ label, spec, ops, derived, due })))

row(world, 'TBPS-DT-01', 'one stop, per step', '§0 at one settled stop over ' + STEP_TABLE.length + ' procedure tasks (' + STEP_TABLE.map((r) => r.label).join('; ') + '): each task\'s derived status; ONE wake whose heading counts the tasks (R9); each due step its own entry (its status, its own sessions, the instruction for its status, no sibling step or session); no other step named', async (tb) => {
  const rows = []
  for (const r of STEP_TABLE) rows.push({ r, ...(await built(tb, r.label, r.spec, r.ops)) })
  const cases = rows.map((x) => [x.r.label, x])
  await inputs(cases, async (label, x) => {
    await settled(tb, x)
    x.before = await tb.taskWhen(x.id, (t) => t.status === x.r.derived, 'the derived status ' + x.r.derived)
  })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakeBatches(mark)
  assert.equal(wakes.length, 1, 'one merged wake: ' + json(wakes.map((n) => n.text)))
  const [notice] = wakes
  assertHeading(notice, rows.filter((x) => x.r.due.length > 0).length)
  await inputs(cases, async (label, x) => {
    assert.equal(entriesOfTask(notice, x.id).length, x.r.due.length, 'one entry per due step: ' + notice.text)
    for (const name of x.r.due) assertStepEntry(notice, x.before, name, idleOf(x.staffed, name))
    for (const name of Object.keys(stepsOf(x.before)).filter((n) => !x.r.due.includes(n))) assertNotNamed(notice, x.before, name)
  })
})

// ---------------------------------------------------------------- persistence, handoff, the owner's Stop
row(world, 'TBPS-ST-01', '(a) persists until running', '§0 with A done (released by taskboard_step) and B unstaffed (in_progress, no session): a stop wakes B (one entry, the Needs a session options); (updated, wake idle trigger) the next stop wakes B again as soon as Fishball is idle after that turn (a new key, well inside the old ' + OLD_GAP_MS + ' ms gap, the same entry); B attached idle (in_progress): the next stop wakes B with its session and the unattended instruction; B running: the next stop wakes nothing', async (tb) => {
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
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 2, 'the stop wakes as soon as Fishball is idle')
  assert.ok(wakes[1].dedupeKey !== first.dedupeKey && wakes[1].at - tb.endedAt < OLD_GAP_MS, 'a new key, no fixed wait after the turn: ' + (wakes[1].at - tb.endedAt) + ' ms')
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
row(world, 'TBPS-ST-02', '(e) handoff drops a step', '§0 with A idle (in_progress) and B unstaffed: a stop wakes both (two entries of "1 task", R9); (updated, wake idle trigger) another turn during which A\'s session starts running: the wake as soon as Fishball is idle after it carries B\'s entry only', async (tb) => {
  const { id, staffed } = await built(tb, 'handoff', SPEC, [PREP, ['A', 'idle']])
  await settled(tb, { id, staffed })
  const t = await tb.task(id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [first] = await tb.wakesOf(id, mark)
  assert.ok(first, 'a wake for A and B')
  assertHeading(first, 1)
  assertStepEntry(first, t, 'A', [staffed.A.s])
  assertStepEntry(first, t, 'B')
  await tb.whileTurnHeld(async () => {
    await setWorker(tb, staffed.A.s, { running: true })
    await tb.taskWhen(id, stateIs(staffed.A.s, SESSION_STATE.running), 'A runs')
    assert.equal((await tb.wakesOf(id, mark)).length, 1, 'no wake mid-turn')
  })
  await tb.quiet()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 2, 'the stop wakes as soon as Fishball is idle')
  assertHeading(wakes[1], 1)
  assertStepEntry(wakes[1], await tb.task(id), 'B')
  assertNotNamed(wakes[1], t, 'A')
})
row(world, 'TBPS-ST-03', '(k) owner Stop', '§0 in a three-way stage (A running, B unstaffed, C idle): the owner\'s Stop pauses the board; A\'s session going idle meanwhile wakes nothing; Resume: the next stop wakes all three in one notice (three entries)', async (tb) => {
  const { id, staffed } = await built(tb, 'paused', THREE_SPEC, [PREP, ['A', 'running'], ['C', 'idle']])
  await settled(tb, { id, staffed })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  await setWorker(tb, staffed.A.s, { running: false })
  await tb.taskWhen(id, stateIs(staffed.A.s, SESSION_STATE.idle), 'A idle')
  await tb.quiet()
  assert.deepEqual((await tb.wakesOf(id, mark)).map((n) => n.text), [], 'nothing wakes while paused')
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  const t = await tb.task(id)
  await tb.quiet()
  const resumed = await tb.wakesOf(id, mark)
  assert.equal(resumed.length, 1, 'only the newly idle step wakes on Resume')
  assertStepEntry(resumed[0], t, 'A', [staffed.A.s])
  const stop = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, stop)
  assert.equal(wakes.length, 1, 'one wake at the next stop after Resume: ' + json(wakes.map((n) => n.text)))
  assertHeading(wakes[0], 1)
  assertStepEntry(wakes[0], t, 'A', [staffed.A.s])
  assertStepEntry(wakes[0], t, 'B')
  assertStepEntry(wakes[0], t, 'C', [staffed.C.s])
})

// ---------------------------------------------------------------- §0: the stage advances only when all are finished
/** [label, [step, act, stage after]] — act done / skip; Z stays pending until the stage advances. */
const ADVANCE = Object.freeze([
  ['done, then done', [['A', 'done', STAGE], ['B', 'done', STAGE + 1]]],
  ['(i) done, then skip', [['A', 'done', STAGE], ['B', 'skip', STAGE + 1]]],
  ['skip, then done', [['B', 'skip', STAGE], ['A', 'done', STAGE + 1]]],
  ['skip, then skip', [['A', 'skip', STAGE], ['B', 'skip', STAGE + 1]]],
])
row(world, 'TBPS-ST-04', '(i) stage advance', '§0 on [Prep] → [A ‖ B] → [Z]: ' + ADVANCE.map(([l]) => l).join('; ') + ': after the first finished step the stage holds (the other step in_progress, Z pending); it advances (Z in_progress, v4) in the same commit only when both are done or skipped', async (tb) => {
  await inputs(ADVANCE, async (label, acts) => {
    const { id } = await built(tb, label, SPEC, [PREP])
    for (const [name, act, stage] of acts) {
      await OPS[act](tb, id, name)
      const t = await tb.task(id)
      const other = name === 'A' ? 'B' : 'A'
      const expected = stage === STAGE ? { [name]: act === 'done' ? status.done : status.skipped, [other]: status.inProgress, Z: status.pending } : { Z: status.inProgress }
      assert.deepEqual([t.procedure.stage, Object.fromEntries(Object.keys(expected).map((n) => [n, stepsOf(t)[n].status]))], [stage, expected], name + ' ' + act + ': ' + json(t.procedure))
    }
  })
})
