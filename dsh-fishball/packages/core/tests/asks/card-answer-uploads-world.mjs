/**
 * The question cards over a board the case can change while a send is under way (card-answer defect 2): main, a parent
 * Project with a child Project, and a task of the child, as the store reads them (its options' own contracts); the real
 * answer route and the real attachment admission, over stand-ins of DSH's upload service (a receipt per Agent) and
 * attachment store (which a case can hold). Harness of card-answer-former-main.test.mjs and card-answer-held-admission.test.mjs.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, ROUTE, SUBJECT } from './constants.mjs'
import { json, request, routesFor, worldFor } from './world.mjs'

export const BOARD = Object.freeze({
  session: Object.freeze({ main: FIXTURE.managerSession, newMain: 'fbtest-up-new-main', parent: 'fbtest-up-parent-session', child: 'fbtest-up-child-session', task: 'fbtest-up-task-session' }),
  project: Object.freeze({ parent: 'fbtest-up-parent', child: 'fbtest-up-child', sibling: 'fbtest-up-sibling', other: 'fbtest-up-other' }),
  task: 'fbtest-up-task',
  question: Object.freeze({ id: 'fbtest-up-q', question: 'FBTEST-UP anything to add?' }),
  answer: Object.freeze({ id: 'fbtest-up-q', selected: [], custom: 'FBTEST see the file' }),
  accepted: Object.freeze({ ok: true, queued: true, closed: true }),
  unavailable: Object.freeze({ ok: false, code: 'invalid-arguments', reason: 'file-unavailable' }),
})
const S = BOARD.session
const P = BOARD.project
const receiptOf = (sessionId) => 'fbtest-receipt-' + sessionId
/** The durable block of the one file `sessionId`'s composer uploaded. */
export const fileOf = (sessionId) => ({ type: 'file', attachment: { attachmentId: 'fbtest-att-' + sessionId, name: 'fbtest.txt', bytes: 3 } })

export async function uploadsWorld(t) {
  const agents = new Map(Object.values(S).map((id) => [id, { id, session: { id } }]))
  /** What the board says now: main, each Project's Session, the task's Project, and the Projects a conversation's deck shows. */
  const board = {
    main: S.main, projectOf: { [S.parent]: P.parent, [S.child]: P.child }, taskProject: P.child,
    shows: { [S.parent]: [P.parent, P.child, P.sibling], [S.child]: [P.child] },
  }
  /** Every event the store queued, with the lane (Session) it went to. */
  const queued = []
  const enqueue = async (_id, events, sessionId) => { queued.push(...events.map((event) => ({ sessionId, event }))) }
  let hold
  const { createAnswerAttachments } = await importBound(SUBJECT.attachments)
  const { admit } = createAnswerAttachments({
    attachments: () => ({
      async admitPromptContent(parts) { if (hold !== undefined) { hold.entered.resolve(); await hold.released.promise } return parts },
      isAttachmentError: () => false,
    }),
    // DSH's rule: a receipt resolves for the Agent whose Session uploaded it, for no other.
    fileUploads: () => ({ resolve: (agent, receiptId) => (receiptId === receiptOf(agent.id) ? fileOf(agent.id) : undefined) }),
    imagesSupported: async () => true,
  })
  const w = await worldFor(t, { cards: {
    managerSessionId: () => board.main, ownsSession: (id) => id === board.main, resolveAgent: async (id) => agents.get(id), admitAttachments: admit,
    taskOf: (id) => (id === S.task ? BOARD.task : null), taskProjectOf: (id) => (id === BOARD.task ? board.taskProject : null),
    projectOf: (id) => board.projectOf[id] ?? null, projectSessionOf: (id) => Object.keys(board.projectOf).find((sessionId) => board.projectOf[sessionId] === id) ?? null,
    viewerOf: (id) => (board.shows[id] === undefined ? null : { kind: 'subtree', projectId: board.projectOf[id], projectIds: board.shows[id] }),
    enqueueForTask: enqueue, enqueueForProject: enqueue,
  } })
  const { routes } = await routesFor(w.questions, () => board.main)
  const pending = (cardId) => (w.questions.list().find((card) => card.cardId === cardId)?.questions ?? []).map(({ id }) => id)
  return {
    board, queued, pending,
    /** A one-question card of the child Project's task ('task') or of the child Project's own Session ('child'). */
    async ask(issuer) {
      const [tool, input] = issuer === 'task' ? [w.questions.taskToolDefinitions().find(({ name }) => name === 'ask_user'), { taskId: BOARD.task }]
        : [w.questions.projectToolFor({ sessionId: S.child, projectId: P.child }), {}]
      return (await tool.execute({ ...input, questions: [BOARD.question] }, { agent: agents.get(S[issuer]) })).cardId
    },
    /** The owner's POST for the card, with the file of `uploader`'s composer; `uploadSessionId` names it unless it is the card's own. */
    async send(issuer, cardId, uploader) {
      const { decks, cards } = w.frame()
      const sessionId = S[issuer]
      const response = await routes.get(ROUTE.answer).fetch(request(ROUTE.answer, ROUTE.post, {
        sessionId, deckId: decks.find((deck) => deck.sessionId === sessionId).deckId, submissionId: randomUUID(),
        ...(uploader === issuer ? {} : { uploadSessionId: S[uploader] }),
        cards: [{ cardId, version: cards.find((card) => card.cardId === cardId).version, answers: [BOARD.answer] }],
        attachments: [{ type: 'file', receiptId: receiptOf(S[uploader]) }],
      }))
      return [response.status, await response.json()]
    },
    /** Holds the next admissions; `during(sending, change)`: once `sending` is inside one, runs `change`, releases it and answers the send. */
    async during(sending, change) {
      hold = { entered: Promise.withResolvers(), released: Promise.withResolvers() }
      const sent = sending()
      try {
        const early = await Promise.race([hold.entered.promise, sent])
        assert.equal(early, undefined, 'harness: the send was answered before its files were admitted: ' + json(early))
        await change()
        assert.deepEqual(queued, [], 'harness: nothing is queued while the files are being admitted')
      } finally { hold.released.resolve(); hold = undefined }
      return sent
    },
    /** Accepted: the one answer went to `issuer`'s own lane with `uploader`'s file block. */
    assertTaken(answered, issuer, uploader, note = '') {
      assert.deepEqual(answered, [ROUTE.status.ok, BOARD.accepted], note + ': ' + json(answered))
      assert.deepEqual([...new Set(queued.map(({ sessionId }) => sessionId))], [S[issuer]], note + ': only the card\'s own Session')
      assert.deepEqual(queued.flatMap(({ event }) => event.payloadRef.attachments ?? []), [fileOf(S[uploader])], note + ': the uploader\'s file block')
    },
    /** Refused for the file alone: nothing queued, the card pending. */
    assertRefused(answered, cardId, note = '') {
      assert.deepEqual(answered, [ROUTE.status.badRequest, BOARD.unavailable], note + ': ' + json(answered))
      assert.deepEqual(queued, [], note + ': nothing queued')
      assert.deepEqual(pending(cardId), [BOARD.question.id], note + ': still pending')
    },
  }
}
