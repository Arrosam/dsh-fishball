/**
 * C08 system check over a real in-process DSH (manager/question-fixture.mjs, the T04 world): a free-form answer of
 * at least 10,000 code points submitted through the real answer route closes the deck, arrives as an admitted wake
 * message, and ownerInputBlocks (the owner-words extraction) returns exactly the answer block carrying the input and
 * its trailing marker. C08-2 repeats the check with a repeated body paragraph and extended last line: the extracted
 * answer keeps every repeat and the marker. Only the model is scripted; the card, route, queue and DSH session are
 * real.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { accepted, contextBlock, submission } from './asks/submission.mjs'
import { HOST, answerPrompts, answerText, arrived, fileCards, options, textOf, userInputs, withWorld } from './manager/question-fixture.mjs'
import { C08, LONG_ANSWER, REPEATED_ANSWER, countOf, envelopeOf, summaryOf } from './c08/data.mjs'

const QUESTION = Object.freeze({ id: 'c08-free', header: 'C08 自由回答', question: 'FBTEST-C08 请完整写下你的回答' })
const turnStart = (session) => session.snapshotEvents().findLast(({ type }) => type === 'turn/start')

function scenario(id, title, custom, check) {
  caseTest(id, 'ST admitted wake → ownerInputBlocks', title, options, (t) => withWorld(t, async ({ boot }) => {
    const { ownerInputBlocks } = await import('../src/manager/owner-input.js')
    await boot(async ({ manager: agent, snapshot, post, requests }) => {
      const answer = { id: QUESTION.id, selected: [], custom }
      const [{ cardId, questions }] = await fileCards(agent, [{ questions: [QUESTION], answers: [answer] }])
      const response = await post(submission(await snapshot(), [{ cardId, answers: [answer] }]))
      assert.deepEqual(await response.json(), accepted, 'the last answer closes and queues the round')
      await arrived(agent, 1)
      const start = turnStart(agent.session)
      const event = agent.session.snapshotEvents(start.seq).find(({ type, data }) => type === HOST.userMessage && data.source.kind === HOST.wake)
      assert.ok(event, 'the answer arrived as an admitted wake message')
      const items = decodeWakeSource(event.data)
      const answerItem = items.find(({ origin }) => origin === WAKE_ORIGIN.cardAnswer)
      assert.ok(answerItem && Array.isArray(answerItem.blocks), 'the wake carries a card-answer member')
      const delivered = event.data.content.slice(...answerItem.blocks)
      const full = answerText(questions, { cardId, answers: [answer] })
      const expectedSummary = { type: 'text', text: full.slice(contextBlock.text.length + HOST.summary.line.length) }
      assert.deepEqual(delivered, [contextBlock, expectedSummary], 'the admitted wake carries the summary and envelope')
      const envelope = envelopeOf(delivered[1].text)
      assert.deepEqual(envelope, { cards: [{ cardId, answers: [answer] }] })
      assert.equal(envelope.cards[0].answers[0].custom, custom, 'the wake envelope carries custom unchanged')
      const extracted = await ownerInputBlocks(agent.session, start.data.turn)
      assert.deepEqual(extracted, [expectedSummary], 'ownerInputBlocks returns the answer block alone')
      const extractedEnvelope = envelopeOf(extracted[0].text)
      assert.deepEqual(extractedEnvelope, envelope)
      assert.equal(extractedEnvelope.cards[0].answers[0].custom, custom)
      assert.equal(summaryOf(extracted[0].text), 'Answered: ' + QUESTION.question + ' → ' + custom)
      assert.ok(extracted[0].text.includes(custom), 'the extracted answer block contains the input unchanged')
      let prompt
      assert.ok(await until(() => { prompt = answerPrompts(requests).at(-1); return Boolean(prompt) }, HOST.waitMs), 'the admitted answer reaches a scripted model request')
      const answerInputs = userInputs(prompt).filter((message) => textOf(message).includes(HOST.answerPrefix))
      assert.equal(answerInputs.length, 1, 'one answer message in the model request')
      const requestText = textOf(answerInputs[0])
      assert.ok(requestText.includes(custom), 'the model request carries the full long answer unchanged')
      assert.ok(requestText.includes(custom + C08.blank + C08.answerPrefix), 'the model request carries the summary and envelope with the whole answer')
      assert.equal(envelopeOf(requestText).cards[0].answers[0].custom, custom, 'the model request envelope carries custom byte for byte')
      assert.ok(requestText.includes(C08.tail), 'the trailing marker reaches the model request')
      check?.({ custom, extracted, requestText })
    })
  }))
}

scenario('C08-1', 'a long ordinary free-form answer arrives as an admitted wake and ownerInputBlocks returns its answer block with the input and trailing marker intact', LONG_ANSWER, ({ custom, extracted }) => {
  assert.ok([...custom].length >= C08.minCodePoints)
  assert.equal(envelopeOf(extracted[0].text).cards[0].answers[0].custom, custom)
  assert.ok(extracted[0].text.includes(custom + C08.blank + C08.answerPrefix))
  assert.ok(custom.endsWith(C08.tail), 'the unique trailing marker is at the very end')
})

scenario('C08-2', 'the same answer with a repeated body paragraph and extended last line keeps all three repeats and the trailing marker through the admitted wake and ownerInputBlocks', REPEATED_ANSWER, ({ custom, extracted }) => {
  assert.equal(countOf(REPEATED_ANSWER, C08.repeatedParagraph), C08.repeatedTimes, 'harness: three repeated paragraphs')
  const got = envelopeOf(extracted[0].text).cards[0].answers[0].custom
  assert.equal(got, custom)
  assert.equal(countOf(got, C08.repeatedParagraph), C08.repeatedTimes, 'the repeated paragraph is not deduplicated')
  assert.ok(got.endsWith(C08.tail), 'the trailing marker is present at the end')
})
