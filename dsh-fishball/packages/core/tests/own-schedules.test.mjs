/**
 * F06 (计划只允许创建者管理 / schedules only manageable by their creator; DESIGN §41.3, §41.6 F06): Fishball's two
 * roles get four restricted wrappers over DSH's Host-wide scheduler, and DSH's stock schedule_* tools are denied in
 * both Fishball roots. Written from the task requirement and the lead's contract only (black box: core's
 * src/schedule/** and the F06 diff of src/main/index.js and src/tool-registry.js were not read).
 *
 * Requirement facts restated:
 * - own_schedule_create {title, prompt, rrule}: target ALWAYS {kind:'session', sessionId: caller}, actor = caller; answers
 *   the schedule view and records the credential (id -> {sessionId}) in core's domain fishball_core_schedules, table owners.
 * - own_schedule_list {active?, limit? 1..500 (100), offset? >=0 (0)}: only ids the caller holds a credential for AND whose
 *   native target is still the caller; total counts only those; native order; invalid page -> returned {code:'invalid_rule'}.
 * - own_schedule_view {id}; own_schedule_edit {id, action, title?, prompt?, rrule?, active?, expectedUpdatedAt?}: update
 *   needs one field, delete none (else returned {code:'invalid_selector'}); a stale expectedUpdatedAt -> {id, code:
 *   'schedule_conflict'} and nothing changes; delete -> {id, deleted: true}, then the id is refused and unlisted.
 * - A view is the native record without involvedSessionIds, createdAt, executionActive, deliveryFloorEndsAt, plus
 *   scheduledAtLocal. Native input errors are RETURNED {code, message} with the native ScheduleInputError code.
 * - Refusals are THROWN HarnessErrors (on ctx.tools.execute: error.info.code): 'schedule-argument-refused' (any undeclared
 *   key: target, sessionId, actorSessionId, create, agentPreset, operator; main does not declare taskId),
 *   'schedule-not-owned' (no credential: unknown, another session's, seeded through ctx.schedule, deleted, retargeted;
 *   one code and one message for all), 'schedule-no-caller' (no exec.agent), 'schedule-unavailable' (no schedule service).
 * - main: the manager Agent's own scope only (core's main role setup). task (contract change 2026-12-18, after S03): no
 *   preset row, no ./task-schedules export, no fishballInstance.taskSchedules member; core registers the four through its
 *   S03 task role setup (registerTaskSetup), each through the S02 guard (task-id-required / task-not-owned before any
 *   schedule read or write). So exactly a Session made by fishballInstance.taskSessions.create({taskId, brief}) (S04;
 *   board producer only) gets them; a plain fishball-task preset Session or an ordinary one does not; handle.dispose()
 *   (releaseTask) removes them.
 * - Both Fishball roots deny schedule_create/list/view/edit by exact name (inherited, Agent-local, late) and retract their
 *   'tool:schedule' guidance; an ordinary preset keeps them. ui-schedule stays disabled.
 *
 * Level: a booted DSH with core (support/core-world.mjs) and DSH's REAL schedule service and tool registry. Sessions:
 * M = the Fishball manager; A, B, C = task Sessions made the S03 way (taskSessions.create from a loader row named
 * fishball-taskboard, task ids t_A, t_B, t_C); the S02 world's preset port binds t_A -> A and t_B -> B only, so C has the
 * tools but no binding (S04: create binds every new task through the port held at that moment, so the world creates
 * A, B, C under an empty preset port and then registers the preset port with A and B only, the bindings this file
 * names: a board that holds no binding for C) (the real fishball-taskboard stays off, as in task-tools.test.mjs); U = a plain fishball-task preset
 * Session that never went through task role setup; O = an ordinary control preset (DSH's native registry). DSH's stock schedule tools are inserted as a HOST row, so every scope inherits them.
 * Oracles: the native record (ctx.schedule view/catalog, read unrecorded), core's owners table, the live session ids, and
 * an observing spy on ctx.schedule that records which calls core's own source made (it never changes a result).
 * Out of scope (F06 contract §5): delivery at the due time, archive retention, the Fishball wake queue.
 *
 * Case table (EP = equivalence partition, BVA = boundary value, DT = decision table, ST = state transition):
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | F06-DECL | EP | one plain turn of M, A, C, U, O | M: 4 own tools, no taskId; A/C: same + taskId required; U and O: none; schedule_* only on O |
 * | F06-1 | ST | M and A: create, list, view, update title+prompt (current revision), rrule, pause, resume, stale revision, invalid_selector, delete | each answer equals the native record's view; conflict/selector change nothing; after delete: native not found, own view refused not-owned, unlisted |
 * | F06-1 paths | EP | create/delete by model step, view/list/pause by ctx.tools.execute | not errors; native catalog moves exactly as asked |
 * | F06-1 list | BVA/EP | limit 1, 100 (default), 500; offset 0..count+1; active true/false/absent; limit 0, 501, -1; offset -1; non-integers 1.5, 0.5 | the contract list from the native order / returned invalid_rule, nothing changed / an error from DSH's argument validation, nothing changed |
 * | F06-1 input | EP/BVA | blank/empty/121-char title, empty prompt, bad/past/SECONDLY/unknown-zone/empty rrule; 1- and 120-char titles | returned {code (= native's), message}, nothing created / created |
 * | F06-2 | DT | B (and M, A crosswise) with another's id: list, view, 6 edit forms x with/without expectedUpdatedAt, on 3 paths | list without item or count; every call schedule-not-owned; target record deep-equal (updatedAt incl.); no core write |
 * | F06-3 | EP/ST | ctx.schedule.create targeting A (actor none, actor A; M likewise); A's own retargeted to B natively, then back | invisible and unmanageable; retargeted: refused for A and B, visible again after the way back; A's own still fully managed |
 * | F06-3 msg | EP | not-owned refusals: unknown id, B on A's, seeded, deleted, retargeted | one code and one message |
 * | F06-4 args | DT | M and A, create/edit/list/view with target new/new_once/this_session/{kind}/other session, sessionId, actorSessionId, create, agentPreset, operator (M also taskId) | schedule-argument-refused; catalog, owners, live sessions unchanged; core made no schedule call |
 * | F06-4 stock | DT | schedule_* by M, A, B, C, U (host-inherited, then Agent-local, then after a turn) on 3 paths; O control | never declared, resolved or executed in Fishball scopes; O runs them; guidance retracted in Fishball scopes only |
 * | F06-S02 | EP/BVA | every task tool: taskId absent, '', ' ', B's from A, A's from B, A's or its own set-up id from unbound C | task-id-required / task-not-owned; no schedule call by core; nothing changed; control: A's own id works |
 * | F06-CALLER | EP | the main definitions executed without exec.agent | schedule-no-caller, nothing changed |
 * | F06-ROLE | ST/DT | taskSessions.create D (t_D) -> unbound call -> bound -> create/view/delete -> handle.dispose(); plain preset U; M | no taskSchedules member; D: 4 tools with taskId, task-not-owned until bound, then works; after dispose neither resolved nor executable (disposed Agent and a re-resolved Session); U lacks them; M has them without taskId |
 * | F06-UNAVAIL | EP | a DSH with the schedule row off | M and A (bound) refused schedule-unavailable; A without taskId still task-id-required |
 * | F06-PATCH | EP | core's manifest and patch | no ./task-schedules export; neither Fishball preset carries a task-schedules row; ui-schedule disabled; no stock tool row |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { bootCore } from './support/core-world.mjs'
import { coreManifest, corePatchRows, insertedRows } from './support/core-static.mjs'
import { OWN } from './own-schedules/names.mjs'
import { TOOL_WORLD } from './task-tools/names.mjs'

const T = OWN.tools
const VIA = OWN.via
const F = Object.freeze({
  extension: path.join(import.meta.dirname, 'own-schedules', 'world.mjs'),
  taskPreset: 'fishball-task', ordinaryPreset: 'fbtest-f06-ordinary',
  presetModule: '@deepseek-ai/dsh-agent-preset', ordinaryRegistry: '@deepseek-ai/dsh-tool-registry-native',
  taskId: Object.freeze({ A: 't_A', B: 't_B', C: 't_C', D: 't_D' }),
  argument: 'taskId',
  code: Object.freeze({
    argument: 'schedule-argument-refused', notOwned: 'schedule-not-owned', noCaller: 'schedule-no-caller', unavailable: 'schedule-unavailable',
    required: 'task-id-required', taskNotOwned: 'task-not-owned', conflict: 'schedule_conflict', selector: 'invalid_selector', rule: 'invalid_rule',
    notFound: 'schedule_not_found',
  }),
  /** Native ScheduleInputError codes (dsh-schedule ScheduleInputErrorCode). */
  inputCodes: Object.freeze(['invalid_prompt', 'invalid_selector', 'invalid_rule', 'invalid_time_zone', 'not_future', 'time_out_of_range', 'frequency_too_high', 'subagent_session']),
  rrule: Object.freeze({
    first: 'DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY;COUNT=3',
    second: 'DTSTART:20990301T100000Z\nRRULE:FREQ=WEEKLY;COUNT=2',
    third: 'DTSTART:20990601T080000Z\nRRULE:FREQ=DAILY;COUNT=2',
  }),
  /** The first occurrence of rrule.second (its DTSTART, UTC). */
  secondAt: '2099-03-01T10:00:00.000Z',
  stale: '2000-01-01T00:00:00.000Z',
  status: Object.freeze({ active: 'active', paused: 'paused' }),
  list: Object.freeze({ limit: 100, offset: 0, max: 500 }),
  titleMax: 120,
  missingId: 'schedule-f06-never-created',
  update: 'update', remove: 'delete', sessionKind: 'session',
  taskboardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  scheduleRow: 'schedule',
  patch: Object.freeze({
    taskPreset: 'preset-fishball-task', mainPreset: 'preset-fishball', uiSchedule: 'ui-schedule', exportKey: './task-schedules',
    row: Object.freeze({ id: 'task-schedules', name: 'fishball-core/task-schedules' }),
  }),
  /** Declared parameters of each tool (main); the task role adds the guard's required taskId. */
  params: Object.freeze({
    [OWN.tools.create]: Object.freeze({ props: ['title', 'prompt', 'rrule'], required: ['title', 'prompt', 'rrule'] }),
    [OWN.tools.list]: Object.freeze({ props: ['active', 'limit', 'offset'], required: [] }),
    [OWN.tools.view]: Object.freeze({ props: ['id'], required: ['id'] }),
    [OWN.tools.edit]: Object.freeze({ props: ['id', 'action', 'title', 'prompt', 'rrule', 'active', 'expectedUpdatedAt'], required: ['id', 'action'] }),
  }),
})
const OPTIONS = Object.freeze({ timeout: 300_000 })
const OWN_TOOLS = Object.freeze(Object.values(T))
const json = (value) => JSON.stringify(value)
const sorted = (list) => [...list].sort()
const retraction = (section) => 'The earlier instructions from ' + section + ' no longer apply.'
/** A fixture preset over one registry root (the stock schedule tools reach it from the host row). */
const preset = (id, registry) => ({ id: 'preset-' + id, name: F.presetModule, config: { id, plugins: [{ id: 'registry', name: registry }] } })
const OVERLAY = Object.freeze([F.taskboardOff, { insert: [{ id: OWN.hostNativeRow, name: OWN.nativeModule }, preset(F.ordinaryPreset, F.ordinaryRegistry)] }])

