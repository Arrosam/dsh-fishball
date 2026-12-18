import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { callerHost, impersonator } from './manager/traced-receiver.mjs'
import { setImmediate } from 'node:timers/promises'
import { coreModule, openInproc, INPROC } from './manager/inproc.mjs'
import { keys, event, observations, blockedFlush, composite, START, EDGE, SECOND, WINDOW } from './manager/wake-world.mjs'
import { HOST } from './manager/question-fixture.mjs'
import { WAKE_ORIGIN, WAKE_SOURCE } from 'fishball-shared/wake-source'

const load = (name) => coreModule(path.resolve(import.meta.dirname, '../src/wake-queue', name + '.js'))
const occurrence = (key, origin = 'plugin', wake = true) => ({ ...event(key, wake), origin })

async function storage(t) {
  const { emptyQueueState, openWakeStore } = await load('store')
  const { createWakeQueue } = await load('queue')
  const disk = { value: emptyQueueState(), delay: WINDOW / SECOND }
  const global = {
    get: () => structuredClone(disk.value),
    async set(next) {
      if (disk.fail) throw new Error('storage unavailable')
      disk.value = structuredClone(next)
    },
  }
  const ctx = { storage: { domain: { open: async () => ({ global, close() {} }) } } }
  const open = async () => {
    const store = await openWakeStore(ctx, { defineDomain: (spec) => spec })
    const queue = createWakeQueue({ store, delaySeconds: () => disk.delay, now: () => Date.now() })
    t.after(() => queue.close())
    return queue
  }
  return { disk, open, queue: await open() }
}

/** @param seed - optional `({queue, manager}) => Promise`: durable or inbox state left by an earlier process, laid down before the driver starts. */
async function host(t, seed) {
  const world = await openInproc(t)
  const live = await world.activate()
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START })
  const { queue, disk } = await storage(t)
  await seed?.({ queue, manager: live })
  const { createWakeDriver } = await load('driver')
  const { createDirectChannels } = await load('channels')
  const adapters = await callerHost(t)
  const channels = createDirectChannels(adapters.ctx)
  adapters.publish({ directChannels: channels.service })
  const driver = createWakeDriver({ queue, activate: world.activate, now: () => Date.now(), logger: console, isDirectInput: channels.isDirect })
  t.after(() => driver.close())
  await driver.prepare(live)
  await driver.bind(live)
  await driver.start()
  const { requests } = world.state
  const control = {}
  world.state.onRequest = (request) => control.request?.(request)
  const enqueue = (events) => queue.enqueue([events].flat().map((e) => ({ origin: 'plugin', ...e })))
  return {
    ...observations(t, live, requests, world.p[INPROC.llm].createUserMessage),
    channels, adapters, manager: live, driver, queue, disk, enqueue, requests, control, t, ctx: world.ctx,
  }
}

function scenario(name, run, seconds = WINDOW / SECOND, seed = undefined) {
  test(name, async (t) => {
    const w = await host(t, seed)
    w.disk.delay = seconds
    await run(w)
  })
}

scenario('D2: context cannot arm or restart a deadline; identical retries do not move it either', async ({ enqueue, tick, turns, wakes }) => {
  await enqueue(event('held', false))
  await tick(WINDOW * 2)
  await turns(0)
  await enqueue(event('one'))
  await tick(WINDOW - EDGE)
  await enqueue([event('more', false), event('one')])
  await turns(0)
  await tick(EDGE)
  await turns(1)
  assert.deepEqual(wakes().map(keys), [['held', 'one', 'more']])
  await enqueue(event('one'))
  await tick(WINDOW)
  await turns(1)
})

for (const count of [1, 19, 20, 21, 256]) {
  scenario('one ordered admission, no count cut: ' + count, async ({ enqueue, tick, turns, wakes }) => {
    const burst = Array.from({ length: count }, (_, i) => ({ ...event('item-' + i), payloadRef: { index: i } }))
    await enqueue(burst)
    await tick(WINDOW - EDGE)
    await turns(0)
    await tick(EDGE)
    await turns(1)
    assert.deepEqual(wakes().map(keys), [burst.map(({ key }) => key)])
    const [message] = wakes()
    for (const [i, item] of message.source.items.entries()) {
      assert.equal(item.ref.index, i)
      assert.ok(JSON.stringify(message.content.slice(...item.blocks)).includes(burst[i].summary))
    }
  })
}

