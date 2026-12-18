/**
 * Q03 (按绑定投递) system level: the composed fishball-core main row in a booted DSH (real main and task Agents,
 * presets, inboxes, session logs, the scripted model, core's real wake queue file and driver). Written from the
 * split task's requirements only; src/ is a black box reached through fishballInstance (manager.notify with
 * wake, a plugin notice queued on main's lane; taskSessions.create by the board's traced row) and DSH's own
 * surfaces (manager/role-setup-world.mjs). The quiet window is 1 s so main's wake comes due within the case.
 *
 * Requirement facts restated (never read from the implementation):
 * - Each board task owns one ordinary Session (taskSessions.create); its wake lane is its own target, prepared in
 *   the task role setup and bound on publication. Main's lane is MAIN_TARGET. A lane hands, admits and settles
 *   only its own records.
 * - Owner direct input (DSH 'user' source, no principal) is native input: it is never enqueued, and it drains
 *   only the lane of the Session it is typed into, ahead of the input.
 * - Disposing a task Agent unbinds only that Agent from its own lane.
 *
 * Why task wakes are not enqueued here: in Q03 `enqueueForTask` has no public surface on fishballInstance (the
 * producers B04/W03 wire to it in their own rows, DESIGN §41.2), so the task-lane half of Q03-1..3 is proven at
 * integration level in wake-recipients.test.mjs (real queue, driver and recipients). This file proves the
 * composed row's half: main's queued wake and three concurrent owner inputs (main, A, B) each stay in their own
 * Session, owner inputs never reach the queue, and A's disposal leaves B and main delivering normally.
 *
 * Techniques: EP over the destinations (main lane, task A, task B); concurrency of a queued wake with three owner
 * inputs; state transition of a task Agent (live -> disposed) against its neighbours.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'

const Q03 = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'role-setup-world.mjs'),
  /** A plugin notifier (manager.notify): its waking notice is a record of main's lane. */
  notifier: 'fbtest-legacy-notifier',
  profileConfig: Object.freeze({ wake: Object.freeze({ quietWindowSeconds: 1 }) }),
  taskIds: Object.freeze(['task-q03-A', 'task-q03-B']),
  userMessage: 'user/message',
  /** How long the queue file is watched while the owner inputs run, and how long main's delivery may take. */
  watchMs: 4_000, deliveryMs: 30_000, pollMs: 100,
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
const json = (value) => JSON.stringify(value)
const marker = (label) => 'q03sys:' + label + ':' + crypto.randomUUID()

const H = {}
before(async () => {
  H.h = await bootCore(undefined, { extension: Q03.extension, profileConfig: Q03.profileConfig })
  H.mainId = (await H.h.call('ensure')).id
  // S04: the world binds each task through its stand-in board port and waits for the brief's first turn before answering.
  const { results } = await H.h.call('createTasks', { count: Q03.taskIds.length, taskIds: [...Q03.taskIds] })
  for (const r of results) assert.equal(r.status, 'fulfilled', 'harness: the board creates its task Sessions: ' + json(r))
  ;[H.a, H.b] = results.map((r) => r.sessionId)
  assert.ok(H.mainId && H.a && H.b && new Set([H.mainId, H.a, H.b]).size === 3, 'harness: three distinct Sessions')
})
after(() => H.h?.stop())

