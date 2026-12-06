/**
 * HT-CON: the history-trim contracts block (docs/design/history-trim/ARCHITECTURE.md §2; the block's
 * relayed requirements). Black box: the modules are imported with fishball-test-helpers/bind (config.js
 * and schema.js use the DSH peer @deepseek-ai/schemastery) and only their exports are observed; no
 * implementation source is read.
 *
 * src/history/constants.js  HISTORY (deep-frozen data)
 * src/history/config.js     Config (the preset row's schemastery schema), HISTORY_CONFIG
 * src/history/schema.js     PointerSchema, SourceRefSchema, CoverageSchema, SeqMapSchema, ManifestSchema,
 *                           JournalSchema: calling one validates (throws on invalid) and returns the value
 * src/history/types.js      JSDoc typedefs only: no runtime export
 *
 * Techniques: EP (each vocabulary, valid vs invalid shapes), BVA (naturals at 0 / -1 / 1.5, empty
 * strings, version 0 / 1 / 2), DT (failure policy per phase, the fence's defer, Config per stored value), ST (the
 * transition table walked state by state: every state's next edge and failure edge; §2.10's v3 table).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { frozenData } from 'fishball-test-helpers/frozen'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')
const moduleOf = (name) => importBound(path.join(CORE, 'src', 'history', name + '.js'))

/** The contract as the requirements state it; never read from the implementation. */
const REQ = Object.freeze({
  /** The success path in order; 'done' ends it (§2.10 "States": add and switch only, nothing retired or cleaned). */
  success: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged',
    'published', 'done']),
  /** States with no transition entry (done keeps two failure edges in journal.js, HT-JNL-ST-01, but no table row). */
  terminal: Object.freeze(['done', 'rolled-back', 'paused']),
  /** v2's states that v3 withdrew (§2.10 supersedes reopened … cleaned). */
  withdrawnStates: Object.freeze(['reopened', 'rebound', 'retired', 'complete', 'cleaned']),
  /** An earlier build's state a journal may still hold: readable (HISTORY.legacyStates), never in the table (§2.10 round 4). */
  legacyStates: Object.freeze(['backed-up']),
  /** No failure policy per state any more: settle alone decides (round 4). */
  withdrawnPolicy: 'onFailure',
  /** The fenced span's one step (no backup step since the owner's decision after review 4). */
  fencedAction: 'stageSuccessor',
  /** Failure policy by phase (decision table, §2.10 table): before published roll back; published flips back
   * unless the successor was written; the fence step (archive-verified → fenced) defers, never cancels. */
  /** recovery.js settle's state groups (lead's v3 contract): published is in none (its rows depend on the pointer). */
  recovery: Object.freeze({
    reuseArchives: Object.freeze(['pending', 'planned', 'archived', 'archive-verified']),
    fenced: Object.freeze(['fenced', 'successor-staged']),
    terminal: Object.freeze(['done', 'rolled-back', 'paused']),
  }),
  row: Object.freeze({ id: 'history-trim', name: 'fishball-core/history-trim', service: 'fishballHistoryTrim' }),
  firstGeneration: 0,
  journalVersion: 1,
  pointer: Object.freeze({ sessionId: 'sessionId', generation: 'generation', manifest: 'manifest' }),
  files: Object.freeze({ directory: 'history', journal: 'journal.json', manifest: 'manifest.json', seqMap: 'seqmap.json' }),
  logPrefix: 'history-',
  logCodes: Object.freeze(['history-search-disabled', 'history-id-conflict', 'history-pointer-unknown', 'history-owner-gap', 'history-pointer-moved']),
  /** logCode keys of v2's delete guards, withdrawn with them (§2.10 I1). */
  withdrawnLogKeys: Object.freeze(['removeRefused', 'notOwned', 'rollbackInterrupted']),
  logKeys: Object.freeze({ ownerGap: 'history-owner-gap', pointerMoved: 'history-pointer-moved' }),
  compactionEnd: 'compaction/end',
  /** Names that moved to direct-reply.js's DIRECT (a later block): no longer in HISTORY.event, and no HISTORY.block. */
  withdrawnEvents: Object.freeze(['stepStart', 'stepEnd', 'assistantMessage', 'settledAttempt']),
  withdrawnBlock: 'block',
  /** Q11: the state re-seeded from before the cut (every goal change; the last of each other kind); the title is HISTORY.title's (Q6, HT-AEV / HT-ATT). */
  successor: Object.freeze({ headTurn: 1, headStep: 1, systemSource: 'system-prompt' }),
  /** The native operational state compared at the hand-off (DSH session projection keys, round 4). */
  operationalState: Object.freeze(['goal', 'plan', 'permissions', 'todos', 'inbox', 'worktree']),
  reseed: Object.freeze({ all: Object.freeze(['goal/change']), latest: Object.freeze(['permission/preset', 'todo/write', 'working-directory/change']) }),
  checkpointSource: 'compact-checkpoint',
  config: Object.freeze({ enabled: 'enabled', defaultEnabled: true }),
  schemas: Object.freeze(['PointerSchema', 'SourceRefSchema', 'CoverageSchema', 'SeqMapSchema', 'ManifestSchema', 'JournalSchema']),
})
const ALL_STATES = Object.freeze([...REQ.success, ...REQ.terminal.filter((s) => !REQ.success.includes(s))])
/** The 7 states with a transition: the success path without its terminal end. */
const STEPPING = Object.freeze(REQ.success.filter((s) => !REQ.terminal.includes(s)))
const recoveryOf = (state) => Object.keys(REQ.recovery).find((group) => REQ.recovery[group].includes(state))
const GROUPED = Object.freeze(Object.values(REQ.recovery).flat())

