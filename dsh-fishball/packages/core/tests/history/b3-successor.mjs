/**
 * HT-SUC: successorEvents(frozen, options) and physicalSeqMap(seqMap, origin) (successor-events.js), black box
 * against ARCHITECTURE.md §2.6. Each scenario's expected successor comes from the contract (b3-fixtures.mjs rows +
 * expectedSuccessor); DSH's stored-V4 check, Session.create, deriveMessages, the inbox fold and core's
 * installDirectReplies judge every output. Techniques: ST (scenarios), EP (options, purity), DT (invalid logs),
 * BVA (physicalSeqMap at the first and last carried seq; empty), UC (T1 generator logs).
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

/** Scenario, its requirement-derived expectation and the module's output. */
const built = once(async (name) => {
  const s = await scenario(name)
  const expected = s.rows === undefined ? undefined : await expectedSuccessor(s.events, s.rows, s.options)
  return { s, expected, actual: await successorEvents(structuredClone(s.events), s.options) }
})

/**
 * The T1 generator row: every opener and reply once (legacy sends, a retracted send, the cutover restart, eligible
 * and ineligible turns, a failed call and its Retry, cards) and no compaction, so the legacy turns stay in the tail.
 */
const T1 = Object.freeze({
  'seed 3, no compaction (legacy turns in the tail)': { seed: 3, compactEvery: 1000 },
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

/** DSH's oracles over a successor of source s: storable, the same model context and inbox, one fresh cutover installDirectReplies accepts without adding a marker. */
async function assertDshAccepts(s, events) {
  const { sessionId, origin, projections } = s.options
  await storable(events, sessionId)
  assert.deepEqual(await modelContext(sessionId, events), await modelContext(origin.sessionId, s.events, projections), 'model context')
  assert.deepEqual(inboxAfter(events), inboxAfter(s.events), 'inbox')
  const verdict = await directReplies(sessionId, events)
  assert.equal(verdict.error, undefined, verdict.error)
  assert.deepEqual(verdict.appended, [])
  const cutovers = events.filter((e) => e.type === E.cutover)
  assert.equal(cutovers.length, 1)
  assert.deepEqual(verdict.cutover, plain(cutovers[0].data))
  assert.equal(cutovers[0].data.sessionId, sessionId)
}

export function registerSuccessorCases() {
  for (const name of Object.keys(SCENARIOS)) {
    const exact = !UNORDERED.includes(name)
    caseTest('HT-SUC-ST-01', name, name + ': ' + (exact ? 'the events and SeqMap equal the contract layout (head, model, inbox seed, cutover, checkpoint, renumbered tail, markers, times; SourceRefs through origin) and ' : '') + 'DSH accepts the successor (stored-V4, Session.create, model context, inbox, direct replies)', async () => {
      const { s, expected, actual } = await built(name)
      const { Session } = await dshSession()
      Session.create(s.options.origin.sessionId, structuredClone(s.events), undefined, undefined, s.options.projections)
      if (exact) {
        assert.deepEqual(s.rows.filter((r) => r.kind === 'copy').map((r) => r.seq), (await tailOracle(s.events, s.options.projections)).carried, 'fixture: rows vs the cut rule')
        assert.deepEqual(plain(actual.events), plain(expected.events))
        assert.deepEqual(plain(actual.seqMap), plain(expected.seqMap))
      }
      await assertDshAccepts(s, actual.events)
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

  // ============================================================== options: policies and model (EP)
  caseTest('HT-SUC-DT-02', 'policies', 'policies other than the manager\'s are the first two events; DSH accepts the log', async () => {
    const [sandbox, approval] = [REQ.sandbox.at(-1), REQ.approval.at(-1)]
    const options = baseOptions({ policies: { sandbox, approval } })
    const { events } = await successorEvents(splitTurn().events, options)
    assert.deepEqual(events.slice(0, 2).map(pick), [{ type: E.sandbox, data: { mode: sandbox } }, { type: E.approval, data: { policy: approval } }])
    await storable(events, options.sessionId)
  })
  for (const [row, model] of [['with reasoningEffort', REQ.modelWithEffort], ['absent', undefined]]) {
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
  for (const [row, source, options] of [
    ['no cutover record', () => splitTurn({ cutover: false }), () => baseOptions()],
    ['cutover version 2', () => splitTurn({ cutover: { version: REQ.cutoverVersion + 1 } }), () => baseOptions()],
    ['cutover of another session', () => splitTurn({ cutover: { sessionId: REQ.otherSession } }), () => baseOptions()],
    ['cutover naming the new successor id', () => splitTurn({ cutover: { sessionId: REQ.successorId } }), () => baseOptions()],
    ['origin names another session', valid, () => baseOptions({ origin: { sessionId: REQ.otherSession } })],
    ['image/offload without its projection', () => SCENARIOS['offloaded images'](), () => baseOptions()],
  ]) {
    caseTest('HT-SUC-DT-03', row, row + ' → HistoryError history-invalid-log', async () => {
      await assertInvalidLog(successorEvents((await source()).events, await options()))
    })
  }

  caseTest('HT-SUC-EP-05', 'second rotation', 'deep-frozen input is accepted and unchanged; the same input twice gives deep-equal output', async () => {
    const s = await scenario('second rotation')
    const before = structuredClone(s.events)
    const frozen = deepFreeze(structuredClone(s.events))
    const options = deepFreeze(structuredClone(s.options))
    const first = await successorEvents(frozen, options)
    assert.deepEqual(plain(await successorEvents(frozen, options)), plain(first))
    assert.deepEqual(plain(frozen), plain(before))
  })

  // ============================================================== physicalSeqMap (BVA)
  for (const name of ['split turn', 'second rotation']) {
    caseTest('HT-SUC-BVA-01', name, name + ': physicalSeqMap names each carried event by origin.sessionId and its physical seq (input unchanged), and successorSeqOf maps every carried seq (first and last included) back to its successor seq', async () => {
      const { s, expected } = await built(name)
      const { physicalSeqMap } = await successorModule()
      const { successorSeqOf } = await rebindModule()
      const input = deepFreeze(structuredClone(expected.seqMap))
      const map = physicalSeqMap(input, deepFreeze(structuredClone(s.options.origin)))
      assert.deepEqual(plain(map), physicalOf(expected.seqMap, s.rows, s.options.origin.sessionId))
      assert.deepEqual(plain(input), plain(expected.seqMap))
      const copies = s.rows.filter((r) => r.kind === 'copy').map((r) => r.seq)
      assert.deepEqual(copies.map((seq) => successorSeqOf(map, s.options.origin.sessionId, seq)), expected.seqMap.seqs.map((e) => e.successorSeq))
    })
  }
  caseTest('HT-SUC-BVA-03', 'empty SeqMap', 'physicalSeqMap of an empty SeqMap is empty', async () => {
    const { physicalSeqMap } = await successorModule()
    assert.deepEqual(plain(physicalSeqMap({ seqs: [], turns: [] }, { sessionId: REQ.successorId, seqMap: { seqs: [], turns: [] } })), { seqs: [], turns: [] })
  })

  // ============================================================== T1 generator logs (UC)
  for (const name of Object.keys(T1)) {
    caseTest('HT-SUC-UC-01', name, name + ': DSH accepts the successor with the source\'s model context; head (policies, empty system head, header, context and Q11 state in source seq order, title of the cut event\'s time, model); a monotone SeqMap of exactly the carried tail; one fresh cutover after the carried legacy turns and the carried unsplit markers', async () => {
      const f = generate({ profile: 'unit', ...T1[name] })
      const options = baseOptions({ origin: { sessionId: f.header.id } })
      const oracle = await tailOracle(f.events)
      const { events, seqMap } = await successorEvents(structuredClone(f.events), options)
      await storable(events, options.sessionId)
      assert.deepEqual(await modelContext(options.sessionId, events), await modelContext(f.header.id, f.events))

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

      const verdict = await directReplies(REQ.successorId, events)
      assert.equal(verdict.error, undefined, verdict.error)
      assert.deepEqual(verdict.appended, [])
      const [cutover, ...more] = events.filter((e) => e.type === E.cutover)
      assert.equal(more.length, 0)
      const afterSeq = f.events[f.markers.cutover].data.afterSeq
      for (const { successorSeq, source } of seqMap.seqs) assert.equal(successorSeq < cutover.seq, source.seq <= afterSeq, 'copy of source seq ' + source.seq)
      const toSuccessor = new Map(seqMap.seqs.map((e) => [e.source.seq, e.successorSeq]))
      const turnOf = new Map(seqMap.turns.map((e) => [e.sourceTurn, e.successorTurn]))
      const opener = new Map(f.markers.openers.map((o) => [o.turn, o.seq]))
      const markers = f.markers.directReplies.filter((m) => toSuccessor.has(m.assistantSeq) && toSuccessor.has(opener.get(m.turn)))
        .map((m) => ({ turn: turnOf.get(m.turn), assistantSeq: toSuccessor.get(m.assistantSeq) }))
      assert.deepEqual(events.filter((e) => e.type === E.marker).map((e) => plain(e.data)), markers)
    })
  }
}
