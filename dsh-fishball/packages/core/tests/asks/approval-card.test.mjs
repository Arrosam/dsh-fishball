/**
 * Approval cards, the question-card half (SPEC B1–B8, B11, B12), black box over the real cards on a real table and queue with a
 * stand-in `approvals` port (./approval-port.mjs). Written from the SPEC alone; the real port and connector calls are
 * ../approval-card-system.test.mjs, the gate ./approval-gate.test.mjs.
 *
 * Techniques: EP AC-FORM-EP (forms of the call), BVA AC-REASON-BVA (0/1/160/161 code points before and after NFC, the ends of every
 * refused range), EP AC-ORDINARY-EP (no approval on an ordinary or a plugin's question), EP AC-CARD-EP (the listed card), DT AC-DUP-DT
 * (a second card), EP AC-STATE-EP (unavailable), DT AC-ANSWER-DT (option x text x click x version), DT AC-LIVE-DT (live state x
 * decision), ST AC-ENDED-ST (ended without a word → refused → restarted → skipped), ST AC-REJECT-ST,
 * DT AC-USE-DT (which allow an approval is for), ST AC-UPG-ST (records of earlier builds).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FIXTURE, WAIT } from './constants.mjs'
import { SOURCE } from '../support/targets-oracle.mjs'
import { ASSESSED } from '../support/live-requests.mjs'
import { cardOf, projectedCard, wire } from './composer.mjs'
import { json, row } from './world.mjs'
import { CARD, GOOD_REASON, OPTIONS, REF, allowed, approvalPort, approvalWorld, besidesUpgrade, form, picked, rejected, requestOf, upgradeNotices } from './approval-port.mjs'

const NOTE = 'FBTEST only this once'
const WHY = 'FBTEST use the staging host instead'
const MARK = '\u2060'
/** What a caller tries to slip in; no refusal may repeat it. */
const PLANTED = 'FBTEST-PLANTED-7c2e'
const PLAIN = Object.freeze({ id: 'fbtest-plain', question: 'FBTEST Which way?', options: Object.freeze([{ label: 'Left' }, { label: 'Right' }]) })
const REQUEST = Object.freeze({ sessionId: 'fbtest-worker-1', requestId: 'apr_' + 'a'.repeat(32) })
const own = (text) => JSON.parse(text)

// ============================================================================ B1 the form (EP)
const inside = (more) => ({ approval: { ...form().approval, ...more } })
const beside = (more) => ({ ...form(), ...more })
/** [row, input]: every call that is neither the ordinary form nor exactly {approval: {requestRef, reason}}. */
const BAD_FORMS = Object.freeze([
  ...[['questions', [PLAIN]], ['questions', []], ['context', PLANTED], ['images', [{ path: '/fbtest/' + PLANTED + '.png' }]], ['header', PLANTED], ['title', PLANTED], ['request', REQUEST], ['approve', true], [PLANTED, 1]]
    .map(([key, value]) => ['beside approval: ' + key + ' ' + json(value), beside({ [key]: value })]),
  ...[['questions', [PLAIN]], ['context', PLANTED], ['images', []], ['header', PLANTED], ['detail', PLANTED], ['options', ['Yes']], ['approve', true], ['choiceRequired', false], ['request', REQUEST], ['command', PLANTED],
    ['labels', []], ['risk', 'low'], ['assessment', ASSESSED.low], ['question', PLANTED], ['about', REQUEST], ['offerId', REF.offer], ['sessionId', PLANTED], [PLANTED, null], ['Reason', PLANTED]]
    .map(([key, value]) => ['inside approval: ' + key, inside({ [key]: value })]),
  ['inside approval: an own __proto__', own('{"approval":{"requestRef":"' + REF.offer + '","reason":"ok","__proto__":{"note":"' + PLANTED + '"}}}')],
  ['no requestRef', { approval: { reason: GOOD_REASON } }], ['no reason', { approval: { requestRef: REF.offer } }],
  ...[null, 1, true, {}, [REF.offer]].map((value) => ['requestRef ' + json(value), { approval: { requestRef: value, reason: GOOD_REASON } }]),
  ...[null, 1, true, {}, [GOOD_REASON]].map((value) => ['reason ' + json(value), { approval: { requestRef: REF.offer, reason: value } }]),
  ...[null, true, REF.offer, [form().approval], {}].map((value) => ['approval ' + json(value), { approval: value }]),
  ['neither form', {}], ['approval null beside questions', { approval: null, questions: [PLAIN] }],
])
row('AC-FORM-EP', 'every other shape', 'B1: ' + BAD_FORMS.length + ' malformed or mixed calls → each throws, stores no card, reads no request, never repeats the caller\'s text; the exact form then files', async (t) => {
  const w = await approvalWorld(t)
  for (const [label, input] of BAD_FORMS) {
    const error = await w.refusedFile(input, label)
    assert.equal(String(error.message).includes(PLANTED), false, label + ': the message repeats the caller\'s text: ' + error.message)
  }
  assert.deepEqual(w.port.finds, [], 'nothing was asked of a connector')
  assert.equal(fs.existsSync(w.imageDir) ? fs.readdirSync(w.imageDir).length : 0, 0, 'no image copy')
  assert.ok(w.card(await w.approve()), 'the exact form files')
  assert.deepEqual(w.port.finds.map(({ ref }) => ref), [REF.offer])
  assert.equal(w.port.finds[0].issuer.sessionId, FIXTURE.managerSession, 'asked for the issuing session')
})
row('AC-FORM-EP', 'an unknown reference is not repeated', 'B1/B5: an unknown requestRef, an empty and a blank one → throws, no card, the message does not hold it', async (t) => {
  const w = await approvalWorld(t)
  for (const ref of ['', ' ', ' ' + REF.offer, REF.offer + '\n', REF.offer.toUpperCase()]) await w.refusedFile(form(ref), 'requestRef ' + json(ref))
  const error = await w.refusedFile(form(PLANTED), 'unknown')
  assert.equal(String(error.message).includes(PLANTED), false, error.message)
  assert.ok(await w.approve())
})
row('AC-FORM-EP', 'no approvals port', 'seam: cards made without `approvals` → the exact form is refused, an ordinary question still files', async (t) => {
  const w = await approvalWorld(t, { port: null })
  await w.refusedFile(form(), 'no port')
  assert.ok(await w.ask(PLAIN))
})
row('AC-FORM-EP', 'the schema', 'B1/B3: ask_user\'s parameters offer `approval` as a closed {requestRef, reason}, both required strings; no question field `request` and no option field `approve` is offered any more', async (t) => {
  const w = await approvalWorld(t)
  const { parameters } = w.questions.toolFor(FIXTURE.managerSession)
  const { approval, questions } = parameters.properties
  assert.deepEqual([approval?.additionalProperties, [...(approval?.required ?? [])].sort(), Object.keys(approval?.properties ?? {}).sort(), Object.values(approval?.properties ?? {}).map(({ type }) => type)], [false, ['reason', 'requestRef'], ['reason', 'requestRef'], ['string', 'string']])
  assert.equal((parameters.required ?? []).includes('questions'), false, 'the ordinary form is not the only one')
  assert.equal(Object.hasOwn(questions.items.properties, 'request'), false)
  assert.equal(Object.hasOwn(questions.items.properties.options.items.properties, 'approve'), false)
})

