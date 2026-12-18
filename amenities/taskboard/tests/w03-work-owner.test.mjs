// W03 (工作事件按绑定往返; DESIGN §41.1), the task board's half R1: service.taskPort.workOwner({targetId, endpointEpoch,
// sessionId}) answers which task owns the worker `sessionId` on exactly `targetId`'s endpoint epoch `endpointEpoch`, so core
// can route the worker's connector events to that task. Written from the requirement only (black box; src/ was not read).
// Requirement (the lead's contract, R1), restated:
// - a synchronous method (it answers a value, never a promise) of the port the board registers;
// - {taskId, stepId, bindingId} (exactly these, stepId a string or null) of the ONE active work binding of that worker on
//   exactly that target epoch;
// - null for: no binding, an ended or detached binding, another target, another epoch, malformed or non-object arguments;
// - reads only: no board write, no version change.
// Techniques: decision table (bound? x active? x target x epoch x session), state transitions (attached -> detached ->
// attached again, on another step), EP over argument shapes (non-object, missing field, non-string field), BVA on the
// strings (empty, padded, case). Level: integration, the board's real service and store (v4-support.mjs v4World: one
// connected fake target, in-memory storage), the binding made as core makes it after a start (port.attach).
import assert from 'node:assert/strict'
import test from 'node:test'
import { PROCEDURE, STATUS, json, stepNamed, v4World } from './v4-support.mjs'

/** Test data: another target and epoch, a session id no binding holds, v4World's one target's endpoint epoch. */
const OTHER = Object.freeze({ target: 't-fbtestw03otheraaaa', epoch: 'e-fbtestw03otheraaaa', session: 'session-fbtest-w03-nobody' })
const EPOCH = 'e-fbtestv4aaaaaaaaaa'
let sessions = 0
const newSession = () => 'session-fbtest-w03-' + ++sessions

const port = (w) => w.service.taskPort
const targetOf = (w) => ({ targetId: w.service.view().targets[0].targetId, endpointEpoch: EPOCH })
async function attachWorker(w, taskId, { stepId, sessionId = newSession() } = {}) {
  const args = { taskId, ...(stepId === undefined ? {} : { stepId }), ...targetOf(w), sessionId }
  const out = await port(w).attach(args)
  assert.equal(out?.ok, true, 'precondition: attach ' + json(args) + ': ' + json(out))
  await w.tick()
  return { ...args, bindingId: out.bindingId }
}
const where = (worker, more = {}) => ({ targetId: worker.targetId, endpointEpoch: worker.endpointEpoch, sessionId: worker.sessionId, ...more })
const owner = (worker, taskId, stepId = null) => ({ taskId, stepId, bindingId: worker.bindingId })
/** workOwner(args): synchronous (not a thenable), and the board document and commits unchanged by it. */
async function ask(w, args) {
  await w.tick()
  const before = w.doc()
  const commits = w.commits.length
  assert.equal(typeof port(w).workOwner, 'function', 'the port offers workOwner')
  const out = port(w).workOwner(args)
  assert.equal(typeof out?.then, 'undefined', 'answered synchronously, not a promise: ' + json(args))
  await w.tick()
  assert.equal(w.doc(), before, 'the board document was replaced: ' + json(args))
  assert.equal(w.commits.length, commits, 'a commit happened: ' + json(args))
  return out
}

async function seeded(t) {
  const w = await v4World(t)
  const A = await w.addOne('fbtest w03 A')
  const B = await w.addOne('fbtest w03 B')
  const P = await w.addOne('fbtest w03 P', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })
  const stepA = stepNamed(w.task(P), 'A').id
  const a = await attachWorker(w, A)
  const b = await attachWorker(w, B)
  const p = await attachWorker(w, P, { stepId: stepA })
  const gone = await attachWorker(w, A)
  await w.service.detach({ taskId: A, bindingId: gone.bindingId })
  await w.tick()
  assert.ok(w.doc().bindings.find((x) => x.bindingId === gone.bindingId)?.endedAt, 'precondition: the detached binding ended')
  return { w, A, B, P, stepA, a, b, p, gone }
}

