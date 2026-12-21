// PROJECT_WORK, the board port's Project scope (owner, 2026-12-21; core's contracts TaskStartArgs.projectId,
// TaskWorkTarget.projectId): the task port core holds answers check({taskId, stepId?, projectId?}), attach({..., projectId?})
// and workSession({..., projectId?}). Requirement restated: when projectId is given the task must be a direct task of
// exactly that Project, re-read inside the check, the attach write and the binding read, else {ok: false, code:
// 'task-not-in-project', field: 'taskId'} and nothing is written; a projectId given but blank or not a string is
// invalid-input on field projectId; an absent projectId behaves exactly as before. Written by the test subagent from the
// requirement only. Level: the real board row (index.js) over tb2a/world.mjs's fake core, through the very port the row
// registers with core (fishballInstance.taskPort.register).
// Techniques: decision table (projectId given/absent x the task's Project: own direct, child, sibling, Default, unknown),
// EP/BVA over projectId ('' / whitespace / non-strings), state transition (a task moved between the check and the
// attach; a worker's task moved after its attach).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, indexWorld, json, makeDoc, pid, projectRecord, taskRecord, tid } from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const NOT_IN_PROJECT = Object.freeze({ ok: false, code: C.taskNotInProject, field: 'taskId' })
const ROOT = pid(1)
const OWN = pid(2)
const SIB = pid(3)
const CHILD = pid(4)
const TASK = Object.freeze({ own: tid(1), own2: tid(2), child: tid(4), sib: tid(5), def: tid(6), unknown: tid(999) })
const TARGET = Object.freeze({ targetId: 'tgt-fbtest-pw-port', endpointEpoch: 'epoch-fbtest-pw-port', name: 'fbtest target' })
let sessions = 0
const newSession = () => 'session-fbtest-pw-port-' + ++sessions

function fixtureDoc() {
  return makeDoc({
    projects: [
      projectRecord({ id: ROOT, name: 'fbtest PW Root' }),
      projectRecord({ id: OWN, name: 'fbtest PW Own', parent: ROOT }),
      projectRecord({ id: SIB, name: 'fbtest PW Sibling', parent: ROOT }),
      projectRecord({ id: CHILD, name: 'fbtest PW Child', parent: OWN }),
    ],
    tasks: [
      taskRecord({ id: TASK.own, projectId: OWN }), taskRecord({ id: TASK.own2, projectId: OWN }),
      taskRecord({ id: TASK.child, projectId: CHILD }), taskRecord({ id: TASK.sib, projectId: SIB }),
      taskRecord({ id: TASK.def, projectId: TB2A.defaultProjectId }),
    ],
  })
}

async function world(t) {
  const w = await indexWorld(t, { doc: fixtureDoc(), targets: [TARGET] })
  W.current = w
  const port = w.state.registeredPorts.at(-1)
  assert.equal(typeof port?.check, 'function', 'harness: the board registered its task port')
  return { w, port }
}
const snapshot = (w) => ({ doc: json(w.doc()), revision: w.revision(), writes: w.writes().length })
/** `work` resolves without any board write. */
async function writesNothing(w, work, label) {
  const before = snapshot(w)
  const out = await work()
  const after = w.doc()
  const changed = Object.keys(after).filter((key) => json(after[key]) !== json(JSON.parse(before.doc)[key]))
  assert.deepEqual(changed, [], label + ': board changed: ' + json(out))
  assert.equal(w.writes().length, before.writes, label + ': a write happened: ' + json(out))
  return out
}
/** A started worker as core attaches it: the target lists it as managed (the attach rule), then these are its arguments. */
const attachArgs = (taskId, more = {}) => {
  const sessionId = newSession()
  W.current.listSession(TARGET.targetId, { sessionId, title: 'fbtest worker', running: false, runningSubagents: 0, pendingInteraction: false })
  return { taskId, targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, sessionId, ...more }
}
const W = { current: null }
/** Waits until the board has had no write for a short harness spell. */
async function settled(w, quietMs = 50) {
  let count = -1
  while (count !== w.writes().length) { count = w.writes().length; await new Promise((resolve) => setTimeout(resolve, quietMs)) }
}
const activeBindings = (w) => (w.doc().bindings ?? []).filter((b) => b.endedAt === null || b.endedAt === undefined)
const refusalOf = (out) => ({ ok: out?.ok, code: out?.code, field: out?.field })

