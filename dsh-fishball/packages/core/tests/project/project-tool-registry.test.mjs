/**
 * PS1 independent tests: src/tool-registry.js role roots (main, task, project) and
 * src/project-tool-registry.js, mounted through a fake ctx carrying a real Cordis scope key.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (rel) => importBound(path.join(SRC, rel))
const json = (value) => JSON.stringify(value)

const DENIED = Object.freeze([
  'list_session', 'session_send_message', 'session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read',
  'subagent_oar', 'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'interrupt_agent', 'wait_agent',
  'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
  'skill', 'cua', 'cua_run_code',
  'schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit',
])
const LOCAL_EFFECTS = Object.freeze([
  'write', 'edit', 'apply_patch', 'str_replace_editor', 'bash', 'pwsh',
  'terminal_open', 'terminal_send', 'terminal_signal', 'terminal_read', 'terminal_list', 'terminal_close',
])
const NATIVE_ASK = 'ask_user_question'
const ALLOWED = Object.freeze(['read', 'read_image', 'probe_allowed', 'probe_allowed_b'])
const REGISTERABLE = Object.freeze([...DENIED, ...LOCAL_EFFECTS, NATIVE_ASK, ...ALLOWED])

let toolRegistry, projectToolRegistry, Context, createScope
before(async () => {
  toolRegistry = await load('tool-registry.js')
  projectToolRegistry = await load('project-tool-registry.js')
  Context = (await importDsh('cordis')).Context
  createScope = (await importDsh('dsh-scope')).createScope
})

async function mountRoot(t, apply) {
  const root = new Context()
  const scope = createScope(root, Symbol('fbtest-ps1-tool-root'))
  t.after(async () => { await scope.dispose(); await root.fiber.dispose() })
  const listeners = []
  const contexts = []
  const ctx = {
    on(event, fn, options) { listeners.push({ event, fn, options }); return () => {} },
    systemPrompt: {
      context(entry) { contexts.push(entry); return () => {} },
      getContextOrder(name) { return 'order:' + name },
    },
    tools: { setRoot(registry) { ctx.registry = registry } },
  }
  for (const key of Object.getOwnPropertySymbols(scope.ctx)) ctx[key] = scope.ctx[key]
  apply(ctx)
  return { ctx, registry: ctx.registry, listeners, contexts }
}

function registerProbe(registry, name) {
  registry.register({
    name, description: 'probe ' + name,
    input: { schema: { type: 'object', properties: {} } },
    output: { schema: { type: 'object', properties: {} }, render: () => '' },
    execute: async () => ({ ok: true }),
  })
}

async function assertRootDenies(t, apply, allowed, denied, label) {
  const mounted = await mountRoot(t, apply)
  assert.ok(mounted.registry, label + ': tools.setRoot mounted a registry')
  for (const name of REGISTERABLE) registerProbe(mounted.registry, name)
  const visible = mounted.registry.getAll(undefined).map((tool) => tool.name).sort()
  assert.deepEqual(visible, [...allowed].sort(), label + ': getAll keeps exactly the allowed probes: ' + json(visible))
  for (const name of allowed) assert.equal(mounted.registry.get(name, undefined)?.name, name, label + ': allowed get ' + name)
  for (const name of denied) assert.equal(mounted.registry.get(name, undefined), undefined, label + ': denied get ' + name)
  assert.equal(mounted.registry.get('run_code', undefined), undefined, label + ': run_code never visible')
  return mounted
}

test('PS1 tool roots main/task unchanged: main denies DENIED+LOCAL_EFFECTS but keeps native ask; task denies DENIED+native ask but keeps local effects', async (t) => {
  const main = await assertRootDenies(t, toolRegistry.apply, [NATIVE_ASK, ...ALLOWED], [...DENIED, ...LOCAL_EFFECTS], 'main root')
  for (const entry of main.contexts) assert.equal(typeof entry.text, 'string')
  assert.ok(main.contexts.some((entry) => entry.name === 'subagent:identity' && entry.text === ''), 'main identity context shadowed')
  const task = await assertRootDenies(t, toolRegistry.applyTask, [...LOCAL_EFFECTS, ...ALLOWED], [...DENIED, NATIVE_ASK], 'task root')
  assert.ok(task.contexts.some((entry) => entry.name === 'subagent:identity' && entry.text === ''), 'task identity context shadowed')
})

test('PS1 project tool root: denies DENIED + LOCAL_EFFECTS + native ask_user_question; keeps only read/read_image/probe tools; identity context shadowed', async (t) => {
  const mounted = await assertRootDenies(t, projectToolRegistry.apply, ALLOWED, [...DENIED, ...LOCAL_EFFECTS, NATIVE_ASK], 'project root')
  assert.ok(mounted.contexts.some((entry) => entry.name === 'subagent:identity' && entry.text === '' && entry.order === 'order:SUBAGENT_DELEGATION'), 'project identity context shadowed with the registry order')
  assert.ok(mounted.listeners.some((listener) => listener.event === 'system-prompt/assemble'), 'assemble guard installed')
  assert.ok(mounted.listeners.some((listener) => listener.event === 'agent/pre-step'), 'pre-step guard installed')
})

test('PS1 project-tool-registry module: name fishball-project-tool-registry, inject tools/systemPrompt, apply uses the project root, missing scope fails closed', async () => {
  assert.equal(projectToolRegistry.name, 'fishball-project-tool-registry')
  assert.equal(typeof projectToolRegistry.apply, 'function')
  assert.ok(Array.isArray(projectToolRegistry.inject), 'inject is an array')
  for (const service of ['tools', 'systemPrompt']) assert.ok(projectToolRegistry.inject.includes(service), 'inject includes ' + service)
  const withoutScope = {
    on() { return () => {} },
    systemPrompt: { context() { return () => {} }, getContextOrder() { return 1 } },
    tools: { setRoot() {} },
  }
  assert.throws(() => projectToolRegistry.apply(withoutScope), /requires a preset or Agent scope/, 'fails closed without a preset/Agent scope')
})
