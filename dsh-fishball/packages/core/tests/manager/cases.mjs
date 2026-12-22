/**
 * F-WIRE manager cases (USE-CASES.md): the retired reminder tools stay absent (MGR-REM, F01), the manager singleton
 * and its setup (MGR-SET), the generated identity (MGR-ID) and Fishball's model (MGR-MOD), each
 * on a real standalone DSH with core installed (../support/core-world.mjs over fishball-test-helpers
 * dsh-world), on the current DSH.
 *
 * One scenario: boot A is the home's first start; boot B is the next start of the same
 * home. Every case reads the facts the two boots collected.
 */
import { assertManagerDirectory } from '../support/core-world.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { startFakeTarget } from 'fishball-test-helpers/fake-connector'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CORE_EXTENSION, NATIVE_MANAGER, coreEnv, corePackages, post } from '../support/core-world.mjs'
import { BUDGET, CONNECT_INPUT, GENERATED, HTTP, IDENTITY, MCP, MODEL, OP, PERSONA, RETIRED, ROUTE, TOOLS, WATCHDOG, WORLD } from './constants.mjs'
import { personaText, startLine } from './persona.mjs'

const SYS = Object.freeze({ timeout: 900000 })
const isCoreTool = (name) => [TOOLS.ask, TOOLS.withdraw, TOOLS.message, ...TOOLS.ownSchedules].includes(name) || TOOLS.privateSkill.test(name)
const set = (path, value) => ({ op: OP.set, path: [...path], value })
const unset = (path) => ({ op: OP.unset, path: [...path] })
/** Core's own settings namespace through DSH's settings service (the base world ops). */
const settingsOf = (h) => h.call('settings', { ns: WORLD.core })
const mutate = (h, ops) => h.call('mutate', { ns: WORLD.core, ops })
/** `identity.id` as the user's layer of the settings document holds it (undefined when absent). */
const idOf = (settings) => settings?.user?.[IDENTITY.group]?.[IDENTITY.key]
const isSaved = (value) => typeof value === 'string' && value !== IDENTITY.blank
/** R1: polls the settings document until `identity.id` holds a value (the save runs after app ready); answers the last value. */
async function savedId(h) {
  let last
  await until(async () => isSaved(last = idOf(await settingsOf(h))), BUDGET.applyMs, BUDGET.applyPollMs)
  return last
}
/** R1's negative rows: after app ready, a save that must not happen is given GENERATED.settleMs; answers the value then. */
async function settledId(h) {
  await sleep(GENERATED.settleMs)
  return idOf(await settingsOf(h))
}
/** The warning lines of this boot (DSH's own logger records, type warn). */
const warnings = async (h) => (await h.call('logs', { type: GENERATED.warn })).map((l) => l.text)
/**
 * Harness: the settings document and its folder made read-only, so DSH's settings save fails (a failed save, R1).
 * Answers the restore, run after that boot whatever happens.
 */
function lockDocument(file) {
  const dir = path.dirname(file)
  fs.chmodSync(file, GENERATED.mode.readOnlyFile)
  fs.chmodSync(dir, GENERATED.mode.readOnlyDir)
  return () => { fs.chmodSync(dir, GENERATED.mode.dir); fs.chmodSync(file, GENERATED.mode.file) }
}
/** One manager turn (scripts optional): the model requests it made. */
const turnOf = (h, sessionId, scripts) => h.call('turn', { sessionId, ...(scripts ? { scripts } : {}) })
/** An ordinary new session and its first turn. */
async function newSession(h) {
  const { sessionId } = await h.call('create')
  return { sessionId, requests: await turnOf(h, sessionId) }
}

/**
 * The id core's Connect passes to the target (R-OA-22 `agent_id`, R-ID-10): one Connect press from
 * the loopback page, the approval URL read, the attempt cancelled so the next press starts anew.
 */
async function connectAgentId(h) {
  // MULTI-0: Connect is per target ({targetId}); the boot added one target (connectTarget below).
  const body = { [ROUTE.targetIdField]: h.connectTargetId }
  const begin = await post(h, ROUTE.connect, body)
  await post(h, ROUTE.cancel, body)
  const url = begin.json?.outcome === CONNECT_INPUT.approvalUrl ? new URL(begin.json.url) : null
  return { status: begin.status, body: begin.json ?? begin.text, agentId: url?.searchParams.get(MCP.oauth.agentIdParameter) ?? null }
}
async function waitAgentId(h, test) {
  let last
  await until(async () => { last = await connectAgentId(h); return test(last.agentId) }, BUDGET.connectMs, BUDGET.applyPollMs)
  return last
}

