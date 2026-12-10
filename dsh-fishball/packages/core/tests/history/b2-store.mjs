/**
 * HT-STO: session-store.js eventsDigest and SessionStore over DSH's real services (b2-fixtures.mjs openHost on a
 * throwaway home); valid logs come from archiveEvents. Techniques: ST (stage → re-stage; lease), DT (re-stage
 * verdict per changed field; invalid logs), BVA (0 and many turns; empty digest), EP (digest partitions; I1).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { HEADER, MANY_TURNS, REQ, dshVerdict, moduleOf, openHost, storedHeaderOf, turnsOf } from './b2-fixtures.mjs'

const HOST = Object.freeze({ tempPrefix: 'fbtest-ht-b2-store-', otherCwd: 'elsewhere' })
const SIZES = Object.freeze({ 'zero turns': 0, ['many turns (' + MANY_TURNS + ')']: MANY_TURNS })
const ID = Object.freeze({ a: HEADER.id + '-a' })
const GARBAGE = 'not a session log\n'
const LINE = '\n'
const ENCODING = 'utf8'
const UNKNOWN_EVENT = 'fishball/not-a-dsh-event'

/** One host over a fresh home, closed and removed after the case. */
async function openWorld(t) {
  const { ctx, home, cwd, store } = await openHost(t, HOST.tempPrefix)
  const otherCwd = path.join(home, HOST.otherCwd)
  fs.mkdirSync(otherCwd)
  const S = await moduleOf('session-store')
  const { archiveEvents } = await moduleOf('archive-events')
  const persistence = ctx.get(REQ.services.persistence)
  const registry = ctx.get(REQ.services.workspaces)
  const world = {
    ctx, S, cwd, otherCwd, persistence, registry,
    store,
    header: (id, patch = {}) => ({ ...HEADER, id, cwd, ...patch }),
    eventsFor: (header, turns = turnsOf(1)) => archiveEvents(turns, header),
    /** Stage the default one-turn log under id; answers {header, events}. */
    async staged(id, turns) {
      const header = world.header(id)
      const events = world.eventsFor(header, turns)
      await world.store.stage(header, events)
      return { header, events }
    },
    inWorkspace: async (id) => (await registry.resolveByPath(cwd))?.sessionIds.includes(id) ?? false,
    listed: async (id) => (await persistence.list()).some((item) => (item.header?.id ?? item.id) === id),
    readCold: (id) => world.store.readCold(id),
  }
  return world
}

const rejectsWith = (S, promise, code) => assert.rejects(promise, (error) => {
  assert.ok(error instanceof S.HistoryStoreError, 'not a HistoryStoreError: ' + error?.name + ' ' + error?.message)
  assert.ok(error instanceof Error)
  assert.equal(error.code, code)
  return true
})
/** Every key order reversed, recursively (same JSON value, other key order). */
const reversedKeys = (value) => Array.isArray(value) ? value.map(reversedKeys)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reversedKeys(v)])) : value
/** A copy of events with the first text block of the first assistant message replaced. */
const withText = (events, value) => events.map((e) => e.type !== REQ.event.assistant ? e
  : { ...e, data: { ...e.data, message: { ...e.data.message, content: [{ type: REQ.textBlock, text: value }] } } })
const reseq = (events) => events.map((e, seq) => ({ ...e, seq }))

