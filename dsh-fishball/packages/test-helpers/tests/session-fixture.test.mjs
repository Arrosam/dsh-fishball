/**
 * fishball-test-helpers ./session-fixture: a synthetic, deterministic Fishball manager session log in
 * DSH stored format V4, tested black-box from its spec.
 *
 * EP over options (defaults, each valid option) and DT over invalid ones (key, type, range); ST for
 * determinism (same options → same log, another seed → another log). The log itself: ST over its
 * lifecycle (prelude → staged turns → steps; compaction, restart and cutover between turns; the
 * model-visible surface replayed through every surfaceOp), EP over opener kinds and reply kinds, DT for
 * the direct-reply marker (era × opener eligibility × successful send × last step prose × completed),
 * and every assistant stream, stat and probe recomputed from the events. BVA at the settings' limits
 * (turns = coverage + openCards, compactEvery/restartEvery 1, probes 0 and = turns, headerTools 3, seed
 * 0 and 2^32-1, odds 0 and 1, piece [1,1], single-kind weights). assertStorable: DT over a valid and
 * tampered logs.
 * writeFixture: EP over DSH's real JSONL persistence encodings (zstd, plain). manager-28mb: sizes,
 * invariants and DSH's check by default; its write through DSH (minutes) only with FBTEST_HEAVY=1.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { cleanups, openHost, tempRoot } from '../dsh-host.mjs'
import { FAKE } from '../fake-llm.mjs'
import { SESSION_FIXTURE, assertStorable, generate, writeFixture } from '../session-fixture.mjs'

const KIND = Object.freeze({
  owner: 'owner', ownerImage: 'ownerImage', imageOnly: 'imageOnly', ownerFile: 'ownerFile', retry: 'retry',
  cardAnswer: 'cardAnswer', event: 'event', reminder: 'reminder', mail: 'mail', pending: 'pending', notice: 'notice', relay: 'relay',
})

const T = Object.freeze({
  prefix: 'fbtest-session-fixture-',
  profile: { unit: 'unit', manager: 'manager-28mb' },
  fixtureKeys: ['batches', 'events', 'header', 'markers', 'stats', 'surface'],
  constantKeys: ['clock', 'coverage', 'event', 'opener', 'probe', 'profiles', 'reply', 'session', 'source', 'tool'],
  header: { version: 4, idPrefix: 'session-fishball-', isSeeded: false, delegationDepth: 0, agentPreset: 'fishball', row: 'session', absolute: '/' },
  unitDefaults: { turns: 22, compactEvery: 6, restartEvery: 8, openCards: 1, probes: 6 },
  /** Every fixture holds the whole coverage list (4 legacy + 17 direct cases): turns >= coverageTurns + openCards. */
  coverageTurns: 21,
  lastLegacyTurn: 4,
  cutoverVersion: 1,
  integerSettings: ['turns', 'compactEvery', 'restartEvery', 'openCards', 'probes', 'headerTools'],
  atLeastOne: ['compactEvery', 'restartEvery'],
  minHeaderTools: 3,
  optionKeys: ['seed', 'profile', 'cwd', 'model'],
  options: {
    seed: 1, otherSeed: 2, cwd: '/fbtest/session-fixture/workspace',
    model: Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model' }),
    unknownProfiles: ['fbtest-no-such-profile', 'toString'], unknownKey: 'fbtestUnknownOption',
    /** Seeds are integers 0..2^32-1. */
    badSeeds: [1.5, '1', -1, 2 ** 32, Number.NaN, Number.POSITIVE_INFINITY],
    badCwds: ['relative/path', '', './here', 7],
    badIntegers: [-1, 0.5, '3', 2 ** 53],
    belowOne: 0, oneMore: 1,
    /** A [min,max] character range setting, and the piece range whose minimum is 1. */
    rangeKey: 'owner', pieceKey: 'piece',
    badRanges: [[5, 4], [-1, 4], [1.5, 4], [1], '4', [1, 2, 3]],
    badPieces: [[0, 4]],
    oddsKey: 'timeContextOdds', badOdds: [-0.1, 1.1, '0.5', Number.NaN],
    openersKey: 'openers', repliesKey: 'replies',
    badOpeners: [{}, { owner: 0 }, { owner: -1 }, { cardAnswer: 1 }, { retry: 1 }, { fbtestKind: 1 }],
    badReplies: [{}, { prose: 0 }, { legacySend: 1 }, { retracted: 1 }, { fbtestReply: 1 }],
  },
  type: {
    sandbox: 'sandbox/mode', approval: 'approval/policy', permission: 'permission/preset', selection: 'model/selection',
    splice: 'agent/inbox/spliced', turnStart: 'turn/start', turnEnd: 'turn/end', stepStart: 'step/start', stepEnd: 'step/end',
    system: 'system/message', user: 'user/message', assistant: 'assistant/message', header: 'request/header', context: 'request/context',
    toolCall: 'tool/call', toolResult: 'tool/result', dispatchStart: 'tool/ptc-dispatch-start', dispatch: 'tool/ptc-dispatch',
    retry: 'llm/retry', retryStarted: 'llm/retry-started', attempt: 'assistant/attempt',
    compactionStart: 'compaction/start', compactionSummary: 'compaction/summary', compactionEnd: 'compaction/end',
    endSeed: 'session/end-seed', cutover: 'plugin:fishball/direct-reply-cutover', reply: 'plugin:fishball/direct-reply',
  },
  source: {
    user: 'user', retry: 'retry', event: 'fishball-event', schedule: 'schedule', notice: 'fishball-notice', plugin: 'plugin',
    relay: 'agent-message', relayForm: 'relay', system: 'system-prompt', checkpoint: 'compact-checkpoint',
    context: ['runtime-context', 'time-context', 'skill-catalog'],
    plugins: { [KIND.mail]: 'fishball-mail-triage', [KIND.pending]: 'fishball-core-pending-requests', [KIND.notice]: 'fishball-taskboard' },
    pendingFlag: 'fishballPendingRequestReply', occurrence: 'fishballOccurrence', reminderPrefix: 'fbr_',
  },
  /** The spec's reply eligibility of each opener kind. */
  eligible: {
    [KIND.owner]: true, [KIND.ownerImage]: true, [KIND.imageOnly]: true, [KIND.ownerFile]: true, [KIND.retry]: true, [KIND.cardAnswer]: true,
    [KIND.event]: true, [KIND.reminder]: true, [KIND.mail]: true, [KIND.pending]: true, [KIND.notice]: false, [KIND.relay]: false,
  },
  ownerText: [KIND.owner, KIND.ownerImage, KIND.ownerFile],
  tool: {
    send: 'message_user', argument: 'message', meta: 'fishballMessage', program: 'run_code', subCall: ':ptc:', subCallIndex: /^\d+$/,
    card: 'ask_user', cardPrefix: 'question-', unknownCode: 'UNKNOWN_TOOL', answered: 'Answered: ', arrow: ' → ',
    envelope: '\n\nFishball question card answer: ', questionId: 'q1',
  },
  send: { native: 'native', nested: 'nested', legacy: 'legacy' },
  replyKinds: ['prose', 'tools', 'send', 'nested', 'failed-send', 'card', 'error', 'legacy-send', 'retracted'],
  headerReason: { initial: 'initial', resume: 'resume', series: 'series' },
  turnEnd: { completed: 'completed', error: 'error', code: 'RATE_LIMIT' },
  /** An error turn's tail, and its single retry. */
  errorTail: ['assistant/attempt', 'llm/retry', 'llm/retry-started', 'assistant/attempt', 'step/end', 'turn/end'],
  errorRetry: { retry: 1, maxRetries: 1 },
  surface: { append: 'append', replace: 'replace', headIndex: 0, firstAfterHead: 1 },
  block: { text: 'text', toolCall: 'tool-call', image: 'image', file: 'file' },
  attachment: { image: ['attachmentId', 'mediaType', 'bytes', 'width', 'height', 'name'], file: ['attachmentId', 'name', 'bytes'] },
  stream: { chunk: 'chunk', suffix: '-chunks', start: 'block-start', end: 'block-end', usage: 'usage', finish: 'finish', stop: { kind: 'stop' }, tools: { kind: 'tool-calls' } },
  probe: /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d]+$/,
  role: { user: 'user', assistant: 'assistant' },
  text: { latin: /[A-Za-z]/, cjk: /[\u3040-\u30ff\u4e00-\u9fff]/, markdown: [/^#{1,6} /m, /^- /m, /\*\*[^*]+\*\*/, /^```/m] },
  newline: '\n',
  /** DT rows of the direct-reply marker the unit log must exercise: each a partial row and its outcome. */
  replyRows: [
    { label: 'legacy era, eligible prose: no marker', row: { direct: false, eligible: true, prose: true, completed: true }, reply: false },
    { label: 'eligible prose, no send: marker', row: { direct: true, eligible: true, sent: false, prose: true, completed: true }, reply: true },
    { label: 'ineligible opener, prose: no marker', row: { direct: true, eligible: false, sent: false, prose: true, completed: true }, reply: false },
    { label: 'successful send: no marker', row: { direct: true, eligible: true, sent: true, completed: true }, reply: false },
    { label: 'error turn: no marker', row: { direct: true, eligible: true, completed: false }, reply: false },
  ],
  bva: [
    { id: 'HLP-FIX-BVA-01', label: 'turns 21 with openCards 0 (the minimum: the coverage alone)', options: { turns: 21, openCards: 0 } },
    { id: 'HLP-FIX-BVA-02', label: 'turns 24 with openCards 3 (minimum turns for 3 open cards)', options: { turns: 24, openCards: 3 } },
    { id: 'HLP-FIX-BVA-03', label: 'compactEvery 1 and restartEvery 1 (minimum)', options: { compactEvery: 1, restartEvery: 1 } },
    { id: 'HLP-FIX-BVA-04', label: 'probes 0 (minimum)', options: { probes: 0 } },
    { id: 'HLP-FIX-BVA-05', label: 'probes = turns (maximum)', options: { probes: 22 } },
    { id: 'HLP-FIX-BVA-06', label: 'headerTools 3 (minimum)', options: { headerTools: 3 } },
    { id: 'HLP-FIX-BVA-07', label: 'seed 0 and turns 30 (beyond the coverage list)', options: { seed: 0, turns: 30 } },
    { id: 'HLP-FIX-BVA-08', label: 'seed 2^32-1 (maximum)', options: { seed: 2 ** 32 - 1 } },
    { id: 'HLP-FIX-BVA-09', label: 'odds at 0 and 1, piece range [1,1], an equal [min,max] range', options: { timeContextOdds: 0, extraToolStepOdds: 1, besideProseOdds: 1, piece: [1, 1], owner: [40, 40] } },
    { id: 'HLP-FIX-BVA-10', label: 'single-kind opener and reply weights past the coverage', options: { turns: 26, openers: { mail: 1 }, replies: { nested: 1 } } },
  ],
  jsonl: {
    name: 'dsh-session-persistence-jsonl', service: 'sessionPersistence', sessions: 'sessions', kind: 'jsonl', read: 'read', zstd: 'zstd', plain: 'none',
    /** Zstandard frame magic (RFC 8878, little-endian 0xFD2FB528): one per stored frame. */
    zstdMagic: Buffer.from([0x28, 0xb5, 0x2f, 0xfd]),
    /** "Far fewer" bytes than decoded: at most half. */
    zstdMaxRatio: 0.5,
  },
  manager: {
    /** The measured real manager log: [target, relative tolerance]. */
    stats: {
      rows: [46_500, 0.1], frames: [18_500, 0.1], decodedBytes: [82.8e6, 0.1], streamBytes: [20.8e6, 0.1],
      assistantTextBytes: [1.66e6, 0.1], nestedReplyBytes: [62e3, 0.25], mediaBytes: [57e3, 0.25],
    },
    diskBytes: [28.7e6, 0.15],
    minCompactions: 5,
    ms: 5 * 60_000,
  },
  heavy: { env: 'FBTEST_HEAVY', on: '1', skip: 'set FBTEST_HEAVY=1 to write the manager-28mb log through DSH (minutes)', ms: 20 * 60_000 },
})

