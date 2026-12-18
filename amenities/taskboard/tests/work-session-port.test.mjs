// W01 (管理本任务工作会话; DESIGN §41.1), the task board's half: service.taskPort.workSession(args) answers whether the worker
// `sessionId` on `targetId`'s endpoint epoch `endpointEpoch` is an ACTIVE work binding of the task `taskId` (and of step
// `stepId` when given). Written from the W01 requirement only (black box; src/ was not read for expectations).
// Requirement (board port, item 4), restated:
// - {ok: true, bindingId, stepId} (stepId: the binding's step, or null) for an active (not ended/detached) binding of THAT task
//   whose targetId, endpointEpoch and sessionId all equal the arguments, and, when stepId is given (not undefined), whose step
//   equals it (null when the binding has none);
// - {ok: false, code: 'WORK_SESSION_NOT_BOUND', field: 'sessionId'} for no such active binding of that task: another task's
//   worker, a detached binding of the same task, an unknown session, the same id on another target or epoch, an unknown task;
// - {ok: false, code: 'WORK_SESSION_NOT_BOUND', field: 'stepId'} when the binding matches but a given stepId differs;
// - N3 (the owner, 2026-12-18, stricter step rule): a step-bound binding needs EXACTLY its stepId on every call: absent,
//   undefined, null or another string is refused with field 'stepId'; a binding without a step accepts stepId absent or
//   null and refuses any string stepId with field 'stepId';
// - {ok: false, code: 'invalid-input', field: 'sessionId'} for a sessionId that is not a string of the board's session id
//   pattern (taskboard_attach's own rule), {ok: false, code: 'invalid-input'} when args is not an object;
// - it resolves, never rejects, and only reads: no board write, version, activity line.
// Techniques: decision table (task x target x epoch x session x active x stepId), state transitions (attached -> detached ->
// attached again), EP and BVA over sessionId (length 0, 1, 256, 257; allowed and disallowed characters; non-strings) checked
// against taskboard_attach's own classification of the same id. Level: integration, the board's real service and store
// (v4-support.mjs v4World: one connected fake target, in-memory storage). Not observable here: "no remote call" (the
// harness's session source is internal to v4World; the store-level oracle covers writes only).
import assert from 'node:assert/strict'
import test from 'node:test'
import { PROCEDURE, STATUS, json, stepNamed, v4World } from './v4-support.mjs'

/** The requirement's words. */
const CODE = Object.freeze({ notBound: 'WORK_SESSION_NOT_BOUND', invalidInput: 'invalid-input' })
const FIELD = Object.freeze({ sessionId: 'sessionId', stepId: 'stepId' })
/** Test data: ids no task or binding holds, another target and epoch, the endpoint epoch of v4World's one target. */
const OTHER = Object.freeze({
  task: 't_00000000-0000-4000-8000-0000000000ff', step: 'ps_00000000-0000-4000-8000-0000000000ff',
  target: 't-fbtestw01otheraaaa', epoch: 'e-fbtestw01otheraaaa', session: 'session-fbtest-w01-nobody',
})
const EPOCH = 'e-fbtestv4aaaaaaaaaa'
/** taskboard_attach's session id length bound (the boundary values below; each is also classified by taskboard_attach). */
const MAX_SESSION = 256
let sessions = 0
const newSession = () => 'session-fbtest-w01-' + ++sessions

const port = (w) => w.service.taskPort
const targetOf = (w) => ({ targetId: w.service.view().targets[0].targetId, endpointEpoch: EPOCH })
/** A worker attached as core attaches a started one (port.attach); answers its arguments and bindingId. */
async function attachWorker(w, taskId, { stepId, sessionId = newSession() } = {}) {
  const args = { taskId, ...(stepId === undefined ? {} : { stepId }), ...targetOf(w), sessionId }
  const out = await port(w).attach(args)
  assert.equal(out?.ok, true, 'precondition: attach ' + json(args) + ': ' + json(out))
  await w.tick()
  return { ...args, bindingId: out.bindingId }
}
/** `work` resolves (never rejects) and commits nothing: the very same document, no commit (no version, activity or binding change). */
async function readsOnly(w, work) {
  await w.tick()
  const before = w.doc()
  const commits = w.commits.length
  let out
  await assert.doesNotReject(async () => { out = await work() }, 'workSession rejected')
  assert.equal(w.doc(), before, 'the board document was replaced: ' + json(out))
  assert.equal(w.commits.length, commits, 'a commit happened: ' + json(out))
  return out
}
const ask = (w, args) => readsOnly(w, () => port(w).workSession(args))

