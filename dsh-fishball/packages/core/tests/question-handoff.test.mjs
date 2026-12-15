import assert from 'node:assert/strict'
import test from 'node:test'
import { AdmittingManager, sendAnswers, worldFor } from './asks/world.mjs'
import { PERSONA_ROLE } from '../src/persona.js'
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

test('Trailing content invalidates an attachment reply', async t => {
  const agent = new AdmittingManager()
  const image = { type: 'image', mediaType: 'image/png', data: 'AQID' }
  const cards = { admitAttachments: async () => ({ ok: true, content: [image] }) }
  const w = await worldFor(t, { agent, cards })
  const reply = await file(w, 'image')
  const wake = await sendAnswers(w, agent, [reply], { admit: false, attachments: [image] })
  assert.deepEqual(wake.content.at(-1), image)
  await agent.deliver(wake, { ...wake, content: [...wake.content, { type: 'text', text: 'Extra' }] })
  await projected(w, wake)
  assert.deepEqual(w.questions.list().map(card => card.cardId), [reply.cardId])
})

test('One dismissal publishes both returned questions once', async t => {
  const agent = new AdmittingManager()
  const w = await worldFor(t, { agent })
  const reply = await file(w, 'first', 'second')
  const wake = await sendAnswers(w, agent, [reply], { admit: false })
  const notices = []
  w.questions.onChange(() => notices.push(w.questions.list()))
  await agent.dismiss(wake)
  await projected(w, wake)
  assert.equal(notices.length, 1)
  assert.deepEqual(notices[0][0].questions.map(q => q.id), ['first', 'second'])
})

test('Persona promises grouped deck delivery', () => {
  assert.match(PERSONA_ROLE, /answers and skips.*finishes or dismisses the deck.*together in one wake/i)
  assert.doesNotMatch(PERSONA_ROLE, /each answer arrives as its own/i)
})
