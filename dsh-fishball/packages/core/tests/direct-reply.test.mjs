import { WAKE_SOURCE, decodeWakeSource, originOfProducer } from 'fishball-shared/wake-source'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { FAKE, FAKE_MODELS } from 'fishball-test-helpers/fake-llm'
import { until } from 'fishball-test-helpers/wait'
import { FISHBALL_MODEL } from '../contracts/constants.js'
import { EVENT_TYPE } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { FIX, fixture, mailboxEvent } from './pending-request-wake-fixture.mjs'
import { MAIL_WORLD } from './manager/mail-wake-fixture.mjs'
import { CORE_WORLD, NATIVE_MANAGER, bootCore, post } from './support/core-world.mjs'

// docs/design/direct-reply.md: the model is scripted, but DSH admits the inputs, runs the
// real tool executor, and persists the same events that drive the manager's chat.
const F = {
  route: '/api/fishball/session', version: 1,
  marker: 'plugin:fishball/direct-reply', start: 'turn/start', end: 'turn/end', assistant: 'assistant/message',
  messageTool: 'message_user', unknownTool: 'fbtest_unknown_tool', cardTool: 'ask_user', listTool: 'schedule_list',
  welcome: /\b(?:greet|introduce)\w*\b[^.\n]*\b(?:owner|Fishball)\b/i,
  sendMarkdown: /\bmessage_user\b[^.\n]*\bMarkdown\b/i,
  // A model failure DSH's owner continuation accepts but its automatic retry policy does not retry: one error finish
  // ends the turn at once (a retryable code would first run DSH's whole backoff).
  retryId: 'owner-continue', continuableError: 'STREAM_CLOSED',
  connector: { kind: 'fishball-event', events: [{ key: 'worker-finished', eventId: 'worker-finished', type: 'turn-finished', targetId: 'fixture-target' }] },
  routine: { kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-heartbeat' },
  mail: Object.freeze({
    extension: fileURLToPath(new URL('./manager/mail-wake-world.mjs', import.meta.url)),
    key: MAIL_WORLD.pluginId + ':direct-reply', raw: 'FBTEST raw mail notice: synthetic header',
    report: '**One email needs your review.**', chatOnly: /report them to the owner in this chat only/i,
    pending: 'pending', queued: { status: 'queued' },
    admitted: 'admitted',
  }),
  scheduleChange: { kind: 'schedule' },
  background: Object.freeze({
    pending: 'fishball-core-pending-requests',
    quietPlugins: Object.freeze(['fishball-heartbeat', 'fishball-taskboard', 'fbtest-generic-notice']),
    raw: 'Reminder: a managed-session permission request is still undecided.',
    final: '**这项权限申请仍在等你确认。**',
    noticeKind: 'fishball-notice', noticeForm: 'plugin', queued: 'queued',
  }),
  input: 'What is the build status?', quiet: 'A routine check happened.', worker: 'The worker verified that the build passed.',
  intro: 'I’m Fishball. What would you like to customize? The build passed.',
  draft: 'I will check the schedule first.', finalA: '**Build passed.**', finalB: '\nNo warnings.',
  blank: ' \t ',
  delivery: Object.freeze({
    first: '**Checking the build.**',
    image: '![Build screenshot](</tmp/fbtest-artifacts/Build report (final).png>)',
    wake: '**The task board was updated.**',
    duplicate: 'This final text must not be a second bubble.',
    fallback: '**A plain final reply.**',
    blankFallback: '**No update was sent.**',
    taskboard: 'fishball-taskboard',
    taskboardKey: 'fishball-taskboard:message-user',
    taskboardInput: 'Review the task board.',
    arg: 'message', meta: 'fishballMessage',
  }),
  grouping: Object.freeze({
    short: '**Ready.**',
    long: ['## Build report', 'The build finished successfully.', '- All checks passed', '- No changes are required'].join('\n\n'),
    narration: 'I found the schedule. I will check it once more.',
    call: 'tool/call', result: 'tool/result',
  }),
  cancelBudgetMs: 10_000, pollMs: 25,
}
const OPTIONS = { timeout: 120_000 }
const step = (...texts) => texts.map((text) => ({ text }))
const eventsOf = (journal, type) => journal.filter((event) => event.type === type)
const hasWelcome = ({ system, last }) => [system, ...last.map(({ text }) => text)].some((text) => F.welcome.test(text))
const welcomeAdmissions = (journal) => eventsOf(journal, CORE_WORLD.userMessage).filter(({ data }) => data.content.some(({ text }) => typeof text === 'string' && F.welcome.test(text))).map(({ seq }) => seq)

async function manager(t, extension) {
  const h = await bootCore(undefined, { profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } }, extension })
  t.after(() => h.stop())
  await h.call('mutate', { ns: CORE_WORLD.core, ops: [{ op: 'set', path: FISHBALL_MODEL.path, value: { provider: FAKE.provider, model: FAKE_MODELS.b } }] })
  const opened = await post(h, F.route)
  assert.ok(opened.status >= 200 && opened.status < 300, opened.text)
  const { sessionId, directReply } = opened.json
  assert.ok(sessionId)
  return { h, sessionId, directReply }
}

