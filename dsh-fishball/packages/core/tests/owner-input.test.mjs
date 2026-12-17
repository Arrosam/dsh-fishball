import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WAKE_ORIGIN, WAKE_SOURCE, decodeWakeSource } from 'fishball-shared/wake-source'
import { accepted, contextBlock, submission } from './asks/submission.mjs'
import {
  FOUR, HOST, LONG, NON_OWNER, answerText, arrived, expectPending, fileCards, options, withWorld,
} from './manager/question-fixture.mjs'
import { loadCaller } from './manager/traced-receiver.mjs'

// T04: only the model is scripted. Check the admitted Session records, not the proposed inbox or model history.
const F = Object.freeze({
  start: 'turn/start', end: 'turn/end', append: 'append', replace: 'replace', completed: 'completed',
  text: 'text', file: 'file', board: 'fishball-taskboard', llm: 'dsh-llm',
  storage: 'dsh-attachment-local', uploads: 'dsh-client-file-upload', commands: 'commands', encoding: 'base64',
  files: ['reproduction.txt', 'expected.txt'],
  long: '请逐项核对附件和看板，记录每个步骤，并说明核验结果。'.repeat(100), short: '好',
  copy: '任务 A：发布检查\n问：批准吗？\n答：暂缓', answerId: 'task-a-answer',
  typed: '  任务 A：发布检查\n问：批准吗？\n答：继续  ', answer: '核对附件。\n保留尾标 🚀',
  before: 'board:before', after: 'board:after', foreign: 'other-session',
  owner: { kind: HOST.user }, schedule: { kind: WAKE_SOURCE.legacy.schedule },
  notice: { kind: WAKE_SOURCE.legacy.notice, form: WAKE_SOURCE.legacy.noticeForm, pluginId: 'fishball-heartbeat' },
})
const text = (value) => ({ type: F.text, text: value })
const prompt = (value, source = F.owner) => ({ source, content: [text(value)] })
const previous = prompt(F.long)
const short = prompt(F.short)
const typed = { source: F.owner, content: [contextBlock, text(F.typed), text(F.long)] }
const turnStart = (session) => session.snapshotEvents().findLast(({ type }) => type === F.start)

function scenario(title, run) {
  test(title, options, (t) => withWorld(t, async ({ sdk, home, boot }) => {
    // The question fixture binds Fishball's DSH imports to the runner's isolated SDK.
    const { ownerInputBlocks, TASK_ANSWER_COPY } = await import('../src/manager/owner-input.js')
    const { createUserMessage } = await sdk.host(F.llm)
    const copy = prompt(F.copy, { ...TASK_ANSWER_COPY, answerId: F.answerId })
    await boot(async (world) => {
      const { manager: agent, ctx } = world
      const { session } = agent
      const { instance: { manager, boardQueue } } = await loadCaller(ctx, F.board)
      // Board members are ineligible for a drain until the producer supplies a live view.
      boardQueue.setSource({
        isCurrent: ({ source }) => source === F.board, isObsolete: () => false,
        present: ({ summary }) => [text(summary)], settle: async () => {},
      })
      async function check(label, start, expected, selected = null, target = session) {
        const { turn } = start.data
        assert.deepEqual(await ownerInputBlocks(target, turn), expected, label)
        assert.deepEqual(await manager.ownerInputBlocks(target, turn), expected, label)
        const log = target.snapshotEvents(start.seq)
        const end = log.find(({ type }) => type === F.end)
        const inputs = log.filter(({ type, seq }) => type === HOST.userMessage && (!end || seq < end.seq))
          .map(({ seq, data, surfaceOp }) => ({
            seq, kind: data.source.kind, principal: data.source.principal?.kind, blocks: [0, data.content.length],
            op: surfaceOp === F.append ? undefined : surfaceOp.op,
            items: data.source.items?.map(({ seq, source, origin, blocks }) => ({ seq, source, origin, blocks })),
          }))
        t.diagnostic('T04 ' + JSON.stringify({ label, turn, start: start.seq, end: end?.seq, inputs, selected }))
      }
      // inject queues without starting the loop; steer wakes once, claiming all inputs in order.
      async function admit(label, inputs, chosen) {
        const messages = inputs.map((input) => createUserMessage(input))
        for (const message of messages.slice(0, -1)) agent.inject(message)
        agent.steer(messages.at(-1))
        await agent.whenIdle()
        const start = turnStart(session)
        const events = session.snapshotEvents(start.seq).filter(({ type, data }) =>
          type === HOST.userMessage && messages.some(({ id }) => id === data.id))
        assert.deepEqual(events.map(({ data }) => data), messages, label)
        const selected = chosen && { seq: events[inputs.indexOf(chosen)].seq, blocks: [0, chosen.content.length] }
        await check(label, start, chosen?.content ?? [], selected)
        return { start, selected }
      }
      await run({ ...world, sdk, home, session, board: manager, copy, createUserMessage, check, admit })
    })
  }))
}

