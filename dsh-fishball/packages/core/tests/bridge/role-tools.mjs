/**
 * PS1-WORKER role tools, the bridge half (approved model, 2026-12-22): what main's and a Task's scope of core's façade
 * offer and send, and the plugin client that must stay as it was. Black-box rows over `createBridge(...)` with the fake
 * link and board port of ./project-work.mjs. Written by the test subagent from the requirements C2 and C3 only.
 *
 * Requirement restated:
 *   C2 a Task scope is offered session_start, session_message, session_redirect, session_read, session_stop,
 *      session_release, approval_answer, question_answer and the listings workspaces_list, models_list, presets_list, as
 *      far as the target lists them; redirect and release only reach the task's own bound worker (else the board's
 *      WORK_SESSION_NOT_BOUND, nothing sent); a listing is sent without taskId and asks the board nothing. (The taskId
 *      check itself is the S02 guard's: ../project/ps1-worker-tools.test.mjs.)
 *   C3 main is offered every listed tool except the session starts. Its session_message / session_redirect /
 *      approval_answer / question_answer / prompt_answer (DESIGN §42.11 "Whose session it is must be certain") are sent only
 *      when the board's port is held and answers, and the id is one the connector lists as managed (sessions_list: a root
 *      id): no port or an older one → board-not-loaded, a throwing read → operation-failed, an unlisted id → forbidden; a
 *      session a task holds → forbidden naming the task for an order. Nothing is sent but that list read. X12 plugin clients
 *      are unchanged.
 * AUD rows: regressions of the independent audit's findings (ps1-worker-audit-eea5733e6).
 * Techniques: EP (tools, session owner classes), decision table (owner x port shape x tool), state transitions (a session
 * taken by a task and freed; the port registered and withdrawn).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { MCP, TASK_START } from '../../contracts/constants.js'
import { CORE_TOOL_VISIBILITY } from '../support/targets-oracle.mjs'
import { world } from './project-work.mjs'

const ID = 'PS1W-BRIDGE'
const T = MCP.tools
const STARTS = Object.freeze(Object.values(TASK_START.tools))
const ORDERS = Object.freeze([T.sessionMessage, T.sessionRedirect])
const ANSWERS = Object.freeze([T.approvalAnswer, T.questionAnswer, T.promptAnswer])
const LISTINGS = Object.freeze([T.workspacesList, T.modelsList, T.presetsList])
const TASK_OFFER = Object.freeze([
  T.sessionStart, T.sessionMessage, T.sessionRedirect, T.sessionRead, T.sessionStop, T.sessionRelease, T.approvalAnswer, T.questionAnswer, ...LISTINGS,
])
const LINK_OWNED = new Set(CORE_TOOL_VISIBILITY.linkOwned)
const EVERY = Object.freeze([...new Set([...Object.values(T), ...STARTS])].filter((name) => !LINK_OWNED.has(name)))
const CODE = Object.freeze({ forbidden: 'forbidden', failed: 'operation-failed', boardNotLoaded: 'board-not-loaded', notInProject: 'task-not-in-project', stopped: 'TASK_STOPPED', notBound: 'WORK_SESSION_NOT_BOUND' })
/** Sessions of ./project-work.mjs's board: held by a task of the caller's Project, held by another Project's, held by none. */
const HELD = Object.freeze({ 'w-own-1': 't_fbtest_own', 'w-other-1': 't_fbtest_other' })
const FREE = 'w-unbound'
const TARGET = Object.freeze({ targetId: 'fbtest-pw-target', endpointEpoch: 'fbtest-pw-epoch' })
/** A subagent of a worker: the connector resolves it to its root, and never lists it. */
const SUBAGENT = 'w-own-1-subagent'
const LISTED = T.sessionsList
const argsFor = (raw, sessionId) => (ORDERS.includes(raw) ? orderArgs(sessionId)
  : raw === T.approvalAnswer ? { sessionId, approvalId: 'apr_fb_1', offerId: 'apr_fb_1:r1', answer: { decision: 'allow', risk: 'low', reason: 'fbtest' } }
    : raw === T.questionAnswer ? { sessionId, questionId: 'apr_fb_1', offerId: 'apr_fb_1:r1', answers: [] } : { sessionId, promptId: 'apr_fb_1', decision: 'allow', risk: 'low', reason: 'fbtest' })