// ============================================================================ B2 the reason (BVA)
const max = CARD.reasonMax
const chr = (code) => String.fromCodePoint(code)
const hex = (code) => 'U+' + code.toString(16).toUpperCase().padStart(4, '0')
/** U+0958 is two code points once NFC-normalised, 'e' + U+0301 one. */
const GROWS = '\u0958'
const GROWN = GROWS.normalize('NFC')
const SHRINKS = 'e\u0301'
/** [row, given, kept] */
const GOOD_REASONS = Object.freeze([
  ['1 code point', 'x', 'x'], [max + ' code points', 'x'.repeat(max), 'x'.repeat(max)], [max + ' astral code points', '😀'.repeat(max), '😀'.repeat(max)],
  ['NFC grows to exactly ' + max, GROWS.repeat(max / 2), GROWN.repeat(max / 2)], ['NFC shrinks from exactly ' + max, SHRINKS.repeat(max / 2), 'é'.repeat(max / 2)],
  ['runs of white space, line breaks and tabs', '  a \t\n\r\n b\u00a0\u3000c\u2028d\u2029 ', 'a b c d'],
  ['white space beside the refused ranges', 'a\u200ab\u202fc', 'a b c'], ['U+2010 beside the refused range', 'a\u2010b', 'a\u2010b'],
  ['markup is plain text', '**bold** [x](https://e.test) <b>ok</b>', '**bold** [x](https://e.test) <b>ok</b>'],
])
for (const [label, given, kept] of GOOD_REASONS) row('AC-REASON-BVA', label, 'B2: a reason of ' + label + ' → files, kept normalised', async (t) => {
  const w = await approvalWorld(t)
  assert.equal(w.card(await w.approve(REF.offer, given)).approval.reason, kept)
})
const BAD_REASONS = Object.freeze([
  ...['', ' ', '\t\r\n', '\u00a0\u3000'].map((text) => ['blank ' + json(text), text]),
  [max + 1 + ' code points', 'x'.repeat(max + 1)], [max + 1 + ' astral code points', '😀'.repeat(max + 1)], ['over the limit by outer spaces only', 'x'.repeat(max) + ' '],
  ['over as given, ' + (max / 2 + 1) + ' after NFC', SHRINKS.repeat(max / 2 + 1)], ['over only after NFC', GROWS.repeat(max / 2 + 1)],
  ...['\ud83d', '\ude00', '\ude00\ud83d', 'a\ud800'].map((text) => ['lone surrogate ' + json(text), 'ok' + text]),
  ...[0x00, 0x08, 0x0b, 0x0c, 0x0e, 0x1b, 0x1f, 0x7f, 0x80, 0x85, 0x9f].map((code) => ['control ' + hex(code), 'a' + chr(code) + 'b']),
  ...[0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2061, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff, 0x061c].map((code) => ['format ' + hex(code), 'a' + chr(code) + 'b']),
  ['only a word joiner', MARK], ['a byte order mark in front', '\ufeffok'], ['a zero-width space at the end', 'ok\u200b'],
])
row('AC-REASON-BVA', 'refused', 'B2: ' + BAD_REASONS.map(([label]) => label).join('; ') + ' → each throws, no card, no request read, the text not repeated; the same world then files a good reason', async (t) => {
  const w = await approvalWorld(t)
  for (const [label, reason] of BAD_REASONS) {
    const error = await w.refusedFile(form(REF.offer, reason), label)
    if (reason.trim().length > 1) assert.equal(String(error.message).includes(reason), false, label + ': the reason is repeated')
  }
  assert.deepEqual(w.port.finds, [])
  assert.ok(await w.approve())
})

// ============================================================================ B3 ordinary and plugins' questions (EP)
const withApprove = (more = {}) => ({ ...PLAIN, options: [{ label: 'Yes', approve: true }, { label: 'No' }], ...more })
const NOT_ORDINARY = Object.freeze([
  ['approve: true', [withApprove()]], ['the earlier approval question', [withApprove({ choiceRequired: true, request: REQUEST })]], ['approve on a multi_select', [withApprove({ multi_select: true })]],
  ['request alone', [{ ...PLAIN, request: REQUEST }]], ['request without options', [{ id: 'q', question: 'FBTEST?', request: REQUEST }]], ['request beside about', [{ ...PLAIN, about: REQUEST, request: REQUEST }]],
  ['a malformed request', [{ ...PLAIN, request: 'x' }]], ['the second question of a card', [PLAIN, { ...withApprove(), id: 'fbtest-second' }]], ['the new options by hand', [{ id: CARD.questionId, question: 'FBTEST?', choiceRequired: true, request: REQUEST, options: [...OPTIONS] }]],
])
row('AC-ORDINARY-EP', 'ask_user', 'B3: an ordinary call with ' + NOT_ORDINARY.map(([label]) => label).join('; ') + ' → each throws, no card', async (t) => {
  const w = await approvalWorld(t)
  for (const [label, questions] of NOT_ORDINARY) await w.refusedFile({ questions: structuredClone(questions) }, label)
  assert.deepEqual(w.questions.list(), [])
})
row('AC-ORDINARY-EP', 'a plugin\'s question', 'B3: a projected question with an approve option or a request → not listed; the provider\'s ordinary one is', async (t) => {
  const w = await approvalWorld(t)
  w.project([projectedCard('fbtest-p-approve', withApprove()), projectedCard('fbtest-p-bound', withApprove({ choiceRequired: true, request: REQUEST })), projectedCard('fbtest-p-request', { ...PLAIN, request: REQUEST }), projectedCard('fbtest-p-plain', { ...PLAIN })])
  assert.deepEqual(w.questions.list().map(({ cardId }) => cardId), ['fbtest-p-plain'])
})
row('AC-ORDINARY-EP', 'unchanged', 'B3: about, multi_select, needsNote and choiceRequired of ordinary questions, and a notice, are filed and listed as before', async (t) => {
  const w = await approvalWorld(t)
  const questions = [{ ...PLAIN, about: REQUEST, choiceRequired: true, options: [{ label: 'Left', needsNote: true }, { label: 'Right', description: 'FBTEST' }] }, { ...PLAIN, id: 'fbtest-multi', multi_select: true }]
  assert.deepEqual(w.card(await w.ask(...questions)).questions, questions)
  assert.ok(w.card(await w.ask({ id: 'fbtest-notice', question: 'FBTEST done', notice: true })))
})
row('AC-ORDINARY-EP', 'a look-alike approves nothing', 'B3/B11: an ordinary question labelled "Allow once" / "Reject" with id "approval" about the live request, clicked and admitted → no approval', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.ask({ id: CARD.questionId, question: 'FBTEST?', about: REQUEST, options: [{ label: CARD.allow }, { label: CARD.reject }] })
  await w.send([cardOf(cardId, allowed())])
  const used = await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))
  assert.equal(used.ok, false, json(used))
})

