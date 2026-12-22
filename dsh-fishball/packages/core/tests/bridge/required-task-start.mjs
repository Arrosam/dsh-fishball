/**
 * Required task start, the bridge half (contracts 'TASK_START', 'FishballTaskPort'; core's façade 'createBridge'
 * with its optional 'taskStart' policy and its own 'target' epoch). Black-box rows over the façade's two call
 * paths (a plugin's scoped client 'bridge(pluginId, ops).call' and the model's mounted tool 'execute'), with a fake
 * link (fakes.mjs) and a fake task port; no DSH and no connector.
 *
 * The seven required behaviours, each row named after the one it shows:
 *   R1 a missing or blank taskId is refused 'invalid-arguments' on field 'taskId', before the port and the link;
 *   R2 no policy, or a policy without a port: 'board-not-loaded' (retryable), nothing called;
 *   R3 'port.check' runs before the connector; its refusal stops everything (no start, stop or release);
 *   R4 'taskId' / 'stepId' are stripped before the connector call;
 *   R5 a start with a session id is attached with {taskId, stepId, targetId, endpointEpoch, sessionId}; one without
 *      is neither attached nor cleaned up;
 *   R6 a refused attach is undone: session_stop, then session_release; the error keeps the attach code and names
 *      the session;
 *   R7 both start tools take the same path; the high-risk guard still wraps its own tools (and only them);
 *   R8 a start offered to a model is offered with the listed schema plus a required string taskId and an optional
 *      string stepId, with or without the policy; every other tool's schema is offered as listed.
 *   C1 (the owner, 2026-12-20: "主会话应该是无法开启会话的，而 Project 会话才能开启会话"): main's mount offers every listed tool
 *      but the two starts; a start reaches a model only through a task scope's mount (W01: TASK_WORK.tools, session_start)
 *      or a Project scope's (PS1-WORKER: PROJECT_WORK.tools, session_start, whose check and attach also carry the
 *      Project's trusted projectId). The watchdog start is offered to no model; a plugin's scoped client still reaches
 *      both starts. So the "model tool" path below runs through a task scope's mount, for the start it offers.
 * Techniques: EP and BVA on taskId (absent, non-string, '', whitespace, one character), a decision table on
 * policy x port x check x start answer x attach, state transitions of the port (absent -> registered -> withdrawn).
 * Expected values come from the contract ('TASK_START', 'MCP') and the requirements, never from the implementation.
 * Written by the implementing agent (no separate test subagent could be started in that session).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { importBound } from 'fishball-test-helpers/bind'
import { MCP, PROJECT_WORK, TASK_START, TASK_WORK } from '../../contracts/constants.js'
import { SUBJECT } from './constants.mjs'
import { FakeLink } from './fakes.mjs'

const ID = 'TASKSTART-BRIDGE'
const START_TOOLS = Object.freeze(Object.values(TASK_START.tools))
/** The starts a task scope's mount offers its model (W01's TASK_WORK.tools), and a Project scope's (PROJECT_WORK.tools). */
const TASK_STARTS = Object.freeze(START_TOOLS.filter((tool) => Object.values(TASK_WORK.tools).includes(tool)))
const PROJECT_STARTS = Object.freeze(START_TOOLS.filter((tool) => Object.values(PROJECT_WORK.tools).includes(tool)))
const PROJECT_ID = 'fbtest-project-1'
const [STOP, RELEASE] = TASK_START.cleanup
const GUARDED_TOOL = MCP.tools.approvalAnswer
const TARGET = Object.freeze({ targetId: 'fbtest-target-1', endpointEpoch: 'fbtest-epoch-1' })
const SESSION = 'fbtest-session-1'
const START_ARGS = Object.freeze({ folder: 'fbtest-ws', title: 'T', message: 'M', attachments: [] })
const CHECK_REFUSALS = Object.freeze([
  ...['unknownTask', 'taskClosed', 'missingStep', 'alreadyBound'].map((key) => TASK_START.refusal[key]),
  // A code of taskboard_attach's own rules outside the shared set is passed on unchanged as well.
  'STEP_NOT_OPEN',
])