/** The model of the manager's next turn, polled turn by turn until `want` (a live change needs no restart). */
async function waitModel(h, sessionId, want) {
  let last
  await until(async () => { last = (await turnOf(h, sessionId))[0]?.model ?? null; return last === want }, BUDGET.applyMs, BUDGET.applyPollMs)
  return last
}

export function registerManagerCases() {
  let target
  after(async () => target?.stop())

  const facts = scenario(WORLD.homeLabel, [
    async (boot, f) => {
      // A stale Fishball-owned model setting is stored from the first start; it must never take effect.
      const h = await boot({ env: coreEnv({ profileConfig: { ...NATIVE_MANAGER, model: MODEL.routable } }) })
      f.firstStart = (await h.call('info')).firstStart
      // R1: the first load saves the generated id into the settings document once the app is ready.
      f.savedA = await savedId(h)
      f.patchesA = await h.call('patches')
      f.settingsA = await settingsOf(h)
      // MGR-SET-ST-01: two concurrent page opens, then a third: one manager.
      f.posts = [...await Promise.all([post(h, ROUTE.session), post(h, ROUTE.session)]), await post(h, ROUTE.session)]
      f.getA = await h.request(ROUTE.session)
      f.serviceA = await h.call('managerId')
      const id = f.posts[2].json?.sessionId
      f.managerA = id
      f.managerTurn = await turnOf(h, id)
      f.ordinary = await newSession(h)
      f.retired = []
      for (const route of RETIRED.api) for (const method of [HTTP.get, HTTP.post]) f.retired.push({ route, method, status: (await h.request(route, { method, ...(method === HTTP.post ? { body: {} } : {}) })).status })
      f.retired.push({ route: RETIRED.embed, method: HTTP.get, status: (await h.request(RETIRED.embed)).status })

      // MGR-ID: the id Connect passes, with identity.id unset.
      target = await startFakeTarget()
      // MULTI-0 withdrew `target.url`: the Connect target is added through ui.targets (a record that persists).
      await mutate(h, [set(CONNECT_INPUT.metadataPath, CONNECT_INPUT.metadataUrl)])
      f.targetAdded = await h.call('targetAction', { op: 'add', args: [target.url] })
      h.connectTargetId = f.targetAdded?.targetId
      f.settingsConfigured = await settingsOf(h)
      f.connectA = await waitAgentId(h, (v) => v !== null)

      // MGR-MOD: Fishball follows DSH's default model live; a stale fishball-core.model is ignored.
      const setDefault = async (selection) => {
        const live = await h.call('setDshDefaultModel', { selection })
        assert.equal(live?.provider, selection.provider, 'harness: DSH took provider: ' + JSON.stringify(live))
        assert.equal(live?.model, selection.model, 'harness: DSH took model: ' + JSON.stringify(live))
        return live
      }
      f.modelUnset = (await turnOf(h, id))[0]?.model ?? null
      await setDefault(MODEL.routable)
      f.modelSet = await waitModel(h, id, MODEL.routable.model)
      await setDefault(MODEL.dshDefault)
      f.modelUnsetAgain = await waitModel(h, id, MODEL.dshDefault.model)
      await setDefault(MODEL.routable)
      f.modelBeforeStop = await waitModel(h, id, MODEL.routable.model)
    },
    async (boot, f) => {
      const h = await boot()
      // The target added in boot A is a durable record (MULTI-1 requirement 1): the same id after the restart.
      h.connectTargetId = f.targetAdded?.targetId
      f.firstStartB = (await h.call('info')).firstStart
      // R1: the second load (same storage, the document already holding the id) keeps the SAME id, read at once and after the settle.
      f.idB = idOf(await settingsOf(h))
      f.idBSettled = await settledId(h)
      f.postB = await post(h, ROUTE.session)
      f.getB = await h.request(ROUTE.session)
      const id = f.postB.json?.sessionId
      // The launch overlay resets DSH's default to the scripted default; the stale Fishball setting is still ignored.
      f.modelOnActivation = (await turnOf(h, id))[0]?.model ?? null
      const live = await h.call('setDshDefaultModel', { selection: MODEL.routable })
      assert.equal(live?.model, MODEL.routable.model, 'harness: DSH took the new default after restart: ' + JSON.stringify(live))
      f.modelUnsetB = await waitModel(h, id, MODEL.routable.model)
      f.connectB = await waitAgentId(h, (v) => v !== null)
      await mutate(h, [set(IDENTITY.path, IDENTITY.user)])
      f.connectUser = await waitAgentId(h, (v) => v === IDENTITY.user)
      await mutate(h, [unset(IDENTITY.path)])
      f.connectBack = await waitAgentId(h, (v) => v !== IDENTITY.user && v !== null)
      // R-FIX-CORE F09: invalid ids are never used or sent; the id in force stays the previous valid one.
      f.f09 = {}
      for (const [key, value] of Object.entries(IDENTITY.invalid)) {
        const from = (await h.call('logs')).length
        await mutate(h, [set(IDENTITY.path, value)])
        await sleep(BUDGET.settleMs)
        f.f09[key] = { connect: await connectAgentId(h), logs: await h.call('logs', { from }) }
      }
      await mutate(h, [set(IDENTITY.path, IDENTITY.user)])
      f.f09.validAfter = await waitAgentId(h, (v) => v === IDENTITY.user)
      await mutate(h, [set(IDENTITY.path, IDENTITY.invalid.dot)])
      await sleep(BUDGET.settleMs)
      f.f09.invalidAfterUser = await connectAgentId(h)
      await mutate(h, [set(IDENTITY.path, IDENTITY.longestValid)])
      f.f09.longest = await waitAgentId(h, (v) => v === IDENTITY.longestValid)
      await mutate(h, [set(IDENTITY.path, IDENTITY.blank)])
      f.f09.blank = await waitAgentId(h, (v) => v !== IDENTITY.longestValid && v !== null)
      await mutate(h, [unset(IDENTITY.path)])
    },
    // R1 (the user, 2026-12-09): boots C–G of the same home walk the save rule by the value identity.id holds at each load.
    async (boot, f) => {
      // C: the field emptied (unset) at the end of B → the stored id is saved again.
      const h = await boot()
      h.connectTargetId = f.targetAdded?.targetId
      f.idC = await savedId(h)
      f.connectC = await waitAgentId(h, (v) => v !== null)
      await mutate(h, [set(IDENTITY.path, IDENTITY.user)])
    },
    async (boot, f) => {
      // D: the user's own valid id at load → never overwritten.
      const h = await boot()
      f.idD = await settledId(h)
      await mutate(h, [set(IDENTITY.path, IDENTITY.invalid.dot)])
    },
    async (boot, f) => {
      // E: an invalid id the user set → still the user's: never overwritten.
      const h = await boot()
      f.idE = await settledId(h)
      await mutate(h, [set(IDENTITY.path, IDENTITY.blank)])
    },
    async (boot, f) => {
      // F: an empty string counts as empty → the stored id is saved.
      const h = await boot()
      f.idF = await savedId(h)
      f.warningsF = await warnings(h)
      f.documentPath = (await h.call('patches')).documentPath
      // G's precondition: the field empty again at the next load.
      await mutate(h, [set(IDENTITY.path, IDENTITY.blank)])
      f.idBeforeG = await settledId(h)
    },
    async (boot, f) => {
      // G: the settings document cannot be written → the save fails; the row works on with the stored id.
      assert.ok(f.documentPath && fs.existsSync(f.documentPath), 'harness: DSH named no settings document: ' + f.documentPath)
      const unlock = lockDocument(f.documentPath)
      try {
        const h = await boot()
        h.connectTargetId = f.targetAdded?.targetId
        const id = await settledId(h)
        f.g = { id, warnings: await warnings(h), status: await h.call('snapshot'), connect: await waitAgentId(h, (v) => v !== null) }
      } finally { unlock() }
    },
  ], { packages: corePackages(), extension: CORE_EXTENSION, env: coreEnv({ profileConfig: NATIVE_MANAGER }) })
  /** The facts, failing the case with the scenario's own error when a step failed before them. */
  const read = async (...keys) => {
    const f = await facts()
    for (const key of keys) if (f[key] === undefined) throw f.error ?? new Error('fact ' + key + ' was not collected')
    return f
  }
  /** One case: `<id> [DSH v] <text>` (an id may carry its row, e.g. 'MGR-SET-EP-04 1'). */
  const name = (id, text) => ({ id, text })
  const test = (n, options, fn) => (typeof options === 'function' ? caseTest(n.id, '', n.text, SYS, options) : caseTest(n.id, '', n.text, { ...SYS, ...options }, fn))

  // ------------------------------------------------------------------ MGR-REM: retired local reminder tools (F01)
  test(name('MGR-REM-EP-01', 'the manager\'s model-visible tools omit retired Fishball reminder tools schedule_create/list/update/delete'), async () => {
    const f = await read('managerTurn')
    assertManagerDirectory(f.managerTurn[0])
    const tools = f.managerTurn[0]?.tools ?? []
    for (const tool of TOOLS.retiredReminders) assert.equal(tools.includes(tool), false, `retired Fishball tool ${tool} still offered to the manager: ${tools.join(', ')}`)
  })
  test(name('MGR-REM-EP-02', 'an ordinary new session sees none of core\'s tools (ask_user, message_user, private skills, or retired reminder tools)'), async () => {
    const f = await read('ordinary')
    assert.notEqual(f.ordinary.sessionId, f.managerA, 'the new session is the manager')
    const tools = f.ordinary.requests[0]?.tools
    assert.ok(tools, 'the ordinary session made no model request')
    assert.deepEqual(tools.filter(isCoreTool), [], 'core tools leaked outside the manager scope')
    for (const tool of TOOLS.retiredReminders) assert.equal(tools.includes(tool), false, `retired tool ${tool} leaked outside manager`)
  })
  test(name('MGR-REM-EP-03', 'the V2 reminder page API is not served (404)'), async () => {
    const f = await read('retired')
    for (const r of f.retired) assert.equal(r.status, RETIRED.missing, `${r.method} ${r.route} answered ${r.status}`)
  })
  // ------------------------------------------------------------------ MGR-SET: the manager singleton and setup
  test(name('MGR-SET-ST-01', 'POST /api/fishball/session twice at once and once more: 200 and one id; GET and the service then answer it'), async () => {
    const f = await read('posts', 'getA')
    for (const p of f.posts) assert.equal(p.status, HTTP.ok, JSON.stringify(p.json ?? p.text))
    const ids = f.posts.map((p) => p.json?.sessionId)
    assert.equal(typeof ids[0], 'string')
    assert.ok(ids[0].length > 0)
    assert.deepEqual(new Set(ids).size, 1, 'ids: ' + ids.join(', '))
    assert.equal(f.getA.status, HTTP.ok)
    assert.equal(f.getA.json?.sessionId, ids[0])
    assert.equal(f.serviceA, ids[0])
  })
  test(name('MGR-SET-ST-02', 'after a restart of the same home, POST then GET answer the same manager id'), async () => {
    const f = await read('postB', 'getB', 'managerA')
    assert.equal(f.firstStartB, false, 'precondition: boot B is not a first start')
    assert.equal(f.postB.json?.sessionId, f.managerA)
    assert.equal(f.getB.json?.sessionId, f.managerA)
  })
  test(name('MGR-SET-EP-02', 'the manager\'s tools are exactly read, read_image with directory context, DSH\'s native ask_user_question, core\'s own and the bundled consultant\'s consultant_ask'), async () => {
    const f = await read('managerTurn')
    assertManagerDirectory(f.managerTurn[0])
    const tools = f.managerTurn[0]?.tools ?? []
    assert.ok(tools.includes(TOOLS.ask), 'the manager should offer its own nonblocking question tool')
    assert.ok(tools.includes(TOOLS.message), 'the manager should offer its own message tool')
    for (const name of TOOLS.ownSchedules) assert.ok(tools.includes(name), 'the manager should offer its own schedule tool ' + name)
    assert.deepEqual(tools.filter((t) => !isCoreTool(t)).sort(), [...TOOLS.base, ...TOOLS.nativeAsk, ...TOOLS.member].sort())
  })
  test(name('MGR-SET-EP-03', 'the persona names session_message and approval_answer and none of the V2 names'), async () => {
    const f = await read('managerTurn')
    const system = f.managerTurn.map((r) => r.system).join('\n')
    for (const word of PERSONA.present) assert.ok(system.includes(word), word + ' missing from the persona')
    for (const word of PERSONA.absent) assert.equal(system.includes(word), false, word + ' still in the persona')
  })

  // WD-PERSONA (the user's decision, 2026-11-22) as changed by C3 (the owner, 2026-12-20: main cannot start sessions): what
  // the manager's model reads; the persona text rows are persona.mjs.
  test(name('WD-PERSONA-SYS-01', 'C3: the manager\'s real model request carries main\'s no-start line (naming session_start and watchdog_session_start as absent) and no watchdog_brief instruction'), async () => {
    const f = await read('managerTurn')
    const system = f.managerTurn.map((r) => r.system).join('\n')
    assert.ok(system.includes(startLine(await personaText())), 'main\'s no-start line is not in the manager\'s system prompt')
    for (const word of [WATCHDOG.tools.sessionStart, MCP.tools.sessionStart]) assert.ok(system.includes(word), word + ' missing from the manager\'s system prompt')
    assert.equal(system.includes(WATCHDOG.tools.brief), false, WATCHDOG.tools.brief + ' is still instructed in the manager\'s system prompt')
  })

  // ------------------------------------------------------------------ MGR-ID: generated identity (R-ID-10, DESIGN §20)
  // R1 (the user, 2026-12-09) replaced "the first start saves no identity.id into settings": the settings document now holds the generated id.
  test(name('MGR-ID-EP-01', 'the first start saves the generated id (fb- + 16 of [a-z2-7]) into the settings document\'s identity.id once the app is ready'), async () => {
    const f = await read('savedA', 'patchesA')
    assert.equal(f.firstStart, true, 'precondition: boot A is the home\'s first start')
    assert.match(String(f.savedA), IDENTITY.generated, 'settings identity.id: ' + JSON.stringify(f.savedA))
    assert.ok(f.patchesA.files.some((file) => file.now?.includes(f.savedA)), 'no settings document file on disk holds the saved id')
  })
  test(name('MGR-ID-EP-02', 'with identity.id unset at start, the id core sends (Connect agent_id) is fb- + 16 of [a-z2-7] and is the one the settings document holds'), async () => {
    const f = await read('connectA', 'settingsConfigured', 'savedA')
    assert.match(String(f.connectA.agentId), IDENTITY.generated, 'Connect answered ' + JSON.stringify(f.connectA))
    assert.equal(f.connectA.agentId, f.savedA, 'Connect sent another id than the saved one')
    assert.equal(idOf(f.settingsConfigured), f.savedA, 'the settings document lost the saved id')
  })
  test(name('MGR-ID-ST-01', 'the generated id is the same after a restart of the same home, and the settings document still holds that same id'), async () => {
    const f = await read('connectA', 'connectB', 'savedA', 'idB', 'idBSettled')
    assert.equal(f.connectB.agentId, f.connectA.agentId)
    assert.equal(f.idB, f.savedA, 'settings identity.id at the second load')
    assert.equal(f.idBSettled, f.savedA, 'settings identity.id after the second load settled (a new id was saved)')
  })
  test(name('MGR-ID-ST-02', 'a user-set identity.id overrides the generated id'), async () => {
    const f = await read('connectUser')
    assert.equal(f.connectUser.agentId, IDENTITY.user, 'Connect answered ' + JSON.stringify(f.connectUser))
  })
  test(name('MGR-ID-ST-03', 'identity.id unset again: the kept generated id is used again'), async () => {
    const f = await read('connectBack', 'connectA')
    assert.equal(f.connectBack.agentId, f.connectA.agentId)
  })
  // R1 decision table: the value identity.id holds at a load (boots C–F of the same home) → saved or kept.
  test(name('MGR-ID-ST-04', 'a restart with identity.id emptied (unset) saves the SAME stored id again, and core sends it'), async () => {
    const f = await read('savedA', 'idC', 'connectC')
    assert.equal(f.idC, f.savedA)
    assert.equal(f.connectC.agentId, f.savedA)
  })
  const kept = [
    ['valid user id', 'idD', IDENTITY.user],
    ['invalid user id (R-ID-02 refuses it; still the user\'s value)', 'idE', IDENTITY.invalid.dot],
  ]
  for (const [label, key, want] of kept) {
    test(name('MGR-ID-DT-02 ' + label, 'a load with identity.id ' + JSON.stringify(want) + ' set saves nothing: the value is never overwritten'), async () => {
      const f = await read(key)
      assert.equal(f[key], want)
    })
  }
  test(name('MGR-ID-DT-02 empty string', 'a load with identity.id "" (empty) saves the same stored id'), async () => {
    const f = await read('savedA', 'idF')
    assert.equal(f.idF, f.savedA)
  })
  test(name('MGR-ID-EP-06', 'the settings save fails (read-only document): only a new warning is logged; the row works on (status on, Connect sends the stored id) and identity.id stays empty'), async () => {
    const f = await read('g', 'savedA', 'warningsF', 'idBeforeG')
    assert.equal(f.idBeforeG, IDENTITY.blank, 'precondition: identity.id empty before G')
    assert.equal(f.g.id, IDENTITY.blank, 'the save went through the read-only document')
    assert.equal(f.g.status?.fishball, GENERATED.statusOn, 'status: ' + JSON.stringify(f.g.status))
    assert.equal(f.g.connect.agentId, f.savedA, 'Connect answered ' + JSON.stringify(f.g.connect))
    const fresh = f.g.warnings.filter((text) => !f.warningsF.includes(text))
    assert.ok(fresh.length >= 1, 'no new warning: ' + JSON.stringify(f.g.warnings.slice(-5)))
  })

  // ------------------------------------------------------------------ RFIX-F09: identity.id validation (R-ID-02)
  for (const [key, value] of Object.entries(IDENTITY.invalid)) {
    test(name('RFIX-F09-EP-01', `${key}: identity.id ${JSON.stringify(value.length > 20 ? value.slice(0, 8) + '…(' + value.length + ')' : value)} is not used or sent; the generated id stays in force; ${IDENTITY.idInvalid} is logged by code only`), async () => {
      const f = await read('f09', 'connectA')
      const got = f.f09[key]
      assert.equal(got.connect.agentId, f.connectA.agentId, 'Connect passed ' + JSON.stringify(got.connect))
      const lines = got.logs.filter((l) => l.text.includes(IDENTITY.idInvalid))
      assert.ok(lines.length >= 1, `no ${IDENTITY.idInvalid} log line: ` + JSON.stringify(got.logs.slice(-5)))
      assert.deepEqual(lines.filter((l) => l.text.includes(value)), [], 'the refused value was logged')
    })
  }
  test(name('RFIX-F09-ST-01', 'a valid user id after invalid ones is used at once'), async () => {
    const f = await read('f09')
    assert.equal(f.f09.validAfter.agentId, IDENTITY.user)
  })
  test(name('RFIX-F09-ST-01', 'an invalid id after a valid user id: the user id stays in force (the previous valid one)'), async () => {
    const f = await read('f09')
    assert.equal(f.f09.invalidAfterUser.agentId, IDENTITY.user)
  })
  test(name('RFIX-F09-BVA-01', 'a 64-character id (the grammar\'s maximum) is valid and used; 65 is refused (EP row long)'), async () => {
    const f = await read('f09')
    assert.equal(f.f09.longest.agentId, IDENTITY.longestValid)
  })

  // ------------------------------------------------------------------ MGR-MOD: Fishball follows DSH's default model (FOLLOWMODEL)
  const modelRows = [
    ['MGR-MOD-ST-01', 'stale fishball-core.model stored, DSH default used', 'modelUnset', MODEL.dshDefault.model],
    ['MGR-MOD-ST-02', 'DSH default changed live to a routable model: the live manager uses it, no restart', 'modelSet', MODEL.routable.model],
    ['MGR-MOD-ST-03', 'DSH default changed live back: the manager uses DSH\'s default', 'modelUnsetAgain', MODEL.dshDefault.model],
    ['MGR-MOD-ST-04', 'DSH default changed to a routable model before a restart', 'modelBeforeStop', MODEL.routable.model],
    ['MGR-MOD-ST-05', 'restart: stale fishball-core.model still stored, manager uses DSH\'s current default on activation', 'modelOnActivation', MODEL.dshDefault.model],
    ['MGR-MOD-ST-06', 'DSH default changed live after restart: the manager uses it', 'modelUnsetB', MODEL.routable.model],
  ]
  for (const [id, text, key, want] of modelRows) {
    test(name(id, text), async () => {
      const f = await read(key)
      assert.equal(f[key], want)
    })
  }
}