// ============================================================================ B4 the listed card (EP)
for (const [label, ref] of [['an offer', REF.offer], ['a prompt', REF.prompt]]) row('AC-CARD-EP', label, 'B4: the card of ' + label + ' → one question "approval" with exactly the two options and the request; `approval` is what the connector gave plus the reason' + (ref === REF.prompt ? ', without offerId' : ''), async (t) => {
  const w = await approvalWorld(t)
  const card = w.card(await w.approve(ref, '  ' + GOOD_REASON + '\n'))
  const live = requestOf(ref)
  const [{ question, ...rest }, ...more] = card.questions
  assert.deepEqual(more, [], 'one question')
  assert.deepEqual(rest, { id: CARD.questionId, options: [...OPTIONS], choiceRequired: true, request: { sessionId: live.sessionId, requestId: live.requestId } })
  assert.ok(typeof question === 'string' && question.trim() !== '' && !question.includes(GOOD_REASON), 'core\'s own question text: ' + json(question))
  assert.deepEqual(card.approval, { ...live, reason: GOOD_REASON })
  assert.equal(Object.hasOwn(card.approval, 'offerId'), ref !== REF.prompt)
  assert.deepEqual([card.sessionId, card.context, card.images], [FIXTURE.managerSession, undefined, undefined])
})
row('AC-CARD-EP', 'after a restart', 'B4: the card is listed the same after core restarts', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  const before = json(w.card(cardId))
  await w.restart()
  assert.equal(json(w.card(cardId)), before)
})

// ============================================================================ B5 a second card (DT)
row('AC-DUP-DT', 'open, then held unsent', 'B5: a second card for the request while the first is open, and while its answer is held unsent → each throws; another request files', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  await w.refusedFile(form(), 'open')
  await w.ask(PLAIN)
  const held = await w.submit([cardOf(cardId, allowed())])
  assert.deepEqual([held.ok, held.closed], [true, false], 'harness: the round stays open: ' + json(held))
  await w.refusedFile(form(), 'held')
  assert.ok(await w.approve(REF.other))
})
row('AC-DUP-DT', 'two at once', 'B5 (race): the same request filed twice at the same time → exactly one card', async (t) => {
  const w = await approvalWorld(t)
  const out = await Promise.allSettled([w.approve(), w.approve()])
  assert.deepEqual(out.map(({ status }) => status).sort(), ['fulfilled', 'rejected'], json(out.map(({ reason }) => String(reason))))
  assert.equal(w.questions.list().length, 1)
})
row('AC-DUP-DT', 'rejected', 'B5/B8: a card for a request the owner rejected → throws, also after a restart; another request files', async (t) => {
  const w = await approvalWorld(t)
  await w.send([cardOf(await w.approve(), rejected(WHY))])
  await w.refusedFile(form(), 'rejected')
  await w.restart()
  await w.refusedFile(form(), 'rejected, restarted')
  assert.ok(await w.approve(REF.other))
})
row('AC-DUP-DT', 'offered anew', 'B5/B6: the old card is request-changed → a card for the newer offer files beside it, once', async (t) => {
  const w = await approvalWorld(t)
  const old = await w.approve()
  w.port.gone(REF.offer, CARD.gone.changed)
  // The stand-in keys its reasons by request; the newer offer is live, so only the old card's own offer is changed.
  const { stateOf, check } = w.port.approvals
  const newer = REF.offer.replace(/1$/, '2')
  Object.assign(w.port.approvals, { stateOf: (approval) => (approval.offerId === newer ? undefined : stateOf(approval)), check: async (approval, issuer) => (approval.offerId === newer ? undefined : check(approval, issuer)) })
  w.port.requests.set(newer, requestOf(newer))
  const next = await w.approve(newer)
  assert.deepEqual([w.card(old).approval.unavailable, Object.hasOwn(w.card(next).approval, 'unavailable')], [CARD.gone.changed, false])
  await w.refusedFile(form(newer), 'the newer offer again')
  assert.deepEqual(await w.submit([cardOf(next, allowed())]).then(({ ok }) => ok), true)
})
row('AC-DUP-DT', 'skipped', 'B5: a card the owner skipped does not block a new one, held or delivered', async (t) => {
  const w = await approvalWorld(t)
  await w.send([cardOf(await w.approve(), picked([]))])
  const again = await w.approve()
  assert.ok(w.card(again))
  await w.ask(PLAIN)
  const held = await w.submit([cardOf(again, picked([]))])
  assert.deepEqual([held.ok, held.closed], [true, false], json(held))
  assert.ok(await w.approve(), 'the skip is held')
})
row('AC-DUP-DT', 'its issuer cleared', 'B5: an open card of a main that was cleared → not listed, and the new main files its own for the same request', async (t) => {
  let main = FIXTURE.managerSession
  const w = await approvalWorld(t, { cards: { managerSessionId: () => main, ownsSession: (id) => id === main } })
  await w.approve()
  main = FIXTURE.otherSession
  assert.deepEqual(w.questions.list(), [])
  const { cardId } = await w.questions.toolFor(main).execute(form())
  assert.equal(w.card(cardId)?.sessionId, main)
  await assert.rejects(w.questions.toolFor(main).execute(form()), 'its own open card still blocks')
})

// ============================================================================ B6 unavailable (EP)
row('AC-STATE-EP', 'each reason', 'B6: a live request\'s card has no `unavailable`; each of ' + Object.values(CARD.gone).join(', ') + ' is listed as `approval.unavailable`, the rest of the card unchanged', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  const { approval } = w.card(cardId)
  assert.equal(Object.hasOwn(approval, 'unavailable'), false)
  for (const reason of Object.values(CARD.gone)) {
    w.port.gone(REF.offer, reason)
    assert.deepEqual(w.card(cardId).approval, { ...approval, unavailable: reason })
  }
})

