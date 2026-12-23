/**
 * PS1-WORKER role tools on real Agents, core's tool half (the approved model, 2026-12-22): C1 the Project's three safety
 * tools, C2 the Task's engineering tools, C3 main's order gate, C5 answering a request that arrived before its task had a
 * Session, and main's own answers. Written from the lead's requirements only (black box; core's src/ was not read for
 * expectations). The façade rows without a DSH are ../bridge/project-work.mjs and ../bridge/role-tools.mjs; the C1 call
 * rules on real Projects are ./project-work-sessions.test.mjs.
 *
 * Requirement facts restated:
 * - C1: a Project session is offered exactly session_stop, session_release and sessions_list of each target.
 * - C2: a Task session is offered session_start, session_message, session_redirect, session_read, session_stop,
 *   session_release, approval_answer, question_answer, workspaces_list, models_list and presets_list; each requires its
 *   own taskId (another → task-not-owned, before anything is asked or sent); redirect / release only reach its own bound
 *   worker (else WORK_SESSION_NOT_BOUND, nothing sent); a listing is sent without taskId and asks the board nothing.
 * - C3: main is offered every listed tool but the starts; its session_message / session_redirect to a session a task holds
 *   is refused forbidden naming the task, nothing sent; a session no task holds works as before.
 * - C5: a request that arrived while its task had no Session is answered by the Task session started later (same binding).
 *   Main's own answer is allowed for a worker no task holds and for a Default task without a Session; for another
 *   Project's task without a Session only when that very request was routed to main earlier; forbidden for a task with its
 *   own Session. A request main was handed while its worker was unheld stays main's to settle (never the Task's), also
 *   after the worker is bound to a task with its own Session or that task's Session starts later.
 *
 * Level: system. A booted DSH 0.3 with core (./ps1-worker/fixture.mjs, child ./ps1-worker/world.mjs): Project P and its
 * sub-Project S created as the board creates them, task Sessions A (Default) and B (P) through taskSessions.create, main
 * the Fishball manager, a board stand-in, fake target DSHs X (connected before the Sessions) and Y (after). Connector
 * calls are counted on the fakes between quiet windows. Techniques: EP (roles, tools), BVA (blank / padded taskId),
 * decision tables (role x tool; caller x task; request's owner x history), state transitions (request raised -> task
 * Session started -> answered -> repeated; worker bound -> redirected -> released).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { CORE_TOOL_VISIBILITY, connectorTools } from '../support/targets-oracle.mjs'
import {
  PS1W_WORLD as PS, admittedAll, bootPs1w, connect, createProject, createTaskSession, epochOf, isMainTarget, isProjectTarget, isTaskTarget,
  json, marker, nameOf, namesOn, offerEvent, quiet, recordedWhere, requestId, waitTools, workerId, workerTarget,
} from './ps1-worker/fixture.mjs'

const RAW = Object.freeze({
  start: K1.TOOL.sessionStart, message: K1.TOOL.sessionMessage, redirect: K1.TOOL.sessionRedirect, read: K1.TOOL.sessionRead,
  stop: K1.TOOL.sessionStop, release: K1.TOOL.sessionRelease, approval: K1.TOOL.approvalAnswer, question: K1.TOOL.questionAnswer,
})
const WORK_TOOLS = Object.freeze(Object.values(RAW))
const LISTINGS = Object.freeze([K1.TOOL.workspacesList, K1.TOOL.modelsList, K1.TOOL.presetsList])
const PROJECT_OFFER = Object.freeze([RAW.stop, RAW.release, K1.TOOL.sessionsList])
const TASK_OFFER = Object.freeze([...WORK_TOOLS, ...LISTINGS])
const CODE = Object.freeze({ required: 'task-id-required', notOwned: 'task-not-owned', notBound: 'WORK_SESSION_NOT_BOUND', settled: 'already-settled', forbidden: 'forbidden' })
const PROJECT = Object.freeze({ P: 'proj_ps1w_tools_P', S: 'proj_ps1w_tools_S' })
const TASK = Object.freeze({
  A: 't_ps1w_tools_A', B: 't_ps1w_tools_B', P1: 't_ps1w_tools_P1', P2: 't_ps1w_tools_P2', D1: 't_ps1w_tools_D1', D2: 't_ps1w_tools_D2', D3: 't_ps1w_tools_D3', D4: 't_ps1w_tools_D4', unknown: 't_ps1w_tools_unknown',
})
const STEP = 'ps_fbtest_ps1w_1'
const VIA = Object.freeze({ native: 'native', definition: 'definition' })
const EXEC_OTHER = 'other-agent'
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE
const ABSENT = Symbol('absent')
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)
/** Every raw connector tool a fake lists that is not the link's own (mailbox, pairing). */
const ALL_RAW = Object.freeze(connectorTools(K1.TOOLS).map((t) => t.name).filter((n) => !linkOwned.has(n)))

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
  W.S = await createProject(W.h, PROJECT.S, { parent: PROJECT.P })
  for (const [taskId, projectId] of [[TASK.A, PS.defaultProject], [TASK.D1, PS.defaultProject], [TASK.D2, PS.defaultProject], [TASK.D3, PS.defaultProject], [TASK.D4, PS.defaultProject], [TASK.B, PROJECT.P], [TASK.P1, PROJECT.P], [TASK.P2, PROJECT.P]]) {
    await W.h.call('ps1wTask', { taskId, projectId })
  }
  W.A = await createTaskSession(W.h, TASK.A)
  W.B = await createTaskSession(W.h, TASK.B)
  W.fakes.y = await workerTarget('fbtest-ps1w-tools-y')
  W.y = await connect(W.h, W.fakes.y)
  W.views = [W.x, W.y]
  await waitTools(W.h, W.A, namesOn(W.views, TASK_OFFER), 'harness: A offered X\'s and Y\'s tools')
})
after(async () => {
  await W.h?.stop()
  for (const fake of fakes()) await fake.stop().catch(() => {})
})

