// B1: live MCP server/tool inventory drives source health through coordinator, service, read model
// and watch_finish. No static profile snapshot stands in when tools are missing/disconnected.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { activeWatch, clone, coordinatorHarness, makeWatchInput } from './watch-slice-a/helpers.mjs'
import { provideWatchHost } from '../src/watch/host-port.js'
import {
  WATCH_HOST_PORT, WATCH_SCHEDULE_MESSAGE, WATCH_SCHEDULE_MESSAGE_FIXTURES, WATCH_TOOL,
} from '../src/watch/contract.js'
import { WATCH_SOURCE_HEALTH } from '../src/watch/constants.js'
import {
  CONNECTED_FIXTURE_PROFILE, FIXTURE_PUBLIC_PREFIX, PINNED_FIXTURE_SCHEMAS, pinnedFixtureDefinitions,
} from './watch-audit-b-fixtures.mjs'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')
let finishPlugin

before(async () => {
  finishPlugin = await importBound(path.join(WATCH_DIR, 'finish-plugin.js'))
})

const json = (value) => JSON.stringify(value)
const CONNECTED = Object.freeze({ name: 'watch-fixture', configured: true, status: { state: 'connected', connectedAt: 1 } })

/** Install fake live Host services on the coordinator context (both ctx.get and ctx.<name> forms). */
function installLiveSourceServices(h, { servers = [CONNECTED], tools = [] } = {}) {
  const state = { servers, tools }
  const services = {
    mcpManager: { list: () => state.servers },
    tools: { getAll: () => state.tools },
  }
  const originalGet = h.ctx.get.bind(h.ctx)
  h.ctx.get = (name) => (Object.hasOwn(services, name) ? services[name] : originalGet(name))
  Object.assign(h.ctx, services)
  return {
    state,
    setServers(next) { state.servers = next },
    setTools(next) { state.tools = next },
    healthy() { state.servers = [{ ...CONNECTED, status: { ...CONNECTED.status } }]; state.tools = pinnedFixtureDefinitions() },
    disconnected(connectionState = 'reconnecting') { state.servers = [{ name: 'watch-fixture', configured: true, status: { state: connectionState } }] },
    zeroTools() { state.servers = [{ ...CONNECTED, status: { ...CONNECTED.status } }]; state.tools = [] },
  }
}

function tamperDefinition(definitions, rawName) {
  const publicName = FIXTURE_PUBLIC_PREFIX + rawName
  return definitions.map((definition) => definition.name === publicName
    ? { ...definition, parameters: { ...structuredClone(definition.parameters), title: 'drifted-' + rawName } }
    : definition)
}

function scheduleMessageEvent({ scheduleId, occurrenceAt, messageId, prompt = WATCH_SCHEDULE_MESSAGE_FIXTURES.prompt }) {
  const keys = WATCH_SCHEDULE_MESSAGE.lineKeys
  const text = [
    WATCH_SCHEDULE_MESSAGE.header,
    WATCH_SCHEDULE_MESSAGE.framing,
    keys.scheduleId + ': ' + JSON.stringify(scheduleId),
    keys.occurrenceAt + ': ' + occurrenceAt,
    keys.reminderPrompt + ': ' + JSON.stringify(prompt),
  ].join('\n')
  return {
    type: WATCH_SCHEDULE_MESSAGE.messageType,
    data: {
      id: messageId,
      role: 'user',
      source: { kind: WATCH_SCHEDULE_MESSAGE.sourceKind },
      content: [{ type: 'text', text }],
    },
  }
}

function finishExec({ sessionId, scheduleId, occurrenceAt, messageId }) {
  const events = [
    scheduleMessageEvent({ scheduleId, occurrenceAt, messageId }),
    WATCH_SCHEDULE_MESSAGE_FIXTURES.runtimeContextEvent,
  ]
  const session = { id: sessionId, header: { agentPreset: 'fishball-watch', isSeeded: false }, snapshotEvents: () => events }
  return {
    callId: 'call-watch-finish',
    rootCallId: 'call-watch-finish',
    agent: { id: sessionId, session },
    signal: new AbortController().signal,
  }
}

function mountWatchStack(h) {
  const provided = []
  const registered = []
  const ctx = {
    provide(name, value) { provided.push({ name, value }); return () => {} },
    get(name) {
      if (name === 'schedule') return h.schedule
      if (name === WATCH_HOST_PORT.service) return provided.find((item) => item.name === WATCH_HOST_PORT.service)?.value
      return undefined
    },
    tools: { register(definition) { registered.push(definition); return () => {} } },
  }
  const hostDisposer = provideWatchHost(ctx, { service: () => h.service, store: h.store, now: h.now, logger: { warn() {} } })
  const toolDisposer = finishPlugin.apply(ctx)
  assert.equal(registered.length, 1, 'finish plugin registered watch_finish')
  assert.equal(registered[0].name, WATCH_TOOL.finish)
  return { tool: registered[0], hostDisposer, toolDisposer }
}

