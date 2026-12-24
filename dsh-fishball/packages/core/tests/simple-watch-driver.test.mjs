/**
 * Simple watches in core's wake driver (docs/design/simple-watch), from the requirement alone. A check of a board watch goes to an idle
 * session with nothing else to do, at once, or not at all: it is left out ('discarded', never tried again) while that session's turn runs,
 * when other waking work waits, when the owner writes directly, while the lane is held, or when the session cannot be run. It never
 * delays or extends anything else. Real queue and driver, a stand-in agent, a clock the test moves.
 * Techniques: decision table (what the session is doing x what waits), BVA (the quiet window's last millisecond), state transition.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { createWakeQueue } from '../src/wake-queue/queue.js'
import { emptyQueueState } from '../src/wake-queue/store.js'

const { createWakeDriver, WAKE_DRIVER } = await importBound(resolve(import.meta.dirname, '../src/wake-queue/driver.js'))
const SECOND = 1_000
const MINUTE = 60 * SECOND
/** The quiet window of ordinary wakes here. */
const WINDOW = 10 * SECOND
const SESSION = 'session-fbtest-watch'
const TARGETS = Object.freeze({ main: undefined, project: { kind: 'project', sessionId: SESSION }, task: { kind: 'task', sessionId: SESSION } })
const TASK = TARGETS.task
const OUT = 'discarded'
const OWNER = Object.freeze({ id: 'fbtest-owner', role: 'user', content: [{ type: 'text', text: 'fbtest owner words' }], source: { kind: 'user' } })
const { standing: STANDING } = WAKE_DRIVER

/** A clock and its timers, moved by the test. */
class Clock {
  constructor() { this.at = 0; this.pending = new Map(); this.count = 0; this.now = () => this.at; this.timers = { setTimeout: (fn, ms) => this.set(fn, ms), clearTimeout: (handle) => this.pending.delete(handle?.id) } }
  set(fn, ms) { const id = ++this.count; this.pending.set(id, { fn, at: this.at + ms }); return { id, unref() {} } }
  /** To `at`, firing each timer at its own time. */
  async to(at) {
    await quiet()
    for (;;) {
      const next = [...this.pending].filter(([, timer]) => timer.at <= at).sort((a, b) => a[1].at - b[1].at)[0]
      if (next === undefined) break
      this.at = Math.max(this.at, next[1].at)
      this.pending.delete(next[0])
      next[1].fn()
      await quiet()
    }
    this.at = at
  }
}
const quiet = async () => { for (let i = 0; i < 4; i += 1) await setImmediate() }

function standInAgent(clock) {
  const listeners = new Map()
  const log = []
  const waiting = []
  let turn = 0
  const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((fn) => fn(...args)))
  const event = (type, data) => { const entry = { type, seq: log.length + 1, time: clock.now(), data }; log.push(entry); return emit('session/event', agent.session, entry) }
  const agent = {
    id: SESSION, status: 'idle', sends: [], inbox: { nextTurn: [], nextStep: [], remove: () => false },
    session: { id: SESSION, header: { createdAt: 0 }, snapshotEvents: () => [...log] },
    ctx: { on: (name, fn) => { listeners.set(name, [...listeners.get(name) ?? [], fn]); return () => {} } },
    runMaintenance: async (job) => { if (agent.status !== 'idle') throw new Error('fbtest busy'); return job(new AbortController().signal) },
    whenIdle: () => (agent.status === 'idle' ? Promise.resolve() : new Promise((done) => { waiting.push(done) })),
    followup: (message) => { agent.sends.push({ at: clock.now(), message, keys: keysOf(message) }) },
    async begins() { agent.status = 'running'; turn += 1; await emit('agent/status', { agent, status: 'running' }); await event('turn/start', { turn }) },
    /** The step of `messages`; answers the messages it goes in with. */
    async step(messages) {
      const chain = listeners.get('agent/pre-step') ?? []
      const next = (index) => (index < chain.length ? chain[index]({ agent, messages, turn, step: 1, signal: new AbortController().signal }, () => next(index + 1)) : Promise.resolve({ kind: 'enter', messages }))
      const decision = await next(0)
      for (const message of decision.messages) await event('user/message', message)
      return decision.messages
    },
    async ends(reason = { kind: 'completed' }) {
      await event('turn/end', { turn, reason })
      agent.status = 'idle'
      for (const done of waiting.splice(0)) done()
      await emit('agent/status', { agent, status: 'idle' })
      await quiet()
    },
    /** The turn of a message that was handed over. */
    async reads({ message }) { await agent.begins(); await emit('agent/inbox/claimed', { agent, message, turn }); await agent.step([message]); await agent.ends() },
  }
  return agent
}
const keysOf = (message) => (message.source?.items ?? []).map(({ key }) => key)

