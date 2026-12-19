// Cross-slice integration tests for the Watch redesign (slices A/B/C wired together).
// Expectations come from docs/design/watch-redesign/{README,HOST-SPIKE,CONTRACT}.md and the
// shared contract modules; these tests use only fast in-memory fakes (no credentials, lab or network).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, NOW, SCHEDULED_AT } from './watch-slice-a/helpers.mjs'
import { registerWatchRoutes } from '../src/watch-routes.js'
import { provideWatchHost } from '../src/watch/host-port.js'
import {
  WATCH_FINISH_CONTRACT, WATCH_FINISH_REFUSAL, WATCH_HOST_PORT, WATCH_READ_MODEL_SHAPE, WATCH_ROUTE,
  WATCH_SCHEDULE_MESSAGE, WATCH_SCHEDULE_MESSAGE_FIXTURES, WATCH_TOOL,
} from '../src/watch/contract.js'
import { GMAIL_IMAP_MANIFEST, WATCH_SOURCE_MANIFESTS, validateFinishResultSources } from '../src/watch/sources/index.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const TASKBOARD_DIR = path.join(ROOT, 'amenities', 'taskboard')
const WATCH_DIR = path.join(TASKBOARD_DIR, 'src', 'watch')
const CORE_PATCH = path.join(ROOT, 'dsh-fishball', 'packages', 'core', 'cordis.patch.yml')
const PACKAGE_JSON = path.join(TASKBOARD_DIR, 'package.json')
const TASKBOARD_DOC = path.join(ROOT, 'dsh-fishball', 'docs', 'plugins', 'fishball-taskboard.md')

let finishPlugin

before(async () => {
  finishPlugin = await importBound(path.join(WATCH_DIR, 'finish-plugin.js'))
})

const json = (value) => JSON.stringify(value)
const DELIVERED_AT = '2026-12-24T20:00:05.000Z'