// ---------------------------------------------------------------------------------------------- helpers

/** Each tool's own (connector) arguments for worker `sessionId`. */
function ownArgs(raw, { sessionId, request, offerId } = {}) {
  switch (raw) {
    case RAW.start: return { folder: '/tmp/fbtest-ps1w', message: 'fbtest-ps1w brief', attachments: [], title: 'fbtest-ps1w ' + marker('title') }
    case RAW.message: case RAW.redirect: return { sessionId, message: marker('message'), attachments: [] }
    case RAW.read: return { sessionId, maxMessages: 5, maxBytes: 4096 }
    case RAW.stop: return { sessionId, reason: 'fbtest-ps1w stop' }
    case RAW.release: return { sessionId }
    case RAW.approval: return { sessionId, approvalId: request, offerId, answer: { decision: K1.APPROVAL_DECISION.allow, risk: K1.RISK.low, reason: marker('reason') } }
    case RAW.question: return { sessionId, questionId: request, offerId, answers: [{ id: 'fbtest-q', selected: [], custom: marker('reason') }] }
    default: return {}
  }
}
const withTask = (own, taskId, stepId) => ({ ...own, ...(taskId === ABSENT ? {} : { taskId }), ...(stepId === undefined ? {} : { stepId }) })
const label = (taskId) => (taskId === ABSENT ? 'absent' : json(taskId))
const offerOf = (request) => K1.formatOfferId(request, K1.OFFER_ID.firstRevision)
/** One call of `view`'s raw tool resolved in `caller`'s Agent; `otherSessionId` runs it with that Session's Agent. */
const call = (caller, view, raw, args, { via = VIA.definition, otherSessionId } = {}) =>
  W.h.call('call', { sessionId: caller, name: nameOf(view, raw), via, args, ...(otherSessionId ? { exec: EXEC_OTHER, otherSessionId } : {}) })
