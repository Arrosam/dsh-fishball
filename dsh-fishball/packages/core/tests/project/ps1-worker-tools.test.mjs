/**
 * PS1-WORKER (Project sessions get worker tools; owner-approved design change), core's tool half: R1 the Project worker
 * tools, R2 their authorization, R3 the guarded start, R4 the follow-ups and release, R5 a Project's answers and the
 * high-risk gate, R8 main's own approval_answer. Written from the lead's PS1-WORKER requirements only (black box; core's
 * src/ was not read for expectations; contracts/constants.js PROJECT_WORK was read for the contract row).
 *
 * Requirement facts restated:
 * - R1: core's Project role setup mounts, for every current and later connected target epoch, ONLY session_start,
 *   session_message, session_read, session_stop, session_release, approval_answer and question_answer as the connector
 *   lists them, under main's target-qualified model names; nothing else of a target. Each declares a required string
 *   taskId and an optional stepId. Main's full mount and a task's work mount (six tools, no release) are unchanged.
 * - R2 (inside execute, before any port or connector call): taskId missing / non-string / blank -> task-id-required;
 *   the calling Agent is not the Session the board binds to the setup's Project (projectIdForSession(exec.agent.id) !==
 *   that Project, unreadable, or no port) -> project-not-owned; taskId not directly in that Project (another Project, a
 *   sub-Project, Default, unknown, unreadable via taskProjectId) -> task-not-in-project. Thrown errors with .code; nothing
 *   sent to the connector.
 * - R3: start = port.check({taskId, stepId?, projectId}) -> connector start (taskId/stepId stripped) -> port.attach(
 *   {taskId, stepId?, targetId, endpointEpoch, sessionId, projectId}); projectId is the setup's, never a model argument; a
 *   refused attach undoes the start (stop, then release).
 * - R4: follow-ups (message, read, stop, release, both answers) ask port.workSession({taskId, stepId?, targetId,
 *   endpointEpoch, sessionId, projectId}) first; its refusal is returned unchanged with nothing sent.
 * - R5: a Project's answers pass the W03 check (latest offer of a request routed to that task under the admitted binding,
 *   else expired / already-settled); a Project-issued card is never high-risk proof (user-approval-project-card).
 * - R8: main's own approval_answer on a request of a Default task without a task Session is sent; on a request routed to
 *   a non-Default Project it is refused forbidden.
 * - C1/C2 (the owner, 2026-12-20: main cannot start sessions, only Project sessions can): main is offered every target tool
 *   but the session starts; a Project is also offered the three task-free listings workspaces_list, models_list and
 *   presets_list (PROJECT_WORK.listings), as listed and without taskId, behind the caller check only (another Agent than
 *   the Project's bound Session -> project-not-owned, nothing sent). So a Project gets exactly ten tools per target.
 *
 * Level: system. A booted DSH 0.3 with core (./ps1-worker/fixture.mjs, child ./ps1-worker/world.mjs): Projects P, Q and
 * P's sub-Project S created as the board creates them (projectSessions.reserve + ensure by a traced board row, so core's
 * Project role setup runs on real Agents), a task Session A (Default task) created by taskSessions.create, main the
 * Fishball manager, a board stand-in that restates the board's answers, fake target DSHs X (connected before the
 * Projects), Y (after) and Z (after, listing only some tools). Connector calls are counted on the fakes between quiet
 * windows. Techniques: EP (tools, callers, task classes), BVA (blank / whitespace / padded taskId), decision tables
 * (authorization order x port shapes; workSession answers; request classes), state transitions (target connected later;
 * worker started -> messaged -> read -> stopped -> released; offered -> answered / settled).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { CORE_TOOL_VISIBILITY, connectorTools } from '../support/targets-oracle.mjs'
import { answerRoute, approveQuestion, waitAdmitted, waitIdle } from '../c06/fixture.mjs'
import {
  PS1W_WORLD as PS, anyRecord, bootPs1w, connect, createProject, createTaskSession, epochOf, isMainTarget, isProjectTarget,
  json, marker, nameOf, namesOn, offerEvent, quiet, recordedWhere, requestId, settlementEvent, waitTools,
  workerId, workerTarget,
} from './ps1-worker/fixture.mjs'

/** The requirement's words. */
const RAW = Object.freeze({
  start: K1.TOOL.sessionStart, message: K1.TOOL.sessionMessage, read: K1.TOOL.sessionRead, stop: K1.TOOL.sessionStop,
  release: K1.TOOL.sessionRelease, approval: K1.TOOL.approvalAnswer, question: K1.TOOL.questionAnswer,
})
const PROJECT_TOOLS = Object.freeze(Object.values(RAW))
/** C2: the task-free listings a Project is also offered. */
const LISTINGS = Object.freeze([K1.TOOL.workspacesList, K1.TOOL.modelsList, K1.TOOL.presetsList])
const PROJECT_OFFER = Object.freeze([...PROJECT_TOOLS, ...LISTINGS])
const TASK_TOOLS = Object.freeze(PROJECT_TOOLS.filter((raw) => raw !== RAW.release))
const FOLLOW_UPS = Object.freeze([RAW.message, RAW.read, RAW.stop])
const CODE = Object.freeze({
  required: 'task-id-required', notOwned: 'project-not-owned', notInProject: 'task-not-in-project', notBound: 'WORK_SESSION_NOT_BOUND',
  expired: 'expired', settled: 'already-settled', approvalRequired: 'user-approval-required', projectCard: 'user-approval-project-card',
  forbidden: 'forbidden', notFound: 'not-found', taskClosed: 'TASK_CLOSED', stepRequired: 'STEP_REQUIRED', alreadyBound: 'SESSION_ALREADY_BOUND',
})
const FIELD = Object.freeze({ taskId: 'taskId', stepId: 'stepId', sessionId: 'sessionId' })
const PROJECT = Object.freeze({ P: 'proj_ps1w_tools_P', Q: 'proj_ps1w_tools_Q', S: 'proj_ps1w_tools_S' })
const TASK = Object.freeze({
  P1: 't_ps1w_tools_P1', P2: 't_ps1w_tools_P2', Q1: 't_ps1w_tools_Q1', S1: 't_ps1w_tools_S1', D1: 't_ps1w_tools_D1',
  A: 't_ps1w_tools_A', unknown: 't_ps1w_tools_unknown',
})
const STEP = Object.freeze({ s1: 'ps_fbtest_ps1w_1', s2: 'ps_fbtest_ps1w_2' })
const VIA = Object.freeze({ native: 'native', definition: 'definition' })
const EXEC_OTHER = 'other-agent'
/** Z lists only these connector tools (two of the seven Project tools and one withheld tool). */
const Z_TOOLS = Object.freeze([RAW.start, RAW.message, K1.TOOL.sessionsList])
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE
const ABSENT = Symbol('absent')
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)
/** Every raw connector tool a fake lists that is not the link's own (mailbox, pairing). */
const ALL_RAW = Object.freeze(connectorTools(K1.TOOLS).map((t) => t.name).filter((n) => !linkOwned.has(n)))
const WITHHELD = Object.freeze(ALL_RAW.filter((n) => !PROJECT_OFFER.includes(n)))