/** C owner routes mounted over a fake connection.fetch.register; call() posts JSON like the browser. */
function mountRoutes(service) {
  const entries = new Map()
  const ctx = {
    connection: {
      fetch: {
        register(entry) {
          entries.set(entry.path, entry)
          return async () => { entries.delete(entry.path) }
        },
      },
    },
  }
  const dispose = registerWatchRoutes(ctx, { service })
  return {
    entries,
    dispose,
    async call(routePath, body) {
      const entry = entries.get(routePath)
      assert.ok(entry, 'route registered: ' + routePath)
      assert.deepEqual(entry.methods, ['POST'], routePath + ': POST only')
      const request = new Request('http://localhost' + routePath, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const response = await entry.fetch(request)
      assert.equal(response.headers.get('content-type'), 'application/json', routePath + ': JSON content-type')
      assert.equal(response.headers.get('cache-control'), 'no-store', routePath + ': no-store cache-control')
      return { response, body: await response.json() }
    },
  }
}

/** Proxy around A's real service.watch recording each port delegation while still executing A's methods. */
function spyWatchService(service) {
  const calls = []
  const inspects = []
  const watch = {}
  for (const method of Object.values(WATCH_HOST_PORT.methods)) {
    watch[method] = async (...args) => {
      calls.push({ method, args: clone(args) })
      const result = await service.watch[method](...args)
      if (method === WATCH_HOST_PORT.methods.inspect) inspects.push(clone(result))
      return result
    }
  }
  return { service: { watch }, calls, inspects, methods: () => calls.map((call) => call.method) }
}

/** Host scope provides fishballWatch; the preset-scoped finish plugin registers watch_finish on the same fake ctx. */
function mountWatchStack(h, { service = () => h.service, schedule = h.schedule } = {}) {
  const provided = []
  const registered = []
  const ctx = {
    provide(name, value) {
      provided.push({ name, value })
      return () => {}
    },
    get(name) {
      if (name === 'schedule') return schedule
      if (name === WATCH_HOST_PORT.service) return provided.find((item) => item.name === WATCH_HOST_PORT.service)?.value
      return undefined
    },
    tools: {
      register(definition) {
        registered.push(definition)
        return () => {}
      },
    },
  }
  const hostDisposer = provideWatchHost(ctx, { service, store: h.store, now: h.now, logger: { warn() {} } })
  assert.equal(typeof hostDisposer, 'function', 'provideWatchHost returns a disposer')
  assert.equal(provided.length, 1, 'ctx.provide is called once')
  assert.equal(provided[0].name, WATCH_HOST_PORT.service)
  const port = provided[0].value
  for (const method of Object.values(WATCH_HOST_PORT.methods)) assert.equal(typeof port[method], 'function', 'port implements ' + method)
  const toolDisposer = finishPlugin.apply(ctx)
  assert.equal(typeof toolDisposer, 'function', 'finish plugin apply returns a disposer')
  assert.equal(registered.length, 1, 'finish plugin registers exactly one tool')
  const tool = registered[0]
  assert.equal(tool.name, WATCH_TOOL.finish)
  return { ctx, port, tool, hostDisposer, toolDisposer }
}

/** DSH 0.3.0-rc.2 host-rendered reminder text lines (same format as WATCH_SCHEDULE_MESSAGE_FIXTURES). */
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

function finishExec({ sessionId, scheduleId, occurrenceAt, messageId, prompt, signal }) {
  // A fresh Watch session also carries DSH's standard runtime-context snapshot user/message after the schedule message.
  const events = [
    scheduleMessageEvent({ scheduleId, occurrenceAt, messageId, prompt }),
    WATCH_SCHEDULE_MESSAGE_FIXTURES.runtimeContextEvent,
  ]
  const session = {
    id: sessionId,
    header: { agentPreset: 'fishball-watch', isSeeded: false },
    snapshotEvents: () => events,
  }
  return {
    callId: 'call-watch-finish',
    rootCallId: 'call-watch-finish',
    agent: { id: sessionId, session },
    signal: signal ?? new AbortController().signal,
  }
}

/** Matching Host schedule.history receipt plus exec for the active Watch card's delivered occurrence. */
function prepareDelivery(h, taskId, { occurrenceAt = SCHEDULED_AT, messageId = 'msg-watch-int', sessionId = 'session-watch-int' } = {}) {
  const task = h.task(taskId)
  const scheduleId = task.watch.hostSchedule.scheduleId
  const receipt = { scheduledAt: occurrenceAt, deliveredAt: DELIVERED_AT, messageId, targetSessionId: sessionId }
  h.setHistory({ records: [receipt] })
  const exec = finishExec({ sessionId, scheduleId, occurrenceAt, messageId, prompt: WATCH_SCHEDULE_MESSAGE_FIXTURES.prompt })
  return { task, watch: task.watch, scheduleId, occurrenceAt, messageId, sessionId, receipt, exec }
}

async function callTool(tool, args, exec) {
  try {
    return await tool.execute(args, exec)
  } catch (error) {
    assert.fail('watch_finish threw instead of returning a result: ' + (error?.stack ?? String(error)))
  }
}

function foundWithCoverage(overrides = {}, coverage = ['gmail:personal']) {
  return { ...foundResult(overrides), coverage: [...coverage] }
}

function spoofedFoundArgs(prefix = 'spoofed-model-id') {
  const args = foundWithCoverage()
  for (const key of WATCH_FINISH_CONTRACT.ignoredArgumentKeys) args[key] = prefix + '-' + key
  return args
}

function assertRefusal(result, code, label) {
  assert.ok(result && typeof result === 'object', label + ': expected refusal object, got ' + json(result))
  assert.equal(result.ok, false, label + ': refusal ok must be false: ' + json(result))
  assert.equal(result.code, code, label + ': unexpected code: ' + json(result))
}

function assertSilentScheduleEdit(args, { id, active, expectedUpdatedAt }, label) {
  assert.equal(args.length, 1, label + ': schedule.edit takes only the request, never actorSessionId')
  assert.equal(Object.hasOwn(args[0], 'actorSessionId'), false, label + ': no actorSessionId property')
  assert.equal(args[0].id, id, label + ': schedule id')
  assert.equal(args[0].action, 'update', label + ': update action')
  assert.deepEqual(args[0].patch, { active }, label + ': active patch')
  assert.equal(args[0].expectedUpdatedAt, expectedUpdatedAt, label + ': pinned revision')
}

// ---------------------------------------------------------------------------
// 1) Slice C routes over the real slice A service owner methods
// ---------------------------------------------------------------------------

test('integration routes: pause/resume reach A service owner methods, edit Host schedule silently, and move lifecycle', async (t) => {
  const h = await coordinatorHarness(t)
  const added = await h.addWatch(makeWatchInput(), { title: 'Reply from Mia about the venue' })
  assert.equal(added.ok, true, 'precondition add Watch: ' + json(added))
  const taskId = added.created[0].id
  const scheduleId = h.task(taskId).watch.hostSchedule.scheduleId

  const ownerCalls = []
  const bound = {
    ...h.service,
    watchPause: (...args) => { ownerCalls.push(['pause', clone(args)]); return h.service.watchPause(...args) },
    watchResume: (...args) => { ownerCalls.push(['resume', clone(args)]); return h.service.watchResume(...args) },
  }
  const live = mountRoutes(() => bound)
  t.after(() => live.dispose())

  const initialRevision = h.doc().revision
  const paused = await live.call(WATCH_ROUTE.pause, { taskId, expectedVersion: h.task(taskId).version })
  assert.equal(paused.response.status, 200, 'pause HTTP status: ' + json(paused.body))
  assert.equal(paused.body.ok, true, 'pause body: ' + json(paused.body))
  assert.equal(typeof paused.body.revision, 'number')
  assert.ok(paused.body.revision > initialRevision, 'pause committed a new revision')
  assert.equal(paused.body.task?.id, taskId)
  assert.equal(paused.body.task?.watch?.statusChip, 'paused', 'route returns the read-model task with paused chip')
  assert.deepEqual(ownerCalls.map(([name]) => name), ['pause'], 'route reached A service.watchPause exactly once')
  assert.deepEqual(ownerCalls[0][1][0], { taskId, expectedVersion: h.task(taskId).version })
  assert.deepEqual(h.watch(taskId).lifecycle, { state: 'paused', reason: 'owner', changedAt: NOW })
  assert.equal(h.records.get(scheduleId).status, 'paused')
  let edits = h.callsOf('edit')
  assert.equal(edits.length, 1, 'pause made one Host schedule edit')
  assertSilentScheduleEdit(edits[0], { id: scheduleId, active: false, expectedUpdatedAt: 'u1' }, 'pause edit')

  const resumed = await live.call(WATCH_ROUTE.resume, { taskId, expectedVersion: h.task(taskId).version })
  assert.equal(resumed.response.status, 200, 'resume HTTP status: ' + json(resumed.body))
  assert.equal(resumed.body.ok, true, 'resume body: ' + json(resumed.body))
  assert.equal(resumed.body.task?.id, taskId)
  assert.equal(resumed.body.task?.watch?.statusChip, 'active', 'route returns the read-model task with active chip')
  assert.deepEqual(ownerCalls.map(([name]) => name), ['pause', 'resume'], 'resume reached A service.watchResume')
  assert.deepEqual(ownerCalls[1][1][0], { taskId, expectedVersion: h.task(taskId).version })
  assert.deepEqual(h.watch(taskId).lifecycle, { state: 'active', reason: 'owner', changedAt: NOW })
  assert.equal(h.records.get(scheduleId).status, 'active')
  edits = h.callsOf('edit')
  assert.equal(edits.length, 2, 'resume made one more Host schedule edit')
  assertSilentScheduleEdit(edits[1], { id: scheduleId, active: true, expectedUpdatedAt: 'u2' }, 'resume edit')

  const creates = h.callsOf('create')
  assert.equal(creates.length, 1, 'Watch creation created one Host schedule')
  assert.equal(creates[0].length, 1, 'schedule.create omits actorSessionId')
  assert.equal(Object.hasOwn(creates[0][0], 'actorSessionId'), false)
})

test('integration routes: stopped Watch resume is 409 watch-stop-met; unbound service and missing owner method are 503', async (t) => {
  {
    const routes = mountRoutes(() => undefined)
    t.after(() => routes.dispose())
    for (const routePath of [WATCH_ROUTE.pause, WATCH_ROUTE.resume]) {
      const { response, body } = await routes.call(routePath, { taskId: 't_1', expectedVersion: 1 })
      assert.equal(response.status, 503, routePath + ' unbound status')
      assert.deepEqual(body, { ok: false, code: 'board-unavailable' }, routePath + ' unbound envelope')
    }
  }
  {
    const routes = mountRoutes(() => ({}))
    t.after(() => routes.dispose())
    const { response, body } = await routes.call(WATCH_ROUTE.pause, { taskId: 't_1', expectedVersion: 1 })
    assert.equal(response.status, 503, 'missing owner method status')
    assert.deepEqual(body, { ok: false, code: 'watch-unavailable' }, 'bound service without owner methods')
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    const ack = await h.service.watch.finish(a.request(foundWithCoverage()))
    assert.equal(ack.ok, true, 'precondition found finish: ' + json(ack))
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
    h.clearCalls()
    const routes = mountRoutes(() => h.service)
    t.after(() => routes.dispose())
    const { response, body } = await routes.call(WATCH_ROUTE.resume, { taskId: a.taskId, expectedVersion: h.task(a.taskId).version })
    assert.equal(response.status, 409, 'resume on stopped Watch status: ' + json(body))
    assert.deepEqual(body, { ok: false, code: 'watch-stop-met', field: 'id', reason: 'reply_received' }, 'met stop refusal envelope')
    assert.equal(h.callsOf('edit').length, 0, 'refused resume never edits the Host schedule')
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW }, 'refused resume leaves lifecycle unchanged')
    assert.equal(h.delivered.length, 1, 'refused resume notifies nobody')
  }
})