// ============================================================================ B7 what an answer is (DT)
/** Texts of nothing but invisible characters: alone, several, and among spaces. */
const INVISIBLE = Object.freeze(['\u200b', '\u200c\u200d', '\ufeff', '\u202e', '\u2066\u2069', '\u061c', '\u00ad', ' \u200b\n' + MARK + '\u200e '])
/** [row, answer, code]: every answer that must neither allow nor reject. */
const NO_ANSWER = Object.freeze([
  ...[undefined, false, 1, 'true', {}].map((clicked) => ['Allow once with clicked ' + json(clicked ?? null), picked([CARD.allow], undefined, clicked)]),
  ['Allow once unclicked with a mark', picked([CARD.allow], MARK)], ['Allow once unclicked with text', picked([CARD.allow], NOTE)],
  ...['Allow once', 'allow', MARK + 'Allow once', 'Allow' + MARK + ' once', '\u200bAllow once', NOTE].flatMap((text) => [['text ' + json(text), picked([], text)], ['clicked text ' + json(text), picked([], text, true)]]),
  ['Reject without text', rejected()], ...['', '  \n', MARK, ' ' + MARK + ' ', ...INVISIBLE].map((text) => ['Reject with ' + json(text), rejected(text)]),
  ['both options', picked([CARD.allow, CARD.reject], NOTE, true)], ['the option twice', picked([CARD.allow, CARD.allow], undefined, true)],
  ...['allow once', 'Allow once ', MARK + 'Allow once', 'Approve', 'Allow'].map((label) => ['the label ' + json(label), picked([label], undefined, true)]),
])
row('AC-ANSWER-DT', 'refused', 'B7: ' + NO_ANSWER.length + ' answers that are neither a clicked "Allow once" nor "Reject" with text → each refused, nothing queued, no approval, no reject sent; the clicked allow is then taken', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  for (const [label, answer] of NO_ANSWER) await w.refusedSend(cardId, answer, {}, label)
  assert.equal((await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false)
  assert.deepEqual(w.port.rejects, [])
  assert.deepEqual(await w.submit([cardOf(cardId, allowed())]), CARD.accepted)
})
row('AC-ANSWER-DT', 'reject, a visible character among invisible ones', 'B7: "Reject" with one visible character beside invisible ones → taken and sent', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  assert.deepEqual(await w.submit([cardOf(cardId, rejected('\u200bx' + MARK))]), CARD.accepted)
  assert.equal(w.port.rejects.length, 1)
})
row('AC-ANSWER-DT', 'another version', 'B7: a clicked allow at a version that is not the listed one → expired, no approval', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  const out = await w.questions.answer(w.submission([{ ...cardOf(cardId, allowed()), version: 'fbtest-old' }]))
  assert.deepEqual([out.ok, out.code], [false, CARD.refusal.expired])
  assert.deepEqual(w.queue.pending(), [])
  assert.ok(w.card(cardId))
})
for (const [label, custom, kept] of [['no text', undefined, undefined], ['a note', NOTE, NOTE], ['a note holding the mark', MARK + NOTE, NOTE], ['only the mark', MARK, undefined], ['a note saying Reject', CARD.reject, CARD.reject]]) {
  row('AC-ANSWER-DT', 'allow, ' + label, 'B7: a clicked "Allow once" with ' + label + ' → approved once admitted' + (kept ? ', the note kept' : ''), async (t) => {
    const w = await approvalWorld(t)
    const cardId = await w.approve()
    const message = await w.send([cardOf(cardId, allowed(custom))])
    assert.ok(json(message.content).includes(json(json(wire(CARD.questionId, [CARD.allow], kept))).slice(1, -1)), 'the issuer reads the answer: ' + json(message.content))
    assert.deepEqual(await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer)), { ok: true })
    assert.deepEqual(w.port.rejects, [])
  })
}
row('AC-ANSWER-DT', 'skipped', 'B7: a skipped card → approves nothing and rejects nothing', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  await w.send([cardOf(cardId, picked([]))])
  assert.equal((await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false)
  assert.deepEqual(w.port.rejects, [])
})

// ============================================================================ B7 the live check (DT)
const REJECT_TAKEN = Object.freeze([undefined, CARD.gone.unreadable, CARD.blocked.incomplete, CARD.blocked.hidden])
for (const reason of [...Object.values(CARD.gone), ...Object.values(CARD.blocked)]) row('AC-LIVE-DT', reason, 'B7: found ' + reason + ' at the send, after the card was filed → allow refused {code: expired, reason}, nothing queued; a reject ' + (REJECT_TAKEN.includes(reason) ? 'is taken' : 'is refused, nothing sent') + (reason === CARD.gone.ended ? '; the card is ' + reason + ' from then on' : '; the card stays as it was'), async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  const kept = reason === CARD.gone.ended ? reason : undefined
  w.port.now.set(requestOf(REF.offer).requestId, reason)
  await w.refusedSend(cardId, allowed(NOTE), { code: CARD.refusal.expired, reason }, 'allow', kept)
  assert.ok(w.port.checks.length > 0, 'the request was read at the send')
  if (REJECT_TAKEN.includes(reason)) {
    assert.equal((await w.submit([cardOf(cardId, rejected(WHY))])).ok, true)
    assert.equal(w.port.rejects.length, 1)
  } else {
    await w.refusedSend(cardId, rejected(WHY), kept ? { code: CARD.refusal.expired, reason } : {}, 'reject', kept)
    assert.deepEqual(w.port.rejects, [])
  }
})
for (const reason of [CARD.gone.unreadable, CARD.gone.changed, CARD.gone.moved, ...Object.values(CARD.blocked)]) row('AC-LIVE-DT', reason + ', then live again', 'joint review 5: only an ended request is remembered: an allow refused as ' + reason + ' leaves no `unavailable`, also after a restart, and is taken once the read finds the request as it was', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  w.port.now.set(requestOf(REF.offer).requestId, reason)
  await w.refusedSend(cardId, allowed(), { code: CARD.refusal.expired, reason }, 'allow')
  await w.restart()
  assert.equal(Object.hasOwn(w.card(cardId).approval, 'unavailable'), false, 'restarted')
  w.port.now.clear()
  assert.deepEqual(await w.submit([cardOf(cardId, allowed())]), CARD.accepted)
})
row('AC-LIVE-DT', 'the check fails', 'B7 (fails closed): the live read throws → an allow is not taken, nothing is queued', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  w.port.failing = true
  const out = await w.submit([cardOf(cardId, allowed())]).catch((error) => ({ ok: false, thrown: String(error) }))
  assert.equal(out.ok, false, json(out))
  assert.deepEqual(w.queue.pending(), [])
  w.port.failing = false
  assert.equal(Object.hasOwn(w.card(cardId).approval, 'unavailable'), false, 'nothing is remembered')
  assert.deepEqual(await w.submit([cardOf(cardId, allowed())]), CARD.accepted)
})
row('AC-LIVE-DT', 'one of two cards', 'B7 (all or nothing): two cards allowed in one send, one request ended → refused, neither is queued; only that one\'s card is ended, the other can be allowed', async (t) => {
  const w = await approvalWorld(t)
  const [first, second] = [await w.approve(), await w.approve(REF.other)]
  w.port.now.set(requestOf(REF.other).requestId, CARD.gone.ended)
  const out = await w.submit([cardOf(first, allowed()), cardOf(second, allowed())])
  assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, CARD.gone.ended])
  assert.deepEqual(w.queue.pending(), [])
  assert.deepEqual([first, second].map((cardId) => w.card(cardId).approval.unavailable), [undefined, CARD.gone.ended])
  assert.equal((await w.submit([cardOf(first, allowed())])).ok, true)
})

