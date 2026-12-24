/**
 * Watches (docs/design/simple-watch): the countdown, from the requirement alone. When it ends, one check runs in a session of its own and a
 * full interval starts again: at most one check per watch, three on the board, one catch-up after any absence, none while the watch is held;
 * a check nobody wants any more is cancelled and counts no more. World: ./simple-watch/world.mjs, core's runCheck a stand-in; the board's own
 * timer: ./task-lane/world.mjs.
 * Techniques: BVA (deadline, the third and fourth check), state transition, decision table (holds; what cancels a running check).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { heldDeletion } from './ps1-worker/unstarted.mjs'
import { laneWorld } from './task-lane/world.mjs'
import { HOUR, MINUTE, NOTHING, O, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, clone, failed, found, json, watchBoard, watchWorld } from './simple-watch/world.mjs'

const EVERY = 10
const STEP = EVERY * MINUTE
const watched = async (w, project = P.own) => (await w.addWatch(P.default, { everyMinutes: EVERY }, { project })).id
const running = async (w, project) => { const id = await watched(w, project); await w.pass(STEP); assert.equal(w.open().length, 1, 'precondition: its check runs'); return id }
/** The watch without what differs by the clock alone. */
const stateOf = async (w, id) => { const { state, checking, hold, lastCheck, nextCheckAt } = await w.view(id); return { state, checking, hold, lastCheck, nextCheckAt } }

test('SW-CNT-01 the board wakes itself: nothing one millisecond early, one check at the deadline, again after each interval, also one longer than any single timer', async (t) => {
  const w = await laneWorld(t)
  const started = []
  w.core.instance.taskSessions.runCheck = async ({ taskId }) => { started.push([taskId, Date.now()]); return NOTHING }
  await w.reattach()
  const id = await w.add('watched')
  const at = Date.now()
  await w.ok(TOOL.update, { id, watch: { prompt: PROMPT, everyMinutes: EVERY } })
  for (let round = 1; round <= 2; round += 1) {
    await w.advance(STEP - 1)
    assert.equal(started.length, round - 1, 'round ' + round + ', early')
    await w.advance(1)
    assert.deepEqual(started.at(-1), [id, at + round * STEP])
  }
  await w.ok(TOOL.update, { id, watch: { everyMinutes: 180 } })
  for (let quarters = 0; quarters < 11; quarters += 1) await w.advance(15 * MINUTE)
  await w.advance(15 * MINUTE - 1)
  assert.equal(started.length, 2)
  await w.advance(1)
  assert.equal(started.length, 3)
})

test('SW-CNT-02 the next interval counts from the deadline, not from the check\'s end; a round that comes due while the check still runs is skipped', async (t) => {
  const w = await watchWorld(t)
  const id = await running(w)
  const [first] = w.runs
  assert.deepEqual([w.watch(id).dueAt, w.watch(id).running.at, first.taskId], [START + 2 * STEP, START + STEP, id])
  assert.match(w.watch(id).running.id, /^wc_/)
  assert.deepEqual(await stateOf(w, id), { state: STATE.armed, checking: true, hold: undefined, lastCheck: null, nextCheckAt: START + 2 * STEP })
  await w.pass(2 * STEP)
  assert.deepEqual([w.runs.length, first.signal.aborted, w.watch(id).dueAt], [1, false, START + 4 * STEP], 'skipped, and not cancelled')
  await w.pass(MINUTE)
  await first.end(NOTHING)
  assert.deepEqual([w.runs.length, w.watch(id).running, w.watch(id).lastCheck], [1, undefined, { at: Date.now() }])
  await w.pass(9 * MINUTE - 1)
  assert.equal(w.runs.length, 1)
  await w.pass(1)
  assert.equal(w.runs.length, 2)
})
test('SW-CNT-03 after any absence one catch-up, then a full interval from there: the clock slept, or the board was opened again; opened before the deadline it keeps it', async (t) => {
  const w = await watchWorld(t)
  const id = await watched(w)
  await w.pass(37 * STEP + 1234)
  await w.look()
  assert.deepEqual([w.runs.length, w.watch(id).dueAt], [1, Date.now() + STEP])
  await w.runs[0].end(NOTHING)
  w.stopRow()
  const { dueAt } = w.watch(id)
  const soon = await watchBoard(t, { doc: w.doc() })
  assert.deepEqual([soon.runs.length, soon.watch(id).dueAt], [0, dueAt])
  soon.stopRow()
  t.mock.timers.setTime(Date.now() + 5 * 24 * HOUR)
  const later = await watchBoard(t, { doc: soon.doc() })
  await later.look()
  assert.deepEqual([later.runs.length, later.watch(id).dueAt], [1, Date.now() + STEP])
})

