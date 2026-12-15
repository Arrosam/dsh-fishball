import assert from 'node:assert/strict'
import test from 'node:test'
import { AdmittingManager, sendAnswers, worldFor } from './asks/world.mjs'
import { until } from 'fishball-test-helpers/wait'

async function projected(w, message) {
  assert.ok(await until(() => !w.queue.members(message.id).length && !w.queue.unapplied().length, 2000), 'handoff not projected')
}

async function file(w, ...ids) {
  const label = 'Yes'
  const cardId = await w.ask(...ids.map(id => ({ id, question: 'Accept ' + id + '?', options: [{ label }] })))
  return { cardId, answers: ids.map(id => ({ id, selected: [label] })) }
}

test('Settled replay rejects the whole batch', async t => {
  const agent = new AdmittingManager()
  const w = await worldFor(t, { agent })
  const done = await file(w, 'first')
  const [original] = w.submission([done]).cards
  await projected(w, await sendAnswers(w, agent, [done]))
  const open = await file(w, 'second')
  const before = w.frame()
  const refused = { ok: false, code: 'already-settled' }
  assert.deepEqual(await w.submit([open, original]), refused)
  assert.deepEqual(w.frame(), before)
  assert.deepEqual(await w.submit([original]), refused)
})
