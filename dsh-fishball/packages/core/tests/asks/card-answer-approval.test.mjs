/**
 * An approval needs an explicit click (card-answer defect 1), the server half. Black box over the real question cards and
 * their real answer route (tests/asks/world.mjs, composer.mjs), from the requirements alone.
 * Requirements:
 *  R1.4 an answer item selecting an option marked approve: true without `clicked === true` (missing or any other value) is
 *       refused 400 {ok: false, code: 'invalid-arguments', reason: 'approve-not-clicked'} on every approval card (with or
 *       without needsNote on that option, with or without custom, own or projected), all-or-nothing for the whole send:
 *       nothing queued, every card pending, no approval. With clicked: true it is taken as before; needsNote on the approving
 *       option without a note stays 400 invalid-arguments. clicked on any other answer changes nothing and never approves.
 *  R1.5 `clicked` never reaches the delivered envelope 'Fishball question card answer: {"cards":[...]}'.
 *  R1.6 an answer an earlier build queued (no clicked evidence in its queue payload), admitted after the upgrade: an
 *       approving option without needsNote approves as before; one with needsNote is answered but approves nothing.
 * Techniques: DT CLICK-DT-01 (needsNote × custom × clicked value → refused / taken), DT CLICK-DT-02 (non-approving answers ×
 * clicked), EP CLICK-EP-01 (a projected approval), BVA CLICK-BVA-01 (the bad item first / last, in one card / in two), ST
 * CLICK-ST-01 (queued by this build → restart → admitted), ST CLICK-UPG-ST-01 (queued by an earlier build → upgrade →
 * admitted).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { FIXTURE, ROUTE } from './constants.mjs'
import { json, request, routesFor, row, sendAnswers } from './world.mjs'
import { answerWorld, cardOf, projectedCard, wire } from './composer.mjs'

/** Test data and the requirements' words. */
const CLICK = Object.freeze({
  label: Object.freeze({ approve: 'FBTEST Approve', decline: 'FBTEST Decline', go: 'FBTEST Go', hold: 'FBTEST Hold' }),
  id: Object.freeze({ approval: 'fbtest-click-approval', plain: 'fbtest-click-plain', free: 'fbtest-click-free' }),
  request: Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '6'.repeat(32) }),
  note: 'FBTEST-CLICK only this once',
  refusal: 'No, do not',
  field: 'clicked',
  mark: '\u2060',
  envelope: 'Fishball question card answer: ',
  notGiven: 'user-approval-not-given',
  projected: 'fbtest-click-projected',
  accepted: Object.freeze({ ok: true, queued: true, closed: true }),
  notClicked: Object.freeze({ ok: false, code: 'invalid-arguments', reason: 'approve-not-clicked' }),
  invalid: 'invalid-arguments',
})
const L = CLICK.label
/** EP of an absent click: no field, and every value that is not exactly true. */
const UNCLICKED = Object.freeze([undefined, false, null, 0, 1, '', 'true', 'clicked', {}, [true]])
/** An approval question; `needsNote` on its approving option, `only`: that option alone. */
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
  const w = await answerWorld(t)
  const post = async (cards) => {
    const { routes } = await routesFor(w.questions)
    const response = await routes.get(ROUTE.answer).fetch(request(ROUTE.answer, ROUTE.post, w.submission(cards)))
    return { status: response.status, json: await response.json() }
  }
  const approvalOf = (cardId) => w.questions.useApproval({ cardId, questionId: CLICK.id.approval }, CLICK.request)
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
      assert.deepEqual([proof.ok, proof.code], [false, CLICK.notGiven], note + ': ' + json(proof))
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
const SHAPES = Object.freeze([
  ['approve beside Decline', {}], ['approve + needsNote beside Decline', { needsNote: true }], ['the one option, approve', { only: true }], ['the one option, approve + needsNote', { needsNote: true, only: true }],
])
for (const [shape, options] of SHAPES) {
  for (const [note, custom] of [['no note', undefined], ['a note', CLICK.refusal]]) {
    row('CLICK-DT-01', shape + ', ' + note + ', not clicked', 'R1.4: ' + shape + ' selected with ' + note + ' and clicked ' + json(UNCLICKED.map((value) => value ?? null)) + ' (first: absent) → each 400 approve-not-clicked, nothing queued, still pending, no approval', async (t) => {
      const w = await clickWorld(t)
      const cardId = await w.ask(approval(options))
      for (const clicked of UNCLICKED) await w.refused([cardOf(cardId, approving(custom, clicked))], CLICK.notClicked, [[cardId, [CLICK.id.approval]]], 'clicked ' + json(clicked))
      await w.notApproved(cardId, 'no send was taken')
    })
    const held = options.needsNote === true && custom === undefined
    row('CLICK-DT-01', shape + ', ' + note + ', clicked', 'R1.4/R1.5: ' + shape + ' selected with ' + note + ' and clicked: true → ' + (held ? '400 invalid-arguments (the note is mandatory), still pending, no approval' : 'taken; the envelope answers {id, selected' + (custom ? ', custom' : '') + '} only; once admitted useApproval is ok'), async (t) => {
      const w = await clickWorld(t)
      const cardId = await w.ask(approval(options))
      const out = await w.post([cardOf(cardId, approving(custom, true))])
      if (held) {
        assert.deepEqual([out.status, out.json.ok, out.json.code], [ROUTE.status.badRequest, false, CLICK.invalid], json(out))
        assert.deepEqual(w.pending(cardId), [CLICK.id.approval])
        return w.notApproved(cardId, 'without its note')
      }
      assert.deepEqual([out.status, out.json], [ROUTE.status.ok, CLICK.accepted])
      assert.deepEqual(await w.delivered(), [wire(CLICK.id.approval, [L.approve], custom)])
      assert.deepEqual(await w.approvalOf(cardId), { ok: true })
    })
  }
}
row('CLICK-DT-01', 'approve + needsNote, blank notes, clicked', 'R1.4 (BVA): the approving option with needsNote, clicked: true and a note of white space or only the composer mark → 400 invalid-arguments, still pending; one character → taken', async (t) => {
  const w = await clickWorld(t)
  const cardId = await w.ask(approval({ needsNote: true }))
  for (const custom of ['', '  \n ', CLICK.mark]) {
    const out = await w.post([cardOf(cardId, approving(custom, true))])
    assert.deepEqual([out.status, out.json.code], [ROUTE.status.badRequest, CLICK.invalid], json(custom) + ': ' + json(out))
    assert.deepEqual(w.pending(cardId), [CLICK.id.approval])
  }
  assert.equal((await w.post([cardOf(cardId, approving('x', true))])).status, ROUTE.status.ok)
})

