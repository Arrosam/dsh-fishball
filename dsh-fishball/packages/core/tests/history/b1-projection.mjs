/**
 * HT-PRJ: projection.js (block B1), black box against docs/design/history-trim/ARCHITECTURE.md §2.1
 * (ArchiveTurn), §2.2 ("B1 builders": project, Blocks, Assistant entries), §3 (reply rules exported by
 * direct-reply.js) and the plan's "retention boundary" (README.md). The implementation is never read;
 * inputs are small synthetic DSH logs from b1-log.mjs (accepted by DSH's Session.create), handed to
 * project as the covered events after a prelude turn (turn 1: system head and one exchange).
 *
 * project(covered, origin) -> ArchiveTurn[]  ({user?: {blocks, source}, assistant: {blocks, sources, kind}[], time})
 *
 * Techniques: EP (user-message source kinds; send kinds: direct reply, nested program send, native
 * send, legacy call, legacy program start, retracted, failed, blank, replacement copy; reply-rule
 * exports), DT (direct-reply conditions: marker, cutover version and session, lastLegacyTurn, afterSeq),
 * BVA (verbatim whitespace / Markdown / multilingual / emoji blocks, image-only, text beside an image,
 * identical text twice, afterSeq and lastLegacyTurn edges), ST (steering, turn brackets, a split
 * turn, time of the first contributing event, SourceRefs through origin.seqMap).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { BRACKET, FIX, Log, originOf, plain, ref, text } from './b1-log.mjs'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')
const projectFn = async () => (await importBound(path.join(CORE, 'src', 'history', 'projection.js'))).project
const directReply = () => importBound(path.join(CORE, 'src', 'manager', 'direct-reply.js'))

/** Requirement-side values of these cases. */
const REQ = Object.freeze({
  kind: Object.freeze({ prose: 'prose', directReply: 'direct-reply', sent: 'sent', legacySent: 'legacy-sent' }),
  exports: Object.freeze({ object: Object.freeze(['DIRECT']), functions: Object.freeze(['ownerMessage', 'hasReply', 'deliveredMessage', 'turnReducer']) }),
  compactionId: 'cmp-1',
  prelude: Object.freeze({ ask: 'prelude ask', answer: 'prelude answer' }),
  ask: 'what changed today?',
  steer: 'also check the calendar',
  answer: 'Here is the summary.',
  working: 'working on it',
  sent: 'Your build is green.',
  legacy: 'Legacy hello from the old tool.',
  blank: '  \n\t ',
  event: 'connector event: worker finished',
  reasoning: 'private reasoning',
  besideImage: Object.freeze(['look at this', 'and this caption']),
  /** Byte-exact blocks: surrounding whitespace, Markdown, multilingual text, emoji with ZWJ. */
  verbatim: Object.freeze([
    '  leading and trailing spaces  \n',
    '**bold** _it_\n\n- item\n\n' + '\u0060\u0060\u0060js\ncode()\n\u0060\u0060\u0060\n',
    '多语言 — العربية — Ελληνικά — हिन्दी',
    'emoji 🐟🎉 👩‍💻 and a flag 🇳🇿',
  ]),
  readArgs: Object.freeze({ path: 'notes.md' }),
  carriedBase: 70,
  nextTurn: 1,
  otherSession: 'sess-other',
  futureVersion: 2,
  /** Question-card answers (§2.2 project bullet; asks/questions.js replyText shape). */
  card: Object.freeze({
    separator: '\n\n',
    prefix: 'Fishball question card answer: ',
    readable: 'Answered: 部署到哪里? → staging, 🐟\nSkipped: Notify the team?',
    answers: Object.freeze([Object.freeze({ id: 'q1', selected: Object.freeze(['staging']), custom: '🐟' }), Object.freeze({ id: 'q2', selected: Object.freeze([]) })]),
    cardIds: Object.freeze(['card-1', 'card-2']),
    badJson: '{"cards": [ {"cardId": "card-1"',
    notEnvelope: Object.freeze({ note: 'not an envelope' }),
  }),
})
const K = REQ.kind
const sendArgs = (message) => ({ [FIX.tool.argument]: message })
const meta = (message) => ({ [FIX.tool.meta]: message })

