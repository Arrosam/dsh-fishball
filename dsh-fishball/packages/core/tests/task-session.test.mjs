/**
 * S01 (创建无父会话的普通任务): core's createTaskSessions (src/manager/task-session.js) makes blank ordinary
 * task sessions with no parent, in a booted DSH with core (real agents, agentPresets, compaction and
 * session persistence; the scripted model answers). Written from the task contract only; the module is
 * a black box imported bound to the running DSH (manager/task-session-world.mjs, the child side).
 *
 * Requirement facts restated (never read from the implementation):
 * - TASK_SESSION is frozen and TASK_SESSION.preset is 'fishball-task'; the default preset stays 'fishball'.
 * - createTaskSessions(ctx, {model}) throws TypeError synchronously without ctx.get() or a model function;
 *   it answers a frozen {create}. 'agents' and 'agentPresets' are read on each create.
 * - create({cwd}) needs an absolute path string (else a TypeError rejection); a missing directory is made.
 *   Each call mints a new id 'session-fishball-task-…' with header agentPreset 'fishball-task', no
 *   parentSession, not seeded, no seed history; handle.agent.id === sessionId. Concurrent calls are
 *   independent. Main's record (<home>/fishball/chat.json) and main's session id are never touched.
 * - Without 'agents' or 'agentPresets', create rejects with TaskSessionError code 'task-session-unavailable'.
 * - model() answers main's current selection, used by the task; undefined leaves DSH's default.
 * - The task preset mounts the task tool root (no native ask_user_question, run_code, subagent, skill,
 *   CUA, agent messaging) and DSH's built-in compaction; no manager persona.
 *
 * Techniques: EP/BVA over cwd (absent request, absent cwd, empty, relative, non-string kinds, existing
 * dir, missing nested dir); decision tables over ctx × options and agents × agentPresets; state
 * transitions of a factory whose service arrives late and leaves again, and of one task session over
 * several steps; concurrency of nine creates into one missing folder.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { FAKE, FAKE_MODELS } from 'fishball-test-helpers/fake-llm'
import { bootCore } from './support/core-world.mjs'

const S01 = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'task-session-world.mjs'),
  preset: 'fishball-task', mainPreset: 'fishball', prefix: 'session-fishball-task-',
  error: Object.freeze({ name: 'TaskSessionError', unavailable: 'task-session-unavailable' }),
  exports: Object.freeze(['TASK_SESSION', 'TaskSessionError', 'createTaskSessions']),
  handleKeys: Object.freeze(['handle', 'sessionId']),
  concurrency: 9,
  /** A line of the manager's persona (core's src/persona.js role text). */
  persona: 'You are Fishball',
  native: 'ask_user_question',
  /** DSH tools a task session neither declares nor runs (native ask, PTC, subagents and messaging, skills, CUA). */
  denied: Object.freeze(['ask_user_question', 'run_code', 'subagent', 'subagent_fork', 'list_agents', 'send_message', 'wait_agent', 'skill', 'cua']),
  denyDirect: Object.freeze(['ask_user_question', 'run_code', 'subagent']),
  services: Object.freeze({ agents: 'agents', agentPresets: 'agentPresets' }),
  omit: Object.freeze({ request: 'request', cwd: 'cwd' }),
  ctxKind: Object.freeze({ row: 'row', undefined: 'undefined', null: 'null', empty: 'empty', getNotFunction: 'get-not-function' }),
  optionsKind: Object.freeze({ valid: 'valid', undefined: 'undefined', empty: 'empty', modelObject: 'model-object', modelString: 'model-string' }),
  userMessage: 'user/message', ownerSource: 'user', compactionEvent: 'compaction/', compactionPurpose: 'compaction',
  origins: Object.freeze({ subagent: 'subagent', side: 'side' }),
  /** Steps of S01-3: plain user turns, one turn with a tool step, then more turns. */
  steps: 4, unknownTool: 'fbtest_s01_no_such_tool',
  root: 'fbtest-s01',
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
const ROUTABLE = Object.freeze({ provider: FAKE.provider, model: FAKE_MODELS.b })

