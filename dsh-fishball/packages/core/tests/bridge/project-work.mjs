/**
 * PROJECT_WORK, the bridge half (owner, 2026-12-21; contracts 'PROJECT_WORK', 'TASK_START', 'TASK_WORK'; core's façade
 * 'createBridge(...).mountProject(tools, projectOf)'). Black-box rows over the model's mounted Project tools, with a fake
 * link (fakes.mjs) and a fake task port; no DSH and no connector. Written by the test subagent from the requirement only.
 *
 * Requirement restated (call rules in order; nothing goes to the port's check / attach / workSession or the link before a
 * refusal):
 *   M  a Project scope is offered exactly the PROJECT_WORK tools the target lists (Watchdog's start only when listed),
 *      under the names main's scope gets; never an answer, prompt, grant, workspace_create, inbox or pairing tool;
 *      projectOf must be a function; the mount answers a disposer;
 *   R1 projectOf(exec) gives no Project (undefined, null, '', a non-string) or throws -> project-not-owned;
 *   R2 workspaces_list / models_list / presets_list need no taskId and are sent as is;
 *   R3 every other tool needs taskId (missing / blank -> invalid-arguments, field taskId); no port -> board-not-loaded;
 *      port.taskProjectId(taskId) must equal the caller's Project, else task-not-in-project (another Project's, Default's,
 *      unknown); a throwing taskProjectId -> operation-failed;
 *   R4 a start: port.check({taskId, stepId?, projectId}), the start without taskId / stepId / projectId, then
 *      port.attach({taskId, stepId?, targetId, endpointEpoch, sessionId, projectId}); root's start carries no projectId;
 *   R5 a follow-up: port.workSession({taskId, stepId?, targetId, endpointEpoch, sessionId, projectId}) admits it first
 *      (its refusal is answered, nothing sent); the call goes out without taskId / stepId / projectId;
 *   R6 sessions_list {taskId, limit?}: the connector is asked with limit 100 and without taskId; its sessions are kept
 *      where port.workOwner({targetId, endpointEpoch, sessionId}).taskId === taskId, then cut to the caller's limit; a
 *      limit that is not a non-negative safe integer -> invalid-arguments (field limit), nothing sent; a refused or
 *      non-ok connector answer is returned unchanged;
 *   S  schemas: starts and follow-ups gain taskId (required) and stepId (optional); sessions_list gains only taskId
 *      (required); the discovery listings are offered as listed.
 * Techniques: EP (tool classes: start / follow-up / list / discovery; caller answers), BVA (taskId blank / one character;
 * limit -1, 0, 1, own count, above it, 2^53), decision tables (caller x task Project x port), state transitions (the
 * caller's Project and the task's Project changing between calls; the port withdrawn).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { importBound } from 'fishball-test-helpers/bind'
import { MCP, PROJECT_WORK, TASK_START, TASK_WORK } from '../../contracts/constants.js'
import { SUBJECT } from './constants.mjs'
import { FakeLink } from './fakes.mjs'
import { CORE_TOOL_VISIBILITY } from '../support/targets-oracle.mjs'

const ID = 'PROJWORK-BRIDGE'
const STARTS = Object.freeze(Object.values(TASK_START.tools))
const FOLLOW_UPS = Object.freeze([MCP.tools.sessionMessage, MCP.tools.sessionRedirect, MCP.tools.sessionRead, MCP.tools.sessionStop, MCP.tools.sessionRelease])
const LIST = MCP.tools.sessionsList
const DISCOVERY = Object.freeze([MCP.tools.workspacesList, MCP.tools.modelsList, MCP.tools.presetsList])
const TASK_TOOLS = Object.freeze([...STARTS, ...FOLLOW_UPS, LIST])
const OFFERED = Object.freeze([...TASK_TOOLS, ...DISCOVERY])
/** Everything the requirement keeps from a Project ("nothing else from the target"). */
const WITHHELD = Object.freeze([
  MCP.tools.approvalAnswer, MCP.tools.questionAnswer, MCP.tools.approvalsList, MCP.tools.promptsList, MCP.tools.promptAnswer,
  MCP.tools.grantsList, MCP.tools.grantRevoke, MCP.tools.workspaceCreate, MCP.tools.inboxPoll, MCP.tools.inboxAck, MCP.tools.pair,
  MCP.tools.attachmentPut, MCP.tools.attachmentRead,
])
const CODE = Object.freeze({
  notProject: 'project-not-owned', notInProject: 'task-not-in-project', invalid: MCP.refusal.invalidArguments,
  failed: MCP.refusal.operationFailed, boardNotLoaded: TASK_START.refusal.boardNotLoaded, notBound: TASK_WORK.refusal.notBound,
})
/** The connector's own sessions_list maximum the requirement names. */
const LIST_MAX = 100
const FIELD = Object.freeze({ taskId: 'taskId', stepId: 'stepId', projectId: 'projectId', limit: 'limit', sessionId: 'sessionId' })