test('integration service: service.watch finish/inspect/reconcile exist and inspect returns the C read-model detail shape', async (t) => {
  const h = await coordinatorHarness(t)
  for (const method of Object.values(WATCH_HOST_PORT.methods)) {
    assert.equal(typeof h.service.watch[method], 'function', 'service.watch.' + method + ' exists')
  }
  const out = await h.addWatch(makeWatchInput({
    stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } },
  }), { title: 'Reply from Mia', note: 'Check the forwarded thread too.' })
  assert.equal(out.ok, true, 'precondition add Watch: ' + json(out))
  const taskId = out.created[0].id
  const task = h.task(taskId)
  const inspected = await h.service.watch.inspect({ scheduleId: task.watch.hostSchedule.scheduleId })
  assert.equal(inspected.ok, true, 'inspect ok: ' + json(inspected))
  const detail = inspected.detail
  assert.ok(detail, 'inspect found the detail')
  for (const field of WATCH_READ_MODEL_SHAPE.detail) assert.ok(Object.hasOwn(detail, field), 'detail exposes ' + field)
  assert.equal(detail.model, 'scheduled')
  assert.equal(detail.watchId, task.watch.id)
  assert.equal(detail.statusChip, 'active')
  assert.equal(detail.statusReason, 'created')
  assert.deepEqual(detail.cadence, {
    label: 'Every hour', everyMinutes: 60, window: { start: '09:00', end: '21:00' },
    timeZone: 'Pacific/Auckland', nextCheckAt: Date.parse(SCHEDULED_AT),
  })
  assert.equal(detail.lastCheck, null)
  assert.deepEqual(detail.instructions, {
    waitFor: 'A reply from Mia about the venue',
    lookIn: { sources: ['gmail:personal'], guidance: 'Search mail by Mia Chen and by venue/offsite topics' },
    replyCriteria: 'A message from Mia or someone replying on her behalf',
    note: 'Check the forwarded thread too.',
  })
  assert.deepEqual(detail.stopRules, [
    { kind: 'reply_received', detail: 'A reply is received', met: false },
    { kind: 'date_reached', detail: '2026-12-31', met: false },
  ])
  assert.deepEqual(detail.sources, [
    { id: 'gmail:personal', kind: 'gmail', label: 'Gmail (personal)', health: 'available', selected: true },
  ])
  assert.deepEqual(detail.recentChecks, [])
  assert.equal(detail.legacy, null)

  const byTask = await h.service.watch.inspect({ taskId })
  assert.deepEqual(byTask, inspected, 'inspect by taskId resolves the same detail')
  const reconciled = await h.service.watch.reconcile()
  assert.equal(reconciled.ok, true, 'reconcile runs: ' + json(reconciled))
  assert.equal(reconciled.checked, 1)
})

