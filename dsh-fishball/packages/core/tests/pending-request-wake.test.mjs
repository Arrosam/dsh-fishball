import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { APPROVAL_KIND, EVENT_TYPE, OFFER_ID, TOOL, formatOfferId } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { FAKE_DSH } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { MULTI } from './wire/constants.mjs'
import { multiWorld } from './wire/world.mjs'

const FIX = Object.freeze({
  target: 'FBTEST managed DSH', sessionId: 'fbtest-pending-session', title: 'FBTEST managed session',
  approvalId: 'apr_' + 'a'.repeat(32), permission: 'FBTEST allow the build?', tool: 'bash',
  userText: 'FBTEST user asks for status', stoppedText: 'FBTEST user starts work then stops',
  eventId: 'fbtest-reminder-mailbox-event', eventText: 'FBTEST connector update',
  finishedText: 'FBTEST managed turn finished',
  schedule: { title: 'FBTEST scheduled work', prompt: 'FBTEST scheduled check-in', after_seconds: 5 },
  scheduleTool: 'schedule_create',
  card: { id: 'branch', question: 'Which branch?', reply: 'FBTEST selected branch' },
  plugins: { heartbeat: 'fishball-heartbeat', taskboard: 'fishball-taskboard', pending: 'fishball-core-pending-requests' },
  noticeKind: 'fishball-notice', contextKinds: ['runtime-context', 'time-context', 'compact-checkpoint'],
  taskboardNotices: ['FBTEST task-board approval', 'FBTEST task-board drop'],
  event: { message: 'user/message', end: 'turn/end' },
  waitMs: 10_000, quietMs: 1_000, pollMs: 50, timeout: 90_000,
})
const open = multiWorld({ coreConfig: { ptc: false, wake: { quietWindowSeconds: 0, classes: { message: 'wake', [EVENT_TYPE.turnFinished]: 'wake' } } } })
const options = { timeout: FIX.timeout }
const askArgs = { questions: [{ id: FIX.card.id, question: FIX.card.question }] }

async function fixture(t, pending = true, beforeApprovals = () => {}) {
  let approvalReads = 0
  const world = await open()
  t.after(() => world.stop())
  const { h } = world
  const session = { sessionId: FIX.sessionId, title: FIX.title, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: true }
  const approval = {
    approvalId: FIX.approvalId, offerId: formatOfferId(FIX.approvalId, OFFER_ID.firstRevision),
    kind: APPROVAL_KIND.approval, prompt: FIX.permission, title: FIX.permission, choices: [],
    at: Date.now(), toolName: FIX.tool, callId: null, reason: FIX.permission, quotes: [],
  }
  const remote = await world.fake({ name: FIX.target, onTool(name, args) {
    if (name === TOOL.sessionsList) return { sessions: pending ? [session] : [] }
    if (name === TOOL.approvalsList && args.sessionId === FIX.sessionId) {
      const result = { approvals: pending ? [approval] : [] }
      return Promise.resolve(beforeApprovals(++approvalReads)).then(() => result)
    }
  } })
  await world.connect(remote)
  const { id: sessionId } = await h.call('ensure')
  const manager = (op, args = {}) => h.call(op, { sessionId, ...args })
  return {
    h, remote, world, manager,
    async setupBeforeRequest(action) {
      // Connecting can already list sessions. Wait for a new read from the setup turn, not a connect read.
      const before = remote.callsOf(TOOL.sessionsList).length
      const result = await action()
      assert.ok(await until(() => remote.callsOf(TOOL.sessionsList).length > before, FIX.waitMs, FIX.pollMs), 'setup turn did not check the target while no request was pending')
      pending = true
      return result
    },
    async after(action) {
      const initial = (await h.call('managerTurnJournal')).length
      await action()
      return async () => (await h.call('managerTurnJournal')).slice(initial)
    },
  }
}

const journalMessages = (events) => events.filter(({ type }) => type === FIX.event.message)
const turnEnds = (events) => events.filter(({ type }) => type === FIX.event.end)
const reminders = (events) => journalMessages(events).filter(({ text }) => text.includes(FIX.approvalId))

async function completed(read, inputText, count) {
  const events = await until(async () => {
    const events = await read()
    const input = journalMessages(events).find(({ text }) => text.includes(inputText))
    return input && turnEnds(events).length >= count ? events : null
  }, FIX.waitMs, FIX.pollMs)
  assert.ok(events, 'manager did not finish the expected turn(s) for ' + inputText)
  return events
}

