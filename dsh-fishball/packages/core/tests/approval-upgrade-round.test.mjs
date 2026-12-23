/**
 * SPEC B12, a task's round and the upgrade: when core withdraws an earlier build's approval question at its start and that was the last
 * open question of a task's round already holding answers, the round is sent to the task's Session, once, as soon as the board's
 * port is registered, at the start or later. Black box over the cards, queue, driver and recipients (./c02/world.mjs).
 * Techniques: DT (port at the start / later x what else the round has), ST (upgraded -> port -> sent -> port again -> restarted).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import { C02 } from './c02/names.mjs'
import { WAKE_ORIGIN, hasCardItems, itemsOf, json, openWorld } from './c02/world.mjs'

const S = C02.session
const Q = C02.question
const OPTIONS = Object.freeze({ timeout: C02.real.testMs })
const OLD = Object.freeze({
  id: 'fbtest-old-approve', question: 'FBTEST-OLD Allow the wipe?', choiceRequired: true, request: Object.freeze({ sessionId: 'fbtest-worker', requestId: 'apr_' + '7'.repeat(32) }),
  options: Object.freeze([Object.freeze({ label: 'Approve', approve: true }), Object.freeze({ label: 'Decline' })]),
})
const question = (id) => ({ id, question: 'FBTEST ' + id + ' ' + randomUUID() })

/**
 * Task A's round as an earlier build left it: `answered` (held, unsent) when asked, the old approval still open and, with `open`,
 * one more open question; then core starts again, the board's port `late` or already there.
 */
async function upgraded(t, { answered = true, open = false, late }) {
  const w = await openWorld(t)
  const text = 'fbtest-held-' + randomUUID()
  const card = await w.ask(S.A, [question(Q.one)])
  const old = await w.ask(S.A, [question(Q.two)])
  const other = open ? await w.ask(S.A, [question(Q.three)]) : undefined
  if (answered) assert.deepEqual(await w.answer(w.body(S.A, [{ cardId: card, answers: [{ id: Q.one, selected: [], custom: text }] }])), C02.accepted.staged, 'harness: the answer is held')
  else await w.withdraw(S.A, card)
  const { table } = w.life.opened
  await table.put(old, { ...table.get(old), questions: [structuredClone(OLD)] })
  const port = w.holder.port
  await w.restart(() => { if (late) w.holder.port = undefined })
  await w.clock.advance(C02.clock.windowMs)
  return { w, text, card, old, other, port }
}
const register = async (w, port) => { w.setPort(port); await w.settle(); await w.clock.advance(C02.clock.windowMs); await w.settle() }
const questionsIn = (message) => itemsOf(message).filter(({ origin }) => origin === WAKE_ORIGIN.cardAnswer).map(({ ref }) => ref.questionId)

for (const late of [false, true]) {
  caseTest('AC-UPG-ROUND', late ? 'port after the start' : 'port at the start', 'B12: the withdrawn approval was the round\'s last open question → ' + (late ? 'nothing goes before the port is registered, then ' : '') + 'the held answer is sent once to the task, without the approval; registering again and a restart send nothing more', OPTIONS, async (t) => {
    const { w, text, old, port } = await upgraded(t, { late })
    if (late) {
      assert.deepEqual(w.cardWakes(S.A), [], 'before the port')
      await register(w, port)
    }
    assert.ok(await w.eventually(() => w.cardWakes(S.A).length > 0), 'the round is sent: ' + json(w.lane(S.A)))
    const [message, ...more] = w.cardWakes(S.A)
    assert.deepEqual(more, [])
    assert.ok(json(message.content).includes(text), 'the held answer')
    assert.deepEqual([questionsIn(message), json(message.content).includes(OLD.question)], [[Q.one], false], 'not the approval')
    assert.equal(w.agent(w.main).followups.some(hasCardItems), false, 'main gets nothing')
    await w.admit(S.A, message)
    assert.equal(w.listed(old), null)
    await register(w, undefined)
    await register(w, port)
    assert.equal(w.cardWakes(S.A).length, 1, 'registered again')
    await w.restart()
    await register(w, port)
    assert.deepEqual([w.cardWakes(S.A), w.lane(S.A)], [[], []], 'restarted')
  })
  caseTest('AC-UPG-ROUND', (late ? 'port after the start' : 'port at the start') + ', another question open', 'B12: another question of the round is still open → nothing is sent until it is answered, then both answers go once', OPTIONS, async (t) => {
    const { w, text, other, port } = await upgraded(t, { late, open: true })
    if (late) await register(w, port)
    assert.deepEqual(w.cardWakes(S.A), [], 'still held')
    const out = await w.answer(w.body(S.A, [{ cardId: other, answers: [{ id: Q.three, selected: [], custom: 'fbtest-last' }] }]))
    assert.deepEqual(out, C02.accepted.closed)
    await w.clock.advance(C02.clock.windowMs)
    assert.ok(await w.eventually(() => w.cardWakes(S.A).length > 0))
    const [message, ...more] = w.cardWakes(S.A)
    assert.deepEqual([more, questionsIn(message).sort()], [[], [Q.one, Q.three].sort()])
    assert.ok(json(message.content).includes(text))
  })
  caseTest('AC-UPG-ROUND', (late ? 'port after the start' : 'port at the start') + ', no answer held', 'B12: the round held no answer → the withdrawal sends the task nothing', OPTIONS, async (t) => {
    const { w, old, port } = await upgraded(t, { late, answered: false })
    if (late) await register(w, port)
    assert.equal(w.listed(old), null)
    assert.deepEqual([w.cardWakes(S.A), w.lane(S.A)], [[], []])
  })
}
