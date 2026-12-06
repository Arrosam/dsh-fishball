/**
 * HT-SUC: successor-events.js successorEvents(frozen, options) and physicalSeqMap(seqMap, origin)
 * (block B3; ARCHITECTURE.md §2.1, §2.2, §2.4 "Successor events", §5.1 HT-SUC; G0-2). Black box: the
 * module is imported bound to the current DSH and only its exports are observed. The expected successor
 * of each scenario is derived from the contract (b3-fixtures.mjs rows + expectedSuccessor); DSH's own
 * stored-V4 check, Session.create, deriveMessages and core's installDirectReplies judge every output.
 *
 * Techniques: ST (scenarios as states of the source log: split turn, whole turns, legacy turns before the
 * cutover, a first and a second rotation), EP (carried / not-carried event classes, tool pairs, pruned and
 * offloaded results, developer additions, inbox targets, model option partitions, purity), DT (policies
 * 3 x 2; cutover and projection validity -> history-invalid-log; direct-reply eligibility per turn class),
 * BVA (no compaction; first and last carried seq through physicalSeqMap; empty SeqMap), UC (T1 generator
 * logs: legacy turns, a cutover restart, several compactions splitting the latest turn, sends, cards).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { generate } from 'fishball-test-helpers/session-fixture'
import { plain } from './b1-log.mjs'
import { deepFreeze } from './b2-fixtures.mjs'
import {
  REQ, SCENARIOS, UNORDERED, baseOptions, directReplies, dshSession, errorsModule, expectedSuccessor, inboxAfter, modelContext,
  imageOffloadProjection, once, pick, rebindModule, reseedSeqs, scenario, titleData, splitTurn, storable, successorModule, tailOracle,
} from './b3-fixtures.mjs'

const E = REQ.event
const successorEvents = async (frozen, options) => (await successorModule()).successorEvents(frozen, options)

/** Scenario, its requirement-derived expectation and the module's output (a rejection fails each case of the row). */
const built = once(async (name) => {
  const s = await scenario(name)
  const expected = s.rows === undefined ? undefined : await expectedSuccessor(s.events, s.rows, s.options)
  return { s, expected, actual: await successorEvents(structuredClone(s.events), s.options) }
})

/** T1 generator rows: the unit profile with compactions after every turn, never, or every few turns. */
const T1 = Object.freeze({
  'seed 1, unit profile': { seed: 1 },
  'seed 2, compaction after every turn': { seed: 2, compactEvery: 1 },
  'seed 3, no compaction (legacy turns in the tail)': { seed: 3, compactEvery: 1000 },
  'seed 5, compaction every 5 turns, restart every 3': { seed: 5, compactEvery: 5, restartEvery: 3 },
})
const generated = once(async (name) => {
  const f = generate({ profile: 'unit', ...T1[name] })
  const options = baseOptions({ origin: { sessionId: f.header.id } })
  return { f, options, oracle: await tailOracle(f.events), actual: await successorEvents(structuredClone(f.events), options) }
})

const physicalOf = (seqMap, rows, sessionId) => ({
  seqs: rows.filter((r) => r.kind === 'copy').map((r, i) => ({ successorSeq: seqMap.seqs[i].successorSeq, source: { sessionId, seq: r.seq } })),
  turns: plain(seqMap.turns),
})

/** Assert a rejection is HistoryError history-invalid-log. */
async function assertInvalidLog(promise) {
  const { HistoryError } = await errorsModule()
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof HistoryError, 'not a HistoryError: ' + error?.stack)
    assert.equal(error.name, REQ.errorName)
    assert.equal(error.code, REQ.invalidLog)
    return true
  })
}

