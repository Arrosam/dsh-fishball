// Black-box tests for the Watch preset tool root (slice B).
// Expectations come from the Watch design/spike contract: the preset-scoped root exposes exactly
// watch_finish plus the vetted read-only source manifest names, hides everything else by exact
// name, guards get_items_content's mark_seen flag, and lets the preset's local watch_finish
// shadow a global decoy.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'

import { WATCH_PLUGIN, WATCH_TOOL, WATCH_SOURCE_HEALTH, WATCH_SOURCE_KINDS } from '../src/watch/constants.js'
import {
  CONNECTED_FIXTURE_PROFILE, FIXTURE_ACCOUNT_SCOPED_RAW, FIXTURE_NO_ARGUMENT_RAW, FIXTURE_PUBLIC_PREFIX,
  FIXTURE_PUBLIC_TOOLS, FIXTURE_RAW_READ_TOOLS, PINNED_FIXTURE_SCHEMAS, pinnedFixtureDefinition,
  pinnedFixtureDefinitions,
} from './watch-audit-b-fixtures.mjs'
import { FIXTURE_MANIFESTS, FIXTURE_SOURCE } from './watch-source-fixture.mjs'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')

const DENIED_NAMES = Object.freeze([
  // Local writes/commands/session control/PTC.
  'write', 'edit', 'apply_patch', 'str_replace_editor', 'bash', 'pwsh',
  'terminal_open', 'terminal_send', 'terminal_signal', 'terminal_read', 'terminal_list', 'terminal_close',
  'read', 'read_image', 'run_code', 'cua', 'cua_run_code',
  // Subagents, messaging, skills, native questions, schedules.
  'subagent', 'subagent_fork', 'subagent_oar', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent',
  'message_user', 'ask_user_question', 'skill',
  'schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit',
  'own_schedule_create', 'own_schedule_edit', 'own_schedule_list', 'own_schedule_delete',
  // Taskboard work and Watch coordinator entries.
  'taskboard_add', 'taskboard_update', 'taskboard_attach', 'taskboard_watch_pause',
  'taskboard_watch_resume', 'taskboard_watch_convert', 'taskboard_report', 'taskboard_close',
  // Connector mutations and non-vetted/absent MCP tools.
  ...['send_item', 'forward_item', 'save_to_folder', 'save_draft', 'delete_items', 'set_item_flags',
    'set_item_tags', 'mark_items_seen', 'move_items', 'archive_items', 'create_folder',
    'download_attachment', 'raw_command'].map((raw) => 'mcp__watch-fixture__' + raw),
  'mcp__slack__search_messages', 'mcp__slack__send_message',
  'mcp__calendar__list_events', 'mcp__calendar__delete_event',
])

const UNKNOWN_AND_DECOY_NAMES = Object.freeze([
  'unknown_tool', 'decoy_tool', 'watch_finish_decoy', 'watch_finish_extra', 'watch_finish2',
  'Watch_Finish', 'WATCH_FINISH', 'watch_finish ', ' watch_finish',
  'mcp__watch-fixture__not_a_tool', 'mcp__watch-fixture__list_items_metadata_extra',
  'mcp__watch-fixture__get_items_content2', 'mcp__watch-fixture__send_item_extra',
  'mcp__watch-fixture__send_item ', 'mcp__watch-fixture__send_item',
  'mcp__watch-fixture__watch_finish', 'mcp__watch-fixtur__list_folders',
])

let toolRootPlugin
let sources
let defineTool
let NativeToolRegistry
let Context
let ToolsService
let createScope

before(async () => {
  toolRootPlugin = await importBound(path.join(WATCH_DIR, 'tool-root.js'))
  sources = await importBound(path.join(WATCH_DIR, 'sources', 'index.js'))
  const runtime = await importDsh('dsh-tools')
  defineTool = runtime.defineTool
  NativeToolRegistry = (await importDsh('dsh-tool-registry-native')).NativeToolRegistry
  Context = (await importDsh('cordis')).Context
  ToolsService = runtime.ToolsService
  createScope = (await importDsh('dsh-scope')).createScope
})

