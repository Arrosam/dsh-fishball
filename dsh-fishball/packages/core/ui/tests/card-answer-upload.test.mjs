/**
 * The conversation an answer's attachments were uploaded in (card-answer defect 2), the deck half, from the requirements
 * alone. R2.1: the send body carries uploadSessionId, the conversation whose composer holds the attachments, only when the
 * answer carries attachments and that conversation is not the card's own Session (answerBodyOf's 4th argument); else the
 * field is left out and everything else of the body is as before.
 * Two levels: answerBodyOf (support/asks-model.mjs) and the live deck page (support/deck-live.mjs) shown in main's and in a
 * Project's conversation.
 * Techniques: DT UPLOADUI-DT-01 (attachments × answering conversation), DT UPLOADDECK-DT-01 (viewer × card issuer ×
 * attachments through DSH's composer), ST UPLOADDECK-ST-01 (no answer → the offered Retry posts the identical body).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel } from './support/asks-model.mjs'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, entryKey, free, qCard, wireAnswer } from './support/deck-cards.mjs'
import { deckCase, sendAgain, show, untilValue } from './support/deck-steps.mjs'

/** Test data: a parent Project with a child Project and the child's task; `round` of a Session. */
const PROJECT = Object.freeze({ parent: 'fbtest-up-parent', child: 'fbtest-up-child' })
const SESSION = Object.freeze({ main: MANAGER, parent: 'fbtest-up-session-parent', child: 'fbtest-up-session-child', task: 'fbtest-up-session-task' })
const roundOf = (sessionId) => 'fbtest-up-round-' + sessionId
/** Who files a card: its card fields beside the question. */
const ISSUER = Object.freeze({
  main: Object.freeze({ sessionId: SESSION.main }), parent: Object.freeze({ sessionId: SESSION.parent, projectId: PROJECT.parent }),
  child: Object.freeze({ sessionId: SESSION.child, projectId: PROJECT.child }), task: Object.freeze({ sessionId: SESSION.task, taskId: 'T-FBTEST-UP', projectId: PROJECT.child }),
})
const FILE = Object.freeze({ id: 'fbtest-up-att-file', part: Object.freeze({ type: 'file', receiptId: 'fbtest-up-receipt' }) })
const IMAGE = Object.freeze({ id: 'fbtest-up-att-image', part: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }) })
const TEXT = 'FBTEST see the file'
const REPLY = Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: true }) })
const cardOf = (issuer) => qCard([free('q', 'FBTEST-UP notes?')], ISSUER[issuer])
/** The one body of an answer to `card`, its submission id left out of the comparison. */
const bodyOf = (card, attachments, uploadSessionId) => ({
  sessionId: card.sessionId, deckId: roundOf(card.sessionId), cards: [{ cardId: card.cardId, version: card.version, answers: [wireAnswer(card.questions[0], [], TEXT)] }],
  ...(attachments.length > 0 ? { attachments } : {}), ...(uploadSessionId === undefined ? {} : { uploadSessionId }),
})
const withoutSubmission = ({ submissionId, ...body }) => { assert.equal(typeof submissionId, 'string'); return body }

// ============================================================================ the model (DT)
for (const [row, issuer, composer, parts, named] of [
  ['a file, another conversation', 'child', SESSION.main, [FILE.part], SESSION.main],
  ['a file and an image, another conversation', 'task', SESSION.parent, [FILE.part, IMAGE.part], SESSION.parent],
  ['an image alone, another conversation', 'parent', SESSION.main, [IMAGE.part], SESSION.main],
  ['a file, the card\'s own conversation', 'parent', SESSION.parent, [FILE.part], undefined],
  ['a file, main\'s card in main', 'main', SESSION.main, [FILE.part], undefined],
  ['a file, the conversation left out', 'child', undefined, [FILE.part], undefined],
  ['no attachment, another conversation', 'child', SESSION.main, [], undefined],
]) {
  caseTest('UPLOADUI-DT-01', row, 'R2.1: answerBodyOf(' + issuer + '\'s entry, answer, ' + show(parts.map(({ type }) => type)) + ', ' + show(composer ?? null) + ') → the body as before' + (named ? ' plus uploadSessionId ' + named : ', no uploadSessionId field'), () => {
    const card = cardOf(issuer)
    const entry = { card, question: card.questions[0], deckId: roundOf(card.sessionId) }
    const body = asksModel().answerBodyOf(entry, wireAnswer(card.questions[0], [], TEXT), parts, composer)
    assert.deepEqual(withoutSubmission(body), bodyOf(card, parts, named))
    assert.equal(Object.hasOwn(body, 'uploadSessionId'), named !== undefined)
  })
}

