/**
 * The manager's own question cards, card by card (registration-free; the entry registers them): ask_user is offered to
 * Fishball only, returns a cardId at once (also inside a PTC program), cards survive a reload and a restart and
 * settle once as ordinary user input; a refused steer leaves a question pending (R4); ask_user_withdraw (the user,
 * 2026-11-28) withdraws pending questions and reports answered / skipped / unknown ones. MGR-QUESTION rows.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import {
  CODE, FORM, LONG, WITHDRAW_TOOL, arrived, answerMessages, batch, batchAnswers, busy, call, cardIdOf, expectPending, expectRefused,
  expectUserAnswer, freeAnswers, freeBatch, holdUntilAbort, ids, options, refuseSteer, report, textOf, userInputs, userMessages, withWorld, withdraw,
} from './question-fixture.mjs'

const id = 'MGR-QUESTION'
/** The withdraw tool description's two promises, found in prose. */
const WITHDRAW = Object.freeze({
  unknownId: 'fbtest-not-on-this-card',
  immediate: /\breturns? (?:\w+ )?immediately\b/i,
  // "ask_user cards" or "question cards": since NO-DIRECT-TO-USER part 2 (2026-11-30) they are the only cards.
  ownOnly: /\bonly\b[^.]*\b(?:own|Fishball['’]s)\b[^.]*\b(?:question|ask_user) cards?\b/i,
  carrierDescription: 'Open a question card without waiting', namespace: 'tools',
})
const toolNames = async (inspect, agent) => (await inspect(agent)).tools.map(({ name }) => name)
const expectExpired = async (answer, cardId, answers) => expectRefused(await answer(cardId, answers), CODE.expired, 'a late answer for a withdrawn question')

/** Withdraw and see the page stream push the shrunk card list (onChange fired). */
async function withdrawLive(withAsksStream, agent, args, remaining) {
  return withAsksStream(async (next) => {
    await next()
    const result = await withdraw(agent, args)
    const pending = remaining.length ? [{ cardId: args.cardId, questions: remaining }] : []
    expectPending(await next(({ cards }) => cards.filter(({ state }) => state === FORM.open).length === pending.length &&
      cards.every((card) => card.cardId !== args.cardId || card.questions.length === remaining.length)), agent.id, pending)
    return result
  })
}

export function registerQuestionLifecycleCases() {
  caseTest(id, '', 'native Fishball offers only its own ask_user; an ordinary DSH session retains its native question tool', options, (t) => withWorld(t, async ({ boot, home, inspect }) => {
    await boot(async ({ ctx, manager, snapshot }) => {
      const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: home } })
      const otherTools = await toolNames(inspect, other)
      assert.ok(otherTools.includes(FORM.legacy), 'ordinary DSH sessions must retain ask_user_question')
      assert.ok(!otherTools.includes(FORM.ask), 'ask_user must not leak to ordinary DSH sessions')
      assert.equal((await call(other, FORM.ask, { questions: freeBatch })).isError, true, 'ordinary direct invocation must be refused')
      const fishballTools = await toolNames(inspect, manager)
      assert.ok(fishballTools.includes(FORM.ask), 'native Fishball must advertise ask_user')
      assert.ok(!fishballTools.includes(FORM.legacy), 'Fishball must not advertise the blocking question tool')
      assert.equal((await call(manager, FORM.legacy, { questions: freeBatch })).isError, true, 'Fishball must reject invocation of the legacy tool')
      expectPending(await snapshot(), manager.id, [])
    })
  }))

  caseTest(id, '', 'PTC ask_user returns a cardId inside the program before any user answer', options, (t) => withWorld(t, async ({ boot, inspect }) => {
    // Run the installed executor and its SDK dispatch, substituting only the process carrier
    // because a sandboxed macOS test cannot always start the Node carrier's nested Seatbelt.
    const program = 'console.log(JSON.stringify(await tools.' + FORM.ask + '(' + JSON.stringify({ questions: freeBatch }) + ')))'
    let sdkValue
    const scriptedRuntime = async ({ program: received, bindings }) => {
      assert.equal(received, program)
      const binding = bindings.find(({ global }) => global === WITHDRAW.namespace)
      assert.equal(typeof binding.functions[FORM.legacy], 'undefined', 'PTC must not bind the blocking question tool')
      assert.equal(typeof binding.functions[FORM.ask], 'function', 'PTC should expose tools.ask_user')
      // The Node carrier exposes the JSON value, not the inspection wrapper.
      sdkValue = (await binding.functions[FORM.ask]({ questions: freeBatch })).value
      return { output: [{ type: 'text', text: JSON.stringify(sdkValue) }] }
    }
    await boot(async ({ ctx, manager, snapshot, answer }) => {
      const tools = await toolNames(inspect, manager)
      assert.ok(tools.includes(FORM.program), 'manager must offer the program runner')
      assert.ok(!tools.includes(FORM.legacy), 'manager must not offer the blocking tool directly')
      const out = await call(manager, FORM.program, { code: program, description: WITHDRAW.carrierDescription })
      assert.equal(out.isError, false, textOf(out))
      assert.ok(sdkValue?.cardId, 'the program did not get a card id before submission')
      assert.deepEqual(sdkValue, { cardId: sdkValue.cardId })
      expectPending(await snapshot(), manager.id, [{ cardId: sdkValue.cardId, questions: freeBatch }])
      assert.deepEqual(userMessages(manager), [], 'filing a question must not fabricate user input')

      const skip = [{ id: FORM.free.id, selected: [] }]
      const logs = []
      ctx.logger.exporter({ export: ({ name, type, args }) => logs.push({ name, type, args }) })
      const response = await answer(sdkValue.cardId, skip)
      assert.equal(response.ok, true, 'native empty selection means skipped, not malformed: HTTP ' + response.status + ' ' + await response.text() + '\n' + JSON.stringify(logs))
      await manager.whenIdle()
      expectPending(await snapshot(), manager.id, [])
      assert.equal(userMessages(manager).length, 1, 'one normal user message, excluding DSH context events')
      expectUserAnswer(userMessages(manager)[0], { cardId: sdkValue.cardId, answers: skip }, freeBatch)
    }, { ptc: true, scriptedRuntime })
  }))

  caseTest(id, '', 'native cards survive reload and restart, and settle once through ordinary user input in the original session', options, (t) => withWorld(t, async ({ boot, home }) => {
    const { sessionId, multi, free } = await boot(async ({ manager, reload, snapshot }) => {
      expectPending(await snapshot(), manager.id, [])
      for (const [label, questions] of [['zero questions', []], ['duplicate question ids', [FORM.first, FORM.free]]]) {
        const result = await call(manager, FORM.ask, { questions })
        assert.equal(result.isError, true, label + ' must not file a card: ' + textOf(result))
        expectPending(await snapshot(), manager.id, [])
      }
      const multi = { cardId: cardIdOf(await call(manager, FORM.ask, { questions: batch })), questions: batch }
      const free = { cardId: cardIdOf(await call(manager, FORM.ask, { questions: freeBatch })), questions: freeBatch }
      assert.notEqual(multi.cardId, free.cardId, 'each card keeps an independent id even when a question id is reused')
      assert.deepEqual(userMessages(manager), [], 'no user answered either card before the returns')
      expectPending(await snapshot(), manager.id, [multi, free])
      const reopened = await reload()
      assert.equal(reopened.id, manager.id)
      expectPending(await snapshot(), reopened.id, [multi, free])
      return { sessionId: manager.id, multi, free }
    })

    await boot(async ({ ctx, manager, requests: modelInputs, snapshot, answer, withAsksStream }) => {
      const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: home } })
      const initialUserMessageCount = userMessages(manager).length
      assert.equal(manager.id, sessionId)
      expectPending(await snapshot(), sessionId, [multi, free])

      // Invalid answers leave both cards untouched, so a legacy full batch can still settle one.
      for (const [label, cardId, answers] of [
        ['unknown card', randomUUID(), batchAnswers],
        ['empty answer batch', multi.cardId, []],
        ['duplicate question id', multi.cardId, [batchAnswers[0], batchAnswers[0]]],
        ['answers belong to another card', free.cardId, batchAnswers],
        ['malformed selected field', free.cardId, [{ id: FORM.free.id, selected: FORM.text }]],
      ]) {
        assert.equal((await answer(cardId, answers)).ok, false, label)
        expectPending(await snapshot(), sessionId, [multi, free])
        assert.equal(userMessages(manager).length, initialUserMessageCount, label)
      }

      const freePayload = { cardId: free.cardId, answers: freeAnswers }
      await withAsksStream(async (next) => {
        expectPending(await next(), sessionId, [multi, free])
        assert.equal((await answer(freePayload.cardId, freePayload.answers)).ok, true, 'the later-filed card should settle first')
        const settled = await next(({ cards }) => !cards.some(({ cardId, state }) => cardId === free.cardId && state === FORM.open))
        expectPending(settled, sessionId, [multi])
      })
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, initialUserMessageCount + 1)
      expectUserAnswer(userMessages(manager).at(-1), freePayload, freeBatch)
      assert.equal(modelInputs.length, 1, 'answer must enter the normal manager model turn')
      assert.equal(modelInputs[0].sessionId, sessionId)
      expectUserAnswer(userInputs(modelInputs[0]).at(-1), freePayload, freeBatch)
      assert.deepEqual(userMessages(other), [], 'another session must not receive the answer')

      const multiPayload = { cardId: multi.cardId, answers: batchAnswers }
      assert.equal((await answer(multiPayload.cardId, multiPayload.answers)).ok, true)
      await manager.whenIdle()
      expectPending(await snapshot(), sessionId, [])
      assert.equal(userMessages(manager).length, initialUserMessageCount + 2)
      expectUserAnswer(userMessages(manager).at(-1), multiPayload, batch)
      assert.equal((await answer(multiPayload.cardId, multiPayload.answers)).ok, false, 'settled cards refuse replay')
      assert.equal(userMessages(manager).length, initialUserMessageCount + 2)
    })

    await boot(async ({ manager, snapshot }) => {
      assert.equal(manager.id, sessionId)
      expectPending(await snapshot(), sessionId, [])
      expectUserAnswer(userMessages(manager).at(-2), { cardId: free.cardId, answers: freeAnswers }, freeBatch)
      expectUserAnswer(userMessages(manager).at(-1), { cardId: multi.cardId, answers: batchAnswers }, batch)
    })
  }))

  // The final delivery rule (the user, 2026-11-30, R4): the answer is steered like the composer; a steer DSH refuses
  // refuses the POST (409 operation-failed) and leaves the question pending, so a sibling still answers.
  caseTest(id, '', 'a refused steer leaves that question pending (409 operation-failed) when a sibling is answered', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, answer, snapshot }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
      const [first, second] = batchAnswers
      const steer = refuseSteer(t, manager)
      try {
        await expectRefused(await answer(cardId, [first]), CODE.failed, 'the refused steer')
        assert.ok(steer.mock.callCount() >= 1, 'the valid answer must have reached the steer')
      } finally { steer.mock.restore() }
      expectPending(await snapshot(), manager.id, [{ cardId, questions: batch }])
      assert.deepEqual(userMessages(manager), [], 'the refused steer did not admit a message')

      const response = await answer(cardId, [second])
      assert.ok(response.ok, 'sibling should still be sent: HTTP ' + response.status + ' ' + await response.text())
      await arrived(manager, 1, answerMessages)
      expectPending(await snapshot(), manager.id, [{ cardId, questions: [FORM.first] }])
      assert.equal(userMessages(manager).length, 1, 'only the accepted sibling delivers a message')
      expectUserAnswer(userMessages(manager)[0], { cardId, answers: [second] }, batch)

      // R2 retry: the refused answer, sent again, delivers the summary text for that one question.
      assert.ok((await answer(cardId, [first])).ok, 'the refused answer must be accepted on retry')
      await arrived(manager, 2, answerMessages)
      assert.equal(userMessages(manager).length, 2)
      expectUserAnswer(userMessages(manager)[1], { cardId, answers: [first] }, batch)
    })
  }))

  // ===================================================== ask_user_withdraw (the user, 2026-11-28)
  caseTest(id, 'withdraw tool', 'ask_user_withdraw is offered to Fishball beside ask_user, never to an ordinary session; it says it returns immediately and touches only Fishball\'s own question cards', options, (t) => withWorld(t, async ({ boot, home, inspect }) => {
    await boot(async ({ ctx, manager }) => {
      const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: home } })
      const fishball = (await inspect(manager)).tools
      const tool = fishball.find(({ name }) => name === WITHDRAW_TOOL)
      assert.ok(tool, 'Fishball must offer ' + WITHDRAW_TOOL)
      assert.ok(fishball.some(({ name }) => name === FORM.ask))
      assert.ok(!(await toolNames(inspect, other)).includes(WITHDRAW_TOOL), 'the withdraw tool must not leak to ordinary sessions')
      for (const pattern of [WITHDRAW.immediate, WITHDRAW.ownOnly]) assert.match(tool.description, pattern)
    })
  }))

  caseTest(id, 'withdraw prompt', 'the PTC manager prompt names ask_user_withdraw in Fishball\'s own guidance', options, (t) => withWorld(t, async ({ boot, inspect }) => {
    await boot(async ({ manager }) => {
      const { sections } = await inspect(manager)
      const prose = sections.filter(({ name }) => !name.startsWith('tools:')).map(({ text }) => text)
      assert.equal(prose.filter((text) => text.includes(WITHDRAW_TOOL)).length > 0, true, 'no guidance line names ' + WITHDRAW_TOOL)
    }, { ptc: true, scriptedRuntime: async () => ({ output: [] }) })
  }))

  caseTest(id, 'withdraw all', 'omitted questionIds withdraw every pending question: the card leaves the list at once, a repeat is idempotent, nothing reaches the manager, a late answer is expired', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answer, withAsksStream }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
      assert.deepEqual(await withdrawLive(withAsksStream, manager, { cardId }, []), report(cardId, { withdrawn: ids(batch) }))
      assert.deepEqual(await withdraw(manager, { cardId }), report(cardId, { withdrawn: ids(batch) }), 'withdrawing again reports the same ids')
      await expectExpired(answer, cardId, [batchAnswers[0]])
      await manager.whenIdle()
      expectPending(await snapshot(), manager.id, [])
      assert.deepEqual(userMessages(manager), [], 'a withdrawn question never sends an answer message')
    })
  }))

  caseTest(id, 'withdraw some', 'listed ids are withdrawn once (duplicates count once), ids not on the card are unknown, [] withdraws nothing; the rest still answer normally', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answer, withAsksStream }) => {
      const questions = [...batch, LONG.notes]
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
      assert.deepEqual(await withdraw(manager, { cardId, questionIds: [] }), report(cardId), 'an empty list withdraws nothing')
      expectPending(await snapshot(), manager.id, [{ cardId, questions }])
      const result = await withdrawLive(withAsksStream, manager, { cardId, questionIds: [FORM.first.id, FORM.first.id, WITHDRAW.unknownId] }, [FORM.second, LONG.notes])
      assert.deepEqual(result, report(cardId, { withdrawn: [FORM.first.id], unknown: [WITHDRAW.unknownId] }))
      await expectExpired(answer, cardId, [batchAnswers[0]])
      const sibling = { cardId, answers: [batchAnswers[1]] }
      assert.equal((await answer(cardId, sibling.answers)).ok, true, 'a remaining question still answers')
      await manager.whenIdle()
      expectPending(await snapshot(), manager.id, [{ cardId, questions: [LONG.notes] }])
      assert.equal(userMessages(manager).length, 1, 'only the remaining answer is delivered')
      expectUserAnswer(userMessages(manager)[0], sibling, questions)
    })
  }))

  caseTest(id, 'withdraw answered and skipped', 'answered and skipped questions stand and are reported, not refused; the rest of the card is withdrawn and it leaves the list', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answer }) => {
      const questions = [...batch, LONG.notes, LONG.skipped]
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
      for (const answers of [[batchAnswers[0]], [{ id: LONG.skipped.id, selected: [] }]]) {
        assert.equal((await answer(cardId, answers)).ok, true)
        await manager.whenIdle()
      }
      const delivered = userMessages(manager).length
      assert.deepEqual(await withdraw(manager, { cardId, questionIds: [FORM.first.id, LONG.skipped.id, FORM.second.id] }),
        report(cardId, { withdrawn: [FORM.second.id], answered: [FORM.first.id], skipped: [LONG.skipped.id] }))
      expectPending(await snapshot(), manager.id, [{ cardId, questions: [LONG.notes] }])
      assert.deepEqual(await withdraw(manager, { cardId }), report(cardId, { withdrawn: [FORM.second.id, LONG.notes.id], answered: [FORM.first.id], skipped: [LONG.skipped.id] }),
        'omitted ids report every question of the card by its state')
      expectPending(await snapshot(), manager.id, [])
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, delivered, 'withdrawing sends nothing to the manager')
    })
  }))

  caseTest(id, 'withdraw queued answer', 'an answer accepted but not yet delivered counts as answered (a queued skip as skipped)', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    await boot(async ({ manager, requests, answer }) => {
      const questions = [...batch, LONG.skipped]
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
      await busy(sdk, manager, requests)
      for (const answers of [[batchAnswers[1]], [{ id: LONG.skipped.id, selected: [] }]]) assert.equal((await answer(cardId, answers)).ok, true)
      assert.deepEqual(await withdraw(manager, { cardId }), report(cardId, { withdrawn: [FORM.first.id], answered: [FORM.second.id], skipped: [LONG.skipped.id] }))
    }, { modelHook: holdUntilAbort })
  }))

  caseTest(id, 'withdraw unknown card', 'an unknown card id is a refusal, not an error; malformed input is a tool error; nothing changes', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: freeBatch }))
      assert.deepEqual(await withdraw(manager, { cardId: randomUUID() }), { ok: false, code: CODE.unknownCard })
      for (const [label, args] of [
        ['no cardId', {}], ['cardId not a string', { cardId: 1 }], ['questionIds not an array', { cardId, questionIds: FORM.free.id }],
        ['questionIds not strings', { cardId, questionIds: [1] }],
      ]) assert.equal((await call(manager, WITHDRAW_TOOL, args)).isError, true, label)
      expectPending(await snapshot(), manager.id, [{ cardId, questions: freeBatch }])
    })
  }))

  caseTest(id, 'withdraw survives restart', 'a withdrawal persists with the card: after a restart the question stays gone, a late answer is expired and its sibling still answers', options, (t) => withWorld(t, async ({ boot }) => {
    const cardId = await boot(async ({ manager }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
      assert.deepEqual(await withdraw(manager, { cardId, questionIds: [FORM.first.id] }), report(cardId, { withdrawn: [FORM.first.id] }))
      return cardId
    })
    await boot(async ({ manager, snapshot, answer }) => {
      expectPending(await snapshot(), manager.id, [{ cardId, questions: [FORM.second] }])
      await expectExpired(answer, cardId, [batchAnswers[0]])
      assert.deepEqual(await withdraw(manager, { cardId, questionIds: [FORM.first.id] }), report(cardId, { withdrawn: [FORM.first.id] }))
      assert.equal((await answer(cardId, [batchAnswers[1]])).ok, true)
      await manager.whenIdle()
      expectPending(await snapshot(), manager.id, [])
      assert.equal(userMessages(manager).length, 1)
      expectUserAnswer(userMessages(manager)[0], { cardId, answers: [batchAnswers[1]] }, batch)
    })
  }))
}
