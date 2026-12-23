/**
 * An approval needs an explicit click (card-answer defect 1), the server half. Black box over the real question cards and
 * their real answer route (tests/asks/world.mjs, composer.mjs), from the requirements alone.
 * Requirements:
 * Changed by the approval cards (SPEC B1–B12, 2026-12-23): the only approval is core's own card (./approval-port.mjs), one question
 * with "Allow once" (never needing a note) and "Reject"; a plugin's approval is not shown; an approval an earlier build queued
 * approves nothing. So the shapes with needsNote on the approving option, an approval beside another question of its own card and
 * a projected approval are gone, and R1.6 reads: nothing an earlier build queued approves.
 *  R1.4 an answer item selecting an option marked approve: true without `clicked === true` (missing or any other value) is
 *       refused 400 {ok: false, code: 'invalid-arguments', reason: 'approve-not-clicked'} on every approval card (with or
 *       without needsNote on that option, with or without custom, own or projected), all-or-nothing for the whole send:
 *       nothing queued, every card pending, no approval. With clicked: true it is taken as before; needsNote on the approving
 *       option without a note stays 400 invalid-arguments. clicked on any other answer changes nothing and never approves.
 *  R1.5 `clicked` never reaches the delivered envelope 'Fishball question card answer: {"cards":[...]}'.
 *  R1.6 an answer an earlier build queued (no clicked evidence in its queue payload), admitted after the upgrade: an
 *       approving option without needsNote approves as before; one with needsNote is answered but approves nothing.
 * Techniques: DT CLICK-DT-01 (custom × clicked value → refused / taken), DT CLICK-DT-02 (non-approving answers ×
 * clicked), EP CLICK-EP-01 (a projected approval), BVA CLICK-BVA-01 (the bad card of two first / last), ST
 * CLICK-ST-01 (queued by this build → restart → admitted), ST CLICK-UPG-ST-01 (queued by an earlier build → upgrade →
 * admitted).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { FIXTURE, ROUTE } from './constants.mjs'
import { json, request, routesFor, row, sendAnswers } from './world.mjs'
import { CARD, REF, approvalWorld, besidesUpgrade, requestOf } from './approval-port.mjs'
import { cardOf, projectedCard, wire } from './composer.mjs'

/** Test data and the requirements' words. */
const CLICK = Object.freeze({
  label: Object.freeze({ approve: CARD.allow, decline: CARD.reject, go: 'FBTEST Go', hold: 'FBTEST Hold' }),
  id: Object.freeze({ approval: CARD.questionId, plain: 'fbtest-click-plain', free: 'fbtest-click-free' }),
  request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '6'.repeat(32) }),
  note: 'FBTEST-CLICK only this once',
  refusal: 'No, do not',
  field: 'clicked',
  mark: '\u2060',
  envelope: 'Fishball question card answer: ',
  projected: 'fbtest-click-projected',
  accepted: Object.freeze({ ok: true, queued: true, closed: true }),
  notClicked: Object.freeze({ ok: false, code: 'invalid-arguments', reason: 'approve-not-clicked' }),
  invalid: 'invalid-arguments',
})
const L = CLICK.label
/** EP of an absent click: no field, and every value that is not exactly true. */
const UNCLICKED = Object.freeze([undefined, false, null, 0, 1, '', 'true', 'clicked', {}, [true]])
/** An approval question as an earlier build filed it; `needsNote` on its approving option, `only`: that option alone. */
const approval = ({ needsNote = false, only = false } = {}) => ({
  id: CLICK.id.approval, question: 'FBTEST-CLICK Allow the wipe?', choiceRequired: true, request: CLICK.request,
  options: [{ label: L.approve, approve: true, ...(needsNote ? { needsNote: true } : {}) }, ...(only ? [] : [{ label: L.decline }])],
})
const plain = () => ({ id: CLICK.id.plain, question: 'FBTEST-CLICK Which way?', options: [{ label: L.go }, { label: L.hold, needsNote: true }] })
const free = () => ({ id: CLICK.id.free, question: 'FBTEST-CLICK Anything else?' })
/** `answer` with the field `clicked` as given (undefined: left out). */
const withClick = (answer, clicked) => ({ ...answer, ...(clicked === undefined ? {} : { [CLICK.field]: clicked }) })
const approving = (custom, clicked) => withClick(wire(CLICK.id.approval, [L.approve], custom), clicked)

