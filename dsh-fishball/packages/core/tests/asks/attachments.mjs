/**
 * A card answer's attachments (the owner's send-back, 2026-12-11, CORE-1…CORE-5): the images and files from DSH's
 * composer ride with the answer route's POST as DSH's SubmitAttachment parts, are admitted with DSH's own services and
 * follow the reply's text block in the one message Fishball receives. Black box, from the lead's requirements only, over
 * the public exports: src/asks/attachments.js attachmentPartsOf / createAnswerAttachments, createQuestionCards(…,
 * admitAttachments).answer(cards, attachments) and registerAskRoutes.
 *
 * CORE-1 The POST body's optional 'attachments' (absent == []): {type:'image', mediaType: string, data: string, name?:
 *        string} | {type:'file', receiptId: string}; a non-array or any other part → 400 invalid-arguments, nothing
 *        sent or claimed (observed through the real route over the question cards). The route passes the body's
 *        attachments as service.answer's second argument (undefined when absent; the lead's route contract).
 * CORE-2 admit(agent, parts): a file's receiptId resolved with fileUploads.resolve(agent, receiptId) (unknown →
 *        invalid-arguments); an image (inline or a receipt resolving to one) while the model takes no images →
 *        images-unsupported; then attachments.admitPromptContent(parts) → durable blocks (an AttachmentError →
 *        invalid-arguments). Empty parts → {ok: true, content: []} without any service; a missing store / service when
 *        needed → operation-failed. Every refusal claims nothing.
 * CORE-3 The one message: content = [{type: 'text', text (as before)}, ...the admitted blocks, in order]; without
 *        attachments exactly [textBlock].
 * CORE-4 The blocks are kept with the queued reply: a recovery rebuilds the same content; a projected card's admission
 *        check accepts the admitted message only when its text AND its blocks (count, order, attachmentId) match; a
 *        message whose blocks differ is given back.
 * CORE-5 An exact repeat of a send still queued (same cards, answers and admitted attachments) → ok, nothing new sent; the
 *        same answers with other attachments → already-settled.
 *
 * Techniques: EP / DT (part shapes → parts | malformed; parts × services × model → admitted | refusal code; route body
 * → status), BVA (no parts / one / three; a part with one field missing or one extra), ST (refused → resent without;
 * queued → repeat → other attachments; queued → restart → admitted), DT (admitted blocks as recorded × projected card →
 * accepted | given back).
 */
import { accepted, contextBlock } from './submission.mjs'
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { CODE, DSH, ROUTE, SUBJECT } from './constants.mjs'
import { post, recordingService } from './cases.mjs'
import { P, Q, answerWorld, cardOf, projectedCard, wire } from './composer.mjs'
import { json, routesFor, row, turns } from './world.mjs'

const ID = Object.freeze({
  shape: 'ATTACH-SHAPE-EP-01', route: 'ATTACH-ROUTE-DT-01', routeChain: 'ATTACH-ROUTE-ST-01',
  admitEmpty: 'ATTACH-ADMIT-BVA-01', admit: 'ATTACH-ADMIT-DT-01', admitOrder: 'ATTACH-ADMIT-EP-01',
  content: 'ATTACH-MSG-EP-01', none: 'ATTACH-MSG-BVA-01', refused: 'ATTACH-CARDS-DT-01', absent: 'ATTACH-CARDS-DT-02',
  repeat: 'ATTACH-REPEAT-ST-01', check: 'ATTACH-CHECK-DT-01', recover: 'ATTACH-RECOVER-ST-01',
})
const refused = (code, reason) => ({ ok: false, code, ...(reason === undefined ? {} : { reason }) })

