/**
 * PS1 independent tests: manager/project-session.js with fake Cordis ctx, agents, agentPresets, fs and
 * profileContext (no DSH home, no network). Covers deterministic reserved ids, the project folder,
 * blank ordinary session creation/resume, model selection, no sandbox override and input refusals.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { PROJECT_SESSION } from '../../contracts/constants.js'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (rel) => importBound(path.join(SRC, rel))
const json = (value) => JSON.stringify(value)
const PREFIX = 'session-fishball-project-'
const PRESET = 'fishball-project'

const expectedReserved = (requestId, position) =>
  PREFIX + createHash('sha256').update(requestId + '\u0000' + String(position)).digest('hex').slice(0, 32)

async function outcome(fn) {
  let pending
  try { pending = fn() } catch (error) { return { sync: true, ok: false, error } }
  try { return { sync: false, ok: true, value: await pending } } catch (error) { return { sync: false, ok: false, error } }
}

async function makeHome(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'fbtest-ps1-project-session-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

function makeHarness({
  home = '/virtual/fbtest-ps1-home', selection = { provider: 'fbtest-prov', model: 'fbtest-model', reasoningEffort: 'high' },
  modelValue, defaultSelection, setupError, includeAgents = true, includePresets = true,
} = {}) {
  const order = []
  let tick = 0
  const step = (name, extra = {}) => { order.push({ name, seq: ++tick, ...extra }) }
  const calls = {
    create: [], resume: [], resolve: [], mount: [], setup: [], published: [], on: [], append: [], dispose: [], model: 0,
  }
  const agents = {
    async create(options) {
      calls.create.push(options)
      step('agents.create', { sessionId: options.sessionId })
      const sessionId = options.sessionId
      const agent = makeAgent(sessionId)
      const agentCtx = makeAgentCtx()
      await options.setup(agentCtx, agent)
      return { agent, dispose: async () => { calls.dispose.push(sessionId) } }
    },
    async resume(options) {
      calls.resume.push(options)
      step('agents.resume', { sessionId: options.resumeSessionId })
      const sessionId = options.resumeSessionId
      const agent = makeAgent(sessionId)
      const agentCtx = makeAgentCtx()
      await options.setup(agentCtx, agent)
      return { agent, dispose: async () => { calls.dispose.push(sessionId) } }
    },
  }
  function makeAgent(sessionId) {
    return {
      id: sessionId,
      session: {
        id: sessionId,
        append(type, data) { calls.append.push({ sessionId, type, data }); step('session.append', { type }) },
      },
    }
  }
  function makeAgentCtx() {
    return {
      on(event, fn, options) { calls.on.push({ event, fn, options }); step('agentCtx.on', { event }); return () => {} },
      effect(fn) { return () => {} },
    }
  }
  const presets = {
    async resolve(id) { calls.resolve.push(id); step('presets.resolve', { id }); return { id } },
    async mount(agentCtx, id) { calls.mount.push({ agentCtx, id }); step('presets.mount', { id }) },
  }
  const services = new Map()
  services.set('profileContext', { home })
  services.set('fs', { resolve: async (p) => p, processPath: (p) => p })
  if (includeAgents) services.set('agents', agents)
  if (includePresets) services.set('agentPresets', presets)
  if (defaultSelection !== undefined) services.set('agentDefaultModel', { currentSelection: () => defaultSelection })
  const ctx = { get(name) { return services.get(name) } }
  const model = () => { calls.model++; return modelValue !== undefined ? modelValue : selection }
  let setupCalls = 0
  const setup = async function (agentCtx, agent, request) {
    setupCalls++
    calls.setup.push({ agentCtx, agent, request, argCount: arguments.length, seq: ++tick })
    step('role-setup')
    if (setupError) throw setupError
  }
  const published = (agent) => { calls.published.push(agent); step('published') }
  return { ctx, calls, order, model, setup, published, selection, presets, agents }
}

test('PS1 project-session exports: PROJECT_SESSION contract value, ProjectSessionError, reservation and directory helpers', async () => {
  const mod = await load('manager/project-session.js')
  for (const name of ['PROJECT_SESSION', 'ProjectSessionError', 'reservedProjectSessionId', 'createProjectSessions', 'createProjectSessionResumer', 'projectDirectoryOf']) {
    assert.ok(name in mod, 'exports ' + name)
  }
  assert.equal(Object.isFrozen(mod.PROJECT_SESSION), true)
  for (const [key, value] of Object.entries(PROJECT_SESSION)) assert.deepEqual(mod.PROJECT_SESSION[key], value, 'PROJECT_SESSION.' + key)
  assert.equal(typeof mod.ProjectSessionError, 'function')
  const error = new mod.ProjectSessionError('some-code', 'some message')
  assert.equal(error instanceof Error, true)
  assert.equal(error.code, 'some-code')
})

test('PS1 reservedProjectSessionId EP/BVA: prefix + first 32 hex of sha256(requestId + NUL + position); deterministic, unique, invalid inputs TypeError', async () => {
  const { reservedProjectSessionId } = await load('manager/project-session.js')
  for (const [requestId, position] of [['req-1', 0], ['req-1', 1], ['  padded  ', 7], ['req-2', 0], ['req-max', Number.MAX_SAFE_INTEGER]]) {
    const id = reservedProjectSessionId(requestId, position)
    assert.equal(id, expectedReserved(requestId, position), json([requestId, position]))
    assert.ok(id.startsWith(PREFIX), 'prefix')
    assert.equal(id.slice(PREFIX.length).length, 32, '32 hex chars')
    assert.equal(reservedProjectSessionId(requestId, position), id, 'deterministic')
  }
  assert.notEqual(reservedProjectSessionId('req-1', 0), reservedProjectSessionId('req-1', 1), 'position changes the id')
  assert.notEqual(reservedProjectSessionId('req-1', 0), reservedProjectSessionId('req-2', 0), 'requestId changes the id')
  assert.notEqual(reservedProjectSessionId('req', 0), reservedProjectSessionId(' req', 0), 'requestId is hashed verbatim')
  const invalid = [
    ['empty requestId', '', 0], ['blank requestId', '   ', 0], ['number requestId', 42, 0], ['null requestId', null, 0],
    ['undefined requestId', undefined, 0], ['negative position', 'req', -1], ['fractional position', 'req', 1.5],
    ['NaN position', 'req', Number.NaN], ['infinite position', 'req', Number.POSITIVE_INFINITY],
    ['string position', 'req', '0'], ['unsafe position', 'req', Number.MAX_SAFE_INTEGER + 1], ['null position', 'req', null],
  ]
  for (const [label, requestId, position] of invalid) {
    assert.throws(() => reservedProjectSessionId(requestId, position), TypeError, label)
  }
})

test('PS1 projectDirectoryOf: <home>/fishball/projects/<projectId>; rejects blank/unsafe projectId, p_default and missing/non-absolute home', async () => {
  const { projectDirectoryOf } = await load('manager/project-session.js')
  const ctxFor = (home) => ({ get(name) { return name === 'profileContext' ? (home === undefined ? undefined : { home }) : undefined } })
  const home = path.join(os.tmpdir(), 'fbtest-ps1-dir-home')
  assert.equal(projectDirectoryOf(ctxFor(home), 'proj-1'), path.join(home, 'fishball', 'projects', 'proj-1'))
  assert.equal(projectDirectoryOf(ctxFor(home), 'x'), path.join(home, 'fishball', 'projects', 'x'))
  for (const bad of ['', ' ', ' \t\n ', '.', '..', 'a/b', 'a\\b', '/', '\\', '../escape', '/tmp/ps', 7, null, true, {}, ['p']]) {
    assert.throws(() => projectDirectoryOf(ctxFor(home), bad), TypeError, 'projectId ' + json(bad))
  }
  assert.throws(() => projectDirectoryOf(ctxFor(home), 'p_default'), { code: 'default-project' })
  for (const missing of [undefined, '', 'relative/home']) {
    assert.throws(() => projectDirectoryOf(ctxFor(missing), 'proj-1'), Error, 'home ' + json(missing))
  }
})

test('PS1 project-session DT factory: bad ctx/options throw TypeError; valid factory is frozen {create}, resumer frozen {resume}', async () => {
  const { createProjectSessions, createProjectSessionResumer } = await load('manager/project-session.js')
  const h = makeHarness()
  const badCtxs = [undefined, null, {}, { get: 'no' }, 42]
  for (const ctx of badCtxs) {
    assert.throws(() => createProjectSessions(ctx, { model: h.model, setup: h.setup }), TypeError, 'create ctx ' + json(ctx))
    assert.throws(() => createProjectSessionResumer(ctx, { model: h.model, setup: h.setup }), TypeError, 'resume ctx ' + json(ctx))
  }
  const badOptions = [
    undefined, null, {}, { setup: h.setup }, { model: h.model },
    { model: h.model, setup: h.setup, published: 'no' },
    { model: 'no', setup: h.setup }, { model: h.model, setup: 'no' },
  ]
  for (const options of badOptions) {
    assert.throws(() => createProjectSessions(h.ctx, options), TypeError, 'create options ' + json(options))
    assert.throws(() => createProjectSessionResumer(h.ctx, options), TypeError, 'resume options ' + json(options))
  }
  const create = createProjectSessions(h.ctx, { model: h.model, setup: h.setup })
  assert.equal(Object.isFrozen(create), true)
  assert.deepEqual(Object.keys(create), ['create'])
  assert.equal(typeof create.create, 'function')
  const resumer = createProjectSessionResumer(h.ctx, { model: h.model, setup: h.setup, published: h.published })
  assert.equal(Object.isFrozen(resumer), true)
  assert.deepEqual(Object.keys(resumer), ['resume'])
  assert.equal(typeof resumer.resume, 'function')
})

test('PS1 project-session create: blank ordinary session at <home>/fishball/projects/<projectId> under fishball-project; model selection, setup({projectId}), published, no sandbox override', async (t) => {
  const { createProjectSessions } = await load('manager/project-session.js')
  const home = await makeHome(t)
  const h = makeHarness({ home })
  const reserved = expectedReserved('req-create', 0)
  const sessions = createProjectSessions(h.ctx, { model: h.model, setup: h.setup, published: h.published })
  const result = await sessions.create({ projectId: 'proj-a', sessionId: reserved })
  assert.deepEqual(Object.keys(result).sort(), ['handle', 'sessionId'])
  assert.equal(result.sessionId, reserved)
  assert.equal(result.handle.agent.id, reserved)
  const expectedCwd = path.join(home, 'fishball', 'projects', 'proj-a')
  assert.equal((await stat(expectedCwd)).isDirectory(), true, 'project folder was created')
  assert.equal(h.calls.resolve.length, 1)
  assert.equal(h.calls.resolve[0], PRESET)
  assert.equal(h.calls.create.length, 1)
  const request = h.calls.create[0]
  assert.equal(request.sessionId, reserved, 'reserved sessionId passed to agents.create')
  assert.deepEqual(request.meta, { cwd: expectedCwd, agentPreset: PRESET }, 'blank ordinary meta: cwd + preset only')
  for (const forbidden of ['parentSession', 'isSeeded', 'seed', 'origin', 'fork', 'delegationDepth']) {
    assert.equal(Object.hasOwn(request.meta, forbidden), false, 'meta has no ' + forbidden)
  }
  assert.deepEqual(request.agentOptions, h.selection, 'model selection passed to agents.create')
  assert.equal(h.calls.model, 1, 'model read once before await')
  assert.equal(h.calls.mount.length, 1)
  assert.equal(h.calls.mount[0].id, PRESET)
  assert.equal(h.calls.setup.length, 1)
  const setup = h.calls.setup[0]
  assert.equal(setup.argCount, 3, 'setup(agentCtx, agent, request)')
  assert.deepEqual(setup.request, { projectId: 'proj-a' }, 'setup receives {projectId}')
  assert.equal(setup.agent.id, reserved)
  assert.equal(setup.agentCtx, h.calls.mount[0].agentCtx, 'same agentCtx as preset mount')
  assert.equal(h.calls.published.length, 1, 'published once')
  assert.equal(h.calls.published[0], setup.agent, 'published gets the live agent')
  assert.ok(h.calls.on.some((call) => call.event === 'agent/pre-step'), 'installModelSelection registered its pre-step listener')
  assert.deepEqual(h.calls.append.filter((call) => call.type === 'sandbox/mode'), [], 'project session has NO setSandboxMode override')
  assert.deepEqual(h.calls.append, [], 'creation appends no sandbox/mode policy event')
  const index = (label) => h.order.findIndex((entry) => entry.name === label)
  assert.ok(index('presets.resolve') < index('agents.create'), 'preset resolved before creation')
  assert.ok(index('agents.create') < index('agentCtx.on'), 'model selection installed inside setup')
  assert.ok(index('agentCtx.on') < index('presets.mount'), 'model selection before preset mount')
  assert.ok(index('presets.mount') < index('role-setup'), 'preset mounted before role setup')
  assert.ok(index('role-setup') < index('published'), 'setup awaited before published')
})

test('PS1 project-session create EP/BVA: omitted cwd uses the project folder; a provided absolute cwd is used and made; invalid cwd rejects TypeError before any session', async (t) => {
  const { createProjectSessions } = await load('manager/project-session.js')
  const home = await makeHome(t)
  const h = makeHarness({ home })
  const sessions = createProjectSessions(h.ctx, { model: h.model, setup: h.setup, published: h.published })
  const explicit = path.join(home, 'elsewhere', 'nested')
  const reserved = expectedReserved('req-cwd', 2)
  await sessions.create({ projectId: 'proj-cwd', cwd: explicit, sessionId: reserved })
  assert.equal((await stat(explicit)).isDirectory(), true)
  assert.equal(h.calls.create.at(-1).meta.cwd, explicit)
  assert.deepEqual(h.calls.setup.at(-1).request, { projectId: 'proj-cwd' })
  const createCount = h.calls.create.length
  const setupCount = h.calls.setup.length
  for (const cwd of ['', 'relative/path', '.', path.join('a', 'b'), null, 42, true, {}, ['/']]) {
    const out = await outcome(() => sessions.create({ projectId: 'proj-bad-cwd', cwd, sessionId: expectedReserved('req-bad-cwd', 0) }))
    assert.equal(out.ok, false, 'cwd ' + json(cwd))
    assert.equal(out.error instanceof TypeError, true, 'cwd ' + json(cwd) + ': TypeError')
  }
  assert.equal(h.calls.create.length, createCount, 'no session for an invalid cwd')
  assert.equal(h.calls.setup.length, setupCount, 'no setup for an invalid cwd')
})

test('PS1 project-session create EP/BVA projectId: blank/unsafe/non-string reject TypeError; p_default rejects default-project; no session created; valid single segments create', async (t) => {
  const { createProjectSessions } = await load('manager/project-session.js')
  const home = await makeHome(t)
  const h = makeHarness({ home })
  const sessions = createProjectSessions(h.ctx, { model: h.model, setup: h.setup, published: h.published })
  const invalid = ['', ' ', ' \t\n ', '.', '..', 'a/b', 'a\\b', '/', '\\', '../escape', '/tmp/ps', 7, null, true, {}, ['p'], undefined]
  for (const [i, projectId] of invalid.entries()) {
    const out = await outcome(() => sessions.create({ projectId, sessionId: expectedReserved('req-bad-id', i) }))
    assert.equal(out.ok, false, 'projectId ' + json(projectId))
    assert.equal(out.error instanceof TypeError, true, 'projectId ' + json(projectId) + ': TypeError: ' + (out.error?.stack ?? ''))
  }
  const beforeCreate = h.calls.create.length
  const beforeSetup = h.calls.setup.length
  const refused = await outcome(() => sessions.create({ projectId: 'p_default', sessionId: expectedReserved('req-default', 0) }))
  assert.equal(refused.ok, false, 'p_default refused')
  assert.equal(refused.error?.code, 'default-project')
  assert.equal(h.calls.create.length, beforeCreate, 'p_default created nothing')
  assert.equal(h.calls.setup.length, beforeSetup, 'p_default ran no project setup')
  for (const [i, projectId] of ['x', 'proj-2', 'project_3'].entries()) {
    const reserved = expectedReserved('req-valid-' + i, 0)
    const created = await sessions.create({ projectId, sessionId: reserved })
    assert.equal(created.sessionId, reserved, 'projectId ' + projectId)
    const setup = h.calls.setup.at(-1)
    assert.deepEqual(setup.request, { projectId }, 'setup gets the trusted projectId')
    assert.equal(setup.agent.id, reserved)
  }
})

test('PS1 project-session create DT services: missing agents or agentPresets rejects ProjectSessionError project-session-unavailable with no session', async (t) => {
  const { createProjectSessions, ProjectSessionError } = await load('manager/project-session.js')
  const home = await makeHome(t)
  for (const [label, options] of [['no agents', { includeAgents: false }], ['no presets', { includePresets: false }], ['neither', { includeAgents: false, includePresets: false }]]) {
    const h = makeHarness({ home, ...options })
    const sessions = createProjectSessions(h.ctx, { model: h.model, setup: h.setup, published: h.published })
    const out = await outcome(() => sessions.create({ projectId: 'proj-unavailable', sessionId: expectedReserved('req-unavailable', 0) }))
    assert.equal(out.ok, false, label)
    assert.equal(out.error instanceof ProjectSessionError, true, label + ': ProjectSessionError: ' + out.error?.stack)
    assert.equal(out.error.code, 'project-session-unavailable', label)
    assert.equal(h.calls.create.length, 0, label)
    assert.equal(h.calls.setup.length, 0, label)
  }
})

test('PS1 project-session create model(): selection passed through; undefined model follows DSH default; setup error rejects and does not publish', async (t) => {
  const { createProjectSessions } = await load('manager/project-session.js')
  const home = await makeHome(t)
  const defaultSelection = { provider: 'fbtest-default', model: 'fbtest-default-model' }
  const hd = makeHarness({ home, defaultSelection, modelValue: undefined })
  const hdSessions = createProjectSessions(hd.ctx, { model: () => undefined, setup: hd.setup, published: hd.published })
  await hdSessions.create({ projectId: 'proj-default', sessionId: expectedReserved('req-default-model', 0) })
  const options = hd.calls.create[0].agentOptions
  assert.equal(options.provider, defaultSelection.provider)
  assert.equal(options.model, defaultSelection.model)
  const boom = new Error('setup boom')
  const he = makeHarness({ home, setupError: boom })
  const heSessions = createProjectSessions(he.ctx, { model: he.model, setup: he.setup, published: he.published })
  const out = await outcome(() => heSessions.create({ projectId: 'proj-setup-error', sessionId: expectedReserved('req-setup-error', 0) }))
  assert.equal(out.ok, false)
  assert.equal(out.error, boom)
  assert.equal(he.calls.published.length, 0, 'published never called when setup rejects')
  const noPublished = makeHarness({ home })
  const noPubSessions = createProjectSessions(noPublished.ctx, { model: noPublished.model, setup: noPublished.setup })
  const created = await noPubSessions.create({ projectId: 'proj-no-published', sessionId: expectedReserved('req-no-published', 0) })
  assert.equal(created.sessionId, expectedReserved('req-no-published', 0))
})

test('PS1 project-session resume: same role composition under the same id, installs model selection, mounts preset, setup({projectId}), no create/no sandbox override', async () => {
  const { createProjectSessionResumer } = await load('manager/project-session.js')
  const h = makeHarness()
  const reserved = expectedReserved('req-resume', 0)
  const resumer = createProjectSessionResumer(h.ctx, { model: h.model, setup: h.setup, published: h.published })
  const result = await resumer.resume({ projectId: 'proj-resume', sessionId: reserved })
  assert.deepEqual(Object.keys(result).sort(), ['handle', 'sessionId'])
  assert.equal(result.sessionId, reserved)
  assert.equal(result.handle.agent.id, reserved)
  assert.equal(h.calls.create.length, 0, 'resume never creates a replacement session')
  assert.equal(h.calls.resume.length, 1)
  const request = h.calls.resume[0]
  assert.equal(request.resumeSessionId, reserved)
  assert.deepEqual(request.agentOptions, h.selection)
  assert.equal(h.calls.resolve.length, 1)
  assert.equal(h.calls.resolve[0], PRESET)
  assert.equal(h.calls.mount.length, 1)
  assert.equal(h.calls.mount[0].id, PRESET)
  assert.equal(h.calls.setup.length, 1)
  assert.equal(h.calls.setup[0].argCount, 3)
  assert.deepEqual(h.calls.setup[0].request, { projectId: 'proj-resume' })
  assert.equal(h.calls.setup[0].agent.id, reserved)
  assert.equal(h.calls.setup[0].agentCtx, h.calls.mount[0].agentCtx)
  assert.equal(h.calls.published.length, 1)
  assert.equal(h.calls.published[0], h.calls.setup[0].agent)
  assert.ok(h.calls.on.some((call) => call.event === 'agent/pre-step'), 'model selection installed on resume')
  assert.deepEqual(h.calls.append.filter((call) => call.type === 'sandbox/mode'), [], 'resume appends no sandbox override')
  const index = (label) => h.order.findIndex((entry) => entry.name === label)
  assert.ok(index('presets.resolve') < index('agents.resume'))
  assert.ok(index('agents.resume') < index('agentCtx.on'))
  assert.ok(index('agentCtx.on') < index('presets.mount'))
  assert.ok(index('presets.mount') < index('role-setup'))
  assert.ok(index('role-setup') < index('published'))
})

test('PS1 project-session resume EP/BVA/DT: invalid projectId/p_default/sessionId prefix refused with no resume; missing services unavailable; resume error propagates without create', async () => {
  const { createProjectSessionResumer, ProjectSessionError } = await load('manager/project-session.js')
  const h = makeHarness()
  const resumer = createProjectSessionResumer(h.ctx, { model: h.model, setup: h.setup, published: h.published })
  const reserved = expectedReserved('req-resume-bad', 0)
  for (const projectId of ['', ' ', 'a/b', '..', 7, null, undefined]) {
    const out = await outcome(() => resumer.resume({ projectId, sessionId: reserved }))
    assert.equal(out.ok, false, 'projectId ' + json(projectId))
    assert.equal(out.error instanceof TypeError, true, 'projectId ' + json(projectId) + ' TypeError')
  }
  const refused = await outcome(() => resumer.resume({ projectId: 'p_default', sessionId: reserved }))
  assert.equal(refused.ok, false)
  assert.equal(refused.error?.code, 'default-project')
  for (const sessionId of ['', 'x', 'session-fishball-task-123', null, 42]) {
    const out = await outcome(() => resumer.resume({ projectId: 'proj-resume', sessionId }))
    assert.equal(out.ok, false, 'sessionId ' + json(sessionId))
    assert.equal(out.error instanceof TypeError, true, 'sessionId ' + json(sessionId) + ': ' + (out.error?.stack ?? ''))
  }
  assert.equal(h.calls.resume.length, 0, 'no resume for invalid inputs')
  assert.equal(h.calls.create.length, 0, 'no create for invalid inputs')
  const noPresets = makeHarness({ includePresets: false })
  const unavailable = createProjectSessionResumer(noPresets.ctx, { model: noPresets.model, setup: noPresets.setup })
  const out = await outcome(() => unavailable.resume({ projectId: 'proj-resume', sessionId: reserved }))
  assert.equal(out.ok, false)
  assert.equal(out.error instanceof ProjectSessionError, true)
  assert.equal(out.error.code, 'project-session-unavailable')
  const missing = Object.assign(new Error('missing log'), { name: 'SessionPersistenceNotFoundError' })
  const failing = makeHarness()
  failing.agents.resume = async () => { throw missing }
  const failingResumer = createProjectSessionResumer(failing.ctx, { model: failing.model, setup: failing.setup, published: failing.published })
  const failed = await outcome(() => failingResumer.resume({ projectId: 'proj-resume', sessionId: reserved }))
  assert.equal(failed.ok, false)
  assert.equal(failed.error, missing, 'resume error propagates')
  assert.equal(failing.calls.create.length, 0, 'resume failure never creates a replacement')
})
