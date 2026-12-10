/**
 * Question cards answered through DSH's composer (the owner, 2026-12-09; DESIGN.md "Answering through the composer").
 * Black box from the requirements alone, over the question cards' public exports (list, useApproval, the withdraw
 * tool) with the stand-in manager of ../history/b5-questions.mjs, whose admit(message) is DSH admitting a message to
 * the manager session (a 'user/message' session event carrying it).
 * Requirements:
 * - a pending question is settled when the owner's own message (source.kind 'user' and NO 'principal' field) is
 *   admitted to the manager session and holds a Markdown blockquote ("> ..." lines) whose text equals the question
 *   text, white space runs compared as one space; the rest of the message (trimmed) is the answer;
 * - an answer that is exactly an option's label selects it (so an approve: true option approves its request through
 *   useApproval); any other text is the user's own words and approves nothing;
 * - every quoted question gets the same answer; each quote answers at most one pending question, oldest card first;
 * - no matching quote, or only quotes (an empty answer), settles nothing; withdrawn questions are not settled;
 * - an amenity's (sourced) question is settled through its provider's onAnswer; with the provider gone it stays pending;
 * - core's own reply (the answer route's message) is unaffected;
 * - a blockquote line may have up to three leading spaces before its '>' (the owner, 2026-12-10); four make it no
 *   quote (BVA 0 / 1 / 3 / 4).
 * Techniques: DT ASKQ-REPLY-DT-01 (quote x rest -> settles), DT -DT-02 (source -> settles), DT -DT-03 (answer text
 * -> approval), EP -EP-01 (answer text -> the provider's answer), BVA -BVA-01 (quotes 0 / 1 / 2, duplicates),
 * ST -ST-01 (pending -> withdrawn / answered -> quoted again), ST -ST-02 (provider gone -> back), UC -UC-01 (core's
 * own reply).
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { FIXTURE, WAIT } from './constants.mjs'
import { turns } from './world.mjs'
import { PROJECTED, cardWorld } from '../history/b5-questions.mjs'

const t = (id, row, title, fn) => caseTest(id, row, title, { timeout: WAIT.testMs }, fn)
const OWNER = FIXTURE.managerSession
/** The requirements' words. */
const REPLY = Object.freeze({
  owner: Object.freeze({ kind: 'user' }),
  principal: 'principal',
  quoteMarker: '> ',
  notGiven: 'user-approval-not-given',
})
/** Fixture data: not product values. */
const Q = Object.freeze({
  branch: Object.freeze({ id: 'fbtest-cr-branch', question: 'FBTEST Which branch gets the build?', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) }),
  notes: Object.freeze({ id: 'fbtest-cr-notes', question: 'FBTEST Anything for the release notes?' }),
  spaced: Object.freeze({ id: 'fbtest-cr-spaced', question: 'FBTEST Keep  the\tdraft   for later?' }),
  approve: Object.freeze({ id: 'fbtest-cr-approve', question: 'FBTEST Allow the deploy?', request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '7'.repeat(32) }),
    options: Object.freeze([{ label: 'Approve', approve: true }, { label: 'Decline' }]) }),
})
const ANSWER = 'FBTEST ship it on Friday'
/** A distinct askedAt for every card (oldest-first needs an order); harness pacing only. */
const PACE_MS = 5
/** A negative wait: well beyond a settlement's time in this world (tens of milliseconds); harness only. */
const QUIET_MS = WAIT.quietMs * 10

let seq = 0
/** A message as DSH admits it: id, source, one text block. */
const NO_SOURCE = Symbol('no source')
const said = (text, source = REPLY.owner) => ({ id: 'fbtest-cr-' + ++seq, ...(source === NO_SOURCE ? {} : { source }), content: [{ type: 'text', text }] })
/** DSH's Quote in the sent message: every line prefixed "> ". */
const quote = (text, indent = 0) => text.split('\n').map((line) => ' '.repeat(indent) + REPLY.quoteMarker + line).join('\n')
/** The most leading spaces a blockquote marker may have (the owner, 2026-12-10). */
const MAX_INDENT = 3
/** The composer's usual shape: the quote, a blank line, the answer. */
const reply = (answer, ...questions) => [...questions.map((q) => quote(q.question ?? q)), answer].join('\n\n')