// ---------------------------------------------------------------------------
// 2) Real coordinator + B Host port + finish plugin + fake DSH services
// ---------------------------------------------------------------------------

test('integration finish: watch_finish found reply commits run, sets firstReplyAt, notifies once, pauses silently and returns ack', async (t) => {
  const h = await coordinatorHarness(t)
  const added = await h.addWatch(makeWatchInput(), { title: 'Reply from Mia about the venue' })
  assert.equal(added.ok, true, 'precondition add Watch: ' + json(added))
  const taskId = added.created[0].id
  const delivery = prepareDelivery(h, taskId)
  const spy = spyWatchService(h.service)
  const stack = mountWatchStack(h, { service: () => spy.service })
  t.after(() => stack.hostDisposer())
  t.after(() => stack.toolDisposer())

  const spoofedArgs = spoofedFoundArgs('spoofed-model-value')
  const ack = await callTool(stack.tool, spoofedArgs, delivery.exec)
  assert.equal(ack?.ok, true, 'found finish ack: ' + json(ack))
  assert.equal(ack.outcome, 'found')
  assert.equal(ack.watchId, delivery.watch.id, 'real watch id, never spoofed')
  assert.equal(ack.taskId, taskId)
  assert.notEqual(ack.runId, 'spoofed-model-value-runId')
  assert.match(ack.runId, /^wr_/)
  assert.deepEqual(ack.identity, {
    scheduleId: delivery.scheduleId, occurrenceAt: delivery.occurrenceAt,
    key: JSON.stringify([delivery.scheduleId, delivery.occurrenceAt]),
  })
  assert.deepEqual(ack.stop, { state: 'stopped', reason: 'reply_received' })

  assert.deepEqual(spy.methods(), ['inspect', 'finish'], 'plugin inspected selected sources through port then finished')
  assert.equal(h.callsOf('history').length, 1, 'host port verified the schedule receipt once and passed records to coordinator')
  assert.deepEqual(spy.calls[0].args, [{ scheduleId: delivery.scheduleId }], 'inspect asked by host schedule id')
  const inspectedDetail = spy.inspects[0]?.detail
  assert.equal(inspectedDetail?.watchId, delivery.watch.id, 'plugin source validation used real A detail')
  assert.deepEqual(inspectedDetail?.sources, [
    { id: 'gmail:personal', kind: 'gmail', label: 'Gmail (personal)', health: 'available', selected: true },
  ], 'plugin carried selected gmail:personal source health from A read model')

  const stored = h.watch(taskId)
  assert.deepEqual(stored.lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
  assert.equal(stored.firstReplyAt, NOW)
  assert.equal(stored.runs.length, 1)
  assert.equal(stored.runs[0].runId, ack.runId)
  assert.equal(stored.runs[0].sessionId, delivery.sessionId)
  assert.equal(stored.runs[0].state, 'succeeded')
  assert.equal(stored.runs[0].outcome, 'found')
  assert.equal(stored.runs[0].reply.source, 'gmail:personal')
  assert.equal(stored.runs[0].reply.conversation, foundWithCoverage().reply.conversation)
  assert.equal(stored.runs[0].reply.excerpt, foundWithCoverage().reply.excerpt)
  assert.deepEqual(stored.lastRun, stored.runs[0])
  assert.equal(stored.notified.length, 1)
  assert.equal(stored.notified[0].runId, ack.runId)
  assert.deepEqual(stored.pending, {})
  assert.equal(stored.hostSchedule.scheduleId, delivery.scheduleId)
  const serialized = json({ ack, stored })
  assert.equal(serialized.includes('spoofed-model-value'), false, 'spoofed identity arguments never reach the commit or ack')

  assert.equal(h.delivered.length, 1, 'owning manager notified exactly once')
  const event = h.delivered[0].event
  assert.equal(event.wake, true)
  assert.match(String(event.payloadRef.reportId), /^wn_/)
  for (const part of [
    'Reply from Mia about the venue', 'gmail:personal', 'Subject: Re: Offsite venue options',
    'Mia Chen <mia@example.com>', 'The Harbour Room is available', 'message-id:<venue-1@example.com>',
    'Watch status: stopped', 'reply_received',
  ]) {
    assert.ok(String(event.summary).includes(part), 'report summary includes ' + part + ': ' + event.summary)
  }

  const edits = h.callsOf('edit')
  assert.equal(edits.length, 1, 'found reply self-paused the Host schedule once')
  assertSilentScheduleEdit(edits[0], { id: delivery.scheduleId, active: false, expectedUpdatedAt: 'u1' }, 'self-pause edit')
  assert.equal(h.records.get(delivery.scheduleId).status, 'paused')
})

test('integration finish: duplicate occurrence is refused duplicate and changes nothing further', async (t) => {
  const h = await coordinatorHarness(t)
  const added = await h.addWatch(makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }), { title: 'Still active Watch' })
  assert.equal(added.ok, true, 'precondition add Watch: ' + json(added))
  const taskId = added.created[0].id
  const delivery = prepareDelivery(h, taskId)
  const spy = spyWatchService(h.service)
  const stack = mountWatchStack(h, { service: () => spy.service })
  t.after(() => stack.hostDisposer())
  t.after(() => stack.toolDisposer())

  const first = await callTool(stack.tool, foundWithCoverage(), delivery.exec)
  assert.equal(first?.ok, true, 'first finish ack: ' + json(first))
  assert.equal(first.outcome, 'found')
  assert.equal(first.stop, null, 'non-reply stop condition is not met')
  assert.equal(h.watch(taskId).runs.length, 1)
  assert.equal(h.delivered.length, 1)
  assert.equal(h.callsOf('edit').length, 0)

  const again = await callTool(stack.tool, foundWithCoverage(), delivery.exec)
  assert.equal(again?.ok, false, 'duplicate occurrence refused: ' + json(again))
  assert.equal(again.code, WATCH_FINISH_REFUSAL.duplicate)
  assert.equal(h.watch(taskId).runs.length, 1, 'duplicate adds no run')
  assert.equal(h.watch(taskId).firstReplyAt, NOW, 'firstReplyAt unchanged')
  assert.equal(h.delivered.length, 1, 'duplicate sends no second notification')
  assert.equal(h.callsOf('edit').length, 0, 'duplicate pauses nothing')
  assert.deepEqual(spy.methods(), ['inspect', 'finish', 'inspect', 'finish'], 'second attempt still went through inspect and port.finish')
})

