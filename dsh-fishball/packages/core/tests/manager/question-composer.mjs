/**
 * Question cards answered through DSH's composer, in a booted DSH (the owner, 2026-12-09; DESIGN.md "Answering
 * through the composer"). Black box from the requirements alone: the manager's real ask_user files the card, DSH
 * admits a user message to the manager session (steer, as the composer's send does), and the page's asks stream shows
 * what is pending. The unit-level decision tables are in ../asks/composer-reply.mjs; these rows check the real DSH
 * admission path end to end.
 * - ST MGR-QREPLY-ST-01: pending -> the owner's message quoting the question with an answer is admitted -> the
 *   question is settled; the message reached the model as the user's own message and core added no other message;
 * - DT MGR-QREPLY-DT-01: a message carrying a principal (another caller of DSH's user RPC), or quoting nothing, or
 *   only quoting -> the question stays pending.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FORM, HOST, call, cardIdOf, expectPending, options, textOf, userInputs, userMessages, withWorld } from './question-fixture.mjs'

const ID = 'MGR-QREPLY'
/** Fixture data: not product values. */
const Q = Object.freeze({ id: 'fbtest-qreply', question: 'FBTEST Which branch gets the build?', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) })
const QUOTED = '> ' + Q.question
const SOURCE = Object.freeze({
  owner: Object.freeze({ kind: HOST.user, rpcId: 'fbtest-rpc-owner' }),
  /** DSH's user RPC source naming another caller (the requirement: a message with a principal never answers). */
  caller: Object.freeze({ kind: HOST.user, rpcId: 'fbtest-rpc-caller', principal: Object.freeze({ kind: 'token', id: 'fbtest-caller' }) }),
})

/** DSH admits one user message to the manager (the composer's send); waits until its turn is over. */
async function send(sdk, manager, source, text) {
  const { createUserMessage } = await sdk.host('dsh-llm')
  const before = userMessages(manager).length
  manager.steer(createUserMessage({ source, content: [{ type: 'text', text }] }))
  assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length > before }, HOST.waitMs), 'DSH did not admit the message')
  await manager.whenIdle()
}

export function registerQuestionComposerCases() {
  caseTest(ID, 'ST-01 answered by the owner\'s quoting message', 'pending -> the owner\'s admitted message "> <question>\\n\\nStable" settles the question; the model saw exactly that message as the user\'s; no other user message was added', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    await boot(async ({ manager, snapshot, requests }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [Q] }))
      expectPending(await snapshot(), manager.id, [{ cardId, questions: [Q] }])
      const text = QUOTED + '\n\nStable'
      await send(sdk, manager, SOURCE.owner, text)
      assert.ok(await until(async () => (await snapshot()).cards.length === 0, HOST.waitMs), 'the quoted question is still pending')
      expectPending(await snapshot(), manager.id, [])
      await sleep(HOST.quietMs)
      await manager.whenIdle()
      assert.deepEqual(userMessages(manager).map(textOf), [text], 'only the sent composer message counts; core adds none')
      assert.equal(textOf(userInputs(requests.at(-1)).at(-1)), text, 'the model receives the owner\'s message as it was sent')
    })
  }))

  caseTest(ID, 'DT-01 not an answer', 'a quoting message carrying a principal, a message without the quote, and one with only the quote are admitted as ordinary messages and leave the question pending', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    await boot(async ({ manager, snapshot }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: [Q] }))
      for (const [label, source, text] of [
        ['a principal', SOURCE.caller, QUOTED + '\n\nStable'],
        ['no quote', SOURCE.owner, 'Stable'],
        ['only the quote', SOURCE.owner, QUOTED],
      ]) {
        await send(sdk, manager, source, text)
        await sleep(HOST.quietMs)
        const frame = await snapshot()
        assert.equal(frame.cards.length, 1, label + ': the question must stay pending')
        expectPending(frame, manager.id, [{ cardId, questions: [Q] }])
      }
      await send(sdk, manager, SOURCE.owner, QUOTED + '\n\nPreview')
      assert.ok(await until(async () => (await snapshot()).cards.length === 0, HOST.waitMs), 'the owner\'s quoting message settles it afterwards')
    })
  }))
}