/** "cardId/questionId" of every listed pending question. */
const pending = (w) => w.questions.list().flatMap(({ cardId, questions }) => questions.map(({ id }) => cardId + '/' + id)).sort()
const key = (cardId, q) => cardId + '/' + q.id
async function world(t) {
  const w = await cardWorld(t)
  const agent = w.agents.get(OWNER)
  return Object.assign(w, {
    agent,
    async file(...qs) { const cardId = await w.ask(OWNER, ...qs); await sleep(PACE_MS); return cardId },
    /** DSH admits `message` to the manager session. */
    async admit(message) { await agent.admit(message); await turns() },
    /**
     * Admit, then wait until `expected` is the pending list; then a quiet pause either way, so a negative row (nothing
     * settled, already equal) still gives a wrong settlement time to show.
     */
    async expect(message, expected, label) {
      await w.admit(message)
      const want = [...expected].sort()
      await until(async () => JSON.stringify(pending(w)) === JSON.stringify(want), WAIT.settleMs)
      await sleep(QUIET_MS)
      assert.deepEqual(pending(w), want, label)
      assert.deepEqual(agent.inbox.nextStep, [], label + ': the owner\'s message is the answer; core sends nothing more')
    },
  })
}
/** The approval of `q` on `cardId`: ok, or its refusal code. */
const approval = async (w, cardId, q = Q.approve) => {
  const result = await w.questions.useApproval({ cardId, questionId: q.id }, q.request)
  return result?.ok === true ? 'ok' : result?.code
}
/** The withdraw report's lists (the closing observation of a row: answered vs withdrawn). */
const report = async (w, cardId) => {
  const { withdrawn, answered, skipped } = await w.withdraw(OWNER, cardId)
  return { withdrawn: [...withdrawn].sort(), answered: [...answered].sort(), skipped: [...skipped].sort() }
}
/** One amenity question with options (Q.branch's), old enough to be the oldest by default. */
const amenityCard = (over = {}) => ({ ...PROJECTED, question: { ...PROJECTED.question, question: Q.branch.question, options: Q.branch.options }, ...over })
const plain = ({ cardId, questionId, selected, custom }) => ({ cardId, questionId, selected, ...(custom === undefined ? {} : { custom }) })