async function expectNoMore(read, count, description) {
  const repeat = await until(async () => {
    const found = reminders(await read())
    return found.length > count ? found.map(({ text }) => text) : null
  }, FIX.quietMs, FIX.pollMs)
  assert.equal(repeat, null, description + ': ' + JSON.stringify(repeat))
}

function noticeInputs(events, start, end) {
  return journalMessages(events).filter(({ seq, source }) => seq > start && seq < end && !FIX.contextKinds.includes(source?.kind))
}

function assertNoticeOnly(events, previousEnd, noticeEnd, notice) {
  assert.ok(notice && previousEnd.seq < notice.seq && notice.seq < noticeEnd.seq, 'the reminder did not arrive in the next turn')
  assert.equal(notice.source?.kind, FIX.noticeKind)
  assert.equal(notice.source?.pluginId, FIX.plugins.pending)
  assert.deepEqual(noticeInputs(events, previousEnd.seq, noticeEnd.seq), [notice], 'another input was admitted with the reminder')
}

async function expectOneReminder(read, inputText) {
  const events = await completed(read, inputText, 2)
  const [firstWorkEnd, noticeEnd] = turnEnds(events)
  const input = journalMessages(events).find(({ text }) => text.includes(inputText))
  assert.ok(input.seq < firstWorkEnd.seq, 'the triggering input was not admitted before the first turn ended')
  assertNoticeOnly(events, firstWorkEnd, noticeEnd, reminders(events)[0])
  // The reminder itself causes a real second turn. Do not add a synthetic user message to drain it.
  await expectNoMore(read, 1, 'the reminder-only turn emitted another reminder')
}

test('pending requests: user turn filing a card reminds once; its delivered reminder does not remind again', options, async (t) => {
  const f = await fixture(t)
  const read = await f.after(async () => {
    const requests = await f.manager('turn', { text: FIX.userText, scripts: [[{ tool: MULTI.ask, args: askArgs }]] })
    assert.ok(requests[0]?.tools.includes(MULTI.ask), 'ask_user was not offered on the triggering turn')
    const result = requests[1]?.last.filter(({ role }) => role === 'tool').at(-1)
    assert.equal(result?.isError, false, 'ask_user did not succeed: ' + JSON.stringify(result))
    assert.ok(JSON.parse(result.text).cardId, 'the triggering turn did not file a card')
  })
  await expectOneReminder(read, FIX.userText)
})

function mailboxEvent(type, payload, sourceSessionId = null) {
  return {
    type, eventId: FIX.eventId, mailboxGeneration: FAKE_DSH.generation,
    sequence: 1, at: Date.now(), sourceSessionId, correlationId: null, payload,
    payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
  }
}

test('pending requests: connector event-batch turn reminds once', options, async (t) => {
  const f = await fixture(t)
  const event = mailboxEvent(EVENT_TYPE.message, { text: FIX.eventText, images: [] })
  const read = await f.after(() => f.remote.enqueue(event))
  await expectOneReminder(read, FIX.eventText)
  const batches = await f.h.call('managerEventBatches')
  assert.equal(batches.flatMap(({ records }) => records ?? []).filter(({ eventId }) => eventId === FIX.eventId).length, 1)
})

test('pending requests: overlapping checks do not emit a stale second reminder', options, async (t) => {
  const older = Promise.withResolvers()
  const f = await fixture(t, true, (readNumber) => readNumber === 1 ? older.promise : undefined)
  try {
    const event = mailboxEvent(EVENT_TYPE.turnFinished, {
      sessionId: FIX.sessionId, outcome: 'completed', finalMessage: { text: FIX.finishedText, truncated: false },
    }, FIX.sessionId)
    const read = await f.after(() => f.remote.enqueue(event))
    await completed(read, FIX.finishedText, 1)
    assert.ok(await until(() => f.remote.callsOf(TOOL.approvalsList).length, FIX.waitMs, FIX.pollMs), 'the earlier turn did not start its approval check')
    assert.equal(reminders(await read()).length, 0, 'the held approval response already produced a reminder')

    await f.manager('turn', { text: FIX.userText })
    const events = await completed(read, FIX.approvalId, 3)
    assert.equal(f.remote.callsOf(TOOL.approvalsList).length, 2, 'the later work turn did not check the same pending request')
    const [connectorEnd, userEnd, noticeEnd] = turnEnds(events)
    const user = journalMessages(events).find(({ text }) => text === FIX.userText)
    const [notice] = reminders(events)
    assert.ok(user && connectorEnd.seq < user.seq && user.seq < userEnd.seq, 'the user message did not run in a separate turn')
    assertNoticeOnly(events, userEnd, noticeEnd, notice)
    assert.equal(reminders(events).length, 1, 'an extra reminder arrived before the older result was released')

    // Both checks saw the same undecided request. The older result cannot start another idle wake.
    older.resolve()
    await expectNoMore(read, 1, 'the older approval result emitted a stale second reminder')
  } finally {
    older.resolve()
  }
})

