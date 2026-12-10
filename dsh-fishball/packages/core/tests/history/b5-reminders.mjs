/**
 * HT-RBD (reminders): createReminders(ctx, opts).participant (src/manager/reminders.js; ARCHITECTURE.md §4
 * "reminders" row, §5.1) in the in-process DSH of ../manager/inproc.mjs, driven through the schedule tools and
 * observed through the participant, the tools and the documented store (<profile home>/fishball/reminders.json,
 * {tasks: [...]} with each task's sessionId). Requirements (the block's interface spec):
 * - blockers(): rebind-reminder-store-unavailable when the store exists but cannot be read whole (not JSON, wrong
 *   shape, too large); rebind-reminder-in-flight while an occurrence was handed to the agent and is not settled
 *   (admitted or dropped); otherwise [] (due / pending but not handed, absent store);
 * - rebind(change): every task of change.from gets sessionId change.to (ids, schedules, pending occurrences and
 *   other tasks unchanged); no file write when nothing changes; rejects when the store is unavailable; idempotent;
 *   afterwards schedule_list by the agent change.to lists those reminders.
 *
 * Techniques: EP (store partitions), BVA (store of maxBytes / maxBytes + 1), ST (due → handed → admitted / dropped),
 * DT (task owner × change.from → rewritten or kept).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep } from 'fishball-test-helpers/wait'
import { INPROC, eventually, openInproc } from '../manager/inproc.mjs'
import { RFIX, T, accepted, admittedOnce, busyWorld, listOf, oneShot, storeText } from '../manager/reminder-fixture.mjs'
import { ID, REQ, assertNotWritten, changeOf, fileState } from './b5-fixtures.mjs'

const t = (id, row, title, fn) => caseTest(id, row, title, T, fn)
const MAX = INPROC.store.maxBytes
const blockersOf = (w) => w.reminders.participant.blockers(ID.from)
const readStore = (w) => JSON.parse(fs.readFileSync(w.storeFile(), 'utf8'))
/** A task without its sessionId: what a rebind must leave unchanged. */
const withoutSession = ({ sessionId, ...rest }) => rest

const createAs = async (w, title) => accepted(await w.tool(RFIX.tool.create, { title, prompt: 'p', after_seconds: RFIX.laterSeconds }), 'harness: create ' + title)
/** The manager's schedule_list: [id, title] of each reminder, by title. */
const listedPairs = async (w) => listOf(await w.tool(RFIX.tool.list, {})).map((e) => [e.id, e.title]).sort((a, b) => a[1].localeCompare(b[1]))

/** A root whose store was written by the tools once (one reminder), then replaced at rest by `write(text)`. */
async function storeAt(t, write) {
  const w = await openInproc(t, { reminders: true })
  await createAs(w, 'fbtest-rbd-seed')
  await w.close()
  fs.writeFileSync(w.storeFile(), write(fs.readFileSync(w.storeFile(), 'utf8')))
  return openInproc(t, { root: w.root, reminders: true })
}
/** The store padded with spaces to exactly `bytes` bytes. */
const paddedTo = (bytes) => (text) => {
  const trimmed = text.trimEnd()
  return trimmed + ' '.repeat(bytes - Buffer.byteLength(trimmed, 'utf8'))
}

/** Holds the turn that claims `marker` at DSH's pre-step (handed, before admission) until `release()`. */
function holdClaim(agent, marker) {
  const reached = Promise.withResolvers()
  const gate = Promise.withResolvers()
  let held = false
  agent.ctx.on(INPROC.preStep, async (input, next) => {
    if (!held && JSON.stringify(input.messages ?? []).includes(marker)) {
      held = true
      reached.resolve()
      await gate.promise
    }
    return next()
  })
  return { reached: reached.promise, release: () => gate.resolve() }
}