const sorted = (values) => [...values].sort()
const json = (value) => JSON.stringify(value)

/** A real DSH tool definition whose body records calls; used as a fake registered source. */
function fakeDefinition(name, marker, calls) {
  return defineTool({
    name,
    description: 'fake tool ' + name + ' (' + marker + ')',
    parameters: {},
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      calls.push({ marker, name, args })
      return { marker, name, args }
    },
  })
}

/** A minimal registry-like source accepted by NativeToolRegistry.include(). */
function fakeSource(definitions) {
  return {
    getAll: () => definitions,
    get: (name) => definitions.find((definition) => definition.name === name),
  }
}

/** A root over the injected fixture manifest; the package ships no source manifest. */
function freshRoot() {
  assert.equal(typeof toolRootPlugin.createWatchToolRoot, 'function', 'createWatchToolRoot is exported')
  return toolRootPlugin.createWatchToolRoot(FIXTURE_MANIFESTS)
}

test('tool-root: module contract and apply mount a NativeToolRegistry through ctx.tools.setRoot', () => {
  assert.equal(toolRootPlugin.name, WATCH_PLUGIN.toolRoot)
  assert.equal(toolRootPlugin.name, 'fishball-watch-tool-root')
  assert.ok(Array.isArray(toolRootPlugin.inject), 'inject is an array')
  assert.ok(toolRootPlugin.inject.includes('tools'), 'inject includes tools')
  assert.equal(typeof toolRootPlugin.apply, 'function')
  assert.equal(typeof toolRootPlugin.createWatchToolRoot, 'function', 'createWatchToolRoot is exported')
  assert.equal(typeof toolRootPlugin.WatchToolRootRegistry, 'function', 'WatchToolRootRegistry is exported')

  const mounted = []
  const ctx = {
    tools: {
      setRoot(root) {
        mounted.push(root)
        return () => {}
      },
    },
    on() { return () => {} },
  }
  toolRootPlugin.apply(ctx)
  assert.equal(mounted.length, 1, 'apply calls ctx.tools.setRoot exactly once')
  assert.ok(mounted[0] instanceof NativeToolRegistry, 'mounted root extends NativeToolRegistry')
  assert.ok(mounted[0] instanceof toolRootPlugin.WatchToolRootRegistry, 'mounted root is a WatchToolRootRegistry')
  assert.notEqual(toolRootPlugin.createWatchToolRoot(), freshRoot(), 'createWatchToolRoot creates a fresh registry each call')
  assert.ok(new toolRootPlugin.WatchToolRootRegistry() instanceof NativeToolRegistry, 'constructor creates a NativeToolRegistry')
})

test('tool-root: included source exposes exactly watch_finish plus the vetted read-only public MCP names', () => {
  const allowed = [...new Set([WATCH_TOOL.finish, ...sources.vettedReadOnlyToolEntries(FIXTURE_MANIFESTS).map((tool) => tool.publicName)])]
  assert.deepEqual(
    sorted(allowed),
    sorted([WATCH_TOOL.finish, ...FIXTURE_PUBLIC_TOOLS]),
    'the union allowlist is watch_finish plus the vetted fixture manifest',
  )

  const calls = []
  const others = [...new Set([...DENIED_NAMES, ...UNKNOWN_AND_DECOY_NAMES])]
    .filter((name) => !new Set(allowed).has(name))
    .map((name) => fakeDefinition(name, 'fake-' + name, calls))
  const definitions = [
    ...pinnedFixtureDefinitions({ calls }),
    fakeDefinition(WATCH_TOOL.finish, 'fake-' + WATCH_TOOL.finish, calls),
    ...others,
  ]
  const source = fakeSource(definitions)
  const root = freshRoot()
  root.include(source)

  const visible = root.getAll()
  assert.ok(Array.isArray(visible), 'getAll returns an array')
  const names = visible.map((tool) => tool.name)
  assert.equal(new Set(names).size, names.length, 'getAll returns each name once: ' + json(names))
  assert.deepEqual(sorted(names), sorted(allowed), 'getAll exposes exactly the allowed set: ' + json(names))
  assert.equal(names.includes(WATCH_TOOL.finish), true, 'watch_finish is exposed')

  for (const name of allowed) {
    const viaGet = root.get(name)
    assert.ok(viaGet, 'get(' + name + ') returns the allowed definition')
    assert.equal(viaGet.name, name)
    assert.ok(visible.some((tool) => tool.name === name), 'getAll includes ' + name)
  }
  for (const name of [...DENIED_NAMES, ...UNKNOWN_AND_DECOY_NAMES]) {
    assert.equal(root.get(name), undefined, 'get(' + name + ') must be hidden')
    assert.equal(names.includes(name), false, 'getAll must not include ' + name)
  }
  assert.equal(root.get('run_code'), undefined, 'run_code is never exposed')
})

