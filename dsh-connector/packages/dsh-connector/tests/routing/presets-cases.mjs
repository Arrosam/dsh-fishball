/**
 * SESSION-PRESETS rows on the REAL session domain (`createSessionDomain`, composed as C-WIRE composes it,
 * over routeWorld's real routing and mailbox), with DSH's optional `agentPresets` service FAKED to its
 * published API (dsh-agent-preset-registry: list(), defaultId, compositionInventory()), so the mapping's
 * boundaries a real DSH cannot be made to show are reachable: a 'conditional' row, duplicate modules,
 * a row enabled false, no service at all, an unreadable roster. Requirements (the user, 2026-11-30;
 * port relayed by the lead: `domain.presets.list()` answers the mapped list and throws a RefusalError
 * feature-off when the roster cannot be read; `domain.sessions.start(args, {onCreated})` refuses a
 * preset that is no usable id before anything is created):
 * - presets: one entry per list() preset, in list order: {id, name?, description?, default: id ===
 *   defaultId, usable: no broken, plugins: moduleName of every row whose enabled is not false, in row
 *   order, first occurrence kept}; the diagnostic is never passed on; no service → [];
 * - start: an unknown, broken or (no service) any preset → invalid-arguments naming
 *   "preset: expected one of [<usable ids, roster order>]"; sessionController.create is never called.
 *
 * Techniques: Boundary Value Analysis (0 / 1 / several presets; 0 / 1 / several rows; optional fields),
 * Equivalence Partitioning (enabled true / false / 'conditional'; preset unknown / broken / no service),
 * Decision Table (service state × call → answer).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { INSTANCE } from 'dsh-connector-test-helpers/legacy'
import { importInstance } from 'dsh-connector-test-helpers/sdk'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { REFUSAL } from '../../mcp-schema/index.js'
import { resolveRuntimePackages } from '../pairs/subject.mjs'
import { PRESETS_DOMAIN as PD, REVIEW_X as RX, WAIT } from './constants.mjs'
import { routeWorld } from './subject.mjs'

const row = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)
const ID = Object.freeze({ bva: 'PRESETS-DOM-BVA', ep: 'PRESETS-DOM-EP', dt: 'PRESETS-DOM-DT' })

/**
 * A fake `agentPresets` answering `roster` ({list, defaultId, inventory}); `fail` makes that member throw.
 * `registry.roster` may be replaced later (a preset removed or broken between the check and create).
 */
function fakeRegistry(roster, { fail } = {}) {
  const thrower = async () => { throw new Error(PD.secret) }
  const registry = {
    roster,
    get defaultId() { if (fail === 'defaultId') throw new Error(PD.secret); return registry.roster.defaultId },
    list: fail === 'list' ? thrower : async () => structuredClone(registry.roster.list),
    compositionInventory: fail === 'inventory' ? thrower : async () => structuredClone(registry.roster.inventory),
  }
  return registry
}

/**
 * The real session domain over a context providing the services the session port requires as stubs
 * (as review-x-cases.mjs does), a recording sessionController.create, and `registry` as agentPresets
 * (undefined: DSH offers no agentPresets service).
 */
async function domainWorld(t, sdk, registry, { create } = {}) {
  resolveRuntimePackages()
  assert.ok(fs.existsSync(RX.domainEntry), RX.domainEntry + ' does not exist')
  const mod = await importInstance(sdk, path.relative(INSTANCE.dir, RX.domainEntry))
  assert.equal(typeof mod[RX.domainFactory], 'function', 'no ' + RX.domainFactory)
  const creates = []
  const stubs = {
    sessions: { get: () => undefined },
    sessionController: { async create(input) {
      creates.push(structuredClone(input))
      if (create) return create(input)
      throw new Error('harness: create reached in a refusal row')
    } },
    agents: { list: () => [] },
    // DSH's read API (dsh-workspace): an unregistered folder resolves to no workspace.
    workspaceRegistry: { list: () => [], get: () => undefined, resolveByPath: async () => undefined },
  }
  const w = await routeWorld(t, sdk, { prepare: (ctx) => {
    for (const name of RX.dsh.services) ctx.provide(name, stubs[name])
    if (registry !== undefined) ctx.provide(PD.service, registry)
  } })
  const d = await mod[RX.domainFactory](w.ctx, {
    storageDomain: w.helpers, readLimits: () => RX.readLimits, readSettings: () => RX.requestSettings, routing: w.routing, logger: w.logger,
  })
  w.beforeClose(() => d.close())
  return { w, d, creates }
}