// ---------------------------------------------------------------- fixture steps (run inside a step)
/** A native message_user send: the requesting assistant (tool-call only), the call and its result. */
function nativeSend(b, message, result = { meta: meta(message) }) {
  b.say([b.callBlock(FIX.tool.send, sendArgs(message))])
  const call = b.call(FIX.tool.send, sendArgs(message))
  return { call: call.seq, result: b.result(call.callId, result) }
}
/** A nested message_user dispatch inside a program call. */
function programSend(b, message, options = { meta: meta(message) }) {
  b.say([b.callBlock(FIX.tool.program, REQ.readArgs)])
  const call = b.call(FIX.tool.program, REQ.readArgs)
  const dispatch = b.ptc(call.callId, FIX.tool.send, sendArgs(message), options)
  b.result(call.callId)
  return dispatch
}

/** One turn: an optional user message (content, source), then one step per function. */
function turn(b, user, ...steps) {
  const out = { start: b.turnStart() }
  if (user) out.user = b.user(user.content, user.source)
  out.steps = steps.map((fn) => { b.stepStart(); const r = fn(b); b.stepEnd(); return r })
  out.end = b.turnEnd()
  return out
}
const owner = (content = REQ.ask) => ({ content, source: FIX.source.owner })
const answer = (content = REQ.answer) => (b) => b.say(content)

// ---------------------------------------------------------------- expectations
const entry = (kind, seq, texts, origin) => ({ blocks: texts.map(text), sources: [refOf(seq, origin)], kind })
const refOf = (seq, origin) => origin?.seqMap?.seqs.find((s) => s.successorSeq === seq)?.source ?? ref(seq)
/** An ArchiveTurn: user [seq, texts] or null, entries, the seq whose time it carries. */
function archived(b, user, assistant, timeSeq = user?.[0], origin) {
  return { ...(user ? { user: { blocks: user[1].map(text), source: refOf(user[0], origin) } } : {}), assistant, time: b.timeOf(timeSeq) }
}

/** A log after the prelude turn; from is the first seq handed to project. */
function fresh() {
  const b = new Log()
  b.exchange(REQ.prelude.ask, REQ.prelude.answer)
  return { b, from: b.next }
}
async function check(b, from, expected, origin = originOf()) {
  const events = await b.valid()
  const out = (await projectFn())(events.slice(from), origin)
  assert.ok(Array.isArray(out), 'project did not return an array')
  assert.deepEqual(plain(out), plain(expected))
}

