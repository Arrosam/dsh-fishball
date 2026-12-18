/**
 * K01 (限制私有技能变更 / keep private skill writes on main; DESIGN §41.3, §41.6 K01; task book K01): main keeps all six
 * private_skill_* tools; a task Session gets only list and read, in its own Agent scope, over the SAME private library.
 * Written from the K01 requirements and the public contract only (black box: core's src/manager/skills.js and its diff
 * were not read).
 *
 * Requirement facts restated:
 * - registerPrivateSkills(manager, {home, guard, taskArgument}) registers one main setup (manager.registerSetup) and one
 *   task setup (manager.registerTaskSetup) and returns one disposer withdrawing both; a non-function guard or a
 *   non-string taskArgument is a TypeError.
 *   Setups run as fn(agentCtx, live, identity), identity {role:'main', sessionId} or {role:'task', sessionId, taskId}.
 * - Main: the six tools, results {ok:true,…} or {ok:false, code, committed}; 'not-manager' for any caller that is not the
 *   live manager, before any store write or catalog invalidation; shipped standard names are refused 'conflict'.
 * - Task: only private_skill_list / private_skill_read, registered through S02's guard (taskId required; missing/blank
 *   -> thrown 'task-id-required', not the caller's binding -> thrown 'task-not-owned'). list -> {ok:true, skills:[{name,
 *   description}]} of private skills only; read -> {ok:true, name, description, body}, or {ok:false, code:'not-found',
 *   committed:false} for a missing or shipped name. No create/update/remove/reload declared or executable; no
 *   'fishball-private-skills' section; no task-visible text claims the task can create, update, remove or reload.
 * - A task tool run with an exec whose Agent is not that task's live Agent (another task, a look-alike, a disposed
 *   scope) or with a taskId other than the identity its scope was set up for -> {ok:false, code:'not-own-scope',
 *   committed:false}, reading nothing.
 * - Freshness: a task set up before main's create/update/remove sees the new state on its next list/read.
 *
 * Level: the in-process Fishball child of skills/harness.mjs (DSH's real Cordis, SkillRegistry, ToolsService/ToolRuntime,
 * SystemPrompt, read-only SandboxedFileSystem, scopes), core's real S02 guard (createTaskTools) over a preset binding
 * map, and S03's identities (roles.js). Observation: tool results, DSH's tool resolution and native execution per scope,
 * the assembled prompt sections, the files under the fixture home, the fs trace, and the registry's invalidation (its
 * own invalidateCache, wrapped pass-through, and its public skills/change notification).
 *
 * Case table (EP = equivalence partition, BVA = boundary value, DT = decision table, ST = state transition, UC = use case):
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | K01-ENTRY | EP | registerPrivateSkills with guard undefined/null/string/object/number, taskArgument undefined/null/number/boolean/object/array; then a real guard | TypeError; else one main + one task setup, one disposer withdrawing both |
 * | K01-DECL | DT role x op | main, A, B scopes after setup | main: six once, no taskId, one section; A/B: list+read only, taskId required, write names unresolved and UNKNOWN_TOOL natively, no section, no write claim |
 * | K01-1 | UC | A, B set up; main creates a skill with a unique marker | file snapshot holds exactly it; main, A and B list it and read identical content |
 * | K01-2 | DT | A (and B) attempt create(new), update(existing), remove(existing), reload with valid args, natively and through main's definitions | UNKNOWN_TOOL / not-manager; no new file, bytes unchanged, zero invalidations, no write; control: main with the same args commits and reload invalidates |
 * | K01-3 | ST | main update -> reload -> read; remove | new marker read by main and by A (set up before); after remove gone from directory and from both lists/reads |
 * | K01-S02 | EP/BVA | A's list/read with taskId absent, blank, non-string, B's, unknown, near misses; then its own | task-id-required / task-not-owned thrown, no file touched; own id works |
 * | K01-SCOPE | DT | definition owner x exec Agent x taskId x binding | not-own-scope (reads nothing) / guard refusal / ok |
 * | K01-DISPOSE | ST | A disposed; held definitions; A re-set-up as a new Agent | old refs not-own-scope (also for the new Agent); new ones work; B and main unaffected |
 * | K01-MAIN | EP | main's six operations; shipped name | all work, no taskId; shipped create conflict, update/remove refused uncommitted; task read of shipped not-found |
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { TASK_TOOL } from '../contracts/constants.js'
import { CONTRACT, LAYOUT, ROLES, SAMPLE } from './skills/constants.mjs'
import { skillDocument } from './skills/fixtures.mjs'
import { traced } from './skills/fs-trace.mjs'
import { assertCommitted, assertFailure, childBase, freshChild, names, skillFile, skModules, TOOL_NAMES, tree, within } from './skills/harness.mjs'

const { code: CODE, tool: TOOL } = CONTRACT
const check = (id, title, run) => caseTest(id, undefined, title, run)
const sorted = (list) => [...list].sort()
const json = (value) => JSON.stringify(value)
const READ_NAMES = Object.freeze(sorted(ROLES.readOps.map((op) => TOOL[op])))
const WRITE_NAMES = Object.freeze(ROLES.writeOps.map((op) => TOOL[op]))

// ------------------------------------------------------------------------------------------- building blocks

const bodyWith = (marker) => SAMPLE.body + '\n' + marker
const doc = (name, body) => skillDocument({ name, description: SAMPLE.description, body })
const withTaskId = (args, taskId) => ({ ...args, [ROLES.argument]: taskId })
/** A read operation's own arguments (list takes none). */
const readArgs = (op, name) => (op === ROLES.readOps[1] ? { name } : {})