/** The arguments of a start that is valid apart from its preset (an existing absolute folder, no attachments). */
const startArgs = (preset) => ({ folder: fs.realpathSync(os.tmpdir()), title: PD.title, message: PD.message, attachments: [], ...(preset === undefined ? {} : { preset }) })
/**
 * The text a refusal carries for the caller: its own fields joined (the port's error carries the
 * caller-facing message beside its code; which field is the connector's choice, so all are read).
 */
const refusalText = (e) => Object.getOwnPropertyNames(e).filter((k) => k !== 'stack').map((k) => String(e[k])).join('\n')
/** start(args) must throw a refusal with code invalid-arguments whose text names the usable ids. */
async function assertPresetRefused(x, preset, usable) {
  await assert.rejects(x.d.sessions.start(startArgs(preset), { onCreated: async () => { throw new Error('harness: onCreated reached') } }), (e) => {
    assert.equal(e?.code, REFUSAL.invalidArguments, String(e?.stack ?? e))
    const text = refusalText(e)
    assert.ok(text.includes(PD.refusalPart(usable)), 'refusal text ' + JSON.stringify(text) + '; error fields ' + JSON.stringify(Object.getOwnPropertyNames(e)))
    assert.ok(!text.includes(PD.secret), 'a diagnostic leaked into the refusal')
    return true
  })
  assert.deepEqual(x.creates, [], 'sessionController.create was called by a refused start')
}