// ------------------------------------------------------------------------------------ test data
/** SubmitAttachment parts (CORE-1's two shapes). */
const PART = Object.freeze({
  png: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }),
  jpegNamed: Object.freeze({ type: 'image', mediaType: 'image/jpeg', data: '/9j/4AAQSkZJRg==', name: 'fbtest-photo.jpg' }),
  file: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-file' }),
  imageReceipt: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-image' }),
  unknownReceipt: Object.freeze({ type: 'file', receiptId: 'fbtest-receipt-unknown' }),
})
/** What DSH's fileUploads.resolve answers for the known receipts (StagedAttachment). */
const STAGED = Object.freeze({
  [PART.file.receiptId]: Object.freeze({ type: 'file', attachment: Object.freeze({ attachmentId: 'fbtest-att-file', name: 'fbtest-notes.txt', bytes: 12 }) }),
  [PART.imageReceipt.receiptId]: Object.freeze({ type: 'image', attachment: Object.freeze({ attachmentId: 'fbtest-att-image-receipt', mediaType: 'image/png', bytes: 8, width: 1, height: 1 }), encodedBytes: 8 }),
})
/** The durable block DSH's admitPromptContent makes of one admission part (the stand-in's deterministic rule). */
function blockOf(part) {
  if (part.attachment) return { type: part.type, attachment: part.attachment }
  return { type: 'image', attachment: { attachmentId: 'fbtest-att-' + part.data, mediaType: part.mediaType, bytes: part.data.length, width: 1, height: 1, ...(part.name === undefined ? {} : { name: part.name }) } }
}
/** The admission part of one SubmitAttachment part: a file resolved to its staged attachment, an image as given. */
const admissionOf = (part) => (part.type === 'file' ? STAGED[part.receiptId] : part)

/** dsh-attachment's own exports (AttachmentError, isAttachmentError), imported once from the installed DSH. */
let dshAttachment
const dshAttachmentMod = async () => (dshAttachment ??= await importDsh(DSH.attachment))
/**
 * DSH's two services and the model's image input as the case sets them, recording every call:
 * fileUploads.resolve(agent, receiptId) → STAGED[receiptId]; attachments.admitPromptContent(parts) → parts.map(blockOf)
 * (or throws `admitThrows()`); attachments.isAttachmentError(error): the real store's own check (AttachmentStore in
 * dsh-attachment src/index.ts delegates to the package's isAttachmentError); imagesSupported() → `images`.
 * `noStore` / `noUploads`: the service is missing.
 */
async function dshServices({ images = true, admitThrows, noStore = false, noUploads = false } = {}) {
  const { isAttachmentError } = await dshAttachmentMod()
  const calls = { resolve: [], admit: [], images: 0 }
  const fileUploads = { resolve(agent, receiptId) { calls.resolve.push({ agent, receiptId }); return STAGED[receiptId] } }
  const attachments = {
    async admitPromptContent(parts) { calls.admit.push(JSON.parse(json(parts))); if (admitThrows) throw admitThrows(); return parts.map(blockOf) },
    isAttachmentError: (error) => isAttachmentError(error),
  }
  return {
    calls,
    options: { attachments: () => (noStore ? undefined : attachments), fileUploads: () => (noUploads ? undefined : fileUploads), imagesSupported: async () => { calls.images += 1; return images } },
  }
}
let attachmentsModule
const attachmentsMod = async () => (attachmentsModule ??= await importBound(SUBJECT.attachments))
/** The stand-in manager agent handed to admit (only its identity is observed). */
const AGENT = Object.freeze({ id: 'fbtest-manager-agent' })

/**
 * The cards' admitAttachments stand-in: records (agent, parts) and admits every part with blockOf (as admit would after
 * resolving), or answers `refusal` ({ok: false, code}).
 */
function admitter({ refusal } = {}) {
  const calls = []
  return { calls, admitAttachments: async (agent, parts) => { calls.push({ agent, parts: JSON.parse(json(parts)) }); return refusal ?? { ok: true, content: parts.map((p) => blockOf(admissionOf(p))) } } }
}
/** A world of the question cards with `admit` wired as admitAttachments (none: the option is absent). */
const cardsWorld = (t, admit) => answerWorld(t, { cards: admit ? { admitAttachments: admit.admitAttachments } : {} })
/** The steered replies queued now. */
const queued = (w) => w.agent.inbox.nextStep.length
/** Assert a refusal claimed nothing: no message steered, the question still pending, a send without attachments then works. */
async function assertClaimedNothing(w, cardId, before, note) {
  assert.equal(queued(w), before, note + ': a message was steered')
  assert.deepEqual(w.pending(cardId), [Q.free.id], note + ': the question stays pending')
  const again = await w.submit([cardOf(cardId, wire(Q.free.id, [], 'FBTEST without'))])
  assert.deepEqual(again, accepted, note + ': a later send without attachments was refused (something was claimed): ' + json(again))
}