/** Main plus two tasks, both set up (and bound) before anything is written. */
async function world(t) {
  const child = await freshChild(t)
  const A = await child.task(ROLES.task.A)
  const B = await child.task(ROLES.task.B)
  return { child, A, B }
}

/** Main creates `name` with `body` (committed). */
async function mainCreate(child, name, body) {
  assertCommitted(await child.call('create', { name, document: doc(name, body) }), name)
}

/** A task's own call, with its own bound taskId. */
const own = (child, session, op, args = {}, options) => child.taskCall(session, op, withTaskId(args, session.taskId), options)

/** The task lists exactly `expected` ({name, description} each) and reads `name` with `body`. */
async function assertTaskSees(child, session, name, body) {
  const listed = await own(child, session, 'list')
  assert.equal(listed?.ok, true, json(listed))
  assert.ok(listed.skills.some((s) => s.name === name && s.description === SAMPLE.description), `task ${session.taskId} list lacks ${name}: ${json(listed)}`)
  assert.deepEqual(await own(child, session, 'read', { name }), { ok: true, name, description: SAMPLE.description, body }, `task ${session.taskId} read of ${name}`)
}

/** The task neither lists nor reads `name`. */
async function assertTaskLacks(child, session, name) {
  const listed = await own(child, session, 'list')
  assert.equal(listed?.ok, true, json(listed))
  assert.ok(!names(listed.skills).includes(name), `task ${session.taskId} still lists ${name}`)
  assert.deepEqual(await own(child, session, 'read', { name }), { ok: false, code: CODE.notFound, committed: false })
}

/** DSH's native execution of `name` by `live` (step-less ctx.tools.execute): the error info, if any. */
async function nativeCall(child, live, name, args) {
  const batch = await child.toolsService.execute({
    agent: live, signal: new AbortController().signal,
    calls: [{ type: ROLES.callType, id: randomUUID(), name, arguments: JSON.stringify(args) }],
  })
  const [{ result }] = batch.results
  return { isError: Boolean(result.isError), info: result.error?.info ?? null }
}

/** The definition rejects with S02's thrown refusal `code`. */
async function assertGuardRefusal(promise, code, where) {
  await assert.rejects(promise, (error) => {
    assert.equal(error?.code, code, where + ': ' + error?.message)
    assert.equal(error?.name, ROLES.refusal.name, where)
    return true
  })
}

