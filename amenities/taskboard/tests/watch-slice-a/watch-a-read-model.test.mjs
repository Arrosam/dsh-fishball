// Watch slice A read-model builder and service read/view tests.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildWatchSummaryView, buildWatchDetailView } from '../../src/watch/read-model-builder.js'
import { WATCH_READ_MODEL_SHAPE } from '../../src/watch/read-model.js'
import { clone, coordinatorHarness, FIXTURE_MANIFESTS, fixtureLiveToolDefinitions, makeWatchInput, NOW, SCHEDULED_AT } from './helpers.mjs'

const LIVE_SOURCES = () => ({
  manifests: FIXTURE_MANIFESTS,
  connectedMcpServerKeys: ['watch-fixture'],
  absentSourceKinds: ['slack', 'calendar'],
  tools: fixtureLiveToolDefinitions(),
})

const scheduledWatch = (watchOverrides = {}) => ({
  schema: 2,
  schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: 'Pacific/Auckland' },
  waitFor: 'Wait for Mia about the venue',
  lookIn: { sources: ['slack:fixture'], guidance: 'Search by Mia and topic' },
  replyCriteria: 'A message from Mia',
  stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } },
  id: 'w_1',
  lifecycle: { state: 'active', reason: 'created', changedAt: 1 },
  runs: [], notified: [], pending: {},
  hostSchedule: { scheduleId: 'schedule-1' },
  ...clone(watchOverrides),
})
const scheduledTask = (watchOverrides = {}, taskOverrides = {}) => ({
  id: 't_1', kind: 'watching', status: 'watching', title: 'Reply from Mia', note: 'owner note',
  watch: scheduledWatch(watchOverrides), ...taskOverrides,
})
const run = (index, overrides = {}) => ({
  runId: 'wr_' + index, occurrenceAt: 1_000 + index, deliveredAt: 2_000 + index,
  sessionId: 'session-' + index, completedAt: 3_000 + index,
  state: 'succeeded', outcome: 'none', reason: null, ...overrides,
})

test('read-model builder returns null for non-watching tasks and legacy models for old/absent arms', () => {
  const work = { id: 't_w', kind: 'work', status: 'in_progress', title: 'Work' }
  assert.equal(buildWatchSummaryView(work, { now: NOW }), null)
  assert.equal(buildWatchDetailView(work, { now: NOW }), null)
  const bare = { id: 't_l', kind: 'watching', status: 'watching', title: 'Legacy', note: 'n' }
  const summary = buildWatchSummaryView(bare, { now: NOW })
  assert.deepEqual(summary, { model: 'legacy', watchId: null, statusChip: 'legacy', statusReason: null, cadence: null, lastCheck: null, pending: null })
  const detail = buildWatchDetailView(bare, { now: NOW })
  assert.equal(detail.model, 'legacy')
  assert.deepEqual(detail.instructions, { waitFor: '', lookIn: { sources: [], guidance: '' }, replyCriteria: '', note: 'n' })
  assert.deepEqual(detail.stopRules, [])
  assert.deepEqual(detail.sources, [])
  assert.deepEqual(detail.recentChecks, [])
  assert.deepEqual(detail.legacy, { hookTitle: '', hookKind: null, state: 'none', dueAt: null, firedAt: null })
  for (const field of WATCH_READ_MODEL_SHAPE.detail) assert.ok(field in detail, 'detail exposes ' + field)
})

test('read-model builder legacy armed/fired views use the saved arm and hook metadata', () => {
  const doc = { watchHooks: [{ id: 'wh_1', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }] }
  const armedTask = {
    id: 't_l', kind: 'watching', status: 'watching', title: 'Legacy', note: 'n',
    watch: { id: 'wa_1', hookId: 'wh_1', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: 555 },
  }
  const armed = buildWatchDetailView(armedTask, { now: NOW, doc })
  assert.equal(armed.model, 'legacy')
  assert.equal(armed.watchId, 'wa_1')
  assert.equal(armed.statusChip, 'legacy')
  assert.ok(armed.statusReason === null || armed.statusReason === 'armed', 'legacy statusReason is null or arm state')
  assert.equal(armed.cadence, null)
  assert.equal(armed.lastCheck, null)
  assert.deepEqual(armed.legacy, { hookTitle: 'Legacy timer', hookKind: 'timer', state: 'armed', dueAt: 555, firedAt: null })
  const firedTask = { ...armedTask, watch: { id: 'wa_2', hookId: 'wh_missing', title: 'Fired watch', kind: 'poll', state: 'fired', firedAt: 777 } }
  const fired = buildWatchDetailView(firedTask, { now: NOW, doc })
  assert.equal(fired.model, 'legacy')
  assert.equal(fired.legacy.state, 'fired')
  assert.equal(fired.legacy.hookTitle, 'Fired watch')
  assert.equal(fired.legacy.firedAt, 777)
  assert.equal(fired.legacy.dueAt, null)
})