// ============================================================================ the live deck (DT, ST)
const live = deckLive()
after(() => live.stop())
/** The page showing conversation `viewer`, the one card of `issuer` expanded, `list` attached and the text typed. */
async function attachedIn(t, viewer, issuer, list) {
  const card = cardOf(issuer)
  const d = await live.open(t, { session: SESSION[viewer] })
  await d.deliver({
    managerSessionId: MANAGER, deckId: roundOf(MANAGER), queuedCount: 0, cards: [card],
    decks: [{ ...ISSUER[issuer], deckId: roundOf(card.sessionId), queuedCount: 0 }],
    projects: [{ id: PROJECT.parent, parent_project_id: null, projectSessionId: SESSION.parent }, { id: PROJECT.child, parent_project_id: PROJECT.parent, projectSessionId: SESSION.child }],
  })
  if (!(await d.state()).deck) await d.openDeck()
  assert.equal((await d.state()).deck?.front?.key, entryKey(card), 'precondition: the card is expanded')
  await d.setAttachmentParts(Object.fromEntries(list.map(({ id, part }) => [id, part])))
  await d.setDraft(TEXT)
  await d.setAttachments(list.map(({ id }) => id))
  return { d, card }
}
/** The raw bodies posted, once there are `count`. */
async function posted(d, count) {
  const bodies = await untilValue(() => d.run('deckProbe.posts.map((post) => post.body)'), (list) => list.length >= count)
  assert.equal(bodies.length, count, 'POSTs: ' + show(bodies))
  return bodies
}
/** Whether the deck's Retry is the element an owner's click at its centre reaches (not while the card still slides back). */
const RETRY_REACHABLE = '(() => { const el = document.querySelector(' + show(HOOK.answerRetry) + '); if (!el) return false; const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })()'
for (const [viewer, issuer, list, named] of [
  ['main', 'parent', [FILE], SESSION.main], ['main', 'task', [FILE, IMAGE], SESSION.main], ['parent', 'child', [FILE], SESSION.parent], ['parent', 'task', [FILE], SESSION.parent],
  ['main', 'main', [FILE], undefined], ['parent', 'parent', [FILE], undefined], ['main', 'parent', [], undefined],
]) {
  deckCase('UPLOADDECK-DT-01', issuer + '\'s card in ' + viewer + '\'s conversation, ' + list.length + ' attached', 'R2.1: ' + issuer + '\'s card answered in ' + viewer + '\'s conversation with text and ' + list.length + ' attachments, Enter → ONE POST at the card\'s own Session and round, ' + (named ? 'uploadSessionId ' + named : 'no uploadSessionId'), async (t) => {
    const { d, card } = await attachedIn(t, viewer, issuer, list)
    await d.reply(REPLY)
    await d.enter()
    const [body] = await posted(d, 1)
    assert.deepEqual(withoutSubmission(body), bodyOf(card, list.map(({ part }) => part), named))
  })
}
deckCase('UPLOADDECK-ST-01', 'no answer, then Retry', 'R2.1/R2.4: a Project\'s card answered from main with a file, the network fails → the offered Retry posts the identical body (submissionId and uploadSessionId included)', async (t) => {
  const { d, card } = await attachedIn(t, 'main', 'parent', [FILE])
  await d.reply({ network: true })
  await d.enter()
  const [first] = await posted(d, 1)
  assert.deepEqual(withoutSubmission(first), bodyOf(card, [FILE.part], SESSION.main))
  // The refused card slides back to the front with the Retry on it: a click before it lands meets the moving card's edge.
  assert.equal(await untilValue(() => d.run(RETRY_REACHABLE), Boolean), true, 'the offered Retry can be clicked')
  await d.reply(REPLY)
  await sendAgain(d, true)
  assert.deepEqual(await posted(d, 2), [first, first])
})