// ---- shared derivations (pure, cached per fixture object) ----

const memo = (fn) => { const cache = new WeakMap(); return (f) => { if (!cache.has(f)) cache.set(f, fn(f)); return cache.get(f) } }
const once = (make) => { let value; return () => (value ??= make()) }
const unit = once(() => generate())
const manager = once(() => generate({ profile: T.profile.manager }))
const utf8 = (text) => Buffer.byteLength(text)
const jsonBytes = (value) => utf8(JSON.stringify(value))
const sum = (values) => values.reduce((a, b) => a + b, 0)
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
const ascending = (values) => [...new Set(values)].sort((a, b) => a - b)
const multiplesUpTo = (every, last) => range(1, last).filter((k) => k % every === 0)
const ofType = (f, type) => f.events.filter((e) => e.type === type)
const blocks = (message, type) => (message?.content ?? []).filter((b) => b.type === type)
const textOf = (message) => blocks(message, T.block.text).map((b) => b.text).join('')
const hasToolCall = (message) => blocks(message, T.block.toolCall).length > 0
const pick = (object, keys) => Object.fromEntries(keys.filter((k) => k in object).map((k) => [k, object[k]]))
/** The effective profile settings of `options` (profile values, then overrides). */
const settingsOf = (options = {}) => {
  const overrides = Object.fromEntries(Object.entries(options).filter(([k]) => !T.optionKeys.includes(k)))
  return { ...SESSION_FIXTURE.profiles[options.profile ?? T.profile.unit], ...overrides }
}
const withinTolerance = (actual, [target, tolerance], label) =>
  assert.ok(Math.abs(actual - target) <= target * tolerance, `${label}: ${actual} not within ±${tolerance * 100}% of ${target}`)

