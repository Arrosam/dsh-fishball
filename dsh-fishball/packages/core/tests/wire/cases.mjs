/**
 * fishball-core's wire area (USE-CASES.md): core's package surface (WIRE-EP/DT, static, its own
 * manifest, patch and contracts) and core alone in a real standalone DSH (WIRE-SYS fishball-core).
 * The MULTI-1, lifecycle, retirement, running-sessions, brand and wake-batch rows register from their
 * own modules. Compositions with fishball-ui or the board stand-in moved to the integration packages.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { coreImports, coreManifest as manifest, corePatchRows as patches } from '../support/core-static.mjs'
import { NATIVE_MANAGER, requestAs } from '../support/core-world.mjs'
import { SEAM_TARGETS } from '../support/targets-oracle.mjs'
import { registerBrandConfigCases } from './brand-config.mjs'
import { registerWakeSystemCases } from './batch.mjs'
import { registerGuardAdmissionCases } from './guard-admission.mjs'
import { C, MULTI } from './constants.mjs'
import { registerLifecycleCases } from './lifecycle.mjs'
import { registerMultiCases } from './multi.mjs'
import { registerRetirementCases } from './retirement.mjs'
import { registerRunningSessionsCases } from './running-sessions.mjs'
import { registerRunningSessionsWatchCases } from './running-sessions-watch.mjs'
import { registerRunningSessionsSubagentsCases } from './running-sessions-subagents.mjs'
import { registerRunningSessionsWaitingCases } from './running-sessions-waiting.mjs'
import { bootWire } from './world.mjs'

const SYS = Object.freeze({ timeout: C.budget.boot + C.budget.call * 4 })
const contracts = () => import(path.join(C.coreDir, 'contracts', 'constants.js'))
/** Static scan of core's own shipped source: only forbidden (connector-side) import specifiers. */
const forbiddenImports = () => coreImports().filter((r) => C.forbiddenDependency.test(r.specifier))
/** Core's `set` once app ready has settled it (null before). */
async function settledSet(h) {
  let s
  await until(async () => { s = await h.call('snapshot'); return s?.set != null }, C.budget.call, C.budget.poll)
  return s?.set
}

