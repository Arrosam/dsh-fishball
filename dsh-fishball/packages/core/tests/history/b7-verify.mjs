/**
 * HT-VER: verifyArchive, verifyContext and verifyOwners (verify.js; ARCHITECTURE.md §2.6 "B7 contract", I3). verifyArchive runs over
 * plain-object ports (b7-fixtures.mjs FakeStore, FakeQuery) and, end to end, over DSH's real SessionStore and sqlite
 * sessionQuery with turns projected from a T1 log; verifyContext over B1-style logs. Techniques: DT (tiling, identity,
 * first failure, context and replies), BVA (empty ranges, paging), EP (parity, probe tokens, search errors), ST (order).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { generate } from 'fishball-test-helpers/session-fixture'
import { FIX, Log, plain } from './b1-log.mjs'
import { deepFreeze, moduleOf, openHost } from './b2-fixtures.mjs'
import { searchDisabledError as disabledError, sharedRegistry } from './b6-fixtures.mjs'
import {
  CONTEXT, FakeQuery, FakeStore, OFFLOAD, OK, PLAN, REQ, archiveId, cursorOf, eventsOf, failed, managerLog,
  planOf, restaged, storedOf, text, turnsOf, verifyOf, withGap,
} from './b7-fixtures.mjs'

const R = REQ.reason
/** Four turns: owner + reply; reply only; owner + two replies (the second two blocks); owner + reply. */
const BASE = Object.freeze([
  ['Plan the garden shed move', 'The shed moves on Monday'],
  [undefined, 'Reminder: water the tomatoes'],
  ['Draft the review note', 'Here is the draft', ['First paragraph', 'Second paragraph']],
  ['Thanks', 'You are welcome'],
])
const HALVES = Object.freeze([[0, 2], [2, 4]])
const WHOLE = (rows) => [[0, rows.length]]
const ZERO_DIGEST = '0'.repeat(64)
/** verifyOwners' verdict vocabulary. */
const OWN = Object.freeze({ ownerGap: 'history-owner-gap', reason: 'owners' })
/** One character changed (the last). */
const changed = (value) => value.slice(0, -1) + (value.at(-1) === 'x' ? 'y' : 'x')

/**
 * One verifyArchive run over the fakes: rows → turns, ranges → plan (patched by planPatch, then deep-frozen),
 * the correctly stored archives (changed by tamper), FakeQuery(options). Store and query share one call log.
 */
async function runArchive({ rows = BASE, ranges = HALVES, planPatch, tamper, query = {}, cwd = PLAN.cwd } = {}) {
  const plan = await planOf(turnsOf(rows), ranges)
  const archives = await storedOf(plan)
  planPatch?.(plan)
  await tamper?.(archives, plan)
  const log = []
  const store = new FakeStore(archives, log)
  const search = new FakeQuery(store, query, log)
  const { verifyArchive } = await verifyOf()
  const verdict = await verifyArchive(deepFreeze(plan), { store, query: search, cwd })
  return { verdict, plan, store, search, log }
}
const cwdFilter = (cwd = PLAN.cwd) => [{ kind: REQ.cwdFilter, values: [cwd] }]

