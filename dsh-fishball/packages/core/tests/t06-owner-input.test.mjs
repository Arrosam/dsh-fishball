/**
 * T06 R3 (carry truly usable attachments into the task), the owner-input half: fishball-core's ownerInputBlocks(session,
 * turn) (src/manager/owner-input.js, black box through its public export and the manager member) answers the owner's
 * last input of a turn with its durable image and file blocks exactly as DSH admitted them. In-process DSH over the
 * installed SDK (manager/question-fixture.mjs, the T04 world): only the model is scripted; the attachments are REAL,
 * saved or uploaded through DSH's own attachment store and file-upload service.
 *
 * Requirement facts restated:
 * - For a turn whose last owner input (a user/message of DSH's owner source {kind: 'user'}) holds text, image and file
 *   blocks, ownerInputBlocks answers exactly those blocks: same types, same order, same attachment ids, deep-equal, no
 *   receiptId. Variants: image only, file only, several images and files interleaved, a zero-byte file.
 * - A card-answer wake carrying attachments: the extracted blocks are [the answer summary text, ...the attachments], in
 *   order (T04's answer text; the composer's file receipts become durable file blocks, never a receiptId).
 *
 * Not covered here (a harness limit, reported): an IMAGE inside a card answer. The question world's model takes text
 * only, and core refuses an image answer to such a model (images-unsupported, CORE-2), so only files ride the card
 * answer below.
 *
 * Techniques: EP (block classes text / image / file / zero-byte file; owner prompt vs card-answer wake), BVA (one
 * attachment alone, a zero-byte file, six attachments interleaved), state transition (owner prompt → later owner prompt
 * in the next turn: each turn answers its own blocks).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { contextBlock, submission, accepted } from './asks/submission.mjs'
import { FOUR, HOST, LONG, answerText, arrived, fileCards, options, withWorld } from './manager/question-fixture.mjs'
import { loadCaller } from './manager/traced-receiver.mjs'
import { T06, assertDurable, emptyFilePart, filePart, imagePart, text } from './t06/data.mjs'

const F = Object.freeze({
  start: 'turn/start', llm: 'dsh-llm', storage: 'dsh-attachment-local', uploads: 'dsh-client-file-upload', commands: 'commands',
  owner: Object.freeze({ kind: HOST.user }), board: 'fishball-taskboard',
})
const turnStart = (session) => session.snapshotEvents().findLast(({ type }) => type === F.start)

/**
 * One question world with DSH's attachment store and upload service mounted; `run` gets the manager Agent, the core
 * member and module function, and helpers to save parts as durable blocks and to admit an owner prompt.
 */
function scenario(title, run) {
  test(title, options, (t) => withWorld(t, async ({ sdk, home, boot }) => {
    const { ownerInputBlocks } = await import('../src/manager/owner-input.js')
    const { createUserMessage } = await sdk.host(F.llm)
    await boot(async (world) => {
      const { manager: agent, ctx } = world
      // No command dispatcher in QuestionWorld; DSH's store and upload service themselves.
      ctx.provide(F.commands, { registerFileReceiptResolver: () => () => {} })
      await ctx.plugin((await sdk.host(F.storage)).default, { dshHome: home }).await()
      await ctx.plugin((await sdk.host(F.uploads)).default).await()
      // The manager member as a Fishball producer reaches it (the board's traced row, as T04 does).
      const { instance: { manager: member } } = await loadCaller(ctx, F.board)
      /** Parts (t06/data.mjs) → durable blocks through DSH's attachment store. */
      async function blocksOf(parts) {
        const out = []
        for (const part of parts) {
          if (part.type === T06.kind.text) { out.push(text(part.text)); continue }
          const data = new Uint8Array(Buffer.from(part.data, T06.encoding))
          const named = part.name === undefined ? {} : { name: part.name }
          out.push(part.type === T06.kind.image
            ? { type: T06.kind.image, attachment: await ctx.attachments.saveImage({ data, mediaType: part.mediaType, ...named }) }
            : { type: T06.kind.file, attachment: await ctx.attachments.saveFile({ data, ...named }) })
        }
        assertDurable(out, 'harness: DSH\'s refs')
        return out
      }
      /** Both readers of the same turn: the module export and the manager member answer `expected`. */
      async function expectOwner(label, session, turn, expected) {
        const direct = await ownerInputBlocks(session, turn)
        assert.deepEqual(direct, expected, label + ': ownerInputBlocks')
        assert.deepEqual(await member.ownerInputBlocks(session, turn), expected, label + ': manager.ownerInputBlocks')
        assert.deepEqual(direct.map((b) => b.attachment?.attachmentId ?? null), expected.map((b) => b.attachment?.attachmentId ?? null), label + ': attachment ids in order')
        assertDurable(direct, label)
      }
      /** One owner prompt of `content` steered into the manager; answers its turn/start event. */
      async function ownerTurn(content) {
        const before = turnStart(agent.session)?.seq ?? -1
        agent.steer(createUserMessage({ source: F.owner, content }))
        await agent.whenIdle()
        const start = turnStart(agent.session)
        assert.ok(start && start.seq > before, 'harness: the prompt started a new turn')
        return start
      }
      await run({ ...world, agent, ctx, home, blocksOf, expectOwner, ownerTurn })
    })
  }))
}

