import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAKE, FAKE_MODELS } from 'fishball-test-helpers/fake-llm'
import { until } from 'fishball-test-helpers/wait'
import { FISHBALL_MODEL } from '../contracts/constants.js'
import { CORE_WORLD, NATIVE_MANAGER, bootCore, post } from './support/core-world.mjs'

// docs/design/direct-reply.md: the model is scripted, but DSH admits the inputs, runs the
// real tool executor, and persists the same events that drive the manager's chat.
const F = {
  route: '/api/fishball/session', version: 1,
  marker: 'plugin:fishball/direct-reply', start: 'turn/start', end: 'turn/end', assistant: 'assistant/message',
  retiredTool: 'message_user', cardTool: 'ask_user', listTool: 'schedule_list',
  welcome: /\b(?:greet|introduce)\w*\b[^.\n]*\b(?:owner|Fishball)\b/i,
  final: /\bfinal\b[^.\n]*\bMarkdown\b|\bMarkdown\b[^.\n]*\bfinal\b/i,
  retryId: 'owner-continue', retryableError: 'EMPTY_RESPONSE', failureResponses: 8,
  connector: { kind: 'fishball-event', events: [{ key: 'worker-finished', eventId: 'worker-finished', type: 'turn-finished', targetId: 'fixture-target' }] },
  routine: { kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-heartbeat' },
  scheduleChange: { kind: 'schedule' },
  input: 'What is the build status?', quiet: 'A routine check happened.', worker: 'The worker verified that the build passed.',
  intro: 'I’m Fishball. What would you like to customize? The build passed.',
  draft: 'I will check the schedule first.', finalA: '**Build passed.**', finalB: '\nNo warnings.',
  blank: ' \t ', staleSend: 'A retired send must stay private.',
  cancelBudgetMs: 10_000, pollMs: 25,
}
const OPTIONS = { timeout: 120_000 }
const step = (...texts) => texts.map((text) => ({ text }))
const eventsOf = (journal, type) => journal.filter((event) => event.type === type)
const hasWelcome = ({ system, last }) => [system, ...last.map(({ text }) => text)].some((text) => F.welcome.test(text))
const welcomeAdmissions = (journal) => eventsOf(journal, CORE_WORLD.userMessage).filter(({ data }) => data.content.some(({ text }) => typeof text === 'string' && F.welcome.test(text))).map(({ seq }) => seq)

async function manager(t) {
  const h = await bootCore(undefined, { profileConfig: NATIVE_MANAGER })
  t.after(() => h.stop())
  await h.call('mutate', { ns: CORE_WORLD.core, ops: [{ op: 'set', path: FISHBALL_MODEL.path, value: { provider: FAKE.provider, model: FAKE_MODELS.b } }] })
  const opened = await post(h, F.route)
  assert.ok(opened.status >= 200 && opened.status < 300, opened.text)
  const { sessionId, directReply } = opened.json
  assert.ok(sessionId)
  return { h, sessionId, directReply }
}

const journalOf = ({ h, sessionId }) => h.call('logEvents', { sessionId })
const send = ({ h, sessionId }, scripts, text = F.input) => h.call('turn', { sessionId, scripts, text })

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

  await h.call('startTurn', { sessionId, text: F.input, holdAt: 1 })
  assert.ok(await until(() => h.call('held', { sessionId }), F.cancelBudgetMs, F.pollMs), 'first owner turn never reached the model')
  await h.call('stopTurn', { sessionId })
  assert.deepEqual(selectedReplies(await journalOf(world)), [[F.worker]])

  const [first] = await send(world, [step(F.intro)])
  assert.doesNotMatch(first.system, new RegExp(F.retiredTool))
  assert.match(first.system, F.final)
  assert.ok(hasWelcome(first), 'Stop did not consume the welcome')
  assert.ok(first.tools.includes(F.cardTool), 'questions still use cards')
  assert.ok(!first.tools.includes(F.retiredTool), 'history is not a callable tool')
  const introductions = welcomeAdmissions(await journalOf(world))
  await send(world, [step(F.finalA)])
  assert.deepEqual(welcomeAdmissions(await journalOf(world)), introductions, 'do not admit fresh welcome context after a completed owner reply')
  const expected = [[F.worker], [F.intro], [F.finalA]]
  assert.deepEqual(selectedReplies(await journalOf(world)), expected)

  await h.stop()
  const restarted = await bootCore(h.home)
  t.after(() => restarted.stop())
  const resumed = await post(restarted, F.route)
  assert.equal(resumed.json?.sessionId, sessionId, 'restart must preserve the same manager session')
  assert.deepEqual(resumed.json.directReply, directReply, 'boundary must survive restart')
  const replay = { h: restarted, sessionId }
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
  const [stale, recovered] = await send(world, [[{ tool: F.retiredTool, args: { message: F.staleSend } }], step(F.finalB)])
  assert.equal(stale.tools.includes(F.retiredTool), false)
  assert.ok(recovered.last.some(({ role, isError }) => role === 'tool' && isError), 'a stale call must not execute')

  // Identical user-role prose is not proof of who admitted it.
  await admit(world, F.routine, F.input, [step(F.quiet)])
  await admit(world, F.scheduleChange, F.input, [step(F.quiet)])
  await send(world, [[{ text: F.draft, finish: 'max-tokens' }]])
  await send(world, Array.from({ length: F.failureResponses }, () => [{ fail: F.retryableError }]))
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