scenario('T04-1: the one-character reply wins over a long explanation and a later notification', async ({ admit }) => {
  await admit('long → 好 → notice', [previous, short, prompt(F.after, F.notice)], short)
})

scenario('T04-3: only source distinguishes a typed message from task Q&A', async ({ copy, admit }) => {
  await admit('copy first', [copy, typed], typed)
  await admit('copy last', [typed, copy], typed)
  const identical = prompt(F.copy)
  await admit('copy text typed verbatim', [identical, prompt(F.short, NON_OWNER)], identical)
})

scenario('T04-4: previous owner input never fills a copy, schedule, channel or empty turn', async ({
  admit, copy, session, check, manager, createUserMessage,
}) => {
  for (const input of [copy, prompt(F.short, F.schedule), prompt(F.short, NON_OWNER)]) {
    await admit('previous owner', [previous], previous)
    await admit(input.source.kind + ' only', [input])
  }
  const prior = await admit('before empty turn', [short], short)
  // A next-step proposal is not a user/message, even when it has an owner source.
  manager.inject(createUserMessage(typed))
  const start = session.append(F.start, { turn: prior.start.data.turn + 1 })
  await check('open, inbox only', start, [])
  session.append(F.end, { turn: start.data.turn, reason: { kind: F.completed } })
  await check('closed, no messages', start, [])
  await check('prior turn by number', prior.start, short.content, prior.selected)
})

scenario('T04-1: open turns accept appends, not replacement text or messages after turn/end', async ({
  session, createUserMessage, check,
}) => {
  const start = session.append(F.start, { turn: 1 })
  const append = (input) => session.append(HOST.userMessage, createUserMessage(input), { surfaceOp: F.append })
  const { seq } = append(short)
  const selected = { seq, blocks: [0, short.content.length] }
  await check('first append', start, short.content, selected)
  session.append(HOST.userMessage, createUserMessage(previous), {
    surfaceOp: { op: F.replace, startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq],
  })
  session.append(F.end, { turn: start.data.turn, reason: { kind: F.completed } })
  const outside = append(typed)
  await check('replacement and post-turn excluded: #' + outside.seq, start, short.content, selected)
})

async function uploadFiles({ sdk, home, ctx, manager }) {
  // No command dispatcher in QuestionWorld. Both file intake and durable prompt admission use DSH itself.
  ctx.provide(F.commands, { registerFileReceiptResolver: () => () => {} })
  await ctx.plugin((await sdk.host(F.storage)).default, { dshHome: home }).await()
  await ctx.plugin((await sdk.host(F.uploads)).default).await()
  return Promise.all(F.files.map((name) => ctx.fileUploads.upload(manager, {
    name, data: Buffer.from(name).toString(F.encoding),
  }, AbortSignal.timeout(HOST.callBudget))))
}

const custom = { id: LONG.notes.id, selected: [], custom: F.answer }
const boardFact = (key) => ({ source: F.board, key, wake: false, summary: key })
const isAnswer = ({ origin }) => origin === WAKE_ORIGIN.cardAnswer

