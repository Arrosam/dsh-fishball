// TBSC-ST-01 (the owner, 87126df8: an accepted wake starts a Fishball turn and so supersedes the retained stop, as a turn
// start does): a stop reported while a wake's handoff is still in flight is evaluated after that handoff (the scheduler
// runs one evaluation at a time). It is superseded by the handoff too: no batch may be reserved under it. Such a batch
// would wait for an idle moment after a turn that never comes (with no manager turn, `settled()` stays false after an
// accepted wake), and while it waits nothing else can be reserved, so a later owner instruction never goes out. Seen
// in the system row TBPICK-NUDGE-ST (owner-action-delivery) as an intermittent "one coordinator wake: []".
// At the scheduler seam (src/scheduler.js createScheduler) over an in-memory board built with the board's own operations.
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { addTasks } from '../src/board.js'
import { createScheduler } from '../src/scheduler.js'
import { emptyDoc } from '../src/store.js'
import { SESSION_STATE, STATUS } from './unit/constants.mjs'
import { START, ids, memoryStore } from './unit/scheduler.mjs'

/** Test data: the board's one due task and the stop keys (Fishball turn ends) the case reports. */
const TITLE = 'fbtest handoff supersedes a reported stop'
const STOP = Object.freeze({ first: 'fbtest-stop-1', reported: 'fbtest-stop-2', next: 'fbtest-stop-3' })
/** Harness: event-loop turns for the queued evaluations to finish. */
const YIELDS = 10
const settle = async () => { for (let i = 0; i < YIELDS; i += 1) await setImmediate() }

test('TBSC-ST-01: a stop reported while a wake is being handed off is superseded by that handoff: nothing is reserved under it; the next turn\'s stop wakes again', async (t) => {
  const newId = ids()
  const store = memoryStore(addTasks(emptyDoc(), { tasks: [{ title: TITLE, status: STATUS.inProgress }] }, START, newId).doc)
  const notices = []
  let release
  let idle = true
  const scheduler = createScheduler({
    store, now: () => START, newId, stateOf: () => SESSION_STATE.idle, deliverable: () => true, logger: { warn: () => {} },
    // As index.js: Fishball is idle (settled) only after a turn end; an accepted wake counts as a turn start.
    settled: () => idle,
    notify: async (notice) => {
      if (notices.length === 0) await new Promise((resolve) => { release = resolve })
      notices.push(notice)
      if (notice.wake) idle = false
      return { ok: true }
    },
  })
  t.after(() => scheduler.dispose())
  const reserved = () => store.read().outbox.filter((item) => item.cycle)

  void scheduler.evaluate(STOP.first)
  await settle()
  assert.equal(typeof release, 'function', 'precondition: the first stop\'s wake is being handed off')
  // The stop arrives while that handoff is in flight; its evaluation queues behind it.
  void scheduler.evaluate(STOP.reported)
  release()
  await settle()
  assert.equal(notices.length, 1, 'one wake: ' + JSON.stringify(notices.map((n) => n.text)))
  assert.deepEqual(reserved(), [], 'nothing waits under the superseded stop')

  // The next turn's own end is a stop again: the due task wakes once more.
  idle = true
  await scheduler.evaluate(STOP.next)
  await settle()
  assert.equal(notices.length, 2, 'the next stop wakes')
  assert.deepEqual(reserved(), [])
})