scenario('namespace, caller snapshot and conflict: refused arrays cannot leak a prefix', async ({ enqueue, tick, turns, wakes }) => {
  const input = { ...event('same'), payloadRef: { id: 'kept' } }
  const accepted = enqueue(input)
  input.payloadRef.id = 'changed'
  await accepted
  await assert.rejects(enqueue([event('prefix'), input]), { code: 'wake-conflict' })
  const other = event('same', true, 'another-plugin')
  await enqueue(other)
  await tick(SECOND)
  await turns(1)
  const [first, second] = wakes()[0].source.items
  assert.deepEqual(wakes().map(keys), [['same', 'same']])
  assert.equal(first.ref.id, 'kept')
  assert.equal(second.source, other.source)
}, 1)

for (const [channel, at, method] of [[null, WINDOW - EDGE], [null, WINDOW], [null, EDGE, 'steer'], ['QQ', EDGE], ['Matrix', EDGE]]) {
  scenario('D1/D3: ' + (channel ?? 'owner') + ' drains in place at ' + at + ' ms', async ({ enqueue, direct, channels, adapters, inputs, tick, turns, t }) => {
    if (channel) {
      const isDirect = (kind) => channels.isDirect({ source: { kind: 'user', principal: { kind, id: channel } } })
      assert.throws(() => channels.service.registerAdapter.call(impersonator(channel), channel), { code: 'wake-invalid' })
      assert.equal(isDirect(channel), false)
      const { instance } = await adapters.load(channel)
      t.after(instance.directChannels.registerAdapter(channel))
      assert.equal(isDirect(channel), true)
      assert.equal(isDirect(channel.toLowerCase()), false)
    }
    await enqueue([event('context', false), event('pending')])
    // At equality, the direct insertion wins before the timer callback runs.
    t.mock.timers.setTime(Date.now() + at)
    const original = direct(channel, method)
    await turns(1)
    const [context, actual] = inputs()
    assert.deepEqual(keys(context), ['context', 'pending'])
    assert.deepEqual(actual, original)
    await tick(WINDOW + EDGE)
    await turns(1)
    assert.equal(inputs().length, 2)
  })
}

scenario('audit: expiry inside an open turn, restart before idle, then a fresh list after detach', async (w) => {
  const { enqueue, manager, control, requests, tick, turns, wakes } = w
  const entered = Promise.withResolvers()
  const hold = Promise.withResolvers()
  control.request = () => { entered.resolve(); return hold.promise }
  w.direct()
  await entered.promise
  try {
    await enqueue(event('A'))
    await tick(7 * SECOND)
    await enqueue(event('B'))
    await tick(WINDOW)
    await tick(2 * SECOND)
    await enqueue(event('C'))
    await tick(SECOND)
    assert.deepEqual(manager.inbox.nextTurn, [], 'no independent insertion during the open turn')
    assert.equal(requests.length, 1)
  } finally { hold.resolve() }
  await turns(1)
  await tick(9 * SECOND - EDGE)
  await turns(1)
  await tick(EDGE)
  await turns(2)
  assert.deepEqual(wakes().map(keys), [['A', 'B', 'C']])
  await enqueue(event('D'))
  await tick(WINDOW)
  await turns(3)
  assert.deepEqual(wakes().map(keys), [['A', 'B', 'C'], ['D']])
})

scenario('audit: zero delay still excludes maintenance, including the idle continuation race', async (w) => {
  const gate = Promise.withResolvers()
  const job = w.manager.runMaintenance(() => gate.promise)
  try {
    await w.enqueue([event('A'), event('B')])
    await w.tick()
    assert.deepEqual(w.manager.inbox.nextTurn, [])
    assert.deepEqual(w.inputs(), [])
    w.direct()
  } finally { gate.resolve(); await job }
  await w.turns(1)
  assert.deepEqual(w.wakes().map(keys), [['A', 'B']])
  assert.equal(w.inputs().length, 2)
}, 0)

