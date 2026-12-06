/**
 * HT-COV: coverage.js (block B1), black box against docs/design/history-trim/ARCHITECTURE.md §2.1, §2.2
 * ("B1 builders": identity, completed compaction, boundary, undefined, covered originals, covered,
 * after) and the plan's "retention boundary" (README.md). The implementation is never read; logs are
 * small synthetic DSH logs from b1-log.mjs, each accepted by DSH's Session.create first.
 *
 * coverage(events, previous, origin) -> { covered, boundary: {compactionId, endSeq, settledSeq}, after } | undefined
 *
 * Techniques: DT (bracket kind x settled attempt; later brackets after a completed one; previous
 * compaction id), BVA (no compaction, settled at endSeq+1, first settled event, range merging and
 * sorting, empty coverage), EP (SourceRef identity through origin.seqMap), ST (repeated compactions,
 * first trim over earlier checkpoints, second trim, pruned results live or shadowed, a turn split by
 * the compaction, direct-reply records, cutover and program dispatches across the boundary).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { BRACKET, FIX, Log, originOf, plain, ref, span, text } from './b1-log.mjs'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')
const coverageFn = async () => (await importBound(path.join(CORE, 'src', 'history', 'coverage.js'))).coverage

/** Requirement-side values of these cases. */
const REQ = Object.freeze({
  compactionId: (n) => 'cmp-' + n,
  olderCompaction: 'cmp-0',
  empty: Object.freeze({ sources: [] }),
  ask: Object.freeze(['first ask', 'second ask', 'third ask', 'fourth ask']),
  answer: Object.freeze(['first answer', 'second answer', 'third answer', 'fourth answer']),
  calling: 'let me look',
  readArgs: Object.freeze({ path: 'notes.md' }),
  sendArgs: Object.freeze({ message: 'sent from a program' }),
  carriedBase: 50,
  settle: Object.freeze({ message: 'message', attempt: 'attempt' }),
})

const settleWith = (b, how) => how === REQ.settle.message ? b.say(REQ.answer[2]) : b.attempt()

/**
 * The shared log: turn 1 (system head, owner ask, answer), turn 2 (ask, a tool step whose result can be
 * pruned, a final answer) and the open turn 3 (step 1, owner ask), where compactions then run.
 */
function base(b, { prune = false } = {}) {
  const t1 = b.exchange(REQ.ask[0], REQ.answer[0])
  const t2 = { start: b.turnStart(), step1: b.stepStart(), user: b.user(REQ.ask[1]) }
  t2.tooling = b.say([text(REQ.calling), b.callBlock(FIX.tool.other, REQ.readArgs)])
  t2.call = b.call(FIX.tool.other, REQ.readArgs).seq
  t2.result = b.result(FIX.callPrefix + b.calls)
  t2.step1End = b.stepEnd()
  t2.step2 = b.stepStart()
  if (prune) t2.pruned = b.prune(t2.result)
  t2.reply = b.say(REQ.answer[1])
  t2.step2End = b.stepEnd()
  t2.end = b.turnEnd()
  const t3 = { start: b.turnStart(), step: b.stepStart(), user: b.user(REQ.ask[2]) }
  return {
    t1, t2, t3,
    /** Everything turns 1-2 hold, except the head (and the pruned copy, a replacement). */
    whole: span(t1.start, t2.end).filter((seq) => seq !== t1.head && seq !== t2.pruned),
    originals: [t1.user, t1.reply, t2.user, t2.tooling, t2.result, t2.reply],
    range: [t1.user, t2.reply],
  }
}

const key = (r) => r.sessionId + '#' + r.seq
const expand = (sources) => sources.flatMap((r) => span(r.fromSeq, r.toSeq).map((seq) => key({ sessionId: r.sessionId, seq })))
const sorted = (seqs) => [...seqs].sort((a, b) => a - b)

/**
 * after.sources holds exactly the expected refs plus previous.sources, as canonical ranges: sorted by
 * sessionId then fromSeq, overlapping or adjacent ranges merged.
 */