test('SW-CNT-04 at most three checks at once on the whole board, the longest overdue first; each of the others starts as a place frees up', async (t) => {
  const w = await watchWorld(t)
  const ids = {}
  // Their countdowns end in the order c, e, a, d, b.
  for (const [name, minutes, project] of [['a', 3, P.own], ['b', 5, P.sib], ['c', 1, P.default], ['d', 4, P.child], ['e', 2, P.own]]) ids[name] = (await w.addWatch(P.default, { everyMinutes: minutes }, { project })).id
  const names = () => w.runs.map(({ taskId }) => Object.keys(ids).find((name) => ids[name] === taskId)).join('')
  const waiting = w.watch(ids.d).dueAt
  await w.pass(HOUR)
  await w.look()
  assert.deepEqual([names(), w.watch(ids.d).dueAt], ['cea', waiting], 'three, and the rest stays overdue')
  await w.runs[1].end(NOTHING)
  assert.equal(names(), 'cead')
  await w.runs[0].end(failed('X'))
  assert.equal(names(), 'ceadb')
  for (const run of w.open()) await run.end(NOTHING)
  assert.equal(names(), 'ceadb', 'each once')
})
test('SW-CNT-05 a cancelled check keeps its place until its session is closed', async (t) => {
  const w = await watchWorld(t)
  const ids = []
  for (let i = 0; i < 4; i += 1) ids.push(await watched(w))
  await w.pass(STEP)
  accepted(await w.steer('pause', w.runs[0].taskId))
  await w.look()
  assert.deepEqual([w.runs[0].signal.aborted, w.runs.length], [true, 3])
  await w.runs[0].end(failed('check-cancelled'))
  assert.equal(w.runs.length, 4)
})
test('SW-CNT-06 checks raise no version: an edit against the version read before them still fits', async (t) => {
  const w = await watchWorld(t)
  accepted(await w.change(T1.own, { watch: { prompt: PROMPT, everyMinutes: 1 } }))
  const { version, updatedAt } = w.task(T1.own)
  for (const outcome of [NOTHING, failed('X'), { ...NOTHING, note: 'x' }]) await w.round(T1.own, outcome)
  await w.pass(MINUTE)
  assert.deepEqual([w.runs.length, w.task(T1.own).version, w.task(T1.own).updatedAt], [4, version, updatedAt])
  accepted(await w.change(T1.own, { note: 'fbtest', expectedVersion: version }))
  assert.equal(w.runs[3].signal.aborted, false, 'nor does an edit of something else stop a check')
})

// ------------------------------------------------------------------------------------------------------- holds and cancels

const onTask = (id, manager) => async (w) => { accepted(await w.change(id, { watch: { prompt: PROMPT, everyMinutes: EVERY } }, manager)); return id }
const resume = (w) => w.ownerPost(ROUTE.settings, { resume: true })
/** why: the hold the card names, the watch, how it begins and how it ends. */
const HOLDS = Object.freeze({
  'the owner stopped main': { hold: 'board-paused', make: watched, on: (w) => w.projectTurn(P.default, O.stopped), off: resume },
  'the owner stopped the task': { hold: 'stopped', make: onTask(T1.own, P.own), on: (w, id) => w.taskTurn(id, O.stopped), off: (w, id) => w.ownerSays(id) },
  'its manager stopped the task': { hold: 'stopped', make: onTask(T1.own, P.own), on: (w, id) => w.act(P.own, 'stop', { taskId: id }), off: (w, id) => w.act(P.own, 'resume', { taskId: id }) },
  'its Project is archived': { hold: 'archived', make: watched, on: (w) => w.archiveProject(P.own), off: (w) => w.state.archivedProjects.delete(P.own) },
  'its Project is being deleted': { hold: undefined, make: (w) => watched(w, P.sib), on: async (w) => { w.deletion = await heldDeletion(w, P.sib) }, off: (w) => w.deletion.fail() },
})
for (const [why, { hold, make, on, off }] of Object.entries(HOLDS)) for (const during of [false, true]) {
  test('SW-CNT-07 ' + why + (during ? ' while its check runs: that is cancelled, its answer ignored, and' : ': nothing is checked,') + ' the deadline waits and the card says ' + (hold ?? 'nothing of it') + '; when that is over, one check', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    if (during) await w.pass(STEP)
    const before = w.runs.length
    assert.equal(before, during ? 1 : 0, 'precondition')
    await on(w, id)
    await w.look()
    if (during) {
      assert.equal(w.runs[0].signal.aborted, true, 'cancelled')
      await w.runs[0].end(found('too late'))
    }
    const { dueAt } = w.watch(id)
    for (let i = 0; i < 3; i += 1) await w.pass(STEP)
    assert.deepEqual([w.runs.length, w.watch(id).dueAt], [before, dueAt])
    if (hold !== undefined) assert.deepEqual(await stateOf(w, id), { state: STATE.armed, checking: undefined, hold, lastCheck: null, nextCheckAt: undefined })
    await off(w, id)
    await w.settle(12)
    await w.look()
    assert.deepEqual([w.runs.length, w.watch(id).dueAt, w.finds(id)], [before + 1, Date.now() + STEP, []])
    await w.runs.at(-1).end(NOTHING)
    assert.deepEqual(await stateOf(w, id), { state: STATE.armed, checking: undefined, hold: undefined, lastCheck: { at: Date.now() }, nextCheckAt: Date.now() + STEP })
  })
}

