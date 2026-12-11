/**
 * R1 (the user, 2026-12-09) at unit level: core's two exported helpers of the generated `identity.id`
 * (packages/core/src/main/identity.js), driven through their signatures only:
 *   openGeneratedId(ctx, {defineDomain, domainTable}) → {id, markerKey, close}: the id kept in core's storage domain
 *     `fishball_core_main` (table identity, key generated-id), generated once (`fb-` + 16 of a–z 2–7); since
 *     prompt-cache stability (1) also the per-install tool-marker key (32 random bytes, base64url) in the same table
 *     under key tool-marker-key, created on the first open and answered unchanged by every reopen;
 *   saveGeneratedId(ctx, read, generated): ctx gives `settings.mutate(ns, ops)` and `get(name)`; `read()` is the live
 *     identity.id setting, re-read just before saving (a value that appeared meanwhile is kept); with DSH's `hmr`
 *     service exposing `executing.exit`, the save runs inside `exit(fn)` (outside a running HMR transaction).
 * The storage is the current DSH's real stack in a throwaway root (../identity/storage.mjs), so a reopen is a
 * restart over the same files. The booted rows (save after app ready, restart, failure) are cases.mjs MGR-ID.
 * Techniques: EP/BVA of the id's form, a state transition (first open → reopen), a decision table of save.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { importBound } from 'fishball-test-helpers/bind'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { storageContext } from '../identity/storage.mjs'
import { GENERATED, IDENTITY } from './constants.mjs'

const temps = new TempDirsHelper()
/** The helpers module bound to the current DSH, each relayed export present. */
async function helpers() {
  assert.ok(fs.existsSync(GENERATED.entry), GENERATED.entry + ' does not exist')
  const mod = await importBound(GENERATED.entry)
  for (const name of GENERATED.helpers) assert.equal(typeof mod[name], 'function', 'identity.js exports no ' + name + '()')
  return mod
}
/** One open of the generated identity over `root` (a start), closed with its storage before answering {id, markerKey}. */
async function openKeys(mod, root) {
  const { ctx, helpers: domain } = await storageContext(root)
  try {
    const opened = await mod.openGeneratedId(ctx, domain)
    await opened.close()
    return { id: opened.id, markerKey: opened.markerKey }
  } finally { await ctx.fiber.dispose() }
}
/** One open of the generated id over `root` (a start). */
const openOnce = async (mod, root) => (await openKeys(mod, root)).id
/** The identity table of every JSON domain document under `root` that holds one (the JSON backend's files). */
function storedTables(root) {
  const files = fs.readdirSync(root, { recursive: true }).map((f) => path.join(root, f)).filter((f) => GENERATED.jsonFile.test(f) && fs.statSync(f).isFile())
  return files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))?.tables?.[GENERATED.store.table]).filter((table) => table !== undefined)
}
/** A throwaway storage root removed after the case. */
function rootFor(t) {
  const root = temps.make(GENERATED.tempPrefix)
  t.after(() => temps.remove(root))
  return root
}
/**
 * The ctx saveGeneratedId reads: DSH's settings service (every mutate recorded, with whether it ran inside the HMR
 * exit) and `get(name)` answering `services`. `hmr` with `exit` gives an `hmr` service whose `executing.exit(fn)`
 * records its use, runs `before()` after one turn of the event loop (a change made meanwhile), then fn.
 */
function fakeCtx({ hmr, before = () => {} } = {}) {
  const calls = []
  const exits = []
  let inExit = false
  const exit = async (fn) => {
    exits.push(fn)
    await new Promise((resolve) => setImmediate(resolve))
    before()
    inExit = true
    try { return await fn() } finally { inExit = false }
  }
  const services = { ...(hmr === 'exit' ? { [HMR.service]: { executing: { exit } } } : hmr === 'idle' ? { [HMR.service]: {} } : {}) }
  return {
    calls, exits,
    ctx: { settings: { mutate: async (ns, ops) => { calls.push({ ns, ops, inExit }) } }, get: (name) => services[name] },
  }
}
/** DSH's HMR service name and the two shapes these rows give it (absent, without a running transaction, with exit). */
const HMR = Object.freeze({ service: 'hmr', kinds: Object.freeze(['absent', 'idle', 'exit']) })
const saveOps = (generated) => [{ op: GENERATED.op, path: [...IDENTITY.path], value: generated }]

/** [row, identity.id as stored, saves?] (R1: '' and absent are empty; any set value, valid or not, is the user's). */
const SAVE_ROWS = Object.freeze([
  ['absent', undefined, true],
  ['empty string', IDENTITY.blank, true],
  ['valid user id', IDENTITY.user, false],
  ['invalid user id', IDENTITY.invalid.dot, false],
  ['64-character id', IDENTITY.longestValid, false],
])