function assertSources(sources, refs, previous) {
  assert.ok(Array.isArray(sources), 'after.sources is not an array')
  assert.deepEqual(new Set(expand(sources)), new Set([...refs.map(key), ...expand(previous.sources ?? [])]), 'after.sources covers other refs')
  sources.forEach((range, i) => {
    assert.ok(range.fromSeq <= range.toSeq, 'range ' + JSON.stringify(range))
    const before = sources[i - 1]
    if (!before) return
    assert.ok(before.sessionId < range.sessionId || (before.sessionId === range.sessionId && range.fromSeq > before.toSeq + 1),
      'ranges not sorted or not merged: ' + JSON.stringify([before, range]))
  })
}

/**
 * One case: build the log, run coverage, compare. expect is undefined (nothing new) or
 * { boundary, covered: seqs, refs: covered originals' SourceRefs, sources?: literal after.sources }.
 */
async function check(b, expect, previous = REQ.empty, origin = originOf()) {
  const events = await b.valid()
  const out = (await coverageFn())(events, previous, origin)
  if (expect === undefined) return assert.equal(out, undefined)
  assert.ok(out, 'coverage returned undefined')
  assert.deepEqual(plain(out.boundary), expect.boundary)
  assert.deepEqual(out.covered.map((event) => event.seq), sorted(expect.covered), 'covered seqs')
  out.covered.forEach((event) => assert.deepEqual(plain(event), plain(events[event.seq]), 'covered event ' + event.seq + ' differs from the log'))
  assert.equal(out.after?.lastCompactionId, expect.boundary.compactionId)
  if (expect.sources) assert.deepEqual(plain(out.after.sources), expect.sources)
  assertSources(out.after.sources, expect.refs, previous)
}

/** The decision-table log: base, then tokens (BRACKET names or a settle) in order inside turn 3. */
function scripted(tokens) {
  const b = new Log()
  const fixture = base(b)
  const brackets = []
  const settles = []
  for (const token of tokens) {
    if (Object.values(REQ.settle).includes(token)) { settles.push(settleWith(b, token)); continue }
    const kind = BRACKET[token]
    const id = REQ.compactionId(brackets.length + 1)
    brackets.push({ id, ...b.compaction(id, kind, kind.checkpoint ? fixture.range : undefined) })
  }
  const first = brackets[0]
  const expect = {
    boundary: { compactionId: first.id, endSeq: first.end, settledSeq: settles.find((seq) => seq > first.end) },
    covered: fixture.whole, refs: fixture.originals.map((seq) => ref(seq)),
  }
  return { b, expect }
}

