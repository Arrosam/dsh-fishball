// What was part of a turn that ended in an error is dropped for good (owner, 2026-12-24), board side, written from that rule alone:
// core settles it with view.settle(record, 'dismissed', true), and the board never sends it again; without the third argument (an
// owner's Stop, a withdrawal) it is sent again as before, three times at most. World: ./ps1-worker/world.mjs (w.drop).
// Techniques: decision table (what the fact is x failed, false, absent), BVA (three redeliveries), state transition (over restarts).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { CODE, failsWith, givesUp } from './ps1-worker/failures.mjs'
import { X, unstarted } from './ps1-worker/unstarted.mjs'
import { P, T1, W1, accepted, clone, fixture, json, next, until, withWords, workerReturns, world } from './ps1-worker/world.mjs'

const A = W1.action
const O = W1.outcome
const REDELIVERIES = 3
const WORKER = 'session-fbtest-dropped-worker'
const LED = [T1.own, T1.own2, T1.sib, T1.child, T1.def]
const led = (t) => world(t, { doc: fixture({ led: LED }) })
const shown = (w, r) => (r.text ?? w.io.view().present(r, [r]).map((part) => part.text ?? '').join('\n')) || r.summary

/** Each case puts one fact on a lane; answers {on, words, turn, task}: its lane, what names it, a turn of its reader. */
const TASK_LANE = Object.freeze({
  'its manager\'s message': async (w) => { const text = next('message'); accepted(await w.act(P.own, A.message, { taskId: T1.own, text })); return text },
  'an added requirement': async (w) => { const text = next('requirement'); accepted(await w.manage(P.own, TB2A.tool.append, { id: T1.own, text })); return text },
  'the answer to its request': async (w) => {
    const { id } = await w.ask(T1.own)
    const text = next('answer')
    accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text }))
    return text
  },
})
const MANAGER_LANE = Object.freeze({
  'a task\'s give-up': [P.own, async (w) => (await givesUp(w, T1.own)).reason],
  'a task\'s abnormal end': [P.own, async (w) => { await failsWith(w, CODE); return CODE }],
  'a Default task\'s give-up': [P.default, async (w) => (await givesUp(w, T1.def)).reason],
  'the notice that a Project must be started': [P.default, async (w) => { await until(() => w.io.project.some((r) => r.wake && shown(w, r).includes(X)), 'told'); return X }, (t) => world(t, { doc: unstarted(TB2A.session.status.startFailed) })],
})
const onTask = (w, words) => w.laneOf(T1.own).filter((r) => r.wake && shown(w, r).includes(words))
const onManager = (w, manager, words) => w.io.project.filter((r) => r.wake && r.delivery.projectId === manager && shown(w, r).includes(words))
const waiting = (records) => records.filter((r) => r.handed === null)
/** The record waiting now, dropped again and again as a turn after a turn takes it; answers how often it was given. */
async function dropped(w, find, how, again) {
  let given = 0
  for (let i = 0; i < REDELIVERIES + 4; i += 1) {
    const now = waiting(find(w)).filter((r) => w.io.view().isCurrent(r))
    given += now.length
    await w.drop(now, how)
    await again(w)
  }
  return given
}
const CASES = [
  ...Object.entries(TASK_LANE).map(([label, make]) => [label, led, make, (w, words) => onTask(w, words), (w) => w.taskTurn(T1.def), (w) => w.taskTurn(T1.own)]),
  ...Object.entries(MANAGER_LANE).map(([label, [manager, make, boot = led]]) => [label, boot, make, (w, words) => onManager(w, manager, words), (w) => w.taskTurn(T1.sib), (w) => w.projectTurn(manager)]),
]
for (const [label, boot, make, find, stirs, reads] of CASES) {
  test('DROP-1 ' + label + ' was part of a turn that ended in an error: it is never sent again, not at later turns nor after a restart', async (t) => {
    const w = await boot(t)
    const words = await make(w)
    const [record] = waiting(find(w, words))
    assert.ok(record, 'precondition: it waits')
    await w.drop([record], { failed: true })
    await stirs(w)
    assert.deepEqual(waiting(find(w, words)).map((r) => r.key), [])
    for (let i = 0; i < 3; i += 1) assert.deepEqual(withWords((await reads(w)).filter((r) => r.wake), words), [])
    const later = await world(t, { doc: clone(w.doc()) })
    await stirs(later)
    for (let i = 0; i < 3; i += 1) assert.deepEqual(withWords((await reads(later)).filter((r) => r.wake), words), [], 'after a restart')
  })

  test('DROP-6 ' + label + ' was part of a failed turn, but the board could not write when core said so: after the restart core says it again, and it is never sent again', async (t) => {
    const w = await boot(t)
    const words = await make(w)
    const [record] = waiting(find(w, words))
    assert.ok(record, 'precondition: it waits')
    w.domain.global.set = async () => { throw new Error('fbtest disk full') }
    await assert.rejects(w.drop([record], { failed: true }), 'the board says that it could not take it')
    const later = await world(t, { doc: clone(w.doc()) })
    // Core still knows this key as settled: what the board publishes of it again at its start is delivered to nobody.
    const same = find(later, words).filter((r) => r.key === record.key)
    await later.drop(same.length > 0 ? same : [clone(record)], { failed: true })
    await stirs(later)
    for (let i = 0; i < 3; i += 1) assert.deepEqual(withWords((await reads(later)).filter((r) => r.wake), words), [])
  })

  test('DROP-2 ' + label + ' was taken by a turn that was stopped before it was read, not failed: sent again, ' + REDELIVERIES + ' times at most', async (t) => {
    const w = await boot(t)
    const words = await make(w)
    assert.equal(await dropped(w, (at) => find(at, words), {}, stirs), 1 + REDELIVERIES)
  })
}