async function cardWake(world, sends) {
  const { manager, session, board, snapshot, closeDeck, post, check } = world
  const files = await uploadFiles(world)
  const [{ cardId, questions }] = await fileCards(manager, [FOUR])
  expectPending(await snapshot(), session.id, [{ cardId, questions }])
  await board.enqueueWake(boardFact(F.before))
  // Leave a sibling pending, so we can put a fact on BOTH sides of the last send before closing.
  const parts = files.map(({ receiptId }) => ({ type: F.file, receiptId }))
  const latest = sends.at(-1)
  for (const answers of sends) {
    const body = submission(await snapshot(), [{ cardId, answers }], answers === latest ? parts : undefined)
    const response = await post(body)
    assert.deepEqual(await response.json(), { ...accepted, closed: false })
  }
  await board.enqueueWake(boardFact(F.after))
  await closeDeck({ sessionId: session.id, deckId: (await snapshot()).deckId })
  await arrived(manager, 1)
  const start = turnStart(session)
  const event = session.snapshotEvents(start.seq).find(({ type, data }) => type === HOST.userMessage && data.source.kind === HOST.wake)
  const items = decodeWakeSource(event.data)
  const answers = sends.flat()
  assert.deepEqual(items.map(({ origin }) => origin), [
    WAKE_ORIGIN.board, ...answers.map(() => WAKE_ORIGIN.cardAnswer), WAKE_ORIGIN.board, WAKE_ORIGIN.deckClose,
  ])
  const { content } = event.data
  assert.deepEqual(content.slice(...items[0].blocks), [contextBlock, text(F.before)])
  assert.deepEqual(content.slice(...items.at(-2).blocks), [contextBlock, text(F.after)])
  assert.equal(items.at(-1).blocks, undefined)
  const expected = []
  const ranges = []
  const attachments = files.map(({ file }) => ({ type: F.file, attachment: file }))
  for (const [index, item] of items.filter(isAnswer).entries()) {
    const answer = answers[index]
    const full = answerText(questions, { cardId, answers: [answer] })
    const blocks = [text(full.slice(contextBlock.text.length + HOST.summary.line.length))]
    if (answer === latest.at(-1)) blocks.push(...attachments)
    assert.equal(item.ref.sessionId, session.id)
    assert.deepEqual(content.slice(...item.blocks), [contextBlock, ...blocks])
    if (latest.includes(answer)) {
      expected.push(...blocks)
      ranges.push([item.blocks[0] + 1, item.blocks[1]])
    }
  }
  await check('card sends: ' + sends.length, start, expected, { seq: event.seq, ranges })
  return event.data
}

scenario('T04-2: main card POST between two board facts retains answer text and admitted files only', async (world) => {
  const original = await cardWake(world, [[custom]])
  const { admit, check, ctx, home, session } = world
  // Keep even the message id and integrity metadata unchanged: only the receiving session differs.
  const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: home } })
  assert.notEqual(other.session.id, session.id)
  // Replay directly on the native log: steering through another agent may drop the input before admission.
  const start = other.session.append(F.start, turnStart(session).data)
  const replay = other.session.append(HOST.userMessage, original, { surfaceOp: F.append })
  other.session.append(F.end, { turn: start.data.turn, reason: { kind: F.completed } })
  assert.deepEqual(replay.data, original)
  await check('intact wake in another session', start, [], null, other.session)

  const { content, source } = original
  // Perturb one fact of the real admission per control. Invalid candidates cannot displace earlier owner text.
  const edits = [
    ['wrong version', (wake) => { wake.source.version++ }],
    ['foreign issuer', (_, item) => { item.ref.sessionId = F.foreign }],
    ['invalid start', (_, item) => { item.blocks[0] = -1 }],
    ['missing last file', (_, item) => { item.blocks[1]-- }],
    ['extra board block', (_, item) => { item.blocks[1]++ }],
    ['edited text', (wake, item) => { wake.content[item.blocks[0] + 1].text += F.short }],
    ['reversed files', (wake, item) => {
      const end = item.blocks[1]
      wake.content.splice(end - F.files.length, F.files.length, ...wake.content.slice(end - F.files.length, end).reverse())
    }],
  ]
  for (const [label, edit] of edits) {
    const wake = structuredClone({ content, source })
    edit(wake, wake.source.items.find(isAnswer))
    await admit(label, [short, wake], short)
  }
})

scenario('T04-2: two answers from the last POST survive together; the previous POST is excluded', async (world) => {
  const [first, second] = FOUR.answers
  await cardWake(world, [[first], [second, custom]])
})
