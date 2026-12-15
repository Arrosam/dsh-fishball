// Required task start, the task board's port (dsh-fishball/packages/core/contracts/index.d.ts FishballTaskPort; the
// lead's requirement of 2026-12-16): service.taskPort.check(TaskStartArgs) runs taskboard_attach's own rules against the
// board as it is and writes nothing (no commit: same revision, versions, activity, bindings and procedure; nothing
// reserved); service.taskPort.attach(TaskStartAttach) is taskboard_attach of the started session. A refusal resolves
// {ok: false, code, field?} with the code taskboard_attach answers for the same input; neither method rejects.
// Techniques: decision table (task state x step argument -> code, across check, attach and taskboard_attach), state
// transitions (an unopened procedure stays unopened through checks; the attach opens it and claims the step), EP (a
// missing, non-string or non-record argument). Written by the implementing agent: this session could not start a subagent.
import assert from 'node:assert/strict'
import test from 'node:test'
import { BLOCK, PROCEDURE, STATUS, json, stepNamed, v4World } from './v4-support.mjs'

/** The refusal codes the port passes on unchanged (TASK_START.refusal and taskboard_attach's step codes). */
const CODE = Object.freeze({
  notFound: 'not-found', taskClosed: 'TASK_CLOSED', stepRequired: 'STEP_REQUIRED', alreadyBound: 'SESSION_ALREADY_BOUND',
  stepNotFound: 'STEP_NOT_FOUND', stepNotOpen: 'STEP_NOT_OPEN', alreadyStaffed: 'STEP_ALREADY_STAFFED', invalidInput: 'invalid-input',
})
const FIELD = Object.freeze({ taskId: 'taskId', stepId: 'stepId', sessionId: 'sessionId' })
/** Test data: well-formed IDs no task holds, and the endpoint epoch of v4-support's one fake target (not exported there). */
const MISSING = Object.freeze({ task: 't_00000000-0000-4000-8000-0000000000ff', step: 'ps_00000000-0000-4000-8000-0000000000ff' })
const EPOCH = 'e-fbtestv4aaaaaaaaaa'
let sessionCount = 0
const newSession = () => 'session-fbtest-port-' + ++sessionCount

const port = (w) => w.service.taskPort
/** port.attach's arguments: the started session on the board's one connected target. */
function attachArgs(w, taskId, stepId, sessionId = newSession()) {
  const [{ targetId }] = w.service.view().targets
  return { taskId, ...(stepId === undefined ? {} : { stepId }), targetId, endpointEpoch: EPOCH, sessionId }
}
/** A refusal's comparable part. */
const refusalOf = (out) => ({ ok: out?.ok, code: out?.code, field: out?.field })

/** `work` committed nothing: the very same document (no write at all), so no revision, version, activity or binding change. */
async function writesNothing(w, work) {
  await w.tick()
  const before = w.doc()
  const commits = w.commits.length
  const out = await work()
  assert.equal(w.doc(), before, 'the board document was replaced: ' + json(out))
  assert.equal(w.commits.length, commits, 'a commit happened: ' + json(out))
  return out
}
const openTask = (w, title) => w.addOne(title)
const procedureTask = (w, title) => w.addOne(title, { status: STATUS.inProgress, procedure: PROCEDURE([['A'], ['B']]) })

test('TBPORT-ST-01: check on an open task answers {ok: true} and writes nothing (revision, version, activity, bindings); repeated checks reserve nothing; the attach then binds the started session', async (t) => {
  const w = await v4World(t)
  const id = await openTask(w, 'fbtest port open')
  const task = w.task(id)
  const activity = json(w.doc().activity[id] ?? [])
  for (let i = 0; i < 2; i += 1) {
    const out = await writesNothing(w, () => port(w).check({ taskId: id }))
    assert.deepEqual(out, { ok: true })
  }
  assert.deepEqual([w.task(id).version, json(w.doc().activity[id] ?? []), w.doc().bindings], [task.version, activity, []])
  const args = attachArgs(w, id)
  const out = await port(w).attach(args)
  assert.equal(out?.ok, true, json(out))
  assert.deepEqual(Object.keys(out).sort(), ['bindingId', 'ok'])
  const bound = w.doc().bindings.filter((b) => b.endedAt === null)
  assert.deepEqual(bound.map((b) => [b.bindingId, b.taskId, b.targetId, b.endpointEpoch, b.sessionId]), [[out.bindingId, id, args.targetId, EPOCH, args.sessionId]])
  assert.equal(w.doc().activity[id][0].kind, 'attach', 'the attach is logged like taskboard_attach')
})