async function restartManager(t, { h, sessionId, directReply }) {
  await h.stop()
  const restarted = await bootCore(h.home)
  t.after(() => restarted.stop())
  const resumed = await post(restarted, F.route)
  assert.equal(resumed.json?.sessionId, sessionId, 'restart must preserve the same manager session')
  assert.deepEqual(resumed.json.directReply, directReply, 'boundary must survive restart')
  return { h: restarted, sessionId, directReply }
}

const journalOf = ({ h, sessionId }) => h.call('logEvents', { sessionId })
const send = ({ h, sessionId }, scripts, text = F.input) => h.call('turn', { sessionId, scripts, text })
const messageTool = (message) => ({ tool: F.messageTool, args: { [F.delivery.arg]: message } })
const noticeSource = (pluginId) => ({ kind: F.background.noticeKind, form: F.background.noticeForm, pluginId })

async function stopBeforeReply({ h, sessionId }, scripts = []) {
  await h.call('startTurn', { sessionId, text: F.input, scripts, holdAt: scripts.length + 1 })
  assert.ok(await until(() => h.call('held', { sessionId }), F.cancelBudgetMs, F.pollMs), 'turn never reached the held model request')
  await h.call('stopTurn', { sessionId })
}

async function admit({ h, sessionId }, source, text, scripts) {
  const before = (await h.call('requests', { sessionId })).length
  await h.call('queue', { sessionId, scripts })
  await h.call('steerFrom', { sessionId, source, text })
  await h.call('idle', { sessionId })
  const requests = await h.call('requests', { sessionId, from: before })
  assert.ok(requests.length, 'the scripted input must reach a model turn')
  return requests
}

function selectedReplies(journal) {
  return eventsOf(journal, F.marker).map(({ seq, data: { turn, assistantSeq } }) => {
    const ended = eventsOf(journal, F.end).find((event) => event.data.turn === turn)
    assert.equal(ended?.data.reason.kind, 'completed', 'only completed turns have a selection')
    const terminal = eventsOf(journal, F.assistant).filter((event) => event.data.turn === turn).at(-1)
    assert.ok(assistantSeq === terminal?.seq && assistantSeq < ended.seq && ended.seq < seq, 'selection follows completion and refers to its terminal step')
    return terminal.data.message.content.filter(({ type }) => type === 'text').map(({ text }) => text)
  })
}