/** The JSONL lines of the decoded log: the header row, then every event. */
const jsonlLines = memo((f) => [JSON.stringify({ type: T.header.row, ...f.header }), ...f.events.map((e) => JSON.stringify(e))])
const jsonlText = (f) => jsonlLines(f).map((line) => line + T.newline).join('')

/** Turns in order: {turn, startSeq, endSeq, end (turn/end data), events (turn/start..turn/end), before (since the previous turn/end)}. */
const turnsOf = memo((f) => {
  const turns = []
  let open
  let from = 0
  for (const e of f.events) {
    if (e.type === T.type.turnStart) {
      assert.equal(open, undefined, `turn/start ${e.seq} inside an open turn`)
      open = { turn: e.data.turn, startSeq: e.seq, before: f.events.slice(from, e.seq), events: [] }
    }
    if (open) open.events.push(e)
    if (e.type === T.type.turnEnd) {
      assert.ok(open, `turn/end ${e.seq} closes an open turn`)
      turns.push(Object.assign(open, { endSeq: e.seq, end: e.data }))
      open = undefined
      from = e.seq + 1
    }
  }
  assert.equal(open, undefined, 'every turn/start is closed by turn/end')
  return turns
})
/** The turn whose turn/end last precedes `seq`. */
const turnBefore = (f, seq) => turnsOf(f).findLast((t) => t.endSeq < seq)
const turnAt = (f, seq) => turnsOf(f).find((t) => t.startSeq <= seq && seq <= t.endSeq)
const cutoverSeq = (f) => ofType(f, T.type.cutover)[0]?.seq

/** An opener's kind from its message alone, as the spec defines each kind's source and content. */
function openerKind(message) {
  const { source } = message
  const bySource = {
    [T.source.retry]: KIND.retry, [T.source.event]: KIND.event, [T.source.schedule]: KIND.reminder, [T.source.relay]: KIND.relay,
    [T.source.notice]: Object.keys(T.source.plugins).find((k) => T.source.plugins[k] === source.pluginId),
  }
  if (source.kind !== T.source.user) return bySource[source.kind]
  if (!('rpcId' in source)) return KIND.cardAnswer
  const image = blocks(message, T.block.image).length > 0
  const text = blocks(message, T.block.text).length > 0
  if (image) return text ? KIND.ownerImage : KIND.imageOnly
  return blocks(message, T.block.file).length > 0 ? KIND.ownerFile : KIND.owner
}

const hasRpcId = (m) => assert.equal(typeof m.source.rpcId, 'string', 'an owner opener carries its rpcId')
const isPluginNotice = (m) => assert.equal(m.source.form, T.source.plugin)

/** Per-kind source and content rules beyond the classification. */
const OPENER_RULES = Object.freeze({
  [KIND.owner]: hasRpcId,
  [KIND.ownerImage]: hasRpcId,
  [KIND.imageOnly]: (m) => { hasRpcId(m); assert.deepEqual(m.content.map((b) => b.type), [T.block.image]) },
  [KIND.ownerFile]: hasRpcId,
  [KIND.retry]: (m) => { hasRpcId(m); assert.deepEqual(m.content, []) },
  [KIND.cardAnswer]: (m) => { assert.deepEqual(m.source, { kind: T.source.user }); cardAnswerOf(m) },
  [KIND.event]: (m) => assert.ok(Array.isArray(m.source.events), 'a fishball-event source lists its events'),
  [KIND.reminder]: (m) => { assert.ok(m.id.startsWith(T.source.reminderPrefix), m.id); assert.equal(m.source[T.source.occurrence], m.id) },
  [KIND.mail]: isPluginNotice,
  [KIND.pending]: (m) => { isPluginNotice(m); assert.equal(m.source[T.source.pendingFlag], true) },
  [KIND.notice]: isPluginNotice,
  [KIND.relay]: (m) => assert.equal(m.source.form, T.source.relayForm),
})

/** A card answer's single text: 'Answered: <question> → <label>\n\nFishball question card answer: {"cards":[…]}'. */
function cardAnswerOf(message) {
  assert.deepEqual(message.content.map((b) => b.type), [T.block.text])
  const text = textOf(message)
  assert.ok(text.startsWith(T.tool.answered), text)
  const at = text.indexOf(T.tool.envelope)
  assert.ok(at > 0 && text.slice(0, at).includes(T.tool.arrow), text)
  const { cards } = JSON.parse(text.slice(at + T.tool.envelope.length))
  assert.equal(cards.length, 1)
  const [card] = cards
  assert.equal(card.answers.length, 1)
  assert.equal(card.answers[0].id, T.tool.questionId)
  assert.ok(Array.isArray(card.answers[0].selected))
  return card
}

/** Each turn's opener: staged by a splice before turn/start, unstaged by a splice in the turn, then the user/message of the same id. */
const openersOf = memo((f) => turnsOf(f).map((t) => {
  const staged = t.before.findLast((e) => e.type === T.type.splice)
  assert.ok(staged, `turn ${t.turn} is staged by a splice before turn/start`)
  assert.equal(staged.data.inserted.length, 1, `turn ${t.turn} stages one message`)
  const { id } = staged.data.inserted[0]
  const removal = t.events.find((e) => e.type === T.type.splice)
  const opener = t.events.find((e) => e.type === T.type.user && e.data.id === id)
  assert.ok(removal && opener && removal.seq < opener.seq, `turn ${t.turn}: unstaging splice, then the opener`)
  assert.equal(removal.data.removedCount, 1)
  assert.deepEqual(removal.data.inserted, [])
  return { turn: t.turn, seq: opener.seq, kind: openerKind(opener.data) }
}))

const resultsOf = memo((f) => new Map(ofType(f, T.type.toolResult).map((e) => [e.sourceEventSeqs[0], e])))
const callsOf = memo((f) => new Map(ofType(f, T.type.toolCall).map((e) => [e.data.callId, e])))

/** Sends, failed nested sends and retracted calls, derived from the events by the spec's rules. */
const sendsOf = memo((f) => {
  const sends = []
  const failed = []
  const retracted = []
  for (const e of f.events) {
    if (e.type === T.type.toolResult) {
      const call = f.events[e.sourceEventSeqs[0]]
      if (call.data.name !== T.tool.send) continue
      const text = JSON.parse(call.data.arguments)[T.tool.argument]
      const meta = e.data.meta?.[T.tool.meta]
      if (e.data.message.isError) {
        assert.equal(e.data.error?.code, T.tool.unknownCode, `failed native send ${e.seq} is a retracted UNKNOWN_TOOL`)
        retracted.push(e.seq)
      } else {
        if (meta !== undefined) assert.equal(meta, text, `native send ${e.seq} echoes its message`)
        sends.push({ seq: e.seq, turn: e.data.turn, kind: meta === undefined ? T.send.legacy : T.send.native, text })
      }
    }
    if (e.type === T.type.dispatch && e.data.name === T.tool.send) {
      const meta = e.data.meta?.[T.tool.meta]
      if (e.data.isError) {
        assert.equal(meta, undefined, `failed nested send ${e.seq} carries no message`)
        failed.push(e.seq)
      } else {
        assert.equal(meta, e.data.arguments[T.tool.argument], `nested send ${e.seq} echoes its message`)
        sends.push({ seq: e.seq, turn: turnAt(f, e.seq).turn, kind: T.send.nested, text: meta })
      }
    }
  }
  return { sends, failed, retracted }
})

