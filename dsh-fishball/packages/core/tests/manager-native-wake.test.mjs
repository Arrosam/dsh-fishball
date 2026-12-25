/**
 * Main woken by DSH alone after a restart (final review of 1.4.0, core Medium 6): no Fishball page is opened and no
 * Fishball wake is queued, only one of main's own DSH schedules comes due. A booted DSH with core and DSH's real
 * scheduler (manager/native-wake-world.mjs), restarted before the schedule is due; the scripted model calls a private
 * skill tool in the reminder's own turn.
 *
 * Technique: state transition (restarted, main not loaded -> woken by the schedule).
 * | id | input | expected |
 * |---|---|---|
 * | NATIVE-WAKE-ST-01 | the schedule fires in the restarted DSH | the reminder's turn calls private_skill_list and gets the list, not the refusal; main is published once the turn is over |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { F06A } from './f06a/names.mjs'

const OPTIONS = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'native-wake-world.mjs'),
  overlay: [F06A.boardOff], profileConfig: { wake: { quietWindowSeconds: 1 } },
})
const SKILL = Object.freeze({ tool: 'private_skill_list', refused: 'not-manager', result: 'tool/result' })
const BUDGET = Object.freeze({ dueMs: 15_000, turnMs: 60_000, settleMs: 10_000, pollMs: 100 })

test('NATIVE-WAKE-ST-01 a DSH schedule wakes main after a restart: its private skills work in that very turn', { timeout: 180_000 }, async (t) => {
  let h = await bootCore(undefined, OPTIONS)
  t.after(() => h.stop())
  const { id: sessionId } = await h.call('ensure')
  const due = Math.ceil((Date.now() + BUDGET.dueMs) / 1_000) * 1_000
  const created = await h.call('ownCreate', { sessionId, args: { title: 'fbtest reminder', prompt: 'fbtest native wake', rrule: F06A.oneTime(due) } })
  assert.equal(created.isError, false, created.text)
  const { home } = h
  await h.kill()
  h = await bootCore(home, OPTIONS)
  assert.ok(Date.now() < due, 'harness: the restart took longer than the lead of the schedule')
  assert.equal(await h.call('managerId'), null, 'precondition: nothing activated main yet')
  await h.call('queue', { sessionId, scripts: [[{ tool: SKILL.tool, args: {} }]] })

  const events = () => h.call('logEvents', { sessionId })
  const ofType = async (type) => (await events()).filter((e) => e.type === type)
  assert.ok(await until(async () => (await ofType(F06A.dsh.turnEnd)).length > 0, BUDGET.turnMs, BUDGET.pollMs), 'the reminder started no turn')
  const results = (await ofType(SKILL.result)).map((e) => JSON.stringify(e.data))
  assert.equal(results.length, 1, 'the scripted call ran once: ' + results)
  assert.equal(results[0].includes(SKILL.refused), false, 'the private skills were refused: ' + results[0])
  assert.ok(await until(async () => await h.call('managerId') === sessionId, BUDGET.settleMs, BUDGET.pollMs), 'main is not published after its turn')
})