export function registerGeneratedIdCases() {
  caseTest('MGR-ID-EP-03', 'first open', 'openGeneratedId on fresh storage answers fb- + exactly 16 of [a-z2-7] (19 characters, no upper case, no 0/1/8/9)', async (t) => {
    const id = await openOnce(await helpers(), rootFor(t))
    assert.match(id, IDENTITY.generated)
  })
  caseTest('MGR-ID-ST-05', 'reopen', 'a second open over the same storage (a restart) answers the SAME id; another storage gets its own id', async (t) => {
    const mod = await helpers()
    const root = rootFor(t)
    const first = await openOnce(mod, root)
    assert.equal(await openOnce(mod, root), first, 'the reopened storage answered another id')
    assert.notEqual(await openOnce(mod, rootFor(t)), first, 'two fresh storages answered the same id')
  })
  // ------------------------------------------------------------------ prompt-cache stability (1): the tool-marker key
  caseTest('MGR-ID-EP-04', 'marker key on first open', 'openGeneratedId on fresh storage also answers markerKey: a non-empty base64url string of exactly 32 bytes (43 characters, no padding), distinct from the id', async (t) => {
    const { id, markerKey } = await openKeys(await helpers(), rootFor(t))
    assert.equal(typeof markerKey, 'string', 'no markerKey string: ' + JSON.stringify(markerKey))
    assert.match(markerKey, GENERATED.markerKey.pattern)
    const bytes = Buffer.from(markerKey, GENERATED.markerKey.encoding)
    assert.equal(bytes.length, GENERATED.markerKey.bytes)
    assert.equal(bytes.toString(GENERATED.markerKey.encoding), markerKey, 'the key is not canonical base64url')
    assert.notEqual(markerKey, id)
  })
  caseTest('MGR-ID-ST-07', 'marker key reopen', 'reopening the same storage (a restart, twice) answers the SAME markerKey and id; a fresh storage gets a different markerKey', async (t) => {
    const mod = await helpers()
    const root = rootFor(t)
    const first = await openKeys(mod, root)
    assert.deepEqual(await openKeys(mod, root), first, 'the first reopen changed the id or the marker key')
    assert.deepEqual(await openKeys(mod, root), first, 'the second reopen changed the id or the marker key')
    assert.notEqual((await openKeys(mod, rootFor(t))).markerKey, first.markerKey, 'two fresh storages answered the same marker key')
  })
  caseTest('MGR-ID-EP-05', 'marker key stored beside the id', 'after the first open the storage domain\'s identity table holds the key under tool-marker-key next to the generated id (generated-id)', async (t) => {
    const root = rootFor(t)
    const { id, markerKey } = await openKeys(await helpers(), root)
    const tables = storedTables(root)
    assert.ok(tables.some((table) => table[GENERATED.markerKey.storeKey] === markerKey && table[GENERATED.store.key] === id), 'no identity table holds both keys: ' + JSON.stringify(tables.map(Object.keys)))
  })
  for (const [row, current, saves] of SAVE_ROWS) {
    caseTest('MGR-ID-DT-01', row, 'saveGeneratedId with identity.id ' + JSON.stringify(current) + ': ' + (saves ? 'one mutate setting identity.id to the generated id, answers true' : 'no mutate, answers false'), async (t) => {
      const mod = await helpers()
      const generated = await openOnce(mod, rootFor(t))
      const { ctx, calls } = fakeCtx()
      assert.equal(await mod.saveGeneratedId(ctx, () => current, generated), saves)
      assert.deepEqual(calls, saves ? [{ ns: GENERATED.namespace, ops: saveOps(generated), inExit: false }] : [])
    })
  }
  caseTest('MGR-ID-DT-01', 'the generated id itself', 'saveGeneratedId when identity.id already holds the generated id: no mutate, answers false', async (t) => {
    const mod = await helpers()
    const generated = await openOnce(mod, rootFor(t))
    const { ctx, calls } = fakeCtx()
    assert.equal(await mod.saveGeneratedId(ctx, () => generated, generated), false)
    assert.deepEqual(calls, [])
  })
  // HMR (the lead, 2026-12-09): DSH refuses a settings save inside a running HMR transaction, so with
  // hmr.executing.exit the save runs through exit(fn); without it (no service, or no exit) directly.
  for (const kind of HMR.kinds) {
    caseTest('MGR-ID-DT-03', 'hmr ' + kind, 'empty identity.id, the hmr service ' + kind + ': one mutate, ' + (kind === 'exit' ? 'run inside executing.exit(fn)' : 'run directly'), async (t) => {
      const mod = await helpers()
      const generated = await openOnce(mod, rootFor(t))
      const { ctx, calls, exits } = fakeCtx({ hmr: kind })
      await mod.saveGeneratedId(ctx, () => IDENTITY.blank, generated)
      assert.deepEqual(calls, [{ ns: GENERATED.namespace, ops: saveOps(generated), inExit: kind === 'exit' }])
      assert.equal(exits.length, kind === 'exit' ? 1 : 0, 'exit calls')
    })
  }
  caseTest('MGR-ID-ST-06', 'empty → set before the save', 'identity.id empty at the call, the user sets a value before the save runs (inside the hmr exit): the live value is re-read, no mutate', async (t) => {
    const mod = await helpers()
    const generated = await openOnce(mod, rootFor(t))
    let value = IDENTITY.blank
    const { ctx, calls, exits } = fakeCtx({ hmr: 'exit', before: () => { value = IDENTITY.user } })
    await mod.saveGeneratedId(ctx, () => value, generated)
    assert.equal(exits.length, 1, 'precondition: the save went through exit, where the value changed')
    assert.deepEqual(calls, [], 'the value that appeared before the save was overwritten')
  })
}