export function registerWireCases() {
  registerMultiCases()
  registerLifecycleCases()
  registerRetirementCases()
  registerRunningSessionsCases()
  registerRunningSessionsWatchCases()
  registerRunningSessionsSubagentsCases()
  registerRunningSessionsWaitingCases()
  registerBrandConfigCases()
  registerWakeSystemCases()
  registerGuardAdmissionCases()

  caseTest('WIRE-EP-01', '', 'manifest exports and dependency boundary', () => {
    const pkg = manifest()
    for (const key of C.exports) assert.ok(pkg.exports[key], key)
    assert.deepEqual(Object.keys(pkg.exports).filter((k) => k.startsWith('./slim/')), [])
    assert.deepEqual(Object.keys(pkg.peerDependencies ?? {}).filter((k) => C.forbiddenDependency.test(k)), [])
  })
  caseTest('WIRE-EP-02', '', 'no cross-side imports anywhere in fishball-core', () => assert.deepEqual(forbiddenImports(), []))
  caseTest('WIRE-DT-01', '', 'patch inserts main and preserved rows, no V2 rows', async () => {
    const rows = (await patches()).flatMap((p) => p.insert ?? [])
    for (const id of C.rows) assert.equal(rows.filter((r) => r.id === id).length, C.one, id)
    assert.equal(rows.find((r) => r.id === C.core)?.name, C.main)
    for (const id of C.absentRows) assert.equal(rows.some((r) => r.id === id), false, id)
  })
  caseTest('WIRE-EP-03', '', 'model selection seam', async () => {
    const values = await contracts()
    assert.deepEqual(values.FISHBALL_MODEL, C.modelSeam)
  })

  // WIRE-SYS on core alone (fishball-ui and the board stand-in beside core are integration rows).
  let live
  let first
  const get = () => (first ??= bootWire({ profileConfig: NATIVE_MANAGER }).then((h) => { live = h; return h }))
  after(async () => live?.stop())
  const sys = (title, fn) => caseTest('WIRE-SYS', C.core, title, SYS, fn)
  sys('apiVersion and complete public service shape', async () => {
    const f = await (await get()).call('shape')
    // MULTI-0: apiVersion 2; ui.targets replaces the scalar ui.link / connect / pairing.
    assert.equal(f.apiVersion, MULTI.apiVersion)
    for (const key of C.members) assert.ok(f.shape[key], key)
    for (const key of C.managerMembers) assert.equal(f.shape.manager[key], 'function', key)
    for (const key of MULTI.uiMembers) assert.ok(f.shape.ui[key], key)
    for (const key of MULTI.withdrawnUiMembers) assert.equal(f.shape.ui[key], undefined, 'withdrawn ui.' + key)
  })
  // MULTI-0 (StatusSnapshot): the scalar `line` moved into each TargetView; standalone has none.
  sys('no-target status is on with an empty target list', async () => {
    const s = await (await get()).call('snapshot')
    assert.equal(s.fishball, 'on')
    assert.deepEqual(s.targets, { version: SEAM_TARGETS.snapshotVersion, targets: [] }, JSON.stringify(s))
    for (const key of MULTI.withdrawnStatusMembers) assert.equal(Object.hasOwn(s, key), false, 'withdrawn status member ' + key)
  })
  // SHELVE-BOARD: core's set check has no board member, so with the board absent the set is ok.
  sys('SHELVE set is ok, nothing missing, never naming fishball-board', async () => {
    assert.deepEqual(await settledSet(await get()), C.shelved.set)
  })
  sys('manager ensure is idempotent; generated identity stays out of settings', async () => {
    const h = await get(); const f = await h.call('ensure')
    assert.ok(f.id)
    assert.equal(f.a, f.id); assert.equal(f.b, f.id)
    assert.equal(f.ids.filter((id) => id === f.id).length, C.one)
    assert.equal(f.ids.length, C.one)
    // DESIGN §20: "Generated `identity.id` | Kept in core's storage domain `fishball_core_main`, not
    // in the settings document". The user's layer stays without it (manager MGR-ID rows: the id itself).
    const config = await h.call('settings', { ns: C.core }); assert.equal(config.user?.identity?.id, undefined, JSON.stringify(config.user))
  })
  sys('manager tool scope holds', async () => {
    const h = await get(); await h.call('ensure'); const f = await h.call('tools')
    for (const name of C.coreTools) { assert.ok(f.local.includes(name), name); assert.equal(f.global.includes(name), false, name) }
    assert.ok(f.local.some((n) => C.privateSkill.test(n)))
    assert.equal(f.global.some((n) => C.privateSkill.test(n)), false)
    assert.deepEqual(f.local.filter((n) => !C.coreTools.includes(n) && !C.privateSkill.test(n)).sort(), [...C.baseTools].sort())
  })
  sys('persona has only V3 tool names', async () => {
    const h = await get(); await h.call('ensure'); const requests = await h.call('managerTurn')
    assert.ok(requests.length)
    const system = requests.map((r) => r.system).join(C.empty)
    for (const name of C.persona.present) assert.ok(system.includes(name), name)
    for (const name of C.persona.absent) assert.equal(system.includes(name), false, name)
    // Inspect the guidance actually delivered to the model, not what a scripted LLM happens to say.
    const workspacePassages = system.split(/\n\s*\n/).filter((part) => /\bworkspace\b/i.test(part))
    // Both directives must appear in one passage; each must name its object in the same sentence.
    const clarify = /\b(?:ask|request|confirm|clarify)\b[^.!?;]{0,65}(?:\buser\b[^.!?;]{0,110}|\bfor\s+)\b(?:workspace[\s_-]*(?:id|identifier)|(?:its|the|registered) (?:id|identifier)|(?:registered|absolute) (?:directory |folder )?path)\b/i
    const noSubstitution = /(?:\b(?:never|do not|must not|instead of|rather than|avoid)\b|don['’]t)[^.!?;]{0,100}\b(?:another|different|unrelated|alternate|alternative|arbitrary|fallback|substitute)\s+(?:(?:existing|absolute|workspace|directory)\s+)?(?:workspace|folder|directory|path)\b/i
    assert.ok(workspacePassages.some((part) => clarify.test(part) && noSubstitution.test(part)), 'the workspace guidance must ask the user for an ID or path instead of substituting a different folder')
    // Naming a possible wake category does not tell the manager that the board is installed.
    const board = C.shelved
    assert.doesNotMatch(system.replace(board.wakeCategory, C.empty), board.mention, 'the standalone prompt must not assume a board is installed')
    assert.deepEqual(requests.flatMap(({ tools }) => tools.filter((tool) => board.mention.test(tool))), [], 'no board tools are offered')
    assert.equal(JSON.stringify(requests).includes(C.opaqueSecret), false)
  })
  // MULTI-0 withdrew GET/POST /api/fishball/connect and /connect/cancel for the per-target
  // SEAM_TARGETS.route.connect / .cancel ({targetId}); the loopback partitions are kept on them.
  sys('Connect per target: loopback pages, cancel and callback without cookie', async () => {
    const h = await get()
    for (const route of MULTI.withdrawnRoutes) assert.notEqual((await h.request(route, { method: C.method.post, body: {} })).status, C.status.ok, route + ' still answers')
    const added = await h.call('targetAction', { op: 'add', args: [C.target] })
    assert.equal(added.ok, true, JSON.stringify(added))
    const body = { [SEAM_TARGETS.route.targetIdField]: added.targetId }
    // Loopback pages ("Loopback Origin host (127.0.0.1, localhost, [::1]) → loopback callback"; "No
    // Origin with a loopback Host → loopback"), on the listener's port so DSH's fence admits them.
    // Without a CIMD URL the loopback press refuses with a configuration code, never the insecure one.
    const { port } = new URL(h.origin)
    for (const name of C.loopbackHosts) {
      const authority = name + ':' + port
      for (const origin of [C.scheme.http + authority, C.scheme.https + authority, undefined]) {
        const begin = await requestAs(h, SEAM_TARGETS.route.connect, { authority, origin, body })
        const why = authority + ' ' + origin + ' ' + begin.text
        assert.equal(begin.status, C.status.ok, why); assert.equal(begin.json?.outcome, 'needs-configuration', why)
        assert.ok(C.configurationCodes.includes(begin.json.code), why); assert.notEqual(begin.json.code, C.insecureCode, why)
      }
    }
    const cancel = await h.request(SEAM_TARGETS.route.cancel, { method: C.method.post, body })
    assert.equal(cancel.status, C.status.ok, cancel.text)
    assert.equal((await h.request(C.routes.callback, { cookie: false })).status, C.status.missing)
    await h.call('targetAction', { op: 'remove', args: [added.targetId, { confirmed: true }] })
  })
  sys('ST model unset/default → live set → unroutable/default', async () => {
    const h = await get(); await h.call('ensure')
    // The live selection is the model of the manager's next request (interface: "applied to the live
    // manager session on activation and on every `model` change"); Agent.options is create-time.
    const requestModel = async () => (await h.call('managerTurn'))[0]?.model ?? null
    const mutate = (ops) => h.call('mutate', { ns: C.core, ops })
    const waitModel = async (want) => { let last; await until(async () => (last = await requestModel()) === want, C.budget.call, C.budget.poll); return last }
    assert.equal(await requestModel(), C.defaultModel)
    await mutate([{ op: 'set', path: C.modelSeam.path, value: C.selection }])
    assert.equal(await waitModel(C.selection.model), C.selection.model)
    await mutate([{ op: 'set', path: C.modelSeam.path, value: C.unroutable }])
    assert.equal(await waitModel(C.defaultModel), C.defaultModel)
    await mutate([{ op: 'unset', path: C.modelSeam.path }])
  })
  // MULTI-0 withdrew the `target.url` setting: a target added through ui.targets moves the status.
  sys('ST an added target appears in the status snapshot and leaves on removal', async () => {
    const h = await get()
    const added = await h.call('targetAction', { op: 'add', args: [C.target] })
    assert.equal(added.ok, true, JSON.stringify(added))
    let s; await until(async () => { s = await h.call('snapshot'); return s.targets?.targets.some((t) => t.targetId === added.targetId) }, C.budget.call, C.budget.poll)
    assert.ok(s.targets.targets.some((t) => t.targetId === added.targetId), JSON.stringify(s))
    await h.call('targetAction', { op: 'remove', args: [added.targetId, { confirmed: true }] })
    await until(async () => { s = await h.call('snapshot'); return !s.targets?.targets.some((t) => t.targetId === added.targetId) }, C.budget.call, C.budget.poll)
    assert.equal(s.targets.targets.some((t) => t.targetId === added.targetId), false)
  })
  sys('restart resumes exactly the same manager; user settings unchanged', async () => {
    const h = await get(); const old = await h.call('ensure'); const config = await h.call('settings', { ns: C.core })
    await h.stop(); live = await bootWire({ home: h.home })
    const next = await live.call('ensure'); assert.equal(next.id, old.id); assert.equal(next.ids.length, C.one)
    // DESIGN §20 keeps the generated id out of settings; its persistence across a restart is manager
    // MGR-ID-ST-01. Here: the user's layer is unchanged by the restart.
    assert.deepEqual((await live.call('settings', { ns: C.core })).user, config.user)
  })
}