/** Queue and driver over one session; `bound: false` leaves it without a live agent, as a session that is not loaded. */
async function world(t, { target = TASK, bound = true, activate, standing } = {}) {
  const clock = new Clock()
  let state = emptyQueueState()
  const store = { read: () => state, async commit(reduce) { const { state: next, value } = reduce(state); state = JSON.parse(JSON.stringify(next)); return value }, close() {} }
  const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => WINDOW / SECOND })
  const agent = standInAgent(clock)
  const w = { clock, queue, agent, activations: 0, settled: [], stale: new Set(), target }
  const driver = createWakeDriver({
    queue, now: clock.now, timers: clock.timers, logger: { warn() {} }, isDirectInput: (message) => message === OWNER,
    activate: async (wanted) => { w.activations += 1; return activate?.(w, wanted) }, ...(standing === undefined ? {} : { standing }),
  })
  t.after(() => driver.close())
  for (const origin of [WAKE_ORIGIN.board, WAKE_ORIGIN.plugin]) driver.registerSource({
    origin, isCurrent: ({ key }) => !w.stale.has(key),
    settle: async ({ key }, outcome, _reason, failed) => { w.settled.push([key, outcome, failed === true]) },
  })
  const add = (more) => ({ wake: true, ...(target === undefined ? {} : { target }), ...more })
  Object.assign(w, {
    driver, bind: () => (target === undefined ? driver.bind(agent) : driver.bind(agent, target)),
    check: (key, taskId = 't_fbtest') => add({ origin: WAKE_ORIGIN.board, source: 'fbtest-board', key, summary: 'fbtest check ' + key, payloadRef: { taskIds: [taskId], checkId: 'wa_' + key } }),
    boardWork: (key) => add({ origin: WAKE_ORIGIN.board, source: 'fbtest-board', key, summary: 'fbtest follow-up ' + key, payloadRef: { taskIds: ['t_fbtest'] } }),
    work: (key) => add({ origin: WAKE_ORIGIN.plugin, source: 'fbtest-plugin', key, summary: 'fbtest work ' + key, payloadRef: { key } }),
    answered: () => [
      add({ origin: WAKE_ORIGIN.cardAnswer, source: 'fbtest-cards', key: 'answer', wake: false, summary: 'fbtest answer', payloadRef: { sessionId: SESSION, deckId: 'fbtest-deck' } }),
      add({ origin: WAKE_ORIGIN.deckClose, source: 'fbtest-cards', key: 'close', summary: 'fbtest close', payloadRef: { sessionId: SESSION, deckId: 'fbtest-deck' } }),
    ],
    async enqueue(...events) { await queue.enqueue(events); await quiet() },
    sent: () => agent.sends.map(({ at, keys }) => [at, keys]),
    outcomes: (key) => w.settled.filter(([one]) => one === key).map(([, outcome, failed]) => ({ outcome, failed })),
    pending: () => queue.forTarget(target ?? {}).pending?.().map(({ key }) => key) ?? queue.pending().map(({ key }) => key),
  })
  if (target === undefined) w.pending = () => queue.pending().map(({ key }) => key)
  if (bound) w.bind()
  await driver.start()
  await quiet()
  return w
}
const LEFT_OUT = Object.freeze([{ outcome: OUT, failed: false }])
/** The check `key` is over, was never handed, and nothing tries it again however long one waits. */
async function neverComes(w, key, label) {
  assert.ok(w.outcomes(key).length === 1 && w.outcomes(key)[0].outcome === OUT, label + ': left out once: ' + JSON.stringify(w.settled))
  await w.clock.to(w.clock.now() + 60 * MINUTE)
  assert.equal(w.outcomes(key).length, 1, label + ': settled once')
  assert.ok(!w.agent.sends.some(({ keys }) => keys.includes(key)), label + ': never handed over')
  assert.ok(!w.pending().includes(key), label + ': nothing is left in the queue')
}

for (const [lane, target] of Object.entries(TARGETS)) {
  test('SWD-01 ' + lane + ' lane: a check for an idle session with nothing else to do is handed over at once, without a quiet window, and settles as admitted', async (t) => {
    const w = await world(t, { target })
    await w.clock.to(3 * SECOND)
    await w.enqueue(w.check('c1'))
    assert.deepEqual(w.sent(), [[3 * SECOND, ['c1']]])
    await w.agent.reads(w.agent.sends[0])
    assert.deepEqual(w.outcomes('c1'), [{ outcome: 'admitted', failed: false }])
  })
  test('SWD-02 ' + lane + ' lane: a check that comes while a turn runs is left out, not kept for the turn\'s end; the next one after it is handed over', async (t) => {
    const w = await world(t, { target })
    await w.agent.begins()
    await w.enqueue(w.check('busy'))
    assert.deepEqual(w.outcomes('busy'), LEFT_OUT)
    await w.agent.ends()
    assert.deepEqual(w.sent(), [])
    await w.clock.to(MINUTE)
    await w.enqueue(w.check('free'))
    assert.deepEqual(w.sent(), [[MINUTE, ['free']]])
    await w.agent.reads(w.agent.sends[0])
    await neverComes(w, 'busy', lane)
  })
}