// Fixtures (test data shaped by §2.1).
const omit = (value, key) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key))
const show = (value) => value === undefined ? 'undefined' : JSON.stringify(value)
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
  frozen: { head: 120, digest: 'sha-frozen', bytes: 2048, sha256: 'cd'.repeat(32) },
  /** Legacy (an older core's journal): read, never written. */
  backup: { path: 'history/1/backup/log.jsonl', bytes: 2048, sha256: 'ab'.repeat(32) },
  failure: { code: 'history-id-conflict', at: 'archived' },
})
const ARCHIVE = Object.freeze({ sessionId: 'arc-1', intent: true, staged: true, verified: true, digest: 'sha-arc-1' })
const JOURNAL_FULL = Object.freeze({ ...JOURNAL, ...OPTIONAL, archives: [ARCHIVE] })

export function registerContractCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)
  const history = async () => (await moduleOf('constants')).HISTORY
  const schemas = () => moduleOf('schema')
  const accepts = async (name, value) => {
    const schema = (await schemas())[name]
    assert.equal(typeof schema, 'function', name + ' is not callable')
    let out
    assert.doesNotThrow(() => { out = schema(value) }, name + ' refused ' + show(value))
    return out
  }
  const refuses = async (name, value) => {
    const schema = (await schemas())[name]
    assert.equal(typeof schema, 'function', name + ' is not callable')
    assert.throws(() => schema(value), undefined, name + ' accepted ' + show(value))
  }
  /** Each [row, value, ok] of a table as one case. */
  const table = (id, name, rows) => {
    for (const [row, value, ok] of rows) {
      t(id, row, name + ' ' + (ok ? 'accepts' : 'refuses') + ' ' + row, async () => {
        if (!ok) return refuses(name, value)
        assert.deepEqual(await accepts(name, value), value, name + ' did not return the value')
      })
    }
  }

  // ============================================================== constants.js: HISTORY vocabulary (EP)
  t('HT-CON-EP-01', 'frozen', 'HISTORY is exported as deep-frozen data (no function, every object frozen)', async () => {
    const h = await history()
    assert.equal(typeof h, 'object')
    frozenData.assertDeepFrozen(h, 'HISTORY')
  })
  t('HT-CON-EP-03', 'no failure policies', 'HISTORY has no onFailure and no transition row carries one; HISTORY.legacyStates is [backed-up], in no transition', async () => {
    const h = await history()
    assert.equal(Object.hasOwn(h, REQ.withdrawnPolicy), false, 'HISTORY.' + REQ.withdrawnPolicy)
    for (const [state, entry] of Object.entries(h.transitions)) assert.equal(Object.hasOwn(entry, REQ.withdrawnPolicy), false, state + '.' + REQ.withdrawnPolicy)
    assert.deepEqual([...h.legacyStates], [...REQ.legacyStates])
    for (const legacy of REQ.legacyStates) assert.ok(!Object.hasOwn(h.transitions, legacy) && !Object.values(h.transitions).some((entry) => entry.next === legacy), legacy + ' in the table')
  })

  // ============================================================== transitions: the state machine (ST, DT)
  for (const state of STEPPING) {
    const next = REQ.success[REQ.success.indexOf(state) + 1]
    t('HT-CON-ST-02', state, state + ' → next ' + next + ' with a non-empty action name', async () => {
      const entry = (await history()).transitions[state]
      assert.ok(entry, 'no entry for ' + state)
      assert.equal(typeof entry.action, 'string')
      assert.ok(entry.action.length > 0, 'empty action')
      assert.equal(entry.next, next)
    })
  }
  t('HT-CON-ST-04', 'domain', 'HISTORY.state is exactly the 10 states (no backed-up), the table has one row per stepping state, every next is a state, and fenced runs stageSuccessor (no backUp step)', async () => {
    const h = await history()
    const states = Object.values(h.state)
    assert.deepEqual([...states].sort(), [...ALL_STATES].sort())
    assert.deepEqual(Object.keys(h.transitions).sort(), [...STEPPING].sort())
    for (const [state, entry] of Object.entries(h.transitions)) assert.ok(states.includes(entry.next), state + '.next ' + entry.next)
    assert.equal(h.transitions.fenced.action, REQ.fencedAction)
  })
  t('HT-CON-ST-05', 'actions', 'the 7 action names are distinct', async () => {
    const actions = Object.values((await history()).transitions).map((entry) => entry.action)
    assert.equal(new Set(actions).size, actions.length, actions.join(', '))
  })

  // ============================================================== recovery: settle's state groups
  t('HT-CON-EP-04', 'groups', 'HISTORY.recovery has exactly the groups reuseArchives, fenced, terminal', async () => {
    assert.deepEqual(Object.keys((await history()).recovery).sort(), Object.keys(REQ.recovery).sort())
  })
  t('HT-CON-EP-05', 'partition', 'the recovery groups are disjoint and hold every state but published', async () => {
    const all = Object.values((await history()).recovery).flat()
    assert.equal(all.length, GROUPED.length, all.join(', '))
    assert.deepEqual([...all].sort(), [...GROUPED].sort())
  })
  for (const state of ALL_STATES) {
    const group = recoveryOf(state)
    t('HT-CON-ST-06', state, 'recovery group of ' + state + ' is ' + (group ?? 'none'), async () => {
      const { recovery } = await history()
      assert.deepEqual(Object.keys(recovery).filter((key) => recovery[key]?.includes(state)), group ? [group] : [])
    })
  }

  // ============================================================== the rest of HISTORY (EP, BVA)
  t('HT-CON-EP-06', 'row', 'HISTORY.row is {id history-trim, name fishball-core/history-trim, service fishballHistoryTrim}', async () => {
    assert.deepEqual({ ...(await history()).row }, { ...REQ.row })
  })
  t('HT-CON-BVA-01', 'generation', 'HISTORY.firstGeneration is 0 and HISTORY.journalVersion is 1', async () => {
    const h = await history()
    assert.equal(h.firstGeneration, REQ.firstGeneration)
    assert.equal(h.journalVersion, REQ.journalVersion)
  })
  t('HT-CON-EP-07', 'pointer', 'HISTORY.pointer names the fields sessionId, generation and manifest', async () => {
    assert.deepEqual({ ...(await history()).pointer }, { ...REQ.pointer })
  })
  for (const [key, value] of Object.entries(REQ.files)) {
    t('HT-CON-EP-08', key, 'HISTORY.files.' + key + ' is ' + value, async () => {
      assert.equal((await history()).files?.[key], value)
    })
  }
  t('HT-CON-EP-09', 'logCode', 'HISTORY.logCode values are distinct history-* strings including search-disabled, id-conflict, pointer-unknown, owner-gap and pointer-moved; ownerGap / pointerMoved keyed so; no removeRefused, notOwned, rollbackInterrupted', async () => {
    const { logCode } = await history()
    const codes = Object.values(logCode)
    assert.ok(codes.length > 0)
    for (const code of codes) assert.ok(typeof code === 'string' && code.startsWith(REQ.logPrefix), show(code))
    assert.equal(new Set(codes).size, codes.length)
    for (const code of REQ.logCodes) assert.ok(codes.includes(code), code)
    for (const [key, code] of Object.entries(REQ.logKeys)) assert.equal(logCode[key], code, 'logCode.' + key)
    for (const key of REQ.withdrawnLogKeys) assert.equal(Object.hasOwn(logCode, key), false, 'logCode.' + key)
  })
  t('HT-CON-EP-10', 'event', 'HISTORY.event.compactionEnd is compaction/end; DIRECT\'s names (step, assistant message, settled attempt, block) are not in HISTORY', async () => {
    const h = await history()
    assert.equal(h.event.compactionEnd, REQ.compactionEnd)
    for (const key of REQ.withdrawnEvents) assert.equal(Object.hasOwn(h.event, key), false, 'HISTORY.event.' + key)
    assert.equal(Object.hasOwn(h, REQ.withdrawnBlock), false, 'HISTORY.' + REQ.withdrawnBlock)
  })
  t('HT-CON-EP-11', 'successor', 'HISTORY.successor is {headTurn 1, headStep 1, systemSource system-prompt, reseed {all: goal/change, latest: permission/preset, todo/write, working-directory/change}, state [goal, plan, permissions, todos, inbox, worktree]} and checkpointSource compact-checkpoint', async () => {
    const h = await history()
    const { reseed, state, ...rest } = h.successor
    assert.deepEqual([...state], [...REQ.operationalState])
    assert.deepEqual(rest, { ...REQ.successor })
    // The order of the latest kinds is not part of the contract (re-seeded events keep log order).
    assert.deepEqual({ all: [...reseed.all], latest: [...reseed.latest].sort() }, { all: [...REQ.reseed.all], latest: [...REQ.reseed.latest] })
    assert.equal(h.checkpointSource, REQ.checkpointSource)
  })

  // ============================================================== config.js (EP, DT)
  t('HT-CON-EP-12', 'HISTORY_CONFIG', 'HISTORY_CONFIG is {enabled: \'enabled\', defaultEnabled: true}', async () => {
    assert.deepEqual({ ...(await moduleOf('config')).HISTORY_CONFIG }, { ...REQ.config })
  })
  for (const [row, stored, enabled] of [
    ['absent', {}, true], ['false', { enabled: false }, false], ['true', { enabled: true }, true],
    ['undefined', { enabled: undefined }, true],
    ['malformed no', { enabled: 'no' }, true], ['malformed 0', { enabled: 0 }, true], ['malformed null', { enabled: null }, true],
    ['malformed string false', { enabled: 'false' }, true], ['malformed 1', { enabled: 1 }, true], ['malformed object', { enabled: {} }, true],
  ]) {
    t('HT-CON-DT-02', row, 'Config(' + show(stored) + ') reads enabled ' + enabled + ' without throwing', async () => {
      const { Config } = await moduleOf('config')
      let out
      assert.doesNotThrow(() => { out = Config(stored) })
      assert.deepEqual({ ...out }, { enabled })
    })
  }
  t('HT-CON-BVA-02', 'undefined', 'Config(undefined) does not throw', async () => {
    const { Config } = await moduleOf('config')
    assert.doesNotThrow(() => Config(undefined))
  })

  // ============================================================== types.js
  t('HT-CON-EP-13', 'types', 'types.js imports and has no runtime export', async () => {
    assert.deepEqual(Object.keys(await moduleOf('types')), [])
  })

  // ============================================================== schema.js (EP, BVA)
  t('HT-CON-EP-14', 'exports', 'schema.js exports the six schemas as callables', async () => {
    const mod = await schemas()
    for (const name of REQ.schemas) assert.equal(typeof mod[name], 'function', name)
  })

  // PointerSchema: the old {sessionId} pointer and the extended one.
  t('HT-CON-EP-15', 'old pointer', 'PointerSchema accepts the old {sessionId} pointer and adds no generation other than 0', async () => {
    const out = await accepts('PointerSchema', { sessionId: 'mgr-1' })
    assert.equal(out.sessionId, 'mgr-1')
    assert.ok(out.generation === undefined || out.generation === REQ.firstGeneration, show(out.generation))
  })
  table('HT-CON-BVA-03', 'PointerSchema', [
    ['generation 0', { sessionId: 'mgr-1', generation: 0 }, true],
    ['generation 1 with manifest', { sessionId: 'mgr-1', generation: 1, manifest: 'history/1/manifest.json' }, true],
    ['missing sessionId', { generation: 1 }, false],
    ['empty sessionId', { sessionId: '' }, false],
    ['numeric sessionId', { sessionId: 7 }, false],
    ['generation -1', { sessionId: 'mgr-1', generation: -1 }, false],
    ['generation 1.5', { sessionId: 'mgr-1', generation: 1.5 }, false],
    ['empty manifest', { sessionId: 'mgr-1', generation: 1, manifest: '' }, false],
  ])
  table('HT-CON-BVA-04', 'SourceRefSchema', [
    ['seq 0', SOURCE, true],
    ['seq 1', { ...SOURCE, seq: 1 }, true],
    ['missing seq', omit(SOURCE, 'seq'), false],
    ['missing sessionId', omit(SOURCE, 'sessionId'), false],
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
    ['successorSeq 1.5', { ...SEQMAP, seqs: [{ ...SEQMAP.seqs[0], successorSeq: 1.5 }] }, false],
    ['source seq -1', { ...SEQMAP, seqs: [{ ...SEQMAP.seqs[0], source: { sessionId: 'src-1', seq: -1 } }] }, false],
    ['source without sessionId', { ...SEQMAP, seqs: [{ ...SEQMAP.seqs[0], source: { seq: 3 } }] }, false],
    ['sourceTurn -1', { ...SEQMAP, turns: [{ sourceTurn: -1, successorTurn: 1 }] }, false],
    ['successorTurn 1.5', { ...SEQMAP, turns: [{ sourceTurn: 7, successorTurn: 1.5 }] }, false],
  ])
  table('HT-CON-EP-17', 'ManifestSchema', [
    ['complete manifest', MANIFEST, true],
    ...Object.keys(MANIFEST).map((key) => ['missing ' + key, omit(MANIFEST, key), false]),
    ['empty seqMap', { ...MANIFEST, seqMap: '' }, false],
    ['coverage without sources', { ...MANIFEST, coverage: {} }, false],
    ['archive without digest', { ...MANIFEST, archives: [omit(MANIFEST.archives[0], 'digest')] }, false],
  ])

  // JournalSchema: required fields, version, state, naturals, archive flags, optional objects.
  table('HT-CON-EP-18', 'JournalSchema', [
    ['required fields only', JOURNAL, true],
    ['every optional field', JOURNAL_FULL, true],
    ...Object.keys(JOURNAL).map((key) => ['missing ' + key, omit(JOURNAL, key), false]),
    ['truncated {version: 1}', { version: REQ.journalVersion }, false],
    ['empty object', {}, false],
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
    ['trigger endSeq 1.5', { ...JOURNAL, trigger: { compactionId: 'cmp-1', endSeq: 1.5 } }, false],
    ['trigger empty compactionId', { ...JOURNAL, trigger: { compactionId: '', endSeq: 1 } }, false],
    ['trigger without compactionId', { ...JOURNAL, trigger: { endSeq: 1 } }, false],
    ['trigger without endSeq', { ...JOURNAL, trigger: { compactionId: 'cmp-1' } }, false],
    ['updatedAt 0', { ...JOURNAL, updatedAt: 0 }, true],
    ['updatedAt -1', { ...JOURNAL, updatedAt: -1 }, false],
    ['frozenHead 0', { ...JOURNAL, frozenHead: 0 }, true],
    ['frozenHead -1', { ...JOURNAL, frozenHead: -1 }, false],
    ['frozenHead 1.5', { ...JOURNAL, frozenHead: 1.5 }, false],
    ['successor stagedHead -1', { ...JOURNAL, successor: { sessionId: 'succ-1', stagedHead: -1 } }, false],
  ])
  for (const state of ALL_STATES) table('HT-CON-EP-19', 'JournalSchema', [['state ' + state, { ...JOURNAL, state }, true]])
  table('HT-CON-EP-19', 'JournalSchema', [
    ...REQ.withdrawnStates.map((state) => ['withdrawn state ' + state, { ...JOURNAL, state }, false]),
    ...REQ.legacyStates.map((state) => ['legacy state ' + state + ' (an earlier build\'s journal)', { ...JOURNAL, state }, true]),
    ['state idle (not a journal state)', { ...JOURNAL, state: 'idle' }, false],
  ])
  const archive = (patch) => ({ ...JOURNAL, archives: [patch] })
  table('HT-CON-DT-03', 'JournalSchema', [
    ['archive intent only', archive({ sessionId: 'arc-1', intent: true }), true],
    ['archive staged, verified, digest', archive(ARCHIVE), true],
    ['archive intent false', archive({ sessionId: 'arc-1', intent: false }), false],
    ['archive without intent', archive({ sessionId: 'arc-1' }), false],
    ['archive without sessionId', archive({ intent: true }), false],
    ['archive staged false', archive({ sessionId: 'arc-1', intent: true, staged: false }), false],
    ['archive verified false', archive({ sessionId: 'arc-1', intent: true, verified: false }), false],
    ['archive empty digest', archive({ sessionId: 'arc-1', intent: true, digest: '' }), false],
  ])
  t('HT-CON-EP-20', 'absent optionals', 'JournalSchema leaves absent optional fields absent', async () => {
    const out = await accepts('JournalSchema', { ...JOURNAL })
    for (const key of Object.keys(OPTIONAL)) assert.equal(out[key], undefined, key)
  })
  table('HT-CON-DT-04', 'JournalSchema', [
    ['successor id only', { ...JOURNAL, successor: { sessionId: 'succ-1' } }, true],
    ['successor without sessionId', { ...JOURNAL, successor: { stagedHead: 3 } }, false],
    ...Object.keys(OPTIONAL.backup).map((key) => ['backup without ' + key, { ...JOURNAL, backup: omit(OPTIONAL.backup, key) }, false]),
    ...Object.keys(OPTIONAL.failure).map((key) => ['failure without ' + key, { ...JOURNAL, failure: omit(OPTIONAL.failure, key) }, false]),
    ['failure code not a log code', { ...JOURNAL, failure: { code: 'history-made-up', at: 'archived' } }, false],
    ['failure at withdrawn state cleaned', { ...JOURNAL, failure: { code: 'history-id-conflict', at: 'cleaned' } }, false],
  ])
  t('HT-CON-DT-04', 'every log code', 'JournalSchema accepts a failure with each HISTORY.logCode value', async () => {
    for (const code of Object.values((await history()).logCode)) await accepts('JournalSchema', { ...JOURNAL, failure: { code, at: 'fenced' } })
  })
}