const W = { fakes: {} }
const fakes = () => Object.values(W.fakes)
before(async () => {
  W.h = await bootPs1w()
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the stand-in is the only port')
  await W.h.call('w03WatchStart')
  W.fakes.x = await workerTarget('fbtest-ps1w-tools-x')
  W.x = await connect(W.h, W.fakes.x)
  W.P = await createProject(W.h, PROJECT.P)
  W.Q = await createProject(W.h, PROJECT.Q)
  W.S = await createProject(W.h, PROJECT.S, { parent: PROJECT.P })
  for (const [taskId, projectId] of [[TASK.P1, PROJECT.P], [TASK.P2, PROJECT.P], [TASK.Q1, PROJECT.Q], [TASK.S1, PROJECT.S], [TASK.D1, PS.defaultProject], [TASK.A, PS.defaultProject]]) {
    await W.h.call('ps1wTask', { taskId, projectId })
  }
  W.A = await createTaskSession(W.h, TASK.A)
  W.fakes.y = await workerTarget('fbtest-ps1w-tools-y')
  W.y = await connect(W.h, W.fakes.y)
  W.views = [W.x, W.y]
  await waitTools(W.h, W.P, namesOn(W.views, PROJECT_OFFER), 'harness: P offered X\'s and Y\'s tools')
  W.mainBefore = (await W.h.call('managerTools')).map((t) => t.name)
})
after(async () => {
  await W.h?.stop()
  for (const fake of fakes()) await fake.stop().catch(() => {})
})

// ---------------------------------------------------------------------------------------------- helpers

const START_ARGS = Object.freeze({ folder: '/tmp/fbtest-ps1w', message: 'fbtest-ps1w brief', attachments: [] })
/** Each tool's own (connector) arguments for worker `sessionId`. */
function ownArgs(raw, { sessionId, request, offerId, risk = K1.RISK.low, decision = K1.APPROVAL_DECISION.allow, reason = marker('reason'), userApproval } = {}) {
  switch (raw) {
    case RAW.start: return { ...START_ARGS, title: 'fbtest-ps1w ' + marker('title') }
    case RAW.message: return { sessionId, message: marker('message'), attachments: [] }
    case RAW.read: return { sessionId, maxMessages: 5, maxBytes: 4096 }
    case RAW.stop: return { sessionId, reason: 'fbtest-ps1w stop' }
    case RAW.release: return { sessionId }
    case RAW.approval: return { sessionId, approvalId: request, offerId, answer: { decision, risk, reason }, ...(userApproval === undefined ? {} : { userApproval }) }
    case RAW.question: return { sessionId, questionId: request, offerId, answers: [{ id: 'fbtest-q', selected: [], custom: reason }] }
    default: throw new Error('fbtest: no arguments for ' + raw)
  }
}
/** Own arguments plus taskId (unless ABSENT) and stepId (when given). */
const withTask = (own, { taskId = TASK.P1, stepId } = {}) => ({ ...own, ...(taskId === ABSENT ? {} : { taskId }), ...(stepId === undefined ? {} : { stepId }) })
const stripped = ({ taskId: _t, stepId: _s, userApproval: _u, ...own }) => own
const label = (taskId) => (taskId === ABSENT ? 'absent' : json(taskId))
const offerOf = (request, revision = K1.OFFER_ID.firstRevision) => K1.formatOfferId(request, revision)

/** One call of `view`'s raw tool resolved in `caller`'s Agent; `exec` other-agent runs it with `otherSessionId`'s Agent. */
const call = (caller, view, raw, args, { via = VIA.definition, otherSessionId } = {}) =>
  W.h.call('call', { sessionId: caller, name: nameOf(view, raw), via, args, ...(otherSessionId ? { exec: EXEC_OTHER, otherSessionId } : {}) })
