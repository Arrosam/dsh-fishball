/**
 * LOOP (./owner-answer/loop.mjs has the rule) when the turns do not all complete (the lead, 2026-12-23): a reminder whose turn is cut
 * by a cold restart, or ends in a model error, counts like one that changed nothing. Core runs a cut turn on after the restart,
 * without a new reminder, so each restart may add one turn. Over any mix: at most three reminders in all, the manager told once,
 * then nobody runs for a minute. Technique: state transitions, one path per mix, a Project's task and a
 * Default one each.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { json } from './ps1-worker/fixture.mjs'
import { boot, createProject, createTask, idle, quiet, restart, when } from './owner-answer/harness.mjs'
import { LOOP, countsOf, heardBy, runsOut, standsStill } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 500_000 })
/** Long enough to prepare the next reminder's turn before it comes. */
const QUIET_SECONDS = 4
let h
after(() => h?.stop())

const COMPLETES = 'completes'
const CUT = 'cut by a restart'
const FAILS = 'fails'
/** How each turn after the brief goes, the rest complete. */
const MIXES = Object.freeze([
  [CUT, CUT, CUT], [COMPLETES, CUT, COMPLETES], [CUT, COMPLETES, CUT], [COMPLETES, FAILS], [CUT, FAILS],
])
for (const steps of MIXES) test('LOOP-CUT-ST the turns after the brief: ' + steps.join(', then ') + ': at most ' + LOOP.reminders + ' reminders in all, its manager told once, then nobody runs', OPTIONS, async (t) => {
  await h?.stop()
  let main
  ;({ h, main } = await boot(undefined, { quietWindowSeconds: QUIET_SECONDS }))
  const project = await createProject()
  await quiet(main, project.session)
  const tasks = await Promise.all([createTask(project.session), createTask(main)])
  const rows = [{ name: 'Project', manager: project.session, task: tasks[0] }, { name: 'Default', manager: main, task: tasks[1] }]
  const sessions = rows.map(({ task }) => task.session)
  for (const [i, step] of steps.entries()) {
    // After a restart this was said before the host came up (below): the cut turn runs on at once.
    if (steps[i - 1] !== CUT) for (const sessionId of sessions) {
      if (step === CUT) await h.call('oaHoldNext', { sessionId })
      if (step === FAILS) await h.call('queue', { sessionId, scripts: [[{ fail: 'QUOTA' }]] })
    }
    for (const { task } of rows) await when(async () => (await countsOf(task)).turns === i + 2 && (step !== CUT || await h.call('oaHeld', { sessionId: task.session })), 'turn ' + (i + 1) + ' (' + step + '): ' + json(await countsOf(task)))
    if (step !== CUT) for (const sessionId of sessions) await idle(sessionId)
    else {
      const next = steps[i + 1]
      ;({ h } = await restart((home) => fs.writeFileSync(path.join(home, 'fbtest-next-turns.json'), JSON.stringify({ hold: next === CUT ? sessions : [], fail: next === FAILS ? sessions : [] }))))
    }
  }
  await runsOut(rows, 'the mix')
  await standsStill(rows, 'the mix')
  for (const { name, manager, task } of rows) {
    const counts = await countsOf(task)
    const heard = await heardBy(manager, task)
    t.diagnostic(steps.join(', ') + ', ' + name + ': ' + json({ ...counts, managerTold: heard.length }))
    assert.ok(counts.reminders <= LOOP.reminders, name + ': reminders: ' + json(counts))
    assert.ok(counts.turns <= 1 + counts.reminders + steps.filter((step) => step === CUT).length, name + ': turns: ' + json(counts))
    assert.equal(heard.length, 1, name + ': its manager is told once: ' + json(heard))
  }
})
