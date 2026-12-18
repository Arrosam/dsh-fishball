/**
 * L04 batched completion facts on core's side (split task L04, DESIGN §41.2 L04/B04/L02; lead's requirements 2026-12-19).
 * Written from the requirements only: two board completion facts approved inside one quiet window reach main as ONE
 * message/turn; each task ID appears once; each member settles on its own; repeating a publication and re-checking
 * leaves one member; identical retries reuse the original key while a conflicting reuse is refused; a later
 * independent approval with a new decision key wakes again after the batch settled. Uses the real queue, driver,
 * assembleWake/buildWakeMessage and a real in-process manager session, with the quiet window set through the
 * existing delaySeconds setting and a fake clock; only the board's source view is a minimal origin stand-in here
 * (the board's own rendering is exercised in fishball-taskboard's L04 rows).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { INPROC, openInproc } from './manager/inproc.mjs'
import { EDGE, SECOND, START, WINDOW, keys, observations, progress } from './manager/wake-world.mjs'
import { durableQueue } from './recon-queue.mjs'

const load = (name) => importBound(path.resolve(import.meta.dirname, '../src/wake-queue', name))
const { emptyQueueState, openWakeStore } = await load('store.js')
const { createWakeQueue } = await load('queue.js')
const { createWakeDriver } = await load('driver.js')
const { buildWakeMessage } = await load('message.js')

const BOARD = Object.freeze({ origin: WAKE_ORIGIN.board, source: 'fishball-taskboard', wake: true })
const countOf = (text, needle) => String(text).split(needle).length - 1
const contentText = (message) => message.content.map(({ text }) => text).join('\n')
const FOLLOW_UP = Object.freeze([
  'Why now:', 'Clears when:', 'If nothing applies yet:', 'ending the turn',
  'taskboard_read', 'taskboard_attach', 'taskboard_write_watch_hook', 'taskboard_step', 'session_start', 'session_message',
])

/** One board completion fact: source key owner:<reviewId>, wake addressed to main, naming its task. */
const fact = ({ taskId, reviewId }, summary = 'Completion fact for task ' + taskId + '.') => ({
  ...BOARD, key: 'owner:' + reviewId, summary, payloadRef: { taskIds: [taskId], reviewId },
})

/** In-memory durable queue store with the injected clock and the existing quiet-window setting. */
async function queueOf(t, delaySeconds) {
  const disk = { value: emptyQueueState(), delay: delaySeconds }
  const global = {
    get: () => structuredClone(disk.value),
    async set(next) { disk.value = structuredClone(next) },
  }
  const ctx = { storage: { domain: { open: async () => ({ global, close() {} }) } } }
  const store = await openWakeStore(ctx, { defineDomain: (spec) => spec })
  const queue = createWakeQueue({ store, delaySeconds: () => disk.delay, now: () => Date.now() })
  t.after(() => queue.close())
  return { disk, queue }
}

/** A real in-process manager, the real queue and its sole driver, with a minimal board-origin source view. */
async function host(t, { delaySeconds = WINDOW / SECOND } = {}) {
  const world = await openInproc(t)
  const live = await world.activate()
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START })
  const { queue } = await queueOf(t, delaySeconds)
  const driver = createWakeDriver({ queue, activate: world.activate, now: () => Date.now() })
  const settled = []
  const unregister = driver.registerSource({
    origin: WAKE_ORIGIN.board,
    isCurrent: () => true,
    settle: async (record, outcome) => { settled.push({ key: record.key, outcome }); await setImmediate() },
  })
  t.after(() => { unregister(); driver.close() })
  await driver.prepare(live)
  await driver.bind(live)
  await driver.start()
  const observed = observations(t, live, world.state.requests, world.p[INPROC.llm].createUserMessage)
  return {
    ...observed, world, live, queue, driver, settled,
    enqueue: (events) => queue.enqueue([events].flat().map((event) => ({ ...BOARD, ...event }))),
  }
}

