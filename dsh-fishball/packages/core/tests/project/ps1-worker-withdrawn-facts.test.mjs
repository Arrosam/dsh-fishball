/**
 * RV6-S9 (the review of c2168c123): the board owes a notice again when core withdrew it, so it must hear of every withdrawal.
 * Black box over core's real wake queue, its stored state and the board's public queue (boardQueue.setSource): a board fact
 * turns obsolete and is withdrawn, but core stops before the board heard of it, or the board cannot write then. After the next
 * start the board hears `settle(record, 'discarded')`; once it took it in, no later start says it again; the fact is never
 * delivered. Technique: state transitions (queued -> withdrawn -> untold -> restarted -> told -> restarted), DT (why untold).
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { callerHost } from '../manager/traced-receiver.mjs'
import { MAIN_TARGET, openWorld } from './p2-wake-world.mjs'

const { createBoardQueue } = await importBound(resolve(import.meta.dirname, '../../src/wake-queue/board.js'))
const BOARD = 'fishball-taskboard'
const KEY = 'fbtest-withdrawn'

/** One start of core with the board attached to it: `answer` is what the board's settle does. */
async function world(t) {
  const state = { obsolete: false, heard: [], failed: [], answer: undefined }
  let host
  const attach = async (w) => {
    host = await callerHost(t)
    host.publish({ boardQueue: createBoardQueue({
      ctx: host.ctx, driver: w.driver, queue: w.queue, imported: Promise.resolve(), journal: () => false, warn() {},
      migration: { importSource: async () => ({ mapping: [], quarantined: [] }) }, enqueueForProject: async () => [], withdrawProjectTask: async () => ({}),
    }) })
  }
  const w = await openWorld(t)
  await attach(w)
  /** The board attaches its view, as it does at each start and after each change of its own. */
  const view = async () => {
    state.board.setSource({
      isCurrent: () => !state.obsolete, isObsolete: () => state.obsolete,
      present: (record) => [{ type: 'text', text: record.summary }],
      settle: (record, outcome, failed) => { state.heard.push([record.key, outcome]); state.failed.push(failed); return state.answer?.() },
    })
    await w.clock.flush()
  }
  const open = async () => {
    state.board = (await host.load(BOARD)).instance.boardQueue
    await state.board.open()
    await view()
  }
  state.view = view
  await open()
  state.restart = async () => { await w.restart(attach); await open() }
  return { w, state }
}
/** The queue stores in real time. */
const stored = async (check, label) => assert.ok(await until(check, 5_000, 10), label)
const calm = () => new Promise((resolve) => setTimeout(resolve, 200))

for (const [name, answer] of [
  ['core stops in between', () => new Promise(() => {})],
  ['the board cannot write then', () => Promise.reject(new Error('fbtest: the board cannot be written'))],
  ['control: the board takes it in at once', undefined],
]) test('RV6-S9-ST a queued board fact turned obsolete and was withdrawn; ' + name + ': ' + (answer ? 'after the next start the board hears that it was discarded' : 'heard once') + ', no later start says it again, and it is never delivered', async (t) => {
  const { w, state } = await world(t)
  await w.queue.enqueue([{ origin: WAKE_ORIGIN.board, source: BOARD, key: KEY, wake: true, summary: 'fbtest fact', payloadRef: {}, target: MAIN_TARGET }])
  assert.deepEqual(w.queue.pending().map(({ key }) => key), [KEY], 'harness: queued')
  Object.assign(state, { obsolete: true, answer })
  await state.view()
  await stored(() => w.queue.pending().length === 0 && state.heard.length > 0, 'withdrawn, and the board asked')
  await calm()
  assert.deepEqual(state.heard, [[KEY, 'discarded']], 'the board was asked once')
  state.heard = []
  state.answer = undefined
  await state.restart()
  if (answer) await stored(() => state.heard.length > 0, 'the board hears it after the next start')
  await calm()
  assert.deepEqual(state.heard, answer ? [[KEY, 'discarded']] : [], 'after the next start')
  state.heard = []
  await state.restart()
  await calm()
  assert.deepEqual(state.heard, [], 'taken in: not again')
  assert.deepEqual(w.main.sent ?? [], [], 'never delivered')
})

/** The ids of the messages in the Session's inbox. */
const inbox = (agent) => [...agent.inbox.nextTurn, ...agent.inbox.nextStep].map(({ id }) => id)

for (const running of [true, false]) test('RV7-ROW5 a board fact handed to main, not taken in yet, turns obsolete while main ' + (running ? 'runs: its inbox is left alone' : 'is idle (control): its copy is withdrawn'), async (t) => {
  const { w, state } = await world(t)
  await w.queue.enqueue([{ origin: WAKE_ORIGIN.board, source: BOARD, key: KEY, wake: true, summary: 'fbtest fact', payloadRef: {}, target: MAIN_TARGET }])
  await w.clock.advance(20_000)
  await stored(async () => { await w.clock.flush(); return inbox(w.main).length === 1 }, 'harness: handed over')
  const before = inbox(w.main)
  if (running) await w.main.setBusy()
  state.obsolete = true
  await state.view()
  if (!running) await stored(() => inbox(w.main).length === 0, 'withdrawn')
  await calm()
  assert.deepEqual(inbox(w.main), running ? before : [])
})

/** How main's turn ends (DSH's reason) and whether the board hears that it failed. */
const ENDS = Object.freeze([
  ['ended in an error', { kind: 'error', error: { code: 'QUOTA' } }, true],
  ['was stopped by the owner', { kind: 'aborted', reason: { kind: 'user' } }, false],
])
for (const [how, reason, failed] of ENDS) test('BQ-DT main had claimed a board fact and not read it when its turn ' + how + ': the board hears once that it was dismissed, ' + (failed ? 'by a turn that failed' : 'and of no failure') + '; no copy of it stays in the inbox', async (t) => {
  const { w, state } = await world(t)
  await w.queue.enqueue([{ origin: WAKE_ORIGIN.board, source: BOARD, key: KEY, wake: true, summary: 'fbtest fact', payloadRef: {}, target: MAIN_TARGET }])
  await w.clock.advance(20_000)
  await stored(async () => { await w.clock.flush(); return w.main.followups.length === 1 }, 'harness: handed over')
  const [message] = w.main.followups
  await w.main.claim([message])
  // DSH puts what the turn had not read back into the inbox before it logs the end.
  w.main.inbox.nextTurn.push(message)
  await w.main.endTurn(reason)
  await stored(() => state.heard.length > 0, 'the board hears')
  await calm()
  assert.deepEqual([state.heard, state.failed], [[[KEY, 'dismissed']], [failed]])
  assert.deepEqual(inbox(w.main), [], 'no copy is left')
})