/** The link calls but the owner rule's own list read. */
const sentOf = (w) => w.link.calls.filter((c) => c.name !== LISTED).map((c) => [c.name, c.args])
const orderArgs = (sessionId) => ({ sessionId, message: 'fbtest order' })
const after = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value))
const turns = async (done) => { for (let i = 0; i < 200 && !done(); i += 1) await after(5); assert.ok(done(), 'harness: the expected call happened') }
const show = (value) => JSON.stringify(value) ?? String(value)

/** ./project-work.mjs's world with a Task scope's mount beside its Project and main scopes. */
async function roleWorld(options) {
  const w = await world(options)
  const definitions = []
  w.facade.mountWork({ register(definition) { definitions.push(definition); return () => {} } })
  return { ...w, taskOffer: definitions.map((d) => d.name), task: (raw, args) => definitions.find((d) => d.name === w.facade.offeredName(raw)).execute(structuredClone(args), {}) }
}
const boardWrites = (w) => w.order.filter((e) => ['check', 'attach', 'workSession'].includes(e.at))

export function registerRoleToolsBridgeCases() {
  caseTest(ID, 'C2 EP offer', 'a Task scope is offered exactly its eight work tools and the three listings; a target listing only some of them offers those', async () => {
    const full = await roleWorld()
    assert.deepEqual([...full.taskOffer].sort(), TASK_OFFER.map((raw) => full.facade.offeredName(raw)).sort())
    const some = [T.sessionRedirect, T.modelsList, T.sessionsList, T.promptAnswer]
    const partial = await roleWorld({ tools: some })
    assert.deepEqual([...partial.taskOffer].sort(), [T.modelsList, T.sessionRedirect].map((raw) => partial.facade.offeredName(raw)).sort())
  })

  caseTest(ID, 'C2 DT listing', 'a Task listing is sent once without taskId / stepId, its own arguments kept, and asks the board nothing; it needs no board port', async () => {
    for (const policy of ['port', 'empty', 'none']) for (const raw of LISTINGS) {
      const w = await roleWorld({ policy })
      const result = await w.task(raw, { taskId: 't_fbtest_own', fbtestArg: 'x' })
      assert.equal(result?.ok, true, raw + ' ' + policy + ': ' + show(result))
      assert.deepEqual(w.link.calls.map((c) => [c.name, c.args]), [[raw, { fbtestArg: 'x' }]], raw + ' ' + policy)
      assert.deepEqual(w.order.filter((e) => e.at !== 'link'), [], raw + ' ' + policy + ': no board call')
    }
  })

  caseTest(ID, 'C2 DT redirect/release', 'admitted by workSession they are sent once, stripped; WORK_SESSION_NOT_BOUND is answered unchanged with nothing sent', async () => {
    for (const raw of [T.sessionRedirect, T.sessionRelease]) for (const step of [{}, { stepId: 's1' }]) {
      const own = await roleWorld()
      const args = orderArgs('w-own-1')
      assert.equal((await own.task(raw, { ...args, taskId: 't_fbtest_own', ...step }))?.ok, true, raw)
      assert.deepEqual(own.order.map((e) => [e.at === 'link' ? e.name : e.at, e.args]), [
        ['workSession', { taskId: 't_fbtest_own', ...step, ...TARGET, sessionId: 'w-own-1', ...(raw === T.sessionRedirect ? { order: true } : {}) }], [raw, args]], raw + ': asked, then sent without task fields')
      const refusal = { ok: false, code: CODE.notBound, field: 'sessionId' }
      const foreign = await roleWorld({ port: { work: refusal } })
      assert.deepEqual(await foreign.task(raw, { ...orderArgs('w-other-1'), taskId: 't_fbtest_own', ...step }), refusal, raw)
      assert.deepEqual(foreign.link.calls, [], raw + ': nothing sent')
    }
  })

  caseTest(ID, 'C3 EP offer', 'main is offered every listed tool except both session starts, with or without a board', async () => {
    for (const policy of ['port', 'none']) {
      const w = await roleWorld({ policy })
      assert.deepEqual([...w.offered(w.rootScope)].sort(), EVERY.filter((raw) => !STARTS.includes(raw)).map((raw) => w.facade.offeredName(raw)).sort(), policy)
    }
  })

  caseTest(ID, 'C3 DT owner', 'main\'s message / redirect to a session a task holds (any Project\'s) is forbidden naming that task, nothing sent; to a listed session no task holds it is sent once as given', async () => {
    for (const raw of ORDERS) {
      for (const [sessionId, taskId] of Object.entries(HELD)) {
        const w = await roleWorld()
        const result = await w.root(raw, orderArgs(sessionId))
        assert.equal(result?.ok, false, raw + ': ' + show(result))
        assert.equal(result.code, CODE.forbidden, show(result))
        assert.ok(show(result).includes(taskId), 'names the task: ' + show(result))
        assert.deepEqual(sentOf(w), [], raw + ' ' + sessionId + ': nothing sent')
        for (const e of w.portCalls('workOwner')) assert.deepEqual(e.args, { ...TARGET, sessionId }, 'the owner is read on this target epoch')
        assert.ok(w.portCalls('workOwner').length > 0, 'the owner is read')
      }
      const free = await roleWorld()
      assert.equal((await free.root(raw, orderArgs(FREE)))?.ok, true)
      assert.deepEqual(sentOf(free), [[raw, orderArgs(FREE)]], raw + ': sent once, unchanged')
    }
  })

  caseTest(ID, 'C3 DT board', 'AUD-P1-06: no port or an older port without workOwner: board-not-loaded; a throwing owner read: operation-failed; nothing sent, for every order and answer', async () => {
    const rows = [
      ['no port', { policy: 'empty' }, CODE.boardNotLoaded],
      ['older port', { port: { noOwner: true } }, CODE.boardNotLoaded], ['throwing read', {}, CODE.failed],
    ]
    for (const raw of [...ORDERS, ...ANSWERS]) for (const [label, options, code] of rows) {
      const w = await roleWorld(options)
      if (code === CODE.failed) w.port.workOwner = () => { throw new Error('fbtest owner read') }
      const result = await w.root(raw, argsFor(raw, FREE))
      assert.equal(result?.ok, false, label + ' ' + raw + ': ' + show(result))
      assert.equal(result.code, code, label + ' ' + raw + ': ' + show(result))
      assert.deepEqual(sentOf(w), [], label + ' ' + raw + ': nothing sent')
    }
  })

  caseTest(ID, 'AUD-P1-05', 'an id the connector does not list as managed (a subagent whose root is a task\'s worker, an unknown id) is forbidden, nothing sent but the list read; the same call to a listed root no task holds is sent once; for every order and answer', async () => {
    for (const raw of [...ORDERS, ...ANSWERS]) {
      for (const sessionId of [SUBAGENT, 'w-unknown']) {
        const w = await roleWorld()
        const result = await w.root(raw, argsFor(raw, sessionId))
        assert.equal(result?.code, CODE.forbidden, raw + ' ' + sessionId + ': ' + show(result))
        assert.deepEqual(sentOf(w), [], raw + ' ' + sessionId)
      }
      const w = await roleWorld()
      assert.equal((await w.root(raw, argsFor(raw, FREE)))?.ok, true, raw)
      assert.deepEqual(sentOf(w), [[raw, argsFor(raw, FREE)]], raw + ': control, sent once')
    }
  })

  caseTest(ID, 'AUD-P1-05 list', 'a refused or failed managed-session list refuses the order or answer, nothing else sent', async () => {
    for (const raw of [...ORDERS, ...ANSWERS]) for (const answer of [{ ok: false, code: 'fbtest-list-refused' }, () => { throw new Error('fbtest list') }]) {
      const w = await roleWorld({ answers: { [LISTED]: answer } })
      const result = await w.root(raw, argsFor(raw, FREE))
      assert.equal(result?.ok, false, raw + ': ' + show(result))
      assert.deepEqual(sentOf(w), [], raw)
    }
  })

  caseTest(ID, 'C3 EP others', 'main\'s other session tools on a held session are not gated by the owner (read, stop, release sent once, board not asked)', async () => {
    for (const raw of [T.sessionRead, T.sessionStop, T.sessionRelease]) {
      const w = await roleWorld()
      const args = { sessionId: 'w-own-1' }
      assert.equal((await w.root(raw, args))?.ok, true, raw)
      assert.deepEqual(w.link.calls.map((c) => [c.name, c.args]), [[raw, args]])
      assert.deepEqual(boardWrites(w), [])
    }
  })

  caseTest(ID, 'C3 ST', 'AUD-P1-06: free -> taken by a task -> detached -> port withdrawn -> registered again: main\'s message is sent, refused, sent, board-not-loaded, sent (read at each call)', async () => {
    const w = await roleWorld()
    let owner = null
    w.port.workOwner = () => owner
    const send = async () => (await w.root(T.sessionMessage, orderArgs(FREE)))
    assert.equal((await send()).ok, true, 'free')
    owner = { taskId: 't_fbtest_own', stepId: null, bindingId: 'b1' }
    assert.equal((await send()).code, CODE.forbidden, 'taken')
    owner = null
    assert.equal((await send()).ok, true, 'detached')
    w.state.held = undefined
    assert.equal((await send()).code, CODE.boardNotLoaded, 'withdrawn')
    w.state.held = w.port
    assert.equal((await send()).ok, true, 'registered again')
    assert.equal(w.link.sent(T.sessionMessage).length, 3)
  })

  caseTest(ID, 'AUD-P1-02', 'the turn is aborted while session_start is in flight: the caller gets operation-failed at once; the session that then starts is still attached, or, when the attach is refused TASK_STOPPED, stopped and released', async () => {
    for (const attach of [undefined, { ok: false, code: CODE.stopped, field: 'taskId' }]) {
      const started = Promise.withResolvers()
      const w = await roleWorld({ answers: { [T.sessionStart]: () => started.promise }, port: { attach } })
      const abort = new AbortController()
      const definitions = []
      w.facade.mountWork({ register(definition) { definitions.push(definition); return () => {} } })
      const start = definitions.find((d) => d.name === w.facade.offeredName(T.sessionStart))
      const pending = start.execute({ folder: 'fbtest-ws', title: 'T', message: 'M', attachments: [], taskId: 't_fbtest_own' }, { signal: abort.signal })
      await turns(() => w.link.sent(T.sessionStart).length === 1)
      abort.abort()
      const answer = await Promise.race([pending.catch((error) => ({ ok: false, code: error?.code, thrown: true })), after(2_000, 'timeout')])
      assert.notEqual(answer, 'timeout', 'the caller is answered while the start is still in flight')
      assert.equal(answer?.code, CODE.failed, show(answer))
      assert.deepEqual(w.portCalls('attach'), [], 'nothing to attach yet')
      started.resolve({ ok: true, sessionId: 'w-late', managed: true, running: true })
      await turns(() => (attach === undefined ? w.portCalls('attach').length === 1 : w.link.calls.length === 3))
      await after(50)
      assert.deepEqual(w.portCalls('attach').map((e) => e.args), [{ taskId: 't_fbtest_own', ...TARGET, sessionId: 'w-late' }], 'the started session is attached')
      assert.deepEqual(w.link.calls.slice(1).map((c) => [c.name, c.args.sessionId]), attach === undefined ? [] : [[T.sessionStop, 'w-late'], [T.sessionRelease, 'w-late']])
    }
  })

  caseTest(ID, 'AUD-P2-04', 'a Project\'s sessions_list whose task moves to another Project while the connector is awaited is task-not-in-project, no session shown; a task that stays is listed', async () => {
    for (const moves of [true, false]) {
      const listed = Promise.withResolvers()
      const w = await roleWorld({ answers: { [LISTED]: () => listed.promise } })
      let project = 'p_fbtest_own'
      w.port.taskProjectId = () => project
      const pending = w.call(LISTED, { taskId: 't_fbtest_own' })
      await turns(() => w.link.sent(LISTED).length === 1)
      if (moves) project = 'p_fbtest_other'
      listed.resolve({ ok: true, sessions: [{ sessionId: 'w-own-1', title: 'fbtest', running: false }] })
      const result = await pending
      if (moves) {
        assert.equal(result?.code, CODE.notInProject, show(result))
        assert.equal(show(result).includes('w-own-1'), false, 'no session shown')
      } else assert.deepEqual(result.sessions.map((s) => s.sessionId), ['w-own-1'])
    }
  })

  caseTest(ID, 'C3 X12', 'a plugin\'s scoped client is unchanged: message, redirect and both starts reach the link, also for a session a task holds', async () => {
    const w = await roleWorld()
    const client = w.facade.bridge('fbtest-plugin', [...ORDERS, ...STARTS])
    for (const raw of ORDERS) assert.equal((await client.call(raw, orderArgs('w-own-1')))?.ok, true, raw)
    for (const raw of STARTS) assert.equal((await client.call(raw, { folder: 'fbtest-ws', title: 'T', message: 'M', attachments: [], taskId: 't_fbtest_root' }))?.ok, true, raw)
    assert.deepEqual(w.link.calls.map((c) => c.name), [...ORDERS, ...STARTS])
  })
}
