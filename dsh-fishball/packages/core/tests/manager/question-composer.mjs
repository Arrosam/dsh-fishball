/**
 * Owner chat messages through the real manager after the native-composer change (the owner, 2026-12-11, R7): approach
 * D's composer parsing is gone, so a real admitted user message — with an [ask:<cardId>/<questionId>] block or without
 * one, from the owner or not — answers and settles NOTHING; answers arrive only through the POST answer route (its
 * rows are ./question-batching.mjs and ./question-delivery.mjs). The store-level partitions are ../asks/composer.mjs
 * (CARD-COMPOSER-DT-01 / -DT-05); these rows check the same for DSH's real admitted user/message, registration-free.
 *
 * Techniques: DT over the message's source (owner / non-owner) × form (closed block / open header / [skip] block /
 * plain) → the card stays listed.
 */
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import assert from 'node:assert/strict'
import { FORM, HOST, NON_OWNER, call, cardIdOf, expectPending, freeBatch, options, userMessages, withWorld } from './question-fixture.mjs'

const id = 'CARD-COMPOSER-SYS'
const OWNER = Object.freeze({ kind: HOST.user })
/** Approach D's removed literals (test data: what an owner may still type). */
const REMOVED = Object.freeze({ headerStart: '[ask:', end: '[/ask]', skip: '[skip]', lineJoin: '\n' })
const header = (cardId, questionId, question) => REMOVED.headerStart + cardId + '/' + encodeURIComponent(questionId) + '] ' + question
const sections = (cardId, questions, answer) => questions.flatMap(({ id: qid, question }) => [header(cardId, qid, question), answer])
/** The message forms: [label, text(cardId)]. */
const FORMS = Object.freeze([
  ['closed block', (cardId) => [...sections(cardId, freeBatch, 'FBTEST composer answer'), REMOVED.end, 'FBTEST my own words'].join(REMOVED.lineJoin)],
  ['open header with text under it', (cardId) => sections(cardId, freeBatch.slice(0, 1), 'FBTEST composer answer').join(REMOVED.lineJoin)],
  ['[skip] block', (cardId) => [...sections(cardId, freeBatch, REMOVED.skip), REMOVED.end].join(REMOVED.lineJoin)],
  ['plain text', () => 'FBTEST whatever you think'],
])

/** DSH admits one user message from 'source' into the manager; waits until its turn is over. */
async function say(sdk, manager, text, source) {
  const before = userMessages(manager).length
  const { createUserMessage } = await sdk.host('dsh-llm')
  manager.steer(createUserMessage({ source, content: [{ type: 'text', text }] }))
  assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length > before }, HOST.waitMs), 'the message was not admitted')
  await manager.whenIdle()
}

export function registerQuestionComposerCases() {
  for (const [from, source] of [['owner', OWNER], ['non-owner', NON_OWNER]]) {
    for (const [form, text] of FORMS) {
      caseTest(id, 'DT-01 ' + from + ', ' + form, 'R7: a real admitted user message (' + from + ', ' + form + ') settles nothing: the card stays listed with every question pending', options, (t) => withWorld(t, async ({ boot, sdk }) => {
        await boot(async ({ manager, snapshot }) => {
          const cardId = cardIdOf(await call(manager, FORM.ask, { questions: freeBatch }))
          await say(sdk, manager, text(cardId), source)
          await sleep(HOST.quietMs) // a negative wait: a (wrong) settlement would have landed
          expectPending(await snapshot(), manager.id, [{ cardId, questions: freeBatch }])
        })
      }))
    }
  }
}