// ============================================================================ a request over at its DSH that core heard no end of (ST)
const ENDED = Object.freeze({ code: CARD.refusal.expired, reason: CARD.gone.ended })
for (const [label, ref] of [['an offer', REF.offer], ['a prompt', REF.prompt]]) for (const [decision, first, second, heldBefore] of [['allow', allowed(NOTE), rejected(WHY), true], ['reject', rejected(WHY), allowed(), false]]) {
  row('AC-ENDED-ST', label + ', ' + decision + ' first', 'joint review 5: ' + label + ' is gone from the live list, core\'s own records say nothing (its DSH restarted) → the first send (' + decision + ') is refused ' + CARD.gone.ended + ' and the card is so from then on, also after a restart and were the request listed again; it holds the answer given ' + (heldBefore ? 'before' : 'after') + ' that send, until a skip sends the round once', async (t) => {
    const w = await approvalWorld(t)
    const cardId = await w.approve(ref)
    const other = await w.ask(PLAIN)
    const hold = async () => { const out = await w.submit([cardOf(other, wire(PLAIN.id, ['Left']))]); assert.deepEqual([out.ok, out.closed], [true, false], 'held by the approval card: ' + json(out)) }
    if (heldBefore) await hold()
    w.port.now.set(requestOf(ref).requestId, CARD.gone.ended)
    await w.refusedSend(cardId, first, ENDED, 'first', CARD.gone.ended)
    if (!heldBefore) await hold()
    for (const when of ['then', 'restarted']) {
      for (const answer of [second, first]) await w.refusedSend(cardId, answer, ENDED, when + ', ' + json(answer.selected))
      await w.restart()
      assert.equal(w.card(cardId)?.approval.unavailable, CARD.gone.ended, 'restarted after ' + when)
    }
    w.port.now.clear()
    await w.refusedSend(cardId, allowed(), ENDED, 'listed again')
    assert.deepEqual(w.port.rejects, [], 'no reject was sent')
    assert.deepEqual(await w.submit([cardOf(cardId, picked([]))]), CARD.accepted, 'the skip itself ends the round')
    const message = w.take()
    await w.admit(message)
    assert.ok(json(message.content).includes('Left'), 'with the held answer: ' + json(message.content))
    assert.deepEqual(w.questions.list(), [])
    assert.ok(!w.queue.take(), 'sent once')
  })
}

// ============================================================================ SPEC-3 C2 the live read is outside the shared queue (ST)
/** `w` with one approval card whose live read waits: `sending(answer)` posts it and resolves once the read runs; `release()` ends it. */
async function reading(t, options) {
  const gate = Promise.withResolvers()
  // Before the world's own teardown, which waits for the card queue.
  t.after(gate.resolve)
  const w = await approvalWorld(t, options)
  const cardId = await w.approve()
  const { check } = w.port.approvals
  w.port.approvals.check = async (...args) => { const found = await check(...args); await gate.promise; return found }
  return Object.assign(w, {
    cardId, release: gate.resolve,
    async sending(answer) {
      const read = w.port.checks.length
      const sent = w.submit([cardOf(cardId, answer)])
      assert.ok(await until(() => w.port.checks.length > read, WAIT.settleMs, WAIT.pollMs), 'harness: the request is being read')
      return { sent }
    },
  })
}
/** `work` ends while the live read still waits. */
const unhindered = async (work, note) => {
  const waited = Symbol(note)
  const out = await Promise.race([work, sleep(WAIT.frameMs).then(() => waited)])
  assert.notEqual(out, waited, note + ': held up by the live read')
  return out
}
row('AC-READ-ST', 'others go on', 'C2: while the live read of one approval waits, another card is filed, answered and withdrawn and another approval is filed; the read then ends and the allow is taken', async (t) => {
  const w = await reading(t)
  const other = await w.ask(PLAIN)
  const { sent } = await w.sending(allowed())
  const filed = await unhindered(w.ask({ ...PLAIN, id: 'fbtest-filed' }), 'filing')
  assert.equal((await unhindered(w.submit([cardOf(other, wire(PLAIN.id, ['Left']))]), 'answering')).ok, true)
  assert.equal((await unhindered(w.withdraw(filed), 'withdrawing')).ok, true)
  await unhindered(w.approve(REF.other), 'filing an approval')
  w.release()
  assert.equal((await sent).ok, true)
})
row('AC-READ-ST', 'sent twice', 'C2: two sends of the same card read at the same time → exactly one is taken', async (t) => {
  const w = await reading(t)
  const { sent: first } = await w.sending(allowed())
  const second = w.submit([cardOf(w.cardId, rejected(WHY))])
  await sleep(WAIT.quietMs)
  w.release()
  const out = await Promise.all([first, second])
  assert.equal(out.filter(({ ok }) => ok).length, 1, json(out))
  assert.equal(w.port.rejects.length, out[1].ok ? 1 : 0, 'the refused one does nothing')
})
for (const [decision, answer] of [['allow', allowed()], ['reject', rejected(WHY)]]) {
  for (const reason of [CARD.gone.ended, CARD.gone.changed, CARD.gone.moved]) row('AC-READ-ST', decision + ', ' + reason + ' meanwhile', 'C2/C5: the read found the request live, core learns ' + reason + ' before the send is written → refused with it, nothing queued or sent', async (t) => {
    const w = await reading(t)
    const { sent } = await w.sending(answer)
    w.port.gone(REF.offer, reason)
    w.release()
    const out = await sent
    assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, reason], json(out))
    assert.deepEqual([w.queue.pending(), w.port.rejects], [[], []])
  })
  row('AC-READ-ST', decision + ', withdrawn meanwhile', 'C2: the card is withdrawn while its request is read → the send is refused, nothing queued or sent', async (t) => {
    const w = await reading(t)
    const { sent } = await w.sending(answer)
    await unhindered(w.withdraw(w.cardId), 'withdrawing')
    w.release()
    assert.equal((await sent).ok, false)
    assert.deepEqual([w.queue.pending(), w.port.rejects], [[], []])
  })
  row('AC-READ-ST', decision + ', main cleared meanwhile', 'C2/C5: the issuer is replaced while the request is read → the send is refused, nothing queued or sent', async (t) => {
    let main = FIXTURE.managerSession
    const w = await reading(t, { cards: { managerSessionId: () => main, ownsSession: (id) => id === main } })
    const { sent } = await w.sending(answer)
    main = FIXTURE.otherSession
    w.release()
    assert.equal((await sent).ok, false)
    assert.deepEqual([w.queue.pending(), w.port.rejects], [[], []])
  })
}
row('AC-READ-ST', 'found ended, withdrawn meanwhile', 'C2, joint review 5: the read finds the request ended while its card is withdrawn → the send is refused and the card does not come back, also after a restart', async (t) => {
  const w = await reading(t)
  w.port.now.set(requestOf(REF.offer).requestId, CARD.gone.ended)
  const { sent } = await w.sending(allowed())
  await unhindered(w.withdraw(w.cardId), 'withdrawing')
  w.release()
  assert.equal((await sent).ok, false)
  assert.deepEqual(w.questions.list(), [])
  await w.restart()
  assert.deepEqual(w.questions.list(), [], 'restarted')
})

