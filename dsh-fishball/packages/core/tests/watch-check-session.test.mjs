/**
 * One check of a board watch in core (docs/design/simple-watch), from the requirement alone: the session it runs in, what counts as its
 * answer, how it ends (answer, no answer, failed turn, time limit, cancelled), who may ask for one, which tools it has and how the owner
 * names connected ones. DSH's agents and presets are stand-ins; the caller check runs on DSH's own Cordis loader. Real sessions:
 * ./project/watch-checks.test.mjs.
 * Techniques: BVA (text, note, limits), decision table (how the turn ends x answer; allowed x named), state transition (cancel), EP.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { callerHost, rejectedCalls } from './manager/traced-receiver.mjs'

const load = (file) => importBound(path.resolve(import.meta.dirname, '../src', file))
const { createChecks } = await load('manager/check-session.js')
const { createTaskSessionsMember } = await load('manager/task-sessions-member.js')
const { applyCheck } = await load('tool-registry.js')
const checkRow = await load('check-tool-registry.js')
const { checkToolsOf, registerCheckToolRoutes } = await load('settings/check-tools.js')
const config = await load('main/config.js')
const [{ Context }, { createScope }] = await Promise.all([importDsh('cordis'), importDsh('dsh-scope')])

const ASTRAL = '\u{1F4A1}'
const REQUEST = Object.freeze({ taskId: 't_fbtest', text: 'fbtest look at the shop' })
const MODEL = Object.freeze({ provider: 'fbtest', model: 'fbtest-model' })
const TURN = Object.freeze({ completed: { kind: 'completed' }, quota: { kind: 'error', error: { code: 'QUOTA' } }, unnamed: { kind: 'error', error: {} } })
const code = (name) => ({ status: 'failed', code: name })

/** The scope of a preset or Agent, as DSH gives it to a tool root. */
async function scopeCtx(t) {
  const root = new Context()
  const scope = createScope(root, Symbol('fbtest-check'))
  t.after(async () => { await scope.dispose(); await root.fiber.dispose() })
  const listeners = []
  const ctx = {
    listeners, registered: [], on(event, fn) { listeners.push({ event, fn }); return () => {} },
    systemPrompt: { context: () => () => {}, getContextOrder: () => 0 },
    tools: { setRoot(registry) { ctx.root = registry }, register(tool) { ctx.registered.push(tool); return () => {} } },
  }
  for (const key of Object.getOwnPropertySymbols(scope.ctx)) ctx[key] = scope.ctx[key]
  return ctx
}
/** createChecks over stand-ins of DSH's agents and presets; `made` holds every session it created. */
async function world(t, { services = {}, creating, closing, ...options } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-check-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const w = { home, made: [], followed: [] }
  const agents = {
    async create(request) {
      const log = []
      const session = { id: request.sessionId, append: (type, data) => log.push([type, data]) }
      const one = { request, log, messages: [], cancelled: 0, disposed: 0 }
      one.agent = { id: request.sessionId, session, followup: (message) => one.messages.push(message), cancel: () => { one.cancelled += 1 } }
      one.ctx = await scopeCtx(t)
      w.made.push(one)
      await creating?.(one)
      await request.setup(one.ctx, one.agent)
      one.tool = one.ctx.registered.find(({ name }) => name === 'watch_result')
      one.answers = (args) => one.tool.execute(args, {})
      one.ends = (reason, of = session) => { for (const { event, fn } of one.ctx.listeners) if (event === 'session/event') fn(of, { type: 'turn/end', data: { reason } }) }
      return { agent: one.agent, dispose: async () => { one.disposed += 1; await closing?.(one) } }
    },
  }
  const agentPresets = { resolve: async (id) => ({ id }), mount: async (ctx, id) => { w.mounted = [id, w.made.at(-1).log.length] } }
  const all = { agents, agentPresets, ...services }
  w.runCheck = createChecks({ get: (name) => all[name] }, {
    model: () => MODEL, follow: async (...args) => { w.followed.push(args) }, directory: (taskId) => path.join(home, 'tasks', taskId), ...options,
  })
  /** Starts a check; `run.one` is its session once made, `run.outcome` its answer once it settled. */
  w.start = async (request = {}) => {
    const from = w.made.length
    const run = { done: false }
    run.outcome = w.runCheck({ ...REQUEST, ...request }).finally(() => { run.done = true })
    for (let i = 0; i < 200 && !run.done && !(w.made[from]?.messages.length > 0); i += 1) await sleep(1)
    run.one = w.made[from]
    return run
  }
  return w
}