// ------------------------------------------------------------------------------------------- world

const W = { owned: new Map() }
before(async () => {
  W.h = await bootCore(undefined, { extension: F.extension, overlay: OVERLAY })
  W.surface = await W.h.call('surfaceF06')
  assert.equal(W.surface.schedule, true, 'harness: DSH schedule service is present')
  assert.deepEqual(await W.h.call('spyInstall'), { present: true }, 'harness: spy on ctx.schedule')
  const create = async (agentPreset) => (await W.h.call('create', { agentPreset })).sessionId
  const ids = { M: (await W.h.call('ensure')).id }
  // S04: create needs a port to bind through; the preset bindings (A and B only) replace this one below.
  assert.deepEqual(await portBind({}), { ok: true }, 'harness: an empty preset port before the task creates')
  for (const label of ['A', 'B', 'C']) ids[label] = await createTask(W.h, F.taskId[label])
  Object.assign(ids, { U: await create(F.taskPreset), O: await create(F.ordinaryPreset) })
  W.role = Object.freeze({
    M: Object.freeze({ id: ids.M, label: 'M' }),
    A: Object.freeze({ id: ids.A, label: 'A', taskId: F.taskId.A }),
    B: Object.freeze({ id: ids.B, label: 'B', taskId: F.taskId.B }),
    C: Object.freeze({ id: ids.C, label: 'C', taskId: F.taskId.C }),
    U: Object.freeze({ id: ids.U, label: 'U' }),
    O: Object.freeze({ id: ids.O, label: 'O' }),
  })
  for (const [label, presetId] of [['A', F.taskPreset], ['B', F.taskPreset], ['C', F.taskPreset], ['U', F.taskPreset], ['O', F.ordinaryPreset]]) {
    assert.equal((await W.h.call('presets', { sessionId: ids[label] })).preset, presetId, 'harness: ' + label + ' runs ' + presetId)
  }
  if (W.surface.port === 'function') assert.deepEqual(await portBind(defaultBindings()), { ok: true }, 'harness: the preset port binds A and B')
  // The spy must see a call made through an Agent scope, or "core made no call" would prove nothing.
  const seen = await W.h.call('spySelfCheck', { sessionId: ids.A })
  assert.ok(seen.some((c) => c.method === 'catalog'), 'harness: the spy records calls through an Agent scope: ' + json(seen))
})
after(() => W.h?.stop())

/** A task Session made the S03 way in world h; answers its id (harness checks: DSH holds and resolves that very Agent). */
async function createTask(h, taskId) {
  const out = await h.call('createTask', { taskId })
  assert.deepEqual({ live: out.live, sameAgent: out.sameAgent }, { live: true, sameAgent: true }, 'harness: task ' + taskId + ': ' + json(out))
  return out.sessionId
}

