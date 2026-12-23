/**
 * LOOP (./owner-answer/loop.mjs has the rule), without a restart: a Project's task and a Default one whose session ends every turn
 * alike, with different words, or after only reading; one with an idle worker attached; one with two open steps. Exactly the brief
 * and three reminders run, the manager is told once, and then nobody runs for a minute. Technique: DT (what it does x manager x
 * what is attached).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { connect, json, nameOf, workerTarget } from './ps1-worker/fixture.mjs'
import { boot, call, createProject, createTask, next, quiet } from './owner-answer/harness.mjs'
import { LOOP, countsOf, heardBy, runsOut, standsStill } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 500_000 })
let h
let main
let fake
let target
let project
before(async () => {
  ({ h, main } = await boot())
  fake = await workerTarget('fbtest-idle-loop')
  target = await connect(h, fake)
  project = await createProject()
  await quiet(main, project.session)
}, OPTIONS)
after(async () => { await h?.stop(); await fake?.stop().catch(() => {}) })

async function rowOf(name, manager, { step = false, act } = {}) {
  const task = await createTask(manager, step, { parallel: true })
  await act?.(task, manager)
  return { name, manager, task }
}
const WAYS = Object.freeze({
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

test('LOOP-DT a task whose session does nothing, a Project\'s and a Default one each: ' + Object.keys(WAYS).join(', ') + ': the brief and ' + LOOP.reminders + ' reminders, its manager told once, then nobody runs for ' + LOOP.watchMs / 1000 + ' s', OPTIONS, async (t) => {
  const rows = []
  for (const [who, manager] of [['Project', project.session], ['Default', main]]) for (const [name, options] of Object.entries(WAYS)) rows.push(await rowOf(who + ', ' + name, manager, options))
  await runsOut(rows, 'no restart')
  await standsStill(rows, 'no restart')
  for (const { name, manager, task } of rows) await t.test(name, async () => {
    const counts = await countsOf(task)
    const heard = await heardBy(manager, task)
    t.diagnostic(name + ': ' + json({ ...counts, managerTold: heard.length }))
    assert.deepEqual(counts, { turns: 1 + LOOP.reminders, reminders: LOOP.reminders }, 'its session')
    assert.equal(heard.length, 1, 'its manager is told once: ' + json(heard))
  })
})
