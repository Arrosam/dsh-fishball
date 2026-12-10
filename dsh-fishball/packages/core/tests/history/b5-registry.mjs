/**
 * HT-RBD (registry): src/history/rebind.js's REBIND, RebindError, successorSeqOf and createRebindRegistry
 * (docs/design/history-trim/ARCHITECTURE.md §2.2, §2.3 'reopened → rebound', §5.1). Black box: only the
 * exports are observed; the participants here are recording stand-ins.
 *
 * Techniques: EP (REBIND's vocabulary; participant shapes; change shapes), BVA (successorSeqOf at the first
 * and last carried seq, ±1 around them and a gap; createdAt 0 / -1 / 1.5 / MAX_SAFE_INTEGER / +1), DT
 * (participant answers → merged blockers), ST (register → unregister → register again; rebind stops at the
 * first rejection).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { frozenData } from 'fishball-test-helpers/frozen'
import { CREATED_AT, ID, REQ, changeOf, constantsModule, rebindModule, seqMapOf } from './b5-fixtures.mjs'
import { show } from './b2-fixtures.mjs'

/** A recording participant: answers `codes` (an Error is thrown, a function is called) and records each call in `log`. */
function stub(id, log, { codes = [], rebind } = {}) {
  return {
    id,
    async blockers(managerId) {
      log.push(['blockers', id, managerId])
      if (codes instanceof Error) throw codes
      return typeof codes === 'function' ? codes() : codes
    },
    async rebind(change) {
      log.push(['rebind:start', id, change])
      if (rebind) await rebind(change)
      log.push(['rebind:end', id])
    },
  }
}
const registryWith = async (...participants) => {
  const registry = (await rebindModule()).createRebindRegistry()
  for (const p of participants) registry.register(p)
  return registry
}

// successorSeqOf: carried source seqs 3, 4, 8 of ID.from → successor 1, 2, 3; a foreign entry (ID.other seq 5 → 90).
const MAP = seqMapOf(ID.from)
const SEQ_ROWS = [
  ['first carried seq 3', 3, 1], ['carried seq 4', 4, 2], ['last carried seq 8', 8, 3],
  ['gap 5 (the foreign entry\'s seq) floors to 4', 5, 2], ['gap 7 (last - 1) floors to 4', 7, 2],
  ['last + 1 = 9 floors to 8', 9, 3], ['far above, 10000', 10000, 3],
  ['first - 1 = 2 is below every carried seq', 2, 0], ['0, below every carried seq', 0, 0],
]

