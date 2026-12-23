/**
 * Shared by the two LOOP suites (the lead, 2026-12-23, round 7), real core and real board: an in-progress task whose own session
 * completes every turn without doing anything about the task. The rule: at most three reminders in a row change nothing, then its
 * manager is told once, and the session gets no further turn. The manager here does nothing either.
 */
import assert from 'node:assert/strict'
import { json } from '../../c06/fixture.mjs'
import { carrying, history, idle, sleep, when } from './harness.mjs'

export const LOOP = Object.freeze({ reminders: 3, watchMs: 60_000, word: /needs? your follow-up/ })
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
    await when(async () => (await heardBy(manager, task)).length > 0, where + ', ' + name + ': its manager is told: ' + json(await countsOf(task)))
    await idle(task.session)
  }
  for (const manager of new Set(rows.map((row) => row.manager))) await idle(manager)
}
/** Nothing moves for `LOOP.watchMs`: no turn of any task's session and none of its manager. */
export async function standsStill(rows, where) {
  await sleep(5_000)
  const sessions = [...new Set(rows.flatMap(({ manager, task }) => [manager, task.session]))]
  const turns = async () => Object.fromEntries(await Promise.all(sessions.map(async (id) => [id, (await history(id)).started])))
  const before = await turns()
  await sleep(LOOP.watchMs)
  assert.deepEqual(await turns(), before, where + ': no turn of anyone for ' + LOOP.watchMs / 1000 + ' s')
}