const defaultBindings = () => ({ [F.taskId.A]: W.role.A.id, [F.taskId.B]: W.role.B.id })
async function portBind(bindings) {
  await W.h.call('portWithdraw')
  return W.h.call('portRegister', { kind: TOOL_WORLD.port.full, bindings })
}

const ownedOf = (caller) => W.owned.get(caller.id) ?? W.owned.set(caller.id, new Set()).get(caller.id)
/** The caller's arguments: a task caller adds its own bound taskId (an explicit args.taskId wins). */
const argsFor = (caller, args) => (caller.taskId === undefined ? args : { [F.argument]: caller.taskId, ...args })
/** One call with exactly these arguments. */
const run = (sessionId, name, args, via = VIA.definition, exec) => W.h.call('ownCall', { sessionId, name, args, via, ...(exec ? { exec } : {}) })
/** One call as the caller's role makes it (taskId filled in for a task). */
const call = (caller, name, args, via) => run(caller.id, name, argsFor(caller, args), via)
const snapshot = () => W.h.call('snapshot')
const nativeView = (id) => W.h.call('nativeView', { id })

/** An answered (not refused) call: its value. */
function valueOf(out, where) {
  const at = where + ' [' + out.via + ']: ' + json(out)
  if (out.via === VIA.definition) {
    assert.equal(out.resolved, true, at + ': DSH resolves the tool')
    assert.equal(out.threw, false, at)
    return out.value
  }
  if (out.via === VIA.step) assert.equal(out.declared, true, at + ': declared to the model')
  assert.equal(out.isError, false, at)
  return out.value
}

/** A thrown refusal with 'code'; answers its message (definition path). */
function assertRefused(out, code, where) {
  const at = where + ' [' + out.via + ']: ' + json(out)
  if (out.via === VIA.definition) {
    assert.equal(out.resolved, true, at + ': DSH resolves the tool')
    assert.equal(out.threw, true, at + ': refused by a throw')
    assert.equal(out.code, code, at)
    return out.message
  }
  assert.equal(out.isError, true, at)
  assert.equal(out.info?.code, code, at + ': error.info.code')
  return out.message ?? null
}

/** A tool the scope must neither declare, resolve nor execute. */
function assertAbsent(out, where) {
  const at = where + ' [' + out.via + ']: ' + json(out)
  if (out.via === VIA.definition) return assert.equal(out.resolved, false, at + ': DSH resolves no definition')
  if (out.via === VIA.step) assert.equal(out.declared, false, at + ': not declared')
  assert.equal(out.isError, true, at + ': not executable')
}

/** A returned native-style error: exactly {code, message}. */
function assertReturnedError(value, code, where) {
  assert.deepEqual(sorted(Object.keys(value ?? {})), ['code', 'message'], where + ': ' + json(value))
  assert.equal(value.code, code, where)
  assert.equal(typeof value.message, 'string', where)
}

const CALLS = Object.freeze({ none: 'none', writes: 'writes', any: 'any' })
/**
 * Runs fn and checks that the native catalog, core's owners table and the live sessions are deep-equal before and
 * after, and that core's own source called ctx.schedule not at all (none) or never to write (writes).
 */
async function unchanged(label, fn, calls = CALLS.none) {
  const before = await snapshot()
  const mark = await W.h.call('spyMark')
  const result = await fn()
  assert.deepEqual(await snapshot(), before, label + ': native catalog, core owners table and live sessions unchanged')
  const core = (await W.h.call('spySince', { mark })).filter((c) => c.fromCore)
  if (calls === CALLS.none) assert.deepEqual(core, [], label + ': core made no ctx.schedule call')
  if (calls === CALLS.writes) assert.deepEqual(core.filter((c) => OWN.writes.includes(c.method)), [], label + ': core wrote nothing to ctx.schedule')
  return result
}

/** The view the contract says a tool answers for id, computed from the native record now. */
async function agrees(value, id, where) {
  assert.deepEqual(value, await W.h.call('expectedView', { id }), where + ': the answer is the native record as a view')
}
/** The list the contract says the caller gets for these page arguments. */
const expectedList = (caller, { active, limit = F.list.limit, offset = F.list.offset } = {}) =>
  W.h.call('expectedList', { sessionId: caller.id, owned: [...ownedOf(caller)], active, limit, offset })

/** Creates one schedule through the caller's own tool; answers {id, value}. */
async function createOwn(caller, label, { rrule = F.rrule.first, via } = {}) {
  const value = valueOf(await call(caller, T.create, { title: 'F06 ' + label, prompt: 'F06 prompt ' + label, rrule }, via), caller.label + ' creates ' + label)
  assert.equal(typeof value?.id, 'string', caller.label + ' create answers the id: ' + json(value))
  ownedOf(caller).add(value.id)
  return { id: value.id, value }
}

/** Deletes one of the caller's schedules through its own tool. */
async function deleteOwn(caller, id) {
  assert.deepEqual(valueOf(await call(caller, T.edit, { id, action: F.remove }), caller.label + ' deletes ' + id), { id, deleted: true })
  ownedOf(caller).delete(id)
}

/** Every edit form on id: content, timing, pause, resume, delete; each without and with the CURRENT revision. */
const editForms = (id, updatedAt) => [
  { id, action: F.update, title: 'F06 takeover' }, { id, action: F.update, prompt: 'F06 takeover' },
  { id, action: F.update, rrule: F.rrule.third }, { id, action: F.update, active: false },
  { id, action: F.update, active: true }, { id, action: F.remove },
].flatMap((args) => [args, { ...args, expectedUpdatedAt: updatedAt }])

/**
 * caller views and edits id in every form on the definition path (view and delete also on the native path):
 * each is refused schedule-not-owned, the record is deep-equal (updatedAt included) and core writes nothing.
 * Answers the definition-path messages.
 */
async function refusedEverywhere(caller, id, label) {
  const before = await nativeView(id)
  const messages = []
  await unchanged(label, async () => {
    const rows = [[T.view, { id }], ...editForms(id, before.updatedAt).map((args) => [T.edit, args])]
    for (const [name, args] of rows) messages.push(assertRefused(await call(caller, name, args), F.code.notOwned, label + ' ' + name + ' ' + json(args)))
    for (const [name, args] of [[T.view, { id }], [T.edit, { id, action: F.remove }]]) assertRefused(await call(caller, name, args, VIA.native), F.code.notOwned, label + ' ' + name)
  }, CALLS.writes)
  assert.deepEqual(await nativeView(id), before, label + ': the native record is unchanged')
  return messages
}

/** The caller's list (default page) holds none of ids and equals the contract list. */
async function assertNotListed(caller, ids, label) {
  for (const page of [{}, { active: true }, { active: false }, { limit: F.list.max }]) {
    const listed = valueOf(await call(caller, T.list, page), label + ' list ' + json(page))
    assert.deepEqual(listed.items.filter((item) => ids.includes(item.id)), [], label + ': ' + json(page) + ' lists the foreign id')
    assert.deepEqual(listed, await expectedList(caller, page), label + ': ' + json(page) + ' total counts only own schedules')
  }
}

// ------------------------------------------------------------------------------------- declarations

