/**
 * C08 task-card delivery (DESIGN §41.1 Q2, §41.2 C08/C02): a task Session (the board-bound issuer) files an ordinary
 * ask_user card; the owner answer POST names that task Session as the issuer/target (sessionId, not main), carries a
 * ≥10,000-code-point Chinese multiline answer with blank lines, non-BMP emoji and a unique trailing marker, and the
 * accepted wake is delivered to that original task Session's lane alone, with the answer byte for byte in the
 * summary/envelope, and ownerInputBlocks over the admitted wake returns the answer block intact.
 *
 * Real booted DSH with core alone (c04/sys-world.mjs ops, real task Session from taskSessions.create, real answer
 * route and wake queue); only the board port and scripted model are test harnesses. Techniques: ST (task files →
 * owner POST → accepted queue → task lane wake → extraction), EP (task issuer, not main), BVA (≥10,000 code points,
 * trailing marker).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { WAKE_ORIGIN, WAKE_SOURCE, decodeWakeSource } from 'fishball-shared/wake-source'
import { bootCore } from './support/core-world.mjs'
import { C01 } from './c01/names.mjs'
import { C02 } from './c02/names.mjs'
import { C04 } from './c04/names.mjs'
import { C08, LONG_ANSWER, envelopeOf, summaryOf } from './c08/data.mjs'

const TASK = Object.freeze({ id: 'fbtest-c08-task-a', homeLabel: 'fbtest-c08-task-card', question: 'FBTEST-C08 请完整写下你的回答' })
const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c08', 'sys-world.mjs'), overlay: Object.freeze([C01.boardOff]) })
const EVENTS = '/api/fishball/asks/events'
const B = C04.budget
const R = C02.route

test('C08-TASK-CARD-ST a bound task issuer\'s long free-form answer is accepted and delivered to that task session lane (not main) with the input byte for byte, the trailing marker and ownerInputBlocks extraction intact', { timeout: B.testMs }, async () => {
  const home = newHome(TASK.homeLabel)
  let h
  try {
    h = await bootCore(home, { extension: SYS.extension, overlay: SYS.overlay })
    const main = (await h.call('ensure')).id
    assert.equal((await h.call('portC04', { bindings: {}, mode: C04.mode.ok }))?.ok, true, 'harness: an empty port before the task creates')
    const created = await h.call('createTask', { taskId: TASK.id })
    assert.equal(created.live, true, 'harness: the task Session is live: ' + JSON.stringify(created))
    const taskSession = created.sessionId
    assert.notEqual(taskSession, main, 'precondition: the task Session is not main')
    assert.equal((await h.call('portC04', { bindings: { [TASK.id]: taskSession }, mode: C04.mode.ok }))?.ok, true, 'harness: the task port names the task Session')

    const question = { id: 'fbtest-c08-task-free', header: 'C08 自由回答', question: TASK.question }
    const filed = await h.call('cardCall', { sessionId: taskSession, via: C01.via.definition, name: C02.tools.ask, args: { [C02.argument]: TASK.id, questions: [question] } })
    assert.equal(filed.threw, false, 'harness: the task Session files its card: ' + JSON.stringify(filed))
    const cardId = filed.value?.cardId
    assert.equal(typeof cardId, 'string', 'the task ask returns a cardId')

    const probe = await JsonSseProbe.world(h, EVENTS)
    let frame
    try {
      assert.ok(await probe.wait((messages) => messages.length > 0, B.frameMs), 'a frame on ' + EVENTS)
      frame = probe.messages[0]
    } finally { await probe.close() }
    const card = frame.cards.find((item) => item.cardId === cardId)
    assert.ok(card, 'the task card is listed: ' + JSON.stringify(frame.cards.map((item) => item.cardId)))
    assert.deepEqual({ sessionId: card.sessionId, taskId: card.taskId }, { sessionId: taskSession, taskId: TASK.id }, 'the card names the bound task issuer')
    const round = (frame.decks ?? []).find((item) => item.sessionId === taskSession)
    assert.ok(round?.deckId, 'the task issuer has its own round: ' + JSON.stringify(frame.decks))

    const answer = { id: question.id, selected: [], custom: LONG_ANSWER }
    assert.ok([...LONG_ANSWER].length >= C08.minCodePoints, 'harness: the answer is at least 10,000 code points')
    const body = { sessionId: taskSession, deckId: round.deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers: [answer] }] }
    const response = await h.request(R.answer, { method: R.post, body })
    assert.equal(response.status, R.status.ok, 'the owner answer POST targets the task session and is accepted: ' + JSON.stringify(response))
    assert.deepEqual(response.json, C02.accepted.closed, 'the last answer closes the round and queues it')

    let wakeEvent
    assert.ok(await until(async () => {
      const log = await h.call('logEvents', { sessionId: taskSession })
      wakeEvent = log.find((event) => event.type === C02.dsh.userMessage && event.data?.source?.kind === WAKE_SOURCE.kind && JSON.stringify(event.data).includes(C08.tail))
      return Boolean(wakeEvent)
    }, B.turnMs, B.pollMs), 'the original task session admits the answer wake')
    const items = decodeWakeSource(wakeEvent.data)
    const answers = items.filter(({ origin }) => origin === WAKE_ORIGIN.cardAnswer)
    assert.equal(answers.length, 1, 'the wake carries one card-answer member: ' + JSON.stringify(items.map(({ origin }) => origin)))
    const [item] = answers
    assert.equal(item.ref?.sessionId, taskSession, 'the answer record names the task issuer as its session')
    assert.ok(Array.isArray(item.blocks), 'the answer member carries its block range')
    const delivered = wakeEvent.data.content.slice(...item.blocks)
    const answerBlock = delivered.find((block) => block?.type === 'text' && block.text.includes(C08.answerPrefix))
    assert.ok(answerBlock, 'the task wake carries the answer summary and envelope block')
    assert.equal(summaryOf(answerBlock.text), 'Answered: ' + question.question + ' → ' + LONG_ANSWER, 'the summary carries the whole answer')
    const envelope = envelopeOf(answerBlock.text)
    assert.deepEqual(envelope, { cards: [{ cardId, answers: [{ id: question.id, selected: [], custom: LONG_ANSWER }] }] })
    assert.equal(envelope.cards[0].answers[0].custom, LONG_ANSWER, 'the task wake envelope custom equals the input byte for byte')
    assert.ok(envelope.cards[0].answers[0].custom.endsWith(C08.tail), 'the unique trailing marker is intact at the very end')
    assert.equal(envelope.cards[0].answers[0].custom.split('\n\n').length, LONG_ANSWER.split('\n\n').length, 'blank lines preserved')

    const mainLog = await h.call('logEvents', { sessionId: main })
    const mainMessages = mainLog.filter((event) => event.type === C02.dsh.userMessage)
    const leaked = mainMessages.filter((event) => JSON.stringify(event.data).includes(C08.tail)
      || decodeWakeSource(event.data).some(({ origin }) => origin === WAKE_ORIGIN.cardAnswer))
    assert.deepEqual(leaked, [], 'the task answer wake is not delivered to main')

    let extracted
    assert.ok(await until(async () => {
      extracted = await h.call('ownerInputFor', { sessionId: taskSession, marker: C08.tail })
      return extracted?.found === true && Array.isArray(extracted.blocks) && extracted.blocks.length > 0
    }, B.turnMs, B.pollMs), 'ownerInputBlocks returns the task answer blocks: ' + JSON.stringify(extracted))
    assert.deepEqual(extracted.blocks, [answerBlock], 'ownerInputBlocks returns exactly the admitted answer block')
    assert.equal(extracted.source?.kind, WAKE_SOURCE.kind, 'the extracted answer came from the admitted wake')
    const extractedEnvelope = envelopeOf(extracted.blocks[0].text)
    assert.deepEqual(extractedEnvelope, envelope)
    assert.equal(extractedEnvelope.cards[0].answers[0].custom, LONG_ANSWER)
    assert.ok(extractedEnvelope.cards[0].answers[0].custom.endsWith(C08.tail))
  } finally {
    try { await h?.stop() } finally { removeHome(home, TASK.homeLabel) }
  }
})