/** The decision table: projectId x the task's Project -> ok or task-not-in-project. Absent projectId is the old, unscoped rule. */
const ROWS = Object.freeze([
  ['own direct task', TASK.own, OWN, true],
  ['sub-Project task', TASK.child, OWN, false],
  ['sibling Project task', TASK.sib, OWN, false],
  ['Default task', TASK.def, OWN, false],
  ['own task, another Project named', TASK.own, SIB, false],
  ['own task, its sub-Project named', TASK.own, CHILD, false],
  ['own task, an unknown Project named', TASK.own, pid(998), false],
  ['sibling task, its own Project named', TASK.sib, SIB, true],
])

test('TB2A-PORT-SCOPE-DT-01 check: with projectId only a direct task of exactly that Project passes, else task-not-in-project (field taskId); without projectId every open task passes as before; the check never writes', async (t) => {
  const { w, port } = await world(t)
  for (const [label, taskId, projectId, ok] of ROWS) {
    const out = await writesNothing(w, () => port.check({ taskId, projectId }), label)
    if (ok) assert.deepEqual(out, { ok: true }, label)
    else assert.deepEqual(refusalOf(out), NOT_IN_PROJECT, label + ': ' + json(out))
  }
  for (const taskId of [TASK.own, TASK.child, TASK.sib, TASK.def]) {
    assert.deepEqual(await writesNothing(w, () => port.check({ taskId }), 'absent ' + taskId), { ok: true }, 'absent projectId is unscoped: ' + taskId)
  }
})

test('TB2A-PORT-SCOPE-DT-02 attach: with projectId only a direct task of exactly that Project is bound (projectId never stored as a task change); otherwise task-not-in-project with no binding written; without projectId any open task binds as before', async (t) => {
  const { w, port } = await world(t)
  for (const [label, taskId, projectId, ok] of ROWS) {
    const args = attachArgs(taskId, { projectId })
    if (ok) {
      const before = activeBindings(w).length
      const out = await port.attach(args)
      assert.equal(out?.ok, true, label + ': ' + json(out))
      const bound = activeBindings(w).filter((b) => b.sessionId === args.sessionId)
      assert.deepEqual(bound.map((b) => [b.taskId, b.targetId, b.endpointEpoch]), [[taskId, TARGET.targetId, TARGET.endpointEpoch]], label)
      assert.equal(activeBindings(w).length, before + 1, label + ': one binding')
      assert.equal(w.doc().tasks.find((x) => x.id === taskId).project_id, projectId, label + ': the task stays in its Project')
    } else {
      const out = await writesNothing(w, () => port.attach(args), label)
      assert.deepEqual(refusalOf(out), NOT_IN_PROJECT, label + ': ' + json(out))
    }
  }
  const out = await port.attach(attachArgs(TASK.def))
  assert.equal(out?.ok, true, 'absent projectId: Default task binds as before: ' + json(out))
})