test('WCS-01 a check runs in a new session of its own: preset, id, folder, model and policies as required, marked as a child, and its one message is the text and the rules', async (t) => {
  const w = await world(t)
  const runs = [await w.start(), await w.start()]
  const [{ request, log, messages, ctx, agent }] = w.made
  assert.match(request.sessionId, /^session-fishball-check-[0-9a-f-]{36}$/)
  assert.notEqual(w.made[1].request.sessionId, request.sessionId)
  assert.deepEqual(request.meta, { cwd: path.join(w.home, 'tasks', REQUEST.taskId), agentPreset: 'fishball-check', origin: 'subagent' })
  assert.ok(fs.statSync(request.meta.cwd).isDirectory())
  assert.deepEqual([request.agentOptions, w.mounted[0], w.mounted[1] >= 2], [{ ...MODEL }, 'fishball-check', true], 'the policies stand before anything is mounted')
  assert.deepEqual(log.map(([, data]) => Object.values(data)[0]).sort(), ['never', 'read-only'])
  assert.equal(w.followed[0][1], agent, 'follows the task-session model')
  const [message, ...more] = messages
  const [{ text }] = message.content
  assert.ok(text.startsWith(REQUEST.text + '\n'), text)
  assert.match(text.slice(REQUEST.text.length), /watch_result/)
  assert.deepEqual([message.role, message.source.taskId, message.source.kind === 'user', more], ['user', REQUEST.taskId, false, []])
  assert.deepEqual([ctx.registered.map(({ name }) => name), ctx.root !== undefined], [['watch_result'], true])
  for (const [n, { one }] of runs.entries()) { await one.answers(n === 0 ? { status: 'nothing' } : { status: 'found', text: 'second' }); one.ends(TURN.completed) }
  assert.deepEqual(await Promise.all(runs.map(({ outcome }) => outcome)), [{ status: 'nothing' }, { status: 'found', text: 'second' }])
})

const [LONG, NOTE] = [4000, 1000]
/** [what the tool was given, the answer it is (undefined: not usable)]. */
const ANSWERS = Object.freeze([
  [{ status: 'nothing' }, { status: 'nothing' }], [{ status: 'nothing', note: 'x' }, { status: 'nothing', note: 'x' }], [{ status: 'nothing', note: ' ' }, { status: 'nothing' }],
  [{ status: 'nothing', note: ASTRAL.repeat(NOTE) }, { status: 'nothing', note: ASTRAL.repeat(NOTE) }], [{ status: 'nothing', note: 'x'.repeat(NOTE + 1) }, undefined],
  [{ status: 'found', text: 'x' }, { status: 'found', text: 'x' }], [{ status: 'found', text: ASTRAL.repeat(LONG), note: 'y' }, { status: 'found', text: ASTRAL.repeat(LONG), note: 'y' }],
  [{ status: 'found', text: 'x'.repeat(LONG + 1) }, undefined], [{ status: 'found', text: '' }, undefined], [{ status: 'found', text: ' \n' }, undefined], [{ status: 'found' }, undefined], [{ status: 'found', text: 'x', note: 'y'.repeat(NOTE + 1) }, undefined],
])
test('WCS-02 the answer: found needs 1 to 4000 characters, a note has at most 1000; one that is not usable is not recorded and may be given again, the first usable one stands', async (t) => {
  const w = await world(t)
  for (const [args, expected] of ANSWERS) {
    const label = JSON.stringify(args).slice(0, 60)
    const { one, outcome } = await w.start()
    const said = JSON.stringify(await one.answers(args))
    if (expected === undefined) assert.match(said, /not recorded/i, label)
    await one.answers({ status: 'found', text: 'later' })
    one.ends(TURN.completed)
    assert.deepEqual(await outcome, expected ?? { status: 'found', text: 'later' }, label)
  }
})
test('WCS-03 how the turn ends: with an answer given before, that stands even when the turn fails; without one it is check-no-result, DSH\'s code, or check-failed', async (t) => {
  const w = await world(t)
  for (const [reason, expected] of [[TURN.completed, 'check-no-result'], [TURN.quota, 'QUOTA'], [TURN.unnamed, 'check-failed'], [undefined, 'check-failed']]) for (const answered of [true, false]) {
    const { one, outcome } = await w.start()
    if (answered) await one.answers({ status: 'found', text: 'x' })
    one.ends(reason)
    assert.deepEqual(await outcome, answered ? { status: 'found', text: 'x' } : code(expected), JSON.stringify(reason) + answered)
  }
})
test('WCS-04 only its own session\'s turn ends a check', async (t) => {
  const w = await world(t)
  const run = await w.start()
  run.one.ends(TURN.completed, { id: 'another' })
  await sleep(10)
  assert.equal(run.done, false)
  run.one.ends(TURN.quota)
  assert.deepEqual(await run.outcome, code('QUOTA'))
})