test('integration finish: none with complete coverage is silent (run recorded, no notification, no stop edit)', async (t) => {
  const h = await coordinatorHarness(t)
  const added = await h.addWatch(makeWatchInput(), { title: 'Quiet Watch' })
  assert.equal(added.ok, true, 'precondition add Watch: ' + json(added))
  const taskId = added.created[0].id
  const delivery = prepareDelivery(h, taskId, { messageId: 'msg-none', sessionId: 'session-none' })
  const spy = spyWatchService(h.service)
  const stack = mountWatchStack(h, { service: () => spy.service })
  t.after(() => stack.hostDisposer())
  t.after(() => stack.toolDisposer())

  const ack = await callTool(stack.tool, { status: 'none', coverage: ['gmail:personal'] }, delivery.exec)
  assert.equal(ack?.ok, true, 'none ack: ' + json(ack))
  assert.equal(ack.outcome, 'none')
  assert.equal(ack.stop, null)
  assert.deepEqual(spy.methods(), ['inspect', 'finish'])
  const stored = h.watch(taskId)
  assert.equal(stored.runs.length, 1)
  assert.equal(stored.lastRun.state, 'succeeded')
  assert.equal(stored.lastRun.outcome, 'none')
  assert.equal(stored.lastRun.reason, null)
  assert.equal(stored.firstReplyAt, undefined)
  assert.deepEqual(stored.notified, [])
  assert.deepEqual(stored.pending, {})
  assert.equal(stored.lifecycle.state, 'active')
  assert.equal(h.delivered.length, 0, 'none notifies nobody')
  assert.equal(h.callsOf('edit').length, 0, 'none pauses nothing')
  assert.equal(h.records.get(delivery.scheduleId).status, 'active')
})