test('TB2A-PORT-SCOPE-DT-03 workSession: an own worker is admitted with its own Project named or none; another Project named is task-not-in-project; another task\'s worker stays WORK_SESSION_NOT_BOUND; the read never writes', async (t) => {
  const { w, port } = await world(t)
  const own = attachArgs(TASK.own)
  assert.equal((await port.attach(own))?.ok, true, 'precondition: own worker')
  const sib = attachArgs(TASK.sib)
  assert.equal((await port.attach(sib))?.ok, true, 'precondition: sibling worker')
  const ask = (worker, taskId, projectId) => writesNothing(w, () => port.workSession({ taskId, targetId: worker.targetId, endpointEpoch: worker.endpointEpoch, sessionId: worker.sessionId, ...(projectId === undefined ? {} : { projectId }) }), taskId + '/' + projectId)
  for (const projectId of [undefined, OWN]) assert.equal((await ask(own, TASK.own, projectId))?.ok, true, 'own worker, projectId ' + projectId)
  for (const projectId of [SIB, CHILD, pid(998)]) assert.deepEqual(refusalOf(await ask(own, TASK.own, projectId)), NOT_IN_PROJECT, 'own worker, another Project ' + projectId)
  assert.deepEqual(refusalOf(await ask(sib, TASK.sib, OWN)), NOT_IN_PROJECT, 'a sibling task named under the own Project')
  const foreign = await ask(sib, TASK.own, OWN)
  assert.equal(foreign?.ok, false, 'another task\'s worker through an own task: ' + json(foreign))
  assert.equal(foreign.code, 'WORK_SESSION_NOT_BOUND', json(foreign))
})

test('TB2A-PORT-SCOPE-EP-01 projectId given but blank or not a string: invalid-input on field projectId from check, attach and workSession, nothing written; undefined is absent', async (t) => {
  const { w, port } = await world(t)
  const worker = attachArgs(TASK.own)
  assert.equal((await port.attach(worker))?.ok, true, 'precondition')
  const bad = [['empty', ''], ['space', ' '], ['whitespace', ' \t\n'], ['null', null], ['number', 42], ['boolean', true], ['object', {}], ['array', [OWN]]]
  for (const [label, projectId] of bad) {
    const calls = [
      ['check', () => port.check({ taskId: TASK.own, projectId })],
      ['attach', () => port.attach(attachArgs(TASK.own, { projectId }))],
      ['workSession', () => port.workSession({ taskId: TASK.own, targetId: worker.targetId, endpointEpoch: worker.endpointEpoch, sessionId: worker.sessionId, projectId })],
    ]
    for (const [method, call] of calls) {
      const out = await writesNothing(w, call, method + ' ' + label)
      assert.deepEqual(refusalOf(out), { ok: false, code: C.invalidInput, field: 'projectId' }, method + ' ' + label + ': ' + json(out))
    }
  }
  assert.deepEqual(await port.check({ taskId: TASK.own, projectId: undefined }), { ok: true }, 'undefined is absent')
})

test('TB2A-PORT-SCOPE-ST-01 moves: a check passes, the task moves to a sibling Project, the attach with the old projectId is refused with no binding; a bound worker\'s task moved away is refused for the old Project and admitted for the new one', async (t) => {
  const { w, port } = await world(t)
  assert.deepEqual(await port.check({ taskId: TASK.own2, projectId: OWN }), { ok: true }, 'checked while own')
  const worker = attachArgs(TASK.own)
  assert.equal((await port.attach({ ...worker, projectId: OWN }))?.ok, true, 'own worker attached with projectId')
  const info = await w.projectInfo(OWN)
  for (const id of [TASK.own2, TASK.own]) {
    const moved = await w.callProject(info, T.update, { id, project_id: SIB }, { callId: 'call-pw-port-move-' + id })
    assert.equal(moved?.ok, true, 'precondition: move ' + id + ': ' + json(moved))
  }
  // The move's own follow-up writes (manager notices, the board's derived facts) settle before the next observation.
  await settled(w)
  const late = await writesNothing(w, () => port.attach(attachArgs(TASK.own2, { projectId: OWN })), 'attach after the move')
  assert.deepEqual(refusalOf(late), NOT_IN_PROJECT, json(late))
  const read = (projectId) => writesNothing(w, () => port.workSession({ taskId: TASK.own, targetId: worker.targetId, endpointEpoch: worker.endpointEpoch, sessionId: worker.sessionId, projectId }), 'read ' + projectId)
  assert.deepEqual(refusalOf(await read(OWN)), NOT_IN_PROJECT, 'the old Project no longer reaches the worker')
  assert.equal((await read(SIB))?.ok, true, 'the worker binding moved with its task')
})