const listed = (name) => ({ name, inputSchema: { type: 'object', properties: {}, additionalProperties: true } })
const LISTED_TOOLS = Object.freeze([...START_TOOLS, STOP, RELEASE, GUARDED_TOOL, MCP.tools.sessionsList].map(listed))
const show = (value) => JSON.stringify(value) ?? String(value)

/**
 * One world: a fake link answering every tool (a start answers a session id unless 'startAnswer' says otherwise),
 * a fake port, and one façade over them. 'order' records the port's and the link's calls in the order they happen.
 * 'policy': 'port' (a port held), 'empty' (a policy whose port() gives none), 'throws' (a lookup that throws),
 * 'none' (no policy at all).
 */
async function world({ policy = 'port', port: portSpec = {}, startAnswer, cleanupAnswer = {}, guard, schemas = {} } = {}) {
  const order = []
  const answer = (name, value) => (args) => { order.push({ at: 'link', name, args: structuredClone(args) }); return value }
  const answers = Object.fromEntries([
    ...START_TOOLS.map((name) => [name, answer(name, startAnswer ?? { ok: true, sessionId: SESSION, managed: true, running: true })]),
    [STOP, answer(STOP, cleanupAnswer[STOP] ?? { ok: true, stopped: true })],
    [RELEASE, answer(RELEASE, cleanupAnswer[RELEASE] ?? { ok: true, sessionId: SESSION, managed: false })],
    [GUARDED_TOOL, answer(GUARDED_TOOL, { ok: true, accepted: true })],
  ])
  // 'schemas': a listed input schema per tool name, in place of the fixture's.
  const tools = LISTED_TOOLS.map((tool) => (Object.hasOwn(schemas, tool.name) ? { ...tool, inputSchema: schemas[tool.name] } : tool))
  const link = new FakeLink({ tools, answers })
  const port = {
    async check(args) {
      order.push({ at: 'check', args: structuredClone(args) })
      if (portSpec.checkThrows) throw new Error('fbtest check failure')
      return portSpec.check ?? { ok: true }
    },
    async attach(args) {
      order.push({ at: 'attach', args: structuredClone(args) })
      if (portSpec.attachThrows) throw new Error('fbtest attach failure')
      return portSpec.attach ?? { ok: true, bindingId: 'fbtest-binding-1' }
    },
  }
  const state = { held: policy === 'port' ? port : undefined }
  const lookup = policy === 'throws' ? () => { throw new Error('fbtest lookup') } : () => state.held
  const mod = await importBound(SUBJECT.entry)
  const facade = mod[SUBJECT.factory]({
    link,
    ...(policy === 'none' ? {} : { taskStart: { port: lookup }, target: TARGET }),
    ...(guard === undefined ? {} : { guard }),
  })
  // The three model mounts: main's, a task scope's (W01) and a Project scope's (PS1-WORKER), each into its own registrar.
  const registrar = () => { const definitions = []; return { definitions, register(definition) { definitions.push(definition); return () => {} } } }
  const mounts = { main: registrar(), task: registrar(), project: registrar() }
  facade.mount(mounts.main)
  facade.mountWork(mounts.task)
  facade.mountProjectWork(mounts.project, PROJECT_ID)
  const offeredIn = (kind, rawName) => mounts[kind].definitions.find((d) => d.name === facade.offeredName(rawName))
  const client = facade.bridge('fbtest-plugin', [...START_TOOLS, STOP, RELEASE, GUARDED_TOOL])
  /** The model's call of 'rawName' through the task scope's mount (or `kind`'s). */
  const execute = (rawName, args, kind = 'task') => offeredIn(kind, rawName).execute(args, {})
  return {
    order, link, state, port, facade,
    call: (name, args) => client.call(name, args),
    execute,
    /** Whether mount `kind` (main, task, project) offers its model the listed tool 'rawName'. */
    offers: (kind, rawName) => offeredIn(kind, rawName) !== undefined,
    /** The parameters the task scope's model is offered for the listed tool 'rawName' (`kind`: another mount). */
    parameters: (rawName, kind = 'task') => offeredIn(kind, rawName)?.parameters,
    linkCalls: () => order.filter((entry) => entry.at === 'link'),
    portCalls: (at) => order.filter((entry) => entry.at === at),
  }
}