/** The answer world with the owner's POST through the real route, and the oracles every row shares. */
async function clickWorld(t) {
  const w = await approvalWorld(t)
  const post = async (cards) => {
    const { routes } = await routesFor(w.questions)
    const response = await routes.get(ROUTE.answer).fetch(request(ROUTE.answer, ROUTE.post, w.submission(cards)))
    return { status: response.status, json: await response.json() }
  }
  const approvalOf = (cardId) => w.use({ cardId, questionId: CLICK.id.approval }, requestOf(REF.offer))
  return Object.assign(w, {
    post, approvalOf,
    /** The send is refused exactly as `expected`, nothing is queued, and every card of `pending` ([cardId, ids]) still waits. */
    async refused(cards, expected, pending, note) {
      const out = await post(cards)
      assert.deepEqual([out.status, out.json], [ROUTE.status.badRequest, expected], note + ': ' + json(out))
      assert.deepEqual(w.queue.pending(), [], note + ': nothing was queued')
      for (const [cardId, ids] of pending) assert.deepEqual(w.pending(cardId), ids, note + ': the card stays pending')
    },
    async notApproved(cardId, note) {
      const proof = await approvalOf(cardId)
      assert.equal(proof.ok, false, note + ': ' + json(proof))
    },
    /** Takes the released wake, answers its envelopes' answers, and has DSH admit it. */
    async delivered() {
      const message = w.take()
      const answers = envelopeAnswers(message)
      await w.admit(message)
      return answers
    },
  })
}
/** The answers of every envelope in a steered message, in order. */
const envelopeAnswers = (message) => message.content.filter((block) => block.type === 'text' && block.text.includes(CLICK.envelope))
  .flatMap(({ text }) => JSON.parse(text.slice(text.lastIndexOf(CLICK.envelope) + CLICK.envelope.length)).cards.flatMap(({ answers }) => answers))

// ============================================================================ R1.4 / R1.5 the approving answer (DT)
for (const [note, custom] of [['no note', undefined], ['a note', CLICK.refusal]]) {
  row('CLICK-DT-01', 'Allow once, ' + note + ', not clicked', 'R1.4: "Allow once" selected with ' + note + ' and clicked ' + json(UNCLICKED.map((value) => value ?? null)) + ' (first: absent) → each 400 approve-not-clicked, nothing queued, still pending, no approval', async (t) => {
    const w = await clickWorld(t)
    const cardId = await w.approve()
    for (const clicked of UNCLICKED) await w.refused([cardOf(cardId, approving(custom, clicked))], CLICK.notClicked, [[cardId, [CLICK.id.approval]]], 'clicked ' + json(clicked))
    await w.notApproved(cardId, 'no send was taken')
  })
  row('CLICK-DT-01', 'Allow once, ' + note + ', clicked', 'R1.4/R1.5: "Allow once" selected with ' + note + ' and clicked: true → taken; the envelope answers {id, selected' + (custom ? ', custom' : '') + '} only; once admitted useApproval is ok', async (t) => {
    const w = await clickWorld(t)
    const cardId = await w.approve()
    const out = await w.post([cardOf(cardId, approving(custom, true))])
    assert.deepEqual([out.status, out.json], [ROUTE.status.ok, CLICK.accepted])
    assert.deepEqual(await w.delivered(), [wire(CLICK.id.approval, [L.approve], custom)])
    assert.deepEqual(await w.approvalOf(cardId), { ok: true })
  })
}

// ============================================================================ R1.4 clicked elsewhere (DT)
/** [row, question (null: the approval card), answer]: every answer that selects no approving option. */
const OTHERS = Object.freeze([
  ['the rejection with its note', null, wire(CLICK.id.approval, [L.decline], CLICK.note)],
  ['a skip of an approval', null, wire(CLICK.id.approval, [])],
  ['a plain option', plain(), wire(CLICK.id.plain, [L.go])],
  ['a plain needsNote option alone', plain(), wire(CLICK.id.plain, [L.hold])],
  ['free text', free(), wire(CLICK.id.free, [], CLICK.note)],
])
for (const [label, question, answer] of OTHERS) {
  for (const clicked of [undefined, true]) {
    row('CLICK-DT-02', label + (clicked ? ', clicked: true' : ', no clicked'), 'R1.4/R1.5: ' + label + (clicked ? ' carrying clicked: true' : '') + ' → taken as before; the envelope holds exactly ' + json(answer) + '; nothing is approved', async (t) => {
      const w = await clickWorld(t)
      const cardId = question === null ? await w.approve() : await w.ask(question)
      const out = await w.post([cardOf(cardId, withClick(answer, clicked))])
      assert.deepEqual([out.status, out.json], [ROUTE.status.ok, CLICK.accepted])
      assert.deepEqual(await w.delivered(), [answer])
      assert.equal((await w.approvalOf(cardId)).ok, false)
    })
  }
}
row('CLICK-DT-02', 'text alone with clicked: true', 'R1.4: an approval answered with text and no option, carrying clicked: true → still 400 invalid-arguments, pending, no approval (clicked is no choice)', async (t) => {
  const w = await clickWorld(t)
  const cardId = await w.approve()
  const out = await w.post([cardOf(cardId, withClick(wire(CLICK.id.approval, [], CLICK.note), true))])
  assert.deepEqual([out.status, out.json.code], [ROUTE.status.badRequest, CLICK.invalid])
  assert.deepEqual(w.pending(cardId), [CLICK.id.approval])
  await w.notApproved(cardId, 'text alone')
})