export function registerPresetsDomainCases(sdk) {
  // ---------------------------------------------------------------- BVA / EP: the mapping
  for (const [label, roster, expected] of PD.mappings) {
    row(sdk, ID.bva, label, 'domain.presets.list() maps DSH\'s roster as the requirement says (order, default, usable, plugins, optional fields)', async (t) => {
      const x = await domainWorld(t, sdk, fakeRegistry(roster))
      const got = await x.d.presets.list()
      assert.deepEqual(got, expected)
      assert.ok(!JSON.stringify(got).includes(PD.secret), 'a broken diagnostic was passed on')
      for (const [i, p] of got.entries()) for (const key of ['name', 'description']) assert.equal(Object.hasOwn(p, key), Object.hasOwn(expected[i], key), p.id + ' ' + key)
    })
  }
  row(sdk, ID.ep, 'no service', 'DSH offers no agentPresets → domain.presets.list() answers []', async (t) => {
    const x = await domainWorld(t, sdk, undefined)
    assert.deepEqual(await x.d.presets.list(), [])
  })

  // ---------------------------------------------------------------- DT: an unreadable roster → feature-off
  for (const fail of ['list', 'inventory']) {
    row(sdk, ID.dt, 'unreadable ' + fail, `the registry's ${fail === 'list' ? 'list()' : 'compositionInventory()'} throws → domain.presets.list() throws a refusal with code ${REFUSAL.featureOff}, without the thrown text`, async (t) => {
      const x = await domainWorld(t, sdk, fakeRegistry(PD.roster, { fail }))
      await assert.rejects(x.d.presets.list(), (e) => {
        assert.equal(e?.code, REFUSAL.featureOff, String(e?.stack ?? e))
        assert.ok(!String(e.message).includes(PD.secret), 'the thrown text leaked')
        return true
      })
    })
  }

  // ---------------------------------------------------------------- EP / DT: start's preset rule (before create)
  row(sdk, ID.ep, 'start unknown or broken id', 'refused before create with the list of usable presets', async (t) => {
    const x = await domainWorld(t, sdk, fakeRegistry(PD.roster))
    for (const [label, preset] of [['unknown id', PD.unknown], ['broken id', PD.brokenId]]) {
      await t.test(caseName(sdk, ID.ep, 'start ' + label, `→ ${REFUSAL.invalidArguments}; create is never called`),
        () => assertPresetRefused(x, preset, PD.usable))
    }
  })
  row(sdk, ID.ep, 'start no service', `no agentPresets service: any preset (even one that would be an id elsewhere) → ${REFUSAL.invalidArguments} naming "${PD.refusalPart([])}"; create is never called`, async (t) => {
    const x = await domainWorld(t, sdk, undefined)
    await assertPresetRefused(x, PD.usable[0], [])
  })
  // ---------------------------------------------------------------- DT: what the start's preset check reads (lead, 2026-11-30 review)
  // | roster read during start         | preset given | answer                                      |
  // | list() throws                    | usable id    | feature-off, create never called            |
  // | compositionInventory() throws    | usable id    | not a preset refusal; create gets agentPreset |
  // | create rejects agent-preset/*    | usable id    | invalid-arguments, ids usable at that moment  |
  row(sdk, ID.dt, 'start list unreadable', `agentPresets.list() throws while a preset is checked → ${REFUSAL.featureOff} without the thrown text; create is never called`, async (t) => {
    const x = await domainWorld(t, sdk, fakeRegistry(PD.roster, { fail: 'list' }))
    await assert.rejects(x.d.sessions.start(startArgs(PD.usable[0]), { onCreated: async () => {} }), (e) => {
      assert.equal(e?.code, REFUSAL.featureOff, String(e?.stack ?? e))
      assert.ok(!refusalText(e).includes(PD.secret), 'the thrown text leaked')
      return true
    })
    assert.deepEqual(x.creates, [])
  })
  row(sdk, ID.dt, 'start inventory unreadable', 'compositionInventory() throws: a usable preset is not refused for it (the check reads list() only); create receives agentPreset: <id>', async (t) => {
    const x = await domainWorld(t, sdk, fakeRegistry(PD.roster, { fail: 'inventory' }), { create: async () => { throw Object.assign(new Error(PD.createStop), { code: PD.createStop }) } })
    await assert.rejects(x.d.sessions.start(startArgs(PD.usable[1]), { onCreated: async () => {} }), (e) => {
      assert.notEqual(e?.code, REFUSAL.featureOff, 'an unreadable inventory refused the start')
      assert.ok(!refusalText(e).includes(PD.refusalPart(PD.usable)), 'refused as an unknown preset')
      return true
    })
    assert.equal(x.creates.length, 1, 'create was not reached')
    assert.equal(x.creates[0].agentPreset, PD.usable[1])
  })
  row(sdk, ID.ep, 'create agentPreset', 'start without preset → create gets no agentPreset key; with a usable preset → agentPreset: <id>', async (t) => {
    const stop = async () => { throw Object.assign(new Error(PD.createStop), { code: PD.createStop }) }
    const x = await domainWorld(t, sdk, fakeRegistry(PD.roster), { create: stop })
    for (const preset of [undefined, PD.usable[0]]) await x.d.sessions.start(startArgs(preset), { onCreated: async () => {} }).catch(() => {})
    assert.equal(x.creates.length, 2, JSON.stringify(x.creates))
    assert.equal(Object.hasOwn(x.creates[0], 'agentPreset'), false, 'agentPreset sent without a preset')
    assert.equal(x.creates[1].agentPreset, PD.usable[0])
  })
  for (const [code, change] of PD.vanish) {
    row(sdk, ID.dt, 'start create ' + code, `the preset passes the check, then create rejects with code ${code} (it ${change.label}) → ${REFUSAL.invalidArguments} naming the ids usable at that moment; onCreated never runs`, async (t) => {
      const registry = fakeRegistry(PD.roster)
      const x = await domainWorld(t, sdk, registry, { create: async () => { registry.roster = change.roster; throw Object.assign(new Error(PD.secret), { code }) } })
      let created = false
      await assert.rejects(x.d.sessions.start(startArgs(PD.usable[0]), { onCreated: async () => { created = true } }), (e) => {
        assert.equal(e?.code, REFUSAL.invalidArguments, String(e?.stack ?? e))
        assert.ok(refusalText(e).includes(PD.refusalPart(change.usable)), refusalText(e))
        assert.ok(!refusalText(e).includes(PD.secret), 'the create error text leaked')
        return true
      })
      assert.equal(x.creates.length, 1)
      assert.equal(created, false, 'onCreated ran for a session that was not created')
    })
  }
  row(sdk, ID.bva, 'start all broken', `every preset broken: the usable list is empty → "${PD.refusalPart([])}"`, async (t) => {
    const x = await domainWorld(t, sdk, fakeRegistry(PD.allBroken))
    await assertPresetRefused(x, PD.allBroken.list[0].id, [])
  })
}