test('direct reply: preparing a manager is silent and only a completed owner reply consumes the welcome', OPTIONS, async (t) => {
  const world = await manager(t)
  const { h, sessionId, directReply } = world
  assert.deepEqual(eventsOf(await journalOf(world), F.start), [], 'opening chat must not synthesize a setup turn')
  assert.equal(directReply?.version, F.version)
  assert.equal(directReply.sessionId, sessionId)
  assert.equal(directReply.lastLegacyTurn, 0)
  const [event] = await admit(world, F.connector, F.worker, [step(F.worker)])
  assert.equal(hasWelcome(event), false, 'an event can report its outcome, not introduce Fishball')

  await stopBeforeReply(world)
  assert.deepEqual(selectedReplies(await journalOf(world)), [[F.worker]])

  const [first] = await send(world, [step(F.intro)])
  assert.match(first.system, F.sendMarkdown)
  assert.ok(hasWelcome(first), 'Stop did not consume the welcome')
  assert.ok(first.tools.includes(F.cardTool), 'questions still use cards')
  assert.ok(first.tools.includes(F.messageTool), 'the coordinator can send a message')
  const introductions = welcomeAdmissions(await journalOf(world))
  await send(world, [step(F.finalA)])
  assert.deepEqual(welcomeAdmissions(await journalOf(world)), introductions, 'do not admit fresh welcome context after a completed owner reply')
  const expected = [[F.worker], [F.intro], [F.finalA]]
  assert.deepEqual(selectedReplies(await journalOf(world)), expected)

  const replay = await restartManager(t, world)
  assert.deepEqual(selectedReplies(await journalOf(replay)), expected)
  await send(replay, [step(F.finalB)])
  assert.deepEqual(welcomeAdmissions(await journalOf(replay)), introductions, 'the persisted conversation has already been introduced')
})

test('direct reply: admitted origin and terminal step select chat without altering native history', OPTIONS, async (t) => {
  const world = await manager(t)
  const { h, sessionId, directReply } = world
  const draftWithTool = [...step(F.draft), { tool: F.listTool, args: {} }]
  assert.equal((await send(world, [draftWithTool, step(F.finalA, F.finalB)])).length, 2)
  assert.equal((await send(world, [draftWithTool, step(F.blank)])).length, 2, 'blank terminal step followed a real draft')
  const [unknown, recovered] = await send(world, [[{ tool: F.unknownTool, args: {} }], step(F.finalB)])
  assert.equal(unknown.tools.includes(F.unknownTool), false)
  assert.ok(recovered.last.some(({ role, isError }) => role === 'tool' && isError), 'an unknown call must not execute')

  // Identical user-role prose is not proof of who admitted it.
  await admit(world, F.routine, F.input, [step(F.quiet)])
  await admit(world, F.scheduleChange, F.input, [step(F.quiet)])
  await send(world, [[{ text: F.draft, finish: 'max-tokens' }]])
  await send(world, [[{ fail: F.continuableError }]])
  const beforeRetry = await journalOf(world)
  assert.deepEqual(selectedReplies(beforeRetry), [[F.finalA, F.finalB], [F.finalB]], 'only the two successful owner finals qualify so far')
  const before = beforeRetry.at(-1).seq
  await h.call('resetScript', { sessionId, scripts: [step(F.finalA)] })
  assert.equal((await h.call('continueAsOwner', { sessionId, requestId: F.retryId })).accepted, true)
  await h.call('idle', { sessionId })
  const continuation = (await journalOf(world)).filter((event) => event.seq > before)
  assert.ok(eventsOf(continuation, CORE_WORLD.userMessage).some(({ data }) => data.source?.kind === 'retry' && data.source.rpcId === F.retryId), 'DSH must admit the native owner continuation')
  assert.deepEqual(selectedReplies(continuation), [[F.finalA]])

  const persisted = await journalOf(world)
  assert.ok(eventsOf(persisted, F.assistant).some(({ data }) => data.message.content.some(({ text }) => text === F.draft)), 'process text is not erased from native history')
  assert.deepEqual((await h.request(F.route)).json.directReply, directReply, 'boundary does not move when history grows')
  const ordinary = await h.call('create')
  await send({ h, ...ordinary }, [step(F.finalA)])
  assert.equal(eventsOf(await journalOf({ h, ...ordinary }), F.marker).length, 0, 'the manager policy does not affect another DSH session')
})