test('integration finish: source rules refuse source-not-selected and missing coverage as coverage-incomplete', async (t) => {
  {
    const h = await coordinatorHarness(t)
    const added = await h.addWatch(makeWatchInput(), { title: 'Source boundary Watch' })
    assert.equal(added.ok, true, 'precondition add Watch: ' + json(added))
    const taskId = added.created[0].id
    const delivery = prepareDelivery(h, taskId, { messageId: 'msg-source', sessionId: 'session-source' })
    const spy = spyWatchService(h.service)
    const stack = mountWatchStack(h, { service: () => spy.service })
    t.after(() => stack.hostDisposer())
    t.after(() => stack.toolDisposer())

    const baseFound = foundWithCoverage()
    const unselectedSource = { ...baseFound, reply: { ...baseFound.reply, source: 'slack:workspace' } }
    const refusedFound = await callTool(stack.tool, unselectedSource, delivery.exec)
    assertRefusal(refusedFound, WATCH_FINISH_REFUSAL.sourceNotSelected, 'found from non-selected source')
    assert.equal(refusedFound.field, 'result.reply.source')

    const refusedCoverage = await callTool(stack.tool, { status: 'none', coverage: ['gmail:personal', 'slack:workspace'] }, delivery.exec)
    assertRefusal(refusedCoverage, WATCH_FINISH_REFUSAL.sourceNotSelected, 'none coverage naming unselected source')
    assert.equal(refusedCoverage.field, 'result.coverage')

    assert.equal(spy.methods().filter((method) => method === 'finish').length, 0, 'source refusals never reach port.finish')
    assert.equal(spy.methods().filter((method) => method === 'inspect').length, 2, 'each attempt inspected selected sources first')
    assert.equal(h.watch(taskId).runs.length, 0)
    assert.equal(h.delivered.length, 0)
    assert.equal(h.callsOf('edit').length, 0)
  }
  {
    // Current profile exposes one vetted source manifest; a second configured Gmail manifest exercises
    // B's complete-coverage rule without inventing Slack/calendar tools.
    const workManifest = { ...GMAIL_IMAP_MANIFEST, id: 'gmail:work', account: 'work', label: 'Gmail (work)' }
    const manifests = [...WATCH_SOURCE_MANIFESTS, workManifest]
    const selected = [
      { id: 'gmail:personal', kind: 'gmail', label: 'Gmail (personal)', health: 'available', selected: true },
      { id: 'gmail:work', kind: 'gmail', label: 'Gmail (work)', health: 'available', selected: true },
    ]
    const incomplete = validateFinishResultSources({ status: 'none', coverage: ['gmail:personal'] }, selected, manifests)
    assert.deepEqual(incomplete, { ok: false, code: WATCH_FINISH_REFUSAL.coverageIncomplete, field: 'result.coverage' })
    const complete = validateFinishResultSources({ status: 'none', coverage: ['gmail:personal', 'gmail:work'] }, selected, manifests)
    assert.deepEqual(complete, { ok: true })
  }
  {
    // A coordinator validates coverage against the stored selected sources before running the check.
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    await h.seedDocChange((doc) => ({
      ...doc,
      tasks: doc.tasks.map((task) => task.id === a.taskId
        ? { ...task, watch: { ...task.watch, lookIn: { ...task.watch.lookIn, sources: ['gmail:personal', 'gmail:work'] } } }
        : task),
    }))
    const refused = await h.service.watch.finish(a.request({ status: 'none', coverage: ['gmail:personal'] }))
    assertRefusal(refused, WATCH_FINISH_REFUSAL.coverageIncomplete, 'A finish missing a selected source in coverage')
    assert.equal(refused.field, 'result.coverage')
    assert.equal(h.watch(a.taskId).runs.length, 0, 'incomplete coverage commits no run')
    assert.equal(h.delivered.length, 0)
  }
})