/** The declared parameters of one tool as {props, required} (sorted). */
const shapeOf = (parameters) => ({ props: sorted(Object.keys(parameters?.properties ?? {})), required: sorted(parameters?.required ?? []) })
const expectedShape = (name, task) => {
  const { props, required } = F.params[name]
  return task ? { props: sorted([...props, F.argument]), required: sorted([...required, F.argument]) } : { props: sorted(props), required: sorted(required) }
}

test('F06-DECL M and set-up tasks A (bound) and C (unbound) declare the four own tools (task: + required taskId, no target anywhere); plain preset U and ordinary O none; stock schedule_* only in O', OPTIONS, async () => {
  assert.equal(W.surface.taskSessions, 'function', 'harness: fishballInstance.taskSessions.create (S03): ' + json(W.surface))
  for (const role of [W.role.M, W.role.A, W.role.C, W.role.U, W.role.O]) {
    const { declared, resolved, listed, refused } = await W.h.call('schedDeclared', { sessionId: role.id, bound: role !== W.role.C })
    if (role === W.role.C) assert.equal(refused, 'task-admission-refused', 'an unbound task Session takes no input (L00)')
    const names = declared.map((d) => d.name)
    const where = role.label + ' declares ' + json(names)
    if (role === W.role.O) {
      assert.deepEqual(sorted(names), sorted(OWN.native), where + ': control keeps the stock tools and gets no own tool')
      assert.deepEqual(sorted(resolved), sorted(OWN.native), role.label + ' resolves')
      continue
    }
    if (role === W.role.U) {
      assert.deepEqual(names, [], where + ': no task role setup, so no own tool; the task root still denies the stock tools')
      assert.deepEqual(resolved, [], role.label + ' resolves none: ' + json(resolved))
      continue
    }
    assert.deepEqual(sorted(names), sorted(OWN_TOOLS), where + ': each own tool once, no stock tool')
    assert.deepEqual(sorted(resolved), sorted(OWN_TOOLS), role.label + ': DSH resolves no stock tool: ' + json(resolved))
    assert.deepEqual(sorted(listed), sorted(OWN_TOOLS), role.label + ': the registry lists no stock tool')
    const task = role !== W.role.M
    for (const { name, parameters } of declared) {
      assert.deepEqual(shapeOf(parameters), expectedShape(name, task), role.label + ' ' + name + ' parameters: ' + json(parameters))
      if (task) assert.equal(parameters.properties[F.argument].type, 'string', role.label + ' ' + name + ': taskId is a string')
    }
  }
})

// --------------------------------------------------------------------------------- F06-1 lifecycle

/** F06-1 for one caller: every step's answer agrees with the native record; after delete nothing is found. */
async function lifecycle(caller) {
  const L = caller.label
  const mark = await W.h.call('spyMark')
  const { id, value: created } = await createOwn(caller, 'F06-1 ' + L)
  assert.ok((await W.h.call('spySince', { mark })).some((c) => c.method === 'create' && c.fromCore), L + ': core created through DSH ctx.schedule')
  assert.deepEqual(created.target, { kind: F.sessionKind, sessionId: caller.id }, L + ': the target is the calling session')
  assert.equal(created.status, F.status.active, L)
  await agrees(created, id, L + ' create')
  assert.ok((await nativeView(id)).involvedSessionIds.includes(caller.id), L + ': the native record involves the caller')
  assert.deepEqual((await W.h.call('owners'))?.[id], { sessionId: caller.id }, L + ': core recorded the credential')

  const listed = valueOf(await call(caller, T.list, {}), L + ' list')
  assert.ok(listed.items.some((item) => item.id === id), L + ': listed')
  assert.deepEqual(listed, await expectedList(caller), L + ': the list')
  await agrees(valueOf(await call(caller, T.view, { id }), L + ' view'), id, L + ' view')

  const content = { title: 'F06-1 ' + L + ' renamed', prompt: 'F06-1 ' + L + ' new prompt' }
  const updated = valueOf(await call(caller, T.edit, { id, action: F.update, ...content, expectedUpdatedAt: (await nativeView(id)).updatedAt }), L + ' update content')
  await agrees(updated, id, L + ' update content')
  const native = await nativeView(id)
  assert.deepEqual({ title: native.title, prompt: native.prompt }, content, L + ': the native content changed')

  await agrees(valueOf(await call(caller, T.edit, { id, action: F.update, rrule: F.rrule.second }), L + ' update rrule'), id, L + ' update rrule')
  assert.equal((await nativeView(id)).scheduledAt, F.secondAt, L + ': the new rrule recomputed the occurrence')

  for (const [active, status] of [[false, F.status.paused], [true, F.status.active]]) {
    const changed = valueOf(await call(caller, T.edit, { id, action: F.update, active }), L + ' active ' + active)
    await agrees(changed, id, L + ' active ' + active)
    assert.equal((await nativeView(id)).status, status, L + ': native status after active ' + active)
    for (const page of [{ active: true }, { active: false }]) assert.deepEqual(valueOf(await call(caller, T.list, page), L + ' list'), await expectedList(caller, page), L + ' ' + json(page) + ' after active ' + active)
  }

  await unchanged(L + ' stale revision', async () => {
    for (const args of [{ id, action: F.update, title: 'F06 stale', expectedUpdatedAt: F.stale }, { id, action: F.remove, expectedUpdatedAt: F.stale }]) {
      assert.deepEqual(valueOf(await call(caller, T.edit, args), L + ' ' + json(args)), { id, code: F.code.conflict })
    }
  }, CALLS.any)
  await unchanged(L + ' invalid selector', async () => {
    for (const args of [{ id, action: F.update }, { id, action: F.update, expectedUpdatedAt: (await nativeView(id)).updatedAt }, { id, action: F.remove, title: 'F06 x' }, { id, action: F.remove, active: false }]) {
      assertReturnedError(valueOf(await call(caller, T.edit, args), L + ' ' + json(args)), F.code.selector, L + ' ' + json(args))
    }
  }, CALLS.any)

  assert.deepEqual(valueOf(await call(caller, T.edit, { id, action: F.remove, expectedUpdatedAt: (await nativeView(id)).updatedAt }), L + ' delete'), { id, deleted: true })
  ownedOf(caller).delete(id)
  assert.deepEqual(await nativeView(id), { id, code: F.code.notFound }, L + ': the native record is gone')
  await unchanged(L + ' after delete', async () => {
    assertRefused(await call(caller, T.view, { id }), F.code.notOwned, L + ' view deleted')
    assertRefused(await call(caller, T.edit, { id, action: F.update, title: 'F06 again' }), F.code.notOwned, L + ' update deleted')
    assertRefused(await call(caller, T.edit, { id, action: F.remove }), F.code.notOwned, L + ' delete deleted')
  }, CALLS.writes)
  await assertNotListed(caller, [id], L + ' after delete')
}

test('F06-1 ST main M and task A: create, list, view, update content (current revision), rrule, pause, resume, stale revision, invalid selector, delete', OPTIONS, async () => {
  for (const caller of [W.role.M, W.role.A]) await lifecycle(caller)
})