/** Run `fn` in an fs trace window; answers the traced calls that touched the private root. */
async function rootCalls(child, fn) {
  const { calls, value } = await traced(fn)
  const touched = calls.filter((call) => [call.path, call.to].some((p) => p !== undefined && within(child.dirs.root, p)))
  return { touched, value }
}

const invalidationCount = (child) => ({ ...child.invalidations })

/** Every model-visible text of a task scope's private-skill declarations (descriptions, parameter descriptions). */
function declarationTexts(schemas) {
  return schemas.flatMap((schema) => [schema.description, ...Object.values(schema.parameters?.properties ?? {}).map((p) => p.description)])
}

/** No text claims the task can create, update, remove or reload, nor repeats main's write wording. */
function assertNoWriteClaim(texts, mainTexts, where) {
  for (const text of texts.filter((each) => typeof each === 'string')) {
    for (const claim of ROLES.writeClaims) assert.doesNotMatch(text, claim, `${where}: "${text}"`)
    for (const mainText of mainTexts) assert.ok(!text.includes(mainText), `${where} repeats main's write text: "${mainText}"`)
  }
}

// ------------------------------------------------------------------------------------------- cases

check('K01-ENTRY', 'EP: registerPrivateSkills refuses a non-function guard or a non-string taskArgument with a TypeError; with S02\'s guard it registers exactly one main and one task setup and its one disposer withdraws both', async (t) => {
  const { home } = await childBase(t)
  const m = await skModules()
  const { register } = m.taskTools.createTaskTools({ port: () => undefined })
  function recordingManager() {
    const log = { main: [], task: [], withdrawn: [] }
    const manager = {
      sessionId: () => undefined,
      registerSetup(pluginId, fn) { log.main.push({ pluginId, fn: typeof fn }); return () => log.withdrawn.push(ROLES.role.main) },
      registerTaskSetup(pluginId, fn) { log.task.push({ pluginId, fn: typeof fn }); return () => log.withdrawn.push(ROLES.role.task) },
    }
    return { manager, log }
  }
  for (const guard of ROLES.badGuards) {
    const { manager } = recordingManager()
    assert.throws(() => m.skills.registerPrivateSkills(manager, { home, guard, taskArgument: TASK_TOOL.argument }), TypeError, 'guard ' + json(guard))
  }
  for (const taskArgument of ROLES.badTaskArguments) {
    const { manager } = recordingManager()
    assert.throws(() => m.skills.registerPrivateSkills(manager, { home, guard: register, taskArgument }), TypeError, 'taskArgument ' + json(taskArgument))
  }
  const { manager, log } = recordingManager()
  const dispose = m.skills.registerPrivateSkills(manager, { home, guard: register, taskArgument: TASK_TOOL.argument })
  assert.equal(log.main.length, 1, 'main setups: ' + json(log.main))
  assert.equal(log.task.length, 1, 'task setups: ' + json(log.task))
  assert.equal(log.main[0].fn, 'function')
  assert.equal(log.task[0].fn, 'function')
  assert.equal(typeof dispose, 'function')
  await dispose()
  assert.deepEqual(sorted(log.withdrawn), sorted([ROLES.role.main, ROLES.role.task]), 'the one disposer withdraws both setups')
})