/** Cards filed by ask_user and the cardAnswer openers that answer them. */
const cardsOf = memo((f) => {
  const answers = new Map(openersOf(f).filter((o) => o.kind === KIND.cardAnswer).map((o) => [cardAnswerOf(f.events[o.seq].data).cardId, o.seq]))
  return ofType(f, T.type.toolCall).filter((e) => e.data.name === T.tool.card).map((call) => {
    const result = resultsOf(f).get(call.seq)
    const { cardId } = JSON.parse(textOf(result.data.message))
    return cardOf({ cardId, turn: call.data.turn, resultSeq: result.seq, answerSeq: answers.get(cardId) })
  })
})
/** A card marker with an absent answerSeq written as undefined, so a missing key and an undefined value compare alike. */
const cardOf = ({ cardId, turn, resultSeq, answerSeq }) => ({ cardId, turn, resultSeq, answerSeq })

/** One direct-reply DT row per turn, from the events alone. */
const replyRowsOf = memo((f) => {
  const cut = cutoverSeq(f)
  const sent = new Set(sendsOf(f).sends.filter((s) => s.kind !== T.send.legacy).map((s) => s.turn))
  return turnsOf(f).map((t, i) => {
    const last = t.events.findLast((e) => e.type === T.type.assistant)
    const { kind } = openersOf(f)[i]
    const row = {
      turn: t.turn, kind, direct: cut !== undefined && t.startSeq > cut, eligible: T.eligible[kind], sent: sent.has(t.turn),
      prose: !!last && !hasToolCall(last.data.message) && textOf(last.data.message).length > 0,
      completed: t.end.reason.kind === T.turnEnd.completed, assistantSeq: last?.seq,
    }
    return { ...row, reply: row.direct && row.eligible && !row.sent && row.prose && row.completed }
  })
})

/** Compactions from their four events, keyed by compactionId. */
const compactionsOf = memo((f) => {
  const byId = (type) => new Map(ofType(f, type).map((e) => [e.data.compactionId, e]))
  const summaries = byId(T.type.compactionSummary)
  const ends = byId(T.type.compactionEnd)
  const checkpoints = new Map(ofType(f, T.type.user).filter((e) => e.data.source?.kind === T.source.checkpoint).map((e) => [e.data.source.compactionId, e]))
  return ofType(f, T.type.compactionStart).map((start) => {
    const id = start.data.compactionId
    const [summary, checkpoint, end] = [summaries.get(id), checkpoints.get(id), ends.get(id)]
    assert.ok(summary && checkpoint && end, `compaction ${id} has its summary, checkpoint and end`)
    return { compactionId: id, startSeq: start.seq, summarySeq: summary.seq, checkpointSeq: checkpoint.seq, endSeq: end.seq, shadowedRange: summary.data.shadowedRange }
  })
})

// ---- checks (each one spec area; assertLog runs them all) ----

function checkSequence(f) {
  f.events.forEach((e, i) => {
    assert.equal(e.seq, i, 'events are contiguous from seq 0')
    assert.equal(typeof e.time, 'number')
    if (i > 0) assert.ok(e.time >= f.events[i - 1].time, `time is non-decreasing at ${i}`)
    if (e.surfaceOp !== undefined && e.surfaceOp !== T.surface.append) assert.equal(e.surfaceOp.op, T.surface.replace, `surfaceOp of ${i}`)
  })
  assert.ok(f.batches.every((n) => Number.isSafeInteger(n) && n > 0), 'batches are positive integers')
  assert.equal(sum(f.batches), f.events.length)
}

function checkHeader(f, options) {
  assert.deepEqual(Object.keys(f).sort(), T.fixtureKeys)
  const { header } = f
  assert.equal(header.version, T.header.version)
  assert.ok(header.id.startsWith(T.header.idPrefix), header.id)
  assert.equal(typeof header.createdAt, 'number')
  assert.ok(header.cwd.startsWith(T.header.absolute), header.cwd)
  if (options.cwd !== undefined) assert.equal(header.cwd, options.cwd)
  assert.equal(header.isSeeded, T.header.isSeeded)
  assert.equal(header.delegationDepth, T.header.delegationDepth)
  assert.equal(header.agentPreset, T.header.agentPreset)
}

/** Prelude, staged turns numbered 1..N, steps numbered from 1, the single system head and the header reasons. */
function checkTurns(f, options, settings) {
  const turns = turnsOf(f)
  const model = options.model ?? FAKE
  const prelude = f.events.slice(0, turns[0].startSeq)
  assert.deepEqual(prelude.filter((e) => e.type !== T.type.splice).map((e) => e.type), [T.type.sandbox, T.type.approval, T.type.permission, T.type.selection])
  assert.deepEqual(pick(ofType(f, T.type.selection)[0].data, Object.keys(model)), { ...model })
  assert.deepEqual(turns.map((t) => t.turn), range(1, settings.turns))
  openersOf(f)
  for (const t of turns) {
    let step = 0
    let open = false
    for (const e of t.events) {
      if (e.type === T.type.stepStart) { assert.equal(open, false); open = true; step += 1 }
      if (e.type === T.type.stepStart || e.type === T.type.stepEnd) assert.deepEqual(e.data, { turn: t.turn, step }, `${e.type} ${e.seq}`)
      if (e.type === T.type.stepEnd) { assert.equal(open, true); open = false }
      if (typeof e.data?.turn === 'number') assert.equal(e.data.turn, t.turn, `event ${e.seq} names its turn`)
      if (typeof e.data?.step === 'number') assert.equal(e.data.step, step, `event ${e.seq} names its step`)
    }
    assert.equal(open, false, `turn ${t.turn} closes its last step`)
    assert.ok([T.turnEnd.completed, T.turnEnd.error].includes(t.end.reason.kind), `turn ${t.turn} end reason`)
  }
  const systems = ofType(f, T.type.system)
  assert.equal(systems.length, 1, 'one system message')
  const [system] = systems
  assert.deepEqual([system.data.turn, system.data.step], [1, 1])
  assert.equal(system.data.message.source.kind, T.source.system)
  assert.equal(f.surface[T.surface.headIndex], system.seq, 'the system message is the surface head')
  checkHeaderReasons(f)
}

/** 'initial' (with request/context) in turn 1; after a restart 'resume', after a compaction 'series'. */
function checkHeaderReasons(f) {
  const first = turnsOf(f)[0].events
  assert.ok(first.some((e) => e.type === T.type.header && e.data.reason === T.headerReason.initial), 'turn 1 has the initial request/header')
  assert.ok(first.some((e) => e.type === T.type.context), 'turn 1 has request/context')
  // A restart and a compaction between the same two turns: the next header names one of them.
  const pending = new Set()
  for (const e of f.events) {
    if (e.type === T.type.endSeed) pending.add(T.headerReason.resume)
    if (e.type === T.type.compactionEnd) pending.add(T.headerReason.series)
    if (e.type !== T.type.header || pending.size === 0) continue
    assert.ok(pending.has(e.data.reason), `request/header ${e.seq} reason ${e.data.reason} after ${[...pending]}`)
    pending.clear()
  }
}