test('WCS-05 the time limit ends a check as check-timeout and closes its session', async (t) => {
  const w = await world(t, { limitMs: 30 })
  const { one, outcome } = await w.start()
  assert.deepEqual([await outcome, one.cancelled, one.disposed], [code('check-timeout'), 1, 1])
})
test('WCS-13 a usable answer stands also when the turn then runs into the time limit; one that is not usable does not', async (t) => {
  const w = await world(t, { limitMs: 60 })
  for (const [args, expected] of [[{ status: 'found', text: 'x', note: 'y' }, { status: 'found', text: 'x', note: 'y' }], [{ status: 'nothing' }, { status: 'nothing' }], [{ status: 'found', text: ' ' }, code('check-timeout')]]) {
    const { one, outcome } = await w.start()
    await one.answers(args)
    assert.deepEqual([await outcome, one.cancelled, one.disposed], [expected, 1, 1], JSON.stringify(args))
  }
})
for (const when of ['before it began', 'while its session is being made', 'while it runs', 'after its answer']) {
  test('WCS-06 cancelled ' + when + ': check-cancelled, whatever it had answered; ' + (when.startsWith('while it runs') || when.startsWith('after') ? 'its session is closed' : 'no message is sent and no session stays open'), async (t) => {
    const cancel = new AbortController()
    const w = await world(t, { creating: async () => { if (when === 'while its session is being made') cancel.abort() } })
    if (when === 'before it began') cancel.abort()
    const run = await w.start({ signal: cancel.signal })
    if (when === 'after its answer') await run.one.answers({ status: 'found', text: 'too late' })
    cancel.abort()
    assert.deepEqual(await run.outcome, code('check-cancelled'))
    const sent = when === 'while it runs' || when === 'after its answer'
    for (const one of w.made) assert.deepEqual([one.messages.length, one.disposed], [sent ? 1 : 0, 1])
    if (sent) assert.equal(w.made[0].cancelled, 1)
  })
}
test('WCS-07 a check settles only once its session is closed, but waits no longer than its limit for one that does not close, and not for one that fails to', async (t) => {
  const gate = Promise.withResolvers()
  const w = await world(t, { closing: () => gate.promise })
  const run = await w.start()
  run.one.ends(TURN.quota)
  await sleep(30)
  assert.deepEqual([run.done, run.one.disposed], [false, 1])
  gate.resolve()
  assert.deepEqual(await run.outcome, code('QUOTA'))
  for (const closing of [() => new Promise(() => {}), async () => { throw new Error('fbtest') }]) {
    const other = await world(t, { closing, closeMs: 20 })
    const { one, outcome } = await other.start()
    await one.answers({ status: 'nothing' })
    one.ends(TURN.completed)
    assert.deepEqual(await outcome, { status: 'nothing' })
  }
})
test('WCS-08 it never rejects: whatever keeps the session from being made is a failed check with that code', async (t) => {
  const fails = (name) => () => { throw Object.assign(new Error('fbtest'), name === undefined ? {} : { code: name }) }
  for (const [label, options, expected] of [
    ['no agents', { services: { agents: undefined } }, 'task-session-unavailable'], ['no presets', { services: { agentPresets: undefined } }, 'task-session-unavailable'],
    ['no such preset', { services: { agentPresets: { resolve: async () => fails('NO_PRESET')() } } }, 'NO_PRESET'], ['the session', { services: { agents: { create: async () => fails('NO_ROOM')() } } }, 'NO_ROOM'],
    ['without a code', { services: { agents: { create: async () => fails()() } } }, 'check-failed'], ['the model', { follow: async () => fails('NO_MODEL')() }, 'NO_MODEL'], ['the folder', { directory: fails('NO_FOLDER') }, 'NO_FOLDER'],
  ]) assert.deepEqual(await (await world(t, options)).runCheck(REQUEST), code(expected), label)
})

test('WCS-09 runCheck on core\'s member: the board alone may call it; a blank task or text is wake-invalid; the request goes through as it is, and a core without checks has no such member', async (t) => {
  const host = await callerHost(t)
  const asked = []
  const handoff = { reserve() {}, create() {}, ensure() {} }
  const member = createTaskSessionsMember(host.ctx, handoff, undefined, undefined, { runCheck: async (request) => { asked.push(request); return { status: 'nothing' } } })
  host.publish({ taskSessions: member })
  const invalid = { code: 'wake-invalid' }
  const { signal } = new AbortController()
  const board = (await host.load('fishball-taskboard')).instance.taskSessions
  for (const request of [undefined, {}, { ...REQUEST, taskId: ' ' }, { ...REQUEST, taskId: 7 }, { ...REQUEST, text: '' }, { ...REQUEST, text: undefined }]) await assert.rejects(board.runCheck(request), invalid, JSON.stringify(request))
  await assert.rejects((await host.load('another-plugin')).instance.taskSessions.runCheck(REQUEST), invalid)
  for (const [how, call] of Object.entries(await rejectedCalls(t, host, 'fishball-taskboard', 'taskSessions', member, 'runCheck', REQUEST))) await assert.rejects(async () => call(), invalid, how)
  assert.deepEqual(asked, [])
  assert.deepEqual(await board.runCheck({ ...REQUEST, signal, more: 'x' }), { status: 'nothing' })
  assert.deepEqual([asked[0], asked[0].signal === signal], [{ ...REQUEST, signal }, true])
  assert.equal('runCheck' in createTaskSessionsMember(host.ctx, handoff), false)
})