const TARGET = Object.freeze({ targetId: 'fbtest-pw-target', endpointEpoch: 'fbtest-pw-epoch' })
const OWN = 'p_fbtest_own'
const OTHER = 'p_fbtest_other'
const DEFAULT = 'p_default'
const TASK = Object.freeze({ own: 't_fbtest_own', own2: 't_fbtest_own2', other: 't_fbtest_other', root: 't_fbtest_root', unknown: 't_fbtest_unknown' })
const WORKER = 'fbtest-pw-worker'
const STARTED = 'fbtest-pw-started'
const EXEC = Object.freeze({ agent: Object.freeze({ id: 'fbtest-pw-project-agent' }), callId: 'fbtest-pw-call' })
const START_ARGS = Object.freeze({ folder: 'fbtest-ws', title: 'T', message: 'M', attachments: [] })
/** Each tool's own (connector) arguments. */
const own = (name) => (STARTS.includes(name) ? { ...START_ARGS } : name === LIST || DISCOVERY.includes(name) ? {} : { sessionId: WORKER, message: 'fbtest', reason: 'fbtest' })
const show = (value) => JSON.stringify(value) ?? String(value)

const listed = (name, inputSchema = { type: 'object', properties: {}, additionalProperties: true }) => ({ name, inputSchema })
const ALL_LISTED = Object.freeze([...new Set([...Object.values(MCP.tools), ...STARTS])])

/** The workers the fake connector lists: own-task workers, a second own task's, another task's and an unbound one. */
const SESSIONS = Object.freeze([
  { sessionId: 'w-own-1', owner: TASK.own }, { sessionId: 'w-other-1', owner: TASK.other }, { sessionId: 'w-own-2', owner: TASK.own },
  { sessionId: 'w-unbound', owner: null }, { sessionId: 'w-own2-1', owner: TASK.own2 }, { sessionId: 'w-own-3', owner: TASK.own },
])
const OWN_LISTED = (taskId) => SESSIONS.filter((s) => s.owner === taskId).map((s) => s.sessionId)

/**
 * One world: a fake link listing `tools` (every connector tool and Watchdog's start by default), a fake port whose
 * taskProjectId answers from `projects`, and the façade with the task policy over the port. `order` records every
 * port call and link call in the order they happen. 'policy': 'port' | 'empty' (port() gives none) | 'throws' | 'none'.
 */