export function registerStoreCases() {
  caseTest('HT-STO-EP-03', 'operations', 'SessionStore offers stage, readCold, lease and stat, and no retire, restore or remove (I1)', async (tc) => {
    const w = await openWorld(tc)
    for (const name of REQ.storeMethods) assert.equal(typeof w.store[name], 'function', name)
    for (const name of REQ.withdrawnStoreMethods) assert.equal(w.store[name], undefined, name)
  })

  // ============================================================== eventsDigest (EP, BVA)
  const digestOf = async (events) => (await moduleOf('session-store')).eventsDigest(events)
  const base = async () => (await moduleOf('archive-events')).archiveEvents(turnsOf(2), HEADER)
  caseTest('HT-STO-BVA-01', 'empty list and a log', 'eventsDigest of an empty list and of a log is a 64-digit lower-case hex sha256', async () => {
    for (const events of [[], await base()]) assert.match(await digestOf(events), REQ.digest.pattern)
  })
  for (const [row, change, same] of [
    ['a deep copy', (e) => structuredClone(e), true],
    ['every key order reversed', reversedKeys, true],
    ['one text character', (e) => withText(e, 'reply 0!'), false],
    ['one event time', (e) => e.map((x, i) => i === e.length - 1 ? { ...x, time: x.time + 1 } : x), false],
    ['one event fewer', (e) => e.slice(0, -1), false],
    ['one event more', (e) => [...e, { ...e.at(-1), seq: e.length }], false],
    ['two events swapped', (e) => [e[1], e[0], ...e.slice(2)], false],
  ]) {
    caseTest('HT-STO-EP-02', row, 'eventsDigest with ' + row + ' is ' + (same ? 'equal' : 'different'), async () => {
      const events = await base()
      const [a, b] = [await digestOf(events), await digestOf(change(events))]
      assert.equal(a === b, same, a + ' vs ' + b)
    })
  }

  // ============================================================== stage: fresh (BVA), header completion (DT)
  for (const [row, count] of Object.entries(SIZES)) {
    caseTest('HT-STO-ST-01', row, row + ': stage writes the stored V4 header, readCold returns the events, listed and attached to the cwd workspace', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a, turnsOf(count))
      assert.deepEqual((await w.store.stat(ID.a))?.header, await storedHeaderOf(header))
      assert.deepEqual(await w.readCold(ID.a), events)
      assert.equal(await w.listed(ID.a), true, 'listed by persistence')
      assert.equal(await w.inWorkspace(ID.a), true, 'attached to the cwd workspace')
    })
  }
  for (const [row, patch, kept] of [
    ['caller version, isSeeded and delegationDepth', { version: 3, isSeeded: true, delegationDepth: 2 }, {}],
    ['agentPreset', { agentPreset: 'fishball' }, { agentPreset: 'fishball' }],
  ]) {
    caseTest('HT-STO-DT-01', row, 'stage with ' + row + ': version and storedHeader always win, other fields are kept', async (tc) => {
      const w = await openWorld(tc)
      const header = w.header(ID.a)
      await w.store.stage({ ...header, ...patch }, w.eventsFor(header))
      assert.deepEqual((await w.store.stat(ID.a))?.header, await storedHeaderOf({ ...header, ...kept }))
    })
  }

  // ============================================================== stage: invalid logs are refused before any write (DT)
  for (const [row, broken] of [
    ['a seq gap', (e) => e.filter((_, i) => i !== 3)],
    ['an unknown event type', (e) => e.map((x, i) => i === e.length - 1 ? { ...x, type: UNKNOWN_EVENT } : x)],
    ['turns numbered from 2 (stored-V4 only)', (e) => e.map((x) => typeof x.data?.turn === 'number' ? { ...x, data: { ...x.data, turn: x.data.turn + 1 } } : x)],
    ['the system head before turn 1', (e) => reseq([e.find((x) => x.type === REQ.event.system), ...e.filter((x) => x.type !== REQ.event.system)])],
  ]) {
    caseTest('HT-STO-DT-02', row, 'stage of a log with ' + row + ' rejects history-invalid-log and stores nothing', async (tc) => {
      const w = await openWorld(tc)
      const header = w.header(ID.a)
      const events = broken(w.eventsFor(header))
      const verdict = await dshVerdict(events, header)
      assert.ok(verdict.create !== undefined || verdict.stored !== undefined, 'fixture: DSH accepts this log')
      await rejectsWith(w.S, w.store.stage(header, events), REQ.logCode.invalidLog)
      assert.equal(await w.store.stat(ID.a), undefined)
      assert.equal(await w.listed(ID.a), false)
      assert.equal(await w.inWorkspace(ID.a), false)
    })
  }

  // ============================================================== stage again: idempotent (ST) or a conflict (DT)
  for (const [row, between, patch] of [
    ['same header and events', async () => {}, {}],
    ['detached in between (attaches again)', async (w) => (await w.registry.resolveByPath(w.cwd)).detachSession(ID.a), {}],
    ['caller fixed fields that storedHeader overrides', async () => {}, { version: 3, isSeeded: true, delegationDepth: 2 }],
  ]) {
    caseTest('HT-STO-ST-02', row, 'stage twice, ' + row + ': resolves, the log is unchanged and the session attached', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a)
      const size = (await w.store.stat(ID.a)).sizeBytes
      await between(w)
      await w.store.stage({ ...header, ...patch }, structuredClone(events))
      assert.equal((await w.store.stat(ID.a)).sizeBytes, size)
      assert.deepEqual(await w.readCold(ID.a), events)
      assert.equal(await w.inWorkspace(ID.a), true)
    })
  }
  for (const [row, again] of [
    ['one reply text changed', (w, h, e) => [h, withText(e, 'another reply')]],
    // (one turn more is a stored prefix: resumed, HT-STO-ST-04)
    ['one turn fewer', (w, h) => [h, w.eventsFor(h, turnsOf(0))]],
    ['createdAt one ms later', (w, h, e) => [{ ...h, createdAt: h.createdAt + 1 }, e]],
    ['another cwd', (w, h, e) => [{ ...h, cwd: w.otherCwd }, e]],
    ['an agentPreset added', (w, h, e) => [{ ...h, agentPreset: 'fishball' }, e]],
  ]) {
    caseTest('HT-STO-DT-03', row, 'stage of an existing id with ' + row + ' rejects history-id-conflict; the stored log is unchanged', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a)
      const before = await w.store.stat(ID.a)
      await rejectsWith(w.S, w.store.stage(...again(w, header, events)), REQ.logCode.idConflict)
      assert.deepEqual(await w.store.stat(ID.a), before)
      assert.deepEqual(await w.readCold(ID.a), events)
    })
  }
  for (const [row, corrupt] of [
    // (a header followed by an unreadable line is a torn tail DSH drops: resumed, HT-STO-ST-04)
    ['no readable header', () => GARBAGE],
  ]) {
    caseTest('HT-STO-DT-04', row, 'stage over an existing log with ' + row + ' rejects history-id-conflict and leaves its bytes as they are', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a)
      const file = (await w.store.stat(ID.a)).location.path
      const bytes = corrupt(fs.readFileSync(file, ENCODING))
      fs.writeFileSync(file, bytes)
      await rejectsWith(w.S, w.store.stage(header, events), REQ.logCode.idConflict)
      assert.equal(fs.readFileSync(file, ENCODING), bytes)
    })
  }

  // A write cut short (a crash mid-append): the stored log is a strict prefix of the planned one, torn mid-line or at a
  // line end. Re-staging the same plan resumes it (DSH's write path drops a torn tail before appending), so a restart
  // never fails the generation with history-id-conflict (review round 7, P2-1).
  for (const [row, cut] of [
    ['torn at 50% of its bytes', (bytes) => bytes.subarray(0, Math.floor(bytes.length * 0.5))],
    ['torn at 97% of its bytes', (bytes) => bytes.subarray(0, Math.floor(bytes.length * 0.97))],
    ['cut after its header line', (bytes) => bytes.subarray(0, bytes.indexOf(LINE) + 1)],
    ['an unreadable line after its header', (bytes) => Buffer.from(String(bytes).split(LINE)[0] + LINE + GARBAGE)],
  ]) {
    caseTest('HT-STO-ST-04', row, 'stage over its own interrupted write (' + row + ') resumes it: resolves, readCold returns the planned events, attached', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a, turnsOf(5))
      const file = (await w.store.stat(ID.a)).location.path
      const whole = fs.readFileSync(file)
      fs.writeFileSync(file, cut(whole))
      assert.ok((await w.readCold(ID.a)).length < events.length, 'harness: the cut kept every event')
      await w.store.stage(header, structuredClone(events))
      assert.deepEqual(await w.readCold(ID.a), events)
      assert.equal(await w.inWorkspace(ID.a), true)
    })
  }

  // ============================================================== lease (ST)
  caseTest('HT-STO-ST-03', 'lease', 'lease: free → held (a second lease rejects SessionAlreadyOwnedError) → released → held again; release twice is harmless', async (tc) => {
    const w = await openWorld(tc)
    await w.staged(ID.a)
    const first = await w.store.lease(ID.a)
    await assert.rejects(w.store.lease(ID.a), (error) => error?.name === REQ.ownedError || error?.constructor?.name === REQ.ownedError)
    await first.release()
    await first.release()
    const second = await w.store.lease(ID.a)
    await second.release()
    await second.release()
  })
}