export function registerComposerReplyCases() {
  // ============================================================== DT-01: the quote and the rest of the message
  const flat = Q.branch.question
  for (const [label, text, settles] of [
    ['the quote, a blank line, the answer', reply('Stable', Q.branch), true],
    ['the answer above the quote', 'Stable\n\n' + quote(flat), true],
    ['the quote rewrapped over two lines (multi-line blockquote)', quote(flat.replace(' gets ', '\ngets ')) + '\n\nStable', true],
    ['white space runs and padding inside the quote', '>   ' + flat.replaceAll(' ', '  \t') + '   \n\nStable', true],
    ['the quote directly followed by the answer line', quote(flat) + '\nStable', true],
    ['the quote indented by one space before ">"', quote(flat, 1) + '\n\nStable', true],
    ['the quote indented by three spaces before ">" (BVA: the most)', quote(flat, MAX_INDENT) + '\n\nStable', true],
    ['the rewrapped quote indented by three spaces on each line', quote(flat.replace(' gets ', '\ngets '), MAX_INDENT) + '\n\nStable', true],
    ['the quote indented by four spaces before ">" (BVA: one too many)', quote(flat, MAX_INDENT + 1) + '\n\nStable', false],
    ['no quote: the answer alone', 'Stable', false],
    ['the question text without the quote marker', flat + '\n\nStable', false],
    ['the question text after other text on the line', 'see ' + quote(flat) + '\n\nStable', false],
    ['a quote of other text', reply('Stable', 'FBTEST Which tag gets the build?'), false],
    ['a quote of the question with its last character cut (BVA)', reply('Stable', flat.slice(0, -1)), false],
    ['a quote of the question plus more words', reply('Stable', flat + ' Today?'), false],
    ['a quote in other letter case', reply('Stable', flat.toUpperCase()), false],
    ['only the quote (empty answer)', quote(flat), false],
    ['the quote and a blank rest', quote(flat) + '\n\n  \t\n ', false],
  ]) {
    t('ASKQ-REPLY-DT-01', label, `the owner's admitted message with ${label} -> ${settles ? 'the quoted question is settled' : 'nothing is settled'}; the other card stays pending; core sends nothing`, async (tc) => {
      const w = await world(tc)
      const cardId = await w.file(Q.branch)
      const other = await w.file(Q.notes)
      await w.expect(said(text), settles ? [key(other, Q.notes)] : [key(cardId, Q.branch), key(other, Q.notes)], label)
    })
  }
  t('ASKQ-REPLY-DT-01', 'white space runs in the question itself', 'a question whose own text holds double spaces and a tab is settled by a quote with single spaces', async (tc) => {
    const w = await world(tc)
    const cardId = await w.file(Q.spaced)
    await w.expect(said(reply(ANSWER, 'FBTEST Keep the draft for later?')), [], 'collapsed white space')
    assert.deepEqual(await report(w, cardId), { withdrawn: [], answered: [Q.spaced.id], skipped: [] })
  })
  t('ASKQ-REPLY-DT-01', 'one question of two on a card', 'quoting one question of a two-question card settles that one; the other stays pending on the same card', async (tc) => {
    const w = await world(tc)
    const cardId = await w.file(Q.branch, Q.notes)
    await w.expect(said(reply('Stable', Q.branch)), [key(cardId, Q.notes)], 'the quoted one')
  })

  // ============================================================== DT-02: whose message
  for (const [label, source, settles] of [
    ["the owner's (kind user, no principal)", { kind: 'user' }, true],
    ['kind user with a principal (another caller)', { kind: 'user', [REPLY.principal]: { kind: 'token', id: 'fbtest-caller' } }, false],
    ['kind user with an empty principal object', { kind: 'user', [REPLY.principal]: {} }, false],
    ['kind user with principal null (the field present)', { kind: 'user', [REPLY.principal]: null }, false],
    ['another source kind', { kind: 'agent' }, false],
    ['no source', NO_SOURCE, false],
  ]) {
    t('ASKQ-REPLY-DT-02', label, `a quoting message whose source is ${label} -> ${settles ? 'settles the question' : 'is ignored; the question stays pending'}`, async (tc) => {
      const w = await world(tc)
      const cardId = await w.file(Q.branch)
      await w.expect(said(reply('Stable', Q.branch), source), settles ? [] : [key(cardId, Q.branch)], label)
    })
  }

  // ============================================================== DT-03: which answers approve
  for (const [label, answer, expected] of [
    ["the approving option's exact label", 'Approve', 'ok'],
    ['the exact label padded with spaces and new lines (trimmed)', '  Approve \n', 'ok'],
    ['the label in other letter case', 'approve', REPLY.notGiven],
    ['the label edited (more words)', 'Approve, but only today', REPLY.notGiven],
    ['the other option\'s label', 'Decline', REPLY.notGiven],
    ['free words', ANSWER, REPLY.notGiven],
  ]) {
    t('ASKQ-REPLY-DT-03', label, `a high-risk question answered by quoting it with ${label} -> settled; useApproval ${expected}`, async (tc) => {
      const w = await world(tc)
      const cardId = await w.file(Q.approve)
      await w.expect(said(reply(answer, Q.approve)), [], label)
      assert.equal(await approval(w, cardId), expected)
    })
  }
  t('ASKQ-REPLY-DT-03', 'not answered yet', 'before any quoting message the high-risk question approves nothing; a message quoting it with only the quote still approves nothing', async (tc) => {
    const w = await world(tc)
    const cardId = await w.file(Q.approve)
    assert.equal(await approval(w, cardId), REPLY.notGiven)
    await w.expect(said(quote(Q.approve.question)), [key(cardId, Q.approve)], 'only the quote')
    assert.equal(await approval(w, cardId), REPLY.notGiven)
  })
  t('ASKQ-REPLY-DT-03', 'the same answer for every quote', 'one message quoting the high-risk question and a free question with "Approve": both settled, the approval given (the same text answers both)', async (tc) => {
    const w = await world(tc)
    const approveCard = await w.file(Q.approve)
    const notesCard = await w.file(Q.notes)
    await w.expect(said(reply('Approve', Q.approve, Q.notes)), [], 'both quoted')
    assert.equal(await approval(w, approveCard), 'ok')
    assert.deepEqual(await report(w, notesCard), { withdrawn: [], answered: [Q.notes.id], skipped: [] })
  })

  // ============================================================== EP-01: the answer the provider gets
  for (const [label, text, answer] of [
    ['an exact option label', 'Stable', { selected: ['Stable'] }],
    ['an exact label, padded', ' \n Preview  ', { selected: ['Preview'] }],
    ['a label in other case', 'stable', { selected: [], custom: 'stable' }],
    ['a label edited', 'Stable, then Preview', { selected: [], custom: 'Stable, then Preview' }],
    ['two lines of own words (trimmed)', '  first line\nsecond line  ', { selected: [], custom: 'first line\nsecond line' }],
  ]) {
    t('ASKQ-REPLY-EP-01', label, `an amenity's question quoted with ${label} -> its provider's onAnswer gets ${JSON.stringify(answer)}; it leaves the list`, async (tc) => {
      const w = await world(tc)
      const amenity = w.project([amenityCard()])
      assert.deepEqual(pending(w), [key(PROJECTED.cardId, PROJECTED.question)], 'harness: the amenity question is listed')
      await w.expect(said(reply(text, Q.branch)), [], label)
      assert.deepEqual(amenity.answers.map(plain), [{ cardId: PROJECTED.cardId, questionId: PROJECTED.question.id, ...answer }])
    })
  }

  // ============================================================== BVA-01: quotes 0 / 1 / 2, the same text on two cards
  t('ASKQ-REPLY-BVA-01', 'two quotes, two cards', 'one message quoting questions of two cards: both settled with the same answer', async (tc) => {
    const w = await world(tc)
    const a = await w.file(Q.notes)
    const b = await w.file(Q.spaced)
    const c = await w.file(Q.branch)
    await w.expect(said(reply(ANSWER, Q.notes, Q.spaced)), [key(c, Q.branch)], 'two quoted')
    for (const [cardId, q] of [[a, Q.notes], [b, Q.spaced]]) assert.deepEqual(await report(w, cardId), { withdrawn: [], answered: [q.id], skipped: [] })
  })
  t('ASKQ-REPLY-BVA-01', 'one quote matches, one does not', 'a message quoting a pending question and an unknown text: the pending one is settled', async (tc) => {
    const w = await world(tc)
    const a = await w.file(Q.notes)
    const b = await w.file(Q.branch)
    await w.expect(said(reply(ANSWER, 'FBTEST Not a question here?', Q.notes)), [key(b, Q.branch)], 'one matches')
    assert.deepEqual(await report(w, a), { withdrawn: [], answered: [Q.notes.id], skipped: [] })
  })
  t('ASKQ-REPLY-BVA-01', 'the same text on two cards, one quote', 'two cards ask the same text: one quote answers the oldest card only; a later quote answers the other', async (tc) => {
    const w = await world(tc)
    const older = await w.file(Q.notes)
    const newer = await w.file({ ...Q.notes, id: 'fbtest-cr-notes-again' })
    await w.expect(said(reply(ANSWER, Q.notes)), [newer + '/fbtest-cr-notes-again'], 'the oldest first')
    await w.expect(said(reply('FBTEST and the changelog', Q.notes)), [], 'then the other')
  })
  t('ASKQ-REPLY-BVA-01', 'the same text on two cards, two quotes', 'two identical quotes in one message answer both cards asking that text', async (tc) => {
    const w = await world(tc)
    await w.file(Q.notes)
    await w.file({ ...Q.notes, id: 'fbtest-cr-notes-again' })
    await w.expect(said(reply(ANSWER, Q.notes, Q.notes)), [], 'both')
  })
  t('ASKQ-REPLY-BVA-01', 'the same text twice on one card', 'one card asking the same text twice: one quote answers exactly one of them; the other stays pending; a second message answers it', async (tc) => {
    const w = await world(tc)
    const again = { ...Q.notes, id: 'fbtest-cr-notes-again' }
    const cardId = await w.file(Q.notes, again)
    await w.admit(said(reply(ANSWER, Q.notes)))
    assert.ok(await until(async () => pending(w).length === 1, WAIT.settleMs), 'one of the two is answered: ' + JSON.stringify(pending(w)))
    await sleep(QUIET_MS)
    assert.equal(pending(w).length, 1, 'one quote answers at most one question')
    assert.ok([key(cardId, Q.notes), key(cardId, again)].includes(pending(w)[0]))
    await w.expect(said(reply(ANSWER, Q.notes)), [], 'the second message answers the other')
  })
  t('ASKQ-REPLY-BVA-01', 'the same text twice on one card, two quotes', 'one card asking the same text twice: two identical quotes in one message answer both', async (tc) => {
    const w = await world(tc)
    await w.file(Q.notes, { ...Q.notes, id: 'fbtest-cr-notes-again' })
    await w.expect(said(reply(ANSWER, Q.notes, Q.notes)), [], 'both')
  })
  t('ASKQ-REPLY-BVA-01', 'amenity question older than an own card', 'an amenity question and an own card asking the same text: the quote answers the older one (amenity asked earlier -> the provider; later -> the own card)', async (tc) => {
    const w = await world(tc)
    const own = await w.file(Q.branch)
    const amenity = w.project([amenityCard()])
    await w.expect(said(reply('Stable', Q.branch)), [key(own, Q.branch)], 'the older amenity question')
    assert.equal(amenity.answers.length, 1)
  })
  t('ASKQ-REPLY-BVA-01', 'own card older than an amenity question', 'the same pair with the amenity question asked after the own card: the quote answers the own card; the provider gets nothing', async (tc) => {
    const w = await world(tc)
    await w.file(Q.branch)
    const amenity = w.project([amenityCard({ askedAt: Date.now() + 60_000 })])
    await w.expect(said(reply('Stable', Q.branch)), [key(PROJECTED.cardId, PROJECTED.question)], 'the older own card')
    assert.deepEqual(amenity.answers, [])
  })

  // ============================================================== ST-01: withdrawn / answered, then quoted
  t('ASKQ-REPLY-ST-01', 'withdrawn, then quoted', 'pending -> withdrawn -> quoted: nothing is settled (the withdrawn question is not answered; the card\'s other question stays pending)', async (tc) => {
    const w = await world(tc)
    const cardId = await w.file(Q.branch, Q.notes)
    await w.questions.withdrawToolFor(OWNER).execute({ cardId, questionIds: [Q.branch.id] })
    await w.expect(said(reply('Stable', Q.branch)), [key(cardId, Q.notes)], 'withdrawn')
    assert.deepEqual(await report(w, cardId), { withdrawn: [Q.branch.id, Q.notes.id].sort(), answered: [], skipped: [] })
  })
  t('ASKQ-REPLY-ST-01', 'withdrawn on the older card', 'the older card\'s question with the same text withdrawn: the quote answers the newer card', async (tc) => {
    const w = await world(tc)
    const older = await w.file(Q.notes)
    const newer = await w.file(Q.notes)
    await w.withdraw(OWNER, older)
    await w.expect(said(reply(ANSWER, Q.notes)), [], 'the newer')
    assert.deepEqual(await report(w, newer), { withdrawn: [], answered: [Q.notes.id], skipped: [] })
  })
  t('ASKQ-REPLY-ST-01', 'answered, then quoted again', 'pending -> answered "Decline" -> quoted again with "Approve": the second message settles nothing and approves nothing (an answered question is not pending)', async (tc) => {
    const w = await world(tc)
    const cardId = await w.file(Q.approve)
    await w.expect(said(reply('Decline', Q.approve)), [], 'first answer')
    await w.expect(said(reply('Approve', Q.approve)), [], 'quoted again')
    assert.equal(await approval(w, cardId), REPLY.notGiven)
  })
  t('ASKQ-REPLY-ST-01', 'no quote, then a quote', 'pending -> a message without a quote (nothing) -> a quoting message: settled by the second only', async (tc) => {
    const w = await world(tc)
    const cardId = await w.file(Q.approve)
    await w.expect(said('Approve'), [key(cardId, Q.approve)], 'no quote')
    assert.equal(await approval(w, cardId), REPLY.notGiven)
    await w.expect(said(reply('Approve', Q.approve)), [], 'quoted')
    assert.equal(await approval(w, cardId), 'ok')
  })

  // ============================================================== ST-02: the provider gone
  t('ASKQ-REPLY-ST-02', 'provider gone, then back', 'an amenity question quoted while its provider is gone: nothing reaches any provider; once a provider projects it again it is pending and a new quoting message answers it through that provider', async (tc) => {
    const w = await world(tc)
    const first = w.project([amenityCard()])
    first.off()
    await w.admit(said(reply('Stable', Q.branch)))
    await sleep(QUIET_MS)
    assert.deepEqual(first.answers, [], 'the gone provider got nothing')
    const back = w.project([amenityCard()])
    assert.deepEqual(pending(w), [key(PROJECTED.cardId, PROJECTED.question)], 'still pending when projected again')
    await w.expect(said(reply('Preview', Q.branch)), [], 'answered through the provider that is back')
    assert.deepEqual(back.answers.map(plain), [{ cardId: PROJECTED.cardId, questionId: PROJECTED.question.id, selected: ['Preview'] }])
  })

  // ============================================================== UC-01: core's own reply
  t('ASKQ-REPLY-UC-01', "core's own reply", "a card answered through the answer route (core's own message, which here carries a '> ' line quoting another card's question in its custom text) is delivered as before; the other card stays pending", async (tc) => {
    const w = await world(tc)
    const a = await w.file(Q.notes)
    const b = await w.file(Q.branch)
    assert.deepEqual(await w.questions.answer([{ cardId: a, answers: [{ id: Q.notes.id, selected: [], custom: 'see below\n' + quote(Q.branch.question) + '\nStable' }] }]), { ok: true })
    const message = w.agent.inbox.nextStep.at(-1)
    assert.ok(message, 'harness: the answer route steered its message')
    assert.ok(JSON.stringify(message.content).includes('\\n' + quote(Q.branch.question).replaceAll('\n', '\\n')), 'harness: core\'s own message carries a quote line of the other question: ' + JSON.stringify(message.content))
    await w.admit(message)
    await sleep(QUIET_MS)
    assert.deepEqual(pending(w), [key(b, Q.branch)], "core's own reply settles only what it carries")
  })
}