test("F06-1 paths: create and delete by a model step, view, list and pause by DSH's ctx.tools.execute, for M and A", OPTIONS, async () => {
  for (const caller of [W.role.M, W.role.A]) {
    const L = caller.label
    const before = new Set((await snapshot()).catalog.map((e) => e.id))
    valueOf(await call(caller, T.create, { title: 'F06 step ' + L, prompt: 'F06 step prompt', rrule: F.rrule.first }, VIA.step), L + ' step create')
    const added = (await snapshot()).catalog.filter((e) => !before.has(e.id))
    assert.equal(added.length, 1, L + ': one new native record: ' + json(added))
    const [{ id, target }] = added
    assert.deepEqual(target, { kind: F.sessionKind, sessionId: caller.id }, L + ': step create targets the caller')
    ownedOf(caller).add(id)
    const viewed = await call(caller, T.view, { id }, VIA.native)
    valueOf(viewed, L + ' native view')
    assert.ok(viewed.text.includes(id), L + ': the view names the id: ' + viewed.text)
    const listed = await call(caller, T.list, {}, VIA.native)
    valueOf(listed, L + ' native list')
    assert.ok(listed.text.includes(id), L + ': the list names the id')
    valueOf(await call(caller, T.edit, { id, action: F.update, active: false }, VIA.native), L + ' native pause')
    assert.equal((await nativeView(id)).status, F.status.paused, L + ': paused natively')
    valueOf(await call(caller, T.edit, { id, action: F.remove }, VIA.step), L + ' step delete')
    ownedOf(caller).delete(id)
    assert.deepEqual(await nativeView(id), { id, code: F.code.notFound }, L + ': deleted natively')
  }
})

// ------------------------------------------------------------------------------- F06-1 list (BVA)

test('F06-1 BVA list: limit 1/100/500, offsets 0..count+1, active true/false/absent answer the contract list; limit 0/501/-1 and offset -1 return invalid_rule; non-integers are DSH argument errors', OPTIONS, async () => {
  for (const caller of [W.role.M, W.role.A]) {
    const L = caller.label
    const made = []
    for (const label of ['list-1', 'list-2', 'list-3']) made.push((await createOwn(caller, label + ' ' + L)).id)
    valueOf(await call(caller, T.edit, { id: made[1], action: F.update, active: false }), L + ' pause one')
    const count = (await expectedList(caller)).total
    assert.ok(count >= made.length, L + ': harness count ' + count)
    const pages = [
      {}, { limit: 1 }, { limit: F.list.limit }, { limit: F.list.max }, { offset: 0 }, { limit: 1, offset: 1 }, { limit: 1, offset: count - 1 },
      { offset: count }, { offset: count + 1 }, { active: true }, { active: false }, { active: false, limit: 1 }, { active: true, offset: 1 },
    ]
    for (const page of pages) assert.deepEqual(valueOf(await call(caller, T.list, page), L + ' list ' + json(page)), await expectedList(caller, page), L + ' list ' + json(page))
    await unchanged(L + ' invalid pages', async () => {
      for (const page of [{ limit: 0 }, { limit: F.list.max + 1 }, { limit: -1 }, { offset: -1 }]) {
        assertReturnedError(valueOf(await call(caller, T.list, page), L + ' list ' + json(page)), F.code.rule, L + ' list ' + json(page))
      }
      // Not an integer at all: DSH's own argument validation rejects it before the tool (a type error, not a page value).
      for (const page of [{ limit: 1.5 }, { offset: 0.5 }]) {
        for (const via of [VIA.definition, VIA.native]) {
          const out = await call(caller, T.list, page, via)
          assert.equal(via === VIA.definition ? out.threw : out.isError, true, L + ' list ' + json(page) + ' [' + via + ']: ' + json(out))
        }
      }
    }, CALLS.any)
    for (const id of made) await deleteOwn(caller, id)
  }
})

// ---------------------------------------------------------------------------- F06-1 native inputs

const INVALID_INPUT = Object.freeze([
  { label: 'empty title', title: '' }, { label: 'blank title', title: '   ' }, { label: 'title one over the limit', title: 'x'.repeat(F.titleMax + 1) },
  { label: 'empty prompt', prompt: '' }, { label: 'blank prompt', prompt: ' \n ' },
  { label: 'not an rrule', rrule: 'every day at nine' }, { label: 'empty rrule', rrule: '' },
  { label: 'only past occurrences', rrule: 'DTSTART:20000101T090000Z\nRRULE:FREQ=DAILY;COUNT=1' },
  { label: 'SECONDLY', rrule: 'DTSTART:20990101T090000Z\nRRULE:FREQ=SECONDLY;COUNT=5' },
  { label: 'unknown time zone', rrule: 'DTSTART;TZID=Mars/Olympus_Mons:20990101T090000\nRRULE:FREQ=DAILY;COUNT=1' },
])

test('F06-1 EP/BVA native input errors are returned with the native code (nothing created); titles of 1 and 120 characters are accepted', OPTIONS, async () => {
  for (const caller of [W.role.M, W.role.A]) {
    for (const row of INVALID_INPUT) {
      const input = { title: row.title ?? 'F06 input', prompt: row.prompt ?? 'F06 input prompt', rrule: row.rrule ?? F.rrule.first }
      const where = caller.label + ' ' + row.label
      // Oracle: DSH's own create with the same input and the target the wrapper must use.
      const oracle = await W.h.call('nativeCreate', {
        request: { title: input.title, prompt: input.prompt, timing: { kind: 'rrule', rrule: input.rrule }, target: { kind: F.sessionKind, sessionId: caller.id } },
        actor: caller.id,
      })
      assert.equal(oracle.value, undefined, where + ': harness: DSH must refuse this input: ' + json(oracle))
      assert.ok(F.inputCodes.includes(oracle.error?.code), where + ': harness: a native input code: ' + json(oracle.error))
      await unchanged(where, async () => {
        assertReturnedError(valueOf(await call(caller, T.create, input), where), oracle.error.code, where)
      }, CALLS.any)
    }
    for (const length of [1, F.titleMax]) {
      const title = 'y'.repeat(length)
      const value = valueOf(await call(caller, T.create, { title, prompt: 'F06 boundary', rrule: F.rrule.first }), caller.label + ' title of ' + length)
      ownedOf(caller).add(value.id)
      assert.equal(value.title, title, caller.label + ': title of ' + length + ' kept')
      await agrees(value, value.id, caller.label + ' title of ' + length)
      await deleteOwn(caller, value.id)
    }
  }
})

// ------------------------------------------------------------------------------------- F06-2 cross

test("F06-2 DT B holds A's id: no item or count in B's list; view and every edit form (with and without the current expectedUpdatedAt, two paths) refused not-owned; A's record deep-equal; crosswise M/A likewise", OPTIONS, async () => {
  const { A, B, M } = W.role
  const a = (await createOwn(A, 'F06-2 A')).id
  const b = (await createOwn(B, 'F06-2 B')).id
  const m = (await createOwn(M, 'F06-2 M')).id
  const aBefore = await nativeView(a)

  await assertNotListed(B, [a, m], 'B')
  assert.equal(valueOf(await call(B, T.list, {}), 'B list').total, ownedOf(B).size, 'B counts only its own schedules')
  await refusedEverywhere(B, a, "B on A's")
  // A model step: B is told only that it is not its schedule.
  assertRefused(await call(B, T.view, { id: a }, VIA.step), F.code.notOwned, "B step view of A's")
  for (const [caller, id, label] of [[M, a, "M on A's"], [A, m, "A on M's"], [A, b, "A on B's"], [B, m, "B on M's"]]) await refusedEverywhere(caller, id, label)
  await assertNotListed(A, [b, m], 'A')
  await assertNotListed(M, [a, b], 'M')

  assert.deepEqual(await nativeView(a), aBefore, "A's record deep-equal after every foreign attempt (updatedAt included)")
  await agrees(valueOf(await call(A, T.view, { id: a }), 'A view own'), a, 'A still reads its own')
  for (const [caller, id] of [[A, a], [B, b], [M, m]]) await deleteOwn(caller, id)
})

