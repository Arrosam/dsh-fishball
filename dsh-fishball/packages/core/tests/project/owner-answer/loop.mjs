/**
 * Shared by the LOOP suites (the lead, 2026-12-23, round 7), real core and real board: an in-progress task whose own session
 * completes every turn without doing anything about the task. The rule: at most three reminders in a row change nothing, then its
 * manager is told once, and the session gets no further turn. The manager here does nothing either.
 */
import assert from 'node:assert/strict'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { json } from '../../c06/fixture.mjs'
import { nameOf } from '../ps1-worker/fixture.mjs'
import { call, carrying, createTask, history, idle, next, sleep, when } from './harness.mjs'

export const LOOP = Object.freeze({ reminders: 3, watchWindows: 10, word: /needs? your follow-up/ })
/** {turns, reminders} of a task's session. */
export async function countsOf({ session }) {
  const { started, messages } = await history(session)
  return { turns: started, reminders: messages.filter((message) => LOOP.word.test(message.text)).length }
}
/** The manager's waking messages about the task (its live board context is none). */
export const heardBy = async (manager, task) => (await carrying(manager, task.id)).filter((message) => message.wakes.length > 0 && !message.text.includes('oard snapshot'))
/** Waits until every task has ended: its last reminder answered and its manager told; answers nothing. */
export async function runsOut(rows, where) {
  for (const { name, manager, task } of rows) {
    try { await when(async () => (await heardBy(manager, task)).length > 0, where + ', ' + name + ': its manager is told') } catch (error) { throw new assert.AssertionError({ message: error.message + ': ' + json(await countsOf(task)) }) }
    await idle(task.session)
  }
  for (const manager of new Set(rows.map((row) => row.manager))) await idle(manager)
}
/**
 * Nothing moves any more: no turn of any task's session and none of its manager. A reminder too many comes one quiet window after the
 * last turn's end, so ten windows (five of a longer one) after everything is idle show it.
 */
export async function standsStill(rows, where, { windowSeconds = 1 } = {}) {
  const watchMs = Math.max(LOOP.watchWindows, 5 * windowSeconds) * 1_000
  await sleep(2_000)
  const sessions = [...new Set(rows.flatMap(({ manager, task }) => [manager, task.session]))]
  const turns = async () => Object.fromEntries(await Promise.all(sessions.map(async (id) => [id, (await history(id)).started])))
  const before = await turns()
  await sleep(watchMs)
  assert.deepEqual(await turns(), before, where + ': no turn of anyone for ' + watchMs / 1000 + ' s')
}

/** What a session that does nothing about its task may look like; `h` the host, `fake` a DSH with its target view `target`. */
export const waysOf = ({ h, fake, target }) => Object.freeze({
  'the same words': {},
  'different words': { act: (task) => h.call('oaIdles', { sessionId: task.session }) },
  'only reads': { act: (task) => h.call('oaIdles', { sessionId: task.session, reads: [{ tool: 'taskboard_read_own', args: { taskId: task.id } }, { tool: nameOf(target, K1.TOOL.sessionsList), args: {} }] }) },
  'an idle worker attached': { act: async (task, manager) => {
    const sessionId = 'fbtest-worker-' + next('w').replace(/\W+/g, '-')
    fake.box.workers.add(sessionId)
    await call(manager, 'taskboard_attach', { taskId: task.id, sessionId, target: target.targetId })
  } },
  'two open steps': { step: true },
})
export const WAYS = Object.freeze(Object.keys(waysOf({})))
export async function rowOf(name, manager, { step = false, act } = {}) {
  const task = await createTask(manager, step, { parallel: true, during: act && ((made) => act(made, manager)) })
  return { name, manager, task }
}