/** Main's model calling X's raw tool in a turn. */
const mainCall = (raw, args) => W.h.call('managerCall', { tool: nameOf(W.x, raw), args })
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
/** A worker of `taskId` bound on `view`'s epoch as the board holds it (null: held by no task); answers its id. */
async function bound(taskId, view, labelText, more = {}) {
  const sessionId = more.sessionId ?? workerId(labelText)
  W.fakes[view === W.x ? 'x' : 'y'].box.workers.add(sessionId)
  if (taskId !== null) await W.h.call('ps1wSeed', { binding: { taskId, ...epochOf(view), stepId: null, ...more, sessionId } })
  return sessionId
}
/** One request raised by `worker` on X, waited for until recorded on a lane `accept` admits; answers the event. */
async function raised(accept, { type = E.permission, worker, request, where }) {
  const event = offerEvent(W.fakes.x, type, { worker, approvalId: request })
  W.fakes.x.enqueue(event)
  await recordedWhere(W.h, event.eventId, accept, where ?? type)
  return event
}
const mark = () => new Map(fakes().map((f) => [f, f.calls.length]))
/** The connector calls since `m` but the link's own; `names` keeps only those tools (core's own reads are not sends). */
const since = (m, names = TASK_OFFER) => fakes().flatMap((f) => f.calls.slice(m.get(f) ?? 0).filter((c) => names.includes(c.name)).map((c) => [f.label, c.name, c.args]))
/** One call observed between quiet windows: its outcome and the worker calls it caused. */
async function observe(work) {
  await quiet(fakes())
  const m = mark()
  const out = await work()
  await quiet(fakes())
  return { out, calls: since(m) }
}
async function fresh() {
  assert.deepEqual(await W.h.call('ps1wPortRegister', {}), { ok: true })
  await W.h.call('ps1wScript', {})
  await quiet(fakes())
  await W.h.call('ps1wClearLog')
}
const onP = (target) => isProjectTarget(target, W.P)

// ------------------------------------------------------------------------------------- offered sets

test('PS1W-ROLE-DT-01 role x offered target tools on X (connected before) and Y (after): Project P and sub-Project S exactly session_stop, session_release, sessions_list; Tasks A (Default) and B (P) exactly the eight work tools and three listings; main every listed tool but session_start', OPTIONS, async () => {
  const any = new Set(namesOn(W.views, ALL_RAW))
  const rows = [['P', W.P, PROJECT_OFFER], ['S', W.S, PROJECT_OFFER], ['A', W.A, TASK_OFFER], ['B', W.B, TASK_OFFER]]
  for (const [who, id, offer] of rows) {
    const wanted = namesOn(W.views, offer)
    const have = await waitTools(W.h, id, wanted, who)
    assert.deepEqual(have.filter((n) => any.has(n)).sort(), [...wanted].sort(), who)
  }
  const main = (await W.h.call('managerTools')).map((t) => t.name)
  assert.deepEqual(main.filter((n) => any.has(n)).sort(), namesOn(W.views, ALL_RAW.filter((raw) => raw !== RAW.start)).sort(), 'main')
})

test('PS1W-C2-EP-01 declaration: every Task tool declares taskId as a required string and is offered to the Task\'s model; the work tools also an optional stepId; the connector\'s own fields are kept', OPTIONS, async () => {
  const resolved = await W.h.call('resolved', { sessionId: W.A, toolNames: namesOn([W.x], TASK_OFFER) })
  const declared = await W.h.call('declared', { sessionId: W.A })
  for (const raw of TASK_OFFER) {
    const n = nameOf(W.x, raw)
    const p = resolved[n]?.parameters
    assert.equal(p?.properties?.taskId?.type, 'string', n + ': ' + json(p))
    assert.ok(p.required?.includes('taskId'), n + ': taskId required')
    assert.ok(declared.find((t) => t.name === n)?.parameters?.required?.includes('taskId'), n + ': the model sees taskId required')
    if (LISTINGS.includes(raw)) continue
    assert.equal(p.properties.stepId?.type, 'string', n + ': stepId')
    assert.equal(p.required.includes('stepId'), false, n + ': stepId optional')
    if (raw !== RAW.start) assert.ok(p.properties.sessionId, n + ': keeps sessionId')
  }
})

// ------------------------------------------------------------------------------------------------- C2