const restore = async (w, id) => { w.state.archivedProjects.delete(id); await w.look() }
const PARENTS = Object.freeze({ 'the Project above its own': P.own, 'the one above that': P.root })
for (const [which, parent] of Object.entries(PARENTS)) for (const during of [false, true]) {
  test('SW-CNT-07 ' + which + ' is archived' + (during ? ' while its check runs' : '') + ', its own is not: that holds nothing, checks go on' + (during ? ' and the running one counts' : '') + ', the card names no hold', async (t) => {
    const w = await watchWorld(t)
    const id = await watched(w, P.child)
    if (during) await w.pass(STEP)
    w.archiveProject(parent)
    await w.look()
    if (during) {
      assert.deepEqual([w.runs[0].signal.aborted, await stateOf(w, id)], [false, { state: STATE.armed, checking: true, hold: undefined, lastCheck: null, nextCheckAt: START + 2 * STEP }])
      await w.runs[0].end(NOTHING)
    }
    assert.deepEqual(await stateOf(w, id), { state: STATE.armed, checking: undefined, hold: undefined, lastCheck: during ? { at: Date.now() } : null, nextCheckAt: Date.now() + STEP })
    for (let i = 0; i < 2; i += 1) await w.round(id)
    assert.deepEqual([w.runs.length, w.runs.some(({ signal }) => signal.aborted)], [during ? 3 : 2, false])
  })
}
test('SW-CNT-07 its Project and the one above are archived: restoring only the one above leaves it held; restoring only its own brings one catch-up check, then the interval again', async (t) => {
  const w = await watchWorld(t)
  const id = await watched(w, P.child)
  const both = () => { for (const project of [P.child, P.own]) w.archiveProject(project) }
  const held = async (label) => {
    const { length } = w.runs
    for (let i = 0; i < 3; i += 1) await w.pass(STEP)
    assert.deepEqual([w.runs.length, (await stateOf(w, id)).hold], [length, 'archived'], label)
  }
  both()
  await held('both archived')
  await restore(w, P.own)
  await held('only the one above restored')
  both()
  await restore(w, P.child)
  assert.deepEqual([w.runs.length, w.watch(id).dueAt], [1, Date.now() + STEP], 'one catch-up')
  await w.runs[0].end(NOTHING)
  assert.deepEqual(await stateOf(w, id), { state: STATE.armed, checking: undefined, hold: undefined, lastCheck: { at: Date.now() }, nextCheckAt: Date.now() + STEP })
  await w.pass(STEP - 1)
  assert.equal(w.runs.length, 1)
  await w.pass(1)
  assert.equal(w.runs.length, 2)
})