test('tool-root: the default root (no shipped source manifest) exposes only watch_finish even when source tools are registered', () => {
  const calls = []
  const root = toolRootPlugin.createWatchToolRoot()
  root.include(fakeSource([...pinnedFixtureDefinitions({ calls }), fakeDefinition(WATCH_TOOL.finish, 'fake-' + WATCH_TOOL.finish, calls)]))
  assert.deepEqual(root.getAll().map((tool) => tool.name), [WATCH_TOOL.finish])
  for (const name of FIXTURE_PUBLIC_TOOLS) assert.equal(root.get(name), undefined, name + ' is hidden without a manifest')
})

test('tool-root: without any included registration the root exposes nothing', () => {
  const root = freshRoot()
  assert.deepEqual(root.getAll(), [])
  assert.equal(root.get(WATCH_TOOL.finish), undefined)
  for (const name of FIXTURE_PUBLIC_TOOLS) assert.equal(root.get(name), undefined)
})

test('tool-root: get_items_content refuses any present non-false mark_seen at the pinned fixture account before execute', async () => {
  const name = 'mcp__watch-fixture__get_items_content'
  const calls = []
  const underlying = pinnedFixtureDefinition('get_items_content', { calls, marker: 'fixture-content' })
  const root = freshRoot()
  root.include(fakeSource([underlying]))
  const visible = root.getAll()
  assert.deepEqual(visible.map((tool) => tool.name), [name])
  const viaGet = root.get(name)
  const viaAll = visible.find((tool) => tool.name === name)
  assert.ok(viaGet, 'allowed definition resolves via get')
  assert.ok(viaAll, 'allowed definition appears in getAll')
  const exec = { callId: 'call-guard', signal: new AbortController().signal }

  async function attempt(definition, args) {
    try {
      return { threw: false, value: await definition.execute(args, exec) }
    } catch (error) {
      return { threw: true, value: error }
    }
  }

  for (const definition of [viaGet, viaAll]) {
    for (const markSeen of [true, 'true', 'yes', 1, 0, null, {}]) {
      const before = calls.length
      const args = { account_name: 'fixture', item_ids: ['42'], mark_seen: markSeen }
      const outcome = await attempt(definition, args)
      assert.equal(calls.length, before, 'underlying get_items_content must not run for mark_seen=' + json(markSeen))
      if (!outcome.threw) {
        assert.notDeepEqual(
          outcome.value,
          { marker: 'fixture-content', name, args },
          'refused call must not return the underlying result for mark_seen=' + json(markSeen),
        )
      }
    }

    const absentArgs = { account_name: 'fixture', item_ids: ['42'] }
    const beforeAbsent = calls.length
    const absent = await attempt(definition, absentArgs)
    assert.equal(absent.threw, false, 'absent mark_seen reaches the underlying execute: ' + String(absent.value))
    assert.equal(calls.length, beforeAbsent + 1, 'underlying execute runs when mark_seen is absent')
    assert.deepEqual(absent.value, { marker: 'fixture-content', name, args: absentArgs })

    const falseArgs = { account_name: 'fixture', item_ids: ['42'], mark_seen: false }
    const beforeFalse = calls.length
    const falseOutcome = await attempt(definition, falseArgs)
    assert.equal(falseOutcome.threw, false, 'mark_seen: false reaches the underlying execute: ' + String(falseOutcome.value))
    assert.equal(calls.length, beforeFalse + 1, 'underlying execute runs when mark_seen is false')
    assert.deepEqual(falseOutcome.value, { marker: 'fixture-content', name, args: falseArgs })
  }
})

