import assert from 'node:assert/strict'
import test from 'node:test'
import { AdmittingManager, sendAnswers, worldFor } from './asks/world.mjs'
import { CARD, REF, allowed, approvalPort, calling, form, mainCaller, requestOf } from './asks/approval-port.mjs'
import { importBound } from 'fishball-test-helpers/bind'
import { fileURLToPath } from 'node:url'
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
  assert.deepEqual(await w.submit([{ ...original, answers: null }]), refused)
  await w.withdraw(open.cardId)
  assert.deepEqual(await w.submit([open]), { ok: false, code: 'expired' })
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

async function interrupt(t, cause, { wrapTable, cards, prepare = w => file(w, 'first', 'second') } = {}) {
  const agent = new AdmittingManager()
  const w = await worldFor(t, { agent, wrapTable, cards })
  const { createWakeDriver } = await importBound(fileURLToPath(new URL('../src/wake-queue/driver.js', import.meta.url)))
  const driver = createWakeDriver({ queue: w.queue, now: Date.now })
  t.after(() => driver.close())
  driver.bind(agent)
  const replies = await prepare(w)
  const message = await sendAnswers(w, agent, [replies].flat(), { admit: false })
  agent.emit('agent/inbox/claimed', { agent, message })
  const end = { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: cause } } } }
  agent.emit('session/event', agent.session, end)
  agent.emit('session/event', agent.session, end)
  await projected(w, message)
  return w
}

test('User Stop settles claimed answers once', async t => {
  const w = await interrupt(t, 'user')
  assert.deepEqual(w.questions.list(), [])
  assert.deepEqual(w.queue.pending(), [])
  await w.restart()
  assert.deepEqual(w.questions.list(), [])
})

test('Owner teardown restores both editable answers once', async t => {
  const w = await interrupt(t, 'disposed')
  const [card] = w.questions.list()
  assert.deepEqual(card?.returnedAnswers.map(a => a.id), ['first', 'second'])
  assert.deepEqual(w.queue.pending(), [])
  await w.restart()
  assert.deepEqual(w.questions.list(), [card])
})

test('Teardown snapshots never expose a partial handoff', async t => {
  let world, during, queued
  const prepare = async w => {
    world = w
    const cards = [await file(w, 'branch'), await file(w, 'notes', 'release-date')]
    cards[1].answers[1].selected = []
    return cards
  }
  const wrapTable = table => ({
    entries: () => table.entries(),
    get: key => table.get(key),
    put(key, record) {
      if (record.returnedAnswers?.some(answer => answer.id === 'release-date')) {
        during = world.questions.list().flatMap(card => card.returnedAnswers.map(answer => answer.id))
        queued = world.queue.unapplied().flatMap(entry => entry.members.map(member => member.payloadRef.questionId).filter(Boolean))
      }
      return table.put(key, record)
    },
  })
  const w = await interrupt(t, 'disposed', { wrapTable, prepare })
  const ids = ['branch', 'notes', 'release-date']
  assert.deepEqual(queued, ids)
  assert.deepEqual(w.questions.list().flatMap(card => card.returnedAnswers.map(answer => answer.id)), ids)
  assert.deepEqual(during, [])
})

test('Neither Stop nor teardown grants approval', async t => {
  const live = requestOf(REF.offer)
  for (const cause of ['user', 'disposed']) {
    let cardId
    const prepare = async w => {
      cardId = (await w.file(form())).cardId
      return { cardId, answers: [allowed()] }
    }
    const w = await interrupt(t, cause, { prepare, cards: { approvals: approvalPort().approvals } })
    const denied = () => w.questions.useApproval({ cardId, questionId: CARD.questionId }, calling(live), false, mainCaller(live), live.assessment)
    const expected = { ok: false, code: 'user-approval-not-given' }
    assert.deepEqual(await denied(), expected)
    await w.restart()
    assert.deepEqual(await denied(), expected)
  }
})