test('integration finish: missing history receipt returns retryable receipt-pending and commits nothing', async (t) => {
  const h = await coordinatorHarness(t)
  const added = await h.addWatch(makeWatchInput(), { title: 'Receipt race Watch' })
  assert.equal(added.ok, true, 'precondition add Watch: ' + json(added))
  const taskId = added.created[0].id
  const delivery = prepareDelivery(h, taskId, { messageId: 'msg-pending', sessionId: 'session-pending' })
  h.setHistory({ records: [] })
  const spy = spyWatchService(h.service)
  const stack = mountWatchStack(h, { service: () => spy.service })
  t.after(() => stack.hostDisposer())
  t.after(() => stack.toolDisposer())

  const pending = await callTool(stack.tool, { status: 'none', coverage: ['gmail:personal'] }, delivery.exec)
  assertRefusal(pending, WATCH_FINISH_REFUSAL.receiptPending, 'missing history receipt')
  assert.equal(pending.retryable, true, 'receipt-pending is retryable')
  assert.deepEqual(spy.methods(), ['inspect'], 'port.finish never delegates without a receipt')
  const historyCalls = h.callsOf('history')
  assert.ok(historyCalls.length >= 2, 'history receipt wait retried at least once: ' + historyCalls.length)
  assert.ok(historyCalls.length <= 20, 'history receipt retries are bounded: ' + historyCalls.length)
  assert.ok(historyCalls.every((args) => args.length === 1 && args[0].id === delivery.scheduleId), 'history asked for this schedule')
  assert.equal(h.watch(taskId).runs.length, 0, 'no run before a matching receipt')
  assert.equal(h.delivered.length, 0)
  assert.equal(h.callsOf('edit').length, 0)
  assert.equal(h.watch(taskId).lifecycle.state, 'active')
})

// ---------------------------------------------------------------------------
// 3) Source wiring: A validation/read model consumes B manifests; B port/plugin enforce health
// ---------------------------------------------------------------------------

test('integration sources: A accepts gmail:personal, refuses slack/calendar, and reports stored unavailable sources', async (t) => {
  const h = await coordinatorHarness(t)
  const accepted = await h.addWatch(makeWatchInput({ lookIn: { sources: ['gmail:personal'], guidance: 'Search mail' } }), { title: 'Accepted Gmail Watch' })
  assert.equal(accepted.ok, true, 'gmail:personal accepted from B gmail-imap manifest: ' + json(accepted))
  const taskId = accepted.created[0].id
  assert.equal(h.callsOf('create').length, 1, 'accepted Watch created one Host schedule')

  for (const source of ['slack:workspace', 'calendar:primary']) {
    const refused = await h.addWatch(makeWatchInput({ lookIn: { sources: [source], guidance: 'Search' } }), { title: 'Unavailable source Watch' })
    assert.equal(refused?.ok, false, source + ' refused: ' + json(refused))
    assert.equal(refused.code, 'watch-source-unavailable', source + ' refusal code')
    assert.equal(refused.field, 'tasks[0].watch.lookIn.sources[0]', source + ' names the selected source field')
    const update = await h.update({ id: taskId, watch: makeWatchInput({ lookIn: { sources: [source], guidance: 'Search' } }) })
    assert.equal(update?.ok, false, source + ' update refused')
    assert.equal(update.code, 'watch-source-unavailable')
    assert.equal(update.field, 'watch.lookIn.sources[0]')
  }
  assert.equal(h.callsOf('create').length, 1, 'refused sources never create Host schedules')
  assert.equal(h.task(taskId).watch.lookIn.sources[0], 'gmail:personal', 'refused updates leave the stored Watch unchanged')

  // Seed a stored v2 Watch selecting unavailable sources directly (e.g. profile changed after creation).
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === taskId
      ? {
        ...task,
        watch: {
          ...task.watch,
          lookIn: { ...task.watch.lookIn, sources: ['gmail:personal', 'slack:workspace', 'calendar:primary'] },
        },
      }
      : task),
  }))
  const inspected = await h.service.watch.inspect({ taskId })
  assert.equal(inspected.ok, true, 'inspect stored Watch: ' + json(inspected))
  const byId = new Map(inspected.detail.sources.map((source) => [source.id, source]))
  assert.deepEqual(byId.get('gmail:personal'), { id: 'gmail:personal', kind: 'gmail', label: 'Gmail (personal)', health: 'available', selected: true })
  assert.equal(byId.get('slack:workspace')?.health, 'unavailable', 'stored Slack selection reports health unavailable')
  assert.equal(byId.get('slack:workspace')?.selected, true)
  assert.equal(byId.get('calendar:primary')?.health, 'unavailable', 'stored calendar selection reports health unavailable')
  assert.equal(byId.get('calendar:primary')?.selected, true)

  // B Host port inspect delegates to A's watch.inspect and carries the same detail/sources.
  const spy = spyWatchService(h.service)
  const stack = mountWatchStack(h, { service: () => spy.service })
  t.after(() => stack.hostDisposer())
  t.after(() => stack.toolDisposer())
  const viaPort = await stack.port.inspect({ taskId })
  assert.deepEqual(viaPort, inspected, 'host port inspect returns A detail with sources')
  assert.deepEqual(spy.calls[0], { method: 'inspect', args: [{ taskId }] }, 'host port delegated inspect to service.watch.inspect')

  // B finish validation and plugin fail closed when a selected source health is unavailable.
  const direct = validateFinishResultSources({ status: 'none', coverage: ['gmail:personal', 'slack:workspace', 'calendar:primary'] }, inspected.detail.sources)
  assert.equal(direct.ok, false, 'validateFinishResultSources rejects unavailable selected health')
  assert.equal(direct.code, 'unavailable')
  assert.equal(direct.field, 'slack:workspace')

  const delivery = prepareDelivery(h, taskId, { messageId: 'msg-health', sessionId: 'session-health' })
  const beforeCalls = spy.calls.length
  const beforeRuns = h.watch(taskId).runs.length
  const outcome = await callTool(stack.tool, {
    status: 'none', coverage: ['gmail:personal', 'slack:workspace', 'calendar:primary'],
  }, delivery.exec)
  assert.equal(outcome?.ok, true, 'unhealthy selected source delegates to coordinator finish: ' + json(outcome))
  assert.equal(outcome.outcome, 'error', 'coordinator records an error outcome, never silent success')
  assert.equal(outcome.stop, null, 'source-unavailable error does not satisfy reply stop')
  const toolCalls = spy.calls.slice(beforeCalls)
  assert.deepEqual(toolCalls.map((call) => call.method), ['inspect', 'finish'], 'plugin inspects then delegates finish for source health')
  const storedAfterHealth = h.watch(taskId)
  assert.equal(storedAfterHealth.runs.length, beforeRuns + 1, 'unhealthy selected source commits one error run')
  assert.equal(storedAfterHealth.lastRun.state, 'error')
  assert.equal(storedAfterHealth.lastRun.outcome, 'error')
  assert.equal(storedAfterHealth.lastRun.reason, 'source_unavailable')
  assert.equal(storedAfterHealth.firstReplyAt, undefined, 'source-unavailable error never sets firstReplyAt')
  assert.equal(storedAfterHealth.lifecycle.state, 'active', 'reply-found stop is not met by an error run')
  assert.equal(h.delivered.length, 0, 'source-unavailable error notifies nobody')
  assert.equal(h.callsOf('edit').length, 0, 'source-unavailable error pauses nothing')
})