/** Compactions and restarts between turns at their cadence, the cutover after the legacy era, the markers that list them. */
function checkBoundaries(f, settings) {
  const turns = turnsOf(f)
  const after = (type) => ofType(f, type).map((e) => { assert.equal(turnAt(f, e.seq), undefined, `${type} ${e.seq} lies between turns`); return turnBefore(f, e.seq)?.turn })
  assert.deepEqual(after(T.type.compactionStart), multiplesUpTo(settings.compactEvery, settings.turns), 'a compaction after every compactEvery turns')
  assert.deepEqual(after(T.type.endSeed), ascending([...multiplesUpTo(settings.restartEvery, settings.turns), T.lastLegacyTurn]),
    'a restart after every restartEvery turns and before the first direct turn')
  assert.deepEqual(f.markers.restarts, ofType(f, T.type.endSeed).map((e) => e.seq))
  const compactions = compactionsOf(f)
  assert.deepEqual(f.markers.compactions, compactions)
  for (const c of compactions) {
    assert.ok(c.startSeq < c.summarySeq && c.summarySeq < c.checkpointSeq && c.checkpointSeq < c.endSeq, c.compactionId)
    assert.equal(f.events[c.startSeq].data.turn, null)
  }
  const cuts = ofType(f, T.type.cutover)
  assert.equal(cuts.length, 1, 'one cutover record')
  const [cut] = cuts
  assert.equal(f.markers.cutover, cut.seq, 'markers.cutover')
  assert.equal(cut.ignorable, true)
  assert.deepEqual(cut.data, { version: T.cutoverVersion, sessionId: f.header.id, afterSeq: cut.seq, lastLegacyTurn: T.lastLegacyTurn })
  const legacyEnd = turns[T.lastLegacyTurn - 1].endSeq
  assert.ok(legacyEnd < cut.seq && cut.seq < turns[T.lastLegacyTurn].startSeq, 'the cutover lies between the legacy and the first direct turn')
  assert.ok(f.events.slice(legacyEnd, cut.seq).some((e) => e.type === T.type.endSeed), 'a restart writes the cutover')
}

/** Replay every surfaceOp: the result is fixture.surface, and each checkpoint replaces exactly its shadowed span. */
function checkSurface(f) {
  const surface = []
  const compactions = new Map(compactionsOf(f).map((c) => [c.checkpointSeq, c]))
  const openerOf = new Map(openersOf(f).map((o) => [o.turn, o.seq]))
  for (const e of f.events) {
    if (e.surfaceOp === T.surface.append) surface.push(e.seq)
    if (e.surfaceOp === undefined || e.surfaceOp === T.surface.append) continue
    const c = compactions.get(e.seq)
    assert.ok(c, `replace ${e.seq} is a compaction checkpoint`)
    const { startSeq, endSeq } = e.surfaceOp
    const from = surface.indexOf(startSeq)
    const to = surface.indexOf(endSeq)
    assert.equal(from, T.surface.firstAfterHead, `checkpoint ${e.seq} starts after the system head`)
    assert.ok(to >= from, `checkpoint ${e.seq} ends inside the surface`)
    assert.deepEqual(c.shadowedRange, { start: startSeq, end: endSeq })
    assert.equal(endSeq, openerOf.get(turnBefore(f, c.startSeq).turn), 'the span ends at the opener of the turn just finished')
    const shadowed = surface.splice(from, to - from + 1, e.seq)
    const summary = f.events[c.summarySeq].data
    assert.deepEqual(summary.shadowedSeqs, shadowed)
    assert.deepEqual(summary.shadowedRange, c.shadowedRange)
    assert.deepEqual(e.sourceEventSeqs, [c.startSeq, c.summarySeq, ...shadowed])
    assert.equal(e.data.source.compactionId, c.compactionId)
  }
  assert.deepEqual(f.surface, surface)
  const last = compactionsOf(f).at(-1)
  if (last) assert.ok(f.surface.includes(last.checkpointSeq), 'the latest checkpoint is in the surface')
  const final = new Set(f.surface)
  for (const c of compactionsOf(f)) assert.ok(f.events[c.summarySeq].data.shadowedSeqs.every((s) => !final.has(s)), 'shadowed seqs leave the surface')
}

/** Openers match markers.openers and their kind's rules; context messages are not openers; media markers match the blocks. */
function checkOpeners(f) {
  const openers = openersOf(f)
  assert.deepEqual(f.markers.openers, openers)
  for (const o of openers) {
    assert.ok(o.kind in OPENER_RULES, `turn ${o.turn}: unclassified opener`)
    OPENER_RULES[o.kind](f.events[o.seq].data)
  }
  const openerSeqs = new Set(openers.map((o) => o.seq))
  for (const e of ofType(f, T.type.user).filter((x) => T.source.context.includes(x.data.source?.kind))) {
    assert.ok(!openerSeqs.has(e.seq), `context message ${e.seq} is not an opener`)
    assert.ok(e.seq > openers.find((o) => o.turn === turnAt(f, e.seq)?.turn).seq, `context message ${e.seq} follows its turn's opener`)
  }
  const media = ofType(f, T.type.user).flatMap((e) => [T.block.image, T.block.file].flatMap((kind) => blocks(e.data, kind).map((b) => ({ e, kind, b }))))
  for (const { kind, b } of media) for (const key of T.attachment[kind]) assert.ok(key in b.attachment, `${kind} attachment has ${key}`)
  assert.deepEqual(f.markers.media, media.map(({ e, kind }) => ({ seq: e.seq, kind })))
}

/** Tool calls echo their assistant block and get one result; nested dispatches pair up under a run_code call. */
function checkTools(f) {
  let asked
  for (const e of f.events) {
    if (e.type === T.type.assistant) asked = e
    if (e.type !== T.type.toolCall) continue
    const block = blocks(asked?.data.message, T.block.toolCall).find((b) => b.id === e.data.callId)
    assert.ok(block, `tool/call ${e.seq} follows its tool-call block`)
    assert.deepEqual([block.name, block.arguments], [e.data.name, e.data.arguments])
    const result = resultsOf(f).get(e.seq)
    assert.ok(result, `tool/call ${e.seq} has a result`)
    assert.deepEqual(result.sourceEventSeqs, [e.seq])
    assert.equal(result.data.message.toolCallId, e.data.callId)
  }
  const starts = ofType(f, T.type.dispatchStart)
  assert.deepEqual(ofType(f, T.type.dispatch).map((e) => e.data.subCallId).sort(), starts.map((e) => e.data.subCallId).sort(), 'dispatches pair up')
  for (const s of starts) {
    const call = callsOf(f).get(s.data.parentCallId)
    assert.equal(call?.data.name, T.tool.program, `dispatch ${s.seq} runs under run_code`)
    const prefix = call.data.callId + T.tool.subCall
    assert.ok(s.data.subCallId.startsWith(prefix), s.data.subCallId)
    assert.match(s.data.subCallId.slice(prefix.length), T.tool.subCallIndex)
    assert.ok(call.seq < s.seq && s.seq < resultsOf(f).get(call.seq).seq, `dispatch ${s.seq} lies inside its call`)
  }
}