check('K01-DECL', 'DT role x operation: main declares all six once without taskId and has the private-skills section; tasks A and B declare only list and read, each requiring taskId, resolve and execute no write tool, carry no private-skills section and no text claiming they can change the library', async (t) => {
  const { child, A, B } = await world(t)
  assert.equal(TASK_TOOL.argument, ROLES.argument, 'contracts TASK_TOOL.argument is the requirement\'s taskId')
  assert.equal(child.setups.length, 1, 'one main setup')
  assert.equal(child.taskSetups.length, 1, 'one task setup')
  const mainLive = child.current.live
  assert.deepEqual(child.toolOccurrences(mainLive), Object.fromEntries(TOOL_NAMES.map((name) => [name, 1])))
  for (const name of TOOL_NAMES) {
    assert.equal(child.toolsService.get(name, mainLive)?.parameters?.properties?.[ROLES.argument], undefined, `main's ${name} declares no taskId`)
  }
  const mainSections = (await child.promptSections(mainLive)).filter((s) => s.name === CONTRACT.section.name)
  assert.equal(mainSections.length, 1, 'main has the private-skills section once')
  const mainWriteTexts = [...WRITE_NAMES.map((name) => child.toolsService.get(name, mainLive).description), ...mainSections.map((s) => s.text)]

  await mainCreate(child, ROLES.names.probe, bodyWith(ROLES.marker.created))
  for (const session of [A, B]) {
    const where = 'task ' + session.taskId
    const schemas = child.toolsService.getAll(session.live).filter((s) => TOOL_NAMES.includes(s.name))
    assert.deepEqual(sorted(schemas.map((s) => s.name)), READ_NAMES, where + ' declares exactly list and read')
    for (const schema of schemas) {
      assert.equal(schema.parameters.properties?.[ROLES.argument]?.type, 'string', `${where} ${schema.name} declares taskId`)
      assert.ok(schema.parameters.required?.includes(ROLES.argument), `${where} ${schema.name} requires taskId`)
    }
    assert.ok(schemas.find((s) => s.name === TOOL.read).parameters.required.includes('name'), where + ' read still requires name')
    for (const name of WRITE_NAMES) {
      assert.equal(child.toolsService.get(name, session.live), undefined, `${where} resolves ${name}`)
      const args = name === TOOL.reload ? {} : { name: ROLES.names.probe, ...(name === TOOL.remove ? {} : { document: doc(ROLES.names.probe, bodyWith(ROLES.marker.updated)) }) }
      const native = await nativeCall(child, session.live, name, withTaskId(args, session.taskId))
      assert.equal(native.isError, true, `${where} executed ${name}`)
      assert.equal(native.info?.code, ROLES.unknownTool, `${where} ${name}: ${json(native)}`)
    }
    const sections = await child.promptSections(session.live)
    assert.deepEqual(sections.filter((s) => s.name === CONTRACT.section.name), [], where + ' has the main-only private-skills section')
    // Rendered results are task-visible text too.
    const results = []
    for (const op of ROLES.readOps) {
      const args = withTaskId(readArgs(op, ROLES.names.probe), session.taskId)
      const result = await child.taskCall(session, op, args)
      results.push(JSON.stringify(result), JSON.stringify(session.tools[TOOL[op]].output?.render?.(args, result) ?? null))
    }
    assertNoWriteClaim([...declarationTexts(schemas), ...sections.map((s) => s.text), ...results], mainWriteTexts, where)
  }
  assert.deepEqual(child.visibleTools(child.worker().live), [], 'an ordinary worker scope gets none of them')
})

check('K01-1', 'UC: with tasks A and B already set up, main creates a valid skill with a unique body marker; the private directory holds exactly that SKILL.md, and main, A and B all list it and read back identical content', async (t) => {
  const { child, A, B } = await world(t)
  const { probe } = ROLES.names
  const body = bodyWith(ROLES.marker.created)
  await mainCreate(child, probe, body)
  const snapshot = await tree(child.dirs.root)
  assert.deepEqual(Object.keys(snapshot).sort(), sorted([probe, path.join(probe, LAYOUT.file)]), 'directory snapshot ' + json(Object.keys(snapshot)))
  assert.ok((await readFile(skillFile(child, probe), 'utf8')).includes(ROLES.marker.created), 'the stored file carries the marker')
  const mainRead = await child.call('read', { name: probe })
  assert.deepEqual(mainRead, { ok: true, name: probe, description: SAMPLE.description, body })
  assert.ok(names((await child.call('list')).skills).includes(probe), 'main lists it')
  for (const session of [A, B]) {
    assert.deepEqual(await own(child, session, 'list'), { ok: true, skills: [{ name: probe, description: SAMPLE.description }] }, 'task ' + session.taskId + ' list: private skills only')
    assert.deepEqual(await own(child, session, 'read', { name: probe }), mainRead, 'task ' + session.taskId + ' reads what main reads')
  }
  assert.deepEqual(await tree(child.dirs.root), snapshot, 'reading changed the directory')
})