// ============================================================================ B8 a reject (ST)
row('AC-REJECT-ST', 'final at once', 'B8: a reject taken while the round is still open → sent for that very request with the text before the answer reaches the issuer, once; the issuer then reads the text; nothing is approved', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  await w.ask(PLAIN)
  const held = await w.submit([cardOf(cardId, rejected(WHY))])
  assert.deepEqual([held.ok, held.closed], [true, false], json(held))
  assert.equal(w.port.rejects.length, 1, 'sent at once')
  const [{ approval, text }] = w.port.rejects
  assert.deepEqual([approval.targetId, approval.endpointEpoch, approval.sessionId, approval.requestId, approval.offerId, text], [SOURCE.a.targetId, SOURCE.a.endpointEpoch, REQUEST.sessionId, REQUEST.requestId, REF.offer, WHY])
  const { managerSessionId: sessionId, deckId } = w.frame()
  await w.questions.closeDeck({ sessionId, deckId })
  const message = w.take()
  assert.ok(json(message.content).includes(WHY), 'the issuer reads the text')
  await w.admit(message)
  assert.equal(w.port.rejects.length, 1, 'not sent again')
  assert.equal((await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false)
})
for (const [label, rejecting] of [['answers a refusal', async () => ({ ok: false, code: 'disconnected' })], ['throws', async () => { throw new Error('fbtest: not sent') }]]) row('AC-REJECT-ST', 'the send ' + label, 'B8: the connector send of the reject ' + label + ' → the owner\'s answer is taken all the same and stays final: no new card, no allow, also after a restart', async (t) => {
  const w = await approvalWorld(t)
  w.port.rejecting = rejecting
  const cardId = await w.approve()
  assert.equal((await w.submit([cardOf(cardId, rejected(WHY))])).ok, true)
  for (const when of ['now', 'restarted']) {
    // SPEC-3 C3: the card that says so appears shortly after; the filing below must not be compared across it.
    await until(() => undelivered(w).length > 0, WAIT.quietMs * 20, WAIT.pollMs)
    await w.refusedFile(form(), when)
    assert.equal((await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false, when)
    await w.restart()
  }
})
/** [row, what became of the request meanwhile] */
const BACK = Object.freeze([
  ['live', () => {}], [CARD.gone.ended, (port) => port.gone(REF.offer, CARD.gone.ended)],
  [CARD.gone.ended + ', only its DSH knows', (port) => port.now.set(requestOf(REF.offer).requestId, CARD.gone.ended)],
])
for (const [label, happen] of BACK) row('AC-REJECT-ST', 'given back undelivered, the request ' + label, 'B8: DSH gives the reject back undelivered → the card is shown again without `unavailable`, also after a refused allow and a restart, and takes a reject, never an allow; the reject then reaches the issuer', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  const message = await w.send([cardOf(cardId, rejected(WHY))], { admit: false })
  happen(w.port)
  await w.agent.discard(message)
  assert.ok(await until(() => w.card(cardId), WAIT.settleMs, WAIT.pollMs), 'shown again')
  assert.equal(Object.hasOwn(w.card(cardId).approval, 'unavailable'), false, json(w.card(cardId).approval))
  await w.refusedSend(cardId, allowed(), {}, 'an allow after a reject')
  await w.restart()
  assert.equal(Object.hasOwn(w.card(cardId).approval, 'unavailable'), false, 'restarted')
  const again = await w.send([cardOf(cardId, rejected(NOTE))])
  assert.ok(json(again.content).includes(NOTE))
  assert.equal((await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false)
  await w.refusedFile(form(), 'still rejected')
})

// ============================================================================ SPEC-3 C3 a rejection the connector did not get (ST)
const undelivered = (w) => w.questions.list().filter(({ approval }) => approval?.unavailable === CARD.undelivered)
/** A world where the reject of the one card could not be sent; `meanwhile(port)` runs as it fails. */
async function untold(t, ref = REF.offer, meanwhile = () => {}) {
  const w = await approvalWorld(t)
  w.port.rejecting = async () => { meanwhile(w.port); throw new Error('fbtest: not sent') }
  const message = await w.send([cardOf(await w.approve(ref), rejected(WHY))])
  assert.ok(json(message.content).includes(WHY), 'the issuer reads the text')
  return w
}
for (const [label, ref] of [['an offer', REF.offer], ['a prompt', REF.prompt]]) row('AC-UNTOLD-ST', label, 'C3: the rejection of ' + label + ' could not be sent → one card with the same approval, unavailable ' + CARD.undelivered + '; allow, reject and text are refused; the request stays rejected; still there after a restart; skipped → gone for good', async (t) => {
  const w = await untold(t, ref)
  assert.ok(await until(() => undelivered(w).length > 0, WAIT.settleMs, WAIT.pollMs), 'listed again: ' + json(w.questions.list()))
  await w.restart()
  const [card, ...more] = undelivered(w)
  assert.deepEqual([more, card.sessionId, card.approval], [[], FIXTURE.managerSession, { ...requestOf(ref), reason: GOOD_REASON, unavailable: CARD.undelivered }])
  const sent = w.port.rejects.length
  for (const answer of [allowed(), allowed(NOTE), rejected(WHY), picked([], WHY), picked([], WHY, true)]) await w.refusedSend(card.cardId, answer, {}, json(answer))
  assert.equal(w.port.rejects.length, sent, 'nothing sent')
  assert.equal((await w.use({ cardId: card.cardId, questionId: CARD.questionId }, requestOf(ref))).ok, false)
  await w.refusedFile(form(ref), 'still rejected')
  await w.send([cardOf(card.cardId, picked([]))])
  for (const when of ['skipped', 'restarted']) {
    assert.deepEqual(w.questions.list(), [], when)
    await w.refusedFile(form(ref), when)
    await w.restart()
  }
})
for (const [reason, appears] of [[CARD.gone.ended, false], [CARD.gone.unreadable, true]]) row('AC-UNTOLD-ST', reason + ' as it fails', 'C3: the send fails and the request is then found ' + reason + ' → ' + (appears ? 'the card appears, as ' + CARD.undelivered : 'no card, also after a restart'), async (t) => {
  const w = await untold(t, REF.offer, (port) => port.gone(REF.offer, reason))
  await until(() => undelivered(w).length > 0, appears ? WAIT.settleMs : WAIT.quietMs * 10, WAIT.pollMs)
  await w.restart()
  assert.equal(undelivered(w).length, appears ? 1 : 0, json(w.questions.list()))
})
row('AC-UNTOLD-ST', 'sent', 'C3: a rejection the connector took → no such card, also after a restart', async (t) => {
  const w = await approvalWorld(t)
  await w.send([cardOf(await w.approve(), rejected(WHY))])
  await sleep(WAIT.quietMs * 10)
  assert.deepEqual(w.questions.list(), [])
  await w.restart()
  assert.deepEqual(w.questions.list(), [])
})

// ============================================================================ B11 exactly that allow, once (DT)
/** [row, the difference of the call's request, of its caller, the code (undefined: any refusal)] */
const OTHER_CALLS = Object.freeze([
  ['another request', { requestId: 'apr_' + 'b'.repeat(32) }, {}, CARD.proof.otherRequest], ['another session', { sessionId: 'fbtest-worker-2' }, {}, CARD.proof.otherRequest],
  ['a newer offer', { offerId: 'apr_' + 'a'.repeat(32) + '.r2' }, {}, CARD.proof.otherRequest], ['no offer', { offerId: undefined }, {}, undefined],
  ['the same ids assessed anew', { assessment: ASSESSED.unknown }, {}, CARD.proof.otherRequest], ['the same risk in another mode', { assessment: { ...ASSESSED.high, mode: 'danger-full-access' } }, {}, CARD.proof.otherRequest],
  ['another DSH', {}, { targetId: SOURCE.b.targetId }, undefined], ['another epoch', {}, { endpointEpoch: SOURCE.aNext.endpointEpoch }, undefined],
])
row('AC-USE-DT', 'the card\'s own request', 'B11: an approval used for ' + OTHER_CALLS.map(([label]) => label).join(', ') + ' → refused and still unused; its own → ok once, then ' + CARD.proof.used + ', after a restart too; given back → ok once more', async (t) => {
  const w = await approvalWorld(t)
  const proof = await w.approved()
  for (const [label, request, caller, code] of OTHER_CALLS) {
    const out = await w.use(proof, { ...proof.request, ...request }, { caller: { targetId: SOURCE.a.targetId, endpointEpoch: SOURCE.a.endpointEpoch, ...caller } })
    assert.equal(out.ok, false, label + ': ' + json(out))
    if (code) assert.equal(out.code, code, label)
  }
  assert.deepEqual(await w.use(proof, proof.request), { ok: true })
  assert.equal((await w.use(proof, proof.request)).code, CARD.proof.used)
  await w.restart()
  assert.equal((await w.use(proof, proof.request)).code, CARD.proof.used, 'restarted')
  await w.use(proof, proof.request, { give: true })
  assert.deepEqual(await w.use(proof, proof.request), { ok: true })
  assert.equal((await w.use(proof, proof.request)).code, CARD.proof.used)
})
row('AC-USE-DT', 'a prompt', 'B11: the approval of a prompt is good for that promptId once, not for an offer of the same session', async (t) => {
  const w = await approvalWorld(t)
  const proof = await w.approved(REF.prompt)
  assert.equal((await w.use(proof, requestOf(REF.offer))).code, CARD.proof.otherRequest)
  assert.deepEqual(await w.use(proof, proof.request), { ok: true })
})
row('AC-USE-DT', 'before the issuer has it', 'B11: an allow held unsent, and one not yet admitted → ' + CARD.proof.notGiven + '; admitted → ok', async (t) => {
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  const proof = { cardId, questionId: CARD.questionId }
  assert.equal((await w.use(proof, requestOf(REF.offer))).code, CARD.proof.notGiven, 'open')
  const message = await w.send([cardOf(cardId, allowed())], { admit: false })
  assert.equal((await w.use(proof, requestOf(REF.offer))).code, CARD.proof.notGiven, 'not admitted')
  await w.admit(message)
  assert.deepEqual(await w.use(proof, requestOf(REF.offer)), { ok: true })
})

// ============================================================================ B12 the upgrade (ST)
const OLD = Object.freeze({ id: 'fbtest-old-approve', question: 'FBTEST-OLD Allow the wipe?', choiceRequired: true, request: REQUEST, options: [{ label: 'Approve', approve: true }, { label: 'Decline' }] })
const oldCard = (more = {}) => ({ cardId: 'fbtest-old-card', sessionId: FIXTURE.managerSession, askedAt: 1_700_000_000_000, questions: [structuredClone(OLD)], ...more })
/** A store as an earlier build left it, holding `record` and nothing of this build, and core started again over it. */
async function upgraded(t, record, options) {
  const w = await approvalWorld(t, options)
  for (const [key] of [...w.table().entries()]) await w.table().delete(key)
  await w.table().put(record.cardId, record)
  await w.restart()
  return w
}
const oldProof = (cardId) => ({ cardId, questionId: OLD.id })
row('AC-UPG-ST', 'open', 'B12: an open approval card of an earlier build → not listed after the start, not answerable, and withdrawn', async (t) => {
  const card = oldCard()
  const w = await upgraded(t, card)
  assert.deepEqual(besidesUpgrade(w.questions.list()), [])
  const out = await w.submit([cardOf(card.cardId, { ...wire(OLD.id, ['Approve']), clicked: true })])
  assert.equal(out.ok, false, json(out))
  const report = await w.withdraw(card.cardId)
  assert.deepEqual([report.ok, report.withdrawn, report.answered], [true, [OLD.id], []])
  assert.equal((await w.use(oldProof(card.cardId), requestOf(REF.offer))).ok, false)
})
row('AC-UPG-ST', 'mixed', 'B12: an earlier card with an approval and another question → only the other one stays listed and is answered as before', async (t) => {
  const card = oldCard({ questions: [structuredClone(OLD), structuredClone(PLAIN)] })
  const w = await upgraded(t, card)
  assert.deepEqual(w.card(card.cardId)?.questions.map(({ id }) => id), [PLAIN.id])
  assert.equal((await w.submit([cardOf(card.cardId, { ...wire(OLD.id, ['Approve']), clicked: true })])).ok, false)
  await w.send([cardOf(card.cardId, wire(PLAIN.id, ['Left']))])
  assert.deepEqual(besidesUpgrade(w.questions.list()), [])
})
for (const [label, record] of [
  ['given on an open card', oldCard({ questions: [structuredClone(OLD), structuredClone(PLAIN)], answeredIds: [OLD.id], approvedIds: [OLD.id] })],
  ['given, the card settled', { cardId: 'fbtest-old-card', sessionId: FIXTURE.managerSession, settled: true, answeredIds: [OLD.id], skippedIds: [], withdrawnIds: [], approvedIds: [OLD.id], usedApprovalIds: [], approvedRequests: { [OLD.id]: { ...REQUEST } } }],
]) row('AC-UPG-ST', label, 'B12/B11: an unused approval of an earlier build, ' + label + ' → the record loads, the approval answers ' + CARD.proof.outdated, async (t) => {
  const w = await upgraded(t, record)
  const out = await w.use(oldProof(record.cardId), requestOf(REF.offer))
  assert.deepEqual([out.ok, out.code], [false, CARD.proof.outdated])
})
row('AC-UPG-ST', 'returned', 'B12: an earlier approval answer DSH gave back → not listed again', async (t) => {
  const w = await upgraded(t, oldCard({ returnedAnswers: [{ id: OLD.id, selected: ['Approve'], returnedAt: 1_700_000_000_001 }] }))
  assert.deepEqual(besidesUpgrade(w.questions.list()), [])
})

// ============================================================================ SPEC-3 C4 the upgrade notice (ST)
/** Main's session attaches, as at each start of core (main/index.js prepareWake): twice, then `expected` notices are listed and stay so. */
async function attached(w, expected, note) {
  w.questions.prepare({ ...w.agent, id: FIXTURE.otherSession, inbox: w.agent.inbox })
  assert.deepEqual(upgradeNotices(w.questions.list()).length, w.noticed ?? 0, note + ': another session attaches')
  for (let i = 0; i < 2; i += 1) w.questions.prepare(w.agent)
  if (expected > 0) await until(() => upgradeNotices(w.questions.list()).length > 0, WAIT.settleMs, WAIT.pollMs)
  await sleep(WAIT.quietMs * 3)
  const notices = upgradeNotices(w.questions.list())
  assert.equal(notices.length, expected, note + ': ' + json(w.questions.list()))
  w.noticed = expected
  return notices
}
const SETTLED = Object.freeze({ cardId: 'fbtest-old-card', sessionId: FIXTURE.managerSession, settled: true, answeredIds: [OLD.id], skippedIds: [], withdrawnIds: [], approvedIds: [OLD.id], usedApprovalIds: [], approvedRequests: { [OLD.id]: { ...REQUEST } } })
for (const [label, record] of [['an open approval', oldCard()], ['a settled card with an unused approval', SETTLED]]) row('AC-UPG-NOTICE', label, 'C4: a store of an earlier build with ' + label + ' → exactly one notice card of main, without options; not doubled by a restart; skipped → never again, though the old record stays', async (t) => {
  const w = await upgraded(t, record)
  for (const when of ['upgraded', 'restarted']) {
    const [card] = await attached(w, 1, when)
    assert.deepEqual([card.sessionId, card.questions.length, card.questions[0].options ?? [], card.approval], [FIXTURE.managerSession, 1, [], undefined], when)
    await w.restart()
  }
  const [card] = await attached(w, 1, 'before the skip')
  await w.send([cardOf(card.cardId, wire(card.questions[0].id, []))])
  w.noticed = 0
  for (const when of ['skipped', 'restarted', 'restarted again']) {
    await attached(w, 0, when)
    await w.restart()
  }
})
for (const skippedBy of ['the first main', 'the first main, not delivered yet', 'the new main']) row('AC-UPG-NOTICE', 'main cleared, skipped by ' + skippedBy, 'C4: main is cleared ' + (skippedBy !== 'the new main' ? 'after the notice was skipped → the new main never shows it' : 'before the notice was skipped → the new main shows it once, also after a restart; skipped there → never again'), async (t) => {
  let main = FIXTURE.managerSession
  const w = await upgraded(t, oldCard(), { cards: { managerSessionId: () => main, ownsSession: (id) => id === main } })
  /** The main session `id` attaches; answers the notices its deck then shows. */
  const shown = async (id, expected, note) => {
    main = id
    for (let i = 0; i < 2; i += 1) w.questions.prepare({ ...w.agent, id, inbox: w.agent.inbox })
    if (expected > 0) await until(() => upgradeNotices(w.questions.list()).length > 0, WAIT.settleMs, WAIT.pollMs)
    await sleep(WAIT.quietMs * 3)
    const notices = upgradeNotices(w.questions.list())
    assert.deepEqual(notices.map(({ sessionId }) => sessionId), Array(expected).fill(id), note)
    return notices[0]
  }
  const skip = async (card) => { const out = await w.submit([cardOf(card.cardId, wire(card.questions[0].id, []))]); assert.equal(out.ok, true, json(out)) }
  const first = await shown(main, 1, 'the first main')
  // A skip counts once the owner's send was taken, even if main is cleared before it reads it.
  if (skippedBy === 'the first main, not delivered yet') await skip(first)
  else if (skippedBy === 'the first main') await w.send([cardOf(first.cardId, wire(first.questions[0].id, []))])
  else {
    await shown(FIXTURE.otherSession, 1, 'the new main')
    await w.restart()
    await skip(await shown(FIXTURE.otherSession, 1, 'the new main, restarted'))
  }
  for (const id of [FIXTURE.otherSession, ...(skippedBy === 'the new main' ? [] : ['fbtest-third-main'])]) {
    await shown(id, 0, 'skipped, ' + id)
    await w.restart()
    await shown(id, 0, 'skipped, restarted, ' + id)
  }
})
row('AC-UPG-NOTICE', 'a fresh install', 'C4: a new store, empty, then with this build\'s own cards (ordinary, approval open, allowed, rejected) → no notice at any start', async (t) => {
  const w = await approvalWorld(t)
  const none = async (when) => { for (const start of [when, when + ', restarted']) { await attached(w, 0, start); await w.restart() } }
  await none('empty')
  await w.approved(REF.offer)
  await w.send([cardOf(await w.approve(REF.prompt), rejected(WHY))])
  await none('settled cards')
  await w.ask(PLAIN)
  await w.approve(REF.other)
  await none('open cards')
})