test('PS1W-C2-DT-01 authorization of every Task tool on both paths: taskId absent / blank / non-string -> task-id-required; another task\'s, an unknown or a padded id -> task-not-owned; A\'s definition run by main\'s, P\'s or B\'s Agent -> task-not-owned; nothing asked of the board, nothing sent', OPTIONS, async () => {
  await fresh()
  const worker = await bound(TASK.A, W.x, 'c2-auth')
  const rows = [
    ...[ABSENT, '', ' ', 42, null].map((taskId) => ({ taskId, code: CODE.required })),
    ...[TASK.B, TASK.D1, TASK.unknown, ' ' + TASK.A, TASK.A + ' '].map((taskId) => ({ taskId, code: CODE.notOwned })),
    ...[W.main, W.P, W.B].map((other) => ({ taskId: TASK.A, code: CODE.notOwned, other })),
  ]
  await quiet(fakes())
  const m = mark()
  for (const raw of TASK_OFFER) for (const row of rows) for (const via of row.other ? [VIA.definition] : Object.values(VIA)) {
    const request = requestId('c2')
    const out = await call(W.A, W.x, raw, withTask(ownArgs(raw, { sessionId: worker, request, offerId: offerOf(request) }), row.taskId), { via, otherSessionId: row.other })
    assertThrown(out, row.code, raw + ' taskId=' + label(row.taskId) + (row.other ? ' exec ' + row.other : ''))
  }
  await quiet(fakes())
  assert.deepEqual(since(m), [], 'zero connector calls')
  assert.deepEqual(await workLog(), [], 'no check, attach or workSession')
})

test('PS1W-C2-ST-01 the Task directs its own worker: start -> message -> redirect -> read -> stop -> release each reach X once without taskId, admitted by workSession for that worker (start: check and attach)', OPTIONS, async () => {
  await fresh()
  const started = await observe(() => call(W.B, W.x, RAW.start, withTask(ownArgs(RAW.start), TASK.B), { via: VIA.native }))
  const worker = valueOf(started.out, 'start').sessionId
  assert.equal(typeof worker, 'string', json(started.out))
  assert.deepEqual((await workLog()).map((e) => [e.method, e.args]), [['check', { taskId: TASK.B }], ['attach', { taskId: TASK.B, ...epochOf(W.x), sessionId: worker }]])
  for (const raw of [RAW.message, RAW.redirect, RAW.read, RAW.stop, RAW.release]) {
    await W.h.call('ps1wClearLog')
    const own = ownArgs(raw, { sessionId: worker })
    const { out, calls } = await observe(() => call(W.B, W.x, raw, withTask(own, TASK.B), { via: VIA.native }))
    assert.equal(valueOf(out, raw)?.ok, true, raw + ': ' + json(out))
    assert.deepEqual(calls, [[W.fakes.x.label, raw, own]], raw + ': sent once, without taskId')
    assert.deepEqual((await workLog()).map((e) => [e.method, e.args]), [['workSession', { taskId: TASK.B, ...epochOf(W.x), sessionId: worker, ...([RAW.message, RAW.redirect].includes(raw) ? { order: true } : {}) }]], raw + ': an order says so')
  }
})

test('PS1W-C2-DT-02 redirect / release reach only the Task\'s own bound worker: another task\'s, one no task holds, its own on Y through X\'s tool, or a step-bound one without its stepId -> WORK_SESSION_NOT_BOUND, nothing sent; with the stepId it is sent', OPTIONS, async () => {
  await fresh()
  const stepped = await bound(TASK.A, W.x, 'c2-step', { stepId: STEP })
  const cells = [
    { label: 'another task\'s', sessionId: await bound(TASK.B, W.x, 'c2-b') },
    { label: 'held by no task', sessionId: await bound(null, W.x, 'c2-free') },
    { label: 'own on Y via X', sessionId: await bound(TASK.A, W.y, 'c2-y') },
    { label: 'step-bound without stepId', sessionId: stepped },
    { label: 'step-bound with stepId', sessionId: stepped, stepId: STEP, ok: true },
  ]
  for (const cell of cells) for (const raw of [RAW.redirect, RAW.release]) {
    const own = ownArgs(raw, { sessionId: cell.sessionId })
    const { out, calls } = await observe(() => call(W.A, W.x, raw, withTask(own, TASK.A, cell.stepId)))
    const where = cell.label + ' ' + raw
    if (cell.ok) assert.equal(valueOf(out, where)?.ok, true, where + ': ' + json(out))
    else assert.equal(codeOf(out), CODE.notBound, where + ': ' + json(out))
    assert.deepEqual(calls, cell.ok ? [[W.fakes.x.label, raw, own]] : [], where)
  }
})

test('PS1W-C2-EP-02 listings: A\'s workspaces_list, models_list and presets_list with its own taskId are each sent once to X without it, and ask the board nothing', OPTIONS, async () => {
  await fresh()
  for (const raw of LISTINGS) {
    const { out, calls } = await observe(() => call(W.A, W.x, raw, { taskId: TASK.A }, { via: VIA.native }))
    assert.equal(out.isError ?? false, false, raw + ': ' + json(out))
    assert.deepEqual(calls, [[W.fakes.x.label, raw, {}]], raw)
  }
  assert.deepEqual(await workLog(), [])
})

