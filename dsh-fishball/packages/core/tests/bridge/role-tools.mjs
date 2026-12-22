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
 *   C3 main is offered every listed tool except the session starts. Its session_message / session_redirect to a session a
 *      task holds on that target epoch (the port's workOwner is non-null) is refused forbidden naming the task, nothing
 *      sent; a session no task holds, no board, or an older port without workOwner works as before; a throwing owner read
 *      is operation-failed, nothing sent. X12 plugin clients are unchanged.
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
const LISTINGS = Object.freeze([T.workspacesList, T.modelsList, T.presetsList])
const TASK_OFFER = Object.freeze([
  T.sessionStart, T.sessionMessage, T.sessionRedirect, T.sessionRead, T.sessionStop, T.sessionRelease, T.approvalAnswer, T.questionAnswer, ...LISTINGS,
])
const LINK_OWNED = new Set(CORE_TOOL_VISIBILITY.linkOwned)
const EVERY = Object.freeze([...new Set([...Object.values(T), ...STARTS])].filter((name) => !LINK_OWNED.has(name)))
const CODE = Object.freeze({ forbidden: 'forbidden', failed: 'operation-failed', notBound: 'WORK_SESSION_NOT_BOUND' })
/** Sessions of ./project-work.mjs's board: held by a task of the caller's Project, held by another Project's, held by none. */
const HELD = Object.freeze({ 'w-own-1': 't_fbtest_own', 'w-other-1': 't_fbtest_other' })
const FREE = 'w-unbound'
const TARGET = Object.freeze({ targetId: 'fbtest-pw-target', endpointEpoch: 'fbtest-pw-epoch' })
const orderArgs = (sessionId) => ({ sessionId, message: 'fbtest order' })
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
        ['workSession', { taskId: 't_fbtest_own', ...step, ...TARGET, sessionId: 'w-own-1' }], [raw, args]], raw + ': asked, then sent without task fields')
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

  caseTest(ID, 'C3 DT owner', 'main\'s message / redirect to a session a task holds (any Project\'s) is forbidden naming that task, nothing sent; to a session no task holds it is sent as given', async () => {
    for (const raw of ORDERS) {
      for (const [sessionId, taskId] of Object.entries(HELD)) {
        const w = await roleWorld()
        const result = await w.root(raw, orderArgs(sessionId))
        assert.equal(result?.ok, false, raw + ': ' + show(result))
        assert.equal(result.code, CODE.forbidden, show(result))
        assert.ok(show(result).includes(taskId), 'names the task: ' + show(result))
        assert.deepEqual(w.link.calls, [], raw + ' ' + sessionId + ': nothing sent')
        assert.deepEqual(w.portCalls('workOwner').map((e) => e.args), [{ ...TARGET, sessionId }], 'the owner is read on this target epoch')
      }
      const free = await roleWorld()
      assert.equal((await free.root(raw, orderArgs(FREE)))?.ok, true)
      assert.deepEqual(free.link.calls.map((c) => [c.name, c.args]), [[raw, orderArgs(FREE)]], raw + ': sent once, unchanged')
    }
  })

  caseTest(ID, 'C3 DT board', 'no policy, no port or an older port without workOwner: the order is sent as before; a throwing owner read: operation-failed, nothing sent', async () => {
    const sent = [['no policy', { policy: 'none' }], ['no port', { policy: 'empty' }], ['older port', { port: { noOwner: true } }]]
    for (const raw of ORDERS) {
      for (const [label, options] of sent) {
        const w = await roleWorld(options)
        assert.equal((await w.root(raw, orderArgs('w-own-1')))?.ok, true, label)
        assert.deepEqual(w.link.calls.map((c) => [c.name, c.args]), [[raw, orderArgs('w-own-1')]], label + ' ' + raw)
      }
      const w = await roleWorld()
      w.port.workOwner = () => { throw new Error('fbtest owner read') }
      const result = await w.root(raw, orderArgs(FREE))
      assert.equal(result?.ok, false, show(result))
      assert.equal(result.code, CODE.failed, show(result))
      assert.deepEqual(w.link.calls, [], raw + ': nothing sent')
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

  caseTest(ID, 'C3 ST', 'free -> taken by a task -> detached; port withdrawn: main\'s message is sent, refused, sent, sent (the owner is read at each call)', async () => {
    const w = await roleWorld()
    let owner = null
    w.port.workOwner = () => owner
    const send = async () => (await w.root(T.sessionMessage, orderArgs(FREE)))
    assert.equal((await send()).ok, true, 'free')
    owner = { taskId: 't_fbtest_own', stepId: null, bindingId: 'b1' }
    assert.equal((await send()).code, CODE.forbidden, 'taken')
    owner = null
    assert.equal((await send()).ok, true, 'detached')
    owner = { taskId: 't_fbtest_own', stepId: null, bindingId: 'b1' }
    w.state.held = undefined
    assert.equal((await send()).ok, true, 'no board')
    assert.equal(w.link.sent(T.sessionMessage).length, 3)
  })

  caseTest(ID, 'C3 X12', 'a plugin\'s scoped client is unchanged: message, redirect and both starts reach the link, also for a session a task holds', async () => {
    const w = await roleWorld()
    const client = w.facade.bridge('fbtest-plugin', [...ORDERS, ...STARTS])
    for (const raw of ORDERS) assert.equal((await client.call(raw, orderArgs('w-own-1')))?.ok, true, raw)
    for (const raw of STARTS) assert.equal((await client.call(raw, { folder: 'fbtest-ws', title: 'T', message: 'M', attachments: [], taskId: 't_fbtest_root' }))?.ok, true, raw)
    assert.deepEqual(w.link.calls.map((c) => c.name), [...ORDERS, ...STARTS])
  })
}