/**
 * Every start tool on each call path it has: a plugin's scoped client (both starts), and a model's tool on a task scope's
 * mount (only the start that mount offers, C1). A row runs once per (tool, path), as subtests.
 */
const PATHS = Object.freeze(['scoped client', 'model tool (task scope)'])
const pathsOf = (tool) => (TASK_STARTS.includes(tool) ? PATHS : PATHS.slice(0, 1))
const each = (fn) => async (t) => {
  for (const tool of START_TOOLS) {
    for (const path of pathsOf(tool)) {
      await t.test(tool + ' via ' + path, () => fn(tool, (w, args) => (path === PATHS[0] ? w.call(tool, args) : w.execute(tool, args))))
    }
  }
}

const refusalOf = (result, code) => {
  assert.equal(result?.ok, false, 'the call is refused')
  assert.equal(result.code, code)
}

export function registerRequiredTaskStartCases() {
  // ---------------------------------------------------------------- C1: who is offered a start
  caseTest(ID, 'C1 DT', 'main\'s mount offers every listed tool but the two starts; a task scope\'s and a Project scope\'s mount offer session_start and never the watchdog start; with or without the policy', async () => {
    assert.ok(TASK_STARTS.includes(MCP.tools.sessionStart) && PROJECT_STARTS.includes(MCP.tools.sessionStart), 'the contracts offer session_start to a task and a Project scope')
    for (const policy of ['port', 'none']) {
      const w = await world({ policy })
      for (const tool of START_TOOLS) assert.equal(w.offers('main', tool), false, tool + ' is offered to main (policy ' + policy + ')')
      for (const tool of [STOP, RELEASE, GUARDED_TOOL, MCP.tools.sessionsList]) assert.equal(w.offers('main', tool), true, tool + ' is still offered to main (policy ' + policy + ')')
      for (const kind of ['task', 'project']) {
        const starts = kind === 'task' ? TASK_STARTS : PROJECT_STARTS
        for (const tool of START_TOOLS) assert.equal(w.offers(kind, tool), starts.includes(tool), tool + ' on the ' + kind + ' scope (policy ' + policy + ')')
      }
      assert.equal(w.offers('task', MCP.tools.sessionsList), false, 'a task scope is not offered sessions_list')
    }
    // The scoped client still reaches both starts through the required start (check, start, attach).
    const w = await world()
    for (const tool of START_TOOLS) assert.equal((await w.call(tool, { ...START_ARGS, taskId: 't1' })).ok, true, tool + ' through the scoped client')
    assert.equal(w.portCalls('attach').length, START_TOOLS.length)
  })

  caseTest(ID, 'C1 EP', 'a Project scope\'s start takes the same required path, its check and attach carrying the Project\'s trusted projectId (never an argument) and the connector seeing neither taskId nor stepId', async () => {
    for (const tool of PROJECT_STARTS) {
      const w = await world()
      const result = await w.execute(tool, { ...START_ARGS, taskId: 't1', stepId: 's1' }, 'project')
      assert.equal(result.ok, true, show(result))
      assert.deepEqual(w.order.map((entry) => (entry.at === 'link' ? entry.name : entry.at)), ['check', tool, 'attach'])
      assert.deepEqual(w.portCalls('check')[0].args, { taskId: 't1', stepId: 's1', projectId: PROJECT_ID })
      assert.deepEqual(w.portCalls('attach')[0].args, { taskId: 't1', stepId: 's1', ...TARGET, sessionId: SESSION, projectId: PROJECT_ID })
      assert.deepEqual(w.link.sent(tool)[0].args, { ...START_ARGS }, 'the connector sees no taskId or stepId')
      const refused = await world({ port: { attach: { ok: false, code: TASK_START.refusal.alreadyBound } } })
      refusalOf(await refused.execute(tool, { ...START_ARGS, taskId: 't1' }, 'project'), TASK_START.refusal.alreadyBound)
      assert.deepEqual(refused.link.calls.map((entry) => entry.name), [tool, STOP, RELEASE], 'a refused attach is undone')
    }
  })

  // ---------------------------------------------------------------- R1: taskId
  caseTest(ID, 'R1 EP/BVA', 'a missing or blank taskId is refused invalid-arguments on field taskId, before the port and the link', each(async (tool, start) => {
    const blanks = [{}, { taskId: undefined }, { taskId: null }, { taskId: 7 }, { taskId: '' }, { taskId: ' ' }, { taskId: '\t\n ' }, { taskId: ['t'] }]
    for (const policy of ['port', 'none']) {
      for (const blank of blanks) {
        const w = await world({ policy })
        const result = await start(w, { ...START_ARGS, ...blank, stepId: 's1' })
        refusalOf(result, MCP.refusal.invalidArguments)
        assert.equal(result.field, TASK_START.args.taskId, 'the refusal names the taskId field')
        assert.deepEqual(w.order, [], 'nothing asked or sent for ' + show(blank) + ' (policy ' + policy + ')')
        assert.deepEqual(w.link.calls, [], 'the link saw nothing')
      }
    }
    // Boundary: one visible character is a taskId; it reaches the port.
    const w = await world()
    await start(w, { ...START_ARGS, taskId: 'x' })
    assert.equal(w.portCalls('check').length, 1)
  }))

  // ---------------------------------------------------------------- R2: no port
  caseTest(ID, 'R2 DT', 'no policy, a policy whose port() gives none, or a lookup that throws: board-not-loaded, retryable, nothing called', each(async (tool, start) => {
    assert.ok(TASK_START.retryable.includes(TASK_START.refusal.boardNotLoaded), 'the contract lists board-not-loaded as retryable')
    for (const policy of ['none', 'empty', 'throws']) {
      const w = await world({ policy })
      const result = await start(w, { ...START_ARGS, taskId: 't1' })
      refusalOf(result, TASK_START.refusal.boardNotLoaded)
      assert.deepEqual(w.order, [], 'policy ' + policy + ': no port call and no connector call')
      assert.deepEqual(w.link.calls, [], 'policy ' + policy + ': the link saw nothing')
    }
  }))

  caseTest(ID, 'R2 ST', 'the port is looked up per call: absent -> registered -> withdrawn', each(async (tool, start) => {
    const w = await world({ policy: 'empty' })
    refusalOf(await start(w, { ...START_ARGS, taskId: 't1' }), TASK_START.refusal.boardNotLoaded)
    assert.deepEqual(w.order, [])
    w.state.held = w.port
    const started = await start(w, { ...START_ARGS, taskId: 't1' })
    assert.equal(started.ok, true, 'a registered port lets the checked start through')
    assert.equal(started.sessionId, SESSION)
    w.state.held = undefined
    const before = w.order.length
    refusalOf(await start(w, { ...START_ARGS, taskId: 't1' }), TASK_START.refusal.boardNotLoaded)
    assert.equal(w.order.length, before, 'a withdrawn port refuses again and calls nothing')
  }))

  // ---------------------------------------------------------------- R3: check first
  caseTest(ID, 'R3 DT', 'port.check runs before the connector; a refusal passes on unchanged and calls neither start, stop nor release', each(async (tool, start) => {
    for (const code of CHECK_REFUSALS) {
      const w = await world({ port: { check: { ok: false, code, field: TASK_START.args.stepId } } })
      const result = await start(w, { ...START_ARGS, taskId: 't1', stepId: 's1' })
      refusalOf(result, code)
      assert.equal(result.field, TASK_START.args.stepId, 'the port refusal field is kept')
      assert.deepEqual(w.link.calls, [], code + ': no start, stop or release')
      assert.equal(w.portCalls('attach').length, 0)
    }
    // A check that throws refuses as well, and sends nothing.
    const thrown = await world({ port: { checkThrows: true } })
    refusalOf(await start(thrown, { ...START_ARGS, taskId: 't1' }), MCP.refusal.operationFailed)
    assert.deepEqual(thrown.link.calls, [])
    // A check answer that is neither ok nor a refusal with a code refuses too.
    const malformed = await world({ port: { check: { ok: 'yes' } } })
    assert.equal((await start(malformed, { ...START_ARGS, taskId: 't1' })).ok, false)
    assert.deepEqual(malformed.link.calls, [])
    // A passing check comes first, then the start, then the attach.
    const w = await world()
    await start(w, { ...START_ARGS, taskId: 't1' })
    assert.deepEqual(w.order.map((entry) => (entry.at === 'link' ? entry.name : entry.at)), ['check', tool, 'attach'])
  }))

  // ---------------------------------------------------------------- R4: strip
  caseTest(ID, 'R4 EP', 'taskId and stepId are stripped before the connector call; the other arguments reach it unchanged', each(async (tool, start) => {
    for (const task of [{ taskId: 't1' }, { taskId: 't1', stepId: 's1' }]) {
      const w = await world()
      await start(w, { ...START_ARGS, ...task })
      const sent = w.link.sent(tool)
      assert.equal(sent.length, 1)
      assert.deepEqual(sent[0].args, { ...START_ARGS }, 'the connector sees no taskId or stepId')
      assert.deepEqual(w.portCalls('check')[0].args, task, 'the check got the task and step as given')
    }
  }))

  // ---------------------------------------------------------------- R5: attach
  caseTest(ID, 'R5 DT', 'a start with a session id is attached with taskId, stepId, the bridge target epoch and the session', each(async (tool, start) => {
    const w = await world()
    const result = await start(w, { ...START_ARGS, taskId: 't1', stepId: 's1' })
    assert.equal(result.ok, true)
    assert.equal(result.sessionId, SESSION, 'the start answer is returned')
    assert.deepEqual(w.portCalls('attach').map((entry) => entry.args), [{ taskId: 't1', stepId: 's1', ...TARGET, sessionId: SESSION }])
    assert.deepEqual(w.link.calls.map((entry) => entry.name), [tool], 'no cleanup after a good attach')
    // Without a step the attach names none.
    const noStep = await world()
    await start(noStep, { ...START_ARGS, taskId: 't1' })
    assert.deepEqual(noStep.portCalls('attach')[0].args, { taskId: 't1', ...TARGET, sessionId: SESSION })
  }))

  caseTest(ID, 'R5 EP', 'a start without a session id is returned as is: no attach, no stop, no release', each(async (tool, start) => {
    const answers = [
      { ok: false, code: MCP.refusal.forbidden },
      { ok: true },
      { ok: true, sessionId: '' },
      { ok: true, sessionId: 42 },
    ]
    for (const startAnswer of answers) {
      const w = await world({ startAnswer })
      const result = await start(w, { ...START_ARGS, taskId: 't1' })
      assert.deepEqual(result, startAnswer, 'the start answer is returned')
      assert.equal(w.portCalls('attach').length, 0, show(startAnswer) + ': no attach')
      assert.deepEqual(w.link.calls.map((entry) => entry.name), [tool], show(startAnswer) + ': no cleanup')
    }
  }))

  // ---------------------------------------------------------------- R6: undo
  caseTest(ID, 'R6 DT', 'a refused attach is undone by session_stop then session_release; the error keeps the attach code and names the session', each(async (tool, start) => {
    for (const code of [TASK_START.refusal.alreadyBound, TASK_START.refusal.taskClosed, 'STEP_NOT_OPEN']) {
      const w = await world({ port: { attach: { ok: false, code, field: TASK_START.args.taskId } } })
      const result = await start(w, { ...START_ARGS, taskId: 't1' })
      refusalOf(result, code)
      assert.equal(result.sessionId, SESSION, 'the error names the leftover session')
      assert.equal(result.field, TASK_START.args.taskId, 'the attach refusal field is kept')
      const calls = w.link.calls
      assert.deepEqual(calls.map((entry) => entry.name), [tool, STOP, RELEASE], 'start, then stop, then release')
      for (const cleanup of calls.slice(1)) assert.equal(cleanup.args.sessionId, SESSION, cleanup.name + ' names the started session')
      assert.ok(typeof calls[2].args.reason === 'string' && calls[2].args.reason.trim() !== '', 'the release carries the reason the connector requires')
    }
  }))

  caseTest(ID, 'R6 EP', 'an attach that throws is undone too; a failed stop still releases, and the error still names the session', each(async (tool, start) => {
    const thrown = await world({ port: { attachThrows: true } })
    const failed = await start(thrown, { ...START_ARGS, taskId: 't1' })
    refusalOf(failed, MCP.refusal.operationFailed)
    assert.equal(failed.sessionId, SESSION)
    assert.deepEqual(thrown.link.calls.map((entry) => entry.name), [tool, STOP, RELEASE])

    const stopRefused = await world({
      port: { attach: { ok: false, code: TASK_START.refusal.alreadyBound } },
      cleanupAnswer: { [STOP]: { ok: false, code: MCP.refusal.operationFailed } },
    })
    const result = await start(stopRefused, { ...START_ARGS, taskId: 't1' })
    refusalOf(result, TASK_START.refusal.alreadyBound)
    assert.equal(result.sessionId, SESSION)
    assert.deepEqual(stopRefused.link.calls.map((entry) => entry.name), [tool, STOP, RELEASE], 'release is still tried after a failed stop')
  }))

  // ---------------------------------------------------------------- R7: the two policies side by side
  caseTest(ID, 'R7 DT', 'the high-risk guard still wraps its own tools and never sees a start; both start tools take the task path', async () => {
    const seen = []
    const guard = {
      tools: [GUARDED_TOOL],
      argument: 'userApproval',
      schema: { type: 'object' },
      async guard(name, args, send) {
        seen.push(name)
        if (args.userApproval === undefined) return { ok: false, code: 'fbtest-guard-refusal' }
        const { userApproval: _ref, ...rest } = args
        return send(rest)
      },
    }
    const w = await world({ guard })
    const refused = await w.call(GUARDED_TOOL, { sessionId: SESSION, approvalId: 'a1' })
    assert.equal(refused.code, 'fbtest-guard-refusal', 'the guard still refuses its tool')
    assert.deepEqual(w.link.calls, [], 'nothing sent on the guard refusal')
    const allowed = await w.call(GUARDED_TOOL, { sessionId: SESSION, approvalId: 'a1', userApproval: { cardId: 'c', questionId: 'q' } })
    assert.equal(allowed.ok, true)
    assert.equal(w.link.sent(GUARDED_TOOL)[0].args.userApproval, undefined, 'the guard strips its own argument')
    assert.deepEqual(w.portCalls('check'), [], 'the task policy does not touch the guarded tool')
    for (const tool of START_TOOLS) {
      refusalOf(await w.call(tool, { ...START_ARGS }), MCP.refusal.invalidArguments)
      assert.equal((await w.call(tool, { ...START_ARGS, taskId: 't1' })).ok, true)
    }
    assert.deepEqual(seen, [GUARDED_TOOL, GUARDED_TOOL], 'the guard saw only its own tool')
    assert.equal(w.portCalls('check').length, START_TOOLS.length, 'each start tool took the task path')
    assert.equal(w.portCalls('attach').length, START_TOOLS.length)

    // A guard on other tools cannot open a start: without a task policy every start is still refused.
    const noPolicy = await world({ policy: 'none', guard })
    for (const tool of START_TOOLS) refusalOf(await noPolicy.call(tool, { ...START_ARGS, taskId: 't1' }), TASK_START.refusal.boardNotLoaded)
    assert.deepEqual(noPolicy.link.calls, [])
  })

  caseTest(ID, 'R7 EP', 'a non-start tool is untouched by the task policy, and the policy is a wiring error without port() or the target epoch', async () => {
    const w = await world({ policy: 'none' })
    const listedAnswer = await w.facade.bridge('fbtest-plugin', [MCP.tools.sessionsList]).call(MCP.tools.sessionsList, { limit: 1 })
    assert.equal(listedAnswer.ok, true, 'a non-start tool is sent without a task or a port')
    assert.equal(w.link.sent(MCP.tools.sessionsList).length, 1)
    const mod = await importBound(SUBJECT.entry)
    const link = new FakeLink({ tools: LISTED_TOOLS })
    assert.throws(() => mod[SUBJECT.factory]({ link, taskStart: { port: () => undefined } }), TypeError, 'no target epoch')
    assert.throws(() => mod[SUBJECT.factory]({ link, taskStart: { port: () => undefined }, target: { targetId: 't' } }), TypeError, 'no endpointEpoch')
    assert.throws(() => mod[SUBJECT.factory]({ link, taskStart: {}, target: TARGET }), TypeError, 'no port()')
  })

  // ---------------------------------------------------------------- R8: the offered schema
  caseTest(ID, 'R8 EP', 'each start tool is offered with the listed schema plus taskId (required string) and stepId (optional string), with or without the policy', async (t) => {
    const schemas = Object.fromEntries(START_TOOLS.map((tool) => [tool, START_SCHEMA]))
    for (const policy of ['port', 'none']) {
      const w = await world({ policy, schemas })
      for (const [kind, starts] of [['task', TASK_STARTS], ['project', PROJECT_STARTS]]) for (const tool of starts) {
        await t.test(tool + ' on the ' + kind + ' scope (policy ' + policy + ')', () => {
          assert.deepEqual(requiredAsSet(w.parameters(tool, kind)), requiredAsSet(START_OFFERED))
        })
      }
    }
  })

  caseTest(ID, 'R8 BVA', 'the listed schema\'s required names: absent or empty -> [taskId]; one naming taskId keeps it once; no listed properties -> exactly taskId and stepId', async (t) => {
    const rows = [
      ['required absent', { type: 'object', properties: {} }, { type: 'object', properties: TASK_PROPERTIES, required: [TASK_START.args.taskId] }],
      ['required empty', { type: 'object', properties: {}, required: [] }, { type: 'object', properties: TASK_PROPERTIES, required: [TASK_START.args.taskId] }],
      ['required names taskId', { type: 'object', properties: {}, required: [TASK_START.args.taskId] }, { type: 'object', properties: TASK_PROPERTIES, required: [TASK_START.args.taskId] }],
      ['properties absent', { type: 'object' }, { type: 'object', properties: TASK_PROPERTIES, required: [TASK_START.args.taskId] }],
    ]
    for (const [label, listedSchema, expected] of rows) {
      const w = await world({ schemas: Object.fromEntries(START_TOOLS.map((tool) => [tool, listedSchema])) })
      for (const tool of TASK_STARTS) {
        await t.test(tool + ' (' + label + ')', () => assert.deepEqual(w.parameters(tool), expected))
      }
    }
  })

  caseTest(ID, 'R8 DT', 'every other tool is offered to main with its listed schema; the guard adds only its own optional argument to its own tool, and none to a start', async () => {
    const others = [STOP, RELEASE, GUARDED_TOOL, MCP.tools.sessionsList]
    const schemas = Object.fromEntries([...START_TOOLS, ...others].map((tool) => [tool, START_SCHEMA]))
    const plain = await world({ schemas })
    for (const tool of others) assert.deepEqual(plain.parameters(tool, 'main'), START_SCHEMA, tool + ' is offered to main as listed')

    const argument = 'userApproval'
    const guardSchema = { type: 'object' }
    const w = await world({ schemas, guard: { tools: [GUARDED_TOOL], argument, schema: guardSchema, guard: (_name, args, send) => send(args) } })
    assert.deepEqual(w.parameters(GUARDED_TOOL, 'main'), { ...START_SCHEMA, properties: { ...START_SCHEMA.properties, [argument]: guardSchema } },
      'main\'s guarded tool gets the guard\'s argument, optional, and no task argument')
    for (const tool of TASK_STARTS) {
      const parameters = w.parameters(tool)
      assert.equal(parameters.properties[argument], undefined, tool + ' got the guard\'s argument')
      assert.deepEqual(requiredAsSet(parameters), requiredAsSet(START_OFFERED), tool + ' still has the task arguments next to a guard')
    }
  })
}

/** R8: a listed start schema with its own property and required name, and what the model is offered for it. */
const TASK_PROPERTIES = Object.freeze({ [TASK_START.args.taskId]: { type: 'string' }, [TASK_START.args.stepId]: { type: 'string' } })
const START_SCHEMA = Object.freeze({ type: 'object', properties: { folder: { type: 'string' }, title: { type: 'string' } }, required: ['folder'], additionalProperties: false })
const START_OFFERED = Object.freeze({ ...START_SCHEMA, properties: { ...START_SCHEMA.properties, ...TASK_PROPERTIES }, required: ['folder', TASK_START.args.taskId] })
/** `required` compared as a set: its order carries no meaning. */
const requiredAsSet = (schema) => (Array.isArray(schema?.required) ? { ...schema, required: [...schema.required].sort() } : schema)