const logOf = (sessionId) => H.h.call('logEvents', { sessionId })
/** How many user messages `sessionId`'s log admitted that carry `mark`. */
const admissions = async (sessionId, mark) => (await logOf(sessionId)).filter((e) => e.type === Q03.userMessage && json(e.data).includes(mark)).length
/** Main's waking notice carrying `mark` (manager.notify, main's lane). */
const notifyMain = (mark) => H.h.call('managerNotify', { pluginId: Q03.notifier, dedupeKey: mark, text: 'plugin notice ' + mark, wake: true })
/** Waits until main's log admitted `key`; answers how many times it was admitted. */
async function mainAdmits(key) {
  const count = () => admissions(H.mainId, key)
  if (!await until(async () => (await count()) > 0, Q03.deliveryMs, Q03.pollMs)) {
    const messages = (await logOf(H.mainId)).filter((e) => e.type === Q03.userMessage).map((e) => ({ source: e.data?.source, text: json(e.data?.content).slice(0, 200) }))
    const queued = await H.h.call('watchQueue', { ids: [key], ms: Q03.pollMs })
    assert.fail('main admitted its queued wake ' + key + '; still in the queue file: ' + json(queued.seen) + '; main\'s user messages: ' + json(messages))
  }
  return count()
}
/** `requests`' text carries `own` (when given) and none of `foreign`. */
function assertOnly(who, requests, own, foreign) {
  assert.ok(requests.length > 0, who + ' reached the model')
  const text = json(requests)
  if (own !== undefined) assert.ok(text.includes(own), who + '\'s request carries its own marker')
  for (const mark of foreign) assert.ok(!text.includes(mark), who + '\'s request carries a foreign marker ' + mark)
}

test('Q03-1 system: main\'s queued wake and owner inputs typed into main, A and B together: no queue record for any owner input; each request carries only its own marker; the wake reaches main alone, once', OPTIONS, async () => {
  const m = { wake: marker('main-wake'), main: marker('M'), a: marker('A'), b: marker('B') }
  const [receipt, watched, turnMain, turnA, turnB] = await Promise.all([
    notifyMain(m.wake),
    H.h.call('watchQueue', { ids: Object.values(m), ms: Q03.watchMs }),
    H.h.call('turnOn', { text: 'owner says ' + m.main }),
    H.h.call('turnOn', { sessionId: H.a, text: 'owner says ' + m.a }),
    H.h.call('turnOn', { sessionId: H.b, text: 'owner says ' + m.b }),
  ])
  assert.ok(receipt, 'harness: main\'s notice is accepted: ' + json(receipt))
  for (const [who, turn] of [['main', turnMain], ['A', turnA], ['B', turnB]]) assert.equal(turn.idle, true, who + '\'s turn ends: ' + json(turn.ends))
  assert.ok(watched.seen.includes(m.wake), 'control: the queue file records main\'s wake: ' + json(watched))
  assert.deepEqual(watched.seen.filter((id) => id !== m.wake), [], 'no queue record for an owner input')

  assert.equal(await mainAdmits(m.wake), 1, 'main admits its wake exactly once')
  assertOnly('A', turnA.requests, m.a, [m.b, m.main, m.wake])
  assertOnly('B', turnB.requests, m.b, [m.a, m.main, m.wake])
  assertOnly('main', turnMain.requests, m.main, [m.a, m.b])
  for (const [who, id, foreign] of [['A', H.a, [m.b, m.main, m.wake]], ['B', H.b, [m.a, m.main, m.wake]], ['main', H.mainId, [m.a, m.b]]]) {
    const log = json(await logOf(id))
    for (const mark of foreign) assert.ok(!log.includes(mark), who + '\'s log holds a foreign marker ' + mark)
  }
  assert.deepEqual([await admissions(H.a, m.wake), await admissions(H.b, m.wake)], [0, 0], 'no task admitted main\'s wake')
})

test('Q03-3 system: after A\'s Agent is disposed, B\'s owner input and main\'s next wake are delivered normally, each only to its own Session', OPTIONS, async () => {
  const released = await H.h.call('releaseTask', { sessionId: H.a })
  assert.equal(released.results[0], null, 'harness: A disposed: ' + json(released))
  assert.equal(released.live, false, 'harness: A\'s Agent is gone')
  const m = { wake: marker('main-wake-after'), b: marker('B-after') }
  assert.ok(await notifyMain(m.wake), 'harness: main\'s notice is accepted')
  const turnB = await H.h.call('turnOn', { sessionId: H.b, text: 'owner says ' + m.b })
  assert.equal(turnB.idle, true)
  assertOnly('B', turnB.requests, m.b, [m.wake])
  assert.equal(await mainAdmits(m.wake), 1, 'main still admits its wake exactly once after A\'s disposal')
  assert.equal(await admissions(H.b, m.wake), 0, 'B never admits main\'s wake')
  assert.ok(!json(await logOf(H.mainId)).includes(m.b), 'main\'s log never holds B\'s owner input')
})