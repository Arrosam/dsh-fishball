/**
 * HT-CON: src/history constants.js (HISTORY), config.js (Config) and schema.js (the six file schemas), black box
 * against ARCHITECTURE.md §2.1 and §2.3. Techniques: ST (the transition table), DT (Config per stored value),
 * EP/BVA (valid and invalid shapes, naturals at 0 / -1 / 1.5, versions 0 / 1 / 2).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { frozenData } from 'fishball-test-helpers/frozen'
import { moduleOf, show } from './b2-fixtures.mjs'

/** The contract as the requirements state it; never read from the implementation. */
const REQ = Object.freeze({
  /** The success path in order; done ends it. */
  success: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged', 'published', 'done']),
  terminal: Object.freeze(['done', 'rolled-back']),
  /** Unknown states fail closed (§2.1). */
  notStates: Object.freeze(['backed-up', 'paused', 'idle']),
  fencedAction: 'stageSuccessor',
  successor: Object.freeze({ headTurn: 1, headStep: 1, systemSource: 'system-prompt' }),
  /** The native operational state compared at the hand-off (§2.5 I3). */
  operationalState: Object.freeze(['goal', 'plan', 'permissions', 'todos', 'inbox', 'worktree']),
  reseed: Object.freeze({ all: Object.freeze(['goal/change', 'plan/mode']), latest: Object.freeze(['permission/preset', 'todo/write', 'working-directory/change']) }),
  checkpointSource: 'compact-checkpoint',
})
const ALL_STATES = Object.freeze([...REQ.success, ...REQ.terminal.filter((s) => !REQ.success.includes(s))])
const STEPPING = Object.freeze(REQ.success.filter((s) => !REQ.terminal.includes(s)))

// Fixtures (test data shaped by §2.1).
const omit = (value, key) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key))
const SOURCE = Object.freeze({ sessionId: 'src-1', seq: 0 })
const COVERAGE = Object.freeze({ sources: [{ sessionId: 'src-1', fromSeq: 0, toSeq: 40 }], lastCompactionId: 'cmp-1' })
const SEQMAP = Object.freeze({ seqs: [{ successorSeq: 0, source: { sessionId: 'src-1', seq: 41 } }], turns: [{ sourceTurn: 7, successorTurn: 1 }] })
const MANIFEST = Object.freeze({
  generation: 1, previous: 'src-1', current: 'succ-1', frozenHead: 120,
  archives: [{ sessionId: 'arc-1', digest: 'sha-arc-1', messages: 12 }], seqMap: 'seqmap.json', coverage: COVERAGE, createdAt: 1765000000000,
})
const JOURNAL = Object.freeze({
  version: 1, generation: 1, state: 'pending', sourceSessionId: 'src-1', trigger: { compactionId: 'cmp-1', endSeq: 100 }, archives: [], updatedAt: 1765000000000,
})
const OPTIONAL = Object.freeze({
  frozenHead: 120, plannedDigest: 'sha-plan',
  successor: { sessionId: 'succ-1', stagedHead: 30, digest: 'sha-succ' },
  frozen: { head: 120, bytes: 2048, sha256: 'cd'.repeat(32) },
  failure: { code: 'history-id-conflict', at: 'archived' },
})
const ARCHIVE = Object.freeze({ sessionId: 'arc-1', intent: true, staged: true, verified: true, digest: 'sha-arc-1' })

