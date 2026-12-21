/**
 * REQUIRED-TASK-START, the contract unit (2026-12-16): core's contracts gain `fishballInstance.taskPort`
 * (the task board's port registration), the port's pre-check and its attach after a start, the frozen
 * argument names, Watchdog's start by its public name, the cleanup order and the shared refusal codes.
 * Written from the requirement: session_start and dsh-connector-watchdog.watchdog_session_start require
 * taskId and take an optional stepId; no registered port refuses a start with a distinct retryable code;
 * a failed attach after a start is undone by stop, then release; the pre-check writes nothing.
 * Techniques: EP (each frozen value against the requirement), decision table (refusal × retryable),
 * BVA (the argument list: one required, one optional; each method takes exactly one argument).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { assertParams, member, needDeclarations, serviceMembers } from './contracts.mjs'
import { unwrapPromise } from './declarations.mjs'
import { core, coreConstants, literalUnion, membersOf, sameSet, unfrozen } from './surface.mjs'

const TS = Object.freeze({
  exportName: 'TASK_START',
  instance: 'fishballInstance',
  member: 'taskPort',
  register: 'register',
  port: 'FishballTaskPort',
  args: 'TaskStartArgs',
  attachArgs: 'TaskStartAttach',
  refusalType: 'TaskStartRefusal',
  refusalShape: 'TaskPortRefusal',
  checkResult: 'TaskPortCheck',
  attachResult: 'TaskPortAttach',
  tools: Object.freeze({ sessionStart: 'session_start', watchdogSessionStart: 'dsh-connector-watchdog.watchdog_session_start' }),
  argNames: Object.freeze({ taskId: 'taskId', stepId: 'stepId' }),
  refusal: Object.freeze({
    boardNotLoaded: 'board-not-loaded',
    unknownTask: 'not-found',
    taskClosed: 'TASK_CLOSED',
    missingStep: 'STEP_REQUIRED',
    alreadyBound: 'SESSION_ALREADY_BOUND',
  }),
  cleanup: Object.freeze(['session_stop', 'session_release']),
  attachFields: Object.freeze(['taskId', 'stepId', 'projectId', 'targetId', 'endpointEpoch', 'sessionId']),
  /** PROJECT_WORK (owner, 2026-12-21): a Project session's check and attach also name its own Project, optional. */
  projectArg: 'projectId',
})

const constants = async () => (await coreConstants())[TS.exportName]
/** The members of whatever `fishballInstance.taskPort` is typed as, and the member itself. */
const taskPort = () => {
  const found = member(serviceMembers(core(), TS.instance), TS.member, { method: false })
  return { found, members: membersOf(core(), found.type) }
}
/** A one-argument method of the port: its parameter type and its resolved result type. */
const portMethod = (name) => {
  const found = member(core().m.members(TS.port), name)
  const [param] = assertParams(found, { params: 1 })
  return { param: param.type, result: unwrapPromise(found.returns) }
}

