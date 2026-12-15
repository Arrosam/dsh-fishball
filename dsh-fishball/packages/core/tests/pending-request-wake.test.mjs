import { WAKE_SOURCE, WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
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
  userText: 'FBTEST user asks for status',
  eventId: 'fbtest-reminder-mailbox-event', eventText: 'FBTEST connector update',
  finishedText: 'FBTEST managed turn finished',
  card: { id: 'branch', question: 'Which branch?' },
  plugins: { taskboard: 'fishball-taskboard', pending: 'fishball-core-pending-requests' },
  noticeKind: WAKE_SOURCE.kind, contextKinds: ['runtime-context', 'time-context', 'compact-checkpoint'],
  context: 'Fishball notice: the next item was recorded without waking you (no action is needed for it by itself):',
  taskboardNotices: ['FBTEST task-board approval', 'FBTEST task-board drop'],
  event: { message: 'user/message', end: 'turn/end' },
  waitMs: 10_000, quietMs: 1_000, pollMs: 50, timeout: 90_000,
  // Wake idle trigger (the owner, 2026-12-10: "不应该是回合结束 30s 后这种固定的机制…只要会话是 idle 状态就
  // 发出"): the reminder goes as soon as the manager agent is idle after the work turn, with no fixed wait.
  // It must come well inside the old 30 s gap (oldGapMs, kept only as the bound that proves the gap is
  // gone); a "no (more) reminder" wait of noReminderMs outlasts any idle edge on a booted DSH.
  oldGapMs: 30_000, noReminderMs: 5_000,
})
const REMINDER_WAIT_MS = FIX.waitMs
const NO_REMINDER_WAIT_MS = FIX.noReminderMs
const open = multiWorld({ coreConfig: { ptc: false, wake: { quietWindowSeconds: 0, classes: { message: 'wake', [EVENT_TYPE.turnFinished]: 'wake' } } } })
const options = { timeout: FIX.timeout }
const askArgs = { questions: [{ id: FIX.card.id, question: FIX.card.question }] }
// The wake prompt optimization (the lead, 2026-12-08): D1(b) a question asked about the request, and R1's callable name.
const WAKE_NOTICE = Object.freeze({ answerWith: 'Answer with: ', approvalTool: 'approval_answer' })
const aboutArgs = { questions: [{ id: FIX.card.id, question: FIX.card.question, about: { sessionId: FIX.sessionId, requestId: FIX.approvalId } }] }