// ============================================================================ R1.4 a provider's approval (EP)
row('CLICK-EP-01', 'a projected approval', 'R1.4, SPEC B3: an amenity\'s projected card with an approve option → not shown; its answer, clicked or not, is refused and the provider hears nothing', async (t) => {
  const w = await clickWorld(t)
  const { source } = w.project([projectedCard(CLICK.projected, approval())])
  assert.deepEqual(w.questions.list(), [])
  for (const clicked of [undefined, true]) assert.equal((await w.post([cardOf(CLICK.projected, approving(CLICK.note, clicked))])).json.ok, false)
  assert.deepEqual(source.calls, [], 'the provider was not called')
})

// ============================================================================ R1.4 all-or-nothing (BVA: the bad item's place)
for (const first of [true, false]) {
  const place = first ? 'first' : 'last'
  const inOrder = (bad, good) => (first ? [bad, good] : [good, bad])
  row('CLICK-BVA-01', 'two cards, the unclicked approval ' + place, 'R1.4: two cards answered in one send, the unclicked approval ' + place + ' → 400 approve-not-clicked, nothing queued, both cards pending', async (t) => {
    const w = await clickWorld(t)
    const approvalCard = await w.approve()
    const freeCard = await w.ask(free())
    await w.refused(inOrder(cardOf(approvalCard, approving()), cardOf(freeCard, wire(CLICK.id.free, [], CLICK.note))), CLICK.notClicked,
      [[approvalCard, [CLICK.id.approval]], [freeCard, [CLICK.id.free]]], place)
    await w.notApproved(approvalCard, place)
  })
}

// ============================================================================ R1.4 the click survives the queue (ST)
row('CLICK-ST-01', 'restart while queued', 'R1.4: "Allow once" clicked and taken, core restarted before DSH admitted the answer, then admitted → approved (useApproval ok), the envelope without clicked', async (t) => {
  const w = await clickWorld(t)
  const cardId = await w.approve()
  await sendAnswers(w, w.agent, [cardOf(cardId, approving(CLICK.note, true))], { admit: false })
  await w.restart()
  assert.deepEqual(await w.delivered(), [wire(CLICK.id.approval, [L.approve], CLICK.note)])
  assert.deepEqual(await w.approvalOf(cardId), { ok: true })
})

// ============================================================================ R1.6 the upgrade (ST)
/**
 * Puts one answer in the durable queue exactly as the build before `clicked` stored it: the same summary, key, round
 * marker, payload fields and content hash (digest of [summary, payload without contentHash]), with no trace of a click;
 * then restarts core over the same stores, as an upgrade does. It was compared field for field with the record that build's
 * own answer() wrote; the card's record and version are that build's too (its version is the digest of the card as it read it:
 * every option but the approving one needs a note).
 */
async function queuedByEarlierBuild(w, cardId, question, answer) {
  const { digest } = w.mod.questions
  const { managerSessionId: sessionId, deckId } = w.frame()
  const card = { cardId, sessionId, questions: [question], askedAt: 1_700_000_000_000 }
  await w.table().put(cardId, card)
  const read = { ...question, choiceRequired: true, options: question.options.map((option) => (option.approve ? option : { ...option, needsNote: true })) }
  const version = digest({ ...card, questions: [read] })
  const round = { sessionId, deckId }
  const submissionId = randomUUID()
  const source = 'fishball-core:asks'
  const summary = 'Answered: ' + question.question + ' → ' + [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join(', ') + '\n\n' + CLICK.envelope + json({ cards: [{ cardId, answers: [answer] }] })
  const payload = { sessionId, cardId, version, questionId: answer.id, answer, ...round, submissionId, requestHash: digest([round, [{ cardId, version, answers: [answer] }], []]), closed: true, providers: [] }
  await w.queue.enqueue([
    { origin: WAKE_ORIGIN.cardAnswer, source, key: json([sessionId, deckId, submissionId, cardId, answer.id]), wake: false, summary, payloadRef: { ...payload, contentHash: digest([summary, payload]) } },
    { origin: WAKE_ORIGIN.deckClose, source, key: json([sessionId, deckId]), wake: true, summary: '', payloadRef: round },
  ])
  await w.restart()
}
for (const [shape, options, custom] of [
  ['approve, no note', {}, undefined], ['approve with a note', {}, CLICK.note],
  ['approve + needsNote with typed text', { needsNote: true }, CLICK.refusal], ['the one option approve + needsNote with typed text', { needsNote: true, only: true }, CLICK.refusal],
]) {
  row('CLICK-UPG-ST-01', shape, 'R1.6, SPEC B12: ' + shape + ' queued by an earlier build, admitted after the upgrade → the question is not shown again and approves nothing', async (t) => {
    const w = await clickWorld(t)
    const question = approval(options)
    const cardId = 'fbtest-click-old-card'
    await queuedByEarlierBuild(w, cardId, question, wire(question.id, [L.approve], custom))
    assert.deepEqual(besidesUpgrade(w.questions.list()), [])
    await w.delivered()
    assert.deepEqual(besidesUpgrade(w.questions.list()), [])
    await w.notApproved(cardId, shape)
  })
}