// ------------------------------------------------------------------------------------------------- C3

test('PS1W-C3-DT-01 main\'s message / redirect: to a worker held by a Default task (with or without a Session) or by P\'s task -> forbidden naming the task; to an id X does not list as managed -> forbidden; nothing sent; to a listed one no task holds -> sent once unchanged', OPTIONS, async () => {
  await fresh()
  for (const raw of [RAW.message, RAW.redirect]) {
    const { out, calls } = await observe(() => mainCall(raw, ownArgs(raw, { sessionId: workerId('c3-unlisted') })))
    assert.ok(json(out.result).includes(CODE.forbidden), raw + ' unlisted: ' + json(out.result))
    assert.deepEqual(calls.filter(([, name]) => name === raw), [], raw + ' unlisted: nothing sent')
  }
  for (const taskId of [TASK.A, TASK.D1, TASK.P1, null]) for (const raw of [RAW.message, RAW.redirect]) {
    const own = ownArgs(raw, { sessionId: await bound(taskId, W.x, 'c3') })
    const { out, calls } = await observe(() => mainCall(raw, own))
    const sent = calls.filter(([, name]) => name === raw)
    if (taskId === null) {
      assert.equal(json(out.result).includes(CODE.forbidden), false, raw + ': ' + json(out.result))
      assert.deepEqual(sent, [[W.fakes.x.label, raw, own]], raw + ': sent once')
    } else {
      assert.ok(json(out.result).includes(CODE.forbidden) && json(out.result).includes(taskId), raw + ' ' + taskId + ': ' + json(out.result))
      assert.deepEqual(sent, [], raw + ' ' + taskId + ': nothing sent')
    }
  }
})

// ------------------------------------------------------------------------------------------------- C5

for (const row of [
  { id: 'PS1W-C5-ST-01', who: 'P\'s task', task: TASK.P1, first: () => onP, lane: 'P\'s lane' },
  { id: 'PS1W-C5-ST-02', who: 'a Default task', task: TASK.D1, first: () => isMainTarget, lane: 'main\'s lane' },
]) test(row.id + ' a permission and a question of the worker of ' + row.who + ' arrive while it has no Session (on ' + row.lane + '); its Session started later answers each once under the same binding; a repeat is already-settled with nothing sent', OPTIONS, async () => {
  await fresh()
  const worker = await bound(row.task, W.x, 'c5')
  const rows = [[E.permission, RAW.approval], [E.question, RAW.question]].map(([type, raw]) => ({ type, raw, request: requestId('c5') }))
  for (const r of rows) await raised(row.first(), { type: r.type, worker, request: r.request })
  const session = await createTaskSession(W.h, row.task)
  await waitTools(W.h, session, namesOn([W.x], TASK_OFFER), 'the later Task session')
  for (const r of rows) {
    const own = ownArgs(r.raw, { sessionId: worker, request: r.request, offerId: offerOf(r.request) })
    const main = await observe(() => mainCall(r.raw, ownArgs(r.raw, { sessionId: worker, request: r.request, offerId: offerOf(r.request) })))
    assert.ok(json(main.out.result).includes(CODE.forbidden), r.raw + ': main may no longer answer it: ' + json(main.out.result))
    assert.deepEqual(main.calls.filter(([, name]) => name === r.raw), [])
    const first = await observe(() => call(session, W.x, r.raw, withTask(own, row.task)))
    assert.equal(valueOf(first.out, r.raw)?.ok, true, r.raw + ': ' + json(first.out))
    assert.deepEqual(first.calls.filter(([, name]) => name === r.raw), [[W.fakes.x.label, r.raw, own]], r.raw + ': sent once, without taskId')
    const again = await observe(() => call(session, W.x, r.raw, withTask(own, row.task)))
    assert.equal(codeOf(again.out), CODE.settled, r.raw + ' repeat: ' + json(again.out))
    assert.deepEqual(again.calls.filter(([, name]) => name === r.raw), [], r.raw + ' repeat: nothing sent')
  }
})