/** The tool's answer value (resolved, not thrown, not a pipeline refusal). */
function valueOf(out, where) {
  assert.notEqual(out.resolved, false, where + ': the tool resolves: ' + json(out))
  assert.equal(out.threw ?? false, false, where + ': answered, not thrown: ' + json(out))
  assert.equal(out.info ?? null, null, where + ': not a pipeline refusal: ' + json(out))
  return out.value
}
/** A thrown refusal with `code` on either path (the definition rejects; DSH's native path reports the error's info). */
function assertThrown(out, code, where) {
  const at = where + ' [' + out.via + ']: ' + json(out)
  if (out.via === VIA.definition) {
    assert.equal(out.resolved, true, at + ': resolved')
    assert.equal(out.threw, true, at + ': thrown')
    assert.equal(out.code, code, at)
    return
  }
  assert.equal(out.isError, true, at)
  assert.equal(out.info?.code, code, at)
}
/** A refusal with `code`, answered or thrown. */
const codeOf = (out) => (out.threw ? out.code : out.value?.code)
const workLog = async () => (await W.h.call('ps1wLog')).filter((e) => PS.work.includes(e.method))
const workCalls = async (method) => (await W.h.call('ps1wLog', { method })).map((e) => e.args)
/** A worker of `taskId` bound on `view`'s epoch as the board holds it; answers its id. */
async function bound(taskId, view, labelText, more = {}) {
  const sessionId = more.sessionId ?? workerId(labelText)
  await W.h.call('ps1wSeed', { binding: { taskId, ...epochOf(view), stepId: null, ...more, sessionId } })
  return sessionId
}
/** A worker started by `caller` for `taskId` through its own session_start; answers its id. */
async function started(caller, taskId, view, { stepId } = {}) {
  const out = await call(caller, view, RAW.start, withTask(ownArgs(RAW.start), { taskId, stepId }))
  const value = valueOf(out, 'precondition: start')
  assert.equal(value?.ok, true, 'precondition: start: ' + json(value))
  return value.sessionId
}
/** One request raised by `worker` on `fake`, waited for until recorded on a lane `accept` admits; answers the event. */
async function raised(fake, accept, { type = E.permission, worker, request, where }) {
  const event = offerEvent(fake, type, { worker, approvalId: request })
  fake.enqueue(event)
  await recordedWhere(W.h, event.eventId, accept, where ?? type)
  return event
}
/** The fakes' call counts now (every call; the link's own are filtered when read). */
const mark = () => new Map(fakes().map((f) => [f, f.calls.length]))
/** The connector calls since `m` but the link's own (mailbox, pairing), each {target, name, args, at}. */
const since = (m) => fakes().flatMap((f) => f.calls.slice(m.get(f) ?? 0).filter((c) => !linkOwned.has(c.name)).map((c) => ({ target: f.label, name: c.name, args: c.args, at: c.at })))
/**
 * The worker calls among `calls`: the seven Project tools. Reads core makes on its own (sessions_list / approvals_list for
 * the undecided-request reminder at a turn's end) are not sends of the call under test.
 */
const sends = (calls) => calls.filter((c) => PROJECT_TOOLS.includes(c.name))
/** One call observed between quiet windows: its outcome and the worker calls (`sends`) it caused. */
async function observe(work) {
  await quiet(fakes())
  const m = mark()
  const out = await work()
  await quiet(fakes())
  return { out, calls: sends(since(m)) }
}
async function fresh() {
  assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true })
  await W.h.call('ps1wScript', {})
  await quiet(fakes())
  await W.h.call('ps1wClearLog')
}
// ---------------------------------------------------------------------------------------------- contract

test('PS1W-K contract: fishball-core/contracts PROJECT_WORK names the seven Project tools, the three listings (C2) and the three refusals', async () => {
  const { PROJECT_WORK } = await import('fishball-core/contracts')
  assert.deepEqual(Object.values(PROJECT_WORK?.tools ?? {}).sort(), [...PROJECT_TOOLS].sort(), 'the seven tools')
  assert.deepEqual(Object.values(PROJECT_WORK?.listings ?? {}).sort(), [...LISTINGS].sort(), 'the three listings')
  assert.equal(PROJECT_WORK.argument, FIELD.taskId)
  assert.deepEqual({ ...PROJECT_WORK.refusal }, { taskIdRequired: CODE.required, notOwned: CODE.notOwned, notInProject: CODE.notInProject })
})

// ------------------------------------------------------------------------------------------------- R1

test('PS1W-R1-EP-01 offered set (C1/C2): P, Q and the sub-Project S are each offered exactly the seven Project tools and the three listings of X (connected before) and Y (connected after), under the target-qualified names; main is offered the same names but never session_start; no other connector tool (sessions_list, prompt_answer, session_redirect, approvals_list, attachments, ...)', OPTIONS, async () => {
  const wanted = namesOn(W.views, PROJECT_OFFER)
  const starts = namesOn(W.views, [RAW.start])
  const anyTarget = new Set(namesOn(W.views, ALL_RAW))
  for (const [who, id] of [['P', W.P], ['Q', W.Q], ['S', W.S]]) {
    const have = await waitTools(W.h, id, wanted, who)
    assert.deepEqual(have.filter((n) => anyTarget.has(n)).sort(), [...wanted].sort(), who + ': exactly the ten tools of each target')
    for (const raw of WITHHELD) for (const v of W.views) assert.equal(have.includes(nameOf(v, raw)), false, who + ': ' + raw + ' is not offered')
    for (const n of wanted) assert.equal(W.mainBefore.includes(n), !starts.includes(n), who + ': ' + n + (starts.includes(n) ? ' is not offered to main (C1)' : ' is main\'s name for that tool'))
  }
})

test('PS1W-R1-EP-02 declaration: each of P\'s seven tools declares taskId as a required string and stepId as an optional string; the connector\'s own fields are kept; P\'s model is offered them', OPTIONS, async () => {
  const wanted = namesOn([W.x], PROJECT_TOOLS)
  const resolved = await W.h.call('resolved', { sessionId: W.P, toolNames: wanted })
  const declared = await W.h.call('declared', { sessionId: W.P })
  const own = { [RAW.message]: 'sessionId', [RAW.read]: 'sessionId', [RAW.stop]: 'sessionId', [RAW.release]: 'sessionId', [RAW.approval]: 'approvalId', [RAW.question]: 'questionId' }
  for (const raw of PROJECT_TOOLS) {
    const n = nameOf(W.x, raw)
    const p = resolved[n]?.parameters
    assert.ok(p, n + ' resolves for P')
    assert.equal(p.properties?.taskId?.type, 'string', n + ': taskId string: ' + json(p))
    assert.ok(p.required?.includes('taskId'), n + ': taskId required: ' + json(p.required))
    assert.equal(p.properties?.stepId?.type, 'string', n + ': stepId string')
    assert.equal(p.required?.includes('stepId') ?? false, false, n + ': stepId optional')
    if (own[raw]) assert.ok(p.properties?.[own[raw]], n + ': keeps the connector\'s ' + own[raw])
    const model = declared.find((t) => t.name === n)
    assert.ok(model, n + ' is offered to P\'s model')
    assert.ok(model.parameters?.required?.includes('taskId'), n + ': the model sees taskId required')
  }
})