// ============================================================================ R1.4 clicked elsewhere (DT)
/** [row, question, answer]: every answer that selects no approving option. */
const OTHERS = Object.freeze([
  ['the rejection with its note', approval(), wire(CLICK.id.approval, [L.decline], CLICK.note)],
  ['a skip of an approval', approval(), wire(CLICK.id.approval, [])],
  ['a plain option', plain(), wire(CLICK.id.plain, [L.go])],
  ['a plain needsNote option alone', plain(), wire(CLICK.id.plain, [L.hold])],
  ['free text', free(), wire(CLICK.id.free, [], CLICK.note)],
])
for (const [label, question, answer] of OTHERS) {
  for (const clicked of [undefined, true]) {
    row('CLICK-DT-02', label + (clicked ? ', clicked: true' : ', no clicked'), 'R1.4/R1.5: ' + label + (clicked ? ' carrying clicked: true' : '') + ' → taken as before; the envelope holds exactly ' + json(answer) + '; nothing is approved', async (t) => {
      const w = await clickWorld(t)
      const cardId = await w.ask(question)
      const out = await w.post([cardOf(cardId, withClick(answer, clicked))])
      assert.deepEqual([out.status, out.json], [ROUTE.status.ok, CLICK.accepted])
      assert.deepEqual(await w.delivered(), [answer])
      assert.equal((await w.approvalOf(cardId)).ok, false)
    })
  }
}
row('CLICK-DT-02', 'text alone with clicked: true', 'R1.4: an approval answered with text and no option, carrying clicked: true → still 400 invalid-arguments, pending, no approval (clicked is no choice)', async (t) => {
  const w = await clickWorld(t)
  const cardId = await w.ask(approval({ only: true, needsNote: true }))
  const out = await w.post([cardOf(cardId, withClick(wire(CLICK.id.approval, [], CLICK.note), true))])
  assert.deepEqual([out.status, out.json.code], [ROUTE.status.badRequest, CLICK.invalid])
  assert.deepEqual(w.pending(cardId), [CLICK.id.approval])
  await w.notApproved(cardId, 'text alone')
})

// ============================================================================ R1.4 a provider's approval (EP)
row('CLICK-EP-01', 'a projected approval', 'R1.4: an amenity\'s projected card with an approve option, that option unclicked → 400 approve-not-clicked and the provider hears nothing; clicked → taken and the provider gets the one answer', async (t) => {
  const w = await clickWorld(t)
  const { source } = w.project([projectedCard(CLICK.projected, approval())])
  await w.refused([cardOf(CLICK.projected, approving(CLICK.note))], CLICK.notClicked, [[CLICK.projected, [CLICK.id.approval]]], 'unclicked')
  assert.deepEqual(source.calls, [], 'the provider was not called')
  assert.equal((await w.post([cardOf(CLICK.projected, approving(CLICK.note, true))])).status, ROUTE.status.ok)
  await w.delivered()
  assert.deepEqual(source.calls.map(({ questionId, selected, custom }) => ({ questionId, selected, custom })), [{ questionId: CLICK.id.approval, selected: [L.approve], custom: CLICK.note }])
})