export function registerSuccessorCases() {
  caseTest('HT-SUC-EP-01', 'exports', 'successor-events.js exports successorEvents and physicalSeqMap', async () => {
    const mod = await successorModule()
    assert.equal(typeof mod.successorEvents, 'function')
    assert.equal(typeof mod.physicalSeqMap, 'function')
  })

  // ============================================================== scenarios (ST, EP)
  for (const name of Object.keys(SCENARIOS)) {
    caseTest('HT-SUC-EP-02', name, name + ': fixture check: the source is a valid DSH log and its requirement-derived successor passes every DSH oracle', async () => {
      const s = await scenario(name)
      const expected = s.rows === undefined ? undefined : await expectedSuccessor(s.events, s.rows, s.options)
      const { Session } = await dshSession()
      Session.create(s.options.origin.sessionId, structuredClone(s.events), undefined, undefined, s.options.projections)
      if (expected === undefined) return
      assert.deepEqual(s.rows.filter((r) => r.kind === 'copy').map((r) => r.seq), (await tailOracle(s.events, s.options.projections)).carried)
      await storable(expected.events, s.options.sessionId)
      assert.deepEqual(await modelContext(s.options.sessionId, expected.events), await modelContext(s.options.origin.sessionId, s.events, s.options.projections))
      assert.deepEqual((await directReplies(s.options.sessionId, expected.events)).appended, [])
    })
    if (!UNORDERED.includes(name)) {
      caseTest('HT-SUC-ST-01', name, name + ': the events equal the contract layout (head, model, inbox seed, cutover, checkpoint, renumbered tail, markers, times)', async () => {
        const { expected, actual } = await built(name)
        assert.deepEqual(plain(actual.events), plain(expected.events))
      })
      caseTest('HT-SUC-ST-02', name, name + ': the SeqMap lists every carried copy (SourceRef through origin) and the dense turn renumbering', async () => {
        const { expected, actual } = await built(name)
        assert.deepEqual(plain(actual.seqMap), plain(expected.seqMap))
      })
    }
    caseTest('HT-SUC-ST-03', name, name + ': DSH\'s stored-V4 check and Session.create accept the successor under an unseeded header', async () => {
      const { s, actual } = await built(name)
      await storable(actual.events, s.options.sessionId)
    })
    caseTest('HT-SUC-ST-04', name, name + ': deriveMessages() of the successor equals the source\'s (node 0 excluded on both sides)', async () => {
      const { s, actual } = await built(name)
      assert.deepEqual(await modelContext(s.options.sessionId, actual.events), await modelContext(s.options.origin.sessionId, s.events, s.options.projections))
    })
    caseTest('HT-SUC-ST-05', name, name + ': installDirectReplies(existingOnly) accepts it, adds no marker, and reads the one fresh cutover', async () => {
      const { s, actual } = await built(name)
      const verdict = await directReplies(s.options.sessionId, actual.events)
      assert.equal(verdict.error, undefined, verdict.error)
      assert.deepEqual(verdict.appended, [])
      const cutovers = actual.events.filter((e) => e.type === E.cutover)
      assert.equal(cutovers.length, 1)
      assert.deepEqual(verdict.cutover, plain(cutovers[0].data))
      assert.equal(cutovers[0].data.sessionId, s.options.sessionId)
    })
    caseTest('HT-SUC-EP-03', name, name + ': the inbox the successor folds to equals the source\'s (valid splices, seeds then claims)', async () => {
      const { s, actual } = await built(name)
      assert.deepEqual(inboxAfter(actual.events), inboxAfter(s.events))
    })
  }

  caseTest('HT-SUC-DT-01', 'two inbox targets', 'messages pending in both targets at the cut are seeded once each as {target, start: 0, inserted}, before the tail', async () => {
    const { s, actual } = await built('two inbox targets pending')
    const { cut } = await tailOracle(s.events)
    const pending = inboxAfter(s.events.slice(0, cut))
    const firstCopy = Math.min(...actual.seqMap.seqs.map((e) => e.successorSeq))
    const seeds = actual.events.filter((e) => e.type === E.splice && e.seq < firstCopy)
    assert.deepEqual(new Set(seeds.map((e) => e.data.target)), new Set(Object.keys(pending)))
    for (const seed of seeds) {
      assert.deepEqual(Object.keys(seed.data).sort(), ['inserted', 'start', 'target'])
      assert.equal(seed.data.start, REQ.inboxStart)
      assert.deepEqual(seed.data.inserted.map((m) => m.id), pending[seed.data.target])
    }
  })

  // ============================================================== options: policies (DT) and model (EP)
  for (const sandbox of REQ.sandbox) {
    for (const approval of REQ.approval) {
      caseTest('HT-SUC-DT-02', sandbox + ' / ' + approval, 'policies {' + sandbox + ', ' + approval + '} are the first two events; DSH accepts the log', async () => {
        const s = splitTurn()
        const options = baseOptions({ policies: { sandbox, approval } })
        const { events } = await successorEvents(s.events, options)
        assert.deepEqual(events.slice(0, 2).map(pick), [{ type: E.sandbox, data: { mode: sandbox } }, { type: E.approval, data: { policy: approval } }])
        await storable(events, options.sessionId)
      })
    }
  }
  for (const [row, model] of [['provider and model', REQ.model], ['with reasoningEffort', REQ.modelWithEffort], ['absent', undefined]]) {
    caseTest('HT-SUC-EP-04', row, 'model ' + row + ': model/selection right after the head turn with data = model, or no model/selection at all', async () => {
      const s = splitTurn()
      const options = baseOptions({ model })
      const { events } = await successorEvents(s.events, options)
      assert.deepEqual(plain(events), plain((await expectedSuccessor(s.events, s.rows, options)).events))
      assert.equal(events.filter((e) => e.type === E.selection).length, model === undefined ? 0 : 1)
    })
  }

  // ============================================================== invalid logs (DT)
  const valid = () => splitTurn()
  for (const [row, source, options, invalid] of [
    ['valid cutover (control)', valid, () => baseOptions(), false],
    ['no cutover record', () => splitTurn({ cutover: false }), () => baseOptions(), true],
    ['cutover version 2', () => splitTurn({ cutover: { version: REQ.cutoverVersion + 1 } }), () => baseOptions(), true],
    ['cutover of another session', () => splitTurn({ cutover: { sessionId: REQ.otherSession } }), () => baseOptions(), true],
    ['cutover naming the new successor id', () => splitTurn({ cutover: { sessionId: REQ.successorId } }), () => baseOptions(), true],
    ['origin names another session', valid, () => baseOptions({ origin: { sessionId: REQ.otherSession } }), true],
    ['image/offload with its projection (control)', () => SCENARIOS['offloaded images'](), async () => baseOptions({ projections: [await imageOffloadProjection()] }), false],
    ['image/offload without its projection', () => SCENARIOS['offloaded images'](), () => baseOptions(), true],
  ]) {
    caseTest('HT-SUC-DT-03', row, row + ' → ' + (invalid ? 'HistoryError history-invalid-log' : 'a successor'), async () => {
      const result = successorEvents((await source()).events, await options())
      if (invalid) await assertInvalidLog(result)
      else assert.ok(Array.isArray((await result).events))
    })
  }

  // ============================================================== pure and deterministic (EP)
  for (const name of ['offloaded images', 'second rotation']) {
    caseTest('HT-SUC-EP-05', name, name + ': deep-frozen input is accepted and unchanged; the same input twice gives deep-equal output', async () => {
      const s = await scenario(name)
      const before = structuredClone(s.events)
      const frozen = deepFreeze(structuredClone(s.events))
      const { projections, ...rest } = s.options
      const options = { ...deepFreeze(structuredClone(rest)), ...(projections ? { projections } : {}) }
      const first = await successorEvents(frozen, options)
      assert.deepEqual(plain(await successorEvents(frozen, options)), plain(first))
      assert.deepEqual(plain(frozen), plain(before))
    })
  }

  // ============================================================== second rotation and physicalSeqMap (ST, BVA)
  caseTest('HT-SUC-ST-06', 'second rotation', 'events the first rotation carried keep their original SourceRef; events new in the frozen log name it', async () => {
    const { s, actual } = await built('second rotation')
    const listed = new Map(s.options.origin.seqMap.seqs.map((e) => [e.successorSeq, e.source]))
    const physical = s.rows.filter((r) => r.kind === 'copy').map((r) => r.seq)
    assert.ok(physical.some((seq) => listed.has(seq)) && physical.some((seq) => !listed.has(seq)), 'fixture: needs both kinds')
    assert.deepEqual(plain(actual.seqMap.seqs.map((e) => e.source)), physical.map((seq) => listed.get(seq) ?? { sessionId: REQ.successorId, seq }))
  })
  const rotations = {
    'first rotation': async () => ({ ...(await built('split turn')) }),
    'second rotation': async () => ({ ...(await built('second rotation')) }),
  }
  for (const [row, get] of Object.entries(rotations)) {
    caseTest('HT-SUC-BVA-01', row, row + ': physicalSeqMap names each carried event by origin.sessionId and its physical seq in the frozen log; turns unchanged; input unchanged', async () => {
      const { s, expected } = await get()
      const { physicalSeqMap } = await successorModule()
      const input = deepFreeze(structuredClone(expected.seqMap))
      const origin = deepFreeze(structuredClone(s.options.origin))
      assert.deepEqual(plain(physicalSeqMap(input, origin)), physicalOf(expected.seqMap, s.rows, s.options.origin.sessionId))
      assert.deepEqual(plain(input), plain(expected.seqMap))
    })
    caseTest('HT-SUC-BVA-02', row, row + ': successorSeqOf(physicalSeqMap(map, origin), origin.sessionId, s) maps every carried seq (first and last included) to its successor seq', async () => {
      const { s, expected } = await get()
      const { physicalSeqMap } = await successorModule()
      const { successorSeqOf } = await rebindModule()
      const map = physicalSeqMap(expected.seqMap, s.options.origin)
      const copies = s.rows.filter((r) => r.kind === 'copy').map((r) => r.seq)
      const got = copies.map((seq) => successorSeqOf(map, s.options.origin.sessionId, seq))
      assert.deepEqual(got, expected.seqMap.seqs.map((e) => e.successorSeq))
    })
  }
  caseTest('HT-SUC-BVA-03', 'empty SeqMap', 'physicalSeqMap of an empty SeqMap is empty', async () => {
    const { physicalSeqMap } = await successorModule()
    assert.deepEqual(plain(physicalSeqMap({ seqs: [], turns: [] }, { sessionId: REQ.successorId, seqMap: { seqs: [], turns: [] } })), { seqs: [], turns: [] })
  })

  // ============================================================== T1 generator logs (UC)
  for (const name of Object.keys(T1)) {
    caseTest('HT-SUC-UC-01', name, name + ': stored-V4 check and Session.create accept the successor; its model context equals the source\'s', async () => {
      const { f, options, actual } = await generated(name)
      await storable(actual.events, options.sessionId)
      assert.deepEqual(await modelContext(options.sessionId, actual.events), await modelContext(f.header.id, f.events))
    })
    caseTest('HT-SUC-UC-02', name, name + ': one fresh cutover after the carried legacy turns; markers = the source\'s carried, unsplit ones; installDirectReplies accepts and adds none', async () => {
      const { f, actual } = await generated(name)
      const verdict = await directReplies(REQ.successorId, actual.events)
      assert.equal(verdict.error, undefined, verdict.error)
      assert.deepEqual(verdict.appended, [])
      const [cutover, ...more] = actual.events.filter((e) => e.type === E.cutover)
      assert.equal(more.length, 0)
      const afterSeq = f.events[f.markers.cutover].data.afterSeq
      for (const { successorSeq, source } of actual.seqMap.seqs) assert.equal(successorSeq < cutover.seq, source.seq <= afterSeq, 'copy of source seq ' + source.seq)
      const toSuccessor = new Map(actual.seqMap.seqs.map((e) => [e.source.seq, e.successorSeq]))
      const turnOf = new Map(actual.seqMap.turns.map((e) => [e.sourceTurn, e.successorTurn]))
      const opener = new Map(f.markers.openers.map((o) => [o.turn, o.seq]))
      const expected = f.markers.directReplies.filter((m) => toSuccessor.has(m.assistantSeq) && toSuccessor.has(opener.get(m.turn)))
        .map((m) => ({ turn: turnOf.get(m.turn), assistantSeq: toSuccessor.get(m.assistantSeq) }))
      assert.deepEqual(actual.events.filter((e) => e.type === E.marker).map((e) => plain(e.data)), expected)
    })
    caseTest('HT-SUC-UC-03', name, name + ': head (policies, empty system head, header and context in force at the cut and Q11 re-seeded state in source seq order (R7), title of the cut event\'s time (no createdAt), model) and a monotone SeqMap of exactly the carried tail', async () => {
      const { f, options, oracle, actual } = await generated(name)
      const { events, seqMap } = actual
      const head = { turn: REQ.headTurn, step: REQ.headStep }
      const latest = (type) => f.events.filter((e) => e.type === type && e.seq < oracle.cut).at(-1)
      const copies = [latest(E.header), latest(E.context), ...reseedSeqs(f.events, oracle.cut).map((seq) => f.events[seq])].filter(Boolean)
        .sort((a, b) => a.seq - b.seq).map(pick)
      const expectedHead = [
        { type: E.sandbox, data: { mode: options.policies.sandbox } }, { type: E.approval, data: { policy: options.policies.approval } },
        { type: E.turnStart, data: { turn: REQ.headTurn } }, { type: E.stepStart, data: head },
        { type: E.system, data: { ...head, message: { id: options.sessionId + REQ.messageIdSeparator + REQ.systemSeq, role: REQ.systemRole, content: [], source: REQ.systemSource } } },
        { type: E.stepEnd, data: head }, ...copies, { type: E.turnEnd, data: { turn: REQ.headTurn, reason: REQ.completed } },
        { type: E.title, data: titleData(f.events[oracle.cut].time) }, { type: E.selection, data: options.model },
      ]
      assert.deepEqual(events.slice(0, expectedHead.length).map(pick), plain(expectedHead))
      assert.deepEqual(seqMap.seqs.map((e) => e.source), oracle.carried.map((seq) => ({ sessionId: f.header.id, seq })))
      seqMap.seqs.forEach(({ successorSeq, source }, i) => {
        if (i > 0) assert.ok(successorSeq > seqMap.seqs[i - 1].successorSeq, 'successor seqs not increasing at ' + i)
        assert.equal(events[successorSeq].type, f.events[source.seq].type, 'type of source seq ' + source.seq)
        assert.equal(events[successorSeq].time, f.events[source.seq].time, 'time of source seq ' + source.seq)
      })
      assert.deepEqual(seqMap.turns.map((e) => e.successorTurn), seqMap.turns.map((_, i) => REQ.firstCarriedTurn + i))
      events.forEach((e, i) => assert.equal(e.seq, i, 'seq not contiguous at ' + i))
    })
  }
}