test('W03-TB-R1-DT-01 decision table: the active binding on exactly that target epoch -> {taskId, stepId, bindingId} of its task (step or null); no binding, detached, another target, another epoch, another session -> null; each read only and synchronous', async (t) => {
  const s = await seeded(t)
  const { w, a, b, p, gone } = s
  const ROWS = [
    ['A\'s active worker', where(a), owner(a, s.A)],
    ['B\'s active worker', where(b), owner(b, s.B)],
    ['P\'s worker on step A', where(p), owner(p, s.P, s.stepA)],
    ['A\'s detached worker', where(gone), null],
    ['an unknown session', where(a, { sessionId: OTHER.session }), null],
    ['A\'s worker on another target', where(a, { targetId: OTHER.target }), null],
    ['A\'s worker on another epoch', where(a, { endpointEpoch: OTHER.epoch }), null],
    ['A\'s worker, target and epoch both other', where(a, { targetId: OTHER.target, endpointEpoch: OTHER.epoch }), null],
    ['A\'s worker, epoch padded', where(a, { endpointEpoch: ' ' + a.endpointEpoch }), null],
    ['A\'s worker, epoch upper case', where(a, { endpointEpoch: a.endpointEpoch.toUpperCase() }), null],
    ['A\'s worker, session id upper case', where(a, { sessionId: a.sessionId.toUpperCase() }), null],
    ['A\'s worker, session id one character short', where(a, { sessionId: a.sessionId.slice(0, -1) }), null],
  ]
  for (const [label, args, expected] of ROWS) assert.deepEqual(await ask(w, args), expected, label + ': ' + json(args))
  // The answer is exactly the three named members (no step selector, card or binding internals).
  assert.deepEqual(Object.keys(await ask(w, where(p))).sort(), ['bindingId', 'stepId', 'taskId'])
})

test('W03-TB-R1-ST-01 a worker over time: attached to A -> A; detached -> null; attached to B -> B with the new binding; detached again -> null; attached to P on a step -> P and that step', async (t) => {
  const w = await v4World(t)
  const A = await w.addOne('fbtest w03 st A')
  const B = await w.addOne('fbtest w03 st B')
  const P = await w.addOne('fbtest w03 st P', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })
  const stepB = stepNamed(w.task(P), 'B').id
  const first = await attachWorker(w, A)
  assert.deepEqual(await ask(w, where(first)), owner(first, A), 'attached to A')
  await w.service.detach({ taskId: A, bindingId: first.bindingId })
  assert.equal(await ask(w, where(first)), null, 'detached')
  const second = await attachWorker(w, B, { sessionId: first.sessionId })
  assert.notEqual(second.bindingId, first.bindingId)
  assert.deepEqual(await ask(w, where(first)), owner(second, B), 'attached to B: B\'s new binding')
  await w.service.detach({ taskId: B, bindingId: second.bindingId })
  assert.equal(await ask(w, where(first)), null, 'detached again')
  const third = await attachWorker(w, P, { sessionId: first.sessionId, stepId: stepB })
  assert.deepEqual(await ask(w, where(first)), owner(third, P, stepB), 'attached to P on step B')
})

test('W03-TB-R1-EP-01 malformed arguments -> null, never a throw or a promise: not an object (absent, null, string, number, boolean, array), a missing field, a non-string field', async (t) => {
  const s = await seeded(t)
  const { w, a } = s
  const base = where(a)
  const ROWS = [
    ['absent', undefined], ['null', null], ['string', 'fbtest'], ['number', 7], ['boolean', true], ['array', [base]],
    ...['targetId', 'endpointEpoch', 'sessionId'].flatMap((field) => {
      const { [field]: _dropped, ...rest } = base
      return [['missing ' + field, rest], ...[42, null, { id: base[field] }, [base[field]]].map((value) => [field + ' ' + json(value), { ...base, [field]: value }])]
    }),
  ]
  for (const [label, args] of ROWS) {
    let out
    assert.doesNotThrow(() => { out = port(w).workOwner(args) }, label)
    assert.equal(out, null, label + ': ' + json(out))
  }
  assert.deepEqual(await ask(w, base), owner(a, s.A), 'control: the well-formed query still answers')
})

test('W03-TB-R1-RO-01 reads only: a run of owning and null answers leaves revision, task versions, activity and bindings exactly as they were', async (t) => {
  const s = await seeded(t)
  const { w, a, b, p, gone } = s
  const snapshot = () => json(w.doc())
  const before = snapshot()
  const commits = w.commits.length
  for (const args of [where(a), where(b), where(p), where(gone), where(a, { endpointEpoch: OTHER.epoch }), null, { ...where(a), sessionId: '' }]) port(w).workOwner(args)
  await w.tick()
  assert.equal(snapshot(), before)
  assert.equal(w.commits.length, commits)
})