test('tool-root: account-scoped fixture tools require account_name=fixture for every wrong or missing value before execute', async () => {
  const calls = []
  const definitions = pinnedFixtureDefinitions({ calls })
  const root = freshRoot()
  root.include(fakeSource(definitions))
  const exec = { callId: 'call-account', signal: new AbortController().signal }

  async function attempt(definition, args) {
    try {
      return { threw: false, value: await definition.execute(args, exec) }
    } catch (error) {
      return { threw: true, value: error }
    }
  }

  function argsFor(raw, account) {
    const base = {
      list_tags: {},
      list_items_metadata: {},
      get_items_content: { item_ids: ['42'] },
      list_folders: {},
      get_attachment_content: { item_id: '42', attachment_name: 'report.pdf' },
    }[raw]
    return account === undefined ? { ...base } : { ...base, account_name: account }
  }

  const wrongAccounts = [undefined, null, '', 'second', 'Fixture', 'FIXTURE', 'fixture ', 0, 1, true, {}, []]
  for (const raw of FIXTURE_ACCOUNT_SCOPED_RAW) {
    const name = FIXTURE_PUBLIC_PREFIX + raw
    const viaGet = root.get(name)
    const viaAll = root.getAll().find((tool) => tool.name === name)
    assert.ok(viaGet && viaAll, 'account-scoped tool exposed when definitions match: ' + name)
    for (const definition of [viaGet, viaAll]) {
      for (const account of wrongAccounts) {
        const before = calls.length
        const args = argsFor(raw, account)
        const outcome = await attempt(definition, args)
        assert.equal(calls.length, before, raw + ' must reject account_name=' + json(account) + ' before execute')
        if (!outcome.threw) {
          assert.notEqual(outcome.value?.marker, 'fixture-' + raw, raw + ' refused call returned underlying result')
        }
      }
      for (const nonObject of [null, [], 'fixture', 42]) {
        const before = calls.length
        const outcome = await attempt(definition, nonObject)
        assert.equal(calls.length, before, raw + ' must reject non-object args ' + json(nonObject))
        if (!outcome.threw) assert.notEqual(outcome.value?.marker, 'fixture-' + raw)
      }
    }
    const validArgs = argsFor(raw, FIXTURE_SOURCE.account)
    const before = calls.length
    const valid = await attempt(viaGet, validArgs)
    assert.equal(valid.threw, false, raw + ' accepts account_name=fixture: ' + String(valid.value))
    assert.equal(calls.length, before + 1, raw + ' reaches underlying execute for the fixture account')
    assert.deepEqual(valid.value, { marker: 'fixture-' + raw, name, args: validArgs })
  }

  for (const raw of FIXTURE_NO_ARGUMENT_RAW) {
    const name = FIXTURE_PUBLIC_PREFIX + raw
    const definition = root.get(name)
    assert.ok(definition, 'no-argument tool exposed: ' + name)
    const before = calls.length
    const outcome = await attempt(definition, {})
    assert.equal(outcome.threw, false, raw + ' does not require account_name: ' + String(outcome.value))
    assert.equal(calls.length, before + 1, raw + ' reaches underlying execute with empty args')
    assert.deepEqual(outcome.value, { marker: 'fixture-' + raw, name, args: {} })
  }
})