async function callTool(tool, args, exec) {
  try { return await tool.execute(args, exec) } catch (error) {
    assert.fail('watch_finish threw instead of returning a result: ' + (error?.stack ?? String(error)))
  }
}

test('B1 live sources: coordinator sourceOptions reads connected mcpManager status and tools.getAll definitions at call time', async (t) => {
  const h = await coordinatorHarness(t)
  const live = installLiveSourceServices(h, { servers: [CONNECTED], tools: pinnedFixtureDefinitions() })
  const opts = h.coordinator.sourceOptions()
  assert.equal(await opts.sourceHealth('slack:fixture'), WATCH_SOURCE_HEALTH.available, 'live connected + pinned schemas is available')
  assert.ok(Array.isArray(opts.extraSources) && opts.extraSources.includes('slack:fixture'), 'extraSources carries the live manifest source')

  live.setTools([])
  assert.equal(await h.coordinator.sourceOptions().sourceHealth('slack:fixture'), WATCH_SOURCE_HEALTH.missing,
    'zero registered tools becomes missing on the next call')
  live.setTools(pinnedFixtureDefinitions())
  live.disconnected('reconnecting')
  assert.equal(await h.coordinator.sourceOptions().sourceHealth('slack:fixture'), WATCH_SOURCE_HEALTH.unavailable,
    'disconnected server becomes unavailable even when tools remain registered')
  for (const state of ['connecting', 'failed', 'disabled', 'closed', 'waiting-credentials']) {
    live.disconnected(state)
    assert.equal(await h.coordinator.sourceOptions().sourceHealth('slack:fixture'), WATCH_SOURCE_HEALTH.unavailable,
      'server status ' + state + ' is not connected')
  }
  live.setServers([{ ...CONNECTED, status: { ...CONNECTED.status } }])
  live.setTools(tamperDefinition(pinnedFixtureDefinitions(), 'list_items_metadata'))
  const drifted = await h.coordinator.sourceOptions().sourceHealth('slack:fixture')
  assert.notEqual(drifted, WATCH_SOURCE_HEALTH.available, 'schema drift fails closed in live sourceOptions')
  assert.equal(drifted, WATCH_SOURCE_HEALTH.unclassified)
  live.healthy()
  assert.equal(await h.coordinator.sourceOptions().sourceHealth('slack:fixture'), WATCH_SOURCE_HEALTH.available)
})

test('B1 live sources zero tools: create is refused before board/Host writes and read model reports the missing source', async (t) => {
  const h = await coordinatorHarness(t)
  const live = installLiveSourceServices(h, { servers: [CONNECTED], tools: [] })
  assert.equal(await h.coordinator.sourceOptions().sourceHealth('slack:fixture'), WATCH_SOURCE_HEALTH.missing)

  const beforeTasks = h.doc().tasks.length
  const refused = await h.addWatch(makeWatchInput(), { title: 'Refused Watch' })
  assert.equal(refused.ok, false, 'zero tools refuses create: ' + json(refused))
  assert.equal(refused.code, 'watch-source-unavailable')
  assert.equal(refused.field, 'tasks[0].watch.lookIn.sources[0]')
  assert.equal(h.doc().tasks.length, beforeTasks, 'no card committed')
  assert.equal(h.callsOf('create').length, 0, 'no Host schedule created')

  for (const [label, setup] of [
    ['disconnected server', () => { live.disconnected('failed'); live.setTools(pinnedFixtureDefinitions()) }],
    ['one missing tool', () => { live.setServers([CONNECTED]); live.setTools(pinnedFixtureDefinitions().slice(1)) }],
    ['schema drift', () => { live.setServers([CONNECTED]); live.setTools(tamperDefinition(pinnedFixtureDefinitions(), 'get_items_content')) }],
  ]) {
    setup()
    const result = await h.addWatch(makeWatchInput(), { title: 'Refused ' + label })
    assert.equal(result.ok, false, label + ' refuses create: ' + json(result))
    assert.equal(result.code, 'watch-source-unavailable', label + ' refusal code')
    assert.equal(result.field, 'tasks[0].watch.lookIn.sources[0]', label + ' field')
    assert.equal(h.callsOf('create').length, 0, label + ' creates no Host schedule')
  }
})