export function registerRebindReminderCases() {
  t('HT-RBD-EP-10', 'shape', 'createReminders(...).participant is {id: reminders, blockers, rebind}', async (t) => {
    const { participant } = (await openInproc(t, { reminders: true })).reminders
    assert.equal(participant?.id, REQ.participant.reminders)
    assert.equal(typeof participant.blockers, 'function')
    assert.equal(typeof participant.rebind, 'function')
  })

  // ============================================================== blockers: the store (EP, BVA)
  t('HT-RBD-EP-11', 'absent store', 'no store file → blockers []', async (t) => {
    const w = await openInproc(t, { reminders: true })
    assert.equal(fs.existsSync(w.storeFile()), false, 'harness: the store exists')
    assert.deepEqual(await blockersOf(w), [])
  })
  t('HT-RBD-EP-11', 'tasks not due', 'a store with a reminder not yet due → blockers []', async (t) => {
    const w = await openInproc(t, { reminders: true })
    await createAs(w, 'fbtest-rbd-later')
    assert.deepEqual(await blockersOf(w), [])
  })
  for (const [id, row, write, unavailable] of [
    ['HT-RBD-BVA-10', 'exactly maxBytes', paddedTo(MAX), false],
    ['HT-RBD-BVA-10', 'maxBytes + 1', paddedTo(MAX + 1), true],
    ['HT-RBD-EP-11', 'not JSON', () => '{ not json', true],
    ['HT-RBD-EP-11', 'wrong shape: tasks a number', () => JSON.stringify({ tasks: 5 }), true],
    ['HT-RBD-EP-11', 'wrong shape: a string', () => JSON.stringify('fbtest'), true],
  ]) {
    t(id, row, 'a store ' + row + ' → blockers ' + (unavailable ? '[' + REQ.blocker.reminderStoreUnavailable + ']' : '[]'), async (t) => {
      const w = await storeAt(t, write)
      assert.deepEqual(await blockersOf(w), unavailable ? [REQ.blocker.reminderStoreUnavailable] : [])
    })
  }

  // ============================================================== blockers: an occurrence's life (ST)
  t('HT-RBD-ST-10', 'pending, not handed', 'a one-shot due while the manager is busy (pending in the store, not handed) → blockers []', async (t) => {
    const { w } = await busyWorld(t)
    await oneShot(w, 'fbtest-rbd-busy')
    assert.ok(await eventually(() => storeText(w).includes(RFIX.pending)), 'harness: the occurrence was never pending')
    assert.deepEqual(await blockersOf(w), [])
  })
  for (const [row, end, admitted] of [['admitted', undefined, true], ['dropped by a user Stop', INPROC.userCancel, false]]) {
    t('HT-RBD-ST-10', 'handed → ' + row, 'a one-shot handed to the manager and held before admission → [' + REQ.blocker.reminderInFlight + ']; once ' + row + ' → []', async (t) => {
      const w = await openInproc(t, { reminders: true })
      const agent = await w.activate()
      const title = 'fbtest-rbd-claim-' + (admitted ? 'a' : 'd')
      const claim = holdClaim(agent, RFIX.markerOf(title))
      const marker = await oneShot(w, title)
      await claim.reached
      assert.deepEqual(await blockersOf(w), [REQ.blocker.reminderInFlight])
      if (end !== undefined) agent.cancel(end)
      claim.release()
      if (admitted) await admittedOnce(w, marker)
      else assert.ok(await eventually(async () => listOf(await w.tool(RFIX.tool.list, {})).length === 0), 'harness: the dropped one-shot is still listed')
      await agent.whenIdle()
      assert.deepEqual(await blockersOf(w), [])
    })
  }

  // ============================================================== rebind (DT, ST)
  t('HT-RBD-DT-10', 'owner × from', 'rebind(manager → X) moves its two tasks to X (schedule_list by the manager: none); a new manager task, then rebind(X → manager): X\'s tasks come back, the manager\'s own task is kept; ids, records and schedules never change', async (t) => {
    const w = await openInproc(t, { reminders: true })
    const manager = await w.activate()
    await createAs(w, 'fbtest-rbd-m1')
    await createAs(w, 'fbtest-rbd-m2')
    const created = await listedPairs(w)
    const before = readStore(w).tasks
    assert.deepEqual(before.map((task) => task.sessionId), [manager.id, manager.id], 'harness: the tasks are not keyed by the manager')
    await w.reminders.participant.rebind(changeOf(manager.id, ID.to))
    const moved = readStore(w).tasks
    assert.deepEqual(moved.map((task) => task.sessionId), [ID.to, ID.to])
    assert.deepEqual(moved.map(withoutSession), before.map(withoutSession), 'a rebind changed more than sessionId')
    assert.deepEqual(await listedPairs(w), [], 'the old session still lists the moved reminders')
    await createAs(w, 'fbtest-rbd-m3')
    const mixed = readStore(w).tasks
    await w.reminders.participant.rebind(changeOf(ID.to, manager.id))
    const back = readStore(w).tasks
    assert.deepEqual(back.map((task) => task.sessionId), [manager.id, manager.id, manager.id])
    assert.deepEqual(back.map(withoutSession), mixed.map(withoutSession), 'a rebind changed more than sessionId')
    const own = mixed.filter((task) => task.sessionId === manager.id)
    assert.equal(own.length, 1, 'harness: the new task is not the manager\'s')
    assert.ok(back.some((task) => JSON.stringify(task) === JSON.stringify(own[0])), 'the manager\'s own task changed')
    assert.deepEqual((await listedPairs(w)).slice(0, 2), created, 'change.to does not list the moved reminders with their ids')
    assert.deepEqual((await listedPairs(w)).map(([, title]) => title), ['fbtest-rbd-m1', 'fbtest-rbd-m2', 'fbtest-rbd-m3'])
  })
  t('HT-RBD-ST-11', 'idempotent', 'a second rebind with the same change resolves, leaves the same store and writes no file', async (t) => {
    const w = await openInproc(t, { reminders: true })
    const manager = await w.activate()
    await createAs(w, 'fbtest-rbd-i1')
    const change = changeOf(manager.id, ID.to)
    await w.reminders.participant.rebind(change)
    const once = fileState(w.storeFile())
    await sleep(INPROC.wait.pollMs)
    await w.reminders.participant.rebind(change)
    assertNotWritten(w.storeFile(), once, 'the second rebind')
    assert.equal(readStore(w).tasks[0].sessionId, ID.to)
  })
  t('HT-RBD-DT-10', 'no task of from', 'rebind of a session that owns no task resolves and writes no file', async (t) => {
    const w = await openInproc(t, { reminders: true })
    await createAs(w, 'fbtest-rbd-n1')
    const before = fileState(w.storeFile())
    await sleep(INPROC.wait.pollMs)
    await w.reminders.participant.rebind(changeOf(ID.other, ID.to))
    assertNotWritten(w.storeFile(), before, 'a rebind with nothing to change')
  })
  t('HT-RBD-DT-10', 'absent store', 'rebind with no store file resolves and creates none', async (t) => {
    const w = await openInproc(t, { reminders: true })
    await w.reminders.participant.rebind(changeOf())
    assert.equal(fs.existsSync(w.storeFile()), false)
  })
  t('HT-RBD-DT-10', 'unavailable store', 'rebind over a store that is not JSON rejects and leaves the file as it was', async (t) => {
    const w = await storeAt(t, () => '{ not json')
    const before = fileState(w.storeFile())
    await assert.rejects(w.reminders.participant.rebind(changeOf()))
    assertNotWritten(w.storeFile(), before, 'a refused rebind')
  })
  t('HT-RBD-DT-10', 'pending occurrence kept', 'rebind of a busy manager whose one-shot is pending: the task moves with its pending occurrence, id and schedule unchanged; blockers stay []', async (t) => {
    const { w } = await busyWorld(t)
    const manager = await w.activate()
    await oneShot(w, 'fbtest-rbd-pending')
    assert.ok(await eventually(() => storeText(w).includes(RFIX.pending)), 'harness: the occurrence was never pending')
    const before = readStore(w).tasks
    await w.reminders.participant.rebind(changeOf(manager.id, ID.to))
    const after = readStore(w).tasks
    assert.deepEqual(after.map((task) => task.sessionId), [ID.to])
    assert.deepEqual(after.map(withoutSession), before.map(withoutSession))
    assert.deepEqual(await blockersOf(w), [])
  })
}