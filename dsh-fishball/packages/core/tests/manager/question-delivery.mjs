/**
 * How an accepted answer reaches the manager (registration-free; the entry registers them), from the user's final
 * delivery rules alone (2026-11-30, R1–R4) and the lead's relays of the same day. R1: an accepted send is ONE ordinary
 * user message, steered like the composer: an idle manager starts a turn with it; a busy one admits it at the running
 * turn's next step; several sends while busy each arrive as their own message, in send order. R2: a user Stop or a
 * model error while it waits leaves it queued in DSH and its questions off the pile; nothing is given back. R3: it is
 * GIVEN BACK (its questions return to the pile, the card carries returnedAnswers [{id, selected, custom?, returnedAt}])
 * when it is removed from DSH's queue, when the turn that claimed it ends before admitting it, or after a clean restart
 * before it was admitted; a re-send of them is accepted and the returnedAnswers disappear. R4: DSH refusing the steer
 * itself refuses the POST (409 operation-failed); nothing is queued; the questions stay pending, not returned.
 *
 * Techniques: ST (pending -> sent -> admitted; sent -> queued -> stopped -> admitted on the next wake; sent -> claimed /
 * removed / restarted -> returned -> re-sent), DT (how the wait ends × what follows).
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import {
  CODE, HOST, LONG, SPECS, answerMessages, answerPrompts, arrived, batch, batchAnswers, busy, byQuestionId, cardsOf,
  expectCombinedAnswer, expectPending, expectReturned, expectRefused, fileCards, firstHeld, holdUntilAbort, nothingReturned,
  openCardOf, options, pendingOf, queuedAnswer, refuseSteer, resendOf, textOf, untilReturned, userInputs, userMessages, withWorld,
} from './question-fixture.mjs'

const id = 'MGR-MERGED'
const HELD = Object.freeze({
  preStep: 'agent/pre-step',
  cause: Object.freeze({ user: Object.freeze({ kind: 'user' }), disposed: Object.freeze({ kind: 'disposed' }) }),
  /** DSH's Stop button cancels with the inbox kept (the lead, 2026-11-30: ApiSessionController.cancel, spike S34). */
  stop: Object.freeze({ keepInbox: true }),
  modelFault: 'fbtest: the model call failed',
  flushFault: 'fbtest: the session flush failed',
  sessions: 'sessions',
  /** Core names its manager in one durable record under the profile home (the design's "chat.json"). */
  record: Object.freeze(['fishball', 'chat.json']),
})
const answerTexts = (manager) => answerMessages(manager).map(textOf)

async function waitForInbox(manager, held) {
  const waiting = await until(() => queuedAnswer(manager) !== undefined, HOST.waitMs)
  // Release the blocked model before a failed precondition tears down its host.
  if (!waiting) held.release()
  assert.ok(waiting, 'harness: the send is not waiting in DSH’s queue')
}
/** Cancel, with `cause`, the first `times` turns whose model input carries a Fishball answer envelope. */
function cancelClaims(manager, cause, times) {
  const seen = { claims: 0 }
  manager.ctx.on(HELD.preStep, (input, next) => {
    if (seen.claims >= times || !JSON.stringify(input.messages).includes(HOST.answerPrefix)) return next()
    seen.claims += 1
    manager.cancel(cause)
    return next()
  })
  return seen
}
/** Settle, then nothing of `entries` was admitted on its own. */
async function nothingDelivered(manager) {
  await sleep(HOST.settleMs)
  await manager.whenIdle()
  assert.deepEqual(answerTexts(manager), [], 'nothing is admitted on its own')
}
/** Re-send what came back for `cardIds`: one message carrying `entries`; the given-back answers are gone. */
async function resend({ manager, snapshot, answerCards }, frame, cardIds, entries) {
  assert.ok((await answerCards(resendOf(frame, cardIds))).ok, 'the returned answers can be sent again')
  await arrived(manager, 1, answerMessages)
  assert.equal(answerMessages(manager).length, 1, 'the re-send arrives once')
  expectCombinedAnswer(answerMessages(manager)[0], entries)
  const after = await snapshot()
  assert.ok(nothingReturned(after), 'returnedAnswers disappear after the re-send')
  return after
}

/**
 * R3(c): sends accepted while a turn runs until DSH shuts down are never admitted; after a clean restart they are back.
 * Partial sends can leave the deck open for explicit recovery after restart.
 */
