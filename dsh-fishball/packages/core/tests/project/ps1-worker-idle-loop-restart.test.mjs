/**
 * LOOP (./owner-answer/loop.mjs has the rule) across a cold restart: after 1, 2 and 3 reminders in vain and after the manager was
 * told. A restart starts no new count: the session is reminded only as often as was left (3 - n), its manager is told once in all,
 * and then nobody runs. Technique: BVA over the restart point, for a Project's task and a Default one.
 */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { json } from './ps1-worker/fixture.mjs'
import { boot, createProject, createTask, history, idle, quiet, restart, when } from './owner-answer/harness.mjs'
import { LOOP, countsOf, heardBy, runsOut, standsStill } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 500_000 })
/** Long enough to stop between two reminders. */
const QUIET_SECONDS = 4
let h
after(() => h?.stop())

for (const point of [1, 2, 3, 'told']) test('LOOP-RESTART-BVA ' + (point === 'told' ? 'after the manager was told: no further turn of either' : 'after ' + point + ' reminder(s) in vain: exactly ' + (LOOP.reminders - point) + ' more, then the manager is told once') + ', a Project\'s task and a Default one', OPTIONS, async (t) => {
  await h?.stop()
  let main
  ;({ h, main } = await boot(undefined, { quietWindowSeconds: QUIET_SECONDS }))
  const project = await createProject()
  await quiet(main, project.session)
  const tasks = await Promise.all([createTask(project.session), createTask(main)])
  const rows = [{ name: 'Project', manager: project.session, task: tasks[0] }, { name: 'Default', manager: main, task: tasks[1] }]
  const done = point === 'told' ? LOOP.reminders : point
  for (const { task } of rows) await when(async () => (await countsOf(task)).reminders >= done && (await history(task.session)).live === 'idle', 'reminder ' + done)
  if (point === 'told') await runsOut(rows, 'before the restart')
  const before = await Promise.all(rows.map(({ task }) => countsOf(task)))
  const heardBefore = await Promise.all(rows.map(async ({ manager, task }) => (await heardBy(manager, task)).length))
  assert.deepEqual(before, rows.map(() => ({ turns: 1 + done, reminders: done })), 'harness: stopped at the point')
  const managersBefore = point === 'told' ? await Promise.all([main, project.session].map(async (id) => (await history(id)).started)) : undefined
  ;({ h } = await restart())
  await runsOut(rows, 'after the restart')
  await standsStill(rows, 'after the restart', { windowSeconds: QUIET_SECONDS })
  for (const [i, { name, manager, task }] of rows.entries()) {
    const counts = await countsOf(task)
    const heard = await heardBy(manager, task)
    t.diagnostic('point ' + point + ', ' + name + ': further turns ' + (counts.turns - before[i].turns) + ', reminders ' + counts.reminders + ', told before/in all ' + heardBefore[i] + '/' + heard.length)
    assert.deepEqual(counts, { turns: 1 + LOOP.reminders, reminders: LOOP.reminders }, name + ': its session')
    assert.equal(heard.length, 1, name + ': its manager is told once: ' + json(heard))
    await idle(task.session)
  }
  if (managersBefore) assert.deepEqual(await Promise.all([main, project.session].map(async (id) => (await history(id)).started)), managersBefore, 'the managers')
})