/** Sends, failed sends, retractions and cards match their markers; legacy rows only before the cutover; error turns. */
function checkReplies(f, settings) {
  const { sends, failed, retracted } = sendsOf(f)
  assert.deepEqual(f.markers.sends, sends)
  assert.deepEqual(f.markers.failedSends, failed)
  assert.deepEqual(f.markers.retracted, retracted)
  const cut = cutoverSeq(f) ?? Number.POSITIVE_INFINITY
  for (const seq of [...sends.filter((s) => s.kind === T.send.legacy).map((s) => s.seq), ...retracted]) assert.ok(seq < cut, `legacy row ${seq} lies before the cutover`)
  const cards = cardsOf(f)
  assert.deepEqual(f.markers.cards.map(cardOf), cards)
  const openFrom = settings.turns - settings.openCards
  for (const c of cards) {
    assert.ok(c.cardId.startsWith(T.tool.cardPrefix), c.cardId)
    assert.equal(c.answerSeq !== undefined, c.turn <= openFrom, `card of turn ${c.turn}: answered unless filed in the last openCards turns`)
    if (c.answerSeq !== undefined) assert.ok(c.answerSeq > c.resultSeq)
  }
  for (const t of turnsOf(f).filter((x) => x.end.reason.kind === T.turnEnd.error)) {
    assert.equal(t.end.reason.error.code, T.turnEnd.code)
    assert.equal(typeof t.end.reason.error.message, 'string')
    assert.deepEqual(t.events.slice(-T.errorTail.length).map((e) => e.type), T.errorTail, `error turn ${t.turn} order`)
    assert.deepEqual(pick(t.events.find((e) => e.type === T.type.retry).data, Object.keys(T.errorRetry)), T.errorRetry)
  }
}

/** The direct-reply markers are exactly the DT's reply rows, each after its turn's end and before the next turn. */
function checkDirectReplies(f) {
  const expected = replyRowsOf(f).filter((r) => r.reply)
  const events = ofType(f, T.type.reply)
  assert.deepEqual(f.markers.directReplies, events.map((e) => ({ seq: e.seq, ...e.data })))
  assert.deepEqual(events.map((e) => e.data), expected.map((r) => ({ turn: r.turn, assistantSeq: r.assistantSeq })))
  for (const e of events) {
    assert.equal(e.ignorable, true)
    assert.equal(turnAt(f, e.seq), undefined, `direct-reply ${e.seq} lies between turns`)
    assert.equal(turnBefore(f, e.seq).turn, e.data.turn, `direct-reply ${e.seq} follows its turn's end`)
  }
}

/** Every assistant/message stream rebuilds its blocks exactly and finishes by its blocks' kind. */
function checkStreams(f) {
  for (const e of ofType(f, T.type.assistant)) {
    const { content } = e.data.message
    const { stream } = e.data
    const chunks = stream.filter((r) => r.type === T.stream.chunk).map((r) => r.chunk)
    const pieces = new Map()
    for (const r of stream.filter((x) => x.type.endsWith(T.stream.suffix))) {
      assert.equal(r.type, content[r.index].type + T.stream.suffix, `stream of ${e.seq} block ${r.index}`)
      const list = r.texts ?? r.args
      assert.equal(r.dt.length, list.length - 1, `dt of ${e.seq} block ${r.index}`)
      pieces.set(r.index, (pieces.get(r.index) ?? '') + list.join(''))
    }
    content.forEach((block, index) => {
      assert.equal(pieces.get(index), block.type === T.block.toolCall ? block.arguments : block.text, `pieces of ${e.seq} block ${index}`)
      assert.ok(chunks.some((c) => c.type === T.stream.start && c.index === index && c.blockType === block.type), `block-start of ${e.seq} block ${index}`)
    })
    assert.deepEqual(chunks.filter((c) => c.type === T.stream.end).map((c) => c.block), content, `block-ends of ${e.seq}`)
    assert.ok(chunks.some((c) => c.type === T.stream.usage), `usage of ${e.seq}`)
    const finish = chunks.at(-1)
    assert.equal(finish.type, T.stream.finish)
    assert.deepEqual(finish.reason, hasToolCall(e.data.message) ? T.stream.tools : T.stream.stop)
  }
}

/** Every stat recomputed from the header, the events and the batches. */
function checkStats(f) {
  const assistants = ofType(f, T.type.assistant)
  const mediaBlocks = ofType(f, T.type.user).flatMap((e) => [...blocks(e.data, T.block.image), ...blocks(e.data, T.block.file)])
  assert.deepEqual(f.stats, {
    rows: f.events.length + 1, events: f.events.length, frames: f.batches.length + 1,
    decodedBytes: sum(jsonlLines(f).map((line) => utf8(line + T.newline))),
    streamBytes: sum(assistants.map((e) => jsonBytes(e.data.stream))),
    assistantTextBytes: sum(assistants.flatMap((e) => blocks(e.data.message, T.block.text).map((b) => utf8(b.text)))),
    nestedReplyBytes: sum(ofType(f, T.type.dispatch).map((e) => e.data.meta?.[T.tool.meta]).filter((m) => m !== undefined).map(utf8)),
    mediaBytes: sum(mediaBlocks.map(jsonBytes)),
  })
}

/** profile.probes unique letter+digit tokens, each carried by exactly one event (and a user probe by its staging splice). */
function checkProbes(f, settings) {
  const { probes } = f.markers
  assert.equal(probes.length, settings.probes)
  assert.equal(new Set(probes.map((p) => p.token)).size, probes.length, 'tokens are unique')
  const kinds = new Map(openersOf(f).map((o) => [o.seq, o.kind]))
  const lines = jsonlLines(f).slice(1)
  for (const p of probes) {
    assert.match(p.token, T.probe)
    const hits = f.events.filter((e, i) => lines[i].includes(p.token))
    assert.deepEqual(hits.filter((e) => e.type !== T.type.splice).map((e) => e.seq), [p.seq], `probe ${p.token} lies in one event`)
    const carrier = f.events[p.seq]
    // A user probe also sits in its opener's staging splice right before turn/start; an assistant probe nowhere else.
    const staging = p.role === T.role.user ? [turnAt(f, p.seq).startSeq - 1] : []
    assert.deepEqual(hits.filter((e) => e.type === T.type.splice).map((e) => e.seq), staging, `probe ${p.token}: only its own staging copy`)
    for (const seq of staging) assert.deepEqual(f.events[seq].data.inserted.map((m) => m.id), [carrier.data.id])
    if (p.role === T.role.user) {
      assert.ok(T.ownerText.includes(kinds.get(p.seq)), `probe ${p.token} lies in owner text`)
      assert.ok(textOf(carrier.data).includes(p.token))
    } else {
      assert.equal(p.role, T.role.assistant)
      assert.equal(carrier.type, T.type.assistant)
      assert.equal(hasToolCall(carrier.data.message), false, `probe ${p.token} lies in final prose`)
      assert.ok(textOf(carrier.data.message).includes(p.token))
    }
  }
}