// ----------------------------------------------------------------------------------- F06-3 seeded

const seed = async (target, actor, label) => {
  const request = { title: 'F06-3 seeded ' + label, prompt: 'F06-3 seeded', timing: { kind: 'rrule', rrule: F.rrule.first }, target: { kind: F.sessionKind, sessionId: target.id } }
  const out = await W.h.call('nativeCreate', { request, ...(actor ? { actor: actor.id } : {}) })
  assert.equal(typeof out.value?.id, 'string', 'harness: seed ' + label + ': ' + json(out))
  return out.value.id
}
const retarget = async (id, to) => {
  const out = await W.h.call('nativeEdit', { request: { id, action: F.update, patch: { target: { kind: F.sessionKind, sessionId: to.id } } } })
  assert.deepEqual(out.value?.target, { kind: F.sessionKind, sessionId: to.id }, 'harness: native retarget: ' + json(out))
}

test('F06-3 EP/ST records seeded through ctx.schedule for A (actor none, actor A) or M cannot be seen or taken over; A retargeted natively to B is refused to A and B, visible again once back; A keeps full management of its own', OPTIONS, async () => {
  const { A, B, M } = W.role
  const seeds = { none: await seed(A, undefined, 'A, no actor'), actorA: await seed(A, A, 'A, actor A'), mainNone: await seed(M, undefined, 'M, no actor'), mainActor: await seed(M, M, 'M, actor M') }
  await assertNotListed(A, [seeds.none, seeds.actorA], 'A with seeds')
  await assertNotListed(M, [seeds.mainNone, seeds.mainActor], 'M with seeds')
  await refusedEverywhere(A, seeds.none, 'A on its seeded (no actor)')
  await refusedEverywhere(A, seeds.actorA, 'A on its seeded (actor A)')
  await refusedEverywhere(M, seeds.mainNone, 'M on its seeded (no actor)')
  await refusedEverywhere(M, seeds.mainActor, 'M on its seeded (actor M)')

  // A's own schedule is fully manageable beside the seeds.
  await lifecycle(A)

  // Credential held, target moved away natively: refused (to the credential holder and to the new target), then back.
  const { id } = await createOwn(A, 'F06-3 retarget')
  await retarget(id, B)
  await refusedEverywhere(A, id, 'A after the target moved to B')
  await refusedEverywhere(B, id, 'B, the new target without a credential')
  await assertNotListed(A, [id], 'A after the move')
  await assertNotListed(B, [id], 'B after the move')
  await retarget(id, A)
  await agrees(valueOf(await call(A, T.view, { id }), 'A view after the way back'), id, 'A after the way back')
  assert.ok(valueOf(await call(A, T.list, {}), 'A list after the way back').items.some((item) => item.id === id), 'listed again')
  await deleteOwn(A, id)
})

test('F06-3 EP one code and one message for every not-owned case: unknown id, a foreign id, a seeded id, a deleted id, a retargeted id', OPTIONS, async () => {
  const { A, B } = W.role
  const foreign = (await createOwn(B, 'F06-3 msg foreign')).id
  const seeded = await seed(A, A, 'msg')
  const deleted = (await createOwn(A, 'F06-3 msg deleted')).id
  await deleteOwn(A, deleted)
  const moved = (await createOwn(A, 'F06-3 msg moved')).id
  await retarget(moved, B)
  const messages = await unchanged('not-owned messages', async () => {
    const out = []
    for (const id of [F.missingId, foreign, seeded, deleted, moved]) {
      out.push(assertRefused(await call(A, T.view, { id }), F.code.notOwned, 'A view ' + id))
      out.push(assertRefused(await call(A, T.edit, { id, action: F.remove }), F.code.notOwned, 'A delete ' + id))
    }
    return out
  }, CALLS.writes)
  assert.equal(new Set(messages).size, 1, 'one message, so a refusal never tells whether the id exists: ' + json([...new Set(messages)]))
  await retarget(moved, A)
  await deleteOwn(A, moved)
  await deleteOwn(B, foreign)
})

// --------------------------------------------------------------------------------- F06-4 arguments

/** Undeclared keys that would pick a target, a creator or a session (other = another real session). */
const SMUGGLED = (other) => [
  { target: 'new' }, { target: 'new_once' }, { target: 'this_session' }, { target: { kind: 'new' } }, { target: { kind: 'new_once', create: {} } },
  { target: { kind: F.sessionKind, sessionId: other.id } }, { sessionId: other.id }, { actorSessionId: other.id },
  { create: { cwd: '/tmp' } }, { agentPreset: F.taskPreset }, { operator: other.id },
]

test('F06-4 DT main and task pass target/new/new_once/another session/sessionId/actorSessionId/create/agentPreset/operator to create, edit, list and view: schedule-argument-refused; no record, no session, no core schedule call', OPTIONS, async () => {
  for (const [caller, other] of [[W.role.M, W.role.A], [W.role.A, W.role.B]]) {
    const L = caller.label
    const { id } = await createOwn(caller, 'F06-4 ' + L)
    const valid = { title: 'F06-4 smuggled', prompt: 'F06-4', rrule: F.rrule.first }
    const extra = caller === W.role.M ? [...SMUGGLED(other), { [F.argument]: F.taskId.A }] : SMUGGLED(other)
    await unchanged(L + ' smuggled arguments', async () => {
      for (const smuggled of extra) {
        const rows = [
          [T.create, { ...valid, ...smuggled }], [T.edit, { id, action: F.update, title: 'F06-4 x', ...smuggled }], [T.edit, { id, action: F.update, ...smuggled }],
          [T.edit, { id, action: F.remove, ...smuggled }], [T.list, { ...smuggled }], [T.view, { id, ...smuggled }],
        ]
        for (const [name, args] of rows) assertRefused(await call(caller, name, args), F.code.argument, L + ' ' + name + ' ' + json(args))
        assertRefused(await call(caller, T.create, { ...valid, ...smuggled }, VIA.native), F.code.argument, L + ' native create ' + json(smuggled))
      }
      for (const smuggled of [{ target: 'new' }, { sessionId: other.id }]) {
        assertRefused(await call(caller, T.create, { ...valid, ...smuggled }, VIA.step), F.code.argument, L + ' step create ' + json(smuggled))
        assertRefused(await call(caller, T.edit, { id, action: F.update, ...smuggled }, VIA.step), F.code.argument, L + ' step edit ' + json(smuggled))
      }
    })
    await agrees(valueOf(await call(caller, T.view, { id }), L + ' view after'), id, L + ': its own schedule is intact')
    await deleteOwn(caller, id)
  }
})