test('tool-root and source health: schema drift from the pinned input schema fails closed', async () => {
  for (const raw of FIXTURE_RAW_READ_TOOLS) {
    const publicName = FIXTURE_PUBLIC_PREFIX + raw
    const calls = []
    const definitions = pinnedFixtureDefinitions({ calls }).map((definition) => {
      if (definition.name !== publicName) return definition
      const schema = structuredClone(definition.parameters)
      if (schema.properties && Object.keys(schema.properties).length > 0) {
        const first = Object.keys(schema.properties)[0]
        schema.properties[first] = { ...schema.properties[first], maxLength: 1 }
      } else {
        schema.properties.injected = { type: 'string' }
      }
      return { ...definition, parameters: schema }
    })
    const health = await sources.sourceHealth(FIXTURE_SOURCE.id, { manifests: FIXTURE_MANIFESTS, profile: CONNECTED_FIXTURE_PROFILE, tools: definitions })
    assert.notEqual(health, WATCH_SOURCE_HEALTH.available, raw + ' schema drift is not available')
    assert.equal(health, WATCH_SOURCE_HEALTH.unclassified, raw + ' schema drift health is unclassified')

    const root = freshRoot()
    root.include(fakeSource([
      fakeDefinition(WATCH_TOOL.finish, 'fake-watch_finish', calls),
      ...definitions,
    ]))
    const visible = root.getAll().map((tool) => tool.name)
    const exposedMismatch = visible.includes(publicName)
    assert.ok(!exposedMismatch || health !== WATCH_SOURCE_HEALTH.available,
      raw + ' schema mismatch must either be hidden at the root or fail source health closed')
    if (raw === 'list_folders') {
      // Root may either hide only the mismatched tool or expose the union and rely on health fail-closed.
      assert.equal(root.get(WATCH_TOOL.finish)?.name, WATCH_TOOL.finish, 'watch_finish still resolves at the root')
    }
  }

  const calls = []
  const pinned = pinnedFixtureDefinitions({ calls })
  for (const raw of FIXTURE_RAW_READ_TOOLS) {
    const definition = pinned.find((item) => item.name === FIXTURE_PUBLIC_PREFIX + raw)
    assert.deepEqual(definition.parameters, PINNED_FIXTURE_SCHEMAS[raw], raw + ' fixture carries the pinned schema verbatim')
  }
})

test('tool-root: in a real preset scope, the local watch_finish registration shadows the global decoy and the root hides other global tools', async () => {
  const ctx = new Context()
  ctx.provide('systemPrompt', {
    tools() {},
    section() { return () => {} },
    getSectionOrder() { return 0 },
  })
  await ctx.plugin(ToolsService)
  const presetKey = Symbol('fishball-watch-preset')
  const presetScope = createScope(ctx, presetKey)
  try {
    const calls = []
    const decoy = fakeDefinition('watch_finish', 'global-decoy', calls)
    const local = fakeDefinition('watch_finish', 'preset-local', calls)
    const globalWrite = fakeDefinition('write', 'global-write', calls)
    const globalSend = fakeDefinition('mcp__watch-fixture__send_item', 'global-send', calls)

    ctx.tools.register(decoy)
    ctx.tools.register(globalWrite)
    ctx.tools.register(globalSend)

    let scoped
    await presetScope.ctx.plugin({
      name: 'watch-tool-root-test-harness',
      inject: ['tools'],
      apply(c) {
        toolRootPlugin.apply(c)
        c.tools.register(local)
        scoped = {
          getAll: () => c.tools.getAll(presetKey),
          get: (name) => c.tools.get(name, presetKey),
        }
      },
    })

    const names = scoped.getAll().map((tool) => tool.name)
    assert.deepEqual(sorted(names), [WATCH_TOOL.finish], 'preset root exposes only watch_finish for this harness: ' + json(names))
    const resolved = scoped.get(WATCH_TOOL.finish)
    assert.equal(resolved, local, 'same-scope/local watch_finish definition shadows the global decoy')
    assert.notEqual(resolved, decoy, 'global decoy is not exposed')
    assert.equal(scoped.get('write'), undefined, 'global write is hidden by the root')
    assert.equal(scoped.get('mcp__watch-fixture__send_item'), undefined, 'global MCP send is hidden by the root')

    const returned = await resolved.execute({ status: 'none', coverage: ['slack:fixture'] }, { callId: 'call-shadow', signal: new AbortController().signal })
    assert.equal(returned.marker, 'preset-local', 'calling the resolved watch_finish runs the local definition')
    assert.equal(calls.some((call) => call.marker === 'global-decoy'), false, 'global decoy never executes')
    assert.equal(calls.filter((call) => call.marker === 'preset-local').length, 1, 'local definition executed once')
  } finally {
    await presetScope.dispose()
    await ctx.fiber.dispose()
  }
})