test('PS1W-C2-EP-01 listings declaration: P\'s workspaces_list, models_list and presets_list take no taskId or stepId and keep the connector\'s schema exactly as main is offered it; P\'s model is offered them', OPTIONS, async () => {
  const wanted = namesOn([W.x], LISTINGS)
  const project = await W.h.call('resolved', { sessionId: W.P, toolNames: wanted })
  const main = await W.h.call('resolved', { sessionId: W.main, toolNames: wanted })
  const declared = await W.h.call('declared', { sessionId: W.P })
  for (const n of wanted) {
    const p = project[n]?.parameters
    assert.ok(p, n + ' resolves for P')
    assert.equal(p.properties?.taskId, undefined, n + ': no taskId: ' + json(p))
    assert.equal(p.properties?.stepId, undefined, n + ': no stepId: ' + json(p))
    assert.equal(p.required?.includes('taskId') ?? false, false, n + ': taskId not required')
    assert.deepEqual(p, main[n]?.parameters, n + ': the schema exactly as listed, the same as main\'s')
    assert.ok(declared.some((t) => t.name === n), n + ' is offered to P\'s model')
  }
})

test('PS1W-R1-ST-01 later target epoch listing only some tools: Z (session_start, session_message, sessions_list) connected after the Projects adds exactly Z\'s session_start and session_message to P; main offers Z\'s session_message and sessions_list but not its session_start (C1); the task Session A keeps exactly its six (no session_release, no listing) per target', OPTIONS, async () => {
  const listed = connectorTools(K1.TOOLS).filter((t) => Z_TOOLS.includes(t.name) || linkOwned.has(t.name))
  W.fakes.z = await workerTarget('fbtest-ps1w-tools-z', listed)
  W.z = await connect(W.h, W.fakes.z)
  const zWanted = namesOn([W.z], [RAW.start, RAW.message])
  const have = await waitTools(W.h, W.P, zWanted, 'P after Z')
  const anyTarget = new Set(namesOn([...W.views, W.z], ALL_RAW))
  assert.deepEqual(have.filter((n) => anyTarget.has(n)).sort(), [...namesOn(W.views, PROJECT_OFFER), ...zWanted].sort(), 'P: the ten of X and Y and Z\'s listed two')
  const main = (await W.h.call('managerTools')).map((t) => t.name)
  for (const n of [nameOf(W.z, RAW.message), nameOf(W.z, K1.TOOL.sessionsList)]) assert.ok(main.includes(n), 'main offers ' + n)
  assert.equal(main.includes(nameOf(W.z, RAW.start)), false, 'main is not offered Z\'s session_start (C1)')
  for (const n of W.mainBefore) assert.ok(main.includes(n), 'main still offers ' + n)
  const task = await waitTools(W.h, W.A, namesOn(W.views, TASK_TOOLS), 'task A')
  assert.deepEqual(task.filter((n) => anyTarget.has(n)).sort(), [...namesOn(W.views, TASK_TOOLS), ...zWanted].sort(), 'task A: its six per target (no session_release), unchanged')
})

// ------------------------------------------------------------------------------------------------- R2

test('PS1W-R2-DT-01 authorization, every tool on both paths: taskId absent/blank/whitespace/non-string -> task-id-required; Q\'s, the sub-Project\'s, Default\'s, an unknown or a padded task id -> task-not-in-project; P\'s tool run by main\'s, Q\'s or task A\'s Agent -> project-not-owned (with no taskId still task-id-required); Q with P\'s task -> task-not-in-project; zero connector calls and no check, attach or workSession', OPTIONS, async () => {
  await fresh()
  const worker = await bound(TASK.P1, W.x, 'r2')
  const rows = [
    ...[ABSENT, '', ' ', '\t\n', 42, null, true, {}].map((taskId) => ({ caller: W.P, taskId, code: CODE.required })),
    ...[TASK.Q1, TASK.S1, TASK.D1, TASK.A, TASK.unknown, ' ' + TASK.P1, TASK.P1 + ' ', TASK.P1.toUpperCase()].map((taskId) => ({ caller: W.P, taskId, code: CODE.notInProject })),
    { caller: W.Q, taskId: TASK.P1, code: CODE.notInProject },
    { caller: W.S, taskId: TASK.P1, code: CODE.notInProject },
    ...[W.main, W.Q, W.A].map((other) => ({ caller: W.P, taskId: TASK.P1, code: CODE.notOwned, other, via: VIA.definition })),
    { caller: W.P, taskId: TASK.Q1, code: CODE.notOwned, other: W.Q, via: VIA.definition },
    { caller: W.P, taskId: ABSENT, code: CODE.required, other: W.main, via: VIA.definition },
  ]
  await quiet(fakes())
  const m = mark()
  for (const raw of PROJECT_TOOLS) for (const row of rows) for (const via of row.via ? [row.via] : Object.values(VIA)) {
    const own = raw === RAW.start ? ownArgs(raw) : ownArgs(raw, { sessionId: worker, request: requestId('r2'), offerId: offerOf(requestId('r2')) })
    const out = await call(row.caller, W.x, raw, withTask(own, { taskId: row.taskId }), { via, otherSessionId: row.other })
    assertThrown(out, row.code, raw + ' by ' + row.caller + (row.other ? ' (exec ' + row.other + ')' : '') + ' taskId=' + label(row.taskId))
  }
  await quiet(fakes())
  assert.deepEqual(since(m), [], 'zero connector calls (no read either)')
  assert.deepEqual(await workLog(), [], 'no check, attach or workSession')
})

