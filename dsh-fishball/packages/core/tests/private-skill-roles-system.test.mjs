/**
 * K01 system level (限制私有技能变更; DESIGN §41.3, §41.6 K01): the same role split as private-skill-roles.test.mjs, through
 * a booted DSH with core: core's own wiring (main/index.js attaches the private skills with S02's guard), the Fishball
 * manager M, and task Sessions A and B made the S03 way (fishballInstance.taskSessions.create from the board producer,
 * so core's task role setup runs for them on the fishball-task preset and its F04 task registry). Written from the K01
 * requirements and the public contract only (black box: core's src/manager/skills.js and its diff were not read).
 *
 * World: own-schedules/world.mjs's (S02's preset port binds t_A -> A and t_B -> B; the real fishball-taskboard stays
 * off) plus private-skill-roles/world.mjs (private root, an observing invalidation spy on DSH's real skill registry,
 * declarations per turn, held definitions). Paths: step = scripted model turn, native = ctx.tools.execute,
 * definition = the definition DSH resolves (own Agent), held = a kept definition run by another or a disposed Agent.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | K01-SYS-DECL | DT role x op | one plain turn of M and A | M declares six, no taskId; A declares and resolves list+read only, taskId required; A's request carries none of M's private-skill prompt lines nor a write claim |
 * | K01-SYS-1 | UC | M creates by model step with a unique marker | file under <home>/skills; A (step) and B (native) list it and read main's content |
 * | K01-SYS-2 | DT | A: create(new)/update/remove/reload with valid args by step and native; M's held definitions run by A's Agent | not declared / UNKNOWN_TOOL / not-manager; directory unchanged; zero invalidations; control: M's reload invalidates |
 * | K01-SYS-3 | ST | M update -> reload -> read; remove | A sees the new marker, then neither lists nor reads it; file gone |
 * | K01-SYS-SCOPE | DT | A's held definition run by B's Agent with t_B | not-own-scope |
 * | K01-SYS-DISPOSE | ST | A released (handle.dispose); its held read run by its disposed Agent with t_A | not-own-scope; B unaffected |
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { bootCore } from './support/core-world.mjs'
import { OWN } from './own-schedules/names.mjs'
import { TOOL_WORLD } from './task-tools/names.mjs'
import { CONTRACT, LAYOUT, ROLES, SAMPLE } from './skills/constants.mjs'
import { skillDocument } from './skills/fixtures.mjs'
import { tree } from './skills/harness.mjs'

const SYS = Object.freeze({
  extension: path.join(import.meta.dirname, 'private-skill-roles', 'world.mjs'),
  overlay: Object.freeze([Object.freeze({ id: OWN.board, disabled: true })]),
  /** Booting a DSH and driving scripted turns. */
  options: Object.freeze({ timeout: 300_000 }),
  held: Object.freeze({ mainPrefix: 'main:', taskList: 'A:list', taskRead: 'A:read' }),
})
const { code: CODE, tool: TOOL } = CONTRACT
const VIA = OWN.via
const json = (value) => JSON.stringify(value)
const sorted = (list) => [...list].sort()
const ALL = Object.freeze(sorted(Object.values(TOOL)))
const READ_NAMES = Object.freeze(sorted(ROLES.readOps.map((op) => TOOL[op])))
const bodyWith = (marker) => SAMPLE.body + '\n' + marker
const doc = (name, body) => skillDocument({ name, description: SAMPLE.description, body })
const NOT_OWN_SCOPE = Object.freeze({ ok: false, code: CODE.notOwnScope, committed: false })

const W = {}
before(async () => {
  W.h = await bootCore(undefined, { extension: SYS.extension, overlay: SYS.overlay })
  W.M = (await W.h.call('ensure')).id
  // S04: core binds each new task Session through the board port held at its creation.
  assert.deepEqual(await W.h.call('portRegister', { kind: TOOL_WORLD.port.full, bindings: {} }), { ok: true }, 'harness: an empty preset port')
  for (const [label, taskId] of [['A', ROLES.task.A], ['B', ROLES.task.B]]) {
    const out = await W.h.call('createTask', { taskId })
    assert.deepEqual({ live: out.live, sameAgent: out.sameAgent }, { live: true, sameAgent: true }, 'harness: task ' + label + ': ' + json(out))
    W[label] = Object.freeze({ id: out.sessionId, taskId })
  }
  await W.h.call('portWithdraw')
  const bound = await W.h.call('portRegister', { kind: TOOL_WORLD.port.full, bindings: { [W.A.taskId]: W.A.id, [W.B.taskId]: W.B.id } })
  assert.deepEqual(bound, { ok: true }, 'harness: the preset port binds A and B')
  W.root = await W.h.call('skillRoot')
  await W.h.call('spyInvalidation')
}, SYS.options)
after(() => W.h?.stop())

