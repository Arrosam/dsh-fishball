/**
 * A file attached in main's conversation before a Clear (card-answer defect 2, R2.3): main's current conversation shows every
 * card, a former main's shows none. Black box over the real question cards and the real answer-attachment admission
 * (tests/asks/world.mjs), with stand-ins of DSH's upload and attachment services that hold a receipt per Agent. Every other
 * conversation is ../project/card-answer-files.test.mjs, over DSH's own upload service.
 * Requirement: uploadSessionId naming the former main → 400 invalid-arguments, reason file-unavailable, even with that
 * Session's own valid receipt: nothing queued, the task's card pending; the current main's receipt then goes.
 * Technique: ST FORMER-ST-01 (main answers → main cleared → the former main, then the current one, named).
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, ROUTE, SUBJECT } from './constants.mjs'
import { json, request, routesFor, row, worldFor } from './world.mjs'

const FORMER = Object.freeze({
  task: 'fbtest-former-task',
  session: Object.freeze({ oldMain: FIXTURE.managerSession, newMain: 'fbtest-former-new-main', task: 'fbtest-former-task-session' }),
  question: Object.freeze({ id: 'fbtest-former-q', question: 'FBTEST-FORMER anything to add?' }),
  unavailable: Object.freeze({ ok: false, code: 'invalid-arguments', reason: 'file-unavailable' }),
})
const S = FORMER.session
const fileOf = (sessionId) => ({ type: 'file', attachment: { attachmentId: 'fbtest-att-' + sessionId, name: 'fbtest.txt', bytes: 3 } })

for (const [when, cleared, owner, taken] of [
  ['before the Clear, main named', false, S.oldMain, true], ['after the Clear, the former main named', true, S.oldMain, false], ['after the Clear, the current main named', true, S.newMain, true],
]) {
  row('FORMER-ST-01', when, 'R2.2/R2.3: a task\'s card answered with a file of the Session uploadSessionId names, ' + when + ' → ' + (taken ? '200, the file queued for the task\'s Session' : '400 file-unavailable, nothing queued, the card pending'), async (t) => {
    let main = S.oldMain
    const agents = new Map(Object.values(S).map((id) => [id, { id, session: { id } }]))
    const queued = []
    const { createAnswerAttachments } = await importBound(SUBJECT.attachments)
    const { admit } = createAnswerAttachments({
      attachments: () => ({ admitPromptContent: async (parts) => parts, isAttachmentError: () => false }),
      // DSH's rule: a receipt resolves for the Agent whose Session uploaded it, for no other.
      fileUploads: () => ({ resolve: (agent, receiptId) => (receiptId === 'fbtest-receipt-' + agent.id ? fileOf(agent.id) : undefined) }),
      imagesSupported: async () => true,
    })
    const w = await worldFor(t, { cards: {
      managerSessionId: () => main, ownsSession: (id) => id === main, resolveAgent: async (id) => agents.get(id),
      taskOf: (id) => (id === S.task ? FORMER.task : null), admitAttachments: admit,
      enqueueForTask: async (taskId, events, sessionId) => { queued.push({ taskId, sessionId, events }) },
    } })
    const ask = w.questions.taskToolDefinitions().find(({ name }) => name === 'ask_user')
    const { cardId } = await ask.execute({ taskId: FORMER.task, questions: [FORMER.question] }, { agent: agents.get(S.task) })
    if (cleared) main = S.newMain
    const { decks, cards } = w.frame()
    const body = {
      sessionId: S.task, deckId: decks.find(({ sessionId }) => sessionId === S.task).deckId, submissionId: 'fbtest-former-submission', uploadSessionId: owner,
      cards: [{ cardId, version: cards.find((card) => card.cardId === cardId).version, answers: [{ id: FORMER.question.id, selected: [], custom: 'FBTEST see the file' }] }],
      attachments: [{ type: 'file', receiptId: 'fbtest-receipt-' + owner }],
    }
    const { routes } = await routesFor(w.questions, () => main)
    const response = await routes.get(ROUTE.answer).fetch(request(ROUTE.answer, ROUTE.post, body))
    const answered = [response.status, await response.json()]
    if (taken) {
      assert.deepEqual(answered, [ROUTE.status.ok, { ok: true, queued: true, closed: true }], json(answered))
      assert.deepEqual(queued.map(({ taskId, sessionId }) => [taskId, sessionId]), [[FORMER.task, S.task]])
      assert.deepEqual(queued[0].events.flatMap(({ payloadRef }) => payloadRef.attachments ?? []), [fileOf(owner)])
      return
    }
    assert.deepEqual(answered, [ROUTE.status.badRequest, FORMER.unavailable], json(answered))
    assert.deepEqual(queued, [], 'nothing queued')
    assert.deepEqual(w.questions.list().find((card) => card.cardId === cardId)?.questions.map(({ id }) => id), [FORMER.question.id], 'still pending')
  })
}