async function world({ tools = ALL_LISTED, schemas = {}, policy = 'port', port: spec = {}, answers = {}, projectOf } = {}) {
  const order = []
  const projects = { [TASK.own]: OWN, [TASK.own2]: OWN, [TASK.other]: OTHER, [TASK.root]: DEFAULT, ...spec.projects }
  const answer = (name, value) => (args) => { order.push({ at: 'link', name, args: structuredClone(args) }); return typeof value === 'function' ? value(args) : value }
  const linkAnswers = Object.fromEntries(tools.map((name) => [name, answer(name, Object.hasOwn(answers, name) ? answers[name]
    : STARTS.includes(name) ? { ok: true, sessionId: STARTED, managed: true, running: true }
      : name === LIST ? { ok: true, sessions: SESSIONS.map(({ sessionId }) => ({ sessionId, title: 'fbtest', running: false })) }
        : { ok: true, marker: 'fbtest-pw ' + name })]))
  const link = new FakeLink({ tools: tools.map((name) => listed(name, schemas[name])), answers: linkAnswers })
  const port = {
    async check(args) { order.push({ at: 'check', args: structuredClone(args) }); return spec.check ?? { ok: true } },
    async attach(args) { order.push({ at: 'attach', args: structuredClone(args) }); return spec.attach ?? { ok: true, bindingId: 'fbtest-pw-binding' } },
    async workSession(args) { order.push({ at: 'workSession', args: structuredClone(args) }); return spec.work ?? { ok: true, bindingId: 'fbtest-pw-binding', stepId: null } },
    taskProjectId(taskId) {
      order.push({ at: 'taskProjectId', args: taskId })
      if (spec.projectThrows) throw new Error('fbtest taskProjectId failure')
      return Object.hasOwn(projects, taskId) ? projects[taskId] : null
    },
    workOwner(args) {
      order.push({ at: 'workOwner', args: structuredClone(args) })
      const hit = SESSIONS.find((s) => s.sessionId === args?.sessionId && args?.targetId === TARGET.targetId && args?.endpointEpoch === TARGET.endpointEpoch)
      return hit?.owner ? { taskId: hit.owner, stepId: null, bindingId: 'b-' + hit.sessionId } : null
    },
  }
  if (spec.noOwner) delete port.workOwner
  const state = { held: policy === 'port' ? port : undefined, project: OWN, projectOfCalls: [] }
  const lookup = policy === 'throws' ? () => { throw new Error('fbtest lookup') } : () => state.held
  const caller = projectOf ?? ((exec) => { state.projectOfCalls.push(exec); return state.project })
  const mod = await importBound(SUBJECT.entry)
  const facade = mod[SUBJECT.factory]({ link, ...(policy === 'none' ? {} : { taskStart: { port: lookup }, target: TARGET }) })
  const registry = () => {
    const definitions = []
    const removed = []
    return { definitions, removed, register(definition) { definitions.push(definition); return () => { removed.push(definition.name) } } }
  }
  const projectScope = registry()
  const rootScope = registry()
  const dispose = facade.mountProject(projectScope, caller)
  facade.mount(rootScope)
  const find = (scope, raw) => scope.definitions.find((d) => d.name === facade.offeredName(raw))
  return {
    order, link, port, state, facade, projectScope, rootScope, dispose,
    /** The Project scope's model call of listed tool `raw` with `exec`. */
    call: (raw, args, exec = EXEC) => find(projectScope, raw).execute(structuredClone(args), exec),
    root: (raw, args) => find(rootScope, raw).execute(structuredClone(args), {}),
    offered: (scope = projectScope) => scope.definitions.map((d) => d.name),
    parameters: (raw) => find(projectScope, raw)?.parameters,
    linkCalls: () => order.filter((e) => e.at === 'link'),
    portCalls: (at) => order.filter((e) => e.at === at),
    /** The port's check / attach / workSession / workOwner and every link call: what a refusal must not reach. */
    effects: () => order.filter((e) => e.at !== 'taskProjectId'),
  }
}

const refused = (result, code, field) => {
  assert.equal(result?.ok, false, 'refused: ' + show(result))
  assert.equal(result.code, code, show(result))
  if (field !== undefined) assert.equal(result.field, field, show(result))
}
const argsFor = (name, extra) => ({ ...own(name), ...extra })
const offeredNames = (w, raws) => raws.map((raw) => w.facade.offeredName(raw))
/** `required` as a set: its order carries no meaning. */
const requiredSet = (schema) => [...(schema?.required ?? [])].sort()