for (const kind of ['work', 'boardWork']) for (const at of [0, 1, WINDOW - 1]) {
  test('SWD-03 an ordinary record (' + kind + ') waits in its quiet window for ' + at + ' ms when a check comes: the check is left out, the record comes at its own deadline, alone', async (t) => {
    const w = await world(t)
    await w.enqueue(w[kind]('w1'))
    await w.clock.to(at)
    await w.enqueue(w.check('c1'))
    assert.deepEqual(w.outcomes('c1'), LEFT_OUT)
    await w.clock.to(WINDOW - 1)
    assert.deepEqual(w.sent(), [], 'one millisecond early')
    await w.clock.to(WINDOW)
    assert.deepEqual(w.sent(), [[WINDOW, ['w1']]])
    await neverComes(w, 'c1', kind)
  })
}

test('SWD-04 a check and ordinary work added in one call: the work alone goes, at its deadline', async (t) => {
  for (const order of [(w) => [w.check('c1'), w.work('w1')], (w) => [w.work('w1'), w.check('c1')]]) {
    const w = await world(t)
    await w.enqueue(...order(w))
    assert.deepEqual([w.sent(), w.outcomes('c1')], [[], LEFT_OUT])
    await w.clock.to(WINDOW)
    assert.deepEqual(w.sent(), [[WINDOW, ['w1']]])
  }
})

test('SWD-05 ordinary work that follows a check already handed over keeps its own full window', async (t) => {
  const w = await world(t)
  await w.enqueue(w.check('c1'))
  await w.agent.reads(w.agent.sends[0])
  await w.clock.to(2 * SECOND)
  await w.enqueue(w.work('w1'))
  await w.clock.to(2 * SECOND + WINDOW - 1)
  assert.equal(w.agent.sends.length, 1)
  await w.clock.to(2 * SECOND + WINDOW)
  assert.deepEqual(w.sent()[1], [2 * SECOND + WINDOW, ['w1']])
})

test('SWD-06 the owner\'s answer to a card and its close wait: the check is left out, answer and close come when they would have come without it', async (t) => {
  const alone = await world(t)
  await alone.enqueue(...alone.answered())
  await alone.clock.to(WINDOW)
  assert.deepEqual(alone.sent().map(([, keys]) => keys), [['answer', 'close']], 'harness: the round alone')
  const w = await world(t)
  await w.enqueue(...w.answered(), w.check('c1'))
  await w.clock.to(WINDOW)
  assert.deepEqual(w.sent(), alone.sent())
  await neverComes(w, 'c1', 'answered')
})

test('SWD-07 the owner writes directly just as a check comes: their step carries what waited, but not the check, which is left out', async (t) => {
  const w = await world(t)
  await w.enqueue(w.work('w1'))
  await w.agent.begins()
  const coming = w.queue.enqueue([w.check('c1')])
  const taken = await w.agent.step([OWNER])
  await coming
  await quiet()
  assert.ok(taken.includes(OWNER))
  assert.deepEqual(taken.filter((message) => message !== OWNER).flatMap(keysOf), ['w1'])
  assert.deepEqual(w.outcomes('c1'), LEFT_OUT)
  await w.agent.ends()
  assert.deepEqual(w.outcomes('w1'), [{ outcome: 'admitted', failed: false }])
  await neverComes(w, 'c1', 'owner')
})

test('SWD-08 a held lane: the check is left out and not failed; the work that waits there stays, and comes at once when the hold ends after its deadline', async (t) => {
  let held = true
  const w = await world(t, { standing: () => ({ state: held ? STANDING.held : STANDING.current }) })
  await w.enqueue(w.check('alone'))
  assert.deepEqual(w.outcomes('alone'), LEFT_OUT)
  await w.enqueue(w.work('w1'))
  await w.enqueue(w.check('beside'))
  assert.deepEqual([w.outcomes('beside'), w.pending()], [LEFT_OUT, ['w1']])
  await w.clock.to(2 * WINDOW)
  assert.deepEqual(w.sent(), [])
  held = false
  w.driver.recheck(w.target)
  await quiet()
  assert.deepEqual(w.sent(), [[2 * WINDOW, ['w1']]])
  await neverComes(w, 'alone', 'held')
  await neverComes(w, 'beside', 'held')
})

