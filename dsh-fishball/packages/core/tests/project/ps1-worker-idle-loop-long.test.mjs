/**
 * LOOP (./owner-answer/loop.mjs has the rule) when a turn lasts longer than the wake queue's quiet window, as real turns do (the live
 * run of 24d678ca3, item 4: the reminders never stopped). A notice that comes while a turn runs waits for its end, so the next reminder
 * is handed over at the moment the board judges the last one. Only the real core has that order; the variants (which turns fail, are
 * stopped or cut, what starts the count again) are the board's fast rows LOOP-10..13 (fishball-taskboard ps1-worker-reminder-cap).
 *
 * Techniques: EP (one unit of work, two open steps; a Project's task, a Default one), state transition (a turn cut by a restart).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { json } from './ps1-worker/fixture.mjs'
import { boot, createProject, createTask, history, quiet, restart, when } from './owner-answer/harness.mjs'
import { LOOP, countsOf, heardBy, runsOut, standsStill } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 200_000 })
/** Core's quiet window here is one second. */
const LONG_MS = 2_500
let h
let main
let project
before(async () => {
  ({ h, main } = await boot())
  project = await createProject()
  await quiet(main, project.session)
}, OPTIONS)
after(() => h?.stop())

const longTurns = () => h.call('oaSlow', { prefix: 'session-fishball-task-', ms: [LONG_MS] })
async function assertRow(t, { name, manager, task }, expected) {
  const counts = await countsOf(task)
  const heard = await heardBy(manager, task)
  t.diagnostic(name + ': ' + json({ ...counts, managerTold: heard.length }))
  assert.deepEqual(counts, expected, name + ': its session')
  assert.equal(heard.length, 1, name + ': its manager is told once: ' + json(heard))
}

test('LOOP-LONG-EP every turn is longer than the quiet window, the brief\'s too: a Project\'s task, and a Default one with two open steps: ' + LOOP.reminders + ' reminders each, its manager told once, then nobody runs', OPTIONS, async (t) => {
  await longTurns()
  const [plain, steps] = await Promise.all([createTask(project.session), createTask(main, true, { parallel: true })])
  const rows = [{ name: 'a Project\'s task', manager: project.session, task: plain }, { name: 'a Default task, two open steps', manager: main, task: steps }]
  await runsOut(rows, 'long turns')
  await standsStill(rows, 'long turns')
  for (const row of rows) await assertRow(t, row, { turns: 1 + LOOP.reminders, reminders: LOOP.reminders })
})

test('LOOP-LONG-ST the second long reminder turn is cut by a cold restart: it does not count and is run on once; ' + (LOOP.reminders + 1) + ' reminders in all, its manager told once, then nobody runs', OPTIONS, async (t) => {
  await longTurns()
  const row = { name: 'completes, then cut', manager: project.session, task: await createTask(project.session) }
  const { started, ended } = await history(row.task.session)
  assert.deepEqual([started, ended], [2, 2], 'harness: the first reminder is over, the second not here yet')
  await h.call('oaHoldNext', { sessionId: row.task.session })
  await when(async () => (await countsOf(row.task)).turns === 3 && h.call('oaHeld', { sessionId: row.task.session }), 'the second reminder is held')
  ;({ h, main } = await restart())
  await longTurns()
  await runsOut([row], 'after the restart')
  await standsStill([row], 'after the restart')
  await assertRow(t, row, { turns: 1 + LOOP.reminders + 2, reminders: LOOP.reminders + 1 })
})