export function registerProjectionCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  // ============================================================== EP: user-message source kinds
  const notOwner = [
    ['owner via another principal', FIX.source.principal, REQ.ask],
    ['retry (empty)', FIX.source.retry, []],
    ['connector event', FIX.source.connector, REQ.event],
    ['injected notice', FIX.source.notice, REQ.event],
    ['mail', FIX.source.mail, REQ.event],
    ['reminder', FIX.source.reminder, REQ.event],
  ]
  t('HT-PRJ-EP-01', 'owner', 'a genuine owner message becomes the turn\'s user, with the answer as prose; time is the owner message\'s', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner(), answer())
    await check(b, from, [archived(b, [x.user, [REQ.ask]], [entry(K.prose, x.steps[0], [REQ.answer])])])
  })
  for (const [row, source, content] of notOwner) {
    t('HT-PRJ-EP-01', row, 'a ' + row + ' user message contributes nothing; the answer stands alone with its own time', async () => {
      const { b, from } = fresh()
      const x = turn(b, { content, source }, answer())
      await check(b, from, [archived(b, null, [entry(K.prose, x.steps[0], [REQ.answer])], x.steps[0])])
    })
  }
  t('HT-PRJ-EP-01', 'checkpoint', 'a compaction checkpoint (and its bracket) contributes nothing', async () => {
    const b = new Log()
    const prelude = b.exchange(REQ.prelude.ask, REQ.prelude.answer)
    const from = b.next
    const x = turn(b, null, (l) => { l.compaction(REQ.compactionId, BRACKET.completed, [prelude.user, prelude.reply]); return l.say(REQ.answer) })
    await check(b, from, [archived(b, null, [entry(K.prose, x.steps[0], [REQ.answer])], x.steps[0])])
  })
  t('HT-PRJ-EP-01', 'prelude only', 'the head turn alone (system message, no content) emits no ArchiveTurn', async () => {
    const b = new Log()
    turn(b, null, (l) => l.head())
    await check(b, 0, [])
  })

  // ============================================================== EP: send kinds
  /** [row, build(b) -> {x, entries}], each inside a log with a cutover before the row's turn unless legacy. */
  const sends = [
    ['native send', (b) => {
      b.cutover()
      let s
      const x = turn(b, owner(), (l) => { s = nativeSend(l, REQ.sent) }, answer())
      return { x, entries: [entry(K.sent, s.result, [REQ.sent]), entry(K.prose, x.steps[1], [REQ.answer])] }
    }],
    ['nested program send', (b) => {
      b.cutover()
      let s
      const x = turn(b, owner(), (l) => { s = programSend(l, REQ.sent) }, answer())
      return { x, entries: [entry(K.sent, s.done, [REQ.sent]), entry(K.prose, x.steps[1], [REQ.answer])] }
    }],
    ['direct reply', (b) => {
      b.cutover()
      const x = turn(b, owner(), answer())
      b.marker(x.steps[0])
      return { x, entries: [entry(K.directReply, x.steps[0], [REQ.answer])] }
    }],
    ['legacy call', (b) => {
      let s
      const x = turn(b, owner(), (l) => { s = nativeSend(l, REQ.legacy, {}) })
      b.cutover()
      return { x, entries: [entry(K.legacySent, s.call, [REQ.legacy])] }
    }],
    ['legacy program start', (b) => {
      let s
      const x = turn(b, owner(), (l) => { s = programSend(l, REQ.legacy, {}) })
      b.cutover()
      return { x, entries: [entry(K.legacySent, s.start, [REQ.legacy])] }
    }],
    ['retracted legacy call (UNKNOWN_TOOL)', (b) => {
      const x = turn(b, owner(), (l) => nativeSend(l, REQ.legacy, { isError: true, error: FIX.error.retracted }))
      b.cutover()
      return { x, entries: [] }
    }],
    ['legacy call without a cutover', (b) => ({ x: turn(b, owner(), (l) => nativeSend(l, REQ.legacy, {})), entries: [] })],
    ['post-cutover call without delivery metadata', (b) => {
      b.cutover()
      return { x: turn(b, owner(), (l) => nativeSend(l, REQ.legacy, {})), entries: [] }
    }],
    ['failed native send (isError)', (b) => {
      b.cutover()
      return { x: turn(b, owner(), (l) => nativeSend(l, REQ.sent, { isError: true, error: FIX.error.failed, meta: meta(REQ.sent) })), entries: [] }
    }],
    ['failed program send (isError)', (b) => {
      b.cutover()
      return { x: turn(b, owner(), (l) => programSend(l, REQ.sent, { isError: true, meta: meta(REQ.sent) })), entries: [] }
    }],
    ['blank delivered text', (b) => {
      b.cutover()
      return { x: turn(b, owner(), (l) => nativeSend(l, REQ.blank, { meta: meta(REQ.blank) })), entries: [] }
    }],
    ['replacement copy of a send', (b) => {
      b.cutover()
      let s
      const x = turn(b, owner(), (l) => { s = nativeSend(l, REQ.sent) }, (l) => { l.prune(s.result); return l.say(REQ.answer) })
      return { x, entries: [entry(K.sent, s.result, [REQ.sent]), entry(K.prose, x.steps[1], [REQ.answer])] }
    }],
    ['ordinary tool result', (b) => {
      b.cutover()
      const x = turn(b, owner(), (l) => {
        l.say([l.callBlock(FIX.tool.other, REQ.readArgs)])
        l.result(l.call(FIX.tool.other, REQ.readArgs).callId, { content: REQ.sent })
      })
      return { x, entries: [] }
    }],
  ]
  for (const [row, build] of sends) {
    t('HT-PRJ-EP-02', row, row + ' projects by the reply rules (sent, direct-reply, legacy-sent or nothing)', async () => {
      const { b, from } = fresh()
      const { x, entries } = build(b)
      await check(b, from, [archived(b, [x.user, [REQ.ask]], entries)])
    })
  }

  // ============================================================== DT: direct-reply conditions
  /** [row, cutover patch (from the cutover's own seq; undefined = no cutover), marker turn offset (undefined = no marker), kind] */
  const ANSWER_AFTER_CUTOVER = 4 // cutover, turn/start, user, step/start, assistant
  const replies = [
    ['valid', () => ({}), 0, K.directReply],
    ['no marker', () => ({}), undefined, K.prose],
    ['marker of another turn', () => ({}), REQ.nextTurn, K.prose],
    ['no cutover', undefined, 0, K.prose],
    ['cutover of another session', () => ({ sessionId: REQ.otherSession }), 0, K.prose],
    ['cutover version 2', () => ({ version: REQ.futureVersion }), 0, K.prose],
    ['turn = lastLegacyTurn', (b) => ({ lastLegacyTurn: b.turn + 1 }), 0, K.prose],
    ['turn = lastLegacyTurn + 1', (b) => ({ lastLegacyTurn: b.turn }), 0, K.directReply],
    ['seq = afterSeq', (b) => ({ afterSeq: b.next + ANSWER_AFTER_CUTOVER }), 0, K.prose],
    ['seq = afterSeq + 1', (b) => ({ afterSeq: b.next + ANSWER_AFTER_CUTOVER - 1 }), 0, K.directReply],
  ]
  for (const [row, patch, markerTurn, kind] of replies) {
    t('HT-PRJ-DT-01', row, 'direct-reply rule, ' + row + ': the assistant message is ' + kind, async () => {
      const { b, from } = fresh()
      if (patch) b.cutover(patch(b))
      const x = turn(b, owner(), answer())
      assert.equal(x.steps[0], from + (patch ? ANSWER_AFTER_CUTOVER : ANSWER_AFTER_CUTOVER - 1), 'fixture layout')
      if (markerTurn !== undefined) b.marker(x.steps[0], b.turn + markerTurn)
      await check(b, from, [archived(b, [x.user, [REQ.ask]], [entry(kind, x.steps[0], [REQ.answer])])])
    })
  }

  // ============================================================== BVA: blocks
  t('HT-PRJ-BVA-01', 'verbatim', 'whitespace, Markdown, multilingual and emoji blocks stay separate and byte-equal (user and assistant)', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner(REQ.verbatim.map(text)), answer([...REQ.verbatim].reverse().map(text)))
    await check(b, from, [archived(b, [x.user, REQ.verbatim], [entry(K.prose, x.steps[0], [...REQ.verbatim].reverse())])])
  })
  t('HT-PRJ-BVA-02', 'image only', 'an image-only owner message and a reasoning-only answer: no ArchiveTurn', async () => {
    const { b, from } = fresh()
    turn(b, owner([FIX.image]), answer([{ type: 'reasoning', text: REQ.reasoning }]))
    await check(b, from, [])
  })
  t('HT-PRJ-BVA-02', 'image only with answer', 'an image-only owner message gives no user; the answer stands with its own time', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner([FIX.image]), answer())
    await check(b, from, [archived(b, null, [entry(K.prose, x.steps[0], [REQ.answer])], x.steps[0])])
  })
  t('HT-PRJ-BVA-03', 'text beside image', 'text blocks around an image survive in order; the image is dropped', async () => {
    const { b, from } = fresh()
    const [before, after] = REQ.besideImage
    const x = turn(b, owner([text(before), FIX.image, text(after)]), answer())
    await check(b, from, [archived(b, [x.user, REQ.besideImage], [entry(K.prose, x.steps[0], [REQ.answer])])])
  })
  t('HT-PRJ-BVA-03', 'reasoning and tool calls', 'reasoning and tool-call blocks are dropped from assistant prose', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner(), (l) => l.say([{ type: 'reasoning', text: REQ.reasoning }, text(REQ.working), l.callBlock(FIX.tool.other, REQ.readArgs)]))
    await check(b, from, [archived(b, [x.user, [REQ.ask]], [entry(K.prose, x.steps[0], [REQ.working])])])
  })
  t('HT-PRJ-BVA-04', 'identical turns', 'the same owner text and answer twice are kept twice (identity, not text)', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner(), answer())
    const y = turn(b, owner(), answer())
    await check(b, from, [x, y].map((z) => archived(b, [z.user, [REQ.ask]], [entry(K.prose, z.steps[0], [REQ.answer])])))
  })
  t('HT-PRJ-BVA-04', 'identical sends', 'two sends of the same text are two sent entries', async () => {
    const { b, from } = fresh()
    b.cutover()
    const sent = []
    const x = turn(b, owner(), (l) => { sent.push(nativeSend(l, REQ.sent).result) }, (l) => { sent.push(nativeSend(l, REQ.sent).result) })
    await check(b, from, [archived(b, [x.user, [REQ.ask]], sent.map((seq) => entry(K.sent, seq, [REQ.sent])))])
  })

  // ============================================================== ST: turn structure
  t('HT-PRJ-ST-01', 'steering', 'a second owner message after assistant entries opens a new ArchiveTurn with its own time', async () => {
    const { b, from } = fresh()
    let steer
    const x = turn(b, owner(), answer(REQ.working), (l) => { steer = l.user(REQ.steer); return l.say(REQ.answer) })
    await check(b, from, [
      archived(b, [x.user, [REQ.ask]], [entry(K.prose, x.steps[0], [REQ.working])]),
      archived(b, [steer, [REQ.steer]], [entry(K.prose, x.steps[1], [REQ.answer])]),
    ])
  })
  t('HT-PRJ-ST-01', 'two owner messages', 'two owner messages in a row: the first keeps an empty assistant list, the second gets the answer', async () => {
    const { b, from } = fresh()
    let second
    const x = turn(b, owner(), (l) => { second = l.user(REQ.steer); return l.say(REQ.answer) })
    await check(b, from, [
      archived(b, [x.user, [REQ.ask]], []),
      archived(b, [second, [REQ.steer]], [entry(K.prose, x.steps[0], [REQ.answer])]),
    ])
  })
  t('HT-PRJ-ST-02', 'entries in seq order', 'prose, a send and the final prose of one turn keep seq order', async () => {
    const { b, from } = fresh()
    b.cutover()
    let s
    const x = turn(b, owner(), (l) => {
      const said = l.say([text(REQ.working), l.callBlock(FIX.tool.send, sendArgs(REQ.sent))])
      const call = l.call(FIX.tool.send, sendArgs(REQ.sent))
      s = { said, result: l.result(call.callId, { meta: meta(REQ.sent) }) }
    }, answer())
    await check(b, from, [archived(b, [x.user, [REQ.ask]], [
      entry(K.prose, s.said, [REQ.working]), entry(K.sent, s.result, [REQ.sent]), entry(K.prose, x.steps[1], [REQ.answer]),
    ])])
  })
  t('HT-PRJ-ST-03', 'turn brackets', 'turn/end closes an ArchiveTurn: two turns without owner messages stay two', async () => {
    const { b, from } = fresh()
    const x = turn(b, { content: REQ.event, source: FIX.source.connector }, answer())
    const y = turn(b, { content: REQ.event, source: FIX.source.reminder }, answer())
    await check(b, from, [x, y].map((z) => archived(b, null, [entry(K.prose, z.steps[0], [REQ.answer])], z.steps[0])))
  })
  // One outside event only: whether later outside events join that ArchiveTurn is not specified.
  t('HT-PRJ-ST-03', 'outside a turn', 'an owner message without its turn/start opens its own ArchiveTurn; the next bracketed turn is separate', async () => {
    const { b } = fresh()
    const x = turn(b, owner())
    const y = turn(b, owner(), answer())
    await check(b, x.user, [archived(b, [x.user, [REQ.ask]], []), archived(b, [y.user, [REQ.ask]], [entry(K.prose, y.steps[0], [REQ.answer])])])
  })
  t('HT-PRJ-ST-04', 'split turn', 'a split turn (its turn brackets and owner message only, as coverage gives it) keeps the owner message', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner(), answer())
    const events = await b.valid()
    const covered = [x.start, x.user, x.end].map((seq) => events[seq])
    assert.ok(from <= x.start)
    assert.deepEqual(plain((await projectFn())(covered, originOf())), plain([archived(b, [x.user, [REQ.ask]], [])]))
  })
  t('HT-PRJ-ST-05', 'seqMap', 'carried events keep their original SourceRef (origin.seqMap); others use origin.sessionId', async () => {
    const { b, from } = fresh()
    const x = turn(b, owner(), answer(), answer(REQ.working))
    const origin = originOf([[x.user, ref(REQ.carriedBase, FIX.carriedFrom)], [x.steps[0], ref(REQ.carriedBase + 1, FIX.carriedFrom)]])
    await check(b, from, [archived(b, [x.user, [REQ.ask]], [entry(K.prose, x.steps[0], [REQ.answer], origin), entry(K.prose, x.steps[1], [REQ.working], origin)], x.user, origin)], origin)
  })

  t('HT-PRJ-ST-03', 'two events outside a turn', 'each content event outside an open turn opens its own ArchiveTurn', async () => {
    const { b } = fresh()
    const x = turn(b, owner(), answer())
    await check(b, x.user, [archived(b, [x.user, [REQ.ask]], []), archived(b, null, [entry(K.prose, x.steps[0], [REQ.answer])], x.steps[0])])
  })

  // ============================================================== EP/BVA: question-card answers
  const C = REQ.card
  const envelope = (value) => C.separator + C.prefix + (typeof value === 'string' ? value : JSON.stringify(value))
  const multi = { cards: C.cardIds.map((cardId) => ({ cardId, answers: C.answers })) }
  const single = { cardId: C.cardIds[0], answers: C.answers }
  /** [row, user content blocks, source, kept user texts (null = no user)] */
  const cards = [
    ['multi-card envelope', [C.readable + envelope(multi)], FIX.source.owner, [C.readable]],
    ['older one-card envelope', [C.readable + envelope(single)], FIX.source.owner, [C.readable]],
    ['suffix with bad JSON', [C.readable + envelope(C.badJson)], FIX.source.owner, [C.readable + envelope(C.badJson)]],
    ['suffix JSON that is not an envelope', [C.readable + envelope(C.notEnvelope)], FIX.source.owner, [C.readable + envelope(C.notEnvelope)]],
    ['prefix without the blank-line separator', [C.readable + '\n' + C.prefix + JSON.stringify(multi)], FIX.source.owner, [C.readable + '\n' + C.prefix + JSON.stringify(multi)]],
    ['envelope-only block beside readable text', [C.readable, envelope(multi)], FIX.source.owner, [C.readable]],
    ['envelope-only message', [envelope(multi)], FIX.source.owner, null],
    ['only the last envelope counts (both valid)', [C.readable + envelope(single) + envelope(multi)], FIX.source.owner, [C.readable + envelope(single)]],
    ['only the last envelope counts (last invalid)', [C.readable + envelope(multi) + envelope(C.badJson)], FIX.source.owner, [C.readable + envelope(multi) + envelope(C.badJson)]],
    ['non-owner message with an envelope', [C.readable + envelope(multi)], FIX.source.connector, null],
  ]
  for (const [row, texts, source, kept] of cards) {
    t('HT-PRJ-EP-05', row, 'card answer, ' + row + ': user keeps ' + (kept ? JSON.stringify(kept) : 'nothing'), async () => {
      const { b, from } = fresh()
      const x = turn(b, { content: texts.map(text), source }, answer())
      const reply = [entry(K.prose, x.steps[0], [REQ.answer])]
      await check(b, from, [kept ? archived(b, [x.user, kept], reply) : archived(b, null, reply, x.steps[0])])
    })
  }

  // ============================================================== EP: direct-reply.js exports (smoke)
  t('HT-PRJ-EP-03', 'exports', 'direct-reply.js exports DIRECT (object) and ownerMessage, hasReply, deliveredMessage, turnReducer (functions)', async () => {
    const mod = await directReply()
    for (const name of REQ.exports.object) assert.equal(typeof mod[name], 'object', name)
    for (const name of REQ.exports.functions) assert.equal(typeof mod[name], 'function', name)
  })
  for (const [row, source, content, genuine] of [
    ['owner', FIX.source.owner, REQ.ask, true], ['owner, empty content', FIX.source.owner, [], false],
    ...notOwner.map(([r, s, c]) => [r, s, c, false]),
  ]) {
    t('HT-PRJ-EP-04', row, 'ownerMessage(' + row + ' message) is ' + (genuine ? 'truthy' : 'falsy'), async () => {
      const { ownerMessage } = await directReply()
      const b = new Log()
      const seq = b.user(content, source)
      assert.equal(Boolean(ownerMessage(b.events[seq].data)), genuine)
    })
  }
}