test('direct reply: coordinator selects short and long Markdown after tool activity, not between calls', OPTIONS, async (t) => {
  const world = await manager(t)
  const { short, long, narration, call, result } = F.grouping
  const tool = { tool: F.listTool, args: {} }
  await send(world, [[tool], step(short)])
  await send(world, [[tool], [...step(narration), tool], step(long)])

  const journal = await journalOf(world)
  const calls = eventsOf(journal, call).filter(({ data }) => data.name === F.listTool)
  const outputs = eventsOf(journal, result).filter(({ data }) => calls.some(({ data: toolCall }) => toolCall.callId === data.message.source.callId))
  const between = eventsOf(journal, F.assistant).find(({ data }) => data.message.content.some(({ text }) => text === narration))
  assert.deepEqual(calls.map(({ data }) => data.turn), [1, 2, 2], 'one real call in the first turn, two in the next')
  assert.equal(outputs.length, calls.length, 'each coordinator call ran to a result')
  assert.ok(outputs[1].seq < between?.seq && between.seq < calls[2].seq, 'narration is between executions, not the final reply')
  assert.deepEqual(selectedReplies(journal), [[short], [long]], 'exactly the two completed replies qualify, in turn order')
})

test('U01-3: Stop after tool execution preserves delivery and native history without selecting a draft', OPTIONS, async (t) => {
  const world = await manager(t)
  const { first, duplicate, meta } = F.delivery
  await send(world, [[messageTool(first)], step(duplicate)])
  await stopBeforeReply(world, [[...step(F.draft), { tool: F.listTool, args: {} }]])

  const journal = await journalOf(world)
  const ended = eventsOf(journal, F.end).at(-1)
  assert.deepEqual(ended.data.reason, { kind: 'aborted', reason: { kind: 'user' } })
  const interrupted = journal.filter(({ data }) => data?.turn === ended.data.turn)
  const draft = eventsOf(interrupted, F.assistant).find(({ data }) => data.message.content.some(({ text }) => text === F.draft))
  const call = eventsOf(interrupted, F.grouping.call).find(({ data }) => data.name === F.listTool)
  assert.ok(call, 'the interrupted turn must include the native lookup')
  const results = eventsOf(journal, F.grouping.result)
  const result = results.find(({ data }) => data.message.source.callId === call.data.callId)
  assert.ok(draft?.seq < result?.seq && result.seq < ended.seq && !result.data.message.isError, 'the owner stopped after a draft and successful tool result')
  assert.deepEqual(results.flatMap(({ data }) => data.meta?.[meta] ?? []), [first])
  assert.deepEqual(selectedReplies(journal), [], 'neither the already answered turn nor the stopped turn earns a fallback')
})