const A = Object.freeze({ taskId: 't_fbtest_l04_alpha', reviewId: 'review:fbtest-l04-alpha' })
const B = Object.freeze({ taskId: 't_fbtest_l04_beta', reviewId: 'review:fbtest-l04-beta' })

test('L04-C1: two board completion facts inside one quiet window produce one main turn/message, each task ID once, no process instructions, and both members settle', async (t) => {
  const w = await host(t)
  await w.enqueue(fact(A))
  await w.tick(4 * SECOND)
  await w.turns(0)
  await w.enqueue(fact(B))
  await w.tick(WINDOW - EDGE)
  await w.turns(0)
  await w.tick(EDGE)
  await w.turns(1)
  const messages = w.wakes()
  assert.equal(w.world.state.requests.length, 1, 'exactly one main turn request')
  assert.equal(messages.length, 1, 'exactly one main wake message: ' + JSON.stringify(messages))
  const [message] = messages
  assert.deepEqual(keys(message), ['owner:' + A.reviewId, 'owner:' + B.reviewId], 'one item per approval, in queue order')
  const text = contentText(message)
  assert.equal(countOf(text, A.taskId), 1, 'task A ID exactly once: ' + text)
  assert.equal(countOf(text, B.taskId), 1, 'task B ID exactly once: ' + text)
  for (const phrase of FOLLOW_UP) assert.ok(!text.includes(phrase), 'no follow-up instruction (' + phrase + '): ' + text)
  await progress(() => w.settled.length >= 2)
  const settled = w.settled.map(({ key, outcome }) => [key, outcome]).sort()
  assert.deepEqual(settled, [['owner:' + A.reviewId, 'admitted'], ['owner:' + B.reviewId, 'admitted']], 'each original member settles once as admitted')
  assert.deepEqual(w.queue.pending(), [], 'nothing left pending after settlement')
  await w.tick(WINDOW * 2)
  await w.turns(1)
  assert.equal(w.wakes().length, 1, 'no second message after the batch settled')
})

test('L04-C3: repeat publication and queue re-check leave one member; retries settle each member once; a later approval with a new key wakes independently', async (t) => {
  const w = await host(t)
  const first = fact(A)
  const second = fact(B)
  await w.enqueue([first, second])
  await w.enqueue([first, second]) // a retried publication of the same approvals
  w.driver.recheck()
  await setImmediate()
  assert.deepEqual(w.queue.pending().map(({ key }) => key), ['owner:' + A.reviewId, 'owner:' + B.reviewId], 'duplicate publication and re-check leave one member each')
  await w.tick(WINDOW - EDGE)
  await w.turns(0)
  await w.tick(EDGE)
  await w.turns(1)
  const messages = w.wakes()
  assert.equal(messages.length, 1, 'one main message for the batch')
  assert.deepEqual(keys(messages[0]), ['owner:' + A.reviewId, 'owner:' + B.reviewId])
  const firstText = contentText(messages[0])
  assert.equal(countOf(firstText, A.taskId), 1, 'task A once: ' + firstText)
  assert.equal(countOf(firstText, B.taskId), 1, 'task B once: ' + firstText)
  await progress(() => w.settled.length >= 2)
  const once = (key) => w.settled.filter((entry) => entry.key === key)
  for (const [entry, outcome] of [[A, 'admitted'], [B, 'admitted']]) {
    assert.equal(once('owner:' + entry.reviewId).length, 1, 'member settles once, not treated as the other\'s duplicate: ' + entry.taskId)
    assert.equal(once('owner:' + entry.reviewId)[0].outcome, outcome)
  }
  // A terminal duplicate publication re-checked later leaves no member and starts no turn.
  await w.enqueue(fact(A))
  w.driver.recheck()
  await setImmediate()
  assert.deepEqual(w.queue.pending(), [], 'a settled publication is not re-queued')
  await w.tick(WINDOW * 2)
  await w.turns(1)
  assert.equal(w.wakes().length, 1, 'no duplicate wake from a repeat publication')
  // After the batch settled, a later independent approval with a new decision key wakes again (same task ID is not permanently deduped).
  const later = Object.freeze({ taskId: A.taskId, reviewId: 'review:fbtest-l04-alpha-second' })
  await w.enqueue(fact(later))
  await w.tick(WINDOW - EDGE)
  await w.turns(1)
  await w.tick(EDGE)
  await w.turns(2)
  const next = w.wakes()[1]
  assert.deepEqual(keys(next), ['owner:' + later.reviewId], 'the new approval key starts a new wake')
  const laterText = contentText(next)
  assert.equal(countOf(laterText, later.taskId), 1, 'the new completion fact names its task once: ' + laterText)
  assert.equal(countOf(laterText, B.taskId), 0, 'the earlier batch is not repeated')
  await progress(() => w.settled.length >= 3)
  assert.equal(w.settled.filter((entry) => entry.key === 'owner:' + later.reviewId).length, 1, 'the new member settles once')
  assert.equal(w.settled.filter((entry) => entry.key === 'owner:' + A.reviewId).length, 1, 'the earlier member is not settled again')
  assert.equal(w.settled.filter((entry) => entry.key === 'owner:' + B.reviewId).length, 1, 'the other earlier member is not settled again')
  // And an unrelated later approval (another task, another decision) independently triggers its own wake.
  const C = Object.freeze({ taskId: 't_fbtest_l04_gamma', reviewId: 'review:fbtest-l04-gamma' })
  await w.enqueue(fact(C))
  await w.tick(WINDOW - EDGE)
  await w.turns(2)
  await w.tick(EDGE)
  await w.turns(3)
  assert.deepEqual(keys(w.wakes()[2]), ['owner:' + C.reviewId])
  assert.equal(countOf(contentText(w.wakes()[2]), C.taskId), 1)
})