const CHECK_TOOLS = Object.freeze(['bash', 'pwsh', 'read', 'read_image', 'watch_result'])
const OTHERS = Object.freeze(['write', 'edit', 'apply_patch', 'web_search', 'web_fetch', 'ask_user_question', 'subagent', 'skill', 'cua', 'taskboard_update', 'message_user', 'schedule_create', 'plugin_manager', 'fbtest_new_tool'])
const MCP = Object.freeze(['mcp__mail__search', 'mcp__mail__send_email', 'mcp__shop__buy'])
async function rootWith(t, apply) {
  const ctx = await scopeCtx(t)
  apply(ctx)
  for (const name of [...CHECK_TOOLS, ...OTHERS, ...MCP]) ctx.root.register({ name, description: name, input: { schema: { type: 'object', properties: {} } }, output: { schema: { type: 'object', properties: {} }, render: () => '' }, execute: async () => ({}) })
  return () => {
    const listed = ctx.root.getAll(undefined).map(({ name }) => name).sort()
    assert.deepEqual([...CHECK_TOOLS, ...OTHERS, ...MCP].filter((name) => ctx.root.get(name, undefined) !== undefined).sort(), listed, 'what is listed is what can be called')
    assert.equal(ctx.root.get('run_code', undefined), undefined)
    return listed
  }
}
const NO_SCOPE = { on: () => () => {}, systemPrompt: { context: () => () => {}, getContextOrder: () => 0 }, tools: { setRoot() {} } }
test('WCS-10 a check\'s tools are an allowlist: whatever else is there stays out, and of the connected tools only those named exactly, as they are named at that moment', async (t) => {
  assert.deepEqual((await rootWith(t, (ctx) => checkRow.apply(ctx)))(), [...CHECK_TOOLS], 'the preset\'s own root')
  let named = []
  const tools = await rootWith(t, (ctx) => applyCheck(ctx, { named: () => named }))
  for (const [list, more] of [
    [[], []], [['mcp__mail__search'], ['mcp__mail__search']], [[...MCP, 'mcp__gone__tool'], MCP], [['write', 'web_fetch', 'subagent'], []],
    [['mcp__*', 'mcp__mail__*', 'mcp__mail', 'mcp__', 'MCP__mail__search', ' mcp__mail__search'], []], [[], []],
  ]) {
    named = list
    assert.deepEqual(tools(), [...CHECK_TOOLS, ...more].sort(), JSON.stringify(list))
  }
  assert.throws(() => checkRow.apply(NO_SCOPE), /scope/)
})

test('WCS-11 the owner\'s list as core reads it: none by default; only names of connected tools count, and a malformed value or entry gives nothing and takes nothing from the others', async () => {
  const names = (stored) => checkToolsOf(config.valueAt(config.Config(stored === undefined ? {} : { checkTools: stored }), ['checkTools']))
  for (const [stored, expected] of [
    [undefined, []], [[], []], [['mcp__mail__search'], ['mcp__mail__search']], [['bash', 'mcp__a__b', 7, null, {}, '', 'write'], ['mcp__a__b']],
    ['mcp__a__b', []], [7, []], [null, []], [{ 0: 'mcp__a__b' }, []], [true, []],
  ]) assert.deepEqual(names(stored), expected, JSON.stringify(stored))
})
test('WCS-12 GET /api/fishball/check-tools, on DSH\'s owner-only connection, lists the connected tools there are now by name, sorted, and nothing else; it goes with core', async () => {
  let tools = [...MCP].reverse().concat(OTHERS)
  const routes = new Map()
  const register = (route) => { routes.set(route.path, route); return async () => { routes.delete(route.path) } }
  const withdraw = registerCheckToolRoutes({ connection: { fetch: { register } }, tools: { getAll: () => tools.map((name) => ({ name, description: 'fbtest secret' })) } })
  assert.deepEqual([...routes.keys()], ['/api/fishball/check-tools'])
  const { methods, fetch } = routes.get('/api/fishball/check-tools')
  const read = async () => { const response = await fetch(new Request('http://localhost/api/fishball/check-tools')); return [response.status, await response.json()] }
  assert.deepEqual([methods, await read()], [['GET'], [200, { tools: [...MCP] }]])
  tools = ['bash']
  assert.deepEqual(await read(), [200, { tools: [] }])
  await withdraw()
  assert.equal(routes.size, 0)
})