const marker = (label) => `s01:${label}:${crypto.randomUUID()}`
const json = (value) => JSON.stringify(value)
/** The texts of the log's user messages; with `kind`, only those of that source (DSH's runtime context is another source). */
const userTexts = (events, kind) => events.filter((e) => e.type === S01.userMessage && (kind === undefined || e.data.source?.kind === kind)).map((e) => (e.data.content ?? []).map((b) => b.text ?? '').join(''))

/** One world for the file: main activated, then given a turn whose user message carries MAIN only. */
const W = {}
before(async () => {
  W.h = await bootCore(undefined, { extension: S01.extension })
  W.cwd = (await W.h.call('info')).cwd
  W.mainId = (await W.h.call('ensure')).id
  W.mainMarker = marker('main')
  W.mainRequests = await W.h.call('turn', { sessionId: W.mainId, text: W.mainMarker })
  // Preconditions (harness, not product oracles): main really holds the marker and its persona.
  assert.ok(userTexts(await W.h.call('logEvents', { sessionId: W.mainId })).some((t) => t.includes(W.mainMarker)), 'main log holds the marker')
  assert.ok(W.mainRequests[0].system.includes(S01.persona), 'main runs with the manager persona')
  W.record = await W.h.call('record')
  assert.notEqual(W.record.bytes, null, `main's record ${W.record.file} exists`)
})
after(() => W.h?.stop())

const dir = (...parts) => path.join(W.cwd, S01.root, ...parts)

/** Main untouched: same id, same live Agent, chat.json byte-identical to the one read at boot. */
async function assertMainUnchanged(where) {
  assert.equal(await W.h.call('managerId'), W.mainId, `${where}: main's session id`)
  assert.equal(await W.h.call('managerAgentId'), W.mainId, `${where}: main's live Agent`)
  assert.deepEqual(await W.h.call('record'), W.record, `${where}: main's chat.json bytes`)
}

/** A fulfilled create: a fresh prefixed id that is the live, registered handle.agent. */
function assertCreated(result, where) {
  assert.equal(result.status, 'fulfilled', `${where}: ${json(result)}`)
  assert.equal(result.sync, false, where)
  assert.ok(result.sessionId.startsWith(S01.prefix), `${where}: id ${result.sessionId}`)
  assert.ok(S01.handleKeys.every((key) => result.keys.includes(key)), `${where}: {sessionId, handle}: ${result.keys}`)
  assert.equal(result.agentId, result.sessionId, `${where}: handle.agent.id`)
  assert.equal(result.sessionOfAgent, result.sessionId, `${where}: handle.agent.session.id`)
  assert.equal(result.registered, true, `${where}: DSH's agents registry holds handle.agent`)
  assert.equal(result.disposable, true, `${where}: handle.dispose`)
}

/** An ordinary, parentless, unseeded task header in `cwd` (canonical). */
async function assertOrdinaryHeader(sessionId, cwd, where) {
  const header = await W.h.call('header', { sessionId })
  assert.ok(header, `${where}: ${sessionId} has a durable header`)
  assert.equal(header.id, sessionId, where)
  assert.equal(header.agentPreset, S01.preset, `${where}: header agentPreset`)
  assert.equal(Object.hasOwn(header, 'parentSession'), false, `${where}: parentSession ${header.parentSession}`)
  assert.equal(header.isSeeded, false, `${where}: isSeeded`)
  assert.equal(header.origin, undefined, `${where}: origin (absent = ordinary) ${header.origin}`)
  assert.ok(!Object.values(S01.origins).includes(header.origin), where)
  assert.equal(header.delegationDepth ?? 0, 0, `${where}: top-level delegation depth`)
  assert.equal(header.cwd, (await W.h.call('fileFacts', { file: cwd })).real, `${where}: header cwd`)
  return header
}