// ------------------------------------------------------------------------------ F06-4 stock tools

/** Plausible arguments for each stock tool (id = an existing schedule, other = another real session). */
const stockArgs = (id) => ({
  schedule_create: { title: 'F06-4 stock', prompt: 'F06-4 stock', rrule: F.rrule.first, target: 'new' },
  schedule_list: {}, schedule_view: { id }, schedule_edit: { id, action: F.remove },
})

/** Every stock tool by every Fishball role on every path: absent, nothing changes. */
async function stockDenied(id, label) {
  const args = stockArgs(id)
  await unchanged(label, async () => {
    for (const role of [W.role.M, W.role.A, W.role.B, W.role.C, W.role.U]) {
      for (const name of OWN.native) {
        for (const via of [VIA.definition, VIA.native]) assertAbsent(await run(role.id, name, args[name], via), label + ': ' + role.label + ' ' + name)
      }
      // Unbound C takes no input at all (L00, F06-DECL), so no model step of it exists to try.
      if (role === W.role.C) continue
      assertAbsent(await run(role.id, 'schedule_create', args.schedule_create, VIA.step), label + ': ' + role.label + ' step schedule_create')
      assertAbsent(await run(role.id, 'schedule_edit', args.schedule_edit, VIA.step), label + ': ' + role.label + ' step schedule_edit')
    }
  }, CALLS.any)
}

/** The stock guidance is not in effect: never admitted, or admitted and then retracted. */
function guidanceRetracted(system) {
  const { section, text } = OWN.guidance
  return !system.includes(text) || system.lastIndexOf(text) < system.lastIndexOf(retraction(section))
}

test('F06-4 DT stock schedule_* (host-inherited, then Agent-local in M and A, then after a turn) are never declared, resolved or run in M, A, B, C, U; their guidance is retracted there; ordinary O runs them', OPTIONS, async () => {
  const { id } = await createOwn(W.role.M, 'F06-4 stock target')
  // Control: the stock tools really are mounted and runnable where Fishball does not deny them.
  const control = await run(W.role.O.id, 'schedule_view', { id }, VIA.definition)
  assert.equal(control.resolved && !control.threw, true, 'control O runs schedule_view: ' + json(control))
  valueOf(await run(W.role.O.id, 'schedule_list', {}, VIA.native), 'control O native schedule_list')
  assert.ok(!guidanceRetracted((await W.h.call('schedDeclared', { sessionId: W.role.O.id })).system), 'control O carries the stock guidance')

  await stockDenied(id, 'host-inherited')
  const keys = []
  for (const role of [W.role.M, W.role.A]) {
    const key = crypto.randomUUID()
    keys.push(key)
    assert.equal(await W.h.call('mountNative', { sessionId: role.id, key }), true, 'harness: stock tools mounted Agent-locally in ' + role.label)
  }
  try {
    await stockDenied(id, 'Agent-local')
    for (const role of [W.role.M, W.role.A, W.role.B, W.role.C, W.role.U]) {
      const { declared, system, resolved } = await W.h.call('schedDeclared', { sessionId: role.id, bound: role !== W.role.C })
      assert.deepEqual(declared.map((d) => d.name).filter((n) => OWN.native.includes(n)), [], role.label + ' declares no stock tool')
      assert.deepEqual(resolved.filter((n) => OWN.native.includes(n)), [], role.label + ' resolves no stock tool')
      if (role !== W.role.C) assert.ok(guidanceRetracted(system), role.label + ': the stock tool:schedule guidance is not in effect')
    }
    await stockDenied(id, 'Agent-local, after a turn')
  } finally {
    for (const key of keys) await W.h.call('unmount', { key })
  }
  await agrees(valueOf(await call(W.role.M, T.view, { id }), 'M view'), id, 'M own tools unaffected')
  await deleteOwn(W.role.M, id)
})

// ------------------------------------------------------------------------------------ S02 negatives

test('F06-S02 EP/BVA every task tool: taskId absent, empty, blank, B\'s from A, A\'s from B, A\'s or its own set-up id from unbound C are refused before any schedule read or write; A\'s own id works', OPTIONS, async () => {
  const { A, B, C } = W.role
  const { id } = await createOwn(A, 'F06-S02')
  const base = {
    [T.create]: { title: 'F06-S02 create', prompt: 'F06-S02', rrule: F.rrule.first }, [T.list]: {},
    [T.view]: { id }, [T.edit]: { id, action: F.update, title: 'F06-S02 renamed' },
  }
  const without = (args) => { const copy = { ...args }; delete copy[F.argument]; return copy }
  const rows = [
    { who: A, taskId: undefined, code: F.code.required }, { who: A, taskId: '', code: F.code.required }, { who: A, taskId: ' ', code: F.code.required },
    { who: A, taskId: F.taskId.B, code: F.code.taskNotOwned }, { who: B, taskId: F.taskId.A, code: F.code.taskNotOwned },
    { who: C, taskId: F.taskId.A, code: F.code.taskNotOwned }, { who: C, taskId: F.taskId.C, code: F.code.taskNotOwned }, { who: C, taskId: undefined, code: F.code.required },
  ]
  await unchanged('S02 refusals', async () => {
    for (const name of OWN_TOOLS) {
      for (const { who, taskId, code } of rows) {
        const args = taskId === undefined ? without(base[name]) : { ...base[name], [F.argument]: taskId }
        for (const via of [VIA.definition, VIA.native]) assertRefused(await run(who.id, name, args, via), code, who.label + ' ' + name + ' taskId=' + json(taskId))
      }
    }
    assertRefused(await run(A.id, T.create, base[T.create], VIA.step), F.code.required, 'A step create without taskId')
    assertRefused(await run(B.id, T.view, { ...base[T.view], [F.argument]: F.taskId.A }, VIA.step), F.code.taskNotOwned, "B step view with A's taskId")
  })
  // Control: the same arguments with A's own id are accepted.
  await agrees(valueOf(await call(A, T.edit, base[T.edit]), 'A edit with t_A'), id, 'A edit with its own id')
  await deleteOwn(A, id)
})

// ----------------------------------------------------------------------------------- no caller

test('F06-CALLER EP the main definitions executed without exec.agent are refused schedule-no-caller; nothing changes', OPTIONS, async () => {
  const { id } = await createOwn(W.role.M, 'F06-CALLER')
  const args = { [T.create]: { title: 'F06 no caller', prompt: 'x', rrule: F.rrule.first }, [T.list]: {}, [T.view]: { id }, [T.edit]: { id, action: F.remove } }
  await unchanged('no caller', async () => {
    for (const name of OWN_TOOLS) assertRefused(await run(W.role.M.id, name, args[name], VIA.definition, OWN.exec.noAgent), F.code.noCaller, 'M ' + name + ' without an Agent')
  }, CALLS.writes)
  await deleteOwn(W.role.M, id)
})

// ---------------------------------------------------------------------------------- role setup