for (const origin of ['heartbeat', 'channel']) {
  scenario('D3: ' + origin + ' ends debounce; later ordinary work joins under maintenance', async (w) => {
    const held = Promise.withResolvers()
    const job = w.manager.runMaintenance(() => held.promise)
    try {
      await w.enqueue(event('before'))
      await w.tick(SECOND)
      const trigger = occurrence('now', origin)
      await w.queue.enqueue(trigger)
      await w.queue.enqueue(trigger)
      await w.enqueue(event('after'))
      await w.tick()
      assert.deepEqual(w.manager.inbox.nextTurn, [])
      assert.deepEqual(w.inputs(), [])
    } finally { held.resolve(); await job }
    await w.turns(1)
    const [message] = w.wakes()
    assert.deepEqual(keys(message), ['before', 'now', 'after'])
    await w.tick(WINDOW)
    await w.turns(1)
  })
}

for (const age of [WINDOW - EDGE, WINDOW, WINDOW + EDGE]) {
  test('restart preserves original deadline after ' + age + ' ms and deduplicates retries', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: START })
    const { disk, open, queue } = await storage(t)
    const first = occurrence('first')
    await queue.enqueue(first)
    await queue.close()
    disk.delay = 1
    t.mock.timers.setTime(START + age)
    const resumed = await open()
    await resumed.enqueue(first)
    assert.equal(resumed.dueAt(), START + WINDOW)
    assert.equal(resumed.pending().length, 1)
    await resumed.enqueue(occurrence('new'))
    assert.equal(resumed.dueAt(), Date.now() + SECOND)
  })
}

test('failed storage explicitly refuses the batch; the next write is independent', async (t) => {
  const { disk, queue } = await storage(t)
  disk.fail = true
  await assert.rejects(queue.enqueue([occurrence('X'), occurrence('Y')]), { code: 'wake-unavailable' })
  disk.fail = false
  await queue.enqueue(occurrence('Z'))
  assert.deepEqual(queue.pending().map(({ key }) => key), ['Z'])
})

scenario('audit: stuck acceptance caller cannot block another producer, erase its work or reserve a later turn', async (w) => {
  const release = Promise.withResolvers()
  const accepted = Promise.withResolvers()
  const caller = w.enqueue(event('A')).then(() => { accepted.resolve(); return release.promise })
  await accepted.promise
  await w.enqueue(event('B', true, 'second-producer'))
  await w.tick(WINDOW)
  await w.turns(1)
  await w.enqueue(event('C'))
  release.resolve()
  await caller
  await w.tick(WINDOW)
  await w.turns(2)
  assert.deepEqual(w.wakes().map(keys), [['A', 'B'], ['C']])
})

scenario('a save changes the next deadline, not a pending window; an obsolete timer cannot flush it', async (w) => {
  await w.enqueue(event('A'))
  w.disk.delay = 1
  await w.tick(SECOND)
  await w.turns(0)
  await w.enqueue(event('B'))
  await w.tick(SECOND)
  await w.turns(1)
  w.disk.delay = WINDOW / SECOND
  await w.enqueue(event('C'))
  await w.tick(WINDOW - EDGE)
  await w.turns(1)
  await w.tick(EDGE)
  await w.turns(2)
  assert.deepEqual(w.wakes().map(keys), [['A', 'B'], ['C']])
})

scenario('audit: blocked admission checkpoint does not block queue commits or reset the wrong timer', async (w) => {
  await blockedFlush(w, () => w.enqueue(event('B')))
})

for (const seconds of [0, 10]) {
  scenario('D6: open answers never wake or ride with unrelated work at delay ' + seconds, async (w) => {
    const answer = { ...occurrence('answer', 'card-answer', false), payloadRef: { sessionId: w.manager.id, deckId: 'round-one' } }
    await w.queue.enqueue(answer)
    await w.tick(WINDOW * 3)
    await w.turns(0)
    await w.enqueue(event('other'))
    await w.tick(WINDOW)
    await w.turns(1)
    w.direct()
    await w.turns(2)
    assert.deepEqual(w.wakes().map(keys), [['other']])
    assert.deepEqual(w.queue.pending().map(({ key }) => key), ['answer'])
  }, seconds)
}