/** Nine concurrent creates into one missing folder; answers their ids. */
async function createNine(label) {
  const cwd = dir(label, 'nested', 'missing')
  assert.equal((await W.h.call('fileFacts', { file: cwd })).exists, false, 'harness: the folder starts missing')
  const { results, before: liveBefore, after: liveAfter } = await W.h.call('create', { count: S01.concurrency, cwd, selection: ROUTABLE })
  results.forEach((r, i) => assertCreated(r, `${label} #${i}`))
  const ids = results.map((r) => r.sessionId)
  assert.equal(new Set(ids).size, S01.concurrency, `nine distinct ids: ${ids}`)
  assert.ok(!ids.includes(W.mainId), 'no task reuses main')
  assert.equal(liveAfter - liveBefore, S01.concurrency, 'nine new live Agents')
  return { cwd, ids }
}

test('S01 contract: frozen TASK_SESSION names the fishball-task preset, TaskSessionError is an Error, the factory is a frozen {create}', OPTIONS, async () => {
  const c = await W.h.call('contract')
  for (const name of S01.exports) assert.ok(c.exports.includes(name), `export ${name}: ${c.exports}`)
  assert.deepEqual(c.taskSession, { frozen: true, preset: S01.preset })
  assert.deepEqual(c.error, { isClass: true, extendsError: true })
  assert.deepEqual(c.factory, { frozen: true, keys: ['create'], create: 'function' })
  const facts = await W.h.call('presetFacts', {})
  assert.equal(facts.defaultId, S01.mainPreset, 'the default preset stays fishball, never fishball-task')
  assert.equal(facts.composed, S01.mainPreset, 'main runs the fishball preset')
})

// Decision table ctx × options: only (row ctx, model function) builds a factory; every other row throws a TypeError at once.
const FACTORY_TABLE = Object.freeze([
  ...Object.values(S01.ctxKind).filter((k) => k !== S01.ctxKind.row).map((ctxKind) => ({ ctxKind, optionsKind: S01.optionsKind.valid, ok: false })),
  ...Object.values(S01.optionsKind).filter((k) => k !== S01.optionsKind.valid).map((optionsKind) => ({ ctxKind: S01.ctxKind.row, optionsKind, ok: false })),
  { ctxKind: S01.ctxKind.empty, optionsKind: S01.optionsKind.empty, ok: false },
  { ctxKind: S01.ctxKind.row, optionsKind: S01.optionsKind.valid, ok: true },
])

test('S01 DT factory: a ctx without get() or options without a model function throws TypeError synchronously', OPTIONS, async () => {
  for (const row of FACTORY_TABLE) {
    const out = await W.h.call('factory', row)
    const where = `ctx=${row.ctxKind} options=${row.optionsKind}: ${json(out)}`
    if (row.ok) assert.deepEqual(out, { threw: false, create: 'function' }, where)
    else {
      assert.equal(out.threw, true, where)
      assert.equal(out.isTypeError, true, where)
    }
  }
})

test('S01-1 nine concurrent creates: nine distinct ordinary sessions without a parent; main id and chat.json byte-identical', OPTIONS, async () => {
  await assertMainUnchanged('before')
  const { cwd, ids } = await createNine('s01-1')
  assert.deepEqual(await W.h.call('fileFacts', { file: cwd }), { exists: true, dir: true, real: (await W.h.call('fileFacts', { file: cwd })).real }, 'the missing folder was made')
  for (const id of ids) await assertOrdinaryHeader(id, cwd, id)
  for (const id of ids) {
    const facts = await W.h.call('presetFacts', { sessionId: id })
    assert.equal(facts.composed, S01.preset, `${id} is composed under fishball-task`)
  }
  await assertMainUnchanged('after nine creates')
})