test('message_user: coordinator calls persist separately and suppress only their own finals', OPTIONS, async (t) => {
  const world = await manager(t)
  const { h, sessionId } = world
  const D = F.delivery
  const finish = step(D.duplicate)
  await send(world, [[messageTool(D.first)], [messageTool(D.image)], finish])
  await send(world, [[messageTool(D.image)], finish])

  const schema = await h.call('toolSpec', { sessionId, name: F.messageTool })
  assert.equal(schema?.parameters?.properties?.[D.arg]?.type, 'string', 'the native coordinator receives a text argument')
  assert.ok(schema.parameters.required.includes(D.arg), 'the Markdown argument is required')

  await h.call('queue', { sessionId, scripts: [[messageTool(D.wake)], finish] })
  const receipt = await h.call('managerNotify', { pluginId: D.taskboard, dedupeKey: D.taskboardKey, text: D.taskboardInput, wake: true })
  assert.equal(receipt.status, F.background.queued)
  await waitForInput(world, D.taskboardInput)
  await send(world, [step(D.fallback)])
  await send(world, [[messageTool(F.blank)], step(D.blankFallback)])

  const ordinary = await h.call('create')
  const [ordinaryRequest] = await send({ h, ...ordinary }, [step(D.fallback)])
  assert.ok(!ordinaryRequest.tools.includes(F.messageTool), 'only the coordinator gets the send tool')

  const journal = await journalOf(world)
  const wakeInput = eventsOf(journal, CORE_WORLD.userMessage).find(({ data }) => data.content.some(({ text }) => text === D.taskboardInput))
  assertWake(wakeInput?.data, D.taskboard, 'the task-board wake must be admitted as non-owner input')
  const { call, result } = F.grouping
  const calls = eventsOf(journal, call).filter(({ data }) => data.name === F.messageTool)
  const expected = [[1, D.first], [1, D.image], [2, D.image], [3, D.wake]]
  assert.deepEqual(calls.map(({ data }) => [data.turn, JSON.parse(data.arguments)[D.arg]]), [...expected, [5, F.blank]])
  const wakeStart = eventsOf(journal, F.start).find(({ data }) => data.turn === calls[3].data.turn)
  assert.ok(wakeStart?.seq <= wakeInput.seq && wakeInput.seq < calls[3].seq, 'the third turn sends in response to the task-board wake')
  const byCallId = new Map(eventsOf(journal, result).map(({ data }) => [data.message.toolCallId, data]))
  const messages = calls.flatMap(({ data: { callId, turn } }) => {
    const outcome = byCallId.get(callId)
    assert.ok(outcome, 'every requested send settles in the native log')
    const markdown = outcome.meta?.[D.meta]
    if (markdown === undefined) return []
    assert.ok(!outcome.message.isError, 'a delivered send executed successfully')
    assert.equal(JSON.parse(outcome.message.content.map(({ text }) => text).join('')).shown, true)
    return [[turn, markdown]]
  })
  assert.deepEqual(messages, expected, 'successful sends preserve the exact Markdown, including repeated text and image paths; a blank never delivers')
  assert.deepEqual(eventsOf(journal, F.assistant).filter(({ data }) => data.message.content.some(({ text }) => text === D.duplicate))
    .map(({ data }) => data.turn), [1, 2, 3], 'the duplicate finals exist in native history')
  assert.deepEqual(selectedReplies(journal), [[D.fallback], [D.blankFallback]], 'only turns without a delivery publish their eligible final')

  const replay = await restartManager(t, world)
  const restored = await journalOf(replay)
  assert.deepEqual(eventsOf(restored, result).filter(({ data }) => data.meta?.[D.meta] !== undefined),
    eventsOf(journal, result).filter(({ data }) => data.meta?.[D.meta] !== undefined), 'all deliveries survive reopening the manager journal')
  assert.deepEqual(selectedReplies(restored), [[D.fallback], [D.blankFallback]])
})

async function waitForInput(world, text, after = 0) {
  assert.ok(await until(async () => eventsOf(await journalOf(world), CORE_WORLD.userMessage)
    .some(({ seq, data }) => seq > after && data.content.some((part) => part.text === text)), F.cancelBudgetMs, F.pollMs), 'wake input not admitted: ' + text)
  await world.h.call('idle', { sessionId: world.sessionId })
}

function assertWake(message, pluginId, description) {
  assert.equal(message?.source?.kind, WAKE_SOURCE.kind, description)
  assert.deepEqual(decodeWakeSource(message).map(({ source, origin }) => [source, origin]), [[pluginId, originOfProducer(pluginId)]], description)
}