// F02 (DESIGN §41.3): no source view exists for a stored mail-origin record; it never reaches the model.
scenario('D5: a stored mail-origin record without a source view is never exposed and cannot withhold a direct input', async (w) => {
  await w.queue.enqueue([occurrence('mail', 'mail'), occurrence('work')])
  const owner = w.direct()
  await w.turns(1)
  assert.deepEqual(w.inputs().at(-1), owner)
  assert.deepEqual(w.wakes().map(keys), [['work']])
  await w.tick(WINDOW)
  await w.turns(1)
  assert.ok(!JSON.stringify(w.requests).includes('wake-marker:mail'))
})

scenario('D6: an atomic close releases only that round and joins later work at exclusive idle', async (w) => {
  const reply = (key, deckId) => ({ ...occurrence(key, 'card-answer', false), payloadRef: { sessionId: w.manager.id, deckId } })
  const first = reply('one', 'closed')
  const close = { ...occurrence('close', 'deck-close'), payloadRef: first.payloadRef }
  await w.queue.enqueue(first)
  await w.enqueue(event('earlier'))
  await w.tick(WINDOW - EDGE)
  const held = Promise.withResolvers()
  const job = w.manager.runMaintenance(() => held.promise)
  try {
    await w.queue.enqueue([reply('two', 'closed'), close])
    await w.queue.enqueue([close, reply('third', 'open'), occurrence('later')])
    await w.tick()
    assert.deepEqual(w.inputs(), [])
    assert.deepEqual(w.manager.inbox.nextTurn, [])
  } finally { held.resolve(); await job }
  await w.turns(1)
  const [group] = w.wakes()
  assert.deepEqual(keys(group).filter((key) => key !== close.key), ['one', 'earlier', 'two', 'later'])
  assert.deepEqual(w.queue.pending().map(({ key }) => key), ['third'])
  await w.tick(WINDOW)
  await w.turns(1)
})

scenario('D4: separate per-task keys at delay zero enter one message and one end fact', async (w) => {
  const facts = []
  const unsubscribe = w.driver.onTurnEnd((fact) => facts.push(fact))
  const tasks = ['first-task', 'second-task', 'third-task'].map((key) => occurrence(key, 'board'))
  await w.queue.enqueue(tasks)
  await w.turns(1)
  const expected = tasks.map(({ key }) => key)
  assert.deepEqual(w.wakes().map(keys), [expected])
  assert.equal(facts.length, 1)
  assert.equal(facts[0].outcome, 'completed')
  assert.deepEqual(facts[0].admitted.filter(({ origin }) => origin === 'board').map(({ key }) => key), expected)
  unsubscribe()
  w.direct()
  await w.turns(2)
  assert.equal(facts.length, 1)
}, 0)

// ------------------------------------------------------------------ F01: retired Fishball reminders (DESIGN §41.3)
// The retired engine left durable `schedule` records and, after a crash between hand-over and
// admission, composite inbox copies carrying them. Both are laid down as an earlier process left
// them (the store's own writer, before the driver starts); the engine's enqueue path is gone.
// Its records: origin and source `schedule`, key `<sessionId>:<occurrenceId>`, occurrence id `fbr_…`.
const RETIRED = Object.freeze({
  origin: WAKE_ORIGIN.schedule, source: WAKE_SOURCE.legacy.schedule, keySeparator: ':', occurrencePrefix: 'fbr_',
  inbox: 'next-turn', occurrence: 'stale-reminder', summary: 'retired-reminder-marker',
  bornMs: START - 2 * WINDOW, dueAtMs: START - WINDOW, idleSpanMs: 3 * WINDOW,
})
const retired = (sessionId) => {
  const occurrenceId = RETIRED.occurrencePrefix + RETIRED.occurrence
  return { origin: RETIRED.origin, source: RETIRED.source, key: sessionId + RETIRED.keySeparator + occurrenceId,
    wake: true, summary: RETIRED.summary, payloadRef: { occurrenceId } }
}
// Admitted history and model requests, not the log's record of the restored inbox itself.
const admitted = (w, summary) => JSON.stringify([w.manager.session.snapshotEvents().filter(({ type }) => type === HOST.userMessage), w.requests])
  .includes(summary)