export function registerAnswerAttachmentCases() {
  // ============================================================== CORE-1 attachmentPartsOf (EP, BVA)
  const VALID = Object.freeze([
    ['absent (undefined) → []', undefined, []],
    ['an empty array', [], []],
    ['one inline image', [PART.png], [PART.png]],
    ['an image with a name', [PART.jpegNamed], [PART.jpegNamed]],
    ['one file receipt', [PART.file], [PART.file]],
    ['image, file, image (order kept)', [PART.png, PART.file, PART.jpegNamed], [PART.png, PART.file, PART.jpegNamed]],
  ])
  const { data: _data, ...noData } = PART.png
  const { mediaType: _type, ...noType } = PART.png
  const MALFORMED = Object.freeze([
    ['null', null], ['an object', { 0: PART.png }], ['a string', 'fbtest'], ['a number', 1], ['true', true],
    ['an array holding null', [null]], ['an array holding a string', ['fbtest']], ['an empty part', [{}]],
    ['a text part', [{ type: 'text', text: 'fbtest' }]], ['an unknown type', [{ type: 'audio', data: 'AAAA' }]],
    ['an image without data', [noData]], ['an image without mediaType', [noType]],
    ['an image with numeric data', [{ ...PART.png, data: 42 }]], ['an image with a numeric mediaType', [{ ...PART.png, mediaType: 7 }]],
    ['an image with a numeric name', [{ ...PART.png, name: 3 }]], ['an image with an extra field (not exactly the shape)', [{ ...PART.png, receiptId: 'fbtest-x' }]],
    ['a file without receiptId', [{ type: 'file' }]], ['a file with a numeric receiptId', [{ type: 'file', receiptId: 9 }]],
    ['a file with an extra field (not exactly the shape)', [{ ...PART.file, name: 'fbtest.txt' }]],
    ['good parts and one bad one', [PART.png, PART.file, { type: 'file' }]],
  ])
  for (const [label, value, parts] of VALID) {
    row(ID.shape, 'valid: ' + label, 'CORE-1: attachmentPartsOf(' + label + ') → ' + json(parts), async () => {
      const { attachmentPartsOf } = await attachmentsMod()
      assert.deepEqual(attachmentPartsOf(structuredClone(value)), parts)
    })
  }
  for (const [label, value] of MALFORMED) {
    row(ID.shape, 'malformed: ' + label, 'CORE-1: attachmentPartsOf(' + label + ') → undefined (malformed)', async () => {
      const { attachmentPartsOf } = await attachmentsMod()
      assert.equal(attachmentPartsOf(structuredClone(value)), undefined)
    })
  }

  // ============================================================== CORE-1 the route (DT)
  for (const [label, attachments] of [['one image', [PART.png]], ['image, file, image', [PART.png, PART.file, PART.jpegNamed]], ['an empty array', []]]) {
    row(ID.route, 'passed: ' + label, 'CORE-1: POST {cards, attachments: ' + label + '} → the (stand-in) service gets ONE send (cards, those parts in order); its {ok: true} → 200', async () => {
      const service = recordingService({ ok: true })
      const r = await routesFor(service)
      const cards = [cardOf('fbtest-card', wire(Q.free.id, [], 'FBTEST words'))]
      const body = service.submission(cards, attachments)
      const reply = await post(r.routes, body)
      await r.dispose()
      assert.equal(reply.status, ROUTE.status.ok)
      assert.deepEqual(service.calls, [[body]])
    })
  }
  for (const [label, value] of MALFORMED) {
    row(ID.route, 'refused: ' + label, 'CORE-1: the real route over the question cards: POST {cards: [an own card answered], attachments: ' + label + '} → 400 {ok: false, code: ' + CODE.invalidArguments + '}; nothing admitted (admitAttachments never called), nothing steered, nothing claimed (the question pending; a later send without attachments is accepted)', async (t) => {
      const admit = admitter()
      const w = await cardsWorld(t, admit)
      const r = await routesFor(w.questions)
      t.after(() => r.dispose())
      const cardId = await w.ask(Q.free)
      const before = queued(w)
      const reply = await post(r.routes, w.submission([cardOf(cardId, wire(Q.free.id, [], 'FBTEST words'))], value))
      assert.deepEqual(reply, { status: ROUTE.status.badRequest, json: refused(CODE.invalidArguments) })
      assert.deepEqual(admit.calls, [], 'a malformed send was admitted')
      await assertClaimedNothing(w, cardId, before, label)
    })
  }
  for (const [code, status] of [[CODE.invalidArguments, ROUTE.status.badRequest], [CODE.imagesUnsupported, ROUTE.status.conflict], [CODE.alreadySettled, ROUTE.status.conflict]]) {
    row(ID.route, 'status of ' + code, 'CORE-1/2/5: the service refuses a send with attachments with ' + code + ' → HTTP ' + status + ' with that body', async () => {
      const service = recordingService(refused(code))
      const r = await routesFor(service)
      const reply = await post(r.routes, service.submission([cardOf('fbtest-card', wire(Q.free.id, []))], [PART.png]))
      await r.dispose()
      assert.deepEqual(reply, { status, json: refused(code) })
    })
  }

  // ============================================================== CORE-2 createAnswerAttachments (BVA, DT, EP)
  row(ID.admitEmpty, 'no parts', 'CORE-2: admit(agent, []) → {ok: true, content: []} without calling any service — even with no store, no upload service and no image input', async () => {
    const { createAnswerAttachments } = await attachmentsMod()
    const dsh = await dshServices({ images: false, noStore: true, noUploads: true })
    assert.deepEqual(await createAnswerAttachments(dsh.options).admit(AGENT, []), { ok: true, content: [] })
    assert.deepEqual(dsh.calls, { resolve: [], admit: [], images: 0 })
  })
  let AttachmentError
  const ADMIT = Object.freeze([
    // [row, parts, services, the result (true: admitted), resolved receipts]
    ['an inline image, images supported', [PART.png], {}, true],
    ['a file receipt, images supported', [PART.file], {}, true],
    ['a file receipt, images NOT supported (files are fine)', [PART.file], { images: false }, true],
    ['a receipt resolving to an image, images supported', [PART.imageReceipt], {}, true],
    ['an unknown / foreign receipt', [PART.unknownReceipt], {}, CODE.invalidArguments, 'file-unavailable'],
    ['an inline image, images NOT supported', [PART.png], { images: false }, CODE.imagesUnsupported],
    ['a receipt resolving to an image, images NOT supported', [PART.imageReceipt], { images: false }, CODE.imagesUnsupported],
    ['a file beside an inline image, images NOT supported', [PART.file, PART.png], { images: false }, CODE.imagesUnsupported],
    ['admitPromptContent throws an AttachmentError', [PART.png], { admitThrows: () => new AttachmentError('fbtest: bad image', DSH.attachmentCode) }, CODE.invalidArguments],
    ['no attachment store', [PART.png], { noStore: true }, CODE.operationFailed],
    ['no upload service for a file', [PART.file], { noUploads: true }, CODE.operationFailed],
  ])
  for (const [label, parts, services, result, reason] of ADMIT) {
    row(ID.admit, label, 'CORE-2: admit(agent, ' + json(parts.map((p) => p.type)) + ') with ' + label + ' → ' + (result === true ? '{ok: true, content: the admitted blocks}; admitPromptContent got the parts with each file resolved for that agent' : '{ok: false, code: ' + result + '}' + (result === CODE.operationFailed ? '' : '; admitPromptContent ' + (result === CODE.invalidArguments && services.admitThrows ? 'threw' : 'never called'))), async () => {
      AttachmentError ??= (await dshAttachmentMod()).AttachmentError
      const { createAnswerAttachments } = await attachmentsMod()
      const dsh = await dshServices(services)
      const out = await createAnswerAttachments(dsh.options).admit(AGENT, structuredClone(parts))
      for (const call of dsh.calls.resolve) assert.equal(call.agent, AGENT, 'a receipt was resolved for another agent')
      const receipts = parts.filter((p) => p.type === 'file').map((p) => p.receiptId)
      if (result === true) {
        const admission = parts.map(admissionOf)
        assert.deepEqual(out, { ok: true, content: admission.map(blockOf) })
        assert.deepEqual(dsh.calls.resolve.map((c) => c.receiptId), receipts, 'each receipt resolved once, in order')
        assert.deepEqual(dsh.calls.admit, [JSON.parse(json(admission))], 'admitPromptContent got the resolved parts in order')
        return
      }
      assert.deepEqual(out, refused(result, reason))
      if (result !== CODE.operationFailed && !services.admitThrows) assert.deepEqual(dsh.calls.admit, [], 'admitPromptContent was called for a refused send')
    })
  }
  row(ID.admitOrder, 'mixed order', 'CORE-2: admit(agent, [inline png, file receipt, image receipt, named jpeg]) → the admitted blocks in exactly that order (files resolved in place)', async () => {
    const { createAnswerAttachments } = await attachmentsMod()
    const dsh = await dshServices()
    const parts = [PART.png, PART.file, PART.imageReceipt, PART.jpegNamed]
    const out = await createAnswerAttachments(dsh.options).admit(AGENT, structuredClone(parts))
    assert.deepEqual(out, { ok: true, content: parts.map(admissionOf).map(blockOf) })
  })

  // ============================================================== CORE-3 the one message (EP, BVA)
  row(ID.content, 'blocks after the text', 'CORE-2/3: an own card answered with [png, file] → admitAttachments(the manager agent, those parts) once; ONE message whose content is [the text block exactly as a send without attachments writes it, block(png), block(file)]', async (t) => {
    const admit = admitter()
    const w = await cardsWorld(t, admit)
    const cardId = await w.ask(Q.free)
    const parts = [PART.png, PART.file]
    const message = await w.send([cardOf(cardId, wire(Q.free.id, [], 'FBTEST see attached'))], { admit: false, attachments: structuredClone(parts) })
    assert.equal(admit.calls.length, 1, 'admitted once')
    assert.equal(admit.calls[0].agent, w.agent, 'admitted for the manager\'s agent')
    assert.deepEqual(admit.calls[0].parts, parts)
    const control = await cardsWorld(t, admitter())
    const controlCard = await control.ask(Q.free)
    const plain = await control.send([cardOf(controlCard, wire(Q.free.id, [], 'FBTEST see attached'))], { admit: false })
    assert.equal(plain.content.length, 2, 'precondition: the control is one text block')
    assert.deepEqual(plain.content[0], contextBlock)
    const text = plain.content[1].text.split(controlCard).join(cardId)
    assert.deepEqual(message.content, [contextBlock, { ...plain.content[1], text }, ...parts.map((p) => blockOf(admissionOf(p)))])
  })
  for (const [label, attachments] of [['absent', undefined], ['an empty array', []]]) {
    row(ID.none, label, 'CORE-3: an own card answered with attachments ' + label + ' → the message content is exactly [one text block] (as before)', async (t) => {
      const w = await cardsWorld(t, admitter())
      const cardId = await w.ask(Q.free)
      const message = await w.send([cardOf(cardId, wire(Q.free.id, [], 'FBTEST no files'))], { admit: false, attachments })
      assert.equal(message.content.length, 2, json(message.content))
      assert.deepEqual(message.content[0], contextBlock)
      assert.equal(message.content[1].type, 'text')
    })
  }

  // ============================================================== CORE-2 refusals claim nothing (DT, ST)
  for (const code of [CODE.invalidArguments, CODE.imagesUnsupported, CODE.operationFailed]) {
    row(ID.refused, code, 'CORE-2: admitAttachments refuses with ' + code + ' → answer(cards, parts) answers {ok: false, code: ' + code + '}; nothing steered, nothing claimed (the question pending; a later send without attachments is accepted)', async (t) => {
      const w = await cardsWorld(t, admitter({ refusal: refused(code) }))
      const cardId = await w.ask(Q.free)
      const before = queued(w)
      const out = await w.submit([cardOf(cardId, wire(Q.free.id, [], 'FBTEST words'))], [PART.png])
      assert.deepEqual(out, refused(code))
      await assertClaimedNothing(w, cardId, before, code)
    })
  }
  row(ID.absent, 'no admitAttachments', 'CORE-2: createQuestionCards without admitAttachments: a send with attachments → {ok: false, code: ' + CODE.operationFailed + '}, nothing steered or claimed; a send without attachments works as before', async (t) => {
    const w = await cardsWorld(t, null)
    const cardId = await w.ask(Q.free)
    const before = queued(w)
    assert.deepEqual(await w.submit([cardOf(cardId, wire(Q.free.id, [], 'FBTEST words'))], [PART.file]), refused(CODE.operationFailed))
    await assertClaimedNothing(w, cardId, before, 'absent')
  })
  row(ID.routeChain, 'route → cards', 'CORE-1…3 through the real route: POST {cards, attachments: [png]} → 200 and one message ending with the png\'s block; a malformed part → 400 invalid-arguments, admitAttachments never called, nothing steered; an admission refusal images-unsupported → 409, invalid-arguments → 400, nothing steered', async (t) => {
    let refusal = null
    const calls = []
    const w = await answerWorld(t, { cards: { admitAttachments: async (agent, parts) => { calls.push(parts); return refusal ?? { ok: true, content: parts.map((p) => blockOf(admissionOf(p))) } } } })
    const r = await routesFor(w.questions)
    t.after(() => r.dispose())
    const cardId = await w.ask(Q.free)
    const body = (attachments) => w.submission([cardOf(cardId, wire(Q.free.id, [], 'FBTEST via route'))], attachments)
    assert.deepEqual(await post(r.routes, body([{ type: 'file' }])), { status: ROUTE.status.badRequest, json: refused(CODE.invalidArguments) }, 'malformed')
    assert.deepEqual(calls, [], 'admitted a malformed send')
    for (const [code, status] of [[CODE.imagesUnsupported, ROUTE.status.conflict], [CODE.invalidArguments, ROUTE.status.badRequest]]) {
      refusal = refused(code)
      assert.deepEqual(await post(r.routes, body([PART.png])), { status, json: refused(code) }, code)
    }
    assert.equal(queued(w), 0, 'a refused send steered a message')
    refusal = null
    assert.deepEqual(await post(r.routes, body([PART.png])), { status: ROUTE.status.ok, json: accepted })
    const message = w.take()
    assert.deepEqual(message.content.slice(2), [blockOf(PART.png)], 'the png\'s block after the text: ' + json(message.content))
    assert.deepEqual(message.content[0], contextBlock)
    assert.equal(message.content[1].type, 'text')
  })

  // ============================================================== CORE-5 a repeat of a queued send (ST)
  row(ID.repeat, 'queued repeat', 'CORE-5: a send with [png, file] queued (not admitted) → its exact repeat is accepted ({ok: true}) and sends nothing new; the same answers with [png] only, with [file, png] (reordered) or without attachments → already-settled, nothing sent', async (t) => {
    const w = await cardsWorld(t, admitter())
    const cardId = await w.ask(Q.free)
    const cards = () => [cardOf(cardId, wire(Q.free.id, [], 'FBTEST queued'))]
    const body = w.submission(cards(), [PART.png, PART.file])
    assert.deepEqual(await w.questions.answer(body), accepted)
    w.take()
    const pending = w.queue.pending()
    const after = queued(w)
    assert.deepEqual(await w.questions.answer(body), accepted, 'the exact repeat')
    assert.equal(queued(w), after, 'the exact repeat sent a new message')
    for (const [label, parts] of [['[png] only', [PART.png]], ['reordered', [PART.file, PART.png]], ['without attachments', undefined]]) {
      const out = await w.questions.answer({ ...body, attachments: parts })
      assert.deepEqual(w.queue.pending(), pending)
      assert.deepEqual(out, refused(CODE.alreadySettled), label)
      assert.equal(queued(w), after, label + ': something was sent')
    }
  })

  // ============================================================== CORE-4 the admission check of a projected card (DT)
  const AS_RECORDED = Object.freeze([
    ['identical content (control)', (content) => content, true],
    ['the attachment blocks dropped', (content) => content.slice(0, 2), false],
    ['the blocks reordered', (content) => [...content.slice(0, 2), ...content.slice(2).reverse()], false],
    ['one attachmentId changed', (content) => [...content.slice(0, -1), { ...content.at(-1), attachment: { ...content.at(-1).attachment, attachmentId: 'fbtest-att-other' } }], false],
    ['an extra block', (content) => [...content, blockOf(PART.jpegNamed)], false],
  ])
  for (const [label, recorded, accepted] of AS_RECORDED) {
    row(ID.check, label, 'CORE-4: a projected card answered with [png, file]; DSH admits the reply with ' + label + ' → ' + (accepted ? 'accepted: the provider\'s onAnswer gets the answer, the card settles' : 'not this send: no onAnswer, the answer is given back (the question listed again with it in returnedAnswers)'), async (t) => {
      const w = await cardsWorld(t, admitter())
      const { source } = w.project([projectedCard(P.card, Q.single)])
      const answer = wire(Q.single.id, ['Stable'])
      const reply = await w.send([cardOf(P.card, answer)], { admit: false, attachments: [PART.png, PART.file] })
      assert.equal(reply.content.length, 4, 'precondition: text and two blocks')
      await w.admit(reply, recorded(structuredClone(reply.content)))
      if (accepted) {
        assert.deepEqual(source.calls, [{ cardId: P.card, questionId: Q.single.id, selected: ['Stable'] }])
        assert.deepEqual(w.pending(P.card), [])
        return
      }
      assert.deepEqual(source.calls, [], 'a message with other attachments answered the card')
      assert.deepEqual(w.pending(P.card), [Q.single.id], 'the question is listed again')
      assert.deepEqual(w.returned(P.card).map(({ id, selected }) => ({ id, selected })), [{ id: answer.id, selected: answer.selected }], 'the answer is given back')
    })
  }

  // ============================================================== CORE-4 recovery rebuilds the same content (ST)
  row(ID.recover, 'restart while queued', 'CORE-4: a projected card answered with [png, file], not yet admitted → restart → any reply core steers again carries the identical content; DSH then admits the original reply → the same outcome as the same flow without attachments (accepted there → accepted here)', async (t) => {
    const outcome = async (attachments) => {
      const w = await cardsWorld(t, admitter())
      const { source } = w.project([projectedCard(P.card, Q.single)])
      const reply = await w.send([cardOf(P.card, wire(Q.single.id, ['Stable']))], { admit: false, attachments })
      const before = new Set(w.agent.inbox.nextStep.map((m) => m.id))
      await w.restart()
      await turns()
      const again = w.agent.inbox.nextStep.filter((m) => !before.has(m.id))
      for (const m of again) assert.deepEqual(m.content, reply.content, 'a re-steered reply differs from the original')
      await w.admit(reply)
      return { onAnswer: source.calls.length, pending: w.pending(P.card), returned: w.returned(P.card).length }
    }
    const plain = await outcome(undefined)
    const attached = await outcome([PART.png, PART.file])
    t.diagnostic('without attachments: ' + json(plain) + '; with: ' + json(attached))
    assert.deepEqual(attached, plain, 'the attachments changed what a recovered reply does')
  })
}