test('PS1W-R2-DT-02 authorization against the board as it is now: projectIdForSession throws or is missing, no port at all, P\'s Project rebound to another Session -> project-not-owned; taskProjectId throws, or an older board without it (and without a standing projectId) -> task-not-in-project; zero connector calls; the control call afterwards starts normally', OPTIONS, async () => {
  await fresh()
  const worker = await bound(TASK.P1, W.x, 'r2-port')
  const rows = [
    { label: 'projectIdForSession throws', port: { throws: [PS.method.projectIdForSession] }, code: CODE.notOwned },
    { label: 'no projectIdForSession', port: { omit: [PS.method.projectIdForSession] }, code: CODE.notOwned },
    { label: 'no port at all', withdraw: true, code: CODE.notOwned },
    { label: 'P rebound to another Session', rebind: true, code: CODE.notOwned },
    { label: 'taskProjectId throws', port: { throws: [PS.method.taskProjectId] }, code: CODE.notInProject },
    { label: 'no taskProjectId', port: { omit: [PS.method.taskProjectId] }, code: CODE.notInProject },
  ]
  await quiet(fakes())
  const m = mark()
  try {
    for (const row of rows) {
      if (row.withdraw) await W.h.call('ps1wPortWithdraw')
      else await W.h.call('ps1wPortRegister', row.port ?? {})
      if (row.rebind) await W.h.call('ps1wProject', { projectId: PROJECT.P, sessionId: 'session-fishball-project-fbtestps1wother' })
      await W.h.call('ps1wClearLog')
      try {
        for (const raw of PROJECT_TOOLS) for (const via of Object.values(VIA)) {
          const own = raw === RAW.start ? ownArgs(raw) : ownArgs(raw, { sessionId: worker, request: requestId('r2p'), offerId: offerOf(requestId('r2p')) })
          assertThrown(await call(W.P, W.x, raw, withTask(own), { via }), row.code, row.label + ': ' + raw)
        }
      } finally {
        if (row.rebind) await W.h.call('ps1wProject', { projectId: PROJECT.P, sessionId: W.P })
      }
      assert.deepEqual(await workLog(), [], row.label + ': no check, attach or workSession')
    }
  } finally {
    await W.h.call('ps1wPortRegister', {})
  }
  await quiet(fakes())
  assert.deepEqual(since(m), [], 'zero connector calls (no read either)')
  assert.equal(typeof (await started(W.P, TASK.P1, W.x)), 'string', 'control: P starts a worker for its own task')
})

test('PS1W-C2-DT-01 listings caller check: P\'s own listing (no taskId) is sent once to X unchanged, without any board work call; run by main\'s, Q\'s or task A\'s Agent, or while P\'s binding is unreadable (projectIdForSession throws) or P is bound to another Session -> project-not-owned with nothing sent', OPTIONS, async () => {
  await fresh()
  await quiet(fakes())
  const mark1 = mark()
  for (const raw of LISTINGS) {
    const out = await call(W.P, W.x, raw, {}, { via: VIA.native })
    assert.equal(out.isError ?? false, false, raw + ': ' + json(out))
    assert.equal(out.info ?? null, null, raw + ': not refused: ' + json(out))
  }
  await quiet(fakes())
  for (const raw of LISTINGS) {
    assert.deepEqual(since(mark1).filter((c) => c.name === raw).map((c) => [c.target, c.args]), [[W.fakes.x.label, {}]], raw + ': sent once to X, exactly as given')
  }
  assert.deepEqual(await workLog(), [], 'no check, attach or workSession for a listing')
  const rows = [
    ...[W.main, W.Q, W.A].map((other) => ({ label: 'exec ' + other, other })),
    { label: 'projectIdForSession throws', port: { throws: [PS.method.projectIdForSession] } },
    { label: 'P rebound to another Session', rebind: true },
  ]
  await quiet(fakes())
  const m = mark()
  try {
    for (const row of rows) {
      await W.h.call('ps1wPortRegister', row.port ?? {})
      if (row.rebind) await W.h.call('ps1wProject', { projectId: PROJECT.P, sessionId: 'session-fishball-project-fbtestps1wother' })
      try {
        for (const raw of LISTINGS) for (const via of row.other ? [VIA.definition] : Object.values(VIA)) {
          assertThrown(await call(W.P, W.x, raw, {}, { via, otherSessionId: row.other }), CODE.notOwned, row.label + ': ' + raw)
        }
      } finally {
        if (row.rebind) await W.h.call('ps1wProject', { projectId: PROJECT.P, sessionId: W.P })
      }
    }
  } finally {
    await W.h.call('ps1wPortRegister', {})
  }
  await quiet(fakes())
  assert.deepEqual(since(m).filter((c) => LISTINGS.includes(c.name)), [], 'nothing sent for a refused listing')
})

// ------------------------------------------------------------------------------------------------- R3

test('PS1W-R3-01 start: check({taskId, projectId: P}), then one start on X without taskId/stepId, then attach({taskId, targetId, endpointEpoch, sessionId, projectId: P}); with stepId (and a smuggled projectId argument) check and attach carry the step and P\'s projectId, never the argument', OPTIONS, async () => {
  await fresh()
  const args = withTask(ownArgs(RAW.start))
  const first = await observe(() => call(W.P, W.x, RAW.start, args, { via: VIA.native }))
  const value = valueOf(first.out, 'start')
  assert.equal(value?.ok, true, json(value))
  const worker = value.sessionId
  const starts = first.calls.filter((c) => c.name === RAW.start)
  assert.deepEqual(starts.map((c) => [c.target, c.args]), [[W.fakes.x.label, stripped(args)]], 'one start on X, without taskId/stepId')
  const log = await W.h.call('ps1wLog')
  const check = log.filter((e) => e.method === PS.method.check)
  const attach = log.filter((e) => e.method === PS.method.attach)
  assert.deepEqual(check.map((e) => e.args), [{ taskId: TASK.P1, projectId: PROJECT.P }], 'the check carries the setup\'s projectId')
  assert.deepEqual(attach.map((e) => e.args), [{ taskId: TASK.P1, ...epochOf(W.x), sessionId: worker, projectId: PROJECT.P }], 'the attach carries the started worker and the setup\'s projectId')
  assert.ok(check[0].at <= starts[0].at && starts[0].at <= attach[0].at, 'check, then start, then attach')
  // stepId, and a model argument naming another Project.
  await W.h.call('ps1wClearLog')
  const stepArgs = { ...withTask(ownArgs(RAW.start), { stepId: STEP.s1 }), projectId: PROJECT.Q }
  const second = await observe(() => call(W.P, W.x, RAW.start, stepArgs))
  const stepped = valueOf(second.out, 'stepped start')
  assert.equal(stepped?.ok, true, json(stepped))
  const sent = second.calls.filter((c) => c.name === RAW.start)
  assert.equal(sent.length, 1, 'one start')
  assert.equal('taskId' in sent[0].args || 'stepId' in sent[0].args, false, 'the start carries neither taskId nor stepId: ' + json(sent[0].args))
  assert.deepEqual(await workCalls(PS.method.check), [{ taskId: TASK.P1, stepId: STEP.s1, projectId: PROJECT.P }], 'check: P\'s projectId, not the argument')
  assert.deepEqual(await workCalls(PS.method.attach), [{ taskId: TASK.P1, stepId: STEP.s1, ...epochOf(W.x), sessionId: stepped.sessionId, projectId: PROJECT.P }], 'attach: P\'s projectId, not the argument')
  // Y's tool starts on Y's epoch.
  await W.h.call('ps1wClearLog')
  const onY = await observe(() => call(W.P, W.y, RAW.start, withTask(ownArgs(RAW.start), { taskId: TASK.P2 })))
  const yWorker = valueOf(onY.out, 'start on Y').sessionId
  assert.deepEqual(onY.calls.filter((c) => c.name === RAW.start).map((c) => c.target), [W.fakes.y.label], 'sent to Y only')
  assert.deepEqual(await workCalls(PS.method.attach), [{ taskId: TASK.P2, ...epochOf(W.y), sessionId: yWorker, projectId: PROJECT.P }], 'attached on Y\'s epoch')
})