/** One call by `session` (a task adds its own taskId) on `via`. */
const call = (session, op, args, via = VIA.definition) => W.h.call('ownCall', {
  sessionId: session.id ?? session, via, name: TOOL[op], args: session.taskId === undefined ? args : { ...args, [ROLES.argument]: session.taskId },
})
const main = (op, args = {}, via) => call(W.M, op, args, via)

/** An answered call's value (not refused, not an error). */
function valueOf(out, where) {
  const at = where + ' [' + out.via + ']: ' + json(out)
  if (out.via === VIA.definition) {
    assert.equal(out.resolved, true, at + ': resolved')
    assert.equal(out.threw, false, at)
  } else assert.equal(out.isError, false, at)
  if (out.via === VIA.step) assert.equal(out.declared, true, at + ': declared')
  return out.value
}

const committed = (out, name, where) => assert.deepEqual(
  (({ ok, committed: c, name: n }) => ({ ok, committed: c, name: n }))(valueOf(out, where) ?? {}), { ok: true, committed: true, name }, where)

async function assertTaskSees(session, name, body, via) {
  const listed = valueOf(await call(session, 'list', {}, via), 'list')
  assert.ok(listed.skills.some((s) => s.name === name && s.description === SAMPLE.description), 'task lacks ' + name + ': ' + json(listed))
  assert.deepEqual(valueOf(await call(session, 'read', { name }, via), 'read'), { ok: true, name, description: SAMPLE.description, body })
}

test('K01-SYS-DECL [DT] main declares all six without taskId; a task Session made by taskSessions.create declares and resolves only list and read, each requiring taskId, and its request carries none of main\'s private-skill prompt lines and no write claim', SYS.options, async () => {
  const m = await W.h.call('skillDeclared', { sessionId: W.M })
  assert.deepEqual(sorted(m.declared.map((t) => t.name)), ALL, 'main declares the six')
  for (const t of m.declared) assert.equal(t.parameters?.properties?.[ROLES.argument], undefined, 'main ' + t.name + ' declares taskId')
  const mainLines = m.system.split('\n').filter((line) => line.includes(TOOL.list.slice(0, TOOL.list.lastIndexOf('_') + 1)) || /private skill/i.test(line))
  assert.ok(mainLines.length > 0, 'control: main\'s request carries its private-skills prompt')
  const mainWrite = m.declared.filter((t) => !READ_NAMES.includes(t.name)).map((t) => t.description)
  for (const session of [W.A, W.B]) {
    const a = await W.h.call('skillDeclared', { sessionId: session.id })
    const where = 'task ' + session.taskId
    assert.deepEqual(sorted(a.declared.map((t) => t.name)), READ_NAMES, where + ' declares list and read only')
    assert.deepEqual(sorted(a.resolved), READ_NAMES, where + ' resolves list and read only')
    for (const t of a.declared) assert.ok(t.parameters?.required?.includes(ROLES.argument), where + ' ' + t.name + ' requires taskId')
    for (const line of mainLines) assert.ok(!a.system.includes(line), where + ' request carries main\'s line: ' + line)
    const texts = [a.system, ...a.declared.flatMap((t) => [t.description, ...Object.values(t.parameters?.properties ?? {}).map((p) => p.description)])]
    for (const text of texts) {
      for (const claim of ROLES.writeClaims) assert.doesNotMatch(text, claim, where)
      for (const description of mainWrite) assert.ok(!text.includes(description), where + ' repeats main\'s write description')
    }
  }
})

test('K01-SYS-1 [UC] main creates a skill with a unique marker by a model step; it lands under <home>/skills and A (step) and B (native) list it and read main\'s content', SYS.options, async () => {
  const { probe } = ROLES.names
  const body = bodyWith(ROLES.marker.created)
  committed(await main('create', { name: probe, document: doc(probe, body) }, VIA.step), probe, 'main create (step)')
  const snapshot = await tree(W.root)
  assert.ok(Object.keys(snapshot).includes(path.join(probe, LAYOUT.file)), 'directory snapshot ' + json(Object.keys(snapshot)))
  assert.ok((await readFile(path.join(W.root, probe, LAYOUT.file), 'utf8')).includes(ROLES.marker.created))
  const mainRead = valueOf(await main('read', { name: probe }), 'main read')
  assert.deepEqual(mainRead, { ok: true, name: probe, description: SAMPLE.description, body })
  await assertTaskSees(W.A, probe, body, VIA.step)
  await assertTaskSees(W.B, probe, body, VIA.native)
})