test('L04-C-key: identical retries reuse the original key; a conflicting publication under that key is refused and changes nothing', async (t) => {
  const w = await host(t)
  const original = fact(A)
  await w.enqueue(original)
  await w.enqueue(original)
  assert.equal(w.queue.pending().length, 1, 'identical retry is the same occurrence')
  assert.equal(w.queue.pending()[0].key, 'owner:' + A.reviewId)
  await assert.rejects(
    w.enqueue({ ...original, summary: 'Completion fact for a different task.' }),
    (error) => error?.code === 'wake-conflict',
    'same key with different content is refused',
  )
  assert.deepEqual(w.queue.pending().map(({ key, summary }) => [key, summary]), [['owner:' + A.reviewId, original.summary]], 'a refused conflicting retry changes nothing')
  await w.tick(WINDOW - EDGE)
  await w.turns(0)
  await w.tick(EDGE)
  await w.turns(1)
  assert.deepEqual(keys(w.wakes()[0]), ['owner:' + A.reviewId])
  await progress(() => w.settled.length >= 1)
  assert.deepEqual([w.settled[0].key, w.settled[0].outcome], ['owner:' + A.reviewId, 'admitted'])
})

test('L04-C-assemble: assembleWake hands each board member the batch siblings and renders each completion fact once with no extra instructions', async () => {
  const { queue } = durableQueue()
  const records = [fact(A), fact(B)]
  await queue.enqueue(records.map((record) => ({ origin: WAKE_ORIGIN.board, ...record })))
  const { messageId } = queue.take()
  const members = queue.members(messageId)
  const seen = []
  const message = buildWakeMessage(messageId, members, (record, siblings) => {
    seen.push([record.key, keys({ source: { items: siblings } })])
    return [{ type: 'text', text: record.summary }]
  })
  const order = ['owner:' + A.reviewId, 'owner:' + B.reviewId]
  assert.deepEqual(seen, [[order[0], order], [order[1], order]], 'each member sees the batch siblings in seq order')
  assert.equal(message.content.length, 2, 'one block per member, no extra heading or tail')
  const text = contentText(message)
  assert.equal(countOf(text, A.taskId), 1, 'task A once: ' + text)
  assert.equal(countOf(text, B.taskId), 1, 'task B once: ' + text)
  for (const phrase of FOLLOW_UP) assert.ok(!text.includes(phrase), 'no follow-up instruction (' + phrase + '): ' + text)
})