/** Tasks A and B (no procedure), procedure task P (stage 1: steps A and B), each with one active worker; one of A's detached. */
async function seeded(t) {
  const w = await v4World(t)
  const A = await w.addOne('fbtest w01 A')
  const B = await w.addOne('fbtest w01 B')
  const P = await w.addOne('fbtest w01 P', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })
  const stepA = stepNamed(w.task(P), 'A').id
  const stepB = stepNamed(w.task(P), 'B').id
  const a = await attachWorker(w, A)
  const b = await attachWorker(w, B)
  const p = await attachWorker(w, P, { stepId: stepA })
  const gone = await attachWorker(w, A)
  const detached = await w.service.detach({ taskId: A, bindingId: gone.bindingId })
  assert.equal(detached?.ok ?? true, true, 'precondition: detach ' + json(detached))
  await w.tick()
  assert.ok(w.doc().bindings.find((x) => x.bindingId === gone.bindingId)?.endedAt, 'precondition: the detached binding has ended')
  return { w, A, B, P, stepA, stepB, a, b, p, gone }
}
const query = (worker, more = {}) => ({ taskId: worker.taskId, targetId: worker.targetId, endpointEpoch: worker.endpointEpoch, sessionId: worker.sessionId, ...more })
const notBound = (field) => ({ ok: false, code: CODE.notBound, field })

test('W01-TB-DT-01 decision table: task x target x epoch x session x active x stepId -> ok {bindingId, stepId} or WORK_SESSION_NOT_BOUND (field sessionId / stepId); every answer reads only', async (t) => {
  const s = await seeded(t)
  const { w, a, b, p, gone } = s
  const ok = (worker, stepId) => ({ ok: true, bindingId: worker.bindingId, stepId })
  const ROWS = [
    // own active binding, all four match
    ['A own, stepId absent', query(a), ok(a, null)],
    ['A own, stepId null (binding has none)', query(a, { stepId: null }), ok(a, null)],
    ['A own, stepId given, binding has none', query(a, { stepId: s.stepA }), notBound(FIELD.stepId)],
    ['A own, stepId empty string, binding has none', query(a, { stepId: '' }), notBound(FIELD.stepId)],
    ['P own step A, stepId absent (N3)', query(p), notBound(FIELD.stepId)],
    ['P own step A, stepId undefined own property (N3)', query(p, { stepId: undefined }), notBound(FIELD.stepId)],
    ['P own step A, stepId empty (N3)', query(p, { stepId: '' }), notBound(FIELD.stepId)],
    ['P own step A, stepId padded (N3)', query(p, { stepId: ' ' + s.stepA }), notBound(FIELD.stepId)],
    ['P own step A, stepId with trailing newline (N3)', query(p, { stepId: s.stepA + '\n' }), notBound(FIELD.stepId)],
    ['P own step A, stepId upper case (N3)', query(p, { stepId: s.stepA.toUpperCase() }), notBound(FIELD.stepId)],
    ['P own step A, stepId one character short (N3)', query(p, { stepId: s.stepA.slice(0, -1) }), notBound(FIELD.stepId)],
    ['A own, stepId undefined own property (binding has none)', query(a, { stepId: undefined }), ok(a, null)],
    ['A own, stepId whitespace, binding has none (N3)', query(a, { stepId: ' ' }), notBound(FIELD.stepId)],
    ['P own step A, stepId A', query(p, { stepId: s.stepA }), ok(p, s.stepA)],
    ['P own step A, stepId B (same stage)', query(p, { stepId: s.stepB }), notBound(FIELD.stepId)],
    ['P own step A, stepId unknown', query(p, { stepId: OTHER.step }), notBound(FIELD.stepId)],
    ['P own step A, stepId null (N3)', query(p, { stepId: null }), notBound(FIELD.stepId)],
    ['P own step A, another task asks without stepId', query(p, { taskId: s.B }), notBound(FIELD.sessionId)],
    // task mismatch
    ['A asks B\'s worker', query(b, { taskId: s.A }), notBound(FIELD.sessionId)],
    ['B asks A\'s worker', query(a, { taskId: s.B }), notBound(FIELD.sessionId)],
    ['A asks P\'s worker with P\'s step', query(p, { taskId: s.A, stepId: s.stepA }), notBound(FIELD.sessionId)],
    ['unknown task asks A\'s worker', query(a, { taskId: OTHER.task }), notBound(FIELD.sessionId)],
    // target / epoch mismatch
    ['A own session on another target', query(a, { targetId: OTHER.target }), notBound(FIELD.sessionId)],
    ['A own session on another epoch', query(a, { endpointEpoch: OTHER.epoch }), notBound(FIELD.sessionId)],
    ['A own session, target and epoch both other', query(a, { targetId: OTHER.target, endpointEpoch: OTHER.epoch }), notBound(FIELD.sessionId)],
    // session mismatch
    ['A, unknown session', query(a, { sessionId: OTHER.session }), notBound(FIELD.sessionId)],
    ['A, unknown session with a stepId', query(a, { sessionId: OTHER.session, stepId: s.stepA }), notBound(FIELD.sessionId)],
    // not active
    ['A own detached binding', query(gone), notBound(FIELD.sessionId)],
    ['A own detached binding with stepId null', query(gone, { stepId: null }), notBound(FIELD.sessionId)],
    ['B asks A\'s detached binding', query(gone, { taskId: s.B }), notBound(FIELD.sessionId)],
  ]
  for (const [label, args, expected] of ROWS) {
    const out = await ask(w, args)
    assert.deepEqual(out, expected, label + ': ' + json(args))
  }
})