test('S01-2 nine new sessions: blank initial logs; each probe reaches only its own model requests and log, never main\'s marker or persona', OPTIONS, async () => {
  const { ids } = await createNine('s01-2')
  const foreign = [W.mainMarker, S01.persona]
  for (const id of ids) {
    const events = await W.h.call('logEvents', { sessionId: id })
    assert.deepEqual(userTexts(events), [], `${id} starts with no user message`)
    for (const text of foreign) assert.ok(!json(events).includes(text), `${id} initial log holds ${text}`)
  }
  const probes = new Map(ids.map((id) => [id, marker(`probe-${id}`)]))
  const turns = await Promise.all(ids.map((id) => W.h.call('taskTurn', { sessionId: id, text: probes.get(id) })))
  for (const [index, id] of ids.entries()) {
    const own = probes.get(id)
    const others = [...probes.values()].filter((p) => p !== own)
    const { idle, requests } = turns[index]
    assert.equal(idle, true, `${id}: the turn ends`)
    assert.ok(requests.length > 0, `${id}: the probe reached the model (turn ends ${json(turns[index].ends)})`)
    for (const request of requests) {
      const body = json(request)
      assert.equal(request.sessionId, id)
      assert.ok(body.includes(own), `${id}: the request carries its own probe`)
      for (const text of [...foreign, ...others]) assert.ok(!body.includes(text), `${id}: a model request carries ${text}`)
    }
    const events = await W.h.call('logEvents', { sessionId: id })
    assert.deepEqual(userTexts(events, S01.ownerSource), [own], `${id}: its log holds only its own probe`)
    for (const text of [...foreign, ...others]) assert.ok(!json(events).includes(text), `${id}: its log holds ${text}`)
  }
  const mainLog = json(await W.h.call('logEvents', { sessionId: W.mainId }))
  for (const probe of probes.values()) assert.ok(!mainLog.includes(probe), `main's log holds a task probe ${probe}`)
  await assertMainUnchanged('after nine probes')
})

test('S01-3 steps below the thresholds: the same session id, no compaction event or summary; DSH\'s built-in compaction is composed under fishball-task', OPTIONS, async () => {
  const cwd = dir('s01-3')
  const { results: [created] } = await W.h.call('create', { cwd, selection: ROUTABLE })
  assertCreated(created, 's01-3')
  const id = created.sessionId
  const facts = await W.h.call('presetFacts', { sessionId: id })
  assert.equal(facts.composed, S01.preset, 'agentPresets.composedPreset(handle.agent.ctx)')
  assert.deepEqual(facts.compaction, { defined: true, basic: true }, "agentPresets.serviceFor(handle.agent, 'compaction') is DSH's BasicCompactionEngine")
  // State transitions: turn, turn with a tool step (model → tool error → model), more turns.
  const plan = [
    ...Array.from({ length: S01.steps / 2 }, () => ({ scripts: [] })),
    { scripts: [[{ tool: S01.unknownTool, args: {} }]] },
    ...Array.from({ length: S01.steps / 2 }, () => ({ scripts: [] })),
  ]
  let requests = 0
  for (const [index, { scripts }] of plan.entries()) {
    const turn = await W.h.call('taskTurn', { sessionId: id, text: marker(`step-${index}`), scripts })
    assert.equal(turn.idle, true, `step ${index} ends`)
    assert.ok(turn.requests.length > 0, `step ${index} reached the model: ${json(turn.ends)}`)
    assert.ok(turn.requests.every((r) => r.sessionId === id), `step ${index} stays on ${id}`)
    requests += turn.requests.length
    const now = await W.h.call('presetFacts', { sessionId: id })
    assert.deepEqual([now.agentId, now.sessionOfAgent, now.registered, now.composed], [id, id, true, S01.preset], `after step ${index}: ${json(now)}`)
  }
  assert.ok(requests > plan.length, `the tool step added a model request (${requests} requests over ${plan.length} turns)`)
  const types = (await W.h.call('logEvents', { sessionId: id })).map((e) => e.type)
  assert.deepEqual(types.filter((t) => t.startsWith(S01.compactionEvent)), [], `no compaction event: ${[...new Set(types)]}`)
  assert.deepEqual(await W.h.call('aux', { sessionId: id, purpose: S01.compactionPurpose }), [], 'the compaction engine asked the model for no summary')
  assert.equal((await W.h.call('header', { sessionId: id })).agentPreset, S01.preset)
  await assertMainUnchanged('after the steps')
})

