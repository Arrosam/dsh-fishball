/**
 * One owner answering cards the way the page does: the ask deck's own model (client.asks-model.js) reads the real page
 * frame and builds each POST body, which goes unmodified to the REAL answer route over the real core main row and the real
 * Task Board (ps1-world.mjs). DSH's real upload service (dsh-client-file-upload) and attachment store
 * (dsh-attachment-local) hold the composer's files. Harness only; the rows are card-answer-route.test.mjs and
 * card-answer-files.test.mjs.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { P4, callTool, json, pageFrame, readLog, waitFor, waitIdle } from './p4-world.mjs'
import { uiModel, withPs1World } from './ps1-world.mjs'

export const ANSWER = Object.freeze({
  status: Object.freeze({ ok: 200, badRequest: 400, conflict: 409 }),
  accepted: Object.freeze({ ok: true, queued: true, closed: true }),
  envelope: 'Fishball question card answer: ',
  upload: Object.freeze({ store: 'dsh-attachment-local', service: 'dsh-client-file-upload', budgetMs: 5_000, encoding: 'base64' }),
  block: Object.freeze({ text: 'text', file: 'file', image: 'image' }),
  /** The approval reader's own image directory (approvalReader): never core's. */
  readerImages: 'fbtest-approval-reader',
})

/** Every function and getter of `target` (its prototype chain included) answered by `source`, over what `target` has. */
function delegate(target, source) {
  for (let proto = source; proto !== null && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (name === 'constructor') continue
      const own = descriptor.get === undefined && typeof descriptor.value === 'function'
      Object.defineProperty(target, name, { configurable: true, get: () => (own ? source[name].bind(source) : source[name]) })
    }
  }
}
/** DSH's real attachment store behind the P4 host's stand-in, and DSH's real upload service over it. */
async function mountUploads(raw) {
  const { ctx, sdk, home } = raw
  const storeCtx = new sdk.Context()
  await storeCtx.plugin((await sdk.host(ANSWER.upload.store)).default, { dshHome: home }).await()
  delegate(ctx.get('attachments'), storeCtx.get('attachments'))
  ctx.provide('commands', { registerFileReceiptResolver: () => () => {} })
  await ctx.plugin((await sdk.host(ANSWER.upload.service)).default).await()
  return () => storeCtx.fiber.dispose()
}

/** The card answers delivered into `sessionId`'s log for `cardId`: {answers, blocks}, `blocks` what follows the text. */
async function deliveredTo(raw, sessionId, cardId) {
  const out = { answers: [], blocks: [] }
  for (const { type, data } of await readLog(raw, sessionId)) {
    if (type !== 'user/message' || data?.source?.kind !== 'fishball-wake') continue
    for (const item of decodeWakeSource(data).filter(({ origin }) => origin === WAKE_ORIGIN.cardAnswer)) {
      const blocks = data.content.slice(...item.blocks)
      const text = blocks.filter((block) => block.type === ANSWER.block.text).map((block) => block.text).join('\n')
      const cards = JSON.parse(text.slice(text.lastIndexOf(ANSWER.envelope) + ANSWER.envelope.length)).cards.filter((card) => card.cardId === cardId)
      if (cards.length === 0) continue
      out.answers.push(...cards.flatMap(({ answers }) => answers))
      out.blocks.push(...blocks.filter((block) => block.type !== ANSWER.block.text))
    }
  }
  return out
}

/**
 * What the owner does in DSH's composer with the deck's `entry` expanded: `clicks` (option labels, in turn), then `typed`
 * after what the clicks put there. Answers the composer's `text` and the deck's `chosen`.
 */
export function composed(entry, { clicks = [], typed = '' } = {}) {
  const m = uiModel()
  let text = ''
  let chosen
  for (const label of clicks) {
    const index = entry.question.options.findIndex((option) => option.label === label)
    const picked = m.pickChoice(entry.question, text, index, chosen, entry.kind)
    text = picked.text ?? (picked.unmark ? m.plainOf(text) : text + picked.mark)
    chosen = picked
  }
  // A label pick leaves an editable list: more text joins it as one more item; beside the mark it is simply the note.
  const joined = typed !== '' && chosen !== undefined && typeof chosen.text === 'string' ? ', ' + typed : typed
  return { text: text + joined, chosen }
}
/** What the deck sends for a composed draft: `{held}` when it holds the send back (it posts nothing), else `{wire}`. */
export function sendOf(entry, gesture) {
  const m = uiModel()
  const { text, chosen } = composed(entry, gesture)
  const held = m.heldOf(entry.question, text, chosen, entry.kind)
  return held === null ? { wire: m.wireAnswerOf(entry.question, text, chosen, entry.kind) } : { held }
}