test('PS1W-C5-DT-01 main\'s own approval_answer / question_answer: a worker no task holds and a Default task\'s without a Session -> sent once; P\'s task\'s request routed to P -> forbidden; P\'s task\'s request that main was routed earlier (its worker then unheld) -> sent once; a task with its own Session -> forbidden; every refusal sends nothing', OPTIONS, async () => {
  await fresh()
  for (const [type, raw] of [[E.permission, RAW.approval], [E.question, RAW.question]]) {
    const rows = [
      { label: 'no task', task: null, lane: isMainTarget, ok: true },
      { label: 'Default without a Session', task: TASK.D2, lane: isMainTarget, ok: true },
      { label: 'P\'s task, routed to P', task: TASK.P2, lane: onP, ok: false },
      { label: 'P\'s task, routed to main earlier', task: null, later: TASK.P2, lane: isMainTarget, ok: true },
      { label: 'task with its own Session', task: TASK.A, lane: (target) => isTaskTarget(target, W.A), ok: false },
    ]
    for (const row of rows) {
      const worker = await bound(row.task, W.x, 'c5-main')
      const request = requestId('c5m')
      const event = await raised(row.lane, { type, worker, request, where: row.label })
      if (row.lane === isMainTarget) await admittedAll(W.h, W.main, [event.eventId], row.label)
      if (row.later) await bound(row.later, W.x, '', { sessionId: worker })
      const own = ownArgs(raw, { sessionId: worker, request, offerId: offerOf(request) })
      const { out, calls } = await observe(() => mainCall(raw, own))
      const where = raw + ', ' + row.label + ': ' + json(out.result)
      assert.equal(json(out.result).includes(CODE.forbidden), !row.ok, where)
      assert.deepEqual(calls.filter(([, name]) => name === raw), row.ok ? [[W.fakes.x.label, raw, own]] : [], where)
    }
  }
})

for (const row of [
  { id: 'PS1W-C5-ST-03', who: 'a task with its own Session', tasks: [TASK.A, TASK.A] },
  { id: 'PS1W-C5-ST-04', who: 'a Default task whose Session starts later', tasks: [TASK.D3, TASK.D4], later: true },
]) test(row.id + ' a permission and a question routed to main while their worker was unheld, the worker then bound to ' + row.who + ': the Task\'s answer is refused with nothing sent, main still settles each once; a request raised after the binding is the Task\'s: main forbidden, nothing sent', OPTIONS, async () => {
  await fresh()
  for (const [i, [type, raw]] of [[E.permission, RAW.approval], [E.question, RAW.question]].entries()) {
    const taskId = row.tasks[i]
    const worker = await bound(null, W.x, 'c5-kept')
    const request = requestId('c5-kept')
    const event = await raised(isMainTarget, { type, worker, request, where: raw + ' while unheld' })
    await admittedAll(W.h, W.main, [event.eventId], raw + ' while unheld')
    await bound(taskId, W.x, '', { sessionId: worker })
    const session = row.later ? await createTaskSession(W.h, taskId) : W.A
    await waitTools(W.h, session, namesOn([W.x], TASK_OFFER), taskId)
    const argsOf = (id) => ownArgs(raw, { sessionId: worker, request: id, offerId: offerOf(id) })
    const sentBy = (calls) => calls.filter(([, name]) => name === raw)
    const task = await observe(() => call(session, W.x, raw, withTask(argsOf(request), taskId)))
    assert.equal(codeOf(task.out), 'expired', raw + ': never routed to the Task: ' + json(task.out))
    assert.deepEqual(sentBy(task.calls), [], raw + ': the Task sent nothing')
    const own = argsOf(request)
    const main = await observe(() => mainCall(raw, own))
    assert.equal(json(main.out.result).includes(CODE.forbidden), false, raw + ': ' + json(main.out.result))
    assert.deepEqual(sentBy(main.calls), [[W.fakes.x.label, raw, own]], raw + ': main settles it once')
    const next = requestId('c5-after')
    await raised((target) => isTaskTarget(target, session), { type, worker, request: next, where: raw + ' after the binding' })
    const late = await observe(() => mainCall(raw, argsOf(next)))
    assert.ok(json(late.out.result).includes(CODE.forbidden), raw + ' after the binding: ' + json(late.out.result))
    assert.deepEqual(sentBy(late.calls), [], raw + ' after the binding: nothing sent')
  }
})