async function wakeWithTool(world, pluginId) {
  const { h, sessionId } = world
  const B = F.background
  const before = (await journalOf(world)).at(-1).seq
  await h.call('queue', { sessionId, scripts: [[{ tool: F.listTool, args: {} }], step(B.final)] })
  const receipt = await h.call('managerNotify', { pluginId, dedupeKey: pluginId + ':direct-reply', text: B.raw, wake: true })
  assert.equal(receipt.status, B.queued, 'the manager must accept the wake')
  await waitForInput(world, B.raw, before)

  const events = (await journalOf(world)).filter(({ seq }) => seq > before)
  return toolReplies(events, pluginId, B.raw)
}

function toolReplies(events, pluginId, expected) {
  const B = F.background
  const origins = eventsOf(events, CORE_WORLD.userMessage).filter(({ data }) => data.content.some(({ text }) => pluginId === B.pending ? text?.includes(expected) : text === expected))
  assert.equal(origins.length, 1, 'this background notice must have reached the model')
  assertWake(origins[0].data, pluginId)
  assert.equal(eventsOf(events, CORE_WORLD.userMessage).some(({ data }) => data.source?.kind === 'user'), false, 'an owner input must not make this wake eligible')
  const [call, ...more] = eventsOf(events, F.grouping.call)
  assert.equal(call?.data.name, F.listTool)
  assert.deepEqual(more, [], 'one tool call, not a second tool step')
  const result = eventsOf(events, F.grouping.result).find(({ data }) => data.message.source.callId === call.data.callId)
  assert.ok(result && !result.data.message.isError, 'the read-only tool must have run successfully')
  const [end] = eventsOf(events, F.end)
  assert.equal(end?.data.reason.kind, 'completed')
  const terminal = eventsOf(events, F.assistant).at(-1)
  assert.ok(result.seq < terminal?.seq && terminal.seq < end.seq, 'the final answer is after the tool and before turn close')
  assert.deepEqual(terminal.data.message.content.map(({ text }) => text), [B.final], 'a complete terminal reply exists in native history')
  return selectedReplies(events)
}

test('direct reply: a pending-request reminder publishes its short final Markdown after a tool call; restarting keeps older untagged permission reminders private and preserves the new reply', OPTIONS, async (t) => {
  const B = F.background
  const world = await fixture(t)
  world.directReply = (await post(world.h, F.route)).json.directReply
  const legacy = noticeSource(B.pending)
  // Admit the historical source shape through DSH; today's manager.notify only generates new notices.
  await admit(world, legacy, B.raw, [step(B.final)])
  const history = await journalOf(world)
  const oldInput = eventsOf(history, CORE_WORLD.userMessage).find(({ data }) => data.content.some(({ text }) => text === B.raw))
  assert.deepEqual(oldInput?.data.source, legacy, 'the older turn has no new delivery metadata')
  assert.deepEqual(eventsOf(history, F.assistant).at(-1)?.data.message.content.map(({ text }) => text), [B.final], 'the old final is real, but was private')
  assert.equal(eventsOf(history, F.end).at(-1)?.data.reason.kind, 'completed')
  assert.deepEqual(selectedReplies(history), [], 'a matching plugin id alone cannot publish a final')

  // Even a traced extension named after the internal producer cannot submit its reminders.
  await assert.rejects(world.h.call('managerNotify', { pluginId: B.pending, dedupeKey: B.pending, text: B.raw, wake: true }), (error) => error.info?.code === 'wake-invalid')
  await world.manager('queue', { scripts: [step(F.blank), [{ tool: F.listTool, args: {} }], step(B.final)] })
  await world.remote.enqueue(mailboxEvent(EVENT_TYPE.message, { text: FIX.eventText, images: [] }))
  assert.ok(await until(async () => (await journalOf(world)).some(({ data }) => data?.content?.some?.((part) => part.text?.includes(FIX.approvalId))), FIX.waitMs, FIX.pollMs))
  await world.manager('idle')
  const journal = await journalOf(world)
  const trigger = eventsOf(journal, F.start)[eventsOf(history, F.start).length + 1]
  assert.deepEqual(toolReplies(journal.filter(({ seq }) => seq >= trigger.seq), B.pending, FIX.approvalId), [[B.final]], 'the pending permission report must be selected for a bubble')
  const replay = await restartManager(t, world)
  const restored = await journalOf(replay)
  const oldFinalSeq = eventsOf(history, F.assistant).at(-1).seq
  assert.ok(eventsOf(restored, F.assistant).some(({ seq }) => seq === oldFinalSeq), 'the private final is still present in native history')
  assert.ok(eventsOf(restored, F.marker).every(({ data }) => data.assistantSeq !== oldFinalSeq), 'cold replay must not backfill old private text')
  assert.deepEqual(selectedReplies(restored), [[B.final]], 'the same text from the new delivery appears exactly once after restart')

  const [firstOwner] = await send(replay, [step(F.intro)])
  assert.ok(firstOwner && hasWelcome(firstOwner), 'background replies cannot consume the first owner welcome')
})