check('K01-2', 'DT: from task A (and B), create with a new name, update and remove an existing one and reload, all with valid arguments: not declared (DSH answers UNKNOWN_TOOL) and main\'s definitions executed as the task are refused not-manager; no new file, original bytes unchanged, no write and zero catalog invalidations; control: main with the same arguments commits and its reload invalidates', async (t) => {
  const { child, A, B } = await world(t)
  const { existing, fresh } = ROLES.names
  await mainCreate(child, existing, bodyWith(ROLES.marker.seeded))
  const attempts = {
    create: { name: fresh, document: doc(fresh, bodyWith(ROLES.marker.created)) },
    update: { name: existing, document: doc(existing, bodyWith(ROLES.marker.updated)) },
    remove: { name: existing },
    reload: {},
  }
  const before = await tree(child.dirs.root)
  const counted = invalidationCount(child)
  const { touched } = await rootCalls(child, async () => {
    for (const session of [A, B]) {
      for (const op of ROLES.writeOps) {
        const where = `task ${session.taskId} ${op}`
        assert.equal(child.toolsService.get(TOOL[op], session.live), undefined, where + ' is declared')
        const native = await nativeCall(child, session.live, TOOL[op], withTaskId(attempts[op], session.taskId))
        assert.equal(native.info?.code, ROLES.unknownTool, where + ' native: ' + json(native))
        // An old reference to main's definition, or a forced naming, executed by the task's Agent.
        assertFailure(await child.call(op, attempts[op], { agent: session.live }), CODE.notManager)
      }
    }
  })
  assert.deepEqual(touched.filter((call) => call.write), [], 'a refused write touched the private root: ' + json(touched))
  assert.deepEqual(await tree(child.dirs.root), before, 'no new file, original bytes unchanged')
  assert.deepEqual(invalidationCount(child), counted, 'a refused mutation or reload invalidated the catalog')
  await assertTaskSees(child, A, existing, bodyWith(ROLES.marker.seeded))
  await assertTaskLacks(child, A, fresh)

  // Controls: the same arguments are valid (no grammar or conflict refusal), and the spy sees main's invalidation.
  assertCommitted(await child.call('create', attempts.create), fresh)
  assertCommitted(await child.call('update', attempts.update), existing)
  const reloadFrom = invalidationCount(child)
  const reloaded = await child.call('reload')
  assert.equal(reloaded?.ok, true, json(reloaded))
  const reloadTo = invalidationCount(child)
  assert.ok(reloadTo.calls > reloadFrom.calls, 'control: main\'s reload calls the registry invalidation ' + json({ reloadFrom, reloadTo }))
  assert.ok(reloadTo.changes > reloadFrom.changes, 'control: main\'s reload notifies a catalog change')
  assertCommitted(await child.call('remove', attempts.remove), existing)
})

check('K01-3', 'ST: main updates the body (new marker), reloads and reads it back, and task A set up before sees it; main removes it: the directory, main\'s and A\'s list and read no longer contain it', async (t) => {
  const { child, A } = await world(t)
  const { probe } = ROLES.names
  await mainCreate(child, probe, bodyWith(ROLES.marker.created))
  await assertTaskSees(child, A, probe, bodyWith(ROLES.marker.created))
  const updated = bodyWith(ROLES.marker.updated)
  assertCommitted(await child.call('update', { name: probe, document: doc(probe, updated) }), probe)
  const reloaded = await child.call('reload')
  assert.equal(reloaded?.ok, true, json(reloaded))
  assert.ok(names(reloaded.skills).includes(probe), 'reload lists it')
  assert.deepEqual(await child.call('read', { name: probe }), { ok: true, name: probe, description: SAMPLE.description, body: updated })
  await assertTaskSees(child, A, probe, updated)
  assertCommitted(await child.call('remove', { name: probe }), probe)
  assert.deepEqual(Object.keys(await tree(child.dirs.root)).filter((entry) => entry === probe || entry.startsWith(probe + path.sep)), [], 'the skill is still on disk')
  assert.ok(!names((await child.call('list')).skills).includes(probe), 'main still lists it')
  assertFailure(await child.call('read', { name: probe }), CODE.notFound)
  await assertTaskLacks(child, A, probe)
})