const leaked = (w) => admitted(w, RETIRED.summary)

/** Durable records an earlier process left, already past their deadline. Resolves to the stored records. */
async function leftBehind(queue, events) {
  const { appendTo, inputsOf } = await load('queue')
  const records = await queue.update((state) => appendTo(state, inputsOf(events), { timeMs: RETIRED.bornMs, dueAtMs: RETIRED.dueAtMs }))
  assert.equal(records.length, events.length)
  return records
}
const staleSchedule = ({ queue, manager }) => leftBehind(queue, [retired(manager.session.id)])

scenario('F01: a past-due schedule record left by the retired engine never makes the queue due and never reaches the manager', async (w) => {
  assert.equal(w.queue.dueAt(), null)
  await w.tick(RETIRED.idleSpanMs)
  await w.turns(0)
  assert.equal(w.queue.dueAt(), null)
  assert.deepEqual(w.inputs(), [])
  assert.deepEqual(w.manager.inbox.nextTurn, [])
  assert.equal(leaked(w), false)
}, undefined, staleSchedule)

scenario('F01: beside a past-due schedule record, new plugin work keeps its own deadline (not 1 ms early) and is handed alone', async (w) => {
  const at = Date.now()
  await w.enqueue(event('fresh'))
  assert.equal(w.queue.dueAt(), at + WINDOW)
  await w.tick(WINDOW - EDGE)
  await w.turns(0)
  await w.tick(EDGE)
  await w.turns(1)
  assert.deepEqual(w.wakes().map(keys), [['fresh']])
  await w.tick(RETIRED.idleSpanMs)
  await w.turns(1)
  assert.equal(leaked(w), false)
}, undefined, staleSchedule)

for (const work of [true, false]) {
  scenario('F01: an owner input (' + (work ? 'pending work drained in place' : 'nothing else pending') + ') never takes the past-due schedule record', async (w) => {
    if (work) await w.enqueue([event('context', false), event('pending')])
    const original = w.direct()
    await w.turns(1)
    assert.deepEqual(w.inputs().filter(composite).map(keys), work ? [['context', 'pending']] : [])
    assert.deepEqual(w.inputs().at(-1), original)
    await w.tick(RETIRED.idleSpanMs)
    await w.turns(1)
    assert.equal(leaked(w), false)
  }, undefined, staleSchedule)
}

// Decision table: which members the restored copy carries -> what the manager later receives.
// A copy whose members are all current is rebuilt under the same id (same member seqs).
const SCHEDULE_MEMBER = null
for (const [label, members, handed, sameId] of [
  ['plugin only (control)', ['restored'], [['restored']], 1],
  ['plugin and schedule', ['restored', SCHEDULE_MEMBER], [['restored']], 0],
  ['schedule and plugin', [SCHEDULE_MEMBER, 'restored'], [['restored']], 0],
  ['schedule only', [SCHEDULE_MEMBER], [], 0],
]) {
  const copies = {}
  scenario('F01: a restored composite copy carrying ' + label + ' is removed; only current members are handed again', async (w) => {
    await w.turns(handed.length)
    assert.deepEqual(w.wakes().map(keys), handed)
    assert.equal(w.wakes().filter(({ id }) => id === copies.id).length, sameId)
    // The same observation sees a handed member, so its silence on the schedule member is meaningful.
    for (const key of handed.flat()) assert.ok(admitted(w, event(key).summary))
    await w.tick(RETIRED.idleSpanMs)
    await w.turns(handed.length)
    assert.equal(leaked(w), false)
  }, undefined, async ({ queue, manager }) => {
    const records = await leftBehind(queue, members.map((key) => key === SCHEDULE_MEMBER ? retired(manager.session.id) : occurrence(key, WAKE_ORIGIN.plugin)))
    const { messageIdOf } = await load('queue')
    const { buildWakeMessage } = await load('message')
    const copy = buildWakeMessage(messageIdOf(records.map(({ seq }) => seq)), records, () => undefined)
    manager.inbox.append(RETIRED.inbox, copy)
    copies.id = copy.id
    assert.ok(manager.inbox.nextTurn.some(({ id }) => id === copy.id))
  })
}