test('W01-TB-ST-01 a worker\'s binding over time: attached -> ok; detached -> WORK_SESSION_NOT_BOUND; attached again to the same task -> ok with the new bindingId; another task\'s attach of a different worker never makes it ok for A', async (t) => {
  const w = await v4World(t)
  const A = await w.addOne('fbtest w01 st A')
  const B = await w.addOne('fbtest w01 st B')
  const first = await attachWorker(w, A)
  assert.deepEqual(await ask(w, query(first)), { ok: true, bindingId: first.bindingId, stepId: null }, 'attached')
  const other = await attachWorker(w, B)
  assert.deepEqual(await ask(w, query(other, { taskId: A })), notBound(FIELD.sessionId), 'B\'s worker is never A\'s')
  await w.service.detach({ taskId: A, bindingId: first.bindingId })
  await w.tick()
  assert.deepEqual(await ask(w, query(first)), notBound(FIELD.sessionId), 'detached')
  const again = await attachWorker(w, A, { sessionId: first.sessionId })
  assert.notEqual(again.bindingId, first.bindingId, 'a new binding')
  assert.deepEqual(await ask(w, query(again)), { ok: true, bindingId: again.bindingId, stepId: null }, 'attached again')
})

test('W01-TB-EP-01 sessionId classes and bounds: a non-string or an id outside taskboard_attach\'s pattern is invalid-input (field sessionId), as taskboard_attach classifies it; valid unbound ids (length 1, 256, every allowed character) are WORK_SESSION_NOT_BOUND; a bound 256-character id is ok', async (t) => {
  const w = await v4World(t)
  const A = await w.addOne('fbtest w01 ep A')
  const base = { taskId: A, ...targetOf(w) }
  const INVALID = [['empty', ''], ['257 characters', 'a'.repeat(MAX_SESSION + 1)], ['a space', 'session fbtest'], ['a slash', 'session/fbtest'], ['non-ASCII', 'sessión-fbtest'], ['a newline', 'session-fbtest\n']]
  for (const [label, sessionId] of INVALID) {
    assert.deepEqual(await ask(w, { ...base, sessionId }), { ok: false, code: CODE.invalidInput, field: FIELD.sessionId }, label)
    const tool = await w.attachTool(A, { sessionId })
    assert.deepEqual([tool?.ok, tool?.code, tool?.field], [false, CODE.invalidInput, FIELD.sessionId], label + ': taskboard_attach classifies it the same way: ' + json(tool))
  }
  for (const [label, sessionId] of [['number', 42], ['null', null], ['object', { id: 'x' }], ['array', ['x']], ['boolean', true]]) {
    assert.deepEqual(await ask(w, { ...base, sessionId }), { ok: false, code: CODE.invalidInput, field: FIELD.sessionId }, 'non-string ' + label)
  }
  // The lead (2026-12-18, relaying the implementer): a non-string taskId is invalid-input with field taskId.
  for (const taskId of [42, null, { id: A }, [A]]) {
    assert.deepEqual(await ask(w, { ...base, taskId, sessionId: OTHER.session }), { ok: false, code: CODE.invalidInput, field: 'taskId' }, 'non-string taskId ' + json(taskId))
  }
  const missing = await ask(w, base)
  assert.deepEqual(missing, { ok: false, code: CODE.invalidInput, field: FIELD.sessionId }, 'sessionId absent')
  for (const [label, sessionId] of [['length 1', 'a'], ['length 256', 'b'.repeat(MAX_SESSION)], ['every allowed character', 'Az09_.:-']]) {
    assert.deepEqual(await ask(w, { ...base, sessionId }), notBound(FIELD.sessionId), label + ': valid but not bound')
  }
  const long = await attachWorker(w, A, { sessionId: 'c'.repeat(MAX_SESSION) })
  assert.deepEqual(await ask(w, query(long)), { ok: true, bindingId: long.bindingId, stepId: null }, 'a bound 256-character id')
})

test('W01-TB-EP-02 args not an object (absent, null, string, number, boolean) resolves invalid-input and never rejects; nothing is written', async (t) => {
  const w = await v4World(t)
  const A = await w.addOne('fbtest w01 args A')
  await attachWorker(w, A)
  for (const args of [undefined, null, 'fbtest', 7, true]) {
    const out = await ask(w, args)
    assert.deepEqual([out?.ok, out?.code], [false, CODE.invalidInput], json({ args: String(args), out }))
  }
})

test('W01-TB-RO-01 reads only: a run of ok and refused answers leaves revision, task versions, activity and bindings exactly as they were', async (t) => {
  const s = await seeded(t)
  const { w, a, b, p } = s
  const snapshot = () => json({ doc: w.doc(), tasks: w.doc().tasks.map((x) => [x.id, x.version]) })
  const before = snapshot()
  for (const args of [query(a), query(p, { stepId: s.stepB }), query(b, { taskId: s.A }), query(a, { endpointEpoch: OTHER.epoch }), { ...query(a), sessionId: '' }, null]) await ask(w, args)
  assert.equal(snapshot(), before)
})
