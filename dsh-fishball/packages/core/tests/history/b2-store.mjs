/**
 * HT-STO: session-store.js eventsDigest, HistoryStoreError and SessionStore (block B2; ARCHITECTURE.md
 * §2.2, §2.4, §5.1, §7 Q3/G0-2/G0-5/G0-6). Black box over DSH's REAL services: each case composes an
 * in-process cordis host on a throwaway home (TempDirsHelper, the run's own temp folder) from the installed
 * DSH's dsh-session, dsh-storage(-json, -domain), dsh-session-persistence-jsonl, dsh-workspace and
 * dsh-session-query, and gives SessionStore that context. Observation is public only: the store's
 * methods, persistence stat/list, sessionQuery.readSession, the workspace registry and the files on disk.
 * Valid logs come from archiveEvents (the block's other export, HT-AEV).
 *
 * Techniques: ST (stage → re-stage; lease free → held → released; retire twice; remove twice, under a
 * held lease), DT (re-stage verdict per changed header field or events; invalid log rows; remove's
 * location rule), BVA (0, 1 and many turns; empty event list digest; never-staged id), EP (digest
 * key-order and content partitions).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { HEADER, MANY_TURNS, REQ, dshVerdict, historyOf, moduleOf, storedHeaderOf, turnsOf } from './b2-fixtures.mjs'

const DIRS = Object.freeze({ storage: 'storage', sessions: 'sessions', cwd: 'work', otherCwd: 'elsewhere' })
const HOST = Object.freeze({
  tempPrefix: 'fbtest-ht-b2-store-',
  /** DSH plugins in load order: [package, loaded as a module row (apply export) or its default class, config(home)]. */
  plugins: Object.freeze([
    ['dsh-session', false, () => ({})],
    ['dsh-storage', false, () => ({})],
    ['dsh-storage-json', true, (home) => ({ root: path.join(home, DIRS.storage) })],
    ['dsh-storage-domain', true, () => ({ backend: 'json' })],
    ['dsh-session-persistence-jsonl', true, (home) => ({ root: path.join(home, DIRS.sessions), compression: 'none' })],
    ['dsh-workspace', false, () => ({})],
    ['dsh-session-query', false, () => ({})],
  ]),
})
const SIZES = Object.freeze({ 'zero turns': 0, 'one turn': 1, ['many turns (' + MANY_TURNS + ')']: MANY_TURNS })
const ID = Object.freeze({ a: HEADER.id + '-a', b: HEADER.id + '-b', never: HEADER.id + '-never-staged' })
const GARBAGE = 'not a session log\n'
const LINE = '\n'
const ENCODING = 'utf8'
const UNKNOWN_EVENT = 'fishball/not-a-dsh-event'