// ============================================================================ R1.4 all-or-nothing (BVA: the bad item's place)
for (const first of [true, false]) {
  const place = first ? 'first' : 'last'
  const inOrder = (bad, good) => (first ? [bad, good] : [good, bad])
  row('CLICK-BVA-01', 'one card, the unclicked approval ' + place, 'R1.4: a card of an approval and a free question, both answered in one send, the approval ' + place + ' and unclicked → 400 approve-not-clicked, nothing queued, both questions pending; the same send clicked → taken, delivered without clicked', async (t) => {
    const w = await clickWorld(t)
    const cardId = await w.ask(...inOrder(approval(), free()))
    const ids = inOrder(CLICK.id.approval, CLICK.id.free)
    const answers = (clicked) => inOrder(approving(undefined, clicked), wire(CLICK.id.free, [], CLICK.note))
    await w.refused([cardOf(cardId, ...answers())], CLICK.notClicked, [[cardId, ids]], place)
    await w.notApproved(cardId, place)
    assert.equal((await w.post([cardOf(cardId, ...answers(true))])).status, ROUTE.status.ok)
    assert.deepEqual(await w.delivered(), answers())
  })
  row('CLICK-BVA-01', 'two cards, the unclicked approval ' + place, 'R1.4: two cards answered in one send, the unclicked approval ' + place + ' → 400 approve-not-clicked, nothing queued, both cards pending', async (t) => {
    const w = await clickWorld(t)
    const approvalCard = await w.ask(approval())
    const freeCard = await w.ask(free())
    await w.refused(inOrder(cardOf(approvalCard, approving()), cardOf(freeCard, wire(CLICK.id.free, [], CLICK.note))), CLICK.notClicked,
      [[approvalCard, [CLICK.id.approval]], [freeCard, [CLICK.id.free]]], place)
    await w.notApproved(approvalCard, place)
  })
}

// ============================================================================ R1.4 the click survives the queue (ST)
for (const [shape, options, custom] of [['approve', {}, undefined], ['approve + needsNote', { needsNote: true }, CLICK.note]]) {
  row('CLICK-ST-01', shape + ', restart while queued', 'R1.4/R1.6: ' + shape + ' clicked and taken, core restarted before DSH admitted the answer, then admitted → approved (useApproval ok), the envelope without clicked', async (t) => {
    const w = await clickWorld(t)
    const cardId = await w.ask(approval(options))
    await sendAnswers(w, w.agent, [cardOf(cardId, approving(custom, true))], { admit: false })
    await w.restart()
    assert.deepEqual(await w.delivered(), [wire(CLICK.id.approval, [L.approve], custom)])
    assert.deepEqual(await w.approvalOf(cardId), { ok: true })
  })
}

// ============================================================================ R1.6 the upgrade (ST)
/**
 * Puts one answer in the durable queue exactly as the build before `clicked` stored it: the same summary, key, round
 * marker, payload fields and content hash (digest of [summary, payload without contentHash]), with no trace of a click;
 * then restarts core over the same stores, as an upgrade does. It was compared field for field with the record that build's
 * own answer() wrote.
 */
async function queuedByEarlierBuild(w, cardId, question, answer) {
  const { digest } = w.mod.questions
  const { managerSessionId: sessionId, deckId, cards } = w.frame()
  const { version } = cards.find((card) => card.cardId === cardId)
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
for (const [shape, options, custom, approved] of [
  ['approve, no note', {}, undefined, true], ['approve with a note', {}, CLICK.note, true],
  ['approve + needsNote with typed text', { needsNote: true }, CLICK.refusal, false], ['the one option approve + needsNote with typed text', { needsNote: true, only: true }, CLICK.refusal, false],
]) {
  row('CLICK-UPG-ST-01', shape, 'R1.6: ' + shape + ' queued by an earlier build (no clicked evidence), admitted after the upgrade → the question is answered and ' + (approved ? 'approves as before' : 'approves nothing (' + CLICK.notGiven + ')'), async (t) => {
    const w = await clickWorld(t)
    const question = approval(options)
    const cardId = await w.ask(question)
    const answer = wire(question.id, [L.approve], custom)
    await queuedByEarlierBuild(w, cardId, question, answer)
    assert.deepEqual(w.pending(cardId), [], 'the queued answer is known after the upgrade')
    assert.deepEqual(await w.delivered(), [answer])
    assert.deepEqual(await w.settled(cardId, [question.id]), { answered: [question.id], skipped: [] }, 'answered, not given back')
    if (approved) assert.deepEqual(await w.approvalOf(cardId), { ok: true })
    else await w.notApproved(cardId, shape)
  })
}