// ---------------------------------------------------------------------------
// 4) Packaging and static consistency
// ---------------------------------------------------------------------------

function yamlRow(text, id) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => line.trim() === '- id: ' + id)
  assert.ok(start >= 0, 'YAML row - id: ' + id + ' exists')
  const indent = lines[start].indexOf('-')
  const block = [lines[start]]
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim() !== '' && line.search(/\S/) <= indent) break
    block.push(line)
  }
  return block.join('\n')
}

test('integration static: core preset row, taskboard package exports/files, tool names and WATCH_TOOL constants agree', () => {
  const corePatch = readFileSync(CORE_PATCH, 'utf8')
  const presetRow = yamlRow(corePatch, 'preset-fishball-watch')
  for (const token of [
    'id: fishball-watch',
    'order: 920',
    'fishball-taskboard/watch-tool-root',
    'fishball-taskboard/watch-finish',
  ]) {
    assert.ok(presetRow.includes(token), 'preset-fishball-watch row includes ' + token + ': ' + presetRow)
  }
  assert.equal(presetRow.includes('order: 920'), true, 'Watch preset order is 920')

  const pkg = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8'))
  for (const subpath of ['./watch', './watch-tool-root', './watch-finish']) {
    assert.equal(typeof pkg.exports?.[subpath], 'string', 'package exports ' + subpath)
    const target = path.resolve(TASKBOARD_DIR, pkg.exports[subpath])
    assert.equal(existsSync(target), true, 'export target exists for ' + subpath + ': ' + pkg.exports[subpath])
  }
  assert.ok(Array.isArray(pkg.files), 'package files is an array')
  assert.ok(pkg.files.includes('client.watch.js'), 'package files includes client.watch.js')
  assert.ok(pkg.files.includes('src/'), 'package files includes src/')
  assert.equal(existsSync(path.join(TASKBOARD_DIR, 'client.watch.js')), true, 'client.watch.js exists')

  const expectedTools = Object.freeze({
    pause: 'taskboard_watch_pause',
    resume: 'taskboard_watch_resume',
    convert: 'taskboard_watch_convert',
    finish: 'watch_finish',
  })
  const doc = readFileSync(TASKBOARD_DOC, 'utf8')
  for (const [key, name] of Object.entries(expectedTools)) {
    assert.equal(WATCH_TOOL[key], name, 'WATCH_TOOL.' + key + ' matches the documented tool name')
    assert.ok(doc.includes(name), 'taskboard docs mention ' + name)
  }
})