/** Every check of the log for `options` (the spec's invariants, independent of the profile's coverage). */
function assertLog(f, options = {}) {
  const settings = settingsOf(options)
  checkSequence(f)
  checkHeader(f, options)
  checkTurns(f, options, settings)
  checkBoundaries(f, settings)
  checkSurface(f)
  checkOpeners(f)
  checkTools(f)
  checkReplies(f, settings)
  checkDirectReplies(f)
  checkStreams(f)
  checkStats(f)
  checkProbes(f, settings)
}

const tampered = (f, change) => { const copy = structuredClone(f); change(copy.events); return copy }

/** DSH's real JSONL persistence in an in-process host over a fresh temp root. */
async function jsonlPersistence(t, compression) {
  const scope = cleanups(t)
  const root = tempRoot(scope, T.prefix)
  const host = await openHost(root, { parts: [T.jsonl.name] })
  scope.defer(() => host.close())
  // The backend is a module plugin (apply + Config, no default export), so it is loaded from the host's parts.
  await host.ctx.plugin(host.parts[T.jsonl.name], { root: path.join(root, T.jsonl.sessions), compression }).await()
  return host.ctx.get(T.jsonl.service)
}

/** Write `f`, then read it back through a read handle: the location, the stat, the read header and events, the file bytes. */
async function writeAndRead(t, f, compression) {
  const persistence = await jsonlPersistence(t, compression)
  const { location } = await writeFixture(persistence, f)
  const stat = await persistence.stat(f.header.id)
  const handle = await persistence.open(f.header.id, T.jsonl.read)
  try {
    const { events } = await handle.read()
    return { location, stat, header: handle.header, events, bytes: fs.readFileSync(location.path) }
  } finally {
    await handle.close()
  }
}

const countOf = (buffer, needle) => { let n = 0; for (let at = buffer.indexOf(needle); at >= 0; at = buffer.indexOf(needle, at + 1)) n += 1; return n }

/** The common read-back rows of every write: the location, the stat and the stored header and events. */
function checkStored(stored, f) {
  assert.equal(stored.location.kind, T.jsonl.kind)
  assert.ok(path.isAbsolute(stored.location.path) && fs.existsSync(stored.location.path), stored.location.path)
  assert.deepEqual(stored.stat.location, stored.location)
  assert.deepEqual(stored.header, f.header)
  assert.deepEqual(stored.events, f.events)
}

// ---- cases ----

test('HLP-FIX-EP-01 generate(): the fixture shape, the V4 header and the frozen SESSION_FIXTURE constants', () => {
  const f = unit()
  checkHeader(f, {})
  checkSequence(f)
  assert.ok(Object.isFrozen(SESSION_FIXTURE))
  assert.deepEqual(Object.keys(SESSION_FIXTURE).sort(), T.constantKeys)
  assert.deepEqual(SESSION_FIXTURE.opener, T.eligible)
  assert.deepEqual(pick(SESSION_FIXTURE.profiles[T.profile.unit], Object.keys(T.unitDefaults)), T.unitDefaults)
  assert.equal(SESSION_FIXTURE.coverage.legacy.length + SESSION_FIXTURE.coverage.direct.length, T.coverageTurns)
  assert.equal(SESSION_FIXTURE.coverage.legacy.length, T.lastLegacyTurn)
  for (const profile of Object.values(T.profile)) for (const key of T.integerSettings) assert.ok(Number.isSafeInteger(SESSION_FIXTURE.profiles[profile][key]), `${profile}.${key}`)
})

test('HLP-FIX-EP-02 options: defaults equal explicit seed, profile and default settings; cwd and model reach the header and model/selection', () => {
  const f = unit()
  for (const same of [{}, { seed: T.options.seed }, { profile: T.profile.unit }, { ...T.unitDefaults }]) assert.deepEqual(generate(same), f, JSON.stringify(same))
  const options = { cwd: T.options.cwd, model: T.options.model }
  const custom = generate(options)
  checkHeader(custom, options)
  checkTurns(custom, options, settingsOf(options))
  checkTurns(f, {}, settingsOf())
})

test('HLP-FIX-DT-01 invalid options: unknown key, seed outside 0..2^32-1, non-absolute cwd → TypeError; unknown profile, bad integer/range/odds/weight settings, turns below coverage + openCards → RangeError', () => {
  const { turns, openCards } = T.unitDefaults
  const o = T.options
  const each = (key, values) => values.map((value) => [{ [key]: value }, RangeError])
  const rows = [
    ...o.unknownProfiles.map((profile) => [{ profile }, RangeError]),
    [{ [o.unknownKey]: o.seed }, TypeError],
    ...o.badSeeds.map((seed) => [{ seed }, TypeError]),
    ...o.badCwds.map((cwd) => [{ cwd }, TypeError]),
    ...T.integerSettings.flatMap((key) => each(key, o.badIntegers)),
    ...T.atLeastOne.flatMap((key) => each(key, [o.belowOne])),
    // turns >= coverage + openCards: one below, for the default and for no open card.
    [{ turns: T.coverageTurns + openCards - o.oneMore }, RangeError],
    [{ turns: T.coverageTurns - o.oneMore, openCards: o.belowOne }, RangeError],
    [{ openCards: turns - T.coverageTurns + o.oneMore }, RangeError],
    ...each('probes', [turns + o.oneMore]),
    ...each('headerTools', [T.minHeaderTools - o.oneMore]),
    ...each(o.rangeKey, o.badRanges),
    ...each(o.pieceKey, o.badPieces),
    ...each(o.oddsKey, o.badOdds),
    ...each(o.openersKey, o.badOpeners),
    ...each(o.repliesKey, o.badReplies),
  ]
  for (const [options, error] of rows) assert.throws(() => generate(options), error, JSON.stringify(options))
})

test('HLP-FIX-ST-01 determinism: the same options give a deep-equal log; another seed gives another header id and other events', () => {
  const varied = { seed: T.options.otherSeed, cwd: T.options.cwd, model: T.options.model }
  assert.deepEqual(generate(), unit())
  assert.deepEqual(generate(varied), generate(varied))
  const other = generate({ seed: T.options.otherSeed })
  assert.notEqual(other.header.id, unit().header.id)
  assert.notDeepEqual(other.events, unit().events)
})

test('HLP-FIX-ST-02 lifecycle: prelude, turns 1..N staged by inbox splices, steps from 1, one system head, request/header reasons', () => {
  checkTurns(unit(), {}, settingsOf())
})

