/**
 * TOK-EXPOSE: the token registry's expose(entryKey, value, isPaired) → Promise<'exposed' | 'not-exposable'> (token-first
 * item 2; ARCH §6 "Registry", §11 tests/tokens/phone-cases; amended by the code review, the lead 2026-12-11: isPaired
 * is a function (entryKey) => boolean, the pair store's view, which the registry asks right before its write). An
 * entry becomes a phone entry (phone: true) only here.
 *
 * - Decision Table over (the value is THAT entry's) × (listed, enabled, usable) × (isPaired, already phone): 'exposed'
 *   iff the value matches that entry's digest, the entry is listed, enabled and usable (not in a token-duplicate
 *   problem), and it is unpaired or already phone: true; every other rule 'not-exposable' with nothing changed
 *   (entries, records, generation, revocations). isPaired is asked with the entry's key; for an entry already phone its
 *   answer does not matter. A call without isPaired rejects (never a synchronous throw).
 * - Equivalence Partitioning over non-string values (one row each).
 * - State Transition of the entry: ordinary → phone (expose) → phone (expose again: idempotent) → restart (persisted)
 *   → Off (still phone, matches nothing); a legacy record without the field loads as ordinary.
 * - A store write failure rejects and changes nothing (the entry stays ordinary, also after a restart).
 * Level: integration over the real registry and DSH storage (world.mjs).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { FIXTURE, STORE, TOKEN_VALUE } from './constants.mjs'
import { PHONE_SETTINGS } from '../phone/constants.mjs'
import { assertMarked } from './phone-cases.mjs'
import { digestOf, worldFor } from './world.mjs'

const ID = Object.freeze({ dt: 'TOK-EXPOSE-DT-01', ep: 'TOK-EXPOSE-EP-01', st: 'TOK-EXPOSE-ST-01', fail: 'TOK-EXPOSE-DT-02' })
const MARK = PHONE_SETTINGS.entryKey
/** expose's answers (item 2's contract). */
const ANSWER = Object.freeze({ exposed: 'exposed', notExposable: 'not-exposable' })
/** The pair store's view as the caller hands it (a function of the entry key). */
const UNPAIRED = () => false
const PAIRED = () => true
/** Directory and file modes for the write-failure row (as cases.mjs E2 locks the records). */
const MODE = Object.freeze({ readOnlyDir: 0o555, readOnlyFile: 0o444, ownerDir: 0o755, ownerFile: 0o644 })
/** A value no entry was created for (same shape as a generated one). */
const strangerValue = () => TOKEN_VALUE.generatedPrefix + randomBytes(TOKEN_VALUE.generatedBytes).toString('base64url')
/** Everything expose may change, as plain data: the entries as listed and got, the stored records, the revocations. */
const snapshot = (world) => JSON.parse(JSON.stringify({ list: world.registry.list(), got: world.registry.list().map((e) => world.registry.get(e.entryKey)), records: world.records(), revocations: world.revocations }))
const generationOf = (world, entryKey) => world.registry.get(entryKey)?.generation