for (const [pluginId, texts] of [
  [FIX.plugins.heartbeat, ['FBTEST heartbeat']],
  [FIX.plugins.taskboard, FIX.taskboardNotices],
]) {
  test('pending requests: no reminder after a ' + pluginId + '-only wake', options, async (t) => {
    const f = await fixture(t)
    const submitsCard = pluginId === FIX.plugins.taskboard
    const read = await f.after(async () => {
      if (submitsCard) await f.manager('queue', { scripts: [[{ tool: MULTI.ask, args: askArgs }]] })
      // Hold the first task-board notice for the one turn the second notice wakes.
      for (const [index, text] of texts.entries()) {
        const wake = index === texts.length - 1
        const receipt = await f.h.call('managerNotify', { pluginId, dedupeKey: text, text, wake })
        assert.equal(receipt.status, wake ? 'queued' : 'held')
      }
    })
    const events = await completed(read, texts.at(-1), 1)
    const inputs = noticeInputs(events, 0, turnEnds(events)[0].seq)
    assert.deepEqual(inputs.map(({ text }) => text).sort(), [...texts].sort(), 'expected all notices in one turn without other input')
    assert.deepEqual(inputs.map(({ source }) => [source?.kind, source?.pluginId]), texts.map(() => [FIX.noticeKind, pluginId]))
    if (submitsCard) {
      const requests = await f.manager('requests')
      const result = requests[1]?.last.filter(({ role }) => role === 'tool').at(-1)
      assert.equal(result?.isError, false, 'ask_user did not succeed: ' + JSON.stringify(result))
      assert.ok(JSON.parse(result.text).cardId, 'the task-board-only turn did not file a card')
    }
    await expectNoMore(read, 0, 'a plugin-only wake emitted a pending-request reminder')
  })
}

test('pending requests: no reminder after the user stops a work turn', options, async (t) => {
  const f = await fixture(t)
  const read = await f.after(async () => {
    await f.manager('startTurn', { text: FIX.stoppedText, holdAt: 1 })
    assert.ok(await until(() => f.manager('held'), FIX.waitMs, FIX.pollMs), 'model request was not held')
    await f.manager('stopTurn')
  })
  const events = await completed(read, FIX.stoppedText, 1)
  assert.deepEqual(turnEnds(events)[0].reason, { kind: 'aborted', reason: { kind: 'user' } })
  await expectNoMore(read, 0, 'stopping a turn emitted a pending-request reminder')
})

test('pending requests: a scheduled reminder turn is eligible', options, async (t) => {
  const f = await fixture(t, false)
  const read = await f.after(() => f.setupBeforeRequest(async () => {
    const { offered, result } = await f.h.call('managerCall', { tool: FIX.scheduleTool, args: FIX.schedule })
    assert.ok(offered.includes(FIX.scheduleTool))
    assert.equal(result?.isError, false, JSON.stringify(result))
  }))
  await expectOneReminder(async () => {
    const events = await read()
    return events.slice(events.indexOf(turnEnds(events)[0]) + 1)
  }, FIX.schedule.prompt)
})

test('pending requests: a Fishball card answer turn is eligible', options, async (t) => {
  const f = await fixture(t, false)
  const { id, reply } = FIX.card
  const { offered, result } = await f.setupBeforeRequest(() => f.h.call('managerCall', { tool: MULTI.ask, args: askArgs }))
  assert.ok(offered.includes(MULTI.ask))
  assert.equal(result?.isError, false, JSON.stringify(result))
  const { cardId } = JSON.parse(result.text)
  assert.ok(cardId)
  const read = await f.after(async () => {
    const response = await f.world.route(MULTI.askAnswerRoute, { cardId, answers: [{ id, selected: [], custom: reply }] })
    assert.equal(response.json?.ok, true, response.text)
  })
  await expectOneReminder(read, reply)
})