export function registerRebindRegistryCases() {
  // ============================================================== REBIND and RebindError (EP)
  caseTest('HT-RBD-EP-01', 'REBIND', 'REBIND is deep-frozen data holding exactly the participant ids, the blocker codes and error.unmapped; it is the same object as HISTORY.rebind', async () => {
    const { REBIND } = await rebindModule()
    assert.equal((await constantsModule()).HISTORY.rebind, REBIND, 'HISTORY.rebind is not rebind.js\'s REBIND')
    frozenData.assertDeepFrozen(REBIND, 'REBIND')
    assert.deepEqual({ ...REBIND.participant }, { ...REQ.participant })
    assert.deepEqual({ ...REBIND.blocker }, { ...REQ.blocker })
    assert.equal(REBIND.error.unmapped, REQ.error.unmapped)
  })
  caseTest('HT-RBD-EP-02', 'RebindError', 'RebindError is an Error subclass carrying its code', async () => {
    const { RebindError } = await rebindModule()
    assert.equal(typeof RebindError, 'function')
    assert.ok(RebindError.prototype instanceof Error)
    const thrown = (await rebindModule()).successorSeqOf.bind(undefined, { seqs: [], turns: [] }, ID.from, 1)
    assert.throws(thrown, (error) => error instanceof RebindError && error instanceof Error && error.code === REQ.error.unmapped)
  })

  // ============================================================== successorSeqOf (BVA)
  for (const [row, seq, expected] of SEQ_ROWS) {
    caseTest('HT-RBD-BVA-01', row, 'successorSeqOf(map, from, ' + seq + ') = ' + expected, async () => {
      assert.equal((await rebindModule()).successorSeqOf(MAP, ID.from, seq), expected)
    })
  }
  caseTest('HT-RBD-BVA-01', 'order does not matter', 'successorSeqOf answers every row the same over the reversed entry array', async () => {
    const { successorSeqOf } = await rebindModule()
    const reversed = { ...MAP, seqs: [...MAP.seqs].reverse() }
    for (const [row, seq, expected] of SEQ_ROWS) assert.equal(successorSeqOf(reversed, ID.from, seq), expected, row)
  })
  caseTest('HT-RBD-BVA-01', 'below a successor seq 0', 'below every carried seq when the smallest carried entry maps to 0 → -1 (that successorSeq - 1)', async () => {
    const map = { seqs: [{ successorSeq: 0, source: { sessionId: ID.from, seq: 10 } }], turns: [] }
    const { successorSeqOf } = await rebindModule()
    assert.equal(successorSeqOf(map, ID.from, 9), -1)
    assert.equal(successorSeqOf(map, ID.from, 10), 0)
    assert.equal(successorSeqOf(map, ID.from, 11), 0)
  })
  caseTest('HT-RBD-BVA-01', 'foreign entries only count for their session', 'from = the foreign session: its one entry (seq 5 → 90) maps 5 → 90, 6 → 90, 4 → 89', async () => {
    const { successorSeqOf } = await rebindModule()
    assert.deepEqual([5, 6, 4].map((seq) => successorSeqOf(MAP, ID.other, seq)), [90, 90, 89])
  })
  for (const [row, map, from] of [
    ['no entry of from', MAP, ID.to],
    ['empty seqs', { seqs: [], turns: [] }, ID.from],
  ]) {
    caseTest('HT-RBD-EP-03', row, 'successorSeqOf with ' + row + ' throws RebindError ' + REQ.error.unmapped, async () => {
      const { successorSeqOf, RebindError } = await rebindModule()
      assert.throws(() => successorSeqOf(map, from, 4), (error) => error instanceof RebindError && error.code === REQ.error.unmapped)
    })
  }

  // ============================================================== createRebindRegistry: register (EP, ST)
  caseTest('HT-RBD-EP-04', 'shape', 'createRebindRegistry() is a frozen {register, blockers, rebind}; a new registry answers no blockers', async () => {
    const registry = (await rebindModule()).createRebindRegistry()
    assert.ok(Object.isFrozen(registry))
    assert.deepEqual(Object.keys(registry).sort(), ['blockers', 'rebind', 'register'])
    assert.deepEqual(await registry.blockers(ID.from), [])
    await registry.rebind(changeOf())
  })
  const ok = () => stub('fbtest-p', [])
  for (const [row, participant] of [
    ['missing id', (() => { const { id, ...p } = ok(); return p })()],
    ['empty id', { ...ok(), id: '' }],
    ['numeric id', { ...ok(), id: 7 }],
    ['blockers not a function', { ...ok(), blockers: [] }],
    ['rebind not a function', { ...ok(), rebind: undefined }],
    ['no participant', undefined],
  ]) {
    caseTest('HT-RBD-EP-05', row, 'register with ' + row + ' throws TypeError; nothing is registered', async () => {
      const registry = (await rebindModule()).createRebindRegistry()
      assert.throws(() => registry.register(participant), TypeError)
      assert.deepEqual(await registry.blockers(ID.from), [])
    })
  }
  caseTest('HT-RBD-EP-05', 'duplicate id', 'a second participant with a registered id throws TypeError; the first stays the only one called', async () => {
    const log = []
    const registry = await registryWith(stub('fbtest-a', log, { codes: ['fbtest-x'] }))
    assert.throws(() => registry.register(stub('fbtest-a', log, { codes: ['fbtest-y'] })), TypeError)
    assert.deepEqual(await registry.blockers(ID.from), ['fbtest-x'])
    assert.equal(log.length, 1)
  })
  caseTest('HT-RBD-ST-01', 'register → unregister → again', 'unregister stops the calls and is idempotent; the id can then be registered again, and the old unregister (called again) leaves the new one', async () => {
    const log = []
    const registry = (await rebindModule()).createRebindRegistry()
    const off = registry.register(stub('fbtest-a', log, { codes: ['fbtest-old'] }))
    assert.equal(typeof off, 'function')
    off()
    off()
    assert.deepEqual(await registry.blockers(ID.from), [])
    await registry.rebind(changeOf())
    assert.deepEqual(log, [], 'an unregistered participant was called')
    registry.register(stub('fbtest-a', log, { codes: ['fbtest-new'] }))
    off()
    assert.deepEqual(await registry.blockers(ID.from), ['fbtest-new'])
  })

  // ============================================================== blockers (EP, DT)
  for (const managerId of ['', undefined, null, 7]) {
    caseTest('HT-RBD-EP-06', 'managerId ' + show(managerId), 'blockers(' + show(managerId) + ') rejects TypeError and calls no participant', async () => {
      const log = []
      const registry = await registryWith(stub('fbtest-a', log))
      await assert.rejects(registry.blockers(managerId), TypeError)
      assert.deepEqual(log, [])
    })
  }
  const BAD = new Error('fbtest participant failure')
  const DT = [
    ['all empty', [[], []], []],
    ['one code', [['fbtest-x'], []], ['fbtest-x']],
    ['merged in first-seen order, distinct', [['fbtest-b', 'fbtest-a'], ['fbtest-a', 'fbtest-c'], []], ['fbtest-b', 'fbtest-a', 'fbtest-c']],
    ['a duplicate within one participant', [['fbtest-x', 'fbtest-x']], ['fbtest-x']],
    ['one rejects, the next still runs', [BAD, ['fbtest-y']], [REQ.blocker.participantFailed, 'fbtest-y']],
    ['one throws synchronously, the next still runs', [() => { throw BAD }, ['fbtest-y']], [REQ.blocker.participantFailed, 'fbtest-y']],
    ['two fail: one failure code', [['fbtest-x'], BAD, BAD], ['fbtest-x', REQ.blocker.participantFailed]],
  ]
  for (const [row, answers, expected] of DT) {
    caseTest('HT-RBD-DT-01', row, 'participants answering ' + answers.map((a) => a instanceof Error || typeof a === 'function' ? 'failure' : show(a)).join(', ') + ' → blockers ' + show(expected), async () => {
      const log = []
      const participants = answers.map((codes, i) => {
        const p = stub('fbtest-p' + i, log, { codes })
        // A synchronous throw from blockers itself (not a rejected promise).
        if (typeof codes === 'function') p.blockers = (managerId) => { log.push(['blockers', p.id, managerId]); return codes() }
        return p
      })
      const registry = await registryWith(...participants)
      assert.deepEqual(await registry.blockers(ID.from), expected)
      assert.deepEqual(log, participants.map((p) => ['blockers', p.id, ID.from]), 'every participant is asked once, in registration order, with managerId')
    })
  }

  // ============================================================== rebind (EP, BVA, ST)
  const VALID = [
    ['createdAt 0', changeOf(ID.from, ID.to, { createdAt: 0 })],
    ['createdAt MAX_SAFE_INTEGER', changeOf(ID.from, ID.to, { createdAt: Number.MAX_SAFE_INTEGER })],
    ['empty seqMap', changeOf(ID.from, ID.to, { seqMap: { seqs: [], turns: [] } })],
  ]
  for (const [row, change] of VALID) {
    caseTest('HT-RBD-BVA-02', row, 'rebind with ' + row + ' calls each participant with the change', async () => {
      const log = []
      const registry = await registryWith(stub('fbtest-a', log), stub('fbtest-b', log))
      await registry.rebind(change)
      assert.deepEqual(log.filter(([kind]) => kind === 'rebind:start').map(([, id, c]) => [id, c]), [['fbtest-a', change], ['fbtest-b', change]])
    })
  }
  const omit = (value, key) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key))
  const INVALID = [
    ['from === to', changeOf(ID.from, ID.from)],
    ['empty from', changeOf('', ID.to)],
    ['empty to', changeOf(ID.from, '')],
    ['numeric to', changeOf(ID.from, 7)],
    ['missing from', omit(changeOf(), 'from')],
    ['missing createdAt', omit(changeOf(), 'createdAt')],
    ['createdAt -1', changeOf(ID.from, ID.to, { createdAt: -1 })],
    ['createdAt 1.5', changeOf(ID.from, ID.to, { createdAt: 1.5 })],
    ['createdAt MAX_SAFE_INTEGER + 1', changeOf(ID.from, ID.to, { createdAt: Number.MAX_SAFE_INTEGER + 1 })],
    ['createdAt a string', changeOf(ID.from, ID.to, { createdAt: String(CREATED_AT) })],
    ['missing seqMap', omit(changeOf(), 'seqMap')],
    ['seqMap without turns', changeOf(ID.from, ID.to, { seqMap: { seqs: [] } })],
    ['seqMap with a negative successorSeq', changeOf(ID.from, ID.to, { seqMap: { seqs: [{ successorSeq: -1, source: { sessionId: ID.from, seq: 1 } }], turns: [] } })],
    ['no change', undefined],
  ]
  for (const [row, change] of INVALID) {
    caseTest('HT-RBD-EP-07', row, 'rebind with ' + row + ' rejects and calls no participant', async () => {
      const log = []
      const registry = await registryWith(stub('fbtest-a', log))
      await assert.rejects(registry.rebind(change))
      assert.deepEqual(log, [])
    })
  }
  caseTest('HT-RBD-ST-02', 'sequential, in order', 'rebind runs the participants one after another in registration order: each starts after the previous one settled', async () => {
    const log = []
    const slow = (change) => new Promise((resolve) => setTimeout(resolve, 20, change))
    const registry = await registryWith(stub('fbtest-a', log, { rebind: slow }), stub('fbtest-b', log, { rebind: slow }), stub('fbtest-c', log))
    await registry.rebind(changeOf())
    assert.deepEqual(log.map(([kind, id]) => kind + ' ' + id), ['rebind:start fbtest-a', 'rebind:end fbtest-a', 'rebind:start fbtest-b', 'rebind:end fbtest-b', 'rebind:start fbtest-c', 'rebind:end fbtest-c'])
  })
  caseTest('HT-RBD-ST-02', 'first rejection stops', 'a participant rejecting rejects rebind; the later participants are not called; a retry runs the earlier ones again', async () => {
    const log = []
    let fail = true
    const registry = await registryWith(stub('fbtest-a', log), stub('fbtest-b', log, { rebind: async () => { if (fail) throw BAD } }), stub('fbtest-c', log))
    await assert.rejects(registry.rebind(changeOf()))
    assert.deepEqual(log.filter(([kind]) => kind === 'rebind:start').map(([, id]) => id), ['fbtest-a', 'fbtest-b'])
    fail = false
    log.length = 0
    await registry.rebind(changeOf())
    assert.deepEqual(log.filter(([kind]) => kind === 'rebind:start').map(([, id]) => id), ['fbtest-a', 'fbtest-b', 'fbtest-c'])
  })
}