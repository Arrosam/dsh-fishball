// Installation and tool exposure: the manifest and the rows the package's patch inserts, the entry's
// binding to a compatible fishballInstance, the one consultant_ask tool and its prompt section on the
// manager Agent and the advisor preset that hides every tool. The browser card is card-placement.test.mjs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { optionalDshUrl } from 'fishball-test-helpers/sdk-location'
import './support/sdk.mjs'
import { SECTION_ORDER, fakeAgentCtx, fakeExec, fakeLogger } from './support/fakes.mjs'

const entry = await import('../index.js')
const { mountTools } = await import('../src/host.js')

const NAME = 'fishball-consultant'
const TOOL_NAME = 'consultant_ask'
const PACKAGE_DIR = path.resolve(import.meta.dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8'))
const EXPORTS = Object.freeze({ '.': './index.js', './client': './client.js', './package.json': './package.json', './advisor': './src/advisor.js' })
const PRESET = Object.freeze({ id: 'preset-fishball-consultant', name: '@deepseek-ai/dsh-agent-preset', presetId: 'fishball-consultant' })
const ADVISOR_ROW = Object.freeze({ id: 'fishball-consultant-advisor', name: 'fishball-consultant/advisor' })
const INSTANCE = Object.freeze({ service: 'fishballInstance', apiVersion: 2 })
const FIELDS = Object.freeze({ subject: false, question: true, evidence: false })
const ORDER = 4200
const RETIRED_INJECTS = Object.freeze(['storage', 'storageDomain', 'connection'])
const ANSWER = Object.freeze({ ok: true, advice: 'Prefer plan B.' })
const QUESTION = 'Which migration is easier to roll back?'

describe('package', () => {
  test('EP: exports include ./advisor, ., ./client and ./package.json; the only peer is schemastery', () => {
    for (const [key, target] of Object.entries(EXPORTS)) assert.equal(MANIFEST.exports[key], target, key)
    assert.deepEqual(Object.keys(MANIFEST.peerDependencies ?? {}), ['@deepseek-ai/schemastery'])
  })

  // The patch loader is the installed DSH's; DshPatchHelper is imported only when one is installed.
  test('EP: the standalone patch inserts only the consultant row and its preset with the advisor plugin', { skip: optionalDshUrl('dsh-app-boot') ? false : 'no installed DSH patch loader' }, async () => {
    const { DshPatchHelper } = await import('fishball-test-helpers/dsh-patch')
    const patch = new DshPatchHelper()
    const rows = patch.insertedRows(await patch.load(path.join(PACKAGE_DIR, MANIFEST.dsh.bundle.patch)))
    assert.deepEqual(rows.map((row) => row.id), [NAME, PRESET.id, ADVISOR_ROW.id])
    assert.deepEqual(rows[0], { id: NAME, name: NAME, config: {} })
    assert.deepEqual([rows[1].name, rows[1].config.id], [PRESET.name, PRESET.presetId])
    assert.deepEqual(rows[1].config.plugins, [ADVISOR_ROW])
  })
})

describe('entry', () => {
  /** A row ctx offering services by name; its logger records warnings. */
  function rowCtx(services) {
    const { warnings, ...levels } = fakeLogger()
    const logger = Object.assign(() => logger, levels)
    return { warnings, ctx: { get: (name) => services[name], on: () => () => {}, effect(fn) { fn(); return () => {} }, logger } }
  }
  const instance = (setups, apiVersion = INSTANCE.apiVersion) => ({ apiVersion, manager: { registerSetup(id, fn) { setups.push({ id, fn }); return () => {} } } })

  test('ST: a compatible instance gets one manager setup that mounts only consultant_ask; nothing is reported missing', async () => {
    assert.equal(entry.name, NAME)
    assert.ok(entry.Config)
    const injected = Array.isArray(entry.inject) ? entry.inject : Object.keys(entry.inject ?? {})
    assert.deepEqual(injected.filter((name) => RETIRED_INJECTS.includes(name)), [])
    const setups = []
    const { ctx, warnings } = rowCtx({ [INSTANCE.service]: instance(setups) })
    entry.apply(ctx, {})
    assert.deepEqual(setups.map((s) => s.id), [NAME])
    const host = fakeAgentCtx()
    setups[0].fn(host.agentCtx)
    assert.deepEqual(host.tools.map((t) => t.name), [TOOL_NAME])
    assert.deepEqual(warnings, [])
  })

  test('DT: an instance of another apiVersion, or none, gets no setup and one missing-core warning', () => {
    for (const make of [() => ({}), (setups) => ({ [INSTANCE.service]: instance(setups, INSTANCE.apiVersion - 1) })]) {
      const setups = []
      const { ctx, warnings } = rowCtx(make(setups))
      entry.apply(ctx, {})
      assert.deepEqual([setups.length, warnings.length], [0, 1])
    }
  })
})

describe('manager tool', () => {
  function mounted(options = {}) {
    const host = fakeAgentCtx(options)
    const calls = []
    mountTools(host.agentCtx, { ask: (input, exec) => { calls.push({ input, exec }); return (options.answer ?? (async () => ANSWER))() } })
    return { ...host, calls }
  }

  test('EP: only consultant_ask, with a closed string schema whose descriptions state the byte caps', () => {
    const { tools } = mounted({ order: ORDER })
    assert.deepEqual(tools.map((t) => t.name), [TOOL_NAME])
    const schema = tools[0].parameters
    assert.deepEqual([schema.type, schema.additionalProperties], ['object', false])
    assert.deepEqual(schema.required, Object.keys(FIELDS).filter((field) => FIELDS[field]))
    assert.deepEqual(Object.keys(schema.properties).sort(), Object.keys(FIELDS).sort())
    for (const [field, bytes] of [['subject', 256], ['question', 4096], ['evidence', 8192]]) {
      assert.equal(schema.properties[field].type, 'string', field)
      assert.ok(schema.properties[field].description.includes(String(bytes)), field)
    }
  })

  // DSH's tool output contract (dsh-tools ToolOutput): render(args, value) -> ContentBlock[].
  test('EP: execute passes input and exec through and its value renders as one JSON text block', async () => {
    const w = mounted({ order: ORDER })
    const { exec } = fakeExec({})
    const input = { question: QUESTION }
    const value = await w.tools[0].execute(input, exec)
    assert.deepEqual(value, ANSWER)
    assert.deepEqual(w.calls, [{ input, exec }])
    assert.deepEqual(await w.tools[0].output.render(input, value), [{ type: 'text', text: JSON.stringify(value) }])
  })

  test('DT: execute answers UNAVAILABLE when consultant.ask throws or rejects', async () => {
    for (const answer of [() => { throw new Error('sync') }, async () => { throw new Error('async') }]) {
      const value = await mounted({ order: ORDER, answer }).tools[0].execute({ question: QUESTION }, fakeExec({}).exec)
      assert.deepEqual([value.ok, value.code, typeof value.message], [false, 'UNAVAILABLE', 'string'])
    }
  })

  test('DT: a finite ' + SECTION_ORDER + ' order adds one guide naming consultant_ask, CONFIGURE_MODEL and EMPTY_ADVICE; otherwise none', () => {
    for (const order of [ORDER, 0, -1]) {
      const { sections } = mounted({ order })
      assert.deepEqual(sections.map((s) => [s.name, s.order]), [[NAME, order]])
      for (const word of [TOOL_NAME, 'CONFIGURE_MODEL', 'EMPTY_ADVICE']) assert.ok(sections[0].text.includes(word), word)
    }
    for (const options of [...[undefined, NaN, Infinity, -Infinity, String(ORDER), null].map((order) => ({ order })), { systemPrompt: false }]) {
      const { sections, tools } = mounted(options)
      assert.deepEqual([sections.length, tools.length], [0, 1], JSON.stringify(options))
    }
  })
})

describe('advisor', () => {
  for (const provider of ['native', 'ptc']) {
    test(`DT: no advertised or executable tools over ${provider}`, async t => {
      const advisor = await import('fishball-consultant/advisor')
      const { importDsh } = await import('fishball-test-helpers/dsh')
      const { Context } = await importDsh('cordis')
      const { createScope } = await importDsh('dsh-scope')
      const { ToolsService } = await importDsh('dsh-tools')
      const { NativeToolRegistry } = await importDsh('dsh-tool-registry-native')
      const { PtcToolRegistry } = await importDsh('dsh-tool-registry-ptc')
      const ctx = new Context()
      t.after(() => ctx.fiber.dispose())
      let describeTools
      ctx.provide('systemPrompt', { tools(fn) { describeTools = fn } })
      await ctx.plugin(ToolsService)
      const inherited = 'working_directory'
      const transport = 'run_code'
      const root = provider === 'ptc' ? new PtcToolRegistry(ctx, { name: transport }) : new NativeToolRegistry()
      ctx.tools.setRoot(root)
      let dispatched = false
      root.register({
        name: inherited, description: inherited, parameters: { type: 'object', properties: {} },
        output: { schema: { type: 'string' }, render: String },
        execute() { dispatched = true },
      })
      const preset = {}
      const scope = createScope(ctx, preset)
      const agent = {}
      agent.ctx = createScope(scope.ctx, agent, { parent: preset }).ctx
      const expected = provider === 'ptc' ? transport : inherited
      assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name), [expected])
      await scope.ctx.plugin(advisor)
      assert.deepEqual(describeTools({ scope: agent }), { schemas: [], knownNames: [] })
      for (const name of [inherited, transport]) assert.equal(ctx.tools.get(name, agent), undefined)
      const calls = [inherited, transport].map(name => ({ id: name, name, arguments: '{}' }))
      const results = await ctx.tools.execute({ agent, calls, signal: new AbortController().signal })
      // DSH reports rejected calls individually rather than rejecting the batch promise.
      assert.deepEqual(results.results.map(row => row.callId), [inherited, transport])
      for (const { callId, result } of results.results) {
        assert.equal(result.isError, true)
        assert.equal(result.content[0].text, 'Error: unknown tool "' + callId + '"')
      }
      assert.equal(ctx.tools.getAll()[0].name, expected)
      assert.equal(dispatched, false)
    })
  }

  test('ST: the published advisor hides all inherited tools, exactly once', async () => {
    const advisor = await import('fishball-consultant/advisor')
    const restrictions = []
    assert.deepEqual([advisor.name, advisor.inject], [ADVISOR_ROW.id, ['tools']])
    await advisor.apply({ tools: { setRoot() {}, restrict(rule) { restrictions.push(rule); return () => {} } } })
    assert.deepEqual(restrictions, [{ allow: [] }])
  })
})