test('SWD-09 a session that is not loaded is activated for its check, which is then handed over once', async (t) => {
  const w = await world(t, { bound: false, activate: async (one) => { one.bind(); return one.agent } })
  await w.enqueue(w.check('c1'))
  assert.deepEqual([w.activations, w.sent()], [1, [[0, ['c1']]]])
})
test('SWD-10 its activation fails: the check is over as failed and nothing tries it, or the activation, again; the next check does', async (t) => {
  let broken = true
  const w = await world(t, { bound: false, activate: async (one) => { if (broken) throw Object.assign(new Error('fbtest'), { code: 'fbtest-activate' }); one.bind(); return one.agent } })
  await w.enqueue(w.check('c1'))
  assert.deepEqual(w.outcomes('c1'), [{ outcome: OUT, failed: true }])
  await neverComes(w, 'c1', 'activation')
  assert.equal(w.activations, 1)
  broken = false
  await w.enqueue(w.check('c2'))
  assert.deepEqual([w.activations, w.sent().map(([, keys]) => keys)], [2, [['c2']]])
})
test('SWD-11 its activation fails with other work waiting: the check is left out, the work is tried again and delivered', async (t) => {
  let tries = 0
  const w = await world(t, { bound: false, activate: async (one) => { tries += 1; if (tries === 1) throw new Error('fbtest'); one.bind(); return one.agent } })
  await w.enqueue(w.work('w1'))
  await w.enqueue(w.check('c1'))
  assert.equal(w.outcomes('c1')[0]?.outcome, OUT)
  await w.clock.to(WINDOW)
  assert.deepEqual([tries, w.sent()], [1, []])
  await w.clock.to(WINDOW + MINUTE)
  assert.deepEqual(w.sent().map(([, keys]) => keys), [['w1']])
})
test('SWD-12 a session nobody can load on demand (await binding): the check is left out; work waits for the session, which gets that alone', async (t) => {
  const w = await world(t, { bound: false, activate: async () => WAKE_DRIVER.awaitBinding })
  await w.enqueue(w.check('c1'))
  assert.equal(w.outcomes('c1')[0]?.outcome, OUT)
  await w.enqueue(w.work('w1'))
  await w.clock.to(WINDOW)
  w.bind()
  await quiet()
  assert.deepEqual(w.sent(), [[WINDOW, ['w1']]])
  await neverComes(w, 'c1', 'await binding')
})

for (const [how, enqueue] of Object.entries({
  'in one call': (w) => w.enqueue(w.check('c1', 't_1'), w.check('c2', 't_2')),
  'one right after the other': async (w) => { await Promise.all([w.queue.enqueue([w.check('c1', 't_1')]), w.queue.enqueue([w.check('c2', 't_2')])]); await quiet() },
})) {
  test('SWD-13 two watches of the same idle session end together, ' + how + ': both checks go in one turn', async (t) => {
    const w = await world(t)
    await enqueue(w)
    assert.deepEqual(w.sent(), [[0, ['c1', 'c2']]])
    await w.agent.reads(w.agent.sends[0])
    assert.deepEqual([w.outcomes('c1'), w.outcomes('c2')], [[{ outcome: 'admitted', failed: false }], [{ outcome: 'admitted', failed: false }]])
  })
}

test('SWD-14 a check its board no longer wants is not handed over and does not stay in the queue', async (t) => {
  const w = await world(t)
  w.stale.add('old')
  await w.enqueue(w.check('old'))
  await neverComes(w, 'old', 'stale')
  await w.enqueue(w.check('new'))
  assert.deepEqual(w.sent().map(([, keys]) => keys), [['new']])
})

/** Half an hour of a session that always has work: a record every 45 s, each turn 35 s long, with or without a check a minute. */
async function busyHalfHour(t, checks) {
  const w = await world(t)
  let endsAt
  for (let at = 0; at <= 30 * MINUTE; at += 5 * SECOND) {
    await w.clock.to(at)
    if (endsAt === at) { await w.agent.ends(); endsAt = undefined }
    if (at % (45 * SECOND) === 0) await w.enqueue(w.work('w' + at))
    if (checks && at % MINUTE === 0) await w.enqueue(w.check('c' + at))
    const last = w.agent.sends.at(-1)
    if (last !== undefined && last.read !== true) { last.read = true; await w.agent.begins(); await w.agent.step([last.message]); endsAt = at + 35 * SECOND }
  }
  return w
}
test('SWD-15 a watch of every minute against a session that always has work never delays that work, and its rounds do not pile up', async (t) => {
  const [without, withChecks] = [await busyHalfHour(t, false), await busyHalfHour(t, true)]
  assert.ok(without.sent().length > 20, 'harness: a lot of work: ' + without.sent().length)
  assert.deepEqual(withChecks.sent(), without.sent())
  assert.equal(withChecks.settled.filter(([key, outcome]) => key.startsWith('c') && outcome === OUT).length, 31)
  assert.deepEqual(withChecks.pending().filter((key) => key.startsWith('c')), [])
})