test('PS1W-R3-02 start refusals: each check refusal passes through unchanged with zero connector calls and no attach; a refused attach is undone (the started worker stopped, then released) and answers its code with the sessionId and cleanup', OPTIONS, async () => {
  await fresh()
  for (const refusal of [
    { ok: false, code: CODE.notFound, field: FIELD.taskId }, { ok: false, code: CODE.taskClosed, field: FIELD.taskId },
    { ok: false, code: CODE.stepRequired, field: FIELD.stepId }, { ok: false, code: CODE.notInProject, field: FIELD.taskId },
  ]) {
    await W.h.call('ps1wScript', { check: [refusal] })
    await W.h.call('ps1wClearLog')
    const { out, calls } = await observe(() => call(W.P, W.x, RAW.start, withTask(ownArgs(RAW.start))))
    assert.deepEqual(valueOf(out, refusal.code), refusal, refusal.code + ': unchanged')
    assert.deepEqual(calls, [], refusal.code + ': zero connector calls')
    assert.deepEqual(await workCalls(PS.method.attach), [], refusal.code + ': no attach')
  }
  const refusal = { ok: false, code: CODE.alreadyBound, field: FIELD.sessionId }
  await W.h.call('ps1wScript', { attach: [refusal] })
  const expectedWorker = W.fakes.x.label + '-worker-' + (W.fakes.x.box.n + 1)
  const { out, calls } = await observe(() => call(W.P, W.x, RAW.start, withTask(ownArgs(RAW.start))))
  const value = valueOf(out, 'refused attach')
  assert.equal(value?.ok, false, json(value))
  assert.equal(value.code, refusal.code, 'the attach\'s code')
  assert.equal(value.sessionId, expectedWorker, 'the started worker\'s sessionId')
  assert.ok('cleanup' in value, 'answers the cleanup: ' + json(value))
  const order = calls.filter((c) => [RAW.start, RAW.stop, RAW.release].includes(c.name)).map((c) => [c.name, c.name === RAW.start ? null : c.args?.sessionId])
  assert.deepEqual(order, [[RAW.start, null], [RAW.stop, expectedWorker], [RAW.release, expectedWorker]], 'start, then stop and release of that worker')
  assert.deepEqual((await W.h.call('ps1wWork')).filter((b) => b.sessionId === expectedWorker), [], 'not bound')
})

// ------------------------------------------------------------------------------------------------- R4

test('PS1W-R4-01 follow-ups on P\'s own worker: message, read and stop each ask workSession({taskId, targetId, endpointEpoch, sessionId, projectId: P}) before exactly one call on X without taskId; then session_release asks the same and sends one release; nothing is attached or checked', OPTIONS, async () => {
  await fresh()
  const worker = await started(W.P, TASK.P1, W.x)
  for (const raw of [...FOLLOW_UPS, RAW.release]) {
    await W.h.call('ps1wClearLog')
    const own = ownArgs(raw, { sessionId: worker })
    const { out, calls } = await observe(() => call(W.P, W.x, raw, withTask(own), { via: VIA.native }))
    assert.equal(valueOf(out, raw)?.ok, true, raw + ': ' + json(out))
    const sent = calls.filter((c) => c.name === raw)
    assert.deepEqual(sent.map((c) => [c.target, c.args]), [[W.fakes.x.label, own]], raw + ': exactly this request reaches X, without taskId')
    assert.deepEqual(calls.filter((c) => PROJECT_TOOLS.includes(c.name) && c.name !== raw), [], raw + ': no other worker call')
    const asked = (await W.h.call('ps1wLog', { method: PS.method.workSession }))
    assert.deepEqual(asked.map((e) => e.args), [{ taskId: TASK.P1, ...epochOf(W.x), sessionId: worker, projectId: PROJECT.P }], raw + ': workSession asked with the tool\'s epoch and P\'s projectId')
    assert.ok(asked[0].at <= sent[0].at, raw + ': asked before the call')
    assert.deepEqual([...await workCalls(PS.method.check), ...await workCalls(PS.method.attach)], [], raw + ': no check or attach')
  }
})