test('DROP-3 a task\'s request to its manager that was part of a failed turn counts as told once: two tellings are left; one of a stopped turn does not count', async (t) => {
  for (const [failed, left] of [[true, W1.limit.tells - 1], [false, W1.limit.tells]]) {
    const w = await led(t)
    const { id, question } = await w.ask(T1.own)
    const [record] = waiting(onManager(w, P.own, question))
    assert.ok(record, 'precondition')
    await w.drop([record], { failed })
    const got = []
    for (let i = 0; i < W1.limit.tells + 3; i += 1) got.push(...withWords(await w.projectTurn(P.own), question))
    assert.equal(got.length, left, 'failed ' + failed)
    assert.equal(w.exchanges(T1.own).find((x) => x.id === id).state, W1.state.open, 'it can still be answered')
    accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text: next('late answer') }))
  }
})

for (const failed of [true, false]) {
  test('DROP-4 a worker\'s report its old manager had taken when the task moved, in a turn that ' + (failed ? 'then failed: the new manager is not told' : 'was then stopped: the new manager reads it once'), async (t) => {
    const w = await world(t, { doc: fixture() })
    await w.worker(T1.own, WORKER, 'idle')
    const text = next('worker report')
    await workerReturns(w, WORKER, { outcome: 'completed', finalMessage: { text, truncated: false } })
    const [record] = w.managerLane(P.own).filter((r) => r.handed === null && json(r).includes(text))
    assert.ok(record, 'precondition: it waits for the old manager')
    record.handed = 'taken'
    accepted(await w.manage(P.own, W1.update, { id: T1.own, project_id: P.sib }), 'move')
    await w.drop([record], { failed })
    const got = async (manager) => withWords([...await w.projectTurn(manager), ...await w.projectTurn(manager)].filter((r) => !r.wake), text).length
    assert.deepEqual([await got(P.sib), await got(P.own)], [failed ? 0 : 1, 0])
  })
}

test('DROP-5 a reminder that was part of a failed turn is over: it does not count, and the next completed turn may remind again', async (t) => {
  const w = await led(t)
  const [first] = w.deliverable(w.io.task, (r) => r.delivery.taskId === T1.own && r.wake)
  assert.ok(first, 'precondition: a reminder waits')
  await w.drop([first], { failed: true })
  await w.taskTurn(T1.own, O.interrupted, undefined, { errorCode: CODE })
  assert.deepEqual(waiting(w.laneOf(T1.own).filter((r) => r.wake)).map((r) => r.key), [], 'nothing by itself')
  await w.taskTurn(T1.own)
  const after = waiting(w.laneOf(T1.own).filter((r) => r.wake))
  assert.equal(after.length, 1)
  assert.notEqual(after[0].key, first.key)
  let given = 0
  for (let i = 0; i < 8; i += 1) given += (await w.taskTurn(T1.own)).filter((r) => r.wake).length
  assert.equal(given, 3, 'three that count')
})