const IMG = Object.freeze({ a: imagePart('a.png', 1, 1), b: imagePart('b.png', 2, 1, [0xff, 0, 0, 0xff]), c: imagePart(undefined, 1, 2, [0, 0, 0xff, 0xff]) })
const FILE = Object.freeze({ a: filePart('repro.txt', 'fbtest-t06 repro\n'), b: filePart('expected.log', 'fbtest-t06 expected ✓'), zero: emptyFilePart('empty.txt') })
/** EP/BVA over the owner prompt's blocks. */
const OWNER_PROMPTS = Object.freeze([
  ['text + image + file', [text('fbtest-t06 see attached'), IMG.a, FILE.a]],
  ['image only', [IMG.b]],
  ['file only', [FILE.b]],
  ['images and files interleaved with text', [IMG.a, FILE.a, text('between'), IMG.c, FILE.b, IMG.b, FILE.zero]],
  ['a zero-byte file alone', [FILE.zero]],
  ['text + a zero-byte file', [text('  fbtest-t06 padded  '), FILE.zero]],
])

scenario('T06-R3 EP/BVA owner prompt: ' + OWNER_PROMPTS.map(([l]) => l).join(' / ') + ': each turn answers exactly its own blocks (types, order, attachment ids), no receiptId', async ({ agent, blocksOf, expectOwner, ownerTurn }) => {
  const turns = []
  for (const [label, parts] of OWNER_PROMPTS) {
    const content = await blocksOf(parts)
    const start = await ownerTurn(content)
    await expectOwner(label, agent.session, start.data.turn, content)
    turns.push([label, start.data.turn, content])
  }
  // ST: later turns never change what an earlier turn answers.
  for (const [label, turn, content] of turns) await expectOwner('again ' + label, agent.session, turn, content)
  assert.equal(new Set(turns.map(([, turn]) => turn)).size, turns.length, 'one turn per prompt')
})

scenario('T06-R3 EP copy: the same admitted blocks appended to another Session\'s owner turn are answered there too (durable refs are global)', async ({ agent, ctx, home, blocksOf, expectOwner, ownerTurn }) => {
  const content = await blocksOf([text('fbtest-t06 copied'), IMG.c, FILE.a, FILE.zero])
  const start = await ownerTurn(content)
  const message = agent.session.snapshotEvents(start.seq).find(({ type, data }) => type === HOST.userMessage && data.source?.kind === HOST.user)
  const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: home } })
  const begin = other.session.append(F.start, start.data)
  other.session.append(HOST.userMessage, structuredClone(message.data), { surfaceOp: 'append' })
  await expectOwner('another session', other.session, begin.data.turn, content)
})

scenario('T06-R3 EP card answer: a card-answer wake carrying three files (text, zero-byte, text) yields [answer summary text, ...the files as durable blocks] in order; no receiptId', async (world) => {
  const { ctx, agent, snapshot, post, closeDeck, expectOwner } = world
  const uploads = await Promise.all([FILE.a, FILE.zero, FILE.b].map(({ name, data }) => ctx.fileUploads.upload(agent, { name, data }, AbortSignal.timeout(HOST.callBudget))))
  const [{ cardId, questions }] = await fileCards(agent, [FOUR])
  const answer = { id: LONG.notes.id, selected: [], custom: 'fbtest-t06 answered with files' }
  const parts = uploads.map(({ receiptId }) => ({ type: T06.kind.file, receiptId }))
  const response = await post(submission(await snapshot(), [{ cardId, answers: [answer] }], parts))
  assert.deepEqual(await response.json(), { ...accepted, closed: false })
  await closeDeck({ sessionId: agent.session.id, deckId: (await snapshot()).deckId })
  await arrived(agent, 1)
  const start = turnStart(agent.session)
  const event = agent.session.snapshotEvents(start.seq).find(({ type, data }) => type === HOST.userMessage && data.source.kind === HOST.wake)
  assert.ok(event, 'harness: the answer arrived as a wake')
  assert.ok(decodeWakeSource(event.data).some(({ origin }) => origin === WAKE_ORIGIN.cardAnswer), 'harness: a card-answer item')
  const full = answerText(questions, { cardId, answers: [answer] })
  const summary = text(full.slice(contextBlock.text.length + HOST.summary.line.length))
  const files = uploads.map(({ file }) => ({ type: T06.kind.file, attachment: file }))
  assertDurable(files, 'harness: the uploads\' durable refs')
  assert.equal(files[1].attachment.bytes, 0, 'harness: the zero-byte upload')
  await expectOwner('card answer', agent.session, start.data.turn, [summary, ...files])
})