test('read-model builder scheduled summary maps lifecycle chips and live schedule nextCheckAt fallback', () => {
  const task = scheduledTask()
  const live = { id: 'schedule-1', status: 'active', scheduledAt: Date.parse(SCHEDULED_AT), updatedAt: 'u1' }
  const active = buildWatchSummaryView(task, { now: NOW, schedule: live, ...LIVE_SOURCES() })
  assert.deepEqual(active, {
    model: 'scheduled', watchId: 'w_1', statusChip: 'active', statusReason: 'created',
    cadence: { label: 'Every hour', everyMinutes: 60, window: { start: '09:00', end: '21:00' }, timeZone: 'Pacific/Auckland', nextCheckAt: Date.parse(SCHEDULED_AT) },
    lastCheck: null,
    pending: { notifications: [], pause: null, deliveryHeld: false },
  })
  assert.equal(buildWatchSummaryView(task, { now: NOW }).cadence.nextCheckAt, null, 'no live schedule means no next time (never invented)')
  for (const status of ['paused', 'ended']) {
    assert.equal(buildWatchSummaryView(task, { now: NOW, schedule: { ...live, status } }).cadence.nextCheckAt, null, 'host status ' + status)
  }
  for (const [state, chip] of [['starting', 'starting'], ['active', 'active'], ['paused', 'paused'], ['stopped', 'stopped'], ['error', 'error']]) {
    const summary = buildWatchSummaryView(scheduledTask({ lifecycle: { state, reason: 'r_' + state, changedAt: 5 } }), { now: NOW, schedule: live })
    assert.equal(summary.statusChip, chip, 'chip for ' + state)
    assert.equal(summary.statusReason, 'r_' + state)
    if (state !== 'active') assert.equal(summary.cadence.nextCheckAt, null, 'inactive state has no next CheckAt')
  }
})

test('read-model builder scheduled detail includes instructions, stop rules, source health and lastCheck', () => {
  const task = scheduledTask({
    lookIn: { sources: ['slack:fixture', 'slack:workspace'], guidance: 'Search both' },
    lastRun: run(1, { state: 'error', outcome: 'error', reason: 'tool_failure' }),
  })
  const detail = buildWatchDetailView(task, { now: NOW, ...LIVE_SOURCES() })
  assert.deepEqual(detail.instructions, {
    waitFor: 'Wait for Mia about the venue',
    lookIn: { sources: ['slack:fixture', 'slack:workspace'], guidance: 'Search both' },
    replyCriteria: 'A message from Mia', note: 'owner note',
  })
  assert.deepEqual(detail.stopRules.map((rule) => [rule.kind, rule.detail, rule.met]), [
    ['reply_received', 'A reply is received', false],
    ['date_reached', '2026-12-31', false],
  ])
  assert.deepEqual(detail.sources, [
    { id: 'slack:fixture', kind: 'slack', label: 'Slack (fixture)', health: 'available', selected: true },
    { id: 'slack:workspace', kind: 'slack', label: 'Slack (workspace)', health: 'unavailable', selected: true },
  ])
  assert.deepEqual(detail.lastCheck, { at: 3_001, outcome: 'error', state: 'error', reason: 'tool_failure' })
  const custom = buildWatchDetailView(task, { now: NOW, sourceHealth: (id) => (id === 'slack:workspace' ? 'unclassified' : 'available') })
  assert.equal(custom.sources.find((s) => s.id === 'slack:workspace').health, 'unclassified')
  const noneCheck = buildWatchDetailView(scheduledTask({ lastRun: run(2, { outcome: 'none' }) }), { now: NOW, ...LIVE_SOURCES() })
  assert.deepEqual(noneCheck.lastCheck, { at: 3_002, outcome: 'none', state: 'succeeded', reason: null })
})