export function registerCoverageCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)
  const S = REQ.settle

  // ============================================================== DT: bracket kind x settled attempt
  const kinds = [
    ['completed', true], ['aborted', false], ['failed', false], ['failedAfterCheckpoint', false], ['foreign', false],
  ]
  for (const [kind, boundary] of kinds) {
    for (const [settled, tail] of [['settled message', [S.message]], ['settled attempt', [S.attempt]], ['not settled', []]]) {
      const defined = boundary && tail.length > 0
      t('HT-COV-DT-01', kind + ' x ' + settled, 'a ' + kind + ' compaction, ' + settled + ': ' + (defined ? 'boundary with the settled seq' : 'undefined'), async () => {
        const { b, expect } = scripted([kind, ...tail])
        await check(b, defined ? expect : undefined)
      })
    }
  }

  // ============================================================== DT: later brackets after a completed one
  for (const [row, tokens, defined] of [
    ['later failed', ['completed', 'failed', S.message], true],
    ['later aborted (no checkpoint)', ['completed', 'aborted', S.message], true],
    ['later foreign end', ['completed', 'foreign', S.message], true],
    ['settled, then a later start without end', ['completed', S.message, 'open'], false],
    ['later start without end, then settled', ['completed', 'open', S.message], false],
  ]) {
    t('HT-COV-DT-02', row, 'completed, then ' + row + ': ' + (defined ? 'the completed one stays the boundary' : 'undefined (in progress or crashed)'), async () => {
      const { b, expect } = scripted(tokens)
      await check(b, defined ? expect : undefined)
    })
  }

  // ============================================================== DT: previous.lastCompactionId
  for (const [row, lastCompactionId, defined] of [['same id', REQ.compactionId(1), false], ['older id', REQ.olderCompaction, true], ['absent', undefined, true]]) {
    t('HT-COV-DT-03', row, 'previous.lastCompactionId ' + row + ': ' + (defined ? 'coverage computed' : 'undefined (already covered)'), async () => {
      const { b, expect } = scripted(['completed', S.message])
      await check(b, defined ? expect : undefined, { sources: [], ...(lastCompactionId ? { lastCompactionId } : {}) })
    })
  }

  // ============================================================== BVA: boundary and settled attempt
  t('HT-COV-BVA-01', 'no compaction', 'a log without any compaction is undefined', async () => {
    const b = new Log()
    base(b)
    settleWith(b, S.message)
    await check(b, undefined)
  })
  t('HT-COV-BVA-01', 'settled at endSeq+1', 'an assistant message right after compaction/end gives settledSeq = endSeq + 1', async () => {
    const { b, expect } = scripted(['completed', S.message])
    assert.equal(expect.boundary.settledSeq, expect.boundary.endSeq + 1)
    await check(b, expect)
  })
  t('HT-COV-BVA-01', 'first settled', 'an attempt then a message: settledSeq is the attempt (the first)', async () => {
    const { b, expect } = scripted(['completed', S.attempt, S.message])
    await check(b, expect)
  })
  t('HT-COV-BVA-01', 'settled only before', 'assistant messages only before the compaction: undefined', async () => {
    const { b } = scripted(['completed'])
    b.user(REQ.ask[3])
    await check(b, undefined)
  })

  // ============================================================== BVA: after.sources ranges, empty coverage
  const B = FIX.session
  for (const [row, previous, sources, drop] of [
    ['no previous', REQ.empty, [[B, 3, 4], [B, 9, 10], [B, 12, 12], [B, 15, 15]], []],
    ['adjacent previous merges', { sources: [{ sessionId: B, fromSeq: 5, toSeq: 8 }] }, [[B, 3, 10], [B, 12, 12], [B, 15, 15]], []],
    ['gap of one stays apart', { sources: [{ sessionId: B, fromSeq: 6, toSeq: 7 }] }, [[B, 3, 4], [B, 6, 7], [B, 9, 10], [B, 12, 12], [B, 15, 15]], []],
    ['other session sorts first', { sources: [{ sessionId: FIX.sortsFirst, fromSeq: 1, toSeq: 2 }] },
      [[FIX.sortsFirst, 1, 2], [B, 3, 4], [B, 9, 10], [B, 12, 12], [B, 15, 15]], []],
    ['overlapping previous drops covered refs', { sources: [{ sessionId: B, fromSeq: 4, toSeq: 11 }] }, [[B, 3, 12], [B, 15, 15]], [4, 9, 10]],
  ]) {
    t('HT-COV-BVA-02', row, 'after.sources with ' + row + ' is ' + JSON.stringify(sources), async () => {
      const { b, expect } = scripted(['completed', S.message])
      const fixtureOf = (seqs) => expect.covered.filter((seq) => !seqs.includes(seq))
      // Dropping an assistant drops its step's log-only pairs too (seqs 1, 5: turn 1 step 1; 8, 11, 13: turn 2 step 1).
      const pairs = drop.length ? [1, 5, 8, 11, 13] : []
      const literal = sources.map(([sessionId, fromSeq, toSeq]) => ({ sessionId, fromSeq, toSeq }))
      const refs = expect.refs.filter((r) => !drop.includes(r.seq))
      await check(b, { ...expect, covered: fixtureOf([...drop, ...pairs]), refs, sources: literal }, previous)
    })
  }
  for (const [row, previous] of [
    ['previous covers every original', { sources: [{ sessionId: B, fromSeq: 3, toSeq: 15 }] }],
    ['previous covers them in pieces', { sources: [{ sessionId: B, fromSeq: 3, toSeq: 4 }, { sessionId: B, fromSeq: 9, toSeq: 15 }] }],
  ]) {
    t('HT-COV-BVA-03', row, 'a new completed compaction with nothing new covered (' + row + ') is undefined', async () => {
      const { b } = scripted(['completed', S.message])
      await check(b, undefined, previous)
    })
  }

  // ============================================================== EP: identity through origin.seqMap
  const carried = [[3, ref(REQ.carriedBase, FIX.carriedFrom)], [4, ref(REQ.carriedBase + 1, FIX.carriedFrom)]]
  const mapped = (seq) => carried.find(([s]) => s === seq)?.[1] ?? ref(seq)
  for (const [row, previous, dropped] of [
    ['carried refs', REQ.empty, []],
    ['previous names the carried original', { sources: [{ sessionId: FIX.carriedFrom, fromSeq: REQ.carriedBase, toSeq: REQ.carriedBase }] }, [3]],
    ['previous names only the physical seq', { sources: [{ sessionId: FIX.session, fromSeq: 3, toSeq: 3 }] }, []],
  ]) {
    t('HT-COV-EP-01', row, 'origin.seqMap: ' + row + ' (dedupe by original SourceRef, never by physical seq)', async () => {
      const { b, expect } = scripted(['completed', S.message])
      const refs = expect.refs.filter((r) => !dropped.includes(r.seq)).map((r) => mapped(r.seq))
      await check(b, { ...expect, covered: expect.covered.filter((seq) => !dropped.includes(seq)), refs }, previous, originOf(carried))
    })
  }
  t('HT-COV-EP-01', 'sorted', 'carried refs sort before the current session and merge: [b0 50-51, b1 9-10, b1 12, b1 15]', async () => {
    const { b, expect } = scripted(['completed', S.message])
    const sources = [[FIX.carriedFrom, 50, 51], [B, 9, 10], [B, 12, 12], [B, 15, 15]].map(([sessionId, fromSeq, toSeq]) => ({ sessionId, fromSeq, toSeq }))
    await check(b, { ...expect, refs: expect.refs.map((r) => mapped(r.seq)), sources }, REQ.empty, originOf(carried))
  })

  // ============================================================== ST: repeated compactions and ancestry
  /** turns 1-2, C1 in turn 3 (shadowing turns 1-2), turn 3's answer, then C2 in turn 4 shadowing C1's checkpoint and turn 3. */
  function repeated() {
    const b = new Log()
    const t1 = b.exchange(REQ.ask[0], REQ.answer[0])
    const t2 = b.exchange(REQ.ask[1], REQ.answer[1])
    const t3 = { start: b.turnStart(), step: b.stepStart(), user: b.user(REQ.ask[2]) }
    const c1 = b.compaction(REQ.compactionId(1), BRACKET.completed, [t1.user, t2.reply])
    Object.assign(t3, { reply: b.say(REQ.answer[2]), stepEnd: b.stepEnd(), end: b.turnEnd() })
    const t4 = { start: b.turnStart(), step: b.stepStart(), user: b.user(REQ.ask[3]) }
    const c2 = b.compaction(REQ.compactionId(2), BRACKET.completed, [c1.checkpoint, t3.reply])
    const settled = b.say(REQ.answer[3])
    const boundary = { compactionId: REQ.compactionId(2), endSeq: c2.end, settledSeq: settled }
    const early = [t1.start, t1.user, t1.reply, t1.end, t2.start, t2.user, t2.reply, t2.end, t1.start + 1, t1.end - 1, t2.start + 1, t2.end - 1]
    const late = [t3.start, t3.step, t3.user, t3.reply, t3.stepEnd, t3.end]
    return { b, boundary, early, late, originals: { early: [t1.user, t1.reply, t2.user, t2.reply], late: [t3.user, t3.reply] } }
  }
  t('HT-COV-ST-01', 'first trim', 'first trim after two compactions: the latest is the boundary and covers the originals behind the earlier checkpoint (not the checkpoint)', async () => {
    const r = repeated()
    await check(r.b, { boundary: r.boundary, covered: [...r.early, ...r.late], refs: [...r.originals.early, ...r.originals.late].map((seq) => ref(seq)) })
  })
  t('HT-COV-ST-02', 'second trim', 'previous covers the first compaction: only the newly shadowed originals and their pairs', async () => {
    const r = repeated()
    const previous = { sources: r.originals.early.map((seq) => ({ sessionId: FIX.session, fromSeq: seq, toSeq: seq })), lastCompactionId: REQ.compactionId(1) }
    await check(r.b, { boundary: r.boundary, covered: r.late, refs: r.originals.late.map((seq) => ref(seq)) }, previous)
  })
  t('HT-COV-ST-03', 'nothing new', 'previous covers every original behind the latest checkpoint: undefined', async () => {
    const r = repeated()
    const all = [...r.originals.early, ...r.originals.late]
    await check(r.b, undefined, { sources: all.map((seq) => ({ sessionId: FIX.session, fromSeq: seq, toSeq: seq })), lastCompactionId: REQ.compactionId(1) })
  })

  // ============================================================== ST: pruned results, split pairs, split turns
  /** base with an optional pruned result, then C1 over range in turn 3 and a settled answer. */
  function trimmed(range, options) {
    const b = new Log()
    const f = base(b, options)
    const c = b.compaction(REQ.compactionId(1), BRACKET.completed, range(f))
    const boundary = { compactionId: REQ.compactionId(1), endSeq: c.end, settledSeq: settleWith(b, S.message) }
    return { b, f, boundary }
  }
  t('HT-COV-ST-04', 'pruned result live', 'a pruned tool/result whose replacement is still on the surface is not covered; its call (pair of a covered assistant) is', async () => {
    const { b, f, boundary } = trimmed((x) => [x.t1.user, x.t2.tooling], { prune: true })
    const { t1, t2 } = f
    const originals = [t1.user, t1.reply, t2.user, t2.tooling]
    const covered = [t1.start, t1.start + 1, t1.end - 1, t1.end, t2.start, t2.step1, t2.call, t2.step1End, t2.end, ...originals]
    await check(b, { boundary, covered, refs: originals.map((seq) => ref(seq)) })
  })
  t('HT-COV-ST-04', 'pruned result shadowed', 'a pruned replacement shadowed by the checkpoint contributes the original result (never the copy)', async () => {
    const { b, f, boundary } = trimmed((x) => x.range, { prune: true })
    await check(b, { boundary, covered: f.whole, refs: f.originals.map((seq) => ref(seq)) })
  })
  t('HT-COV-ST-05', 'turn split', 'the compaction shadows turn 3\'s owner message but not its answer: the message and turn 3\'s brackets are covered, its step is not', async () => {
    const { b, f, boundary } = trimmed((x) => [x.t1.user, x.t3.user])
    b.stepEnd()
    const turnEnd = b.turnEnd()
    const originals = [...f.originals, f.t3.user]
    await check(b, { boundary, covered: [...f.whole, f.t3.start, f.t3.user, turnEnd], refs: originals.map((seq) => ref(seq)) })
  })

  // ============================================================== ST: direct-reply records, cutover, program dispatches
  t('HT-COV-ST-06', 'records and dispatches', 'the cutover, markers of covered assistants and dispatches under covered calls are pairs; those of live ones are not', async () => {
    const b = new Log()
    const cutover = b.cutover()
    const t1 = b.exchange(REQ.ask[0], REQ.answer[0])
    const m1 = b.marker(t1.reply, 1)
    const t2 = { start: b.turnStart(), step1: b.stepStart(), user: b.user(REQ.ask[1]) }
    t2.tooling = b.say([text(REQ.calling), b.callBlock(FIX.tool.program, REQ.readArgs)])
    const program = b.call(FIX.tool.program, REQ.readArgs)
    const sent = b.ptc(program.callId, FIX.tool.send, REQ.sendArgs, { meta: { [FIX.tool.meta]: REQ.sendArgs.message } })
    t2.result = b.result(program.callId)
    t2.step1End = b.stepEnd()
    b.stepStart()
    t2.reply = b.say([text(REQ.answer[1]), b.callBlock(FIX.tool.program, REQ.readArgs)])
    const live = b.call(FIX.tool.program, REQ.readArgs)
    b.ptc(live.callId, FIX.tool.other, REQ.readArgs)
    b.result(live.callId)
    b.stepEnd()
    t2.end = b.turnEnd()
    b.marker(t2.reply, 2)
    b.turnStart()
    b.stepStart()
    b.user(REQ.ask[2])
    const c = b.compaction(REQ.compactionId(1), BRACKET.completed, [t1.user, t2.result])
    const boundary = { compactionId: REQ.compactionId(1), endSeq: c.end, settledSeq: settleWith(b, S.message) }
    const originals = [t1.user, t1.reply, t2.user, t2.tooling, t2.result]
    const covered = [cutover, t1.start, t1.start + 1, t1.end - 1, t1.end, m1, t2.start, t2.step1, program.seq, sent.start, sent.done, t2.step1End, t2.end, ...originals]
    await check(b, { boundary, covered, refs: originals.map((seq) => ref(seq)) })
  })
}