test('S01 F04a task scope: ask_user_question and other denied DSH tools are neither declared nor executable; main still declares ask_user_question', OPTIONS, async () => {
  assert.equal(W.mainRequests[0].tools.filter((name) => name === S01.native).length, 1, `main declares ${S01.native}: ${W.mainRequests[0].tools}`)
  const { results: [created] } = await W.h.call('create', { cwd: dir('f04a'), selection: ROUTABLE })
  assertCreated(created, 'f04a')
  const id = created.sessionId
  const declarations = await W.h.call('taskTurn', { sessionId: id, text: marker('declarations') })
  const [first] = declarations.requests
  assert.ok(first, `the task turn reached the model: ${json(declarations.ends)}`)
  for (const name of S01.denied) assert.ok(!first.tools.includes(name), `task declares ${name}: ${first.tools}`)
  assert.ok(!first.system.includes(S01.persona), 'no manager persona in the task')
  const question = { questions: [{ id: 's01-q', question: marker('task-question') }] }
  for (const tool of S01.denyDirect) {
    const out = await W.h.call('direct', { sessionId: id, tool, args: tool === S01.native ? question : {} })
    assert.equal(out.settled, true, `${tool} (direct) must not wait: ${json(out)}`)
    assert.equal(out.isError, true, `${tool} (direct) refused: ${out.text}`)
    assert.ok(!out.pending.includes(id), `${tool} (direct) left a native question pending`)
  }
  const step = await W.h.call('stepCall', { sessionId: id, tool: S01.native, args: question, text: marker('ask-step') })
  assert.equal(step.settled, true, `${S01.native} (step) must not wait: ${json(step)}`)
  assert.equal(step.isError, true, `${S01.native} (step) refused: ${step.text}`)
  assert.ok(!step.declared.includes(S01.native))
  assert.ok(!step.pending.includes(id), 'no native question pending for the task')
})

// EP/BVA over the request: every class but an absolute path string is a TypeError rejection that creates nothing.
const INVALID_CWD = Object.freeze([
  { label: 'no request', omit: S01.omit.request },
  { label: 'no cwd', omit: S01.omit.cwd },
  { label: 'empty string', cwd: '' },
  { label: 'relative', cwd: path.join(S01.root, 'relative') },
  { label: 'dot-relative', cwd: '.' + path.sep + S01.root },
  { label: 'number', cwd: 42 },
  { label: 'null', cwd: null },
  { label: 'boolean', cwd: true },
  { label: 'object', cwd: {} },
  { label: 'array of an absolute path', cwd: ['/'] },
])

test('S01 EP/BVA cwd: missing, empty, relative or non-string → TypeError rejection, no session; existing or missing absolute folder → created', OPTIONS, async () => {
  for (const row of INVALID_CWD) {
    const { results: [out], before: liveBefore, after: liveAfter } = await W.h.call('create', row)
    const where = `${row.label}: ${json(out)}`
    assert.equal(out.sync, false, `${where}: create rejects, it does not throw`)
    assert.equal(out.status, 'rejected', where)
    assert.equal(out.isTypeError, true, where)
    assert.equal(liveAfter, liveBefore, `${where}: no session was created`)
  }
  const existing = dir('existing')
  await W.h.call('mkdir', { dir: existing })
  const missing = dir('missing', 'a', 'b', 'c')
  assert.equal((await W.h.call('fileFacts', { file: dir('missing') })).exists, false, 'harness: missing starts missing')
  for (const [label, cwd] of [['existing folder', existing], ['missing nested folder', missing]]) {
    const { results: [out] } = await W.h.call('create', { cwd })
    assertCreated(out, label)
    assert.equal((await W.h.call('fileFacts', { file: cwd })).dir, true, `${label}: the folder exists`)
    await assertOrdinaryHeader(out.sessionId, cwd, label)
  }
  await assertMainUnchanged('after the cwd rows')
})