export function registerVerifyCases() {
  // ============================================================== segments: tiling (DT, BVA); two halves is ST-01
  for (const [row, rows, ranges, expected] of [
    ['an empty range between', BASE, [[0, 2], [2, 2], [2, 4]], OK],
    ['zero turns, one empty segment', [], [[0, 0]], OK],
    ['a gap', BASE, [[0, 1], [2, 4]], failed(R.segments)],
    ['an overlap', BASE, [[0, 3], [2, 4]], failed(R.segments)],
    ['a reversed range that still chains', BASE, [[0, 3], [3, 2], [2, 4]], failed(R.segments)],
    ['segments out of plan order', BASE, [[2, 4], [0, 2]], failed(R.segments)],
    ['the first segment missing', BASE, [[2, 4]], failed(R.segments)],
    ['the last segment missing', BASE, [[0, 2]], failed(R.segments)],
    ['no segment', BASE, [], failed(R.segments)],
    ['an end one past the turns', BASE, [[0, 2], [2, 5]], failed(R.segments)],
    ['a start of -1', BASE, [[-1, 2], [2, 4]], failed(R.segments)],
  ]) {
    caseTest('HT-VER-DT-01', row, 'tiling with ' + row + ' → ' + (expected.ok ? 'ok' : expected.reason), async () => {
      assert.deepEqual((await runArchive({ rows, ranges })).verdict, expected)
    })
  }
  caseTest('HT-VER-EP-02', 'malformed plan', 'a segment without turnRange is a segments verdict, never a throw', async () => {
    const { verdict } = await runArchive({ planPatch: (plan) => { delete plan.segments[1].turnRange } })
    assert.deepEqual(verdict, failed(R.segments))
  })

  // ============================================================== identity dedupe (DT)
  for (const [row, patch, expected] of [
    ['one owner ref in two turns', (p) => { p.turns[3].user.source = { ...p.turns[0].user.source } }, failed(R.identity)],
    ['an owner ref equal to a reply ref', (p) => { p.turns[0].user.source = { ...p.turns[0].assistant[0].sources[0] } }, failed(R.identity)],
    ['one ref twice in one entry', (p) => { p.turns[2].assistant[0].sources.push({ ...p.turns[2].assistant[0].sources[0] }) }, failed(R.identity)],
    ['one reply ref in two segments', (p) => { p.turns[3].assistant[0].sources = [{ ...p.turns[0].assistant[0].sources[0] }] }, failed(R.identity)],
    ['the same seq of another session', (p) => { p.turns[3].user.source = { sessionId: PLAN.otherSource, seq: p.turns[0].user.source.seq } }, OK],
  ]) {
    caseTest('HT-VER-DT-02', row, 'SourceRefs with ' + row + ' → ' + (expected.ok ? 'ok' : expected.reason), async () => {
      assert.deepEqual((await runArchive({ planPatch: patch })).verdict, expected)
    })
  }
  caseTest('HT-VER-EP-03', 'equal text', 'equal text under two identities is fine', async () => {
    const same = ['Same words again', 'Same reply again']
    assert.deepEqual((await runArchive({ rows: [same, same, same, same] })).verdict, OK)
  })

  // ============================================================== parity (EP, BVA): segment 1 differs from the plan
  const archive1 = (change) => (archives) => change(archives.get(archiveId(1)))
  for (const [row, options] of [
    ['one block one character longer', { tamper: restaged(1, (ts) => { ts[0].assistant[0].blocks[0].text += '!' }) }],
    ['one block dropped', { tamper: restaged(1, (ts) => { ts[0].assistant[1].blocks.pop() }) }],
    ['two blocks reordered', { tamper: restaged(1, (ts) => { ts[0].assistant[1].blocks.reverse() }) }],
    ['two turns reordered', { tamper: restaged(1, (ts) => ts.reverse()) }],
    ['one reply added', { tamper: restaged(1, (ts) => { ts[1].assistant.push({ blocks: [text('An extra reply')], sources: [], kind: PLAN.prose }) }) }],
    ['one turn dropped', { tamper: restaged(1, (ts) => ts.slice(0, 1)) }],
    ['the log of another archive id', { tamper: async (archives, plan) => { archives.get(archiveId(1)).events = await eventsOf(plan.turns.slice(2), { ...archives.get(archiveId(1)).header, id: archiveId(0) }) } }],
    ['the session not stored', { tamper: (archives) => { archives.delete(archiveId(1)) } }],
    ['stat failing', { tamper: archive1((a) => { a.statError = new Error('stat failed') }) }],
    ['readCold failing (unreadable log)', { tamper: archive1((a) => { a.readError = new Error('corrupt log') }) }],
    ['a stored header in another cwd', { tamper: archive1((a) => { a.header = { ...a.header, cwd: PLAN.otherCwd } }) }],
    ['segment.digest not the log\'s', { planPatch: (p) => { p.segments[1].digest = ZERO_DIGEST } }],
  ]) {
    caseTest('HT-VER-EP-04', row, 'archive 1 with ' + row + ' → parity', async () => {
      assert.deepEqual((await runArchive(options)).verdict, failed(R.parity))
    })
  }
  caseTest('HT-VER-EP-05', 'cwd argument', 'every archive stored in the plan cwd but verified for another cwd → parity', async () => {
    assert.deepEqual((await runArchive({ cwd: PLAN.otherCwd })).verdict, failed(R.parity))
  })

  // ============================================================== probe term (EP, BVA, multilingual)
  for (const [row, rows, term] of [
    ['the rarest token', [[undefined, 'kiwi kiwi apple apple pear']], 'pear'],
    ['counted case-insensitively', [[undefined, 'Mango mango kiwi']], 'kiwi'],
    ['a tie → the longest', [[undefined, 'fig plum melon']], 'melon'],
    ['a tie of equal length → the first', [[undefined, 'lime pear plum']], 'lime'],
    ['counted over user and assistant blocks', [['plum plum', 'plum melon melon kiwi kiwi kiwi']], 'melon'],
    ['counted over all turns of the segment', [[undefined, 'plum plum'], [undefined, 'plum mango mango']], 'mango'],
    ['digits inside a token', [[undefined, 'item42 item42 item7']], 'item7'],
    ['a combining mark inside a token', [[undefined, 'baq\u0308 baq baq']], 'baq\u0308'],
    ['punctuation splits tokens', [[undefined, 'well-known well-known known']], 'well'],
    ['Chinese runs split by CJK punctuation', [[undefined, '下周计划 下周计划，移动']], '移动'],
    ['Cyrillic', [[undefined, 'Привет привет мир']], 'мир'],
    ['a token beside emoji and whitespace', [['👍 ✅', '  \n zephyr \t']], 'zephyr'],
  ]) {
    caseTest('HT-VER-EP-07', row, 'probe term with ' + row + ' is ' + JSON.stringify(term), async () => {
      const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows) })
      assert.equal(search.requests.length, 1)
      assert.equal(search.requests[0].query.toLowerCase(), term.toLowerCase())
      assert.deepEqual(verdict, OK)
    })
  }
  caseTest('HT-VER-EP-08', 'per segment', 'each segment probes its own rarest token and only its own text', async () => {
    const rows = [[undefined, 'plum plum mango'], [undefined, 'mango mango kiwi kiwi lime']]
    const { verdict, search } = await runArchive({ rows, ranges: [[0, 1], [1, 2]] })
    assert.deepEqual(search.requests.map((r) => r.query.toLowerCase()), ['mango', 'lime'])
    assert.deepEqual(verdict, OK)
  })

  // ============================================================== no token: parity only (BVA, EP)
  for (const [row, rows] of [
    ['zero turns', []],
    ['whitespace-only blocks', [['   ', '\n\t ', ['  ', '\r\n']]]],
    ['emoji only', [['👍 ✅', '🙂📎']]],
  ]) {
    caseTest('HT-VER-BVA-01', row, 'a segment with ' + row + ' verifies by parity only: ok, no search call', async () => {
      const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows), query: { error: await disabledError() } })
      assert.deepEqual(verdict, OK)
      assert.equal(search.requests.length, 0)
    })
  }
  caseTest('HT-VER-BVA-02', 'whitespace parity', 'a whitespace-only segment still fails parity on one changed block', async () => {
    const rows = [['   ', '\n\t ']]
    const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows), tamper: restaged(0, (ts) => { ts[0].user.blocks[0].text += ' ' }) })
    assert.deepEqual(verdict, failed(R.parity))
    assert.equal(search.requests.length, 0)
  })

  // ============================================================== probe search: request shape and paging (BVA, EP)
  for (const [row, query, expected, pages] of [
    ['the hit on page 1', {}, OK, 1],
    ['the hit last on page 3', { decoys: 5, pageSize: 2 }, OK, 3],
    ['decoys only, the last page without cursor', { decoys: 3, pageSize: 2, unindexed: [archiveId(0)] }, failed(R.probe), 2],
    ['no hit at all', { unindexed: [archiveId(0)] }, failed(R.probe), 1],
  ]) {
    caseTest('HT-VER-BVA-03', row, 'probe with ' + row + ' → ' + (expected.ok ? 'ok' : 'probe') + ' after ' + pages + ' request(s) of the session_search shape', async () => {
      const rows = BASE.slice(0, 1)
      const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows), query })
      assert.deepEqual(verdict, expected)
      assert.equal(search.requests.length, pages)
      const term = search.requests[0].query
      assert.ok(typeof term === 'string' && term.trim() !== '', 'a non-empty term')
      search.requests.forEach((request, page) => {
        const cursor = page === 0 ? {} : { cursor: cursorOf(page * query.pageSize) }
        assert.deepEqual(request, { query: term, sessionFilters: cwdFilter(), ...cursor }, 'request ' + page)
      })
    })
  }
  caseTest('HT-VER-EP-09', 'archive elsewhere', 'an archive the index files under another cwd is no hit for the manager cwd → probe', async () => {
    const rows = BASE.slice(0, 1)
    const { verdict } = await runArchive({ rows, ranges: WHOLE(rows), query: { filedUnder: { [archiveId(0)]: PLAN.otherCwd } } })
    assert.deepEqual(verdict, failed(R.probe))
  })

  // ============================================================== search disabled (EP)
  for (const [row, errorAt] of [['on the first request', 1], ['on the second page', 2]]) {
    caseTest('HT-VER-EP-10', row, 'SESSION_QUERY_SEARCH_DISABLED ' + row + ' → history-search-disabled, reason probe', async () => {
      const rows = BASE.slice(0, 1)
      const query = { error: await disabledError(), errorAt, decoys: 1, pageSize: 1 }
      assert.deepEqual((await runArchive({ rows, ranges: WHOLE(rows), query })).verdict, failed(R.probe, REQ.code.searchDisabled))
    })
  }

  // ============================================================== first failure wins (DT), check order (ST)
  const unindex0 = { unindexed: [archiveId(0)] }
  /** Placeholder for DSH's disabled-search error, built per case (an import). */
  const DISABLED = Object.freeze({ error: Symbol('search disabled') })
  const parity0 = restaged(0, (ts) => { ts[0].user.blocks[0].text += '!' })
  const parity1 = restaged(1, (ts) => { ts[0].user.blocks[0].text += '!' })
  const dupRef = (plan) => { plan.turns[3].user.source = { ...plan.turns[0].user.source } }
  for (const [row, options, expected] of [
    ['segments and identity broken', { ranges: [[0, 1], [2, 4]], planPatch: dupRef }, failed(R.segments)],
    ['identity and parity broken', { planPatch: dupRef, tamper: parity0 }, failed(R.identity)],
    ['parity and probe of archive 0 broken', { tamper: parity0, query: unindex0 }, failed(R.parity)],
    ['probe of archive 0 and parity of archive 1 broken', { tamper: parity1, query: unindex0 }, failed(R.probe)],
    ['search disabled and parity of archive 1 broken', { tamper: parity1, query: DISABLED }, failed(R.probe, REQ.code.searchDisabled)],
  ]) {
    caseTest('HT-VER-DT-03', row, row + ' → ' + expected.reason + ' (' + expected.code + ')', async () => {
      const query = options.query === DISABLED ? { error: await disabledError() } : options.query
      assert.deepEqual((await runArchive({ ...options, query })).verdict, expected)
    })
  }
  caseTest('HT-VER-ST-01', 'order', 'per segment, in order: archive 0 parity, then its probe, then archive 1 parity, then its probe', async () => {
    const { verdict, log } = await runArchive()
    assert.deepEqual(verdict, OK)
    const phases = log.map(([op, id]) => (op === 'search' ? op : id))
    const collapsed = phases.filter((phase, i) => phase !== phases[i - 1])
    assert.deepEqual(collapsed, [archiveId(0), 'search', archiveId(1), 'search'])
  })

  // ============================================================== real host (EP): SessionStore + persistence + sqlite search
  caseTest('HT-VER-EP-11', 'a correct stage', 'real host, T1 fixture turns staged in two archives → ok', async (tc) => {
    const w = await openSearchHost(tc)
    const fixture = generate({ cwd: w.cwd })
    const origin = { sessionId: fixture.header.id }
    const { coverage } = await moduleOf('coverage')
    const { project } = await moduleOf('projection')
    const turns = project(coverage(fixture.events, { sources: [] }, origin).covered, origin)
    assert.ok(turns.length > 1, 'fixture: the covered turns fill two archives')
    const half = Math.floor(turns.length / 2)
    const plan = await planOf(turns, [[0, half], [half, turns.length]], w.cwd)
    for (const { sessionId, turnRange } of plan.segments) {
      const header = { id: sessionId, cwd: w.cwd, createdAt: PLAN.createdAt }
      await w.store.stage(header, await eventsOf(turns.slice(...turnRange), header))
    }
    const { verifyArchive } = await verifyOf()
    assert.deepEqual(await verifyArchive(plan, { store: w.store, query: w.ctx.get(SERVICES.query), cwd: w.cwd }), OK)
  })

  // ============================================================== verifyContext (DT, EP)
  const SUCC = CONTEXT.successor
  const changed = (turn, part, suffix) => CONTEXT.exchanges.map((pair, i) => (i === turn ? pair.map((value, j) => (j === part ? value + suffix : value)) : pair))
  const offloadAsk = CONTEXT.exchanges.map((pair, i) => (i === 0 ? [OFFLOAD.text, pair[1]] : pair))
  const third = [...CONTEXT.exchanges, ['One more ask', 'One more answer']]
  for (const [row, source, successor, projections, expected] of [
    ['the same messages', {}, {}, undefined, OK],
    ['fresh message ids only', {}, { renamed: true }, undefined, OK],
    ['a system prompt only in the source head', { system: CONTEXT.systemPrompt }, {}, undefined, OK],
    ['a valid direct-reply marker', { marker: 'valid' }, { marker: 'valid' }, undefined, OK],
    ['one reply character', {}, { exchanges: changed(1, 1, '!') }, undefined, failed(R.context)],
    ['one turn more', {}, { exchanges: third }, undefined, failed(R.context)],
    ['two turns swapped', {}, { exchanges: [...CONTEXT.exchanges].reverse() }, undefined, failed(R.context)],
    ['an offload in the source, the projected text carried, projections given', { offload: true }, { exchanges: offloadAsk }, [OFFLOAD.projection], OK],
    ['an offload in the source, the original text carried, projections given', { offload: true }, {}, [OFFLOAD.projection], failed(R.context)],
    ['an offload in the source, no projections (Session.create refuses)', { offload: true }, { exchanges: offloadAsk }, undefined, failed(R.context)],
    ['no direct-reply cutover', {}, { cutover: null }, undefined, failed(R.replies)],
    ['a cutover naming the source', {}, { cutover: () => ({ sessionId: CONTEXT.source }) }, undefined, failed(R.replies)],
    ['a cutover afterSeq one past its seq', {}, { cutover: (log) => ({ afterSeq: log.next + 1 }) }, undefined, failed(R.replies)],
    ['a cutover of version 2', {}, { cutover: () => ({ version: 2 }) }, undefined, failed(R.replies)],
    ['a second cutover', {}, { extraCutover: true }, undefined, failed(R.replies)],
    ['a marker naming another seq', {}, { marker: 'wrong' }, undefined, failed(R.replies)],
    ['an open last turn in both', { openTail: true }, { openTail: true }, undefined, failed(R.replies)],
    ['a changed reply and no cutover', {}, { exchanges: changed(1, 1, '!'), cutover: null }, undefined, failed(R.context)],
  ]) {
    caseTest('HT-VER-DT-04', row, 'verifyContext with ' + row + ' → ' + (expected.ok ? 'ok' : expected.reason), async () => {
      const { verifyContext } = await verifyOf()
      const args = [managerLog(CONTEXT.source, source), { id: SUCC, events: managerLog(SUCC, successor) }, projections, await sharedRegistry()]
      assert.deepEqual(await verifyContext(...args), expected)
    })
  }
  for (const [row, source, successor] of [
    ['a seq gap in the successor', managerLog(CONTEXT.source), withGap(managerLog(SUCC), 3)],
    ['a seq gap in the source', withGap(managerLog(CONTEXT.source), 3), managerLog(SUCC)],
  ]) {
    caseTest('HT-VER-EP-12', row, 'verifyContext when Session.create refuses ' + row + ' → context, never a throw', async () => {
      const { verifyContext } = await verifyOf()
      assert.deepEqual(await verifyContext(source, { id: SUCC, events: successor }), failed(R.context))
    })
  }
  caseTest('HT-VER-EP-13', 'dry run', 'verifyContext is a dry run: a Promise, deep-frozen inputs accepted, a missing marker not written into them', async () => {
    const { verifyContext } = await verifyOf()
    const source = deepFreeze(managerLog(CONTEXT.source))
    const successor = deepFreeze({ id: SUCC, events: managerLog(SUCC) })
    const before = structuredClone(successor)
    const pending = verifyContext(source, successor, undefined, await sharedRegistry())
    assert.equal(typeof pending?.then, 'function', 'returns a Promise')
    assert.deepEqual(await pending, OK)
    assert.deepEqual(successor, before)
  })

  // ============================================================== verifyOwners (DT): every owner message accounted for exactly once, in order (I3)
  const ASKS = Object.freeze(['fbtest ht-ver-own first ask', 'fbtest ht-ver-own second ask', 'fbtest ht-ver-own third ask'])
  /** One owner text at two seqs (order and multiplicity). */
  const SAME = Object.freeze(['approve', 'approve'])
  const OTHER = 'fbtest ht-ver-own a message by another principal'
  const ANSWER = 'fbtest ht-ver-own answer'
  /** How one owner message is accounted for. */
  const HOW = Object.freeze({
    archived: 'archived', previous: 'previous', carried: 'carried', none: 'none',
    archivedChanged: 'archived, one character changed', carriedChanged: 'carried, one character changed',
    carriedUnnamed: 'carried with equal text, not named by the SeqMap', archivedOtherRef: 'archived with equal text under another SourceRef',
    replyGap: 'archived, its reply in neither list',
    both: 'archived and carried (one SourceRef twice)', carriedTwice: 'carried twice under its SourceRef', archivedExtra: 'archived, beside an archived entry no source occurrence has',
  })
  /** Where the accounted copies are reversed (source order broken). */
  const REVERSED = Object.freeze({ archive: 'archive', successor: 'successor' })
  /** [row, owner texts, how each owner message is accounted for, ok, reversed?]. A principal's message is never accounted for. */
  const OWNERS = [
    ['archived, earlier coverage, carried', ASKS, [HOW.archived, HOW.previous, HOW.carried], true],
    ['a gap', ASKS, [HOW.none, HOW.previous, HOW.carried], false],
    ['archived text changed by one character', ASKS, [HOW.archivedChanged, HOW.previous, HOW.carried], false],
    ['carried text changed by one character', ASKS, [HOW.archived, HOW.previous, HOW.carriedChanged], false],
    ['carried but not named by the SeqMap', ASKS, [HOW.archived, HOW.previous, HOW.carriedUnnamed], false],
    ['archived under another SourceRef', ASKS, [HOW.archivedOtherRef, HOW.previous, HOW.carried], false],
    ['an owner-visible reply a gap', ASKS, [HOW.replyGap, HOW.previous, HOW.carried], false],
    ['two equal texts, both archived in order', SAME, [HOW.archived, HOW.archived], true],
    ['two equal texts, both carried in order', SAME, [HOW.carried, HOW.carried], true],
    ['two equal texts, the first a gap', SAME, [HOW.none, HOW.archived], false],
    ['two equal texts archived in reverse order', SAME, [HOW.archived, HOW.archived], false, REVERSED.archive],
    ['two equal texts carried in reverse order', SAME, [HOW.carried, HOW.carried], false, REVERSED.successor],
    ['one message both archived and carried', ASKS, [HOW.both, HOW.previous, HOW.carried], false],
    ['one message carried twice', ASKS, [HOW.archived, HOW.previous, HOW.carriedTwice], false],
    ['an extra archived message', ASKS, [HOW.archivedExtra, HOW.previous, HOW.carried], false],
  ]
  /** The frozen source: one owner turn per text (its ask and the model's reply), then a turn whose user message is another principal's. */
  function sourceLog(asks) {
    const b = new Log()
    const owners = asks.map((ask) => b.exchange(ask, ANSWER))
    b.turnStart(); b.stepStart(); b.user(OTHER, FIX.source.principal)
    const last = b.say(ANSWER)
    b.stepEnd(); b.turnEnd()
    return { b, owners, last }
  }
  for (const [row, asks, how, ok, reversed] of OWNERS) {
    caseTest('HT-VER-DT-05', row, 'verifyOwners: ' + how.join(' / ') + (reversed ? ' (' + reversed + ' order reversed)' : '') + ', every reply accounted with its turn → ' + (ok ? '{ ok: true }' : "{ ok: false, code: 'history-owner-gap', reason: 'owners' }"), async () => {
      const { b, owners, last } = sourceLog(asks)
      const frozen = await b.valid()
      const ref = (seq) => ({ sessionId: FIX.session, seq })
      const reply = (seq) => ({ blocks: [text(ANSWER)], sources: [ref(seq)], kind: PLAN.prose })
      const archived = []
      const carried = []
      const sources = []
      owners.forEach(({ user: seq, reply: replySeq }, i) => {
        const archive = (value, source = ref(seq)) => archived.push({ user: { blocks: [text(value)], source }, assistant: [reply(replySeq)], time: frozen[seq].time })
        const carry = (value, named = true) => carried.push([{ value, named, source: ref(seq) }, { reply: true, named: true, source: ref(replySeq) }])
        if (how[i] === HOW.none) archived.push({ assistant: [reply(replySeq)], time: frozen[replySeq].time })
        if ([HOW.archived, HOW.both, HOW.archivedExtra].includes(how[i])) archive(asks[i])
        if (how[i] === HOW.archivedExtra) archived.push({ user: { blocks: [text(asks[i])], source: ref(frozen.length) }, assistant: [], time: frozen[seq].time })
        if ([HOW.both, HOW.carriedTwice].includes(how[i])) carry(asks[i])
        if (how[i] === HOW.replyGap) archived.push({ user: { blocks: [text(asks[i])], source: ref(seq) }, assistant: [], time: frozen[seq].time })
        if (how[i] === HOW.archivedChanged) archive(changed(asks[i]))
        if (how[i] === HOW.archivedOtherRef) archive(asks[i], ref(seq + 1))
        if (how[i] === HOW.previous) sources.push({ sessionId: FIX.session, fromSeq: seq, toSeq: replySeq })
        if ([HOW.carried, HOW.carriedTwice].includes(how[i])) carry(asks[i])
        if (how[i] === HOW.carriedChanged) carry(changed(asks[i]))
        if (how[i] === HOW.carriedUnnamed) carry(asks[i], false)
      })
      const turns = reversed === REVERSED.archive ? archived.reverse() : archived
      const successor = new Log()
      const seqs = []
      successor.turnStart(); successor.stepStart(); successor.head()
      const items = (reversed === REVERSED.successor ? carried.reverse() : carried).flat()
      for (const { value, reply: isReply, named, source } of [...items, { reply: true, named: true, source: ref(last) }]) {
        const at = isReply ? successor.say(ANSWER) : successor.user(value)
        if (named) seqs.push({ successorSeq: at, source })
      }
      successor.stepEnd(); successor.turnEnd()
      const events = await successor.valid()
      const previous = sources.length > 0 ? { sources } : undefined
      const verdict = await (await verifyOf()).verifyOwners(frozen, { origin: { sessionId: FIX.session }, previous, turns }, { events, seqMap: { seqs, turns: [] } })
      assert.deepEqual(plain(verdict), ok ? OK : { ok: false, code: OWN.ownerGap, reason: OWN.reason })
    })
  }
}

// ================================================================= the in-process host (b2-store's composition, sqlite search)
const SERVICES = Object.freeze({ query: 'sessionQuery' })
const HOST = Object.freeze({
  tempPrefix: 'fbtest-ht-b7-verify-',
  query: 'dsh-session-query-sqlite',
  memory: ':memory:',
  openAt: 'startup',
  /** A one-hit page, so a probe that meets another archive first has to follow nextCursor. */
  pageSize: 1,
})
const openSearchHost = (t) => openHost(t, HOST.tempPrefix, [HOST.query, { path: HOST.memory, openAt: HOST.openAt, defaultLimit: HOST.pageSize }])