/** One host over a fresh home, closed and removed after the case. */
async function openWorld(t) {
  const dirs = new TempDirsHelper()
  const home = dirs.make(HOST.tempPrefix)
  const cwd = path.join(home, DIRS.cwd)
  const otherCwd = path.join(home, DIRS.otherCwd)
  for (const dir of [cwd, otherCwd]) fs.mkdirSync(dir)
  const { Context } = await importRuntime('cordis')
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); dirs.removeAll() })
  for (const [name, row, config] of HOST.plugins) {
    const mod = await importRuntime(name)
    await ctx.plugin(row ? mod : mod.default, config(home)).await()
  }
  const S = await moduleOf('session-store')
  const { archiveEvents } = await moduleOf('archive-events')
  const persistence = ctx.get(REQ.services.persistence)
  const registry = ctx.get(REQ.services.workspaces)
  const world = {
    ctx, S, cwd, otherCwd, persistence, registry,
    store: new S.SessionStore(ctx),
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
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  // ============================================================== HISTORY additions (EP)
  t('HT-STO-EP-01', 'vocabulary', 'HISTORY has storedHeader, digest sha256/hex, lease access write, removable jsonl and the three store log codes', async () => {
    const h = await historyOf()
    assert.deepEqual({ ...h.storedHeader }, { ...REQ.storedHeader })
    assert.deepEqual({ ...h.digest }, { algorithm: REQ.digest.algorithm, encoding: REQ.digest.encoding })
    assert.equal(h.leaseAccess, REQ.leaseAccess)
    assert.equal(h.removableLocation, REQ.removableLocation)
    for (const [key, code] of Object.entries(REQ.logCode)) assert.equal(h.logCode[key], code, key)
  })

  // ============================================================== eventsDigest (EP, BVA)
  const digestOf = async (events) => (await moduleOf('session-store')).eventsDigest(events)
  const base = async () => (await moduleOf('archive-events')).archiveEvents(turnsOf(2), HEADER)
  for (const [row, other] of [['empty list', () => []], ['a log', (events) => events]]) {
    t('HT-STO-BVA-01', row, 'eventsDigest of ' + row + ' is a 64-digit lower-case hex sha256', async () => {
      assert.match(await digestOf(other(await base())), REQ.digest.pattern)
    })
  }
  for (const [row, change, same] of [
    ['a deep copy', (e) => structuredClone(e), true],
    ['every key order reversed', reversedKeys, true],
    ['one text character', (e) => withText(e, 'reply 0!'), false],
    ['one trailing space', (e) => withText(e, 'reply 0 '), false],
    ['one event time', (e) => e.map((x, i) => i === e.length - 1 ? { ...x, time: x.time + 1 } : x), false],
    ['one event fewer', (e) => e.slice(0, -1), false],
    ['one event more', (e) => [...e, { ...e.at(-1), seq: e.length }], false],
    ['two events swapped', (e) => [e[1], e[0], ...e.slice(2)], false],
  ]) {
    t('HT-STO-EP-02', row, 'eventsDigest with ' + row + ' is ' + (same ? 'equal' : 'different'), async () => {
      const events = await base()
      const [a, b] = [await digestOf(events), await digestOf(change(events))]
      assert.equal(a === b, same, a + ' vs ' + b)
    })
  }

  // ============================================================== stage: fresh (BVA), header completion (DT)
  for (const [row, count] of Object.entries(SIZES)) {
    t('HT-STO-ST-01', row, row + ': stage writes the stored V4 header, readCold returns the events, listed and attached to the cwd workspace', async (tc) => {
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
    t('HT-STO-DT-01', row, 'stage with ' + row + ': version and storedHeader always win, other fields are kept', async (tc) => {
      const w = await openWorld(tc)
      const header = w.header(ID.a)
      await w.store.stage({ ...header, ...patch }, w.eventsFor(header))
      assert.deepEqual((await w.store.stat(ID.a))?.header, await storedHeaderOf({ ...header, ...kept }))
    })
  }

  // ============================================================== stage: invalid logs are refused before any write (DT)
  for (const [row, broken] of [
    ['a seq gap', (e) => e.filter((_, i) => i !== 3)],
    ['seqs from 1', (e) => e.map((x) => ({ ...x, seq: x.seq + 1 }))],
    ['an unknown event type', (e) => e.map((x, i) => i === e.length - 1 ? { ...x, type: UNKNOWN_EVENT } : x)],
    ['turns numbered from 2 (stored-V4 only)', (e) => e.map((x) => typeof x.data?.turn === 'number' ? { ...x, data: { ...x.data, turn: x.data.turn + 1 } } : x)],
    ['the system head before turn 1', (e) => reseq([e.find((x) => x.type === REQ.event.system), ...e.filter((x) => x.type !== REQ.event.system)])],
  ]) {
    t('HT-STO-DT-02', row, 'stage of a log with ' + row + ' rejects history-invalid-log and stores nothing', async (tc) => {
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
    t('HT-STO-ST-02', row, 'stage twice, ' + row + ': resolves, the log is unchanged and the session attached', async (tc) => {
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
    ['one turn more', (w, h) => [h, w.eventsFor(h, turnsOf(2))]],
    ['zero turns instead of one', (w, h) => [h, w.eventsFor(h, [])]],
    ['createdAt one ms later', (w, h, e) => [{ ...h, createdAt: h.createdAt + 1 }, e]],
    ['another cwd', (w, h, e) => [{ ...h, cwd: w.otherCwd }, e]],
    ['an agentPreset added', (w, h, e) => [{ ...h, agentPreset: 'fishball' }, e]],
  ]) {
    t('HT-STO-DT-03', row, 'stage of an existing id with ' + row + ' rejects history-id-conflict; the stored log is unchanged', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a)
      const before = await w.store.stat(ID.a)
      await rejectsWith(w.S, w.store.stage(...again(w, header, events)), REQ.logCode.idConflict)
      assert.deepEqual(await w.store.stat(ID.a), before)
      assert.deepEqual(await w.readCold(ID.a), events)
    })
  }
  for (const [row, corrupt] of [
    ['no readable header', () => GARBAGE],
    ['header kept, events corrupt', (bytes) => bytes.split(LINE)[0] + LINE + GARBAGE],
  ]) {
    t('HT-STO-DT-04', row, 'stage over an existing log with ' + row + ' rejects history-id-conflict and leaves its bytes as they are', async (tc) => {
      const w = await openWorld(tc)
      const { header, events } = await w.staged(ID.a)
      const file = (await w.store.stat(ID.a)).location.path
      const bytes = corrupt(fs.readFileSync(file, ENCODING))
      fs.writeFileSync(file, bytes)
      await rejectsWith(w.S, w.store.stage(header, events), REQ.logCode.idConflict)
      assert.equal(fs.readFileSync(file, ENCODING), bytes)
    })
  }

  // ============================================================== lease (ST)
  t('HT-STO-ST-03', 'lease', 'lease: free → held (a second lease rejects SessionAlreadyOwnedError) → released → held again; release twice is harmless', async (tc) => {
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

  // ============================================================== retire (ST)
  t('HT-STO-ST-04', 'retire', 'retire: archived and detached from its cwd workspace; a second retire resolves; another session is untouched', async (tc) => {
    const w = await openWorld(tc)
    await w.staged(ID.a)
    await w.staged(ID.b)
    for (const round of [1, 2]) {
      await w.store.retire(ID.a)
      assert.deepEqual(w.registry.archivedSessionIds.filter((id) => id === ID.a), [ID.a], 'round ' + round)
      assert.equal(await w.inWorkspace(ID.a), false, 'round ' + round)
    }
    assert.equal(w.registry.archivedSessionIds.includes(ID.b), false)
    assert.equal(await w.inWorkspace(ID.b), true)
  })

  // ============================================================== remove (ST, BVA, DT)
  t('HT-STO-ST-05', 'remove', 'remove: stat undefined, unlisted, folder deleted, detached; a second remove resolves; another session is untouched', async (tc) => {
    const w = await openWorld(tc)
    await w.staged(ID.a)
    const { events: other } = await w.staged(ID.b)
    const folder = path.dirname((await w.store.stat(ID.a)).location.path)
    for (const round of [1, 2]) {
      await w.store.remove(ID.a)
      assert.equal(await w.store.stat(ID.a), undefined, 'round ' + round)
      assert.equal(await w.listed(ID.a), false)
      assert.equal(fs.existsSync(folder), false)
      assert.equal(await w.inWorkspace(ID.a), false)
    }
    assert.deepEqual(await w.readCold(ID.b), other)
    assert.equal(await w.listed(ID.b), true)
    assert.equal(await w.inWorkspace(ID.b), true)
  })
  t('HT-STO-BVA-02', 'never staged', 'remove of an id that was never staged resolves and changes nothing', async (tc) => {
    const w = await openWorld(tc)
    const { events } = await w.staged(ID.a)
    await w.store.remove(ID.never)
    assert.deepEqual(await w.readCold(ID.a), events)
  })
  t('HT-STO-ST-06', 'held lease', 'remove while a lease is held rejects and deletes nothing; after release it removes', async (tc) => {
    const w = await openWorld(tc)
    const { events } = await w.staged(ID.a)
    const folder = path.dirname((await w.store.stat(ID.a)).location.path)
    const held = await w.store.lease(ID.a)
    await assert.rejects(w.store.remove(ID.a))
    assert.equal(fs.existsSync(folder), true)
    assert.deepEqual(await w.readCold(ID.a), events)
    await held.release()
    await w.store.remove(ID.a)
    assert.equal(await w.store.stat(ID.a), undefined)
  })
  for (const [row, locate, refused] of [
    ['kind not jsonl', (loc) => ({ ...loc, kind: 'sqlite' }), true],
    ['folder named otherwise', (loc) => ({ ...loc, path: path.join(path.dirname(path.dirname(loc.path)), ID.b, path.basename(loc.path)) }), true],
    ['log directly in the parent folder', (loc) => ({ ...loc, path: path.join(path.dirname(path.dirname(loc.path)), path.basename(loc.path)) }), true],
    ['its own jsonl folder', (loc) => loc, false],
  ]) {
    t('HT-STO-DT-05', row, 'remove when stat().location is ' + row + (refused ? ' rejects history-remove-refused and deletes nothing' : ' deletes the folder'), async (tc) => {
      const w = await openWorld(tc)
      const { events } = await w.staged(ID.a)
      const real = await w.persistence.stat(ID.a)
      const folder = path.dirname(real.location.path)
      // Only stat's answer is altered; every other persistence call reaches DSH's real service.
      const persistence = new Proxy(w.persistence, {
        get: (target, key) => key === 'stat'
          ? async (id) => { const snap = await target.stat(id); return snap && { ...snap, location: locate(snap.location) } }
          : (typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
      })
      const store = new w.S.SessionStore({ get: (name) => name === REQ.services.persistence ? persistence : w.ctx.get(name) })
      if (!refused) {
        await store.remove(ID.a)
        assert.equal(fs.existsSync(folder), false)
        return
      }
      await rejectsWith(w.S, store.remove(ID.a), REQ.logCode.removeRefused)
      assert.equal(fs.existsSync(folder), true)
      assert.deepEqual(await w.readCold(ID.a), events)
      assert.equal(await w.inWorkspace(ID.a), true)
    })
  }
}