async function sendThenRestart(boot, sdk, sends, { specs = SPECS, holdDeck = false } = {}) {
  return boot(async ({ manager, requests, queueCards, answerCards, snapshot }) => {
    const entries = await fileCards(manager, specs)
    await busy(sdk, manager, requests)
    const sent = new Set()
    for (const pick of sends) {
      const chosen = pick(entries)
      const response = holdDeck ? await queueCards(chosen) : await answerCards(chosen)
      assert.ok(response.ok, 'live turn should accept the answer: HTTP ' + response.status + ' ' + await response.text())
      for (const { cardId, answers } of chosen) for (const { id: qid } of answers) sent.add(cardId + ' ' + qid)
    }
    const unanswered = entries.map(({ cardId, questions }) => ({ cardId, questions: questions.filter(({ id: qid }) => !sent.has(cardId + ' ' + qid)) }))
    expectPending(await snapshot(), manager.id, unanswered.filter(({ questions }) => questions.length > 0))
    assert.deepEqual(answerTexts(manager), [], 'harness: the sends must still be unadmitted when shutdown begins')
    return { sessionId: manager.id, entries }
  }, { modelHook: holdUntilAbort })
}

export function registerQuestionDeliveryCases() {
  // R3(c) within one card: answers of a partly answered card come back beside its unanswered siblings.
  const PARTIAL = [
    ['a queued singleton answer remains recoverable after a clean restart beside its unanswered sibling', batch, [batchAnswers.slice(1)]],
    ['two queued singleton answers survive restart; closing the deck delivers both once', [...batch, LONG.notes], [[batchAnswers[1]], [batchAnswers[0]]]],
  ]
  for (const [title, questions, submissions] of PARTIAL) {
    caseTest('MGR-QUESTION', '', title, options, (t) => withWorld(t, async ({ boot, sdk }) => {
      const { sessionId, entries: [card] } = await sendThenRestart(boot, sdk, submissions.map((answers) => ([{ cardId }]) => [{ cardId, answers }]), { specs: [{ questions }], holdDeck: true })
      await boot(async (world) => {
        const { manager, requests, snapshot } = world
        assert.equal(manager.id, sessionId)
        const returned = submissions.flat()
        const frame = await snapshot()
        const rest = questions.filter(({ id }) => !returned.some((item) => item.id === id))
        const pending = [{ cardId: card.cardId, questions: rest }]
        expectPending(frame, sessionId, pending)
        assert.equal(frame.queuedCount, returned.length)
        await nothingDelivered(manager)
        assert.equal(answerPrompts(requests).length, 0)
        const round = { sessionId, deckId: frame.deckId }
        await world.closeDeck(round)
        await world.closeDeck(round)
        await arrived(manager, 1, answerMessages)
        assert.equal(answerMessages(manager).length, 1)
        assert.equal(answerPrompts(requests).length, 1)
        expectCombinedAnswer(answerMessages(manager)[0], submissions.map((answers) => ({ cardId: card.cardId, answers, questions })))
        expectPending(await snapshot(), sessionId, pending)
      })
    }))
  }

  caseTest(id, 'ST-04 busy', 'A then B and C reach the next model request in one complete, ordered wake', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const [a, b, c] = await fileCards(manager)
      await busy(sdk, manager, requests)
      assert.ok((await answerCards(cardsOf([a]))).ok)
      assert.ok((await answerCards(cardsOf([b, c]))).ok)
      expectPending(await snapshot(), manager.id, [])
      assert.deepEqual(answerTexts(manager), [], 'nothing is admitted before the next step')
      const heldRequests = requests.length
      held.release()
      await arrived(manager, 1, answerMessages)
      const delivered = answerMessages(manager)
      assert.equal(delivered.length, 1, 'one wake for both sends')
      expectCombinedAnswer(delivered[0], [a, b, c])
      const next = requests[heldRequests]
      assert.ok(next, 'no model request after the held one')
      const seen = userInputs(next).filter((m) => textOf(m).includes(HOST.answerPrefix))
      assert.equal(seen.length, 1, 'both sends reach the next request together')
      expectCombinedAnswer(seen[0], [a, b, c])
    }, { modelHook: held.hook })
  }))

  for (const how of ['user Stop', 'model error']) {
    caseTest(id, 'DT-05 waiting message, ' + how, 'R2: a send queued while the manager is busy, then the running turn ends by ' + how + (how === 'user Stop' ? ' (DSH\'s Stop: cancel keeping the inbox)' : '') + ' -> the message stays queued: its questions stay off the pile and nothing is given back; the next send wakes the manager and both arrive, each once, in send order', options, (t) => withWorld(t, async ({ boot, sdk }) => {
      const gate = Promise.withResolvers()
      let first = true
      const hook = async (request) => {
        if (!first) return
        first = false
        if (how === 'user Stop') return holdUntilAbort(request)
        await gate.promise
        throw new Error(HELD.modelFault)
      }
      await boot(async ({ manager, requests, snapshot, answerCards }) => {
        const [a, b] = await fileCards(manager, SPECS.slice(0, 2))
        await busy(sdk, manager, requests)
        assert.ok((await answerCards(cardsOf([a]))).ok)
        if (how === 'user Stop') manager.cancel(HELD.cause.user, HELD.stop)
        else gate.resolve()
        await manager.whenIdle()
        await sleep(HOST.settleMs)
        await manager.whenIdle()
        const frame = await snapshot()
        assert.equal(openCardOf(frame, a.cardId), undefined, 'the waiting send\'s questions stay off the pile')
        assert.ok(nothingReturned(frame), 'nothing is given back: ' + JSON.stringify(frame.cards))
        assert.ok((await answerCards(cardsOf([b]))).ok, 'the next send')
        await arrived(manager, 2, answerMessages)
        const delivered = answerMessages(manager)
        assert.equal(delivered.length, 2, 'each send exactly once: ' + JSON.stringify(delivered.map(textOf)))
        expectCombinedAnswer(delivered[0], [a])
        expectCombinedAnswer(delivered[1], [b])
        expectPending(await snapshot(), manager.id, [])
      }, { modelHook: hook })
    }))
  }

  for (const [how, cause] of [['user Stop', HELD.cause.user], ['owner teardown', HELD.cause.disposed]]) {
    caseTest(id, 'DT-02 claim ends by ' + how, 'before admission, Stop settles the claim; teardown restores both answers for one resend', options, (t) => withWorld(t, async ({ boot }) => {
      await boot(async (world) => {
        const { manager, requests, snapshot, submitCards } = world
        const [a, c] = await fileCards(manager, [SPECS[0], SPECS[2]])
        const seen = cancelClaims(manager, cause, 1)
        assert.ok((await submitCards(cardsOf([a, c]))).ok)
        assert.ok(await until(() => seen.claims >= 1, HOST.waitMs), 'harness: no turn claimed the reply')
        if (cause === HELD.cause.user) {
          await nothingDelivered(manager)
          const stopped = await snapshot()
          expectPending(stopped, manager.id, [])
          assert.ok(nothingReturned(stopped), 'explicit Stop settles the claim')
          assert.equal(answerPrompts(requests).length, 0)
          return
        }
        const frame = await untilReturned(snapshot, [a.cardId, c.cardId])
        expectReturned(frame, a.cardId, a.questions, a.answers)
        expectReturned(frame, c.cardId, c.questions, c.answers)
        await manager.whenIdle()
        assert.deepEqual(answerTexts(manager), [], 'the claimed reply was not admitted')
        expectPending(await resend(world, frame, [a.cardId, c.cardId], [a, c]), manager.id, [])
        assert.equal(answerPrompts(requests).length, 1, 'the model saw the answer exactly once')
      })
    }))
  }

  caseTest(id, 'DT-03 cancel that clears the queue', 'clearing the busy inbox preserves accepted answers and delivers them exactly once', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    let first = true
    await boot(async (world) => {
      const { manager, requests, snapshot, answerCards } = world
      const entries = await fileCards(manager, SPECS.slice(0, 2))
      await busy(sdk, manager, requests)
      assert.ok((await answerCards(cardsOf(entries))).ok)
      manager.cancel(HELD.cause.user)
      await arrived(manager, 1, answerMessages)
      const frame = await snapshot()
      expectPending(frame, manager.id, [])
      assert.ok(nothingReturned(frame))
      assert.equal(answerMessages(manager).length, 1)
      expectCombinedAnswer(answerMessages(manager)[0], entries)
      assert.equal(answerPrompts(requests).length, 1)
    }, { modelHook: async (request) => { if (first) { first = false; await holdUntilAbort(request) } } })
  }))

  caseTest(id, 'DT-03 removed from the queue', 'R3(a): manager busy; a {cards: [A]} send waits in DSH\'s queue and is removed from it -> given back with returnedAnswers; when the turn goes on nothing of it is admitted; one re-send arrives once and clears the returnedAnswers', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async (world) => {
      const { manager, requests, snapshot, answerCards } = world
      const [a] = await fileCards(manager, [SPECS[0]])
      await busy(sdk, manager, requests)
      assert.ok((await answerCards(cardsOf([a]))).ok)
      await waitForInbox(manager, held)
      manager.inbox.remove(queuedAnswer(manager).id)
      const frame = await untilReturned(snapshot, [a.cardId])
      expectReturned(frame, a.cardId, a.questions, a.answers)
      held.release()
      await manager.whenIdle()
      await nothingDelivered(manager)
      await resend(world, frame, [a.cardId], [a])
    }, { modelHook: held.hook })
  }))

  caseTest(id, 'ST-03 restart gives back; MGR-QUESTION an answer accepted during a live turn comes back after a clean restart', 'R3(c): a {cards: [A, B, C]} batch accepted during a live turn and never admitted -> after a clean restart all three are back with returnedAnswers and nothing is delivered on its own; one re-send of them is ONE message and clears every returnedAnswers', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const { sessionId, entries } = await sendThenRestart(boot, sdk, [(all) => cardsOf(all)])
    await boot(async (world) => {
      const { manager, requests, snapshot } = world
      assert.equal(manager.id, sessionId)
      const cardIds = entries.map(({ cardId }) => cardId)
      const frame = await untilReturned(snapshot, cardIds)
      for (const entry of entries) expectReturned(frame, entry.cardId, entry.questions, entry.answers)
      await nothingDelivered(manager)
      assert.equal(answerPrompts(requests).length, 0)
      expectPending(await resend(world, frame, cardIds, entries), manager.id, [])
    })
  }))

  caseTest(id, 'ST-05 restart gives back every send', 'R3(c): three separate sends (C, A, B) accepted during a live turn and never admitted -> after a clean restart each card is back with its own returnedAnswers; re-sending only B clears B\'s and leaves A\'s and C\'s; B arrives as one message', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const { entries } = await sendThenRestart(boot, sdk, [([, , c]) => cardsOf([c]), ([a]) => cardsOf([a]), ([, b]) => cardsOf([b])])
    const [a, b, c] = entries
    await boot(async ({ manager, snapshot, answerCards }) => {
      const frame = await untilReturned(snapshot, entries.map(({ cardId }) => cardId))
      for (const entry of entries) expectReturned(frame, entry.cardId, entry.questions, entry.answers)
      assert.ok((await answerCards(resendOf(frame, [b.cardId]))).ok)
      await arrived(manager, 1, answerMessages)
      assert.equal(answerMessages(manager).length, 1)
      expectCombinedAnswer(answerMessages(manager)[0], [b])
      const after = await snapshot()
      assert.equal(openCardOf(after, b.cardId), undefined, 'B is answered')
      for (const entry of [a, c]) expectReturned(after, entry.cardId, entry.questions, entry.answers)
    })
  }))

  caseTest(id, 'DT-06 delivery failure', 'a failed handoff after acceptance is reported and retried exactly once', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, warnings, submitCards, snapshot }) => {
      const entries = await fileCards(manager, SPECS.slice(0, 2))
      const handoff = t.mock.method(manager, 'followup', () => { throw new Error('fbtest: handoff refused') }, { times: 1 })
      assert.ok((await submitCards(cardsOf(entries))).ok)
      assert.ok(await until(() => handoff.mock.callCount() > 0, HOST.waitMs))
      const [{ id: failedId }] = handoff.mock.calls[0].arguments
      assert.ok(await until(() => warnings.some((args) => args.includes(failedId)), HOST.callBudget), 'failed handoff not reported')
      expectPending(await snapshot(), manager.id, [])
      await arrived(manager, 1, answerMessages)
      assert.equal(answerMessages(manager).length, 1)
      assert.equal(answerMessages(manager)[0].id, failedId)
      expectCombinedAnswer(answerMessages(manager)[0], entries)
    }, { observeWarnings: true })
  }))
  caseTest(id, 'DT-06 queue write refused', 'R4: DSH refuses the queue write itself -> a {cards: [A, B]} POST is refused 409 operation-failed; nothing is queued or admitted; both cards stay pending with no returnedAnswers; once DSH accepts again the same send arrives once', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answerCards, refuseWrite }) => {
      const entries = await fileCards(manager, SPECS.slice(0, 2))
      const write = refuseWrite()
      try {
        await expectRefused(await answerCards(cardsOf(entries)), CODE.failed, 'a refused queue write')
        assert.ok(write.mock.callCount() >= 1, 'harness: the send never reached the queue write')
      } finally { write.mock.restore() }
      await nothingDelivered(manager)
      const frame = await snapshot()
      expectPending(frame, manager.id, pendingOf(entries))
      assert.ok(nothingReturned(frame), 'a refused queue write is not a give-back')
      assert.ok((await answerCards(cardsOf(entries))).ok, 'the same send is accepted once DSH takes it')
      await arrived(manager, 1, answerMessages)
      assert.equal(answerMessages(manager).length, 1)
      expectCombinedAnswer(answerMessages(manager)[0], entries)
    }, { faultQueue: true })
  }))

  // DT-04 (the lead's relay, 2026-11-30): a send never admitted by one manager session must not block a later manager. The
  // replacement is real: a clean restart without core's manager record starts a NEW manager session. Where the old send
  // goes is not specified for a replaced manager, so only the new manager's own send is checked.
  caseTest(id, 'DT-04 a send of an earlier manager does not block', 'a send is accepted while the manager is busy and never admitted; after a clean restart with that manager no longer the recorded one, a NEW manager session starts; a card it files and that is answered reaches the new manager as its own single message', options, (t) => withWorld(t, async ({ boot, home, sdk }) => {
    const { sessionId: oldId } = await sendThenRestart(boot, sdk, [(all) => cardsOf(all)], { specs: [SPECS[0]] })
    const record = join(home, ...HELD.record)
    assert.ok(existsSync(record), 'harness: core keeps no manager record at ' + record)
    await rm(record)
    await boot(async ({ manager, snapshot, answerCards }) => {
      assert.notEqual(manager.id, oldId, 'harness: no new manager session was started')
      const [fresh] = await fileCards(manager, [SPECS[1]])
      assert.ok((await answerCards(cardsOf([fresh]))).ok, 'the new manager\'s card is answered')
      await arrived(manager, 1, answerMessages)
      await sleep(HOST.settleMs)
      await manager.whenIdle()
      const own = userMessages(manager).filter((m) => textOf(m).includes(fresh.cardId))
      assert.equal(own.length, 1, 'the new card\'s answer arrives exactly once')
      expectCombinedAnswer(own[0], [fresh])
      expectPending(await snapshot(), manager.id, [])
    })
  }))

  // Queue edits, recovery races, flush faults (the lead's relay, 2026-11-30).
  caseTest(id, 'DT-07 queued answer edited in DSH\'s queue', 'manager busy: an answer message waits in DSH\'s queue and is replaced in place with the same id (inbox.replace) -> it is NOT given back (no returnedAnswers, the card stays off the pile) and the edited message is admitted once after the turn', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const [a] = await fileCards(manager, [SPECS[0]])
      await busy(sdk, manager, requests)
      assert.ok((await answerCards(cardsOf([a]))).ok)
      await waitForInbox(manager, held)
      const original = queuedAnswer(manager)
      assert.equal(typeof manager.inbox.replace, 'function', 'harness: DSH\'s inbox offers no replace')
      assert.equal(manager.inbox.replace(original.id, structuredClone(original)), true, 'harness: the queued message was not replaced')
      await sleep(HOST.settleMs)
      const frame = await snapshot()
      assert.equal(openCardOf(frame, a.cardId), undefined, 'an edited message is not given back')
      assert.ok(nothingReturned(frame), 'no returnedAnswers after an edit')
      held.release()
      await arrived(manager, 1, answerMessages)
      const delivered = answerMessages(manager)
      assert.equal(delivered.length, 1, 'admitted once')
      assert.equal(delivered[0].id, original.id, 'the edited message (same id) is the one admitted')
      expectCombinedAnswer(delivered[0], [a])
      assert.ok(nothingReturned(await snapshot()))
    }, { modelHook: held.hook })
  }))

  caseTest(id, 'DT-08 a send made while recovery runs', 'a clean restart with an unadmitted stored send (A comes back as returnedAnswers) while a NEW send (B) is made in the new process as early as possible: B is delivered once and is never given back or removed; A is back with returnedAnswers', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const { entries: [a, b] } = await sendThenRestart(boot, sdk, [([a]) => cardsOf([a])])
    await boot(async ({ manager, snapshot, answerCards }) => {
      // As early as the new process allows: the first thing this boot does.
      const response = await answerCards(cardsOf([b]))
      assert.ok(response.ok, 'the new send is accepted: HTTP ' + response.status + ' ' + await response.text())
      expectReturned(await untilReturned(snapshot, [a.cardId]), a.cardId, a.questions, a.answers)
      await arrived(manager, 1, answerMessages)
      await sleep(HOST.settleMs)
      await manager.whenIdle()
      const delivered = answerMessages(manager)
      assert.equal(delivered.length, 1, 'the new send arrives once: ' + JSON.stringify(delivered.map(textOf)))
      expectCombinedAnswer(delivered[0], [b])
      const after = await snapshot()
      assert.equal(openCardOf(after, b.cardId), undefined, 'the new send is never given back')
      expectReturned(after, a.cardId, a.questions, a.answers)
    })
  }))

  caseTest(id, 'DT-09 flush fails after DSH accepted the steer', 'DSH\'s session flush rejects once for the answer\'s send (after the steer): the POST still answers 200 ok, the card stays off the pile with no returnedAnswers, and the message is admitted once', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ ctx, manager, snapshot, answerCards }) => {
      const [a] = await fileCards(manager, [SPECS[0]])
      const sessions = ctx.get(HELD.sessions)
      const real = sessions.flush.bind(sessions)
      let steered = false
      let failed = 0
      const steer = manager.steer.bind(manager)
      t.mock.method(manager, 'steer', (...args) => { steered = true; return steer(...args) })
      // Only the first flush after the steer fails; every other flush is DSH's own.
      sessions.flush = async (...args) => {
        if (steered && failed === 0) { failed += 1; throw new Error(HELD.flushFault) }
        return real(...args)
      }
      t.after(() => { sessions.flush = real })
      const response = await answerCards(cardsOf([a]))
      assert.equal(response.status, 200, 'the POST answers ok: ' + await response.clone().text())
      assert.deepEqual(await response.json(), { ok: true })
      assert.equal(failed, 1, 'harness: the flush after the steer was never called')
      await arrived(manager, 1, answerMessages)
      assert.equal(answerMessages(manager).length, 1, 'admitted once')
      expectCombinedAnswer(answerMessages(manager)[0], [a])
      const frame = await snapshot()
      assert.equal(openCardOf(frame, a.cardId), undefined, 'the card stays off the pile')
      assert.ok(nothingReturned(frame), 'nothing is given back')
    })
  }))

  caseTest(id, 'DT-10 refused re-send keeps returned answers', 'a card back with returnedAnswers (after a clean restart); re-sending them while DSH refuses the steer -> 409 operation-failed; the card is still on the pile WITH the same returnedAnswers (returnedAt unchanged); a later re-send is accepted and clears them', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const { entries: [a] } = await sendThenRestart(boot, sdk, [([a]) => cardsOf([a])])
    await boot(async (world) => {
      const { manager, snapshot, answerCards } = world
      const before = await untilReturned(snapshot, [a.cardId])
      const returned = openCardOf(before, a.cardId).returnedAnswers
      const steer = refuseSteer(t, manager)
      try {
        await expectRefused(await answerCards(resendOf(before, [a.cardId])), CODE.failed, 'a refused re-send')
      } finally { steer.mock.restore() }
      await sleep(HOST.settleMs)
      const after = await snapshot()
      const card = openCardOf(after, a.cardId)
      assert.ok(card, 'the card is still on the pile')
      assert.deepEqual(byQuestionId(card.returnedAnswers ?? []), byQuestionId(returned), 'returnedAnswers unchanged, returnedAt included')
      assert.deepEqual(answerTexts(manager), [], 'nothing was queued')
      await resend(world, after, [a.cardId], [a])
    })
  }))
}