test('PS1W-R4-DT-01 workSession answers through P: a step-bound worker with its stepId is sent (stepId asked, not sent); without it, with another, a worker of another task of P, of Q\'s task, an unknown worker, a worker on Y via X\'s tool -> WORK_SESSION_NOT_BOUND unchanged; a scripted custom refusal passes unchanged; zero connector calls on every refusal, for every follow-up and session_release', OPTIONS, async () => {
  await fresh()
  const stepped = await started(W.P, TASK.P1, W.x, { stepId: STEP.s1 })
  const ofP2 = await bound(TASK.P2, W.x, 'p2')
  const ofQ = await bound(TASK.Q1, W.x, 'q1')
  const onY = await bound(TASK.P1, W.y, 'on-y')
  const notBound = (field) => ({ ok: false, code: CODE.notBound, field })
  const custom = { ok: false, code: 'fbtest-ps1w-custom', field: 'fbtest-field' }
  const cells = [
    { label: 'step-bound, stepId absent', sessionId: stepped, refusal: notBound(FIELD.stepId) },
    { label: 'step-bound, other stepId', sessionId: stepped, stepId: STEP.s2, refusal: notBound(FIELD.stepId) },
    { label: 'another task of P', sessionId: ofP2, refusal: notBound(FIELD.sessionId) },
    { label: 'Q\'s task\'s worker', sessionId: ofQ, refusal: notBound(FIELD.sessionId) },
    { label: 'unknown worker', sessionId: workerId('nobody'), refusal: notBound(FIELD.sessionId) },
    { label: 'Y\'s worker via X\'s tool', sessionId: onY, refusal: notBound(FIELD.sessionId) },
    { label: 'scripted custom refusal', sessionId: stepped, stepId: STEP.s1, script: custom, refusal: custom },
    { label: 'step-bound with its stepId', sessionId: stepped, stepId: STEP.s1, ok: true },
  ]
  for (const cell of cells) for (const raw of [...FOLLOW_UPS, ...(cell.ok ? [] : [RAW.release])]) {
    await W.h.call('ps1wScript', cell.script ? { work: [cell.script] } : {})
    await W.h.call('ps1wClearLog')
    const own = ownArgs(raw, { sessionId: cell.sessionId })
    const { out, calls } = await observe(() => call(W.P, W.x, raw, withTask(own, { stepId: cell.stepId })))
    const where = cell.label + ' ' + raw
    const value = valueOf(out, where)
    assert.deepEqual(await workCalls(PS.method.workSession), [{ taskId: TASK.P1, ...(cell.stepId === undefined ? {} : { stepId: cell.stepId }), ...epochOf(W.x), sessionId: cell.sessionId, projectId: PROJECT.P }], where + ': what core asks')
    if (cell.ok) {
      assert.equal(value?.ok, true, where + ': ' + json(value))
      assert.deepEqual(calls.filter((c) => c.name === raw).map((c) => c.args), [own], where + ': sent once, without taskId/stepId')
    } else {
      assert.deepEqual(value, cell.refusal, where + ': the board\'s refusal unchanged')
      assert.deepEqual(calls, [], where + ': zero connector calls')
    }
  }
})

// ------------------------------------------------------------------------------------------------- R5

test('PS1W-R5-01 P answers its worker\'s permission and question (routed to P\'s lane): workSession asked with P\'s projectId, one approval_answer / question_answer on X without taskId (offerId kept); each repeat already-settled with no call; after a settlement the latest offer is already-settled', OPTIONS, async () => {
  await fresh()
  const x = W.fakes.x
  const worker = await bound(TASK.P1, W.x, 'r5')
  const onP = (target) => isProjectTarget(target, W.P)
  for (const [type, raw] of [[E.permission, RAW.approval], [E.question, RAW.question]]) {
    const request = requestId('r5')
    await raised(x, onP, { type, worker, request })
    const own = ownArgs(raw, { sessionId: worker, request, offerId: offerOf(request) })
    await W.h.call('ps1wClearLog')
    const first = await observe(() => call(W.P, W.x, raw, withTask(own)))
    assert.equal(valueOf(first.out, type)?.ok, true, type + ': ' + json(first.out))
    assert.deepEqual(first.calls.filter((c) => c.name === raw).map((c) => [c.target, c.args]), [[x.label, own]], type + ': exactly one answer on X, stripped')
    assert.deepEqual(await workCalls(PS.method.workSession), [{ taskId: TASK.P1, ...epochOf(W.x), sessionId: worker, projectId: PROJECT.P }], type + ': workSession asked')
    for (const via of Object.values(VIA)) {
      const again = await observe(() => call(W.P, W.x, raw, withTask(own), { via }))
      assert.equal(codeOf(again.out), CODE.settled, type + ' repeat via ' + via + ': ' + json(again.out))
      assert.deepEqual(again.calls, [], type + ' repeat: nothing sent')
    }
  }
  const ended = requestId('r5-settled')
  await raised(x, onP, { worker, request: ended })
  const settlement = settlementEvent(x, { worker, approvalId: ended })
  x.enqueue(settlement)
  await recordedWhere(W.h, settlement.eventId, onP, 'settlement on P\'s lane')
  const after = await observe(() => call(W.P, W.x, RAW.approval, withTask(ownArgs(RAW.approval, { sessionId: worker, request: ended, offerId: offerOf(ended) }))))
  assert.equal(codeOf(after.out), CODE.settled, 'after the settlement: ' + json(after.out))
  assert.deepEqual(after.calls, [], 'after the settlement: nothing sent')
})

test('PS1W-R5-DT-01 request classes for P (worker admitted by workSession): a revision never received, another request\'s offer, a request routed to main before the worker was bound to P\'s task -> expired, nothing sent; Q answering P\'s request with P\'s task id -> task-not-in-project, with its own -> WORK_SESSION_NOT_BOUND; the valid offer then answers once', OPTIONS, async () => {
  await fresh()
  const x = W.fakes.x
  const worker = await bound(TASK.P1, W.x, 'r5-dt')
  const request = requestId('r5-dt')
  const other = requestId('r5-dt-other')
  const onP = (target) => isProjectTarget(target, W.P)
  await raised(x, onP, { worker, request })
  await raised(x, onP, { worker, request: other })
  const late = workerId('r5-late')
  const lateRequest = requestId('r5-late')
  const lateEvent = offerEvent(x, E.permission, { worker: late, approvalId: lateRequest })
  x.enqueue(lateEvent)
  const lateRecords = await anyRecord(W.h, lateEvent.eventId)
  assert.ok(lateRecords.length > 0 && lateRecords.every((r) => isMainTarget(r.target)), 'harness: an unbound worker\'s request is main\'s: ' + json(lateRecords))
  await bound(TASK.P1, W.x, 'r5-late', { sessionId: late })
  const rows = [
    { label: 'revision never received (r2)', args: { sessionId: worker, request, offerId: offerOf(request, 2) }, code: CODE.expired },
    { label: 'another request\'s offer', args: { sessionId: worker, request, offerId: offerOf(other) }, code: CODE.expired },
    { label: 'routed to main, bound later', args: { sessionId: late, request: lateRequest, offerId: offerOf(lateRequest) }, code: CODE.expired },
    { label: 'Q with P\'s task id', caller: W.Q, args: { sessionId: worker, request, offerId: offerOf(request) }, code: CODE.notInProject },
    { label: 'Q with its own task id', caller: W.Q, taskId: TASK.Q1, args: { sessionId: worker, request, offerId: offerOf(request) }, code: CODE.notBound },
  ]
  for (const row of rows) {
    const { out, calls } = await observe(() => call(row.caller ?? W.P, W.x, RAW.approval, withTask(ownArgs(RAW.approval, row.args), { taskId: row.taskId ?? TASK.P1 })))
    assert.equal(codeOf(out), row.code, row.label + ': ' + json(out))
    assert.deepEqual(calls, [], row.label + ': nothing sent')
  }
  const own = ownArgs(RAW.approval, { sessionId: worker, request, offerId: offerOf(request) })
  const valid = await observe(() => call(W.P, W.x, RAW.approval, withTask(own)))
  assert.equal(valueOf(valid.out, 'valid')?.ok, true, json(valid.out))
  assert.deepEqual(valid.calls.filter((c) => c.name === RAW.approval).map((c) => c.args), [own], 'the valid offer answers once')
})