/** Registers the expose rows through `counter` (../support/case-count.mjs). */
export function registerExposeCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, async (t) => fn(await worldFor(t, sdk), t))
  const create = (world, label = FIXTURE.labelA) => world.registry.create(label)
  /** The world after `made` was exposed (a harness step: must answer exposed). */
  const exposed = async (world, made, options = UNPAIRED) => {
    assert.equal(await world.registry.expose(made.entryKey, made.value, options), ANSWER.exposed, 'harness: expose did not answer exposed')
    return made
  }
  /** `call` answers not-exposable and changes nothing; `made` (if given) is still an ordinary entry. */
  const assertRefused = async (world, call, made) => {
    const before = snapshot(world)
    assert.equal(await call(), ANSWER.notExposable)
    assert.deepEqual(snapshot(world), before, 'a refused expose changed the registry')
    if (made !== undefined) assert.notEqual(world.registry.get(made.entryKey)?.[MARK], true, 'a refused expose made a phone entry')
  }

  // ---- 'exposed' ----
  row(ID.dt, '1 (unpaired, its own value)', 'expose(entry, its value, () => false) → exposed; get, list and match show phone: true; the generation is unchanged and no revocation fired', async (world) => {
    const made = await create(world)
    const generation = generationOf(world, made.entryKey)
    assert.equal(await world.registry.expose(made.entryKey, made.value, UNPAIRED), ANSWER.exposed)
    assertMarked(world, made, true)
    assert.equal(generationOf(world, made.entryKey), generation, 'the generation moved')
    assert.deepEqual(world.revocations, [], 'expose fired onRevoked')
    assert.equal(world.registry.get(made.entryKey).enabled, true)
  })
  row(ID.dt, '2 (paired, already phone)', 'an exposed entry that has a pair now: expose(..., () => true) → exposed, and so with () => false (for a phone entry the answer does not matter); still phone', async (world) => {
    const made = await exposed(world, await create(world))
    for (const isPaired of [PAIRED, UNPAIRED]) assert.equal(await world.registry.expose(made.entryKey, made.value, isPaired), ANSWER.exposed, String(isPaired))
    assertMarked(world, made, true)
  })
  row(ID.dt, '1 (isPaired asked)', 'expose of an ordinary entry asks isPaired, and only with that entry\'s key', async (world) => {
    const [made] = [await create(world), await create(world, FIXTURE.labelB)]
    const asked = []
    assert.equal(await world.registry.expose(made.entryKey, made.value, (key) => { asked.push(key); return false }), ANSWER.exposed)
    assert.ok(asked.length > 0, 'isPaired was never asked')
    assert.deepEqual([...new Set(asked)], [made.entryKey])
  })
  row(ID.dt, '9 (no isPaired)', 'expose(entry, its value) without isPaired returns a promise that rejects (no synchronous throw); the entry stays ordinary', async (world) => {
    const made = await create(world)
    let call
    assert.doesNotThrow(() => { call = world.registry.expose(made.entryKey, made.value) })
    await assert.rejects(call)
    assertMarked(world, made, false)
  })
  row(ID.st, 'idempotent', 'expose again (same entry and value) → exposed; nothing changes (entries, records, revocations)', async (world) => {
    const made = await exposed(world, await create(world))
    const before = snapshot(world)
    assert.equal(await world.registry.expose(made.entryKey, made.value, UNPAIRED), ANSWER.exposed)
    assert.deepEqual(snapshot(world), before)
  })
  row(ID.st, 'restart', 'exposed, then a connector restart over the same storage: still phone: true and its value matches; an ordinary entry beside it stays ordinary', async (world) => {
    const made = await exposed(world, await create(world))
    const page = await create(world, FIXTURE.labelB)
    const next = await world.restart()
    assert.deepEqual(next.startResult, { ok: true })
    assertMarked(next, made, true)
    assertMarked(next, page, false)
  })
  row(ID.st, 'Off', 'an exposed entry switched off: still listed as phone, enabled false, its value matches nothing', async (world) => {
    const made = await exposed(world, await create(world))
    assert.deepEqual(await world.save(world.doc.tokens.map((i) => (i.key === made.entryKey ? { ...i, enabled: false } : i))), { ok: true })
    const entry = world.registry.get(made.entryKey)
    assert.deepEqual([entry.enabled, entry[MARK]], [false, true])
    assert.equal(world.registry.match(made.value), undefined)
  })
  row(ID.st, 'older record', 'a record stored without the phone field loads as phone: false and still authenticates', async (world) => {
    const made = await exposed(world, await create(world))
    const next = await world.restart({
      stage: (table) => {
        const [key] = [...table.entries()].find(([, r]) => r?.entryKey === made.entryKey) ?? []
        assert.ok(key, 'harness: no record for the entry')
        return table.update(key, (r) => {
          const { [MARK]: _dropped, ...older } = r
          return older
        })
      },
    })
    assert.deepEqual(next.startResult, { ok: true })
    assertMarked(next, made, false)
  })

  // ---- 'not-exposable', nothing changed ----
  row(ID.dt, '3 (wrong value)', 'a value no entry has → not-exposable', async (world) => {
    const made = await create(world)
    await assertRefused(world, () => world.registry.expose(made.entryKey, strangerValue(), UNPAIRED), made)
  })
  row(ID.dt, '4 (another entry\'s value)', 'entry A with entry B\'s value → not-exposable; neither becomes phone', async (world) => {
    const [a, b] = [await create(world), await create(world, FIXTURE.labelB)]
    await assertRefused(world, () => world.registry.expose(a.entryKey, b.value, UNPAIRED), a)
    assertMarked(world, b, false)
  })
  row(ID.dt, '5 (disabled)', 'an Off entry with its own value → not-exposable', async (world) => {
    const made = await create(world)
    assert.deepEqual(await world.save(world.doc.tokens.map((i) => (i.key === made.entryKey ? { ...i, enabled: false } : i))), { ok: true })
    await assertRefused(world, () => world.registry.expose(made.entryKey, made.value, UNPAIRED), made)
  })
  row(ID.dt, '6 (removed)', 'a deleted entry with its former value → not-exposable', async (world) => {
    const made = await create(world)
    assert.deepEqual(await world.save(world.doc.tokens.filter((i) => i.key !== made.entryKey)), { ok: true })
    await assertRefused(world, () => world.registry.expose(made.entryKey, made.value, UNPAIRED))
  })
  row(ID.dt, '7 (unknown key)', 'a key no entry ever had, with a live entry\'s value → not-exposable', async (world) => {
    const made = await create(world)
    await assertRefused(world, () => world.registry.expose(FIXTURE.handKey, made.value, UNPAIRED), made)
  })
  row(ID.dt, '8 (paired, not phone)', 'an ordinary entry that has a pair: expose(..., () => true) → not-exposable', async (world) => {
    const made = await create(world)
    await assertRefused(world, () => world.registry.expose(made.entryKey, made.value, PAIRED), made)
  })
  // Unusable entries (the token-duplicate problems of AUTH-DT-13 rule 9, found at start): listed, read enabled: false.
  row(ID.dt, '10 (duplicate key)', 'a hand edit left two items sharing the entry\'s key (found at start): its own value → not-exposable', async (world) => {
    const made = await create(world)
    world.doc.tokens = [...world.doc.tokens, { label: FIXTURE.labelCopy, enabled: true, key: made.entryKey }]
    const next = await world.restart()
    await assertRefused(next, () => next.registry.expose(made.entryKey, made.value, UNPAIRED), made)
  })
  row(ID.dt, '10 (duplicate digest)', 'two records share one digest (store edited by hand, found at start): either entry with that value → not-exposable', async (world) => {
    const [a, b] = [await create(world), await create(world, FIXTURE.labelB)]
    const next = await world.restart({
      stage: (table) => {
        const [key] = [...table.entries()].find(([, r]) => r?.entryKey === b.entryKey) ?? []
        assert.ok(key, 'harness: no record for the entry')
        return table.update(key, (r) => ({ ...r, [STORE.digestField]: digestOf(a.value) }))
      },
    })
    await assertRefused(next, () => next.registry.expose(a.entryKey, a.value, UNPAIRED), a)
    await assertRefused(next, () => next.registry.expose(b.entryKey, a.value, UNPAIRED), b)
  })
  row(ID.dt, '10 (added by hand)', 'an item added by hand (no record, found at start): its key with a live entry\'s value → not-exposable', async (world) => {
    const made = await create(world)
    world.doc.tokens = [...world.doc.tokens, { label: FIXTURE.handLabel, enabled: true, key: FIXTURE.handKey }]
    const next = await world.restart()
    assert.ok(next.registry.get(FIXTURE.handKey), 'harness: the hand-added item is not listed')
    await assertRefused(next, () => next.registry.expose(FIXTURE.handKey, made.value, UNPAIRED), made)
  })
  for (const value of FIXTURE.nonStrings) {
    row(ID.ep, 'value ' + (JSON.stringify(value) ?? String(value)), `a non-string value (${JSON.stringify(value) ?? String(value)}) → not-exposable`, async (world) => {
      const made = await create(world)
      await assertRefused(world, () => world.registry.expose(made.entryKey, value, UNPAIRED), made)
    })
  }

  // ---- a failed write ----
  row(ID.fail, 'write fails', 'the records cannot be written: expose rejects; the entry stays phone: false, also after a restart', async (world) => {
    const made = await create(world)
    const domain = path.join(world.root, FIXTURE.domainDir)
    const entries = [domain, ...fs.readdirSync(domain, { recursive: true }).map((d) => path.join(domain, String(d)))]
    const dirs = entries.filter((p) => fs.statSync(p).isDirectory())
    const files = entries.filter((p) => fs.statSync(p).isFile())
    for (const f of files) fs.chmodSync(f, MODE.readOnlyFile)
    for (const d of dirs) fs.chmodSync(d, MODE.readOnlyDir)
    try {
      await assert.rejects(world.registry.expose(made.entryKey, made.value, UNPAIRED))
    } finally {
      for (const d of dirs) fs.chmodSync(d, MODE.ownerDir)
      for (const f of files) fs.chmodSync(f, MODE.ownerFile)
    }
    assertMarked(world, made, false)
    assert.notEqual(world.recordOfKey(made.entryKey)?.[1]?.[MARK], true, 'the record says phone')
    assertMarked(await world.restart(), made, false)
  })
}