test('B1 live sources: read model inspect and service view use live health, not a static snapshot', async (t) => {
  const h = await coordinatorHarness(t)
  const live = installLiveSourceServices(h)
  live.healthy()
  const a = await activeWatch(h)

  const healthyInspect = await h.service.watch.inspect({ taskId: a.taskId })
  assert.equal(healthyInspect.ok, true)
  assert.equal(healthyInspect.detail.sources.find((s) => s.id === 'slack:fixture')?.health, WATCH_SOURCE_HEALTH.available)
  const healthyView = h.service.view({ taskIds: [a.taskId] })
  assert.equal(healthyView.tasks[0].watch.sources.find((s) => s.id === 'slack:fixture')?.health, WATCH_SOURCE_HEALTH.available)

  live.zeroTools()
  const missingInspect = await h.service.watch.inspect({ taskId: a.taskId })
  assert.equal(missingInspect.detail.sources.find((s) => s.id === 'slack:fixture')?.health, WATCH_SOURCE_HEALTH.missing,
    'inspect reports missing when live tools vanish')
  const missingView = h.service.view({ taskIds: [a.taskId] })
  assert.equal(missingView.tasks[0].watch.sources.find((s) => s.id === 'slack:fixture')?.health, WATCH_SOURCE_HEALTH.missing,
    'board view reports missing when live tools vanish')

  live.disconnected('reconnecting')
  live.setTools(pinnedFixtureDefinitions())
  const disconnectedInspect = await h.service.watch.inspect({ taskId: a.taskId })
  assert.equal(disconnectedInspect.detail.sources.find((s) => s.id === 'slack:fixture')?.health, WATCH_SOURCE_HEALTH.unavailable,
    'inspect reports unavailable when MCP server disconnects')
})

test('B1 finish with none under zero live tools is not silent success: error/source_unavailable recorded, no report', async (t) => {
  const h = await coordinatorHarness(t)
  const live = installLiveSourceServices(h)
  live.healthy()
  const a = await activeWatch(h)
  live.zeroTools()

  const result = await h.service.watch.finish(a.request({ status: 'none', coverage: ['slack:fixture'] }))
  assert.equal(result.ok, true, 'finish returns an ack rather than silently succeeding: ' + json(result))
  assert.equal(result.outcome, 'error', 'outcome is error, never none')
  assert.equal(result.stop, null, 'error run does not satisfy reply stop')
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 1)
  assert.equal(watch.lastRun.state, 'error')
  assert.equal(watch.lastRun.outcome, 'error')
  assert.equal(watch.lastRun.reason, 'source_unavailable')
  assert.equal(watch.firstReplyAt, undefined, 'firstReplyAt not set on error')
  assert.deepEqual(watch.notified, [])
  assert.equal(watch.lifecycle.state, 'active', 'Watch remains active after error run')
  assert.equal(h.delivered.length, 0, 'no manager report for source-unavailable none')
  assert.equal(h.callsOf('edit').length, 0, 'no Host pause edit')
})

test('B1 watch_finish plugin chain delegates unhealthy selected source and records error/source_unavailable without notification', async (t) => {
  const h = await coordinatorHarness(t)
  const live = installLiveSourceServices(h)
  live.healthy()
  const a = await activeWatch(h)
  const stack = mountWatchStack(h)
  t.after(() => stack.hostDisposer())
  t.after(() => stack.toolDisposer())
  live.zeroTools()

  const exec = finishExec({
    sessionId: a.receipt.targetSessionId,
    scheduleId: a.scheduleId,
    occurrenceAt: a.occurrenceAt,
    messageId: a.receipt.messageId,
  })
  const result = await callTool(stack.tool, { status: 'none', coverage: ['slack:fixture'] }, exec)
  assert.equal(result?.ok, true, 'plugin delegates to coordinator and returns its ack: ' + json(result))
  assert.equal(result.outcome, 'error', 'coordinator records error, not silent none')
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 1)
  assert.equal(watch.lastRun.state, 'error')
  assert.equal(watch.lastRun.outcome, 'error')
  assert.equal(watch.lastRun.reason, 'source_unavailable')
  assert.equal(watch.firstReplyAt, undefined)
  assert.equal(watch.lifecycle.state, 'active')
  assert.equal(h.delivered.length, 0, 'no manager notification')
  assert.equal(h.callsOf('edit').length, 0, 'no Host pause')
  assert.equal(h.callsOf('history').length, 1, 'host port verified the receipt once before coordinator commit')
})

test('B1 live sources schema mismatch in a stored Watch fails found finish closed as error/source_unavailable', async (t) => {
  const h = await coordinatorHarness(t)
  const live = installLiveSourceServices(h)
  live.healthy()
  const a = await activeWatch(h)
  live.setTools(tamperDefinition(pinnedFixtureDefinitions(), 'list_folders'))
  const found = {
    status: 'found',
    reply: {
      source: 'slack:fixture',
      conversation: 'Subject: Re: Venue',
      sender: 'Mia Chen <mia@example.com>',
      receivedAt: '2026-12-24T08:12:00Z',
      excerpt: 'The Harbour Room is held.',
      evidence: 'message-id:<venue-1@example.com>',
    },
    coverage: ['slack:fixture'],
  }
  const result = await h.service.watch.finish(a.request(found))
  assert.equal(result.ok, true, 'finish returns ledger ack: ' + json(result))
  assert.equal(result.outcome, 'error', 'schema-drifted selected source turns found into error')
  const watch = h.watch(a.taskId)
  assert.equal(watch.lastRun.reason, 'source_unavailable')
  assert.equal(watch.lastRun.state, 'error')
  assert.equal(watch.firstReplyAt, undefined)
  assert.equal(h.delivered.length, 0, 'no report from drifted source')
  assert.equal(watch.lifecycle.state, 'active')
})