test('TBPORT-ST-02: check of a first-stage step of an unopened procedure is ok and leaves it unopened with no claim; the attach opens it and claims the step; a later check of that step is STEP_ALREADY_STAFFED', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest port unopened', { status: STATUS.blocked, block: BLOCK.time(), procedure: PROCEDURE([['A', 'B'], ['C']]) })
  const stepA = stepNamed(w.task(id), 'A')
  const procedure = json(w.task(id).procedure)
  for (let i = 0; i < 2; i += 1) {
    const out = await writesNothing(w, () => port(w).check({ taskId: id, stepId: stepA.id }))
    assert.deepEqual(out, { ok: true })
  }
  assert.equal(json(w.task(id).procedure), procedure, 'the procedure is unchanged (not opened, no worker)')
  const out = await port(w).attach(attachArgs(w, id, stepA.id))
  assert.equal(out?.ok, true, json(out))
  assert.notEqual(stepNamed(w.task(id), 'A').status, stepA.status, 'the attach opened the first stage')
  assert.equal(w.doc().bindings.find((b) => b.bindingId === out.bindingId)?.stepId, stepA.id)
  const again = await writesNothing(w, () => port(w).check({ taskId: id, stepId: stepA.id }))
  assert.deepEqual(refusalOf(again), { ok: false, code: CODE.alreadyStaffed, field: FIELD.stepId })
})

/**
 * Decision table: the board state and the arguments, and the one code check, attach and taskboard_attach all answer.
 * `setup(w)` answers {taskId, stepId?}; each caller gets a session of its own, so only the task and step decide.
 */
const ROWS = Object.freeze([
  ['unknown task', CODE.notFound, FIELD.taskId, async () => ({ taskId: MISSING.task })],
  ['dropped task', CODE.taskClosed, FIELD.taskId, async (w) => {
    const taskId = await openTask(w, 'fbtest port dropped')
    await w.ok({ id: taskId, status: STATUS.dropped })
    return { taskId }
  }],
  ['done task', CODE.taskClosed, FIELD.taskId, async (w) => {
    const taskId = await openTask(w, 'fbtest port done')
    await w.ok({ id: taskId, status: STATUS.done })
    return { taskId }
  }],
  ['incomplete procedure, no stepId', CODE.stepRequired, FIELD.stepId, async (w) => ({ taskId: await procedureTask(w, 'fbtest port no step') })],
  ['incomplete procedure, unknown stepId', CODE.stepNotFound, FIELD.stepId, async (w) => ({ taskId: await procedureTask(w, 'fbtest port bad step'), stepId: MISSING.step })],
  ['incomplete procedure, a later stage\'s step', CODE.stepNotOpen, FIELD.stepId, async (w) => {
    const taskId = await procedureTask(w, 'fbtest port pending step')
    return { taskId, stepId: stepNamed(w.task(taskId), 'B').id }
  }],
  ['incomplete procedure, a staffed step', CODE.alreadyStaffed, FIELD.stepId, async (w) => {
    const taskId = await procedureTask(w, 'fbtest port staffed step')
    const stepId = stepNamed(w.task(taskId), 'A').id
    await w.attach(taskId, { stepId, sessionId: newSession() })
    return { taskId, stepId }
  }],
  ['non-string taskId', CODE.invalidInput, FIELD.taskId, async () => ({ taskId: 42 })],
])
for (const [label, code, field, setup] of ROWS) {
  test('TBPORT-DT-01 ' + label + ': check, attach and taskboard_attach all refuse ' + code + ' (field ' + field + ') and the board is unchanged', async (t) => {
    const w = await v4World(t)
    const { taskId, stepId } = await setup(w)
    const answers = await writesNothing(w, async () => ({
      check: await port(w).check({ taskId, ...(stepId === undefined ? {} : { stepId }) }),
      attach: await port(w).attach(attachArgs(w, taskId, stepId)),
      tool: await w.attachTool(taskId, { stepId, sessionId: newSession() }),
    }))
    const expected = { ok: false, code, field }
    for (const [caller, out] of Object.entries(answers)) assert.deepEqual(refusalOf(out), expected, caller + ': ' + json(out))
  })
}

test('TBPORT-DT-02: a session already bound to another task: check (no session yet) is ok; attach and taskboard_attach both refuse SESSION_ALREADY_BOUND (field sessionId); the board is unchanged', async (t) => {
  const w = await v4World(t)
  const first = await openTask(w, 'fbtest port first')
  const second = await openTask(w, 'fbtest port second')
  const sessionId = await w.attach(first, { sessionId: newSession() })
  const answers = await writesNothing(w, async () => ({
    check: await port(w).check({ taskId: second }),
    attach: await port(w).attach(attachArgs(w, second, undefined, sessionId)),
    tool: await w.attachTool(second, { sessionId }),
  }))
  assert.deepEqual(answers.check, { ok: true })
  const expected = { ok: false, code: CODE.alreadyBound, field: FIELD.sessionId }
  assert.deepEqual([refusalOf(answers.attach), refusalOf(answers.tool)], [expected, expected], json(answers))
})

test('TBPORT-EP-01: a missing or non-record argument resolves invalid-input from both methods (never a rejection) and writes nothing', async (t) => {
  const w = await v4World(t)
  for (const args of [undefined, null, 'fbtest', [], 7]) {
    const answers = await writesNothing(w, async () => [await port(w).check(args), await port(w).attach(args)])
    for (const out of answers) assert.deepEqual([out?.ok, out?.code], [false, CODE.invalidInput], json({ args, out }))
  }
})