async function fixture(t, beforeApprovals = () => {}) {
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
    if (name === TOOL.sessionsList) return { sessions: [session] }
    if (name === TOOL.approvalsList && args.sessionId === FIX.sessionId) {
      const result = { approvals: [approval] }
      return Promise.resolve(beforeApprovals(++approvalReads)).then(() => result)
    }
  } })
  await world.connect(remote)
  const { id: sessionId } = await h.call('ensure')
  const manager = (op, args = {}) => h.call(op, { sessionId, ...args })
  return {
    h, remote, world, manager,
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

async function completed(read, inputText, count, waitMs = FIX.waitMs) {
  const events = await until(async () => {
    const events = await read()
    const input = journalMessages(events).find(({ text }) => text.includes(inputText))
    return input && turnEnds(events).length >= count ? events : null
  }, waitMs, FIX.pollMs)
  assert.ok(events, 'manager did not finish the expected turn(s) for ' + inputText)
  return events
}

async function expectNoMore(read, count, description) {
  const repeat = await until(async () => {
    const found = reminders(await read())
    return found.length > count ? found.map(({ text }) => text) : null
  }, NO_REMINDER_WAIT_MS, FIX.pollMs)
  assert.equal(repeat, null, description + ': ' + JSON.stringify(repeat))
}

function noticeInputs(events, start, end) {
  return journalMessages(events).filter(({ seq, source }) => seq > start && seq < end && !FIX.contextKinds.includes(source?.kind))
}

function assertNoticeOnly(events, previousEnd, noticeEnd, notice) {
  assert.ok(notice && previousEnd.seq < notice.seq && notice.seq < noticeEnd.seq, 'the reminder did not arrive in the next turn')
  // (updated, wake idle trigger) as soon as Fishball is idle after the work turn: after its end, well inside the old 30 s gap.
  const delay = notice.time - previousEnd.time
  assert.ok(delay >= 0 && delay < FIX.oldGapMs, `the reminder came ${delay} ms after the turn end; expected at once when idle (< ${FIX.oldGapMs} ms)`)
  assert.equal(notice.source?.kind, FIX.noticeKind)
  assert.deepEqual(decodeWakeSource(notice).map(({ source, origin }) => [source, origin]), [[FIX.plugins.pending, WAKE_ORIGIN.pendingRequest]])
  assert.deepEqual(noticeInputs(events, previousEnd.seq, noticeEnd.seq), [notice], 'another input was admitted with the reminder')
}

async function expectOneReminder(read, inputText) {
  const events = await completed(read, inputText, 2, REMINDER_WAIT_MS)
  const [firstWorkEnd, noticeEnd] = turnEnds(events)
  const input = journalMessages(events).find(({ text }) => text.includes(inputText))
  assert.ok(input.seq < firstWorkEnd.seq, 'the triggering input was not admitted before the first turn ended')
  assertNoticeOnly(events, firstWorkEnd, noticeEnd, reminders(events)[0])
  // The reminder itself causes a real second turn. Do not add a synthetic user message to drain it.
  await expectNoMore(read, 1, 'the reminder-only turn emitted another reminder')
}

test('pending requests: (updated, wake idle trigger) user turn filing a card reminds once; its delivered reminder does not remind again', options, async (t) => {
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

test('pending requests: (updated, wake idle trigger) connector event-batch turn reminds once', options, async (t) => {
  const f = await fixture(t)
  const event = mailboxEvent(EVENT_TYPE.message, { text: FIX.eventText, images: [] })
  const read = await f.after(() => f.remote.enqueue(event))
  await expectOneReminder(read, FIX.eventText)
  const batches = journalMessages(await read()).map((message) => ({ records: decodeWakeSource(message)
    .filter(({ origin }) => origin === WAKE_ORIGIN.connector).map(({ ref }) => ref) }))
  assert.equal(batches.flatMap(({ records }) => records ?? []).filter(({ eventId }) => eventId === FIX.eventId).length, 1)
})

test('pending requests: (updated, wake idle trigger) overlapping checks do not emit a stale second reminder', options, async (t) => {
  const older = Promise.withResolvers()
  const f = await fixture(t, (readNumber) => readNumber === 1 ? older.promise : undefined)
  try {
    const event = mailboxEvent(EVENT_TYPE.turnFinished, {
      sessionId: FIX.sessionId, outcome: 'completed', finalMessage: { text: FIX.finishedText, truncated: false },
    }, FIX.sessionId)
    const read = await f.after(() => f.remote.enqueue(event))
    await completed(read, FIX.finishedText, 1)
    assert.ok(await until(() => f.remote.callsOf(TOOL.approvalsList).length, REMINDER_WAIT_MS, FIX.pollMs), 'the earlier turn did not start its approval check')
    assert.equal(reminders(await read()).length, 0, 'the held approval response already produced a reminder')

    await f.manager('turn', { text: FIX.userText })
    const events = await completed(read, FIX.approvalId, 3, REMINDER_WAIT_MS)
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

test('pending requests: (updated, wake idle trigger) a turn whose card asks about the request (about {sessionId, requestId}) sends no reminder while that question is open', options, async (t) => {
  const f = await fixture(t)
  const read = await f.after(async () => {
    await f.manager('turn', { text: FIX.userText, scripts: [[{ tool: MULTI.ask, args: aboutArgs }]] })
    const result = (await f.manager('requests'))[1]?.last.filter(({ role }) => role === 'tool').at(-1)
    assert.equal(result?.isError, false, 'ask_user with about did not succeed: ' + JSON.stringify(result))
  })
  await completed(read, FIX.userText, 1)
  await expectNoMore(read, 0, 'a request asked about on an open card was reminded')
})

test('pending requests: (updated, wake idle trigger) the reminder names the target-qualified answer tool the manager is offered', options, async (t) => {
  const f = await fixture(t)
  const read = await f.after(() => f.manager('turn', { text: FIX.userText }))
  const events = await completed(read, FIX.approvalId, 2, REMINDER_WAIT_MS)
  const line = reminders(events)[0].text.split('\n').find((text) => text.includes(WAKE_NOTICE.answerWith))
  assert.ok(line, 'no "Answer with:" line in the reminder')
  const name = line.slice(line.indexOf(WAKE_NOTICE.answerWith) + WAKE_NOTICE.answerWith.length).split(/\s/)[0]
  // The target-qualified name wraps the raw name (mcp__<target>__approval_answer_<digest>).
  assert.ok(name.includes(WAKE_NOTICE.approvalTool), 'not an approval_answer tool: ' + name)
  const offered = (await f.manager('requests')).at(-1)?.tools ?? []
  assert.ok(offered.includes(name), name + ' is not offered to the manager: ' + JSON.stringify(offered))
})

// A heartbeat-only wake is the unit row PEND-DT-01 "only another plugin notice" (manager/pending-requests.mjs).
const [pluginId, texts] = [FIX.plugins.taskboard, FIX.taskboardNotices]
test('pending requests: (updated, wake idle trigger) no reminder after a ' + pluginId + '-only wake', options, async (t) => {
  const f = await fixture(t)
  const read = await f.after(async () => {
    await f.manager('queue', { scripts: [[{ tool: MULTI.ask, args: askArgs }]] })
    // Hold the first task-board notice for the one turn the second notice wakes.
    for (const [index, text] of texts.entries()) {
      const wake = index === texts.length - 1
      const receipt = await f.h.call('managerNotify', { pluginId, dedupeKey: text, text, wake })
      assert.equal(receipt.status, wake ? 'queued' : 'held')
    }
  })
  const events = await completed(read, texts.at(-1), 1)
  const inputs = noticeInputs(events, 0, turnEnds(events)[0].seq).flatMap((message) => {
    assert.equal(message.source?.kind, FIX.noticeKind)
    const items = decodeWakeSource(message)
    assert.ok(items.length)
    return items.map(({ blocks, source, origin }) => ({ source, origin, text: message.content.slice(...blocks).map((part) => part.text).join('') }))
  })
  assert.deepEqual(inputs.map(({ text }) => text).sort(), [FIX.context + texts[0], texts[1]].sort(), 'expected all notices in one turn without other input')
  assert.deepEqual(inputs.map(({ origin, source }) => [origin, source]), texts.map(() => [WAKE_ORIGIN.board, pluginId]))
  const requests = await f.manager('requests')
  const result = requests[1]?.last.filter(({ role }) => role === 'tool').at(-1)
  assert.equal(result?.isError, false, 'ask_user did not succeed: ' + JSON.stringify(result))
  assert.ok(JSON.parse(result.text).cardId, 'the task-board-only turn did not file a card')
  await expectNoMore(read, 0, 'a plugin-only wake emitted a pending-request reminder')
})

// Covered faster elsewhere (the slow booted rows were removed): a turn the owner stopped (PEND-DT-02 "stopped by the
// owner"; DSH's Stop reason shape in mail-wake MAIL-ST), a scheduled reminder turn (PEND-DT-01 "work schedule"; the
// reminder admitted as source kind "schedule" in RFIX2-DELIVER-ST-01) and a card answer turn (PEND-DT-01 "work user";
// answers admitted as source kind "user" in the MGR-QUESTION / MGR-MERGED rows).