test('read-model builder recentChecks keeps at most 20 newest-first and maps occurrence/check fields', () => {
  // Stored ledger order is newest-first: wr_25 at the head down to wr_1.
  const runs = []
  for (let i = 25; i >= 1; i -= 1) {
    runs.push(run(i, i === 25 ? {
      state: 'succeeded', outcome: 'found', completedAt: 9_000,
      reply: { fingerprint: 'sha256:' + 'a'.repeat(64), source: 'slack:fixture', conversation: 'Re: venue', sender: 'Mia', receivedAt: '2026-12-24T08:12:00Z', excerpt: 'Available', evidence: 'message-id:<abc>' },
    } : i % 2 === 0 ? { state: 'error', outcome: 'error', reason: 'r' + i } : {}))
  }
  const task = scheduledTask({ runs, lastRun: runs[0] })
  const detail = buildWatchDetailView(task, { now: NOW, ...LIVE_SOURCES() })
  assert.equal(detail.recentChecks.length, 20, 'at most the latest 20 runs')
  assert.deepEqual(detail.recentChecks.map((check) => check.runId), runs.slice(0, 20).map((entry) => entry.runId), 'newest-first order preserved')
  const head = detail.recentChecks[0]
  assert.equal(head.occurrenceAt, new Date(runs[0].occurrenceAt).toISOString())
  assert.equal(head.checkedAt, 9_000)
  assert.equal(head.state, 'succeeded')
  assert.equal(head.outcome, 'found')
  assert.equal(head.reason, null)
  assert.deepEqual({
    source: head.reply.source, conversation: head.reply.conversation, sender: head.reply.sender,
    receivedAt: head.reply.receivedAt, excerpt: head.reply.excerpt, evidence: head.reply.evidence,
  }, { source: 'slack:fixture', conversation: 'Re: venue', sender: 'Mia', receivedAt: '2026-12-24T08:12:00Z', excerpt: 'Available', evidence: 'message-id:<abc>' })
  assert.equal(detail.recentChecks[1].reply, null)
  assert.equal(detail.recentChecks[1].reason, 'r24')
})

test('service.view/read expose the scheduled detail read model including live nextCheckAt', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } }), { title: 'Reply from Mia', note: 'owner note' })
  assert.equal(out.ok, true, JSON.stringify(out))
  const id = out.created[0].id
  const view = h.service.view({ taskIds: [id] })
  const watchView = view.tasks[0].watch
  assert.equal(watchView.model, 'scheduled')
  assert.equal(watchView.watchId, h.task(id).watch.id)
  assert.equal(watchView.statusChip, 'active')
  assert.equal(watchView.cadence.label, 'Every hour')
  assert.equal(watchView.cadence.nextCheckAt, Date.parse(SCHEDULED_AT))
  assert.equal(watchView.instructions.note, 'owner note')
  assert.deepEqual(watchView.stopRules.map((r) => r.kind), ['reply_received', 'date_reached'])
  assert.equal(watchView.sources[0].health, 'available')
  assert.equal(watchView.legacy, null)
  for (const field of WATCH_READ_MODEL_SHAPE.detail) assert.ok(field in watchView, 'service view exposes ' + field)
  const read = h.service.read({})
  const readTask = read.tasks.find((task) => task.id === id)
  assert.equal(readTask.watch.model, 'scheduled')
  assert.equal(readTask.watch.cadence.nextCheckAt, Date.parse(SCHEDULED_AT))
  assert.equal(readTask.watch.statusChip, 'active')
})

test('service.view exposes a legacy seeded watching task as model legacy without touching its arm', async (t) => {
  const base = await coordinatorHarness(t)
  const workId = await base.addWork('Legacy watch')
  const doc = clone(base.doc())
  const card = doc.tasks.find((task) => task.id === workId)
  card.kind = 'watching'
  card.status = 'watching'
  card.title = 'Legacy watch'
  card.note = 'keep my note'
  card.watch = { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 }
  doc.watchHooks = [{ id: 'wh_legacy', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }]
  const h = await coordinatorHarness(t, { doc })
  const viewTask = h.service.view({ taskIds: [workId] }).tasks[0]
  assert.equal(viewTask.watch.model, 'legacy')
  assert.equal(viewTask.watch.statusChip, 'legacy')
  assert.equal(viewTask.watch.watchId, 'wa_legacy')
  assert.equal(viewTask.watch.cadence, null)
  assert.equal(viewTask.watch.legacy.hookTitle, 'Legacy timer')
  assert.equal(viewTask.watch.legacy.state, 'armed')
  assert.equal(viewTask.watch.instructions.note, 'keep my note')
  assert.deepEqual(h.task(workId).watch, card.watch, 'view is read-only; legacy arm is untouched')
})