test('direct reply: a heartbeat, taskboard wake and generic notice cannot publish even identical final Markdown', OPTIONS, async (t) => {
  const B = F.background
  const world = await manager(t)
  for (const pluginId of B.quietPlugins) {
    assert.deepEqual(await wakeWithTool(world, pluginId), [], pluginId + ' must remain quiet')
  }
})

test('direct reply: only an admitted Mail wake selects a chat report', OPTIONS, async (t) => {
  const world = await manager(t, F.mail.extension)
  const { h, sessionId } = world
  const notice = { pluginId: MAIL_WORLD.pluginId, dedupeKey: F.mail.key, text: F.mail.raw, wake: true }
  const policy = (value) => h.call('mailPolicy', { value })
  const submit = (input = notice) => h.call('managerNotify', input)
  const idle = () => h.call('idle', { sessionId })
  const requests = () => h.call('requests', { sessionId })

  await policy(MAIL_WORLD.modes.handoffOnly)
  assert.deepEqual(await submit(), F.mail.queued)
  assert.ok(await until(async () => (await h.call('mailDecisions')).some(({ phase }) => phase === 'admission'), F.cancelBudgetMs, F.pollMs))
  await policy(MAIL_WORLD.modes.deny)
  await h.call('refreshMailPolicy')
  assert.equal(await h.call('mailDelivery', { dedupeKey: notice.dedupeKey }), F.mail.pending)
  await idle()
  assert.deepEqual(await requests(), [], 'revoked mail must not reach the model')
  assert.deepEqual(selectedReplies(await journalOf(world)), [], 'held mail must not select output')

  await policy(MAIL_WORLD.modes.allow)
  await h.call('queue', { sessionId, scripts: [step(F.mail.report)] })
  await h.call('refreshMailPolicy')
  await waitForInput(world, F.mail.raw)
  assert.equal(await h.call('mailDelivery', { dedupeKey: notice.dedupeKey }), F.mail.admitted)
  const [mailRequest] = await requests()
  assert.match(mailRequest.system, F.mail.chatOnly, 'mail keeps its chat-only guard')
  const expected = [[F.mail.report]]
  assert.deepEqual(selectedReplies(await journalOf(world)), expected, 'select the final report, not the raw notice')

  // Identical text, even after real Mail admission, does not qualify an unrelated plugin turn.
  await h.call('queue', { sessionId, scripts: [step(F.mail.report)] })
  assert.equal((await submit({ ...notice, pluginId: MAIL_WORLD.legacyId, dedupeKey: MAIL_WORLD.legacyId })).status, F.mail.queued.status)
  await waitForInput(world, F.mail.raw, (await journalOf(world)).find(({ type }) => type === F.marker).seq)
  assert.equal((await requests()).length, 2, 'the unrelated notice must actually get a model turn')
  assert.deepEqual(selectedReplies(await journalOf(world)), expected, 'no new chat selection for the unrelated plugin')
})