export function registerTaskStartContractCases() {
  caseTest('K3a-TASKSTART-EP-01', 'frozen', `${TS.exportName} is exported and deeply frozen, with no function anywhere`, async () => {
    const c = await coreConstants()
    assert.ok(Object.hasOwn(c, TS.exportName), `constants.js does not export ${TS.exportName}`)
    assert.deepEqual(unfrozen(c[TS.exportName], TS.exportName), [])
  })
  caseTest('K3a-TASKSTART-EP-02', 'tools', 'the guarded tools are session_start and Watchdog\'s public dsh-connector-watchdog.watchdog_session_start', async () => {
    assert.deepEqual({ ...(await constants()).tools }, TS.tools)
  })
  caseTest('K3a-TASKSTART-EP-03', 'tools', 'the guarded tool names agree with MCP.tools and WATCHDOG.tools', async () => {
    const { MCP, WATCHDOG, TASK_START } = await coreConstants()
    assert.equal(TASK_START.tools.sessionStart, MCP.tools.sessionStart)
    assert.ok(TASK_START.tools.watchdogSessionStart.endsWith(MCP.namespace.separator + WATCHDOG.tools.sessionStart))
  })
  caseTest('K3a-TASKSTART-EP-04', 'args', 'the frozen argument names are exactly taskId and stepId', async () => {
    assert.deepEqual({ ...(await constants()).args }, TS.argNames)
  })
  caseTest('K3a-TASKSTART-EP-05', 'refusal', 'the shared refusals are board-not-loaded, unknown task, closed task, missing step and already bound, all distinct', async () => {
    const { refusal } = await constants()
    assert.deepEqual({ ...refusal }, TS.refusal)
    assert.equal(new Set(Object.values(refusal)).size, Object.keys(refusal).length, 'two refusals share a code')
  })
  // Decision table: only "no port registered" is retryable; the rule refusals need other arguments.
  for (const [key, retryable] of [['boardNotLoaded', true], ['unknownTask', false], ['taskClosed', false], ['missingStep', false], ['alreadyBound', false]]) {
    caseTest('K3a-TASKSTART-DT-01', key, `${TS.refusal[key]} is ${retryable ? '' : 'not '}retryable`, async () => {
      const { refusal, retryable: list } = await constants()
      assert.equal(list.includes(refusal[key]), retryable)
    })
  }
  caseTest('K3a-TASKSTART-EP-06', 'cleanup', 'a failed attach after a start is undone by session_stop, then session_release', async () => {
    assert.deepEqual([...(await constants()).cleanup], TS.cleanup)
  })
  caseTest('K3a-TASKSTART-DECL-01', TS.refusalType, `the declared ${TS.refusalType} union equals TASK_START.refusal's values`, async () => {
    needDeclarations(core())
    sameSet(literalUnion(core(), TS.refusalType), Object.values((await constants()).refusal), TS.refusalType)
  })
  caseTest('K3a-TASKSTART-DECL-02', TS.member, `fishballInstance.${TS.member} is an optional member whose register(port: ${TS.port}) returns a dispose`, () => {
    const { found, members } = taskPort()
    assert.ok(found.optional, `${TS.member} is required; a missing core or board must not fail a load`)
    const register = member(members, TS.register)
    const [port] = assertParams(register, { params: 1 })
    assert.equal(port.type, TS.port)
    assert.match(register.returns, /^\(\)\s*=>\s*void$/)
  })
  // Updated for PROJECT_WORK (owner, 2026-12-21): a Project session's check also carries its own Project, optional.
  caseTest('K3a-TASKSTART-DECL-03', TS.args, `${TS.args}: taskId required, stepId and projectId optional, all strings, nothing else`, async () => {
    const members = core().m.members(TS.args)
    const { args } = await constants()
    assert.deepEqual([...members.keys()].sort(), [...Object.values(args), TS.projectArg].sort())
    assert.equal(members.get(args.taskId).optional, false)
    assert.equal(members.get(args.stepId).optional, true)
    assert.equal(members.get(TS.projectArg).optional, true, 'projectId is absent on main\'s and a task\'s calls')
    for (const name of [...Object.values(args), TS.projectArg]) assert.equal(members.get(name).type, 'string')
  })
  caseTest('K3a-TASKSTART-DECL-04', TS.attachArgs, `${TS.attachArgs} carries the checked task and step plus the started session's target, epoch and id`, () => {
    const members = core().m.members(TS.attachArgs)
    sameSet([...members.keys()], TS.attachFields, TS.attachArgs)
    for (const name of ['targetId', 'endpointEpoch', 'sessionId']) assert.equal(members.get(name).optional, false, name)
    assert.equal(members.get(TS.projectArg).optional, true, 'the attach names a Project only on a Project session\'s start')
  })
  caseTest('K3a-TASKSTART-DECL-05', 'check', `the pre-check is check(args: ${TS.args}) resolving ${TS.checkResult}`, () => {
    assert.deepEqual(portMethod('check'), { param: TS.args, result: TS.checkResult })
  })
  caseTest('K3a-TASKSTART-DECL-06', 'attach', `the attach after start is attach(args: ${TS.attachArgs}) resolving ${TS.attachResult}`, () => {
    assert.deepEqual(portMethod('attach'), { param: TS.attachArgs, result: TS.attachResult })
  })
  caseTest('K3a-TASKSTART-DECL-07', TS.port, `${TS.port} has exactly check and attach`, () => {
    sameSet([...core().m.members(TS.port).keys()], ['check', 'attach'], TS.port)
  })
  caseTest('K3a-TASKSTART-DECL-08', TS.refusalShape, `both results are ok: true or ${TS.refusalShape} (ok: false with a code)`, () => {
    const c = core()
    for (const result of [TS.checkResult, TS.attachResult]) {
      const leaves = c.m.leaves(result).map((l) => l.other)
      assert.ok(leaves.includes(TS.refusalShape), `${result}: ${JSON.stringify(leaves)}`)
    }
    const refusal = c.m.members(TS.refusalShape)
    assert.equal(refusal.get('ok')?.type, 'false')
    assert.ok(refusal.get('code'), 'no code')
  })
}
