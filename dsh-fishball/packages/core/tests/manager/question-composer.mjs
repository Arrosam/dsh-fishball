/**
 * Answers sent from DSH's composer through the real manager (approach D, the owner, 2026-12-11; requirements C1, C2,
 * and A1 of the follow-ups, which replaced C4's fallback): the owner's ordinary user message, admitted by DSH into
 * Fishball's manager session, settles the cards its block answers; without a header line it settles nothing. The store-level partitions are ../asks/composer.mjs (CARD-COMPOSER-EP/BVA/DT/ST); these rows check the
 * same rules hold for DSH's real admitted user/message (its source and content shapes), registration-free.
 *
 * Techniques: DT over the message's source (owner / non-owner) × form (block / no block) → settled or pending.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FORM, HOST, NON_OWNER, call, cardIdOf, expectPending, freeBatch, options, userMessages, withWorld, withdraw } from './question-fixture.mjs'

const id = 'CARD-COMPOSER-SYS'
const OWNER = Object.freeze({ kind: HOST.user })
const header = (cardId, questionId, question) => '[ask:' + cardId + '/' + encodeURIComponent(questionId) + '] ' + question
const blockFor = (cardId, questions, answer) => [...questions.flatMap(({ id: qid, question }) => [header(cardId, qid, question), answer]), '[/ask]', 'FBTEST my own words'].join('\n')

/** DSH admits one user message from 'source' into the manager; waits until its turn is over. */
async function say(sdk, manager, text, source) {
  const before = userMessages(manager).length
  const { createUserMessage } = await sdk.host('dsh-llm')
  manager.steer(createUserMessage({ source, content: [{ type: 'text', text }] }))
  assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length > before }, HOST.waitMs), 'the message was not admitted')
  await manager.whenIdle()
}

export function registerQuestionComposerCases() {
  for (const [label, source, form, settles] of [
    ['owner, block', OWNER, 'block', true],
    ['owner, no block (A1: an ordinary message)', OWNER, 'plain', false],
    ['non-owner, block', NON_OWNER, 'block', false],
    ['non-owner, no block', NON_OWNER, 'plain', false],
  ]) {
    caseTest(id, 'DT-01 ' + label, 'a real admitted user message (' + label + ') ' + (settles ? 'settles every question of the card: it leaves the list and ask_user_withdraw reports them answered' : 'settles nothing: the card stays listed'), options, (t) => withWorld(t, async ({ boot, sdk }) => {
      await boot(async ({ manager, snapshot }) => {
        const cardId = cardIdOf(await call(manager, FORM.ask, { questions: freeBatch }))
        const text = form === 'block' ? blockFor(cardId, freeBatch, 'FBTEST composer answer') : 'FBTEST whatever you think'
        await say(sdk, manager, text, source)
        if (!settles) {
          await sleep(HOST.quietMs) // a negative wait: a (wrong) settlement would have landed
          expectPending(await snapshot(), manager.id, [{ cardId, questions: freeBatch }])
          return
        }
        let frame
        assert.ok(await until(async () => { frame = await snapshot(); return !frame.cards.some((card) => card.cardId === cardId) }, HOST.waitMs), 'the card is still listed: ' + JSON.stringify(frame?.cards))
        const report = await withdraw(manager, { cardId, questionIds: freeBatch.map(({ id: qid }) => qid) })
        assert.deepEqual([...report.answered].sort(), freeBatch.map(({ id: qid }) => qid).sort())
      })
    }))
  }
}