test('HLP-FIX-ST-03 between turns: compactions and restarts at their cadence, the cutover after turn 4; the replayed surface is fixture.surface', () => {
  const f = unit()
  checkBoundaries(f, settingsOf())
  checkSurface(f)
  assert.ok(compactionsOf(f).length > 0 && f.markers.restarts.length > 0 && f.markers.cutover !== undefined, 'the unit log has every boundary')
})

test('HLP-FIX-EP-03 openers: each kind\'s source and content, markers.openers and markers.media; context messages are not openers', () => {
  checkOpeners(unit())
})

test('HLP-FIX-EP-04 replies: tool calls and results, native/nested/legacy sends, failed sends, retractions, cards and error turns match the markers', () => {
  const f = unit()
  checkTools(f)
  checkReplies(f, settingsOf())
  const open = cardsOf(f).filter((c) => c.answerSeq === undefined)
  assert.deepEqual(open.map((c) => c.turn), [T.unitDefaults.turns], 'the unit log ends with one open card')
})

test('HLP-FIX-DT-02 direct-reply marker = direct era ∧ eligible opener ∧ no successful send ∧ last step prose ∧ completed', () => {
  const f = unit()
  checkDirectReplies(f)
  const rows = replyRowsOf(f)
  for (const { label, row, reply } of T.replyRows) {
    const hit = rows.find((r) => Object.entries(row).every(([k, v]) => r[k] === v))
    assert.ok(hit, `the unit log exercises: ${label}`)
    assert.equal(hit.reply, reply, label)
  }
  assert.ok(rows.some((r) => r.reply && sendsOf(f).failed.some((seq) => turnAt(f, seq).turn === r.turn)), 'a failed nested send alone still gets a marker')
})

test('HLP-FIX-EP-05 streams: every assistant/message stream rebuilds each block exactly and finishes stop / tool-calls', () => {
  checkStreams(unit())
})

test('HLP-FIX-EP-06 stats: rows, events, frames, decoded, stream, assistant text, nested reply and media bytes recomputed', () => {
  checkStats(unit())
})

test('HLP-FIX-EP-07 probes and text: unique tokens in one event each (owner text or final prose); multilingual Markdown', () => {
  const f = unit()
  checkProbes(f, settingsOf())
  assert.ok(f.markers.probes.some((p) => p.role === T.role.user) && f.markers.probes.some((p) => p.role === T.role.assistant), 'probes of both roles')
  const texts = f.events.flatMap((e) => [e.data?.message, e.type === T.type.user ? e.data : undefined]).filter(Boolean).map(textOf).join(T.newline)
  for (const pattern of [T.text.latin, T.text.cjk, ...T.text.markdown]) assert.match(texts, pattern)
})

test('HLP-FIX-EP-08 the unit profile covers every opener kind and every reply kind at least once', () => {
  const f = unit()
  const { sends, failed, retracted } = sendsOf(f)
  const sendKinds = new Set(sends.map((s) => s.kind))
  const assistantsOf = (t) => t.events.filter((e) => e.type === T.type.assistant)
  const seen = {
    prose: turnsOf(f).some((t) => t.end.reason.kind === T.turnEnd.completed && assistantsOf(t).every((e) => !hasToolCall(e.data.message))),
    tools: ofType(f, T.type.toolCall).some((e) => ![T.tool.send, T.tool.card].includes(e.data.name)),
    send: sendKinds.has(T.send.native), nested: sendKinds.has(T.send.nested), 'failed-send': failed.length > 0,
    card: cardsOf(f).length > 0, error: turnsOf(f).some((t) => t.end.reason.kind === T.turnEnd.error),
    'legacy-send': sendKinds.has(T.send.legacy), retracted: retracted.length > 0,
  }
  assert.deepEqual(T.replyKinds.filter((k) => !seen[k]), [], 'reply kinds never seen')
  const kinds = new Set(openersOf(f).map((o) => o.kind))
  assert.deepEqual(Object.keys(T.eligible).filter((k) => !kinds.has(k)), [], 'opener kinds never seen')
})

for (const row of T.bva) {
  test(`${row.id} ${row.label}: a log that keeps every invariant and that DSH stores`, async () => {
    const f = generate(row.options)
    assertLog(f, row.options)
    await assertStorable(f)
  })
}

test('HLP-FIX-DT-03 assertStorable: a valid log resolves; a removed step/start, a duplicated seq or a replace citing a missing source is rejected by DSH', async () => {
  const f = unit()
  const checkpoint = compactionsOf(f)[0].checkpointSeq
  const rows = [
    ['removed step/start', (events) => events.splice(events.findLastIndex((e) => e.type === T.type.stepStart), 1)],
    ['duplicated seq', (events) => { events[checkpoint].seq = checkpoint - 1 }],
    ['replace citing a missing source', (events) => { events[checkpoint].sourceEventSeqs = [...events[checkpoint].sourceEventSeqs, events.length] }],
  ]
  await assertStorable(f)
  for (const [label, change] of rows) await assert.rejects(assertStorable(tampered(f, change)), Error, label)
  await assertStorable(f)
})

test('HLP-FIX-EP-09 writeFixture through DSH\'s zstd JSONL persistence: read back whole, far fewer bytes than decoded, one Zstandard frame per stored frame', async (t) => {
  const f = unit()
  const stored = await writeAndRead(t, f, T.jsonl.zstd)
  checkStored(stored, f)
  assert.ok(stored.bytes.length < f.stats.decodedBytes * T.jsonl.zstdMaxRatio, `${stored.bytes.length} of ${f.stats.decodedBytes}`)
  assert.equal(countOf(stored.bytes, T.jsonl.zstdMagic), f.stats.frames, 'one stored frame per batch plus the header')
})

test('HLP-FIX-EP-10 writeFixture through DSH\'s plain JSONL persistence: read back whole, the file is byte for byte the decoded JSONL', async (t) => {
  const f = unit()
  const stored = await writeAndRead(t, f, T.jsonl.plain)
  checkStored(stored, f)
  assert.equal(stored.bytes.length, f.stats.decodedBytes)
  assert.equal(stored.bytes.toString(), jsonlText(f))
})

test('HLP-FIX-BVA-11 manager-28mb: sizes near the measured manager log, >= 5 compactions, every invariant, stored by DSH', { timeout: T.manager.ms }, async () => {
  const f = manager()
  for (const [key, target] of Object.entries(T.manager.stats)) withinTolerance(f.stats[key], target, key)
  assert.ok(compactionsOf(f).length >= T.manager.minCompactions, `${compactionsOf(f).length} compactions`)
  assertLog(f, { profile: T.profile.manager })
  await assertStorable(f)
})

test('HLP-FIX-UC-01 manager-28mb written through DSH\'s zstd JSONL persistence: about 28.7 MB on disk, read back whole', {
  skip: process.env[T.heavy.env] === T.heavy.on ? false : T.heavy.skip, timeout: T.heavy.ms,
}, async (t) => {
  const f = manager()
  const stored = await writeAndRead(t, f, T.jsonl.zstd)
  checkStored(stored, f)
  withinTolerance(stored.bytes.length, T.manager.diskBytes, 'bytes on disk')
})
