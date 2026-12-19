// Audit coverage (B1 live source health, B3 trusted provider ids/dedupe) for the Watch coordinator.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeWatch, clone, coordinatorHarness, foundResult, gmailLiveToolDefinitions, liveMcpManager,
  makeWatchInput, NOW, SCHEDULED_AT,
} from './watch-slice-a/helpers.mjs'

const replyFp = (watch) => watch.runs[0]?.reply?.fingerprint
const ok = (result, label) => assert.equal(result?.ok, true, label + ': ' + JSON.stringify(result))

/** Shared mutable live inventory so a test can disconnect the server or change tools between calls. */
function liveInventory(initial = {}) {
  const state = { connected: true, omit: [], drift: [], serverName: 'gmail-imap', ...initial }
  return {
    state,
    mcpManager: { list: () => [{ name: state.serverName, status: { state: state.connected ? 'connected' : 'disconnected' } }] },
    tools: { getAll: () => gmailLiveToolDefinitions({ omit: state.omit, drift: state.drift }) },
  }
}

test('B1 create: live healthy MCP server + pinned tools allow creating a scheduled Watch through the coordinator', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput(), { title: 'Live healthy watch' })
  ok(out, 'healthy live inventory create')
  assert.equal(h.callsOf('create').length, 1, 'one Host schedule created after live source health passed')
  const id = out.created[0].id
  const detail = await h.coordinator.inspect({ taskId: id })
  ok(detail, 'inspect healthy watch')
  assert.deepEqual(detail.detail.sources, [
    { id: 'gmail:personal', kind: 'gmail', label: 'Gmail (personal)', health: 'available', selected: true },
  ])
})

test('B1 create: disconnected MCP server, missing manifest tool, drifted schema or absent registry fail closed before board/Host writes', async (t) => {
  const cases = [
    ['disconnected server', liveInventory({ connected: false })],
    ['missing manifest tool', liveInventory({ omit: ['get_emails_content'] })],
    ['drifted tool schema', liveInventory({ drift: ['get_emails_content'] })],
    ['tools service absent', { state: {}, mcpManager: liveMcpManager({ connected: true }), tools: { getAll: () => [] } }],
  ]
  for (const [label, inventory] of cases) {
    const h = await coordinatorHarness(t, { mcpManager: inventory.mcpManager, tools: inventory.tools })
    const before = clone(h.doc())
    h.clearCalls()
    const out = await h.addWatch(makeWatchInput(), { title: 'Must fail closed ' + label })
    assert.equal(out.ok, false, label + ': create refused: ' + JSON.stringify(out))
    assert.equal(out.code, 'watch-source-unavailable', label + ': refusal code')
    assert.equal(out.field, 'tasks[0].watch.lookIn.sources[0]', label + ': refusal names the source field')
    assert.equal(h.doc().revision, before.revision, label + ': no board revision written')
    assert.deepEqual(h.doc().tasks, before.tasks, label + ': no task written')
    assert.equal(h.callsOf('create').length, 0, label + ': no Host schedule created')
    assert.equal(h.callsOf('resolve').length, 0, label + ': fails before preset/schedule activation')
  }
})