export function registerProjectWorkBridgeCases() {
  // ---------------------------------------------------------------- M: what is offered
  caseTest(ID, 'M EP-01', 'a Project scope is offered exactly the eight work tools and three discovery listings the target lists, none of the withheld ones; root still gets every listed tool', async () => {
    const w = await world()
    assert.deepEqual([...w.offered()].sort(), offeredNames(w, OFFERED).sort(), 'the Project offer')
    for (const raw of WITHHELD) assert.equal(w.offered().includes(w.facade.offeredName(raw)), false, raw + ' is never offered to a Project')
    // The link's own mailbox and pairing tools are withheld from every model, root's included (F-FACADE).
    for (const raw of [...OFFERED, ...WITHHELD].filter((n) => !CORE_TOOL_VISIBILITY.linkOwned.includes(n))) assert.ok(w.offered(w.rootScope).includes(w.facade.offeredName(raw)), 'root keeps ' + raw)
  })

  caseTest(ID, 'M EP-02', 'only what the target lists: without Watchdog\'s start (and without session_redirect) neither is offered; a target listing nothing of them offers nothing', async () => {
    const tools = ALL_LISTED.filter((n) => n !== TASK_START.tools.watchdogSessionStart && n !== MCP.tools.sessionRedirect)
    const w = await world({ tools })
    const wanted = OFFERED.filter((n) => tools.includes(n))
    assert.deepEqual([...w.offered()].sort(), offeredNames(w, wanted).sort())
    const bare = await world({ tools: WITHHELD })
    assert.deepEqual(bare.offered(), [], 'nothing of the Project set is listed, nothing is offered')
  })

  caseTest(ID, 'M EP-03', 'mountProject needs projectOf as a function (TypeError otherwise); it answers a disposer that withdraws every Project tool', async () => {
    const w = await world()
    for (const projectOf of [undefined, null, OWN, {}, 42]) {
      assert.throws(() => w.facade.mountProject({ register: () => () => {} }, projectOf), TypeError, 'projectOf ' + show(projectOf))
    }
    assert.equal(typeof w.dispose, 'function')
    await w.dispose()
    assert.deepEqual([...w.projectScope.removed].sort(), [...w.offered()].sort(), 'each offered tool is withdrawn')
  })

  // ---------------------------------------------------------------- R1: the caller's Project
  caseTest(ID, 'R1 DT', 'no own Project (undefined, null, empty, a non-string) or a throwing projectOf: project-not-owned on every offered tool, nothing asked or sent; projectOf sees the call\'s exec', async (t) => {
    const answers = [['undefined', () => undefined], ['null', () => null], ['empty', () => ''], ['number', () => 7], ['throws', () => { throw new Error('fbtest projectOf') }]]
    for (const [label, projectOf] of answers) {
      for (const raw of OFFERED) {
        await t.test(label + ' x ' + raw, async () => {
          const w = await world({ projectOf })
          refused(await w.call(raw, argsFor(raw, { taskId: TASK.own })), CODE.notProject)
          assert.deepEqual(w.order, [], 'no port read, no check, no link call')
          assert.deepEqual(w.link.calls, [])
        })
      }
    }
    const w = await world()
    await w.call(MCP.tools.workspacesList, {})
    assert.equal(w.state.projectOfCalls.at(-1), EXEC, 'projectOf reads the very exec of the call')
  })

  // ---------------------------------------------------------------- R2: discovery
  caseTest(ID, 'R2 EP', 'the discovery listings need no taskId, read no port and are sent as is, with or without a board port', async () => {
    for (const policy of ['port', 'none']) {
      for (const raw of DISCOVERY) {
        const w = await world({ policy })
        const args = { fbtestArg: 'x' }
        const result = await w.call(raw, args)
        assert.equal(result?.ok, true, raw + ': ' + show(result))
        assert.deepEqual(w.link.sent(raw).map((c) => c.args), [args], raw + ' sent once, arguments unchanged (' + policy + ')')
        assert.deepEqual(w.order.filter((e) => e.at !== 'link'), [], raw + ': no port call')
      }
    }
  })

  // ---------------------------------------------------------------- R3: taskId, port, task's Project
  caseTest(ID, 'R3 EP/BVA', 'a missing or blank taskId is invalid-arguments on field taskId for every task tool, nothing asked or sent; one character reaches the port', async () => {
    const blanks = [{}, { taskId: undefined }, { taskId: null }, { taskId: 7 }, { taskId: '' }, { taskId: ' ' }, { taskId: '\t\n ' }, { taskId: ['t'] }]
    for (const raw of TASK_TOOLS) {
      for (const blank of blanks) {
        const w = await world()
        refused(await w.call(raw, argsFor(raw, blank)), CODE.invalid, FIELD.taskId)
        assert.deepEqual(w.effects(), [], raw + ' ' + show(blank) + ': nothing asked or sent')
      }
      const one = await world({ port: { projects: { x: OWN } } })
      await one.call(raw, argsFor(raw, { taskId: 'x' }))
      assert.deepEqual(one.portCalls('taskProjectId').map((e) => e.args), ['x'], raw + ': a one-character taskId is looked up')
    }
  })

  caseTest(ID, 'R3 DT port', 'no policy, a policy without a port, or a lookup that throws: board-not-loaded on every task tool, nothing sent', async () => {
    for (const policy of ['none', 'empty', 'throws']) {
      for (const raw of TASK_TOOLS) {
        const w = await world({ policy })
        refused(await w.call(raw, argsFor(raw, { taskId: TASK.own })), CODE.boardNotLoaded)
        assert.deepEqual(w.order, [], policy + ' ' + raw + ': nothing asked or sent')
      }
    }
  })

  caseTest(ID, 'R3 DT task', 'a task of another Project, of Default, or unknown is task-not-in-project before any check, workSession or connector call; a throwing taskProjectId is operation-failed with nothing sent', async () => {
    for (const raw of TASK_TOOLS) {
      for (const taskId of [TASK.other, TASK.root, TASK.unknown]) {
        const w = await world()
        refused(await w.call(raw, argsFor(raw, { taskId, stepId: 's1' })), CODE.notInProject)
        assert.deepEqual(w.effects(), [], raw + ' ' + taskId + ': nothing asked or sent')
      }
      const thrown = await world({ port: { projectThrows: true } })
      refused(await thrown.call(raw, argsFor(raw, { taskId: TASK.own })), CODE.failed)
      assert.deepEqual(thrown.effects(), [], raw + ': a throwing taskProjectId sends nothing')
    }
  })

  // ---------------------------------------------------------------- R4: starts
  caseTest(ID, 'R4 DT', 'a start: check {taskId, stepId?, projectId}, the start without taskId/stepId/projectId, attach {taskId, stepId?, target epoch, sessionId, projectId}, in that order', async () => {
    for (const raw of STARTS) {
      for (const step of [{}, { stepId: 's1' }]) {
        const w = await world()
        const result = await w.call(raw, argsFor(raw, { taskId: TASK.own, ...step }))
        assert.equal(result?.ok, true, show(result))
        assert.equal(result.sessionId, STARTED, 'the start answer is returned')
        assert.deepEqual(w.effects().map((e) => (e.at === 'link' ? e.name : e.at)), ['check', raw, 'attach'])
        assert.deepEqual(w.portCalls('check')[0].args, { taskId: TASK.own, ...step, projectId: OWN })
        assert.deepEqual(w.link.sent(raw)[0].args, { ...START_ARGS }, 'the connector sees no taskId, stepId or projectId')
        assert.deepEqual(w.portCalls('attach')[0].args, { taskId: TASK.own, ...step, ...TARGET, sessionId: STARTED, projectId: OWN })
      }
    }
  })

  caseTest(ID, 'R4 EP', 'the port\'s check refusal (e.g. task-not-in-project after a move) is answered unchanged with nothing sent; a refused attach is undone by stop then release', async () => {
    for (const raw of STARTS) {
      const check = { ok: false, code: CODE.notInProject, field: FIELD.taskId }
      const w = await world({ port: { check } })
      refused(await w.call(raw, argsFor(raw, { taskId: TASK.own })), CODE.notInProject, FIELD.taskId)
      assert.deepEqual(w.link.calls, [], raw + ': no start')
      const undone = await world({ port: { attach: { ok: false, code: CODE.notInProject, field: FIELD.taskId } } })
      const result = await undone.call(raw, argsFor(raw, { taskId: TASK.own }))
      refused(result, CODE.notInProject)
      assert.deepEqual(undone.link.calls.map((c) => c.name), [raw, ...TASK_START.cleanup], raw + ': start, stop, release')
    }
  })

  caseTest(ID, 'R4 regression', 'root\'s starts are unchanged: its check and attach carry no projectId', async () => {
    for (const raw of STARTS) {
      const w = await world()
      assert.equal((await w.root(raw, argsFor(raw, { taskId: TASK.root }))).ok, true)
      assert.deepEqual(w.portCalls('check')[0].args, { taskId: TASK.root })
      assert.deepEqual(w.portCalls('attach')[0].args, { taskId: TASK.root, ...TARGET, sessionId: STARTED })
      assert.deepEqual(w.portCalls('taskProjectId'), [], 'root asks no task Project')
    }
  })

  // ---------------------------------------------------------------- R5: follow-ups
  caseTest(ID, 'R5 DT', 'a follow-up asks workSession {taskId, stepId?, target epoch, sessionId, projectId} first; admitted, it is sent without taskId/stepId/projectId', async () => {
    for (const raw of FOLLOW_UPS) {
      for (const step of [{}, { stepId: 's1' }]) {
        const w = await world()
        const result = await w.call(raw, argsFor(raw, { taskId: TASK.own, ...step }))
        assert.equal(result?.ok, true, raw + ': ' + show(result))
        assert.deepEqual(w.effects().map((e) => (e.at === 'link' ? e.name : e.at)), ['workSession', raw])
        assert.deepEqual(w.portCalls('workSession')[0].args, { taskId: TASK.own, ...step, ...TARGET, sessionId: WORKER, projectId: OWN })
        assert.deepEqual(w.link.sent(raw)[0].args, own(raw), raw + ': the connector sees no taskId, stepId or projectId')
      }
    }
  })

  caseTest(ID, 'R5 EP', 'a worker the task does not hold (started by someone else, another task\'s) is answered WORK_SESSION_NOT_BOUND unchanged and nothing is sent; so is the board\'s task-not-in-project', async () => {
    for (const raw of FOLLOW_UPS) {
      for (const work of [{ ok: false, code: CODE.notBound, field: FIELD.sessionId }, { ok: false, code: CODE.notInProject, field: FIELD.taskId }]) {
        const w = await world({ port: { work } })
        refused(await w.call(raw, argsFor(raw, { taskId: TASK.own })), work.code, work.field)
        assert.deepEqual(w.link.calls, [], raw + ' ' + work.code + ': nothing sent')
      }
    }
  })

  // ---------------------------------------------------------------- R6: sessions_list
  caseTest(ID, 'R6 DT', 'sessions_list asks the connector for 100 without taskId and keeps only the task\'s own workers (workOwner on this target epoch), in the listed order', async () => {
    for (const taskId of [TASK.own, TASK.own2]) {
      const w = await world()
      const result = await w.call(LIST, { taskId })
      assert.equal(result?.ok, true, show(result))
      assert.deepEqual(result.sessions.map((s) => s.sessionId), OWN_LISTED(taskId), taskId + ': only its own workers')
      assert.deepEqual(w.link.sent(LIST).map((c) => c.args), [{ [FIELD.limit]: LIST_MAX }], 'the connector maximum, no taskId')
      for (const e of w.portCalls('workOwner')) assert.deepEqual(Object.keys(e.args).sort(), ['endpointEpoch', 'sessionId', 'targetId'])
      assert.deepEqual(w.portCalls('check').concat(w.portCalls('workSession')), [], 'the list starts nothing and reads no binding by task')
    }
  })

  caseTest(ID, 'R6 BVA', 'the caller\'s limit cuts after filtering (0, 1, own count, above it); the connector is still asked for 100', async () => {
    const ownIds = OWN_LISTED(TASK.own)
    for (const limit of [0, 1, ownIds.length - 1, ownIds.length, ownIds.length + 1, LIST_MAX, Number.MAX_SAFE_INTEGER]) {
      const w = await world()
      const result = await w.call(LIST, { taskId: TASK.own, limit })
      assert.deepEqual(result.sessions.map((s) => s.sessionId), ownIds.slice(0, limit), 'limit ' + limit)
      assert.deepEqual(w.link.sent(LIST)[0].args, { [FIELD.limit]: LIST_MAX }, 'limit ' + limit + ': asked for the maximum')
    }
  })

  caseTest(ID, 'R6 EP limit', 'a limit that is not a non-negative safe integer is invalid-arguments on field limit, nothing sent', async () => {
    for (const limit of [-1, 1.5, '2', null, Number.NaN, Infinity, 2 ** 53, true, [1]]) {
      const w = await world()
      refused(await w.call(LIST, { taskId: TASK.own, limit }), CODE.invalid, FIELD.limit)
      assert.deepEqual(w.link.calls, [], 'limit ' + show(limit) + ': nothing sent')
    }
  })

  caseTest(ID, 'R6 EP answer', 'a refused or non-ok connector answer is returned unchanged; a port without workOwner refuses with nothing sent', async () => {
    for (const answer of [{ ok: false, code: MCP.refusal.forbidden }, { ok: false, code: 'fbtest-other', reason: 'x' }]) {
      const w = await world({ answers: { [LIST]: answer } })
      assert.deepEqual(await w.call(LIST, { taskId: TASK.own }), answer)
    }
    const w = await world({ port: { noOwner: true } })
    const result = await w.call(LIST, { taskId: TASK.own })
    assert.equal(result?.ok, false, show(result))
    assert.deepEqual(w.link.calls, [], 'no workOwner, no list')
  })

  // ---------------------------------------------------------------- S: declared schemas
  caseTest(ID, 'S EP', 'starts and follow-ups declare taskId required and stepId optional; sessions_list only taskId (required); the discovery listings as listed', async () => {
    const base = { type: 'object', properties: { fbtestOwn: { type: 'string' } }, required: ['fbtestOwn'] }
    const w = await world({ schemas: Object.fromEntries(ALL_LISTED.map((n) => [n, base])) })
    for (const raw of [...STARTS, ...FOLLOW_UPS]) {
      const p = w.parameters(raw)
      assert.equal(p.properties.taskId?.type, 'string', raw)
      assert.equal(p.properties.stepId?.type, 'string', raw)
      assert.equal(p.properties.fbtestOwn?.type, 'string', raw + ' keeps its own property')
      assert.deepEqual(requiredSet(p), ['fbtestOwn', 'taskId'], raw)
      assert.equal(p.properties.projectId, undefined, raw + ': projectId is never an argument')
    }
    const list = w.parameters(LIST)
    assert.equal(list.properties.taskId?.type, 'string')
    assert.equal(list.properties.stepId, undefined, 'the list takes no step')
    assert.deepEqual(requiredSet(list), ['fbtestOwn', 'taskId'])
    for (const raw of DISCOVERY) assert.deepEqual(w.parameters(raw), base, raw + ' as listed')
  })

  // ---------------------------------------------------------------- ST: state over calls
  caseTest(ID, 'ST', 'own -> the caller loses its Project -> regains it; a task moved away -> refused; the port withdrawn -> board-not-loaded', async () => {
    const w = await world()
    const read = MCP.tools.sessionRead
    assert.equal((await w.call(read, argsFor(read, { taskId: TASK.own }))).ok, true)
    w.state.project = undefined
    const before = w.effects().length
    refused(await w.call(read, argsFor(read, { taskId: TASK.own })), CODE.notProject)
    w.state.project = OTHER
    refused(await w.call(read, argsFor(read, { taskId: TASK.own })), CODE.notInProject)
    assert.equal((await w.call(read, argsFor(read, { taskId: TASK.other }))).ok, true, 'now the other Project\'s task is its own')
    w.state.project = OWN
    refused(await w.call(read, argsFor(read, { taskId: TASK.other })), CODE.notInProject)
    assert.equal(w.effects().length, before + 2, 'only the admitted call asked workSession and was sent')
    w.state.held = undefined
    refused(await w.call(read, argsFor(read, { taskId: TASK.own })), CODE.boardNotLoaded)
  })
}
