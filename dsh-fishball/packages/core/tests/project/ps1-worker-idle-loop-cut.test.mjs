/**
 * LOOP (./owner-answer/loop.mjs has the rule) when the turns do not all complete. The owner's rule (card question-f916811e,
 * 2026-12-24, "出错的不算"): a reminder whose turn ended in an error or was cut by a restart does not count; three completed ones that
 * changed nothing still end it, the manager is told once, and then nobody runs. So each reminder cut by a restart adds
 * one to the three. Core runs a cut turn on after the restart without a new reminder: one more turn per restart. A turn that ends
 * in an error is told to the manager at once, and the session waits for it. Technique: state transitions, one path per mix with its
 * exact numbers, a Project's task and a Default one each.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { json } from './ps1-worker/fixture.mjs'
import { boot, createProject, createTask, idle, quiet, restart, when } from './owner-answer/harness.mjs'
import { countsOf, heardBy, runsOut, standsStill } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 500_000 })
/** Long enough to prepare the next reminder's turn before it comes. */
const QUIET_SECONDS = 4
let h
after(() => h?.stop())

const COMPLETES = 'completes'
const CUT = 'cut by a restart'
const FAILS = 'fails'
/** How each turn after the brief goes, the rest complete; and the numbers in all (turns: the brief's included). */
const MIXES = Object.freeze([
  // One reminder, cut three times over its one run, then three that complete.
  { steps: [CUT, CUT, CUT], reminders: 4, turns: 8 },
  // The second reminder is cut; the first, third and fourth complete.
  { steps: [COMPLETES, CUT, COMPLETES], reminders: 4, turns: 6 },
  // The first and the second are cut (what completes between them is the first one's run going on), then three complete.
  { steps: [CUT, COMPLETES, CUT], reminders: 5, turns: 8 },
  { steps: [COMPLETES, FAILS], reminders: 2, turns: 3 },
  { steps: [CUT, FAILS], reminders: 1, turns: 3 },
])
for (const { steps, ...expected } of MIXES) test('LOOP-CUT-ST the turns after the brief: ' + steps.join(', then ') + ': ' + expected.reminders + ' reminders and ' + expected.turns + ' turns in all, its manager told once, then nobody runs', OPTIONS, async (t) => {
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
  await standsStill(rows, 'the mix', { windowSeconds: QUIET_SECONDS })
  for (const { name, manager, task } of rows) {
    const counts = await countsOf(task)
    const heard = await heardBy(manager, task)
    t.diagnostic(steps.join(', ') + ', ' + name + ': ' + json({ ...counts, managerTold: heard.length }))
    assert.deepEqual(counts, expected, name)
    assert.equal(heard.length, 1, name + ': its manager is told once: ' + json(heard))
  }
})