test('K01-SYS-2 [DT] task A\'s create (new name), update, remove (existing) and reload with valid arguments: not declared to its model, UNKNOWN_TOOL natively, and main\'s held definitions run by A\'s Agent refused not-manager; the directory is unchanged and the registry is never invalidated; control: main\'s reload invalidates', SYS.options, async () => {
  const { probe, fresh } = ROLES.names
  const attempts = {
    create: { name: fresh, document: doc(fresh, bodyWith(ROLES.marker.created)) },
    update: { name: probe, document: doc(probe, bodyWith(ROLES.marker.updated)) },
    remove: { name: probe },
    reload: {},
  }
  for (const op of ROLES.writeOps) assert.equal(await W.h.call('hold', { key: SYS.held.mainPrefix + op, sessionId: W.M, name: TOOL[op] }), true, 'harness: main resolves ' + op)
  const before = await tree(W.root)
  const counted = await W.h.call('invalidations')
  for (const op of ROLES.writeOps) {
    const step = await call(W.A, op, attempts[op], VIA.step)
    assert.equal(step.declared, false, 'A declares ' + op)
    assert.equal(step.isError, true, 'A ran ' + op + ' by step: ' + json(step))
    const native = await call(W.A, op, attempts[op], VIA.native)
    assert.equal(native.info?.code, ROLES.unknownTool, 'A native ' + op + ': ' + json(native))
    const forced = await W.h.call('runHeld', { key: SYS.held.mainPrefix + op, args: attempts[op], agentSessionId: W.A.id })
    assert.deepEqual(forced, { threw: false, value: { ok: false, code: CODE.notManager, committed: false } }, 'main\'s ' + op + ' run by A')
  }
  assert.deepEqual(await tree(W.root), before, 'no new file, original bytes unchanged')
  assert.deepEqual(await W.h.call('invalidations'), counted, 'a refused mutation or reload invalidated the catalog')
  const reloaded = valueOf(await main('reload', {}, VIA.native), 'main reload')
  assert.equal(reloaded.ok, true, json(reloaded))
  const after = await W.h.call('invalidations')
  assert.ok(after.calls > counted.calls && after.changes > counted.changes, 'control: main\'s reload invalidates ' + json({ counted, after }))
})

test('K01-SYS-3 [ST] main updates the body, reloads and reads it back; A sees the new marker; after main removes it, the file is gone and A neither lists nor reads it', SYS.options, async () => {
  const { probe } = ROLES.names
  const updated = bodyWith(ROLES.marker.updated)
  committed(await main('update', { name: probe, document: doc(probe, updated) }, VIA.native), probe, 'main update')
  assert.equal(valueOf(await main('reload'), 'main reload').ok, true)
  assert.deepEqual(valueOf(await main('read', { name: probe }), 'main read'), { ok: true, name: probe, description: SAMPLE.description, body: updated })
  await assertTaskSees(W.A, probe, updated, VIA.definition)
  committed(await main('remove', { name: probe }), probe, 'main remove')
  assert.ok(!Object.keys(await tree(W.root)).includes(probe), 'the skill directory is still there')
  const listed = valueOf(await call(W.A, 'list', {}), 'A list')
  assert.ok(!listed.skills.some((s) => s.name === probe), 'A still lists it')
  assert.deepEqual(valueOf(await call(W.A, 'read', { name: probe }), 'A read'), { ok: false, code: CODE.notFound, committed: false })
})

test('K01-SYS-SCOPE [DT] A\'s definition run by B\'s Agent with B\'s own id (the guard passes) is refused not-own-scope', SYS.options, async () => {
  assert.equal(await W.h.call('hold', { key: SYS.held.taskList, sessionId: W.A.id, name: TOOL.list }), true)
  const out = await W.h.call('runHeld', { key: SYS.held.taskList, args: { [ROLES.argument]: W.B.taskId }, agentSessionId: W.B.id })
  assert.deepEqual(out, { threw: false, value: NOT_OWN_SCOPE })
})

test('K01-SYS-DISPOSE [ST] after A is released, its held read run by its disposed Agent with t_A is refused not-own-scope; B keeps reading', SYS.options, async () => {
  const { probe } = ROLES.names
  const body = bodyWith(ROLES.marker.seeded)
  committed(await main('create', { name: probe, document: doc(probe, body) }), probe, 'main create')
  assert.equal(await W.h.call('hold', { key: SYS.held.taskRead, sessionId: W.A.id, name: TOOL.read }), true)
  const released = await W.h.call('releaseTask', { sessionId: W.A.id, names: READ_NAMES })
  assert.deepEqual(released.resolved, [], 'the released Agent still resolves ' + json(released))
  const out = await W.h.call('runHeld', { key: SYS.held.taskRead, args: { name: probe, [ROLES.argument]: W.A.taskId }, agentKey: SYS.held.taskRead })
  assert.deepEqual(out, { threw: false, value: NOT_OWN_SCOPE })
  await assertTaskSees(W.B, probe, body, VIA.definition)
})