test('F06-ROLE ST/DT S03 task role setup: no taskSchedules member; a task Session from taskSessions.create declares the four with taskId, is refused until bound, then manages its own; handle.dispose() withdraws them, and DSH opening the bound Session again composes them once more; a plain preset Session never had them; M keeps them without taskId', OPTIONS, async () => {
  assert.equal(W.surface.taskSchedules, 'undefined', 'fishballInstance has no taskSchedules member: ' + json(W.surface))
  const D = Object.freeze({ id: await createTask(W.h, F.taskId.D), label: 'D', taskId: F.taskId.D })
  // S04: create bound D through the preset port; the preset bindings without D stand for a board that holds none for D.
  assert.deepEqual(await portBind(defaultBindings()), { ok: true }, 'harness: the preset port without D')
  assert.equal((await W.h.call('presets', { sessionId: D.id })).preset, F.taskPreset, 'harness: D runs ' + F.taskPreset)
  const { declared, refused } = await W.h.call('schedDeclared', { sessionId: D.id, bound: false })
  assert.equal(refused, 'task-admission-refused', 'D takes no input while no task holds it (L00)')
  assert.deepEqual(sorted(declared.map((d) => d.name)), sorted(OWN_TOOLS), 'D declares each own tool once and no stock tool')
  for (const { name, parameters } of declared) assert.deepEqual(shapeOf(parameters), expectedShape(name, true), 'D ' + name)
  try {
    await unchanged('D unbound', async () => {
      const args = { [T.create]: { title: 'F06-ROLE unbound', prompt: 'x', rrule: F.rrule.first }, [T.list]: {}, [T.view]: { id: F.missingId }, [T.edit]: { id: F.missingId, action: F.remove } }
      for (const name of OWN_TOOLS) assertRefused(await call(D, name, args[name]), F.code.taskNotOwned, 'D ' + name + ' before its binding')
    })
    assert.deepEqual(await portBind({ ...defaultBindings(), [F.taskId.D]: D.id }), { ok: true })
    const { id, value } = await createOwn(D, 'F06-ROLE')
    assert.deepEqual(value.target, { kind: F.sessionKind, sessionId: D.id }, 'D targets itself')
    await agrees(valueOf(await call(D, T.view, { id }), 'D view'), id, 'D view')
    assert.deepEqual(valueOf(await call(D, T.list, {}), 'D list'), await expectedList(D), 'D list')
    await deleteOwn(D, id)
    const released = await W.h.call('releaseTask', { sessionId: D.id, names: OWN_TOOLS })
    assert.deepEqual({ resolved: released.resolved, executed: released.executed }, { resolved: [], executed: [] }, 'disposed task Agent: neither resolved nor executable: ' + json(released))
    assert.equal(released.stillLive, false, 'DSH no longer holds the disposed Agent')
    // The same Session opened again by DSH itself is a task Session again (a bound cold Session is composed at open,
    // PS1-WORKER): its own tools return and it manages its own schedules.
    assert.deepEqual(sorted((await W.h.call('schedDeclared', { sessionId: D.id })).resolved), sorted(OWN_TOOLS), 'D opened again resolves its own tools, no stock one')
    await deleteOwn(D, (await createOwn(D, 'F06-ROLE again')).id)
  } finally {
    await portBind(defaultBindings())
  }
  // Plain preset U (never set up as a task): absent on every path, with any taskId; M keeps its own without taskId.
  await unchanged('plain preset U', async () => {
    for (const name of OWN_TOOLS) {
      for (const via of [VIA.definition, VIA.native]) assertAbsent(await run(W.role.U.id, name, { [F.argument]: F.taskId.A }, via), 'U ' + name)
    }
    assertAbsent(await run(W.role.U.id, T.list, { [F.argument]: F.taskId.A }, VIA.step), 'U step list')
  }, CALLS.writes)
  const main = (await W.h.call('schedDeclared', { sessionId: W.role.M.id })).declared
  for (const { name, parameters } of main) if (OWN_TOOLS.includes(name)) assert.deepEqual(shapeOf(parameters), expectedShape(name, false), 'M ' + name)
})

// ---------------------------------------------------------------------------------- unavailable

test('F06-UNAVAIL EP without DSH\'s schedule row: M and bound A are refused schedule-unavailable; A without taskId is still task-id-required', OPTIONS, async (t) => {
  const h = await bootCore(undefined, { extension: F.extension, overlay: [F.taskboardOff, { id: F.scheduleRow, disabled: true }] })
  t.after(() => h.stop())
  assert.equal((await h.call('surfaceF06')).schedule, false, 'harness: no schedule service')
  const M = (await h.call('ensure')).id
  // S04: create needs a port to bind through; then the preset port binds A, as before.
  assert.deepEqual(await h.call('portRegister', { kind: TOOL_WORLD.port.full, bindings: {} }), { ok: true }, 'harness: an empty preset port')
  const A = await createTask(h, F.taskId.A)
  await h.call('portWithdraw')
  assert.deepEqual(await h.call('portRegister', { kind: TOOL_WORLD.port.full, bindings: { [F.taskId.A]: A } }), { ok: true })
  const args = { [T.create]: { title: 'F06 unavailable', prompt: 'x', rrule: F.rrule.first }, [T.list]: {}, [T.view]: { id: F.missingId }, [T.edit]: { id: F.missingId, action: F.remove } }
  const ask = (sessionId, name, a, via = VIA.definition) => h.call('ownCall', { sessionId, name, args: a, via })
  for (const name of OWN_TOOLS) {
    for (const via of [VIA.definition, VIA.native]) {
      assertRefused(await ask(M, name, args[name], via), F.code.unavailable, 'M ' + name)
      assertRefused(await ask(A, name, { ...args[name], [F.argument]: F.taskId.A }, via), F.code.unavailable, 'A ' + name)
      assertRefused(await ask(A, name, args[name], via), F.code.required, 'A ' + name + ' without taskId')
    }
  }
})

// --------------------------------------------------------------------------------------- static

test('F06-PATCH EP no ./task-schedules export; neither preset-fishball-task nor preset-fishball carries a task-schedules row; ui-schedule stays disabled; no stock schedule tool row', async () => {
  assert.equal(Object.hasOwn(coreManifest().exports ?? {}, F.patch.exportKey), false, 'exports: ' + json(coreManifest().exports))
  const patches = await corePatchRows()
  const top = patches.flatMap((p) => p?.insert ?? [])
  const pluginsOf = (id) => top.find((row) => row?.id === id)?.config?.plugins
  const scheduleRow = (row) => row?.name === F.patch.row.name || row?.id === F.patch.row.id
  for (const id of [F.patch.taskPreset, F.patch.mainPreset]) {
    assert.ok(Array.isArray(pluginsOf(id)), 'harness: core inserts ' + id + ' with plugins')
    assert.deepEqual(pluginsOf(id).filter(scheduleRow), [], id + ' has no task-schedules row')
  }
  assert.deepEqual(insertedRows(patches).filter(scheduleRow), [], 'no task-schedules row anywhere in core\'s patch')
  const ui = patches.filter((p) => p?.id === F.patch.uiSchedule)
  assert.ok(ui.length > 0 && ui.every((p) => p.disabled === true), 'ui-schedule disabled: ' + json(ui))
  assert.deepEqual(insertedRows(patches).filter((row) => row?.name === OWN.nativeModule), [], 'core inserts no stock schedule tool row')
})