/** What ends a check at once: the change, and the state the watch is left in (undefined: it has none any more). */
const CANCELS = Object.freeze({
  'the watch is paused': [watched, (w, id) => w.steer('pause', id), STATE.paused],
  'the owner pauses it': [watched, (w, id) => w.ownerPost(ROUTE.pause, { taskId: id, expectedVersion: w.task(id).version }), STATE.paused],
  'it is paused and resumed': [watched, async (w, id) => { accepted(await w.steer('pause', id)); return w.steer('resume', id) }, STATE.armed],
  'its prompt changes': [watched, (w, id) => w.change(id, { watch: { prompt: 'x' } }), STATE.armed],
  'its interval changes': [watched, (w, id) => w.change(id, { watch: { everyMinutes: 99 } }), STATE.armed],
  'the task is dropped': [watched, (w, id) => w.change(id, { status: S.dropped }), STATE.paused],
  'the task moves': [watched, (w, id) => w.change(id, { project_id: P.sib }), STATE.paused],
  'the work is done': [onTask(T1.own, P.own), (w, id) => w.change(id, { status: S.done }), STATE.paused],
  'the work task\'s watch is ended': [onTask(T1.own, P.own), (w, id) => w.change(id, { watch: null }), undefined],
})
for (const [what, [make, change, state]] of Object.entries(CANCELS)) {
  test('SW-CNT-08 a check runs when ' + what + ': it is cancelled at once and whatever it answers is ignored', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    await w.pass(STEP)
    accepted(await change(w, id))
    await w.settle()
    assert.equal(w.runs[0].signal.aborted, true)
    await w.runs[0].end(found('too late', { note: 'too late' }))
    const { state: left, running, lastCheck, found: report, note } = w.watch(id) ?? {}
    assert.deepEqual([left, running, lastCheck, report, note, w.finds(id)], [state, undefined, undefined, undefined, undefined, []])
    await w.pass(STEP)
    assert.equal(w.runs.length, state === STATE.armed && w.watch(id).everyMinutes === EVERY ? 2 : 1)
  })
}
test('SW-CNT-09 a move pauses a running watch, into any Project; a paused or found one stays as it is, and its new manager resumes it', async (t) => {
  const w = await watchWorld(t)
  const [armed, paused, done] = [await watched(w), await watched(w), await watched(w)]
  accepted(await w.steer('pause', paused))
  await w.pass(STEP)
  await w.runsOf(done)[0].end(found('x'))
  await w.runsOf(armed)[0].end(NOTHING)
  for (const [id, to] of [[armed, P.sib], [paused, P.default], [done, P.child]]) accepted(await w.change(id, { project_id: to }))
  assert.deepEqual([armed, paused, done].map((id) => [w.watch(id).state, w.watch(id).dueAt]), [[STATE.paused, undefined], [STATE.paused, undefined], [STATE.fired, undefined]])
  accepted(await w.steer('resume', armed, P.sib))
  await w.pass(STEP)
  assert.equal(w.runsOf(armed).length, 2)
})

// ------------------------------------------------------------------------------------------------------- restarts and older cores

test('SW-CNT-10 a check a former process left running is cleared when the board is opened, without a word on how it went; the next comes on time', async (t) => {
  const w = await watchWorld(t)
  const id = await running(w)
  const doc = clone(w.doc())
  assert.ok(doc.tasks.find((task) => task.id === id).watch.running, 'precondition')
  w.stopRow()
  const later = await watchBoard(t, { doc })
  assert.deepEqual([later.watch(id).running, later.runs.length], [undefined, 0])
  assert.deepEqual(await stateOf(later, id), { state: STATE.armed, checking: undefined, hold: undefined, lastCheck: null, nextCheckAt: START + 2 * STEP })
  await later.pass(STEP)
  assert.equal(later.runs.length, 1)
})
test('SW-CNT-11 core goes away and comes back while a check runs: it is cancelled, cannot answer any more, and the watch goes on', async (t) => {
  const w = await watchWorld(t)
  const id = await running(w)
  await w.leave()
  assert.equal(w.runs[0].signal.aborted, true)
  await w.comeBack()
  await w.runs[0].end(found('too late'))
  assert.deepEqual([w.watch(id).state, w.watch(id).running, w.finds(id)], [STATE.armed, undefined, []])
  await w.pass(STEP)
  assert.equal(w.runs.length, 2)
})
test('SW-CNT-12 a core without checks: each round shows as failed (unavailable) and is not repeated before its time', async (t) => {
  const w = await watchWorld(t, { without: true })
  const id = await watched(w)
  await w.pass(STEP)
  const { lastCheck, state, nextCheckAt } = await w.view(id)
  assert.match(lastCheck.code, /unavailable/)
  assert.deepEqual([lastCheck.at, lastCheck.failed, state, nextCheckAt, w.managerLane(P.own, id).filter((r) => r.wake).length], [Date.now(), true, STATE.armed, Date.now() + STEP, 0], json(lastCheck))
  await w.pass(MINUTE)
  assert.equal((await w.view(id)).lastCheck.at, lastCheck.at)
})