test('PS1W-R5-HIGH high-risk allow by P: without userApproval -> user-approval-required; with P\'s own approved Project card -> user-approval-project-card; nothing sent either way; a low-risk allow then answers', OPTIONS, async () => {
  await fresh()
  const x = W.fakes.x
  const worker = await bound(TASK.P1, W.x, 'r5-high')
  const request = requestId('r5-high')
  await raised(x, (target) => isProjectTarget(target, W.P), { worker, request })
  const high = ownArgs(RAW.approval, { sessionId: worker, request, offerId: offerOf(request), risk: K1.RISK.high })
  const bare = await observe(() => call(W.P, W.x, RAW.approval, withTask(high)))
  assert.equal(codeOf(bare.out), CODE.approvalRequired, 'no proof: ' + json(bare.out))
  assert.deepEqual(bare.calls, [], 'no proof: nothing sent')
  // P files an approval card bound to this request; the owner approves it.
  const questionId = 'ps1w-q-approve'
  const text = marker('ps1w-card')
  const asked = await W.h.call('call', { sessionId: W.P, name: 'ask_user', via: VIA.definition, args: { questions: [approveQuestion(questionId, text, { sessionId: worker, requestId: request })] } })
  assert.equal(asked.threw, false, 'harness: P files a card: ' + json(asked))
  const cardId = asked.value?.cardId
  assert.equal(typeof cardId, 'string', 'harness: P\'s cardId: ' + json(asked))
  const sent = await answerRoute(W.h, { sessionId: W.P, cardId, answers: [{ id: questionId, selected: ['Approve'] }] })
  assert.equal(sent.status, 200, 'harness: the owner\'s answer is accepted: ' + json(sent.json))
  await waitAdmitted(W.h, W.P, text, 'P admits the answer')
  await waitIdle(W.h, W.P, 'P idle')
  const proof = await observe(() => call(W.P, W.x, RAW.approval, withTask({ ...high, userApproval: { cardId, questionId } })))
  assert.equal(codeOf(proof.out), CODE.projectCard, 'a Project card is never proof: ' + json(proof.out))
  assert.deepEqual(proof.calls, [], 'Project card proof: nothing sent')
  const low = ownArgs(RAW.approval, { sessionId: worker, request, offerId: offerOf(request) })
  const control = await observe(() => call(W.P, W.x, RAW.approval, withTask(low)))
  assert.equal(valueOf(control.out, 'low-risk')?.ok, true, json(control.out))
  assert.deepEqual(control.calls.filter((c) => c.name === RAW.approval).map((c) => c.args), [low], 'the low-risk allow is sent once')
})

// ------------------------------------------------------------------------------------------------- R8

test('PS1W-R8 main\'s own approval_answer: a request of a Default task without a task Session (routed to main) reaches X once unchanged; a request routed to P (a non-Default Project) is refused forbidden with nothing sent', OPTIONS, async () => {
  await fresh()
  const x = W.fakes.x
  const ofDefault = await bound(TASK.D1, W.x, 'r8-default')
  const ofP = await bound(TASK.P1, W.x, 'r8-project')
  const dRequest = requestId('r8-d')
  const pRequest = requestId('r8-p')
  await raised(x, isMainTarget, { worker: ofDefault, request: dRequest, where: 'the Default task\'s request on main\'s lane' })
  await raised(x, (target) => isProjectTarget(target, W.P), { worker: ofP, request: pRequest, where: 'P\'s task\'s request on P\'s lane' })
  const tool = nameOf(W.x, RAW.approval)
  const refusedArgs = ownArgs(RAW.approval, { sessionId: ofP, request: pRequest, offerId: offerOf(pRequest) })
  const refused = await observe(() => W.h.call('managerCall', { tool, args: refusedArgs }))
  assert.ok(refused.out.offered.includes(tool), 'offered to main')
  assert.ok(json(refused.out.result).includes(CODE.forbidden), 'refused forbidden: ' + json(refused.out.result))
  assert.deepEqual(refused.calls.filter((c) => c.name === RAW.approval), [], 'nothing sent for P\'s request')
  const allowedArgs = ownArgs(RAW.approval, { sessionId: ofDefault, request: dRequest, offerId: offerOf(dRequest) })
  const allowed = await observe(() => W.h.call('managerCall', { tool, args: allowedArgs }))
  assert.equal(allowed.out.result?.isError ?? false, false, 'main\'s answer: ' + json(allowed.out.result))
  assert.equal(json(allowed.out.result).includes(CODE.forbidden), false, 'not forbidden: ' + json(allowed.out.result))
  assert.deepEqual(allowed.calls.filter((c) => c.name === RAW.approval).map((c) => [c.target, c.args]), [[x.label, allowedArgs]], 'main\'s answer reaches X unchanged')
})