test('B1 finish/inspect: source tools disappearing after creation make inspect unhealthy and finish record a silent error/source_unavailable run', async (t) => {
  const cases = [
    ['disconnected', { connected: false }, 'unavailable'],
    ['missing tool', { omit: ['get_emails_content'] }, 'missing'],
    ['drifted schema', { drift: ['get_emails_content'] }, 'unclassified'],
  ]
  for (const [label, change, expectedHealth] of cases) {
    const inventory = liveInventory()
    const h = await coordinatorHarness(t, { mcpManager: inventory.mcpManager, tools: inventory.tools })
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
    Object.assign(inventory.state, change)
    const inspected = await h.coordinator.inspect({ taskId: a.taskId })
    ok(inspected, label + ': inspect remains readable')
    assert.equal(inspected.detail.sources[0].health, expectedHealth, label + ': inspect live source health')
    h.clearCalls()
    const ack = await h.coordinator.finish(a.request(foundResult()))
    assert.equal(ack.ok, true, label + ': finish returns a committed error run: ' + JSON.stringify(ack))
    assert.equal(ack.outcome, 'error', label + ': unhealthy source never becomes found/none success')
    assert.equal(ack.stop, null, label + ': no stop transition from an unhealthy run')
    const watch = h.watch(a.taskId)
    assert.equal(watch.runs.length, 1, label + ': one run recorded')
    assert.equal(watch.runs[0].state, 'error', label + ': run state error')
    assert.equal(watch.runs[0].outcome, 'error', label + ': run outcome error')
    assert.match(String(watch.runs[0].reason), /source.?unavailable/i, label + ': failure reason')
    assert.equal(watch.firstReplyAt, undefined, label + ': firstReplyAt not set')
    assert.deepEqual(watch.notified, [], label + ': no notified ledger')
    assert.deepEqual(watch.pending, {}, label + ': no pending notification/pause created')
    assert.equal(h.delivered.length, 0, label + ': fail closed never notifies the manager')
    assert.equal(watch.lifecycle.state, 'active', label + ': watch stays active for next occurrence')
  }
})

test('B1 finish none: unhealthy selected source records error/source_unavailable rather than a silent success', async (t) => {
  const inventory = liveInventory()
  const h = await coordinatorHarness(t, { mcpManager: inventory.mcpManager, tools: inventory.tools })
  const a = await activeWatch(h)
  inventory.state.omit = ['list_emails_metadata']
  const ack = await h.coordinator.finish(a.request({ status: 'none', coverage: ['gmail:personal'] }))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'error', 'none with missing tools is an error run, never silence')
  const watch = h.watch(a.taskId)
  assert.equal(watch.lastRun.state, 'error')
  assert.match(String(watch.lastRun.reason), /source.?unavailable/i)
  assert.equal(h.delivered.length, 0)
})

test('B1 reconcile: a starting Watch whose selected live source is unhealthy creates no Host schedule', async (t) => {
  const inventory = liveInventory()
  const h = await coordinatorHarness(t, { mcpManager: inventory.mcpManager, tools: inventory.tools })
  const out = await h.addWatch(makeWatchInput(), { title: 'Starting watch' })
  ok(out, 'precondition add watch')
  const id = out.created[0].id
  const scheduleId = h.watch(id).hostSchedule.scheduleId
  // Simulate a crash between board preview/insert and the Host create activation.
  h.records.delete(scheduleId)
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((entry) => (entry.id === id
      ? { ...entry, watch: { ...entry.watch, hostSchedule: undefined, lifecycle: { state: 'starting', reason: 'created', changedAt: 1 } } }
      : entry)),
  }))
  inventory.state.connected = false
  h.clearCalls()
  await h.coordinator.reconcile()
  assert.equal(h.callsOf('create').length, 0, 'reconcile must not create a Host schedule while the selected source is unavailable')
  assert.equal(h.records.size, 0, 'no Host schedule exists')
  const watch = h.watch(id)
  assert.equal(watch.hostSchedule, undefined, 'no hostSchedule committed')
  assert.notEqual(watch.lifecycle.state, 'active', 'unhealthy Watch never becomes active')
})