/** The world of one test: `w` (ps1-world) with task Sessions, uploads, and the owner's steps. */
export function withAnswerWorld(t, scenario) {
  return withPs1World(t, { taskSessions: true }, async (w) => {
    const { raw } = w
    const closeUploads = await mountUploads(raw)
    const { QUESTION_CARD } = await import('../../src/asks/constants.js')
    /** The running core's open table of card records. */
    const cardTable = () => raw.ctx.get('storage').domain.get(QUESTION_CARD.domain).table(QUESTION_CARD.table)
    const agentOf = (sessionId) => raw.ctx.agents.get(sessionId)
    const world = Object.assign(w, {
      agentOf,
      /** ask_user by `issuer` ({sessionId, taskId?}); answers the cardId. */
      async ask(issuer, questions) {
        const agent = agentOf(issuer.sessionId)
        await waitIdle(agent, 'the asker idle')
        const out = await callTool(agent, 'ask_user', { ...(issuer.taskId === undefined ? {} : { taskId: issuer.taskId }), questions })
        assert.equal(out.isError, false, 'harness: ask_user: ' + out.text)
        return out.value.cardId
      },
      /** Takes back what is still open of a card, so a later row's round is complete with its own card. */
      async retire(issuer, cardId) {
        await callTool(agentOf(issuer.sessionId), 'ask_user_withdraw', { ...(issuer.taskId === undefined ? {} : { taskId: issuer.taskId }), cardId })
      },
      /** The deck entries of `cardId` as the conversation `viewer` draws them. */
      async entries(cardId, viewer = w.mainId) {
        return uiModel().entriesOf(await pageFrame(raw), viewer).filter((entry) => entry.card.cardId === cardId)
      },
      async entry(cardId, viewer) {
        const [entry] = await world.entries(cardId, viewer)
        assert.ok(entry, 'harness: the deck of ' + viewer + ' shows the card')
        return entry
      },
      post: (body) => raw.http('POST', P4.answerRoute, { body }),
      pending: async (cardId) => (await world.entries(cardId)).map(({ question }) => question.id),
      delivered: (sessionId, cardId) => deliveredTo(raw, sessionId, cardId),
      /** Waits until `count` answers of the card reached `sessionId`, the card recorded them and the turn ended; answers them. */
      async arrived(sessionId, cardId, count = 1) {
        const got = await waitFor(async () => { const out = await deliveredTo(raw, sessionId, cardId); return out.answers.length >= count && out }, { label: 'the answer delivered to ' + sessionId })
        await waitFor(() => cardTable().get(cardId)?.answeredIds?.length >= count, { label: 'the card records its answers' })
        await waitIdle(agentOf(sessionId), 'the issuer idle after its answer')
        return got
      },
      /** DSH's composer of `sessionId` uploads one file; answers {part (its wire part), block (its durable block)}. */
      async upload(sessionId, name, text = name) {
        const { receiptId, file } = await raw.ctx.fileUploads.upload(agentOf(sessionId), { name, data: Buffer.from(text).toString(ANSWER.upload.encoding) }, AbortSignal.timeout(ANSWER.upload.budgetMs))
        return { part: { type: ANSWER.block.file, receiptId }, block: { type: ANSWER.block.file, attachment: file } }
      },
      approvals: await approvalReader(w, cardTable),
    })
    try { return await scenario(world) } finally { await closeUploads() }
  })
}

/**
 * The cards' own useApproval over the records the running core stored: a second reader of the same open table with the
 * same bindings (the main row does not expose its own; the bridge that calls it needs a connected DSH target).
 * `(issuer, cardId, questionId, request)` asks as the issuer's own caller would.
 */
async function approvalReader(w, cardTable) {
  const { createQuestionCards } = await import('../../src/asks/questions.js')
  const { raw } = w
  return async (issuer, cardId, questionId, request) => {
    const reader = createQuestionCards({
      table: cardTable(), ownsSession: (id) => id === w.mainId, managerSessionId: () => w.mainId, resolveAgent: async () => undefined,
      taskOf: (id) => (id === issuer.sessionId ? issuer.taskId ?? null : null), imageDirectory: path.join(raw.home, ANSWER.readerImages),
    })
    try {
      return await reader.useApproval({ cardId, questionId }, request, false, issuer.taskId === undefined ? undefined
        : { task: { taskId: issuer.taskId }, taskSessionId: issuer.sessionId, workerSessionId: request.sessionId })
    } finally { await reader.close() }
  }
}
export { json }