check('K01-S02', 'EP/BVA: task A\'s list and read refuse a missing, blank or non-string taskId (task-id-required) and B\'s, an unknown or a near-miss id (task-not-owned), thrown before the private root is touched; A\'s own id works', async (t) => {
  const { child, A } = await world(t)
  const { probe } = ROLES.names
  await mainCreate(child, probe, bodyWith(ROLES.marker.created))
  const { touched } = await rootCalls(child, async () => {
    for (const op of ROLES.readOps) {
      const base = readArgs(op, probe)
      await assertGuardRefusal(child.taskCall(A, op, base), ROLES.refusal.required, op + ' absent')
      for (const value of [...ROLES.blankTaskIds, ...ROLES.nonStringTaskIds]) {
        await assertGuardRefusal(child.taskCall(A, op, withTaskId(base, value)), ROLES.refusal.required, op + ' ' + json(value))
      }
      for (const value of [ROLES.task.B, ROLES.task.unknown, ...ROLES.nearMissTaskIds]) {
        await assertGuardRefusal(child.taskCall(A, op, withTaskId(base, value)), ROLES.refusal.notOwned, op + ' ' + json(value))
      }
    }
  })
  assert.deepEqual(touched, [], 'a refused call touched the private root')
  await assertTaskSees(child, A, probe, bodyWith(ROLES.marker.created))
  // Control: the trace sees an accepted read reach the private root, so "touched nothing" above is evidence.
  const control = await rootCalls(child, () => own(child, A, 'read', { name: probe }))
  assert.ok(control.touched.length > 0, 'control: an accepted read is traced under the private root')
})

check('K01-SCOPE', 'DT: a task definition run by another task\'s Agent (whose own id passes the guard), by a look-alike Agent with the same Session id, or for a task id other than its set-up identity is refused not-own-scope reading nothing; an unbound caller or a stale binding is refused by the guard; the own Agent and identity work', async (t) => {
  const { child, A, B } = await world(t)
  const { probe } = ROLES.names
  const body = bodyWith(ROLES.marker.created)
  await mainCreate(child, probe, body)
  const lookalike = Object.freeze({ id: A.live.id })
  for (const op of ROLES.readOps) {
    const base = readArgs(op, probe)
    const def = (session) => ({ definition: session.tools[TOOL[op]] })
    const rows = [
      ['A\'s definition, B\'s Agent, t_B', A, { ...def(A), agent: B.live }, ROLES.task.B],
      ['B\'s definition, A\'s Agent, t_A', B, { ...def(B), agent: A.live }, ROLES.task.A],
      ['A\'s definition, look-alike of A, t_A', A, { ...def(A), agent: lookalike }, ROLES.task.A],
    ]
    for (const [where, session, options, taskId] of rows) {
      const { touched, value } = await rootCalls(child, () => child.taskCall(session, op, withTaskId(base, taskId), options))
      assert.deepEqual(value, { ok: false, code: CODE.notOwnScope, committed: false }, `${op}: ${where}`)
      assert.deepEqual(touched, [], `${op}: ${where} read the private root`)
    }
    await assertGuardRefusal(child.taskCall(A, op, withTaskId(base, A.taskId), { agent: child.current.live }), ROLES.refusal.notOwned, op + ': main\'s Agent (unbound)')
    // A's Session rebound to another task: the guard passes that id, the scope still serves t_A.
    child.bindings.set(A.live.id, ROLES.task.rebound)
    try {
      const { touched, value } = await rootCalls(child, () => child.taskCall(A, op, withTaskId(base, ROLES.task.rebound)))
      assert.deepEqual(value, { ok: false, code: CODE.notOwnScope, committed: false }, op + ': A for another task id')
      assert.deepEqual(touched, [], op + ': a foreign task id read the private root')
      await assertGuardRefusal(child.taskCall(A, op, withTaskId(base, A.taskId)), ROLES.refusal.notOwned, op + ': stale binding')
    } finally {
      child.bindings.set(A.live.id, A.taskId)
    }
  }
  await assertTaskSees(child, A, probe, body)
  await assertTaskSees(child, B, probe, body)
})