test('B1 convert: legacy conversion with an unhealthy live source is refused before board/Host write', async (t) => {
  const base = await coordinatorHarness(t)
  const workId = await base.addWork('Legacy watch')
  const doc = clone(base.doc())
  const card = doc.tasks.find((task) => task.id === workId)
  Object.assign(card, {
    kind: 'watching', status: 'watching', title: 'Legacy watch', note: 'keep note',
    watch: { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 },
  })
  doc.watchHooks = [{ id: 'wh_legacy', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }]
  const inventory = liveInventory({ omit: ['list_mailboxes'] })
  const h = await coordinatorHarness(t, { doc, mcpManager: inventory.mcpManager, tools: inventory.tools })
  const beforeTask = clone(h.task(workId))
  const out = await h.convert({ id: workId, watch: makeWatchInput() })
  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.code, 'watch-source-unavailable')
  assert.equal(out.field, 'watch.lookIn.sources[0]')
  assert.deepEqual(h.task(workId), beforeTask, 'legacy card unchanged')
  assert.equal(h.callsOf('create').length, 0, 'no Host schedule created')
  assert.equal(h.records.size, 0)
})

test('B3 trusted provider id: varying model evidence/wording for the same recorded provider message dedupes as duplicate without a second notification', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const providerRecords = [{
    source: 'gmail:personal', id: 'venue-1@example.com', sender: 'Mia Chen <mia@example.com>',
    subject: 'Subject: Re: Offsite venue options', conversation: 'Subject: Re: Offsite venue options',
    date: '2026-12-24T08:12:00Z',
  }]
  const firstReq = { ...a.request(foundResult({ evidence: 'message-id:<venue-1@example.com>' })), providerRecords: clone(providerRecords) }
  const first = await h.coordinator.finish(firstReq)
  ok(first, 'first found finish')
  assert.equal(first.outcome, 'found')
  assert.equal(h.delivered.length, 1)
  const firstFp = replyFp(h.watch(a.taskId))
  assert.match(firstFp, /^sha256:[0-9a-f]{64}$/)
  const variations = [
    { evidence: 'https://mail.example.test/thread/venue-1', excerpt: 'Harbour Room is available, hold placed.' },
    { evidence: 'Message-ID: <venue-1@example.com>', excerpt: 'Different excerpt wording for the same mail' },
  ]
  let occurrence = Date.parse(SCHEDULED_AT)
  for (const [index, variation] of variations.entries()) {
    occurrence += 60 * 60 * 1000
    const occurrenceAt = new Date(occurrence).toISOString()
    const messageId = 'msg-trust-' + index
    const sessionId = 'sess-trust-' + index
    h.setHistory({ records: [...(h.historyState?.records ?? []), { scheduledAt: occurrenceAt, deliveredAt: new Date(occurrence + 5000).toISOString(), messageId, targetSessionId: sessionId }] })
    const request = {
      ...a.request(foundResult(variation), { occurrenceAt, messageId, sessionId }),
      providerRecords: clone(providerRecords),
    }
    const ack = await h.coordinator.finish(request)
    ok(ack, 'varying evidence finish ' + index)
    assert.equal(ack.outcome, 'duplicate', 'same trusted provider id is duplicate regardless of model evidence/wording')
    const watch = h.watch(a.taskId)
    assert.equal(watch.runs[0].reply.fingerprint, firstFp, 'fingerprint computed only from the trusted provider id')
    assert.equal(watch.runs[0].state, 'succeeded')
    assert.equal(watch.runs[0].reason, 'duplicate')
  }
  assert.equal(h.delivered.length, 1, 'only the first report is ever delivered')
  assert.equal(h.watch(a.taskId).notified.length, 1)
  assert.equal(h.watch(a.taskId).runs.filter((run) => run.outcome === 'duplicate').length, 2)

  // A claimed id is only trusted when the recorded metadata matches the reported reply:
  // wrong conversation/subject, sender or date refuses invalid with no run or notification.
  const mismatches = [
    ['conversation', { conversation: 'Re: venue (renamed)' }],
    ['sender', { sender: 'Eve <eve@example.com>' }],
    ['date', { receivedAt: '2026-12-24T09:12:00Z' }],
  ]
  const runsBefore = h.watch(a.taskId).runs.length
  for (const [index, [label, override]] of mismatches.entries()) {
    occurrence += 60 * 60 * 1000
    const occurrenceAt = new Date(occurrence).toISOString()
    const messageId = 'msg-trust-mismatch-' + index
    const sessionId = 'sess-trust-mismatch-' + index
    h.setHistory({ records: [...(h.historyState?.records ?? []), { scheduledAt: occurrenceAt, deliveredAt: new Date(occurrence + 5000).toISOString(), messageId, targetSessionId: sessionId }] })
    const ack = await h.coordinator.finish({
      ...a.request(foundResult({ evidence: 'message id: venue-1@example.com', ...override }), { occurrenceAt, messageId, sessionId }),
      providerRecords: clone(providerRecords),
    })
    assert.equal(ack.ok, false, label + ' mismatch must refuse: ' + JSON.stringify(ack))
    assert.equal(ack.code, 'invalid', label + ' mismatch refusal code')
    assert.equal(ack.field, 'result.reply.evidence', label + ' mismatch refusal field')
    assert.equal(h.watch(a.taskId).runs.length, runsBefore, label + ' mismatch commits no run')
    assert.equal(h.delivered.length, 1, label + ' mismatch does not notify')
  }
})