// Decision table agents × agentPresets: both present creates; any absent fails closed.
const SERVICE_TABLE = Object.freeze([
  { hidden: [], ok: true },
  { hidden: [S01.services.agents], ok: false },
  { hidden: [S01.services.agentPresets], ok: false },
  { hidden: [S01.services.agents, S01.services.agentPresets], ok: false },
])

test('S01 DT services: without agents or agentPresets, create rejects TaskSessionError task-session-unavailable and creates nothing', OPTIONS, async () => {
  for (const row of SERVICE_TABLE) {
    const { results: [out], before: liveBefore, after: liveAfter } = await W.h.call('create', { cwd: dir('services'), hidden: row.hidden })
    const where = `hidden=[${row.hidden}]: ${json(out)}`
    if (row.ok) { assertCreated(out, where); continue }
    assert.equal(out.sync, false, `${where}: a rejection, not a throw`)
    assert.equal(out.status, 'rejected', where)
    assert.equal(out.isTaskSessionError, true, where)
    assert.equal(out.isError, true, where)
    assert.equal(out.name, S01.error.name, where)
    assert.equal(out.code, S01.error.unavailable, where)
    assert.equal(liveAfter, liveBefore, `${where}: no session was created`)
  }
})

test('S01 ST services: a factory made while a service is absent creates once it arrives and fails closed again when it leaves', OPTIONS, async () => {
  for (const service of Object.values(S01.services)) {
    const [absent, provided, withdrawn] = await W.h.call('lateService', { service, cwd: dir('late', service) })
    for (const step of [absent, withdrawn]) {
      const where = `${service} ${step.label}: ${json(step)}`
      assert.equal(step.outcome.status, 'rejected', where)
      assert.equal(step.outcome.name, S01.error.name, where)
      assert.equal(step.outcome.code, S01.error.unavailable, where)
      assert.equal(step.after, step.before, `${where}: nothing created`)
    }
    assertCreated(provided.outcome, `${service} provided late`)
    assert.equal(provided.after, provided.before + 1, `${service} provided: one session`)
  }
})

/** Creates through one factory whose model() answers `selections[i]` during the i-th create; each task's model in a turn. */
async function modelsOf(label, selections) {
  const outcomes = await W.h.call('createSequence', { cwd: dir('model', label), selections })
  const models = []
  for (const [index, out] of outcomes.entries()) {
    assertCreated(out, `${label} create #${index}`)
    const { requests, ends } = await W.h.call('taskTurn', { sessionId: out.sessionId, text: marker(`${label}-${index}`) })
    assert.ok(requests.length > 0, `${label} create #${index} (model() → ${json(selections[index])}) reached no model; the turn ended ${json(ends)}`)
    models.push([...new Set(requests.map((r) => r.model))])
  }
  return models
}

test("S01 model: main's selection is the task's model, read again on each create", OPTIONS, async () => {
  const DEFAULT_ROUTE = Object.freeze({ provider: FAKE.provider, model: FAKE.model })
  const models = await modelsOf('selection', [ROUTABLE, DEFAULT_ROUTE, ROUTABLE])
  assert.deepEqual(models, [[ROUTABLE.model], [DEFAULT_ROUTE.model], [ROUTABLE.model]])
})

test("S01 model: model() answering undefined leaves DSH's default model (the world's default is the scripted test-model)", OPTIONS, async () => {
  assert.deepEqual(await modelsOf('default', [null]), [[FAKE.model]])
})