check('K01-DISPOSE', 'ST: after task A\'s scope is disposed its tools are no longer resolved and held references are refused not-own-scope reading nothing (also for a new Agent of the same Session); A set up again works through its new definitions; B and main are unaffected', async (t) => {
  const { child, A, B } = await world(t)
  const { probe } = ROLES.names
  const body = bodyWith(ROLES.marker.created)
  await mainCreate(child, probe, body)
  const held = { ...A.tools }
  await A.dispose()
  for (const name of READ_NAMES) assert.equal(child.toolsService.get(name, A.live), undefined, `disposed A still resolves ${name}`)
  const stale = async (agent, where) => {
    for (const op of ROLES.readOps) {
      const { touched, value } = await rootCalls(child, () => child.taskCall(A, op, withTaskId(readArgs(op, probe), A.taskId), { definition: held[TOOL[op]], agent }))
      assert.deepEqual(value, { ok: false, code: CODE.notOwnScope, committed: false }, `${op}: ${where}`)
      assert.deepEqual(touched, [], `${op}: ${where} read the private root`)
    }
  }
  await stale(A.live, 'held definition after disposal')
  await assertTaskSees(child, B, probe, body)
  assert.deepEqual(await child.call('read', { name: probe }), { ok: true, name: probe, description: SAMPLE.description, body })
  const again = await child.task(ROLES.task.A)
  assert.equal(again.live.id, A.live.id, 'fixture: the same Session, a new Agent')
  await stale(again.live, 'disposed scope\'s definition run by the new Agent')
  await assertTaskSees(child, again, probe, body)
})

check('K01-MAIN', 'EP regression: main keeps list, read, create, update, reload and remove with their results; the shipped standard name is refused (create conflict) and never committed; a task reads a shipped name as not-found and lists private skills only', async (t) => {
  const { child, A } = await world(t)
  const { probe } = ROLES.names
  assert.deepEqual(await child.call('list'), { ok: true, skills: [] })
  assert.deepEqual(await own(child, A, 'list'), { ok: true, skills: [] }, 'a task lists no shipped skill')
  const shippedDocument = doc(ROLES.shipped, bodyWith(ROLES.marker.created))
  assertFailure(await child.call('create', { name: ROLES.shipped, document: shippedDocument }), CODE.conflict)
  for (const [op, args] of [['update', { name: ROLES.shipped, document: shippedDocument }], ['remove', { name: ROLES.shipped }]]) {
    const result = await child.call(op, args)
    assert.deepEqual({ ok: result?.ok, committed: result?.committed }, { ok: false, committed: false }, op + ' of the shipped name: ' + json(result))
  }
  assert.deepEqual(await tree(child.dirs.root), {}, 'nothing written for the shipped name')
  assert.deepEqual(await own(child, A, 'read', { name: ROLES.shipped }), { ok: false, code: CODE.notFound, committed: false })
  await mainCreate(child, probe, bodyWith(ROLES.marker.created))
  assert.deepEqual(await child.call('read', { name: probe }), { ok: true, name: probe, description: SAMPLE.description, body: bodyWith(ROLES.marker.created) })
  assertCommitted(await child.call('update', { name: probe, document: doc(probe, bodyWith(ROLES.marker.updated)) }), probe)
  const reloaded = await child.call('reload')
  assert.equal(reloaded?.ok, true, json(reloaded))
  assert.deepEqual(names(reloaded.skills), [probe])
  assertFailure(await child.call('create', { name: probe, document: doc(probe, bodyWith(ROLES.marker.seeded)) }), CODE.conflict)
  assertCommitted(await child.call('remove', { name: probe }), probe)
  assertFailure(await child.call('read', { name: probe }), CODE.notFound)
  assert.deepEqual(await own(child, A, 'list'), { ok: true, skills: [] })
})