test('B3 trusted provider id: model evidence claiming an id not present in host-captured provider records is refused with no run or notification', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  const forged = {
    ...a.request(foundResult({ evidence: 'message-id:<forged@example.com>' })),
    providerRecords: [{ source: 'gmail:personal', id: 'venue-1@example.com' }],
  }
  const refused = await h.coordinator.finish(forged)
  assert.equal(refused.ok, false, JSON.stringify(refused))
  assert.equal(refused.code, 'invalid')
  assert.equal(refused.field, 'result.reply.evidence')
  assert.equal(h.watch(a.taskId).runs.length, 0, 'forged finish commits no run')
  assert.equal(h.delivered.length, 0)
  assert.equal(h.watch(a.taskId).firstReplyAt, undefined)
  assert.equal(h.watch(a.taskId).lifecycle.state, 'active')

  const ambiguous = {
    ...a.request(foundResult({ evidence: 'https://mail.example.test/thread/unknown' })),
    providerRecords: [{ source: 'gmail:personal', id: 'venue-1@example.com' }, { source: 'gmail:personal', id: 'venue-2@example.com' }],
  }
  const refusedAmbiguous = await h.coordinator.finish(ambiguous)
  assert.equal(refusedAmbiguous.ok, false, 'ambiguous recorded provider ids cannot be guessed: ' + JSON.stringify(refusedAmbiguous))
  assert.equal(h.watch(a.taskId).runs.length, 0)
  assert.equal(h.delivered.length, 0)
})

test('B3 fallback: when the connector exposes no recorded id, frozen reply inputs dedupe despite varying evidence', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const first = await h.coordinator.finish(a.request(foundResult({ evidence: 'message-id:<one@example.com>' })))
  ok(first, 'first fallback finish')
  assert.equal(first.outcome, 'found')
  const fp = replyFp(h.watch(a.taskId))
  const later = '2026-12-24T21:00:00.000Z'
  h.setHistory({ records: [{ scheduledAt: later, deliveredAt: '2026-12-24T21:00:05.000Z', messageId: 'msg-fallback-2', targetSessionId: 'sess-fallback-2' }] })
  const second = await h.coordinator.finish({
    ...a.request(foundResult({ evidence: 'permalink https://mail.example.test/m/one', conversation: '  Subject:  Re:   Offsite   venue options ', sender: ' Mia Chen <MIA@EXAMPLE.COM> ', excerpt: '  The Harbour Room is available; I have placed a hold.  ' }), { occurrenceAt: later, messageId: 'msg-fallback-2', sessionId: 'sess-fallback-2' }),
    providerRecords: [],
  })
  ok(second, 'second fallback finish')
  assert.equal(second.outcome, 'duplicate', 'normalized reply inputs + ignored evidence yield the same fallback fingerprint')
  assert.equal(h.watch(a.taskId).runs[0].reply.fingerprint, fp)
  assert.equal(h.delivered.length, 1)
})
