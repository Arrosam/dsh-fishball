/**
 * HT-VER: verify.js verifyArchive and verifyContext (block B7; ARCHITECTURE.md §2.4 "B7 contract", §5.1 HT-VER).
 * Black box: only verify.js's two exports are called; every expected verdict is the contract's.
 *
 * - verifyArchive over plain-object ports (b7-fixtures.mjs FakeStore, FakeQuery) for each check and their
 *   order, and over DSH's REAL SessionStore, persistence and sqlite sessionQuery in a throwaway in-process
 *   host (b2-store's composition) for the end-to-end rows, with turns projected from a T1 fixture log.
 * - verifyContext over B1-style logs that DSH's Session.create accepts.
 *
 * Techniques: DT (tiling, identity, first-failure order, context and replies verdicts), BVA (empty ranges,
 * zero turns, paging position, one-character changes), EP (parity partitions, probe-term token classes,
 * multilingual text, search errors), ST (check order across segments).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { generate } from 'fishball-test-helpers/session-fixture'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { moduleOf } from './b2-fixtures.mjs'
import { sharedRegistry } from './b6-fixtures.mjs'
import {
  CONTEXT, FakeQuery, FakeStore, OFFLOAD, OK, PLAN, REQ, archiveId, cursorOf, deepFreeze, eventsOf, failed, managerLog,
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
const disabledError = async () => {
  const { SessionQueryError } = await importRuntime('dsh-session-query')
  return new SessionQueryError('content search is off', REQ.hostSearchDisabled)
}

export function registerVerifyCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  t('HT-VER-EP-01', 'exports', 'verify.js exports verifyArchive and verifyContext; HISTORY carries both verdict codes', async () => {
    const verify = await verifyOf()
    assert.equal(typeof verify.verifyArchive, 'function')
    assert.equal(typeof verify.verifyContext, 'function')
    const { HISTORY } = await moduleOf('constants')
    assert.equal(HISTORY.logCode.verifyFailed, REQ.code.verifyFailed)
    assert.equal(HISTORY.logCode.searchDisabled, REQ.code.searchDisabled)
  })

  // ============================================================== segments: tiling (DT, BVA)
  for (const [row, rows, ranges, expected] of [
    ['one segment', BASE, [[0, 4]], OK],
    ['two halves', BASE, HALVES, OK],
    ['four one-turn segments', BASE, [[0, 1], [1, 2], [2, 3], [3, 4]], OK],
    ['an empty range between', BASE, [[0, 2], [2, 2], [2, 4]], OK],
    ['an empty range first', BASE, [[0, 0], [0, 4]], OK],
    ['an empty range last', BASE, [[0, 4], [4, 4]], OK],
    ['zero turns, one empty segment', [], [[0, 0]], OK],
    ['a gap', BASE, [[0, 1], [2, 4]], failed(R.segments)],
    ['an overlap', BASE, [[0, 3], [2, 4]], failed(R.segments)],
    ['a reversed range that still chains', BASE, [[0, 3], [3, 2], [2, 4]], failed(R.segments)],
    ['a reversed range', BASE, [[0, 2], [4, 2]], failed(R.segments)],
    ['segments out of plan order', BASE, [[2, 4], [0, 2]], failed(R.segments)],
    ['the first segment missing', BASE, [[2, 4]], failed(R.segments)],
    ['the last segment missing', BASE, [[0, 2]], failed(R.segments)],
    ['no segment', BASE, [], failed(R.segments)],
    ['an end one past the turns', BASE, [[0, 2], [2, 5]], failed(R.segments)],
    ['a start of -1', BASE, [[-1, 2], [2, 4]], failed(R.segments)],
    ['zero turns, a range of one', [], [[0, 1]], failed(R.segments)],
  ]) {
    t('HT-VER-DT-01', row, 'tiling with ' + row + ' → ' + (expected.ok ? 'ok' : expected.reason), async () => {
      assert.deepEqual((await runArchive({ rows, ranges })).verdict, expected)
    })
  }
  t('HT-VER-EP-02', 'malformed plan', 'a segment without turnRange is a segments verdict, never a throw', async () => {
    const { verdict } = await runArchive({ planPatch: (plan) => { delete plan.segments[1].turnRange } })
    assert.deepEqual(verdict, failed(R.segments))
  })

  // ============================================================== identity dedupe (DT)
  for (const [row, patch, expected] of [
    ['one owner ref in two turns', (p) => { p.turns[3].user.source = { ...p.turns[0].user.source } }, failed(R.identity)],
    ['an owner ref equal to a reply ref', (p) => { p.turns[0].user.source = { ...p.turns[0].assistant[0].sources[0] } }, failed(R.identity)],
    ['one ref twice in one entry', (p) => { p.turns[2].assistant[0].sources.push({ ...p.turns[2].assistant[0].sources[0] }) }, failed(R.identity)],
    ['one reply ref in two segments', (p) => { p.turns[3].assistant[0].sources = [{ ...p.turns[0].assistant[0].sources[0] }] }, failed(R.identity)],
    ['one reply ref in two entries of a turn', (p) => { p.turns[2].assistant[1].sources = [{ ...p.turns[2].assistant[0].sources[0] }] }, failed(R.identity)],
    ['the same seq of another session', (p) => { p.turns[3].user.source = { sessionId: PLAN.otherSource, seq: p.turns[0].user.source.seq } }, OK],
    ['an entry with two distinct refs', (p) => { p.turns[0].assistant[0].sources.push({ sessionId: PLAN.otherSource, seq: 0 }) }, OK],
  ]) {
    t('HT-VER-DT-02', row, 'SourceRefs with ' + row + ' → ' + (expected.ok ? 'ok' : expected.reason), async () => {
      assert.deepEqual((await runArchive({ planPatch: patch })).verdict, expected)
    })
  }
  t('HT-VER-EP-03', 'equal text', 'equal text under two identities is fine', async () => {
    const same = ['Same words again', 'Same reply again']
    assert.deepEqual((await runArchive({ rows: [same, same, same, same] })).verdict, OK)
  })

  // ============================================================== parity (EP, BVA): segment 1 differs from the plan
  const archive1 = (change) => (archives) => change(archives.get(archiveId(1)))
  for (const [row, options] of [
    ['one block one character longer', { tamper: restaged(1, (ts) => { ts[0].assistant[0].blocks[0].text += '!' }) }],
    ['one trailing space', { tamper: restaged(1, (ts) => { ts[1].user.blocks[0].text += ' ' }) }],
    ['one block dropped', { tamper: restaged(1, (ts) => { ts[0].assistant[1].blocks.pop() }) }],
    ['one block added', { tamper: restaged(1, (ts) => { ts[0].assistant[1].blocks.push(text('Third paragraph')) }) }],
    ['two blocks reordered', { tamper: restaged(1, (ts) => { ts[0].assistant[1].blocks.reverse() }) }],
    ['two replies reordered', { tamper: restaged(1, (ts) => { ts[0].assistant.reverse() }) }],
    ['two turns reordered', { tamper: restaged(1, (ts) => ts.reverse()) }],
    ['one reply dropped', { tamper: restaged(1, (ts) => { ts[1].assistant = [] }) }],
    ['one reply added', { tamper: restaged(1, (ts) => { ts[1].assistant.push({ blocks: [text('An extra reply')], sources: [], kind: PLAN.prose }) }) }],
    ['the owner message dropped', { tamper: restaged(1, (ts) => { delete ts[0].user }) }],
    ['one turn dropped', { tamper: restaged(1, (ts) => ts.slice(0, 1)) }],
    ['the log of another archive id', { tamper: async (archives, plan) => { archives.get(archiveId(1)).events = await eventsOf(plan.turns.slice(2), { ...archives.get(archiveId(1)).header, id: archiveId(0) }) } }],
    ['the session not stored', { tamper: (archives) => { archives.delete(archiveId(1)) } }],
    ['stat failing', { tamper: archive1((a) => { a.statError = new Error('stat failed') }) }],
    ['readCold failing (unreadable log)', { tamper: archive1((a) => { a.readError = new Error('corrupt log') }) }],
    ['a stored header in another cwd', { tamper: archive1((a) => { a.header = { ...a.header, cwd: PLAN.otherCwd } }) }],
    ['segment.digest not the log\'s', { planPatch: (p) => { p.segments[1].digest = ZERO_DIGEST } }],
    ['segment.digest of the other segment', { planPatch: (p) => { p.segments[1].digest = p.segments[0].digest } }],
  ]) {
    t('HT-VER-EP-04', row, 'archive 1 with ' + row + ' → parity', async () => {
      assert.deepEqual((await runArchive(options)).verdict, failed(R.parity))
    })
  }
  t('HT-VER-EP-05', 'cwd argument', 'every archive stored in the plan cwd but verified for another cwd → parity', async () => {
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
    ['counted over several blocks of one message', [[undefined, ['plum plum', 'plum mango mango']]], 'mango'],
    ['digits inside a token', [[undefined, 'item42 item42 item7']], 'item7'],
    ['a combining mark inside a token', [[undefined, 'baq\u0308 baq baq']], 'baq\u0308'],
    ['punctuation splits tokens', [[undefined, 'well-known well-known known']], 'well'],
    ['Chinese runs split by CJK punctuation', [[undefined, '下周计划 下周计划，移动']], '移动'],
    ['Japanese runs split by 。', [[undefined, '来週の計画。来週の計画。確認']], '確認'],
    ['Cyrillic', [[undefined, 'Привет привет мир']], 'мир'],
    ['accented Latin', [[undefined, 'déjà déjà über']], 'über'],
    ['a one-letter text', [[undefined, 'a']], 'a'],
    ['a token beside emoji and whitespace', [['👍 ✅', '  \n zephyr \t']], 'zephyr'],
  ]) {
    t('HT-VER-EP-07', row, 'probe term with ' + row + ' is ' + JSON.stringify(term), async () => {
      const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows) })
      assert.equal(search.requests.length, 1)
      assert.equal(search.requests[0].query.toLowerCase(), term.toLowerCase())
      assert.deepEqual(verdict, OK)
    })
  }
  t('HT-VER-EP-08', 'per segment', 'each segment probes its own rarest token and only its own text', async () => {
    const rows = [[undefined, 'plum plum mango'], [undefined, 'mango mango kiwi kiwi lime']]
    const { verdict, search } = await runArchive({ rows, ranges: [[0, 1], [1, 2]] })
    assert.deepEqual(search.requests.map((r) => r.query.toLowerCase()), ['mango', 'lime'])
    assert.deepEqual(verdict, OK)
  })

  // ============================================================== no token: parity only (BVA, EP)
  for (const [row, rows] of [
    ['zero turns', []],
    ['whitespace-only blocks', [['   ', '\n\t ', ['  ', '\r\n']]]],
    ['punctuation only', [['...', '?! — ;']]],
    ['emoji only', [['👍 ✅', '🙂📎']]],
  ]) {
    t('HT-VER-BVA-01', row, 'a segment with ' + row + ' verifies by parity only: ok, no search call', async () => {
      const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows), query: { error: await disabledError() } })
      assert.deepEqual(verdict, OK)
      assert.equal(search.requests.length, 0)
    })
  }
  t('HT-VER-BVA-02', 'whitespace parity', 'a whitespace-only segment still fails parity on one changed block', async () => {
    const rows = [['   ', '\n\t ']]
    const { verdict, search } = await runArchive({ rows, ranges: WHOLE(rows), tamper: restaged(0, (ts) => { ts[0].user.blocks[0].text += ' ' }) })
    assert.deepEqual(verdict, failed(R.parity))
    assert.equal(search.requests.length, 0)
  })

  // ============================================================== probe search: request shape and paging (BVA, EP)
  for (const [row, query, expected, pages] of [
    ['the hit on page 1', {}, OK, 1],
    ['the hit first on page 2', { decoys: 2, pageSize: 2 }, OK, 2],
    ['the hit last on page 3', { decoys: 5, pageSize: 2 }, OK, 3],
    ['decoys only, the last page without cursor', { decoys: 3, pageSize: 2, unindexed: [archiveId(0)] }, failed(R.probe), 2],
    ['no hit at all', { unindexed: [archiveId(0)] }, failed(R.probe), 1],
  ]) {
    t('HT-VER-BVA-03', row, 'probe with ' + row + ' → ' + (expected.ok ? 'ok' : 'probe') + ' after ' + pages + ' request(s) of the session_search shape', async () => {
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
  t('HT-VER-EP-09', 'archive elsewhere', 'an archive the index files under another cwd is no hit for the manager cwd → probe', async () => {
    const rows = BASE.slice(0, 1)
    const { verdict } = await runArchive({ rows, ranges: WHOLE(rows), query: { filedUnder: { [archiveId(0)]: PLAN.otherCwd } } })
    assert.deepEqual(verdict, failed(R.probe))
  })

  // ============================================================== search disabled (EP)
  for (const [row, errorAt] of [['on the first request', 1], ['on the second page', 2]]) {
    t('HT-VER-EP-10', row, 'SESSION_QUERY_SEARCH_DISABLED ' + row + ' → history-search-disabled, reason probe', async () => {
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
    ['parity of archive 0 broken and search disabled', { tamper: parity0, query: DISABLED }, failed(R.parity)],
  ]) {
    t('HT-VER-DT-03', row, row + ' → ' + expected.reason + ' (' + expected.code + ')', async () => {
      const query = options.query === DISABLED ? { error: await disabledError() } : options.query
      assert.deepEqual((await runArchive({ ...options, query })).verdict, expected)
    })
  }
  t('HT-VER-ST-01', 'order', 'per segment, in order: archive 0 parity, then its probe, then archive 1 parity, then its probe', async () => {
    const { verdict, log } = await runArchive()
    assert.deepEqual(verdict, OK)
    const phases = log.map(([op, id]) => (op === 'search' ? op : id))
    const collapsed = phases.filter((phase, i) => phase !== phases[i - 1])
    assert.deepEqual(collapsed, [archiveId(0), 'search', archiveId(1), 'search'])
  })

  // ============================================================== real host (EP): SessionStore + persistence + sqlite search
  for (const [row, openAt, broken, expected] of [
    ['a correct stage', 'startup', false, OK],
    ['one block changed in archive 1', 'startup', true, failed(R.parity)],
    ['content search off (openAt never)', 'never', false, failed(R.probe, REQ.code.searchDisabled)],
  ]) {
    t('HT-VER-EP-11', row, 'real host, T1 fixture turns in two archives, ' + row + ' → ' + (expected.ok ? 'ok' : expected.code), async (tc) => {
      const w = await openHost(tc, openAt)
      const fixture = generate({ cwd: w.cwd })
      const origin = { sessionId: fixture.header.id }
      const { coverage } = await moduleOf('coverage')
      const { project } = await moduleOf('projection')
      const turns = project(coverage(fixture.events, { sources: [] }, origin).covered, origin)
      assert.ok(turns.length > 1, 'fixture: the covered turns fill two archives')
      const half = Math.floor(turns.length / 2)
      const plan = await planOf(turns, [[0, half], [half, turns.length]], w.cwd)
      for (const [index, { sessionId, turnRange }] of plan.segments.entries()) {
        const segment = structuredClone(turns.slice(...turnRange))
        if (broken && index === 1) segment[0].assistant[0].blocks[0].text += '!'
        const header = { id: sessionId, cwd: w.cwd, createdAt: PLAN.createdAt }
        await w.store.stage(header, await eventsOf(segment, header))
      }
      const { verifyArchive } = await verifyOf()
      assert.deepEqual(await verifyArchive(plan, { store: w.store, query: w.ctx.get(SERVICES.query), cwd: w.cwd }), expected)
    })
  }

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
    ['one trailing space in an ask', {}, { exchanges: changed(0, 0, ' ') }, undefined, failed(R.context)],
    ['one turn more', {}, { exchanges: third }, undefined, failed(R.context)],
    ['one turn fewer', { exchanges: third }, {}, undefined, failed(R.context)],
    ['two turns swapped', {}, { exchanges: [...CONTEXT.exchanges].reverse() }, undefined, failed(R.context)],
    ['an offload in the source, the projected text carried, projections given', { offload: true }, { exchanges: offloadAsk }, [OFFLOAD.projection], OK],
    ['an offload in both, projections given', { offload: true }, { offload: true }, [OFFLOAD.projection], OK],
    ['an offload in the source, the original text carried, projections given', { offload: true }, {}, [OFFLOAD.projection], failed(R.context)],
    ['an offload in the source, no projections (Session.create refuses)', { offload: true }, { exchanges: offloadAsk }, undefined, failed(R.context)],
    ['no direct-reply cutover', {}, { cutover: null }, undefined, failed(R.replies)],
    ['a cutover naming the source', {}, { cutover: () => ({ sessionId: CONTEXT.source }) }, undefined, failed(R.replies)],
    ['a cutover afterSeq one past its seq', {}, { cutover: (log) => ({ afterSeq: log.next + 1 }) }, undefined, failed(R.replies)],
    ['a cutover lastLegacyTurn one too high', {}, { cutover: (log) => ({ lastLegacyTurn: log.turn + 1 }) }, undefined, failed(R.replies)],
    ['a cutover of version 2', {}, { cutover: () => ({ version: 2 }) }, undefined, failed(R.replies)],
    ['a second cutover', {}, { extraCutover: true }, undefined, failed(R.replies)],
    ['a marker naming another seq', {}, { marker: 'wrong' }, undefined, failed(R.replies)],
    ['an open last turn in both', { openTail: true }, { openTail: true }, undefined, failed(R.replies)],
    ['a changed reply and no cutover', {}, { exchanges: changed(1, 1, '!'), cutover: null }, undefined, failed(R.context)],
  ]) {
    t('HT-VER-DT-04', row, 'verifyContext with ' + row + ' → ' + (expected.ok ? 'ok' : expected.reason), async () => {
      const { verifyContext } = await verifyOf()
      const args = [managerLog(CONTEXT.source, source), { id: SUCC, events: managerLog(SUCC, successor) }, projections, await sharedRegistry()]
      assert.deepEqual(await verifyContext(...args), expected)
    })
  }
  for (const [row, source, successor] of [
    ['a seq gap in the successor', managerLog(CONTEXT.source), withGap(managerLog(SUCC), 3)],
    ['a seq gap in the source', withGap(managerLog(CONTEXT.source), 3), managerLog(SUCC)],
    ['a successor starting at seq 1', managerLog(CONTEXT.source), managerLog(SUCC).slice(1)],
  ]) {
    t('HT-VER-EP-12', row, 'verifyContext when Session.create refuses ' + row + ' → context, never a throw', async () => {
      const { verifyContext } = await verifyOf()
      assert.deepEqual(await verifyContext(source, { id: SUCC, events: successor }), failed(R.context))
    })
  }
  t('HT-VER-EP-13', 'dry run', 'verifyContext is a dry run: a Promise, deep-frozen inputs accepted, a missing marker not written into them', async () => {
    const { verifyContext } = await verifyOf()
    const source = deepFreeze(managerLog(CONTEXT.source))
    const successor = deepFreeze({ id: SUCC, events: managerLog(SUCC) })
    const before = structuredClone(successor)
    const pending = verifyContext(source, successor, undefined, await sharedRegistry())
    assert.equal(typeof pending?.then, 'function', 'returns a Promise')
    assert.deepEqual(await pending, OK)
    assert.deepEqual(successor, before)
  })
}

// ================================================================= the in-process host (b2-store's composition, sqlite search)
const SERVICES = Object.freeze({ query: 'sessionQuery' })
const HOST = Object.freeze({
  tempPrefix: 'fbtest-ht-b7-verify-',
  dirs: Object.freeze({ storage: 'storage', sessions: 'sessions', cwd: 'work' }),
  memory: ':memory:',
  /** A one-hit page, so a probe that meets another archive first has to follow nextCursor. */
  pageSize: 1,
})
async function openHost(t, openAt) {
  const dirs = new TempDirsHelper()
  const home = dirs.make(HOST.tempPrefix)
  const cwd = path.join(home, HOST.dirs.cwd)
  fs.mkdirSync(cwd)
  const { Context } = await importRuntime('cordis')
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); dirs.removeAll() })
  for (const [name, row, config] of [
    ['dsh-session', false, {}],
    ['dsh-storage', false, {}],
    ['dsh-storage-json', true, { root: path.join(home, HOST.dirs.storage) }],
    ['dsh-storage-domain', true, { backend: 'json' }],
    ['dsh-session-persistence-jsonl', true, { root: path.join(home, HOST.dirs.sessions), compression: 'none' }],
    ['dsh-workspace', false, {}],
    ['dsh-session-query-sqlite', false, { path: HOST.memory, openAt, defaultLimit: HOST.pageSize }],
  ]) {
    const mod = await importRuntime(name)
    await ctx.plugin(row ? mod : mod.default, config).await()
  }
  const { SessionStore } = await moduleOf('session-store')
  return { ctx, cwd, store: new SessionStore(ctx) }
}