export function registerContractCases() {
  const history = async () => (await moduleOf('constants')).HISTORY
  const accepts = async (name, value) => {
    const schema = (await moduleOf('schema'))[name]
    let out
    assert.doesNotThrow(() => { out = schema(value) }, name + ' refused ' + show(value))
    return out
  }
  /** Each [row, value, ok] of a table as one case. */
  const table = (id, name, rows) => {
    for (const [row, value, ok] of rows) {
      caseTest(id, row, name + ' ' + (ok ? 'accepts' : 'refuses') + ' ' + row, async () => {
        if (ok) return assert.deepEqual(await accepts(name, value), value, name + ' did not return the value')
        const schema = (await moduleOf('schema'))[name]
        assert.throws(() => schema(value), undefined, name + ' accepted ' + show(value))
      })
    }
  }

  // ============================================================== HISTORY
  caseTest('HT-CON-EP-01', 'frozen', 'HISTORY is exported as deep-frozen data (no function, every object frozen)', async () => {
    frozenData.assertDeepFrozen(await history(), 'HISTORY')
  })
  caseTest('HT-CON-ST-02', 'transitions', 'HISTORY.state is exactly the 9 states; transitions has one row per stepping state, each to the next success state with a distinct non-empty action; fenced runs stageSuccessor', async () => {
    const h = await history()
    assert.deepEqual(Object.values(h.state).sort(), [...ALL_STATES].sort())
    assert.deepEqual(Object.keys(h.transitions).sort(), [...STEPPING].sort())
    for (const state of STEPPING) {
      const entry = h.transitions[state]
      assert.ok(typeof entry.action === 'string' && entry.action.length > 0, state + ' action')
      assert.equal(entry.next, REQ.success[REQ.success.indexOf(state) + 1], state + ' next')
    }
    const actions = Object.values(h.transitions).map((entry) => entry.action)
    assert.equal(new Set(actions).size, actions.length, actions.join(', '))
    assert.equal(h.transitions.fenced.action, REQ.fencedAction)
  })
  caseTest('HT-CON-EP-11', 'successor', 'HISTORY.successor is {headTurn 1, headStep 1, systemSource system-prompt, reseed {all, latest}, state [goal, plan, permissions, todos, inbox, worktree]}; checkpointSource compact-checkpoint', async () => {
    const h = await history()
    const { reseed, state, ...rest } = h.successor
    assert.deepEqual([...state], [...REQ.operationalState])
    assert.deepEqual(rest, { ...REQ.successor })
    // The order of the latest kinds is not part of the contract (re-seeded events keep log order).
    assert.deepEqual({ all: [...reseed.all].sort(), latest: [...reseed.latest].sort() }, { all: [...REQ.reseed.all].sort(), latest: [...REQ.reseed.latest] })
    assert.equal(h.checkpointSource, REQ.checkpointSource)
  })

  // ============================================================== config.js (DT)
  for (const [row, stored, enabled] of [
    ['absent', {}, true], ['false', { enabled: false }, false], ['true', { enabled: true }, true],
    ['malformed 0', { enabled: 0 }, true], ['malformed string false', { enabled: 'false' }, true],
  ]) {
    caseTest('HT-CON-DT-02', row, 'Config(' + show(stored) + ') reads enabled ' + enabled + ' without throwing', async () => {
      const { Config } = await moduleOf('config')
      let out
      assert.doesNotThrow(() => { out = Config(stored) })
      assert.deepEqual({ ...out }, { enabled })
    })
  }
  caseTest('HT-CON-BVA-02', 'undefined', 'Config(undefined) does not throw', async () => {
    const { Config } = await moduleOf('config')
    assert.doesNotThrow(() => Config(undefined))
  })

  // ============================================================== schema.js (EP, BVA); PointerSchema is HT-JNL-DT-01's readPointer table
  table('HT-CON-BVA-04', 'SourceRefSchema', [
    ['seq 0', SOURCE, true],
    ['missing seq', omit(SOURCE, 'seq'), false],
    ['empty sessionId', { ...SOURCE, sessionId: '' }, false],
    ['seq -1', { ...SOURCE, seq: -1 }, false],
    ['seq 1.5', { ...SOURCE, seq: 1.5 }, false],
  ])
  table('HT-CON-EP-16', 'CoverageSchema', [
    ['empty sources', { sources: [] }, true],
    ['sources with lastCompactionId', COVERAGE, true],
    ['missing sources', { lastCompactionId: 'cmp-1' }, false],
    ['source without toSeq', { sources: [omit(COVERAGE.sources[0], 'toSeq')] }, false],
    ['non-string lastCompactionId', { ...COVERAGE, lastCompactionId: 5 }, false],
  ])
  table('HT-CON-BVA-05', 'SeqMapSchema', [
    ['empty seqs and turns', { seqs: [], turns: [] }, true],
    ['one seq and one turn', SEQMAP, true],
    ['missing seqs', omit(SEQMAP, 'seqs'), false],
    ['missing turns', omit(SEQMAP, 'turns'), false],
    ['successorSeq -1', { ...SEQMAP, seqs: [{ ...SEQMAP.seqs[0], successorSeq: -1 }] }, false],
    ['source without sessionId', { ...SEQMAP, seqs: [{ ...SEQMAP.seqs[0], source: { seq: 3 } }] }, false],
    ['sourceTurn -1', { ...SEQMAP, turns: [{ sourceTurn: -1, successorTurn: 1 }] }, false],
  ])
  table('HT-CON-EP-17', 'ManifestSchema', [
    ['complete manifest', MANIFEST, true],
    ...Object.keys(MANIFEST).map((key) => ['missing ' + key, omit(MANIFEST, key), false]),
    ['empty seqMap', { ...MANIFEST, seqMap: '' }, false],
    ['archive without digest', { ...MANIFEST, archives: [omit(MANIFEST.archives[0], 'digest')] }, false],
  ])
  table('HT-CON-EP-18', 'JournalSchema', [
    ['required fields only', JOURNAL, true],
    ['every optional field', { ...JOURNAL, ...OPTIONAL, archives: [ARCHIVE] }, true],
    ...Object.keys(JOURNAL).map((key) => ['missing ' + key, omit(JOURNAL, key), false]),
  ])
  table('HT-CON-BVA-06', 'JournalSchema', [
    ['version 0', { ...JOURNAL, version: 0 }, false],
    ['version 2', { ...JOURNAL, version: 2 }, false],
    ['version "1"', { ...JOURNAL, version: '1' }, false],
    ['generation 0', { ...JOURNAL, generation: 0 }, true],
    ['generation -1', { ...JOURNAL, generation: -1 }, false],
    ['generation 1.5', { ...JOURNAL, generation: 1.5 }, false],
    ['empty sourceSessionId', { ...JOURNAL, sourceSessionId: '' }, false],
    ['trigger endSeq 0', { ...JOURNAL, trigger: { compactionId: 'cmp-1', endSeq: 0 } }, true],
    ['trigger endSeq -1', { ...JOURNAL, trigger: { compactionId: 'cmp-1', endSeq: -1 } }, false],
    ['trigger empty compactionId', { ...JOURNAL, trigger: { compactionId: '', endSeq: 1 } }, false],
    ['updatedAt -1', { ...JOURNAL, updatedAt: -1 }, false],
    ['frozenHead 0', { ...JOURNAL, frozenHead: 0 }, true],
    ['frozenHead -1', { ...JOURNAL, frozenHead: -1 }, false],
    ['successor stagedHead -1', { ...JOURNAL, successor: { sessionId: 'succ-1', stagedHead: -1 } }, false],
    ['frozen {head} only', { ...JOURNAL, frozen: { head: 120 } }, true],
    ['frozen bytes 1.5', { ...JOURNAL, frozen: { ...OPTIONAL.frozen, bytes: 1.5 } }, false],
    ['frozen sha256 empty', { ...JOURNAL, frozen: { ...OPTIONAL.frozen, sha256: '' } }, false],
  ])
  caseTest('HT-CON-EP-19', 'states', 'JournalSchema accepts each of the 9 states and refuses backed-up, paused and idle', async () => {
    for (const state of ALL_STATES) await accepts('JournalSchema', { ...JOURNAL, state })
    const { JournalSchema } = await moduleOf('schema')
    for (const state of REQ.notStates) assert.throws(() => JournalSchema({ ...JOURNAL, state }), undefined, state)
  })
  const archive = (patch) => ({ ...JOURNAL, archives: [patch] })
  table('HT-CON-DT-03', 'JournalSchema', [
    ['archive intent only', archive({ sessionId: 'arc-1', intent: true }), true],
    ['archive intent false', archive({ sessionId: 'arc-1', intent: false }), false],
    ['archive without sessionId', archive({ intent: true }), false],
    ['archive staged false', archive({ sessionId: 'arc-1', intent: true, staged: false }), false],
    ['archive verified false', archive({ sessionId: 'arc-1', intent: true, verified: false }), false],
    ['archive empty digest', archive({ sessionId: 'arc-1', intent: true, digest: '' }), false],
  ])
  caseTest('HT-CON-EP-20', 'absent optionals', 'JournalSchema leaves absent optional fields absent', async () => {
    const out = await accepts('JournalSchema', { ...JOURNAL })
    for (const key of Object.keys(OPTIONAL)) assert.equal(out[key], undefined, key)
  })
  table('HT-CON-DT-04', 'JournalSchema', [
    ['successor id only', { ...JOURNAL, successor: { sessionId: 'succ-1' } }, true],
    ['successor without sessionId', { ...JOURNAL, successor: { stagedHead: 3 } }, false],
    ...Object.keys(OPTIONAL.failure).map((key) => ['failure without ' + key, { ...JOURNAL, failure: omit(OPTIONAL.failure, key) }, false]),
    ['failure code not a log code', { ...JOURNAL, failure: { code: 'history-made-up', at: 'archived' } }, false],
    ['failure at paused (not a state)', { ...JOURNAL, failure: { code: 'history-id-conflict', at: 'paused' } }, false],
  ])
  caseTest('HT-CON-DT-04', 'every log code', 'JournalSchema accepts a failure with each HISTORY.logCode value', async () => {
    for (const code of Object.values((await history()).logCode)) await accepts('JournalSchema', { ...JOURNAL, failure: { code, at: 'fenced' } })
  })
}
