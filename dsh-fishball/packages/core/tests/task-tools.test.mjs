/**
 * S02 (拦截越权任务操作 / enforce bound task IDs; DESIGN §41.1): every Fishball tool a task session calls
 * carries its bound taskId, and a missing or foreign one is refused before any side effect. Written from
 * the task requirement only (black box; core's src/task-tools.js was not read).
 *
 * Requirement facts restated:
 * - `fishballInstance.taskTools.register(tools, definition)` registers a guarded copy of a DSH
 *   ToolDefinition under the same name into `tools` and answers that registration's disposer. A non-object
 *   definition or one without an execute function throws a TypeError at registration.
 * - The registered declaration gains `taskId` ({type: 'string', description}) in `parameters.properties`
 *   and in `parameters.required`; the tool's other properties and required names stay.
 * - On every path (model ToolStep, DSH's native ctx.tools.execute, the registered definition's execute) the
 *   caller is `exec.agent.id` and the binding is the held task port's `taskIdForSession(exec.agent.id)`,
 *   read on every call. taskId absent / not a string / '' / whitespace-only -> 'task-id-required'; anything
 *   but an exact match -> 'task-not-owned' (no trimming, no auto-fill, never the arguments' identity).
 *   A refusal is thrown: DSH's pipeline answers isError with error.info {name: 'TaskToolRefusal', code};
 *   the definition's execute rejects with an Error whose `code` is the code. The handler is not entered.
 * - An exact match calls the original execute exactly once with the same args (taskId kept) and exec, and
 *   answers its result unchanged. contracts: TASK_TOOL = {argument: 'taskId', refusal: {...}}.
 *
 * Level: a booted DSH with core (support/core-world.mjs); the child side is task-tools/world.mjs. Sessions
 * A, B and U are ordinary `fishball-task` sessions; main is the Fishball manager. The counting tool is a
 * real defineTool registered through taskTools.register in each session's own Agent scope. The binding is
 * preset state: a port this world registers through `fishballInstance.taskPort.register` and seeds with
 * bindTaskSession (t_A -> A, t_B -> B; U and main unbound). fishball-taskboard's row is off so this port is
 * the only one. Techniques: EP and BVA over taskId; a decision table over the port held; state transitions
 * of the port holder and of one task over interleaved calls.
 *
 * Counters: attempts = calls the harness made (guard level); handler = business handler entries; writes =
 * per-task document/todo mutations; connector = spy link callTool calls; wakes = spy enqueues.
 * writes, connector and wakes are moved by the probe's handler alone, on purpose: the guard sits before the
 * handler, so "0 side effects" means "the handler was never entered", and a side effect could only come from
 * a guard that let the call through. That the guard itself ran (rather than DSH refusing for another reason)
 * is shown by the refusal's own identity, error.info {name: 'TaskToolRefusal', code} (the step path reads it
 * from the session log's tool/result event), and by the port's recorded taskIdForSession lookups.
 * Real board: not exercised here; see the note above the last case.
 *
 * Call matrix (paths: step = model ToolStep, native = ctx.tools.execute, def = definition.execute):
 * | # | caller       | requested taskId                    | actual binding | outcome          | handler writes connector wakes |
 * |---|--------------|-------------------------------------|----------------|------------------|--------------------------------|
 * | 1 | A            | absent, '', ' ', '\t', '\n', ' \t\n ' | t_A            | task-id-required | 0 0 0 0                        |
 * | 2 | A            | 42, 0, null, true, false, [], ['t_A'], {}, {taskId:'t_A'} | t_A | task-id-required | 0 0 0 0      |
 * | 3 | A            | t_B (B's real id; +claims of B)     | t_A            | task-not-owned   | 0 0 0 0, B's doc/wake unchanged |
 * | 4 | A            | t_A                                 | t_A            | accepted         | +1 +1 +1 +1 per call            |
 * | 5 | B            | t_A                                 | t_B            | task-not-owned   | 0 0 0 0                        |
 * | 6 | A            | t_unknown, ' t_A ', 't_A ', ' t_A', 't_A\n', 'T_A', 't_', 't_AB' | t_A | task-not-owned | 0 0 0 0 |
 * | 7 | main         | t_A, t_B                            | none           | task-not-owned   | 0 0 0 0                        |
 * | 8 | U (unbound)  | t_A, t_B, t_unknown                 | none           | task-not-owned   | 0 0 0 0                        |
 * | 9 | def, no agent / agent without id | t_A             | none           | task-not-owned   | 0 0 0 0                        |
 * |10 | def in A's scope, exec.agent = B | t_A / t_B       | t_B            | not-owned / accepted | 0 / +1 (identity is exec's) |
 * |11 | A            | t_A                                 | no port / port without taskIdForSession / throwing port | task-not-owned | 0 0 0 0 |
 * |12 | A            | t_A, then t_A2                      | port withdrawn, then re-registered with t_A2 -> A | not-owned, then accepted | 0, then +1 |
 * |13 | A            | t_A                                 | t_A, A's registration disposed | not executable | 0 0 0 0           |
 * |14 | def, A       | getter taskId -> t_A / t_B; inherited taskId (prototype) t_A / t_B | t_A | task-id-required | 0 0 0 0 |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { bootCore } from './support/core-world.mjs'
import { TOOL_WORLD as T } from './task-tools/names.mjs'

const S02 = Object.freeze({
  extension: path.join(import.meta.dirname, 'task-tools', 'world.mjs'),
  preset: 'fishball-task',
  /** The real board would register its own port; this world's port is the preset binding state. */
  overlay: Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })]),
  task: Object.freeze({ A: 't_A', B: 't_B', unknown: 't_unknown', A2: 't_A2' }),
  /** The requirement's words (K3a-TASKTOOL-* checks contracts/constants.js TASK_TOOL against them). */
  argument: 'taskId', refusalName: 'TaskToolRefusal',
  code: Object.freeze({ required: 'task-id-required', notOwned: 'task-not-owned' }),
})
const OPTIONS = Object.freeze({ timeout: 300_000 })
const VIAS = Object.freeze(Object.values(T.via))
const ZERO = Object.freeze({ handler: 0, writes: 0, connector: 0, wakes: 0 })
const ONE = Object.freeze({ handler: 1, writes: 1, connector: 1, wakes: 1 })
const ABSENT = Symbol('absent')
const json = (value) => JSON.stringify(value)

const W = {}
before(async () => {
  W.h = await bootCore(undefined, { extension: S02.extension, overlay: S02.overlay })
  const surface = await W.h.call('surface')
  assert.equal(surface.taskPort, 'function', 'harness: fishballInstance.taskPort.register')
  W.surface = surface
  const create = async () => (await W.h.call('create', { agentPreset: S02.preset })).sessionId
  W.A = await create()
  W.B = await create()
  W.U = await create()
  W.main = (await W.h.call('ensure')).id
  for (const id of [W.A, W.B, W.U]) assert.equal((await W.h.call('presets', { sessionId: id })).preset, S02.preset, `harness: ${id} runs ${S02.preset}`)
  if (surface.register !== 'function') return
  W.registered = await W.h.call('register', { sessionIds: [W.A, W.B, W.U, W.main] })
  const port = await W.h.call('portRegister', { kind: T.port.full, bindings: defaultBindings() })
  assert.deepEqual(port, { ok: true }, 'harness: the preset port is the only one held')
})
after(() => W.h?.stop())

const defaultBindings = () => ({ [S02.task.A]: W.A, [S02.task.B]: W.B })
const name = (sessionId) => ({ [W.A]: 'A', [W.B]: 'B', [W.U]: 'U', [W.main]: 'main' })[sessionId] ?? sessionId

/** Every case starts from fresh counters, seeded documents (todo pending) and one pending wake per task. */
async function fresh() {
  assert.equal(W.surface?.register, 'function', `fishballInstance.taskTools.register is offered: ${json(W.surface)}`)
  await W.h.call('reset', { tasks: Object.values(S02.task) })
}

let notes = 0
/** The arguments of one call: the probe's own required note, and taskId unless ABSENT. */
const argsOf = (taskId, extra = {}) => ({ note: `s02-note-${++notes}`, ...extra, ...(taskId === ABSENT ? {} : { [S02.argument]: taskId }) })

const call = (sessionId, via, args, more = {}) => W.h.call('call', { sessionId, via, args, ...more })
const counters = () => W.h.call('counters')
const business = (c) => ({ handler: c.handler, writes: c.writes, connector: c.connector, wakes: c.wakes })

/** A refusal with `code` on `out`'s path; the handler is checked by the caller's counters. */
function assertRefused(out, code, where) {
  const at = `${where} [${out.via}]: ${json(out)}`
  if (out.via === T.via.definition) {
    assert.equal(out.resolved, true, `${at}: DSH resolves the registered definition`)
    assert.equal(out.threw, true, `${at}: the definition's execute rejects`)
    assert.equal(out.isError, true, `${at}: an Error`)
    assert.equal(out.code, code, at)
    return
  }
  assert.equal(out.isError, true, at)
  if (out.via === T.via.step) assert.equal(out.declared, true, `${at}: the tool was declared to the model`)
  assert.deepEqual(out.info, { name: S02.refusalName, code }, `${at}: error.info`)
}

/** An accepted call: the handler's own value comes back unchanged. */
function assertAccepted(out, value, where) {
  const at = `${where} [${out.via}]: ${json(out)}`
  if (out.via === T.via.definition) {
    assert.equal(out.threw, false, at)
    assert.equal(out.identical, true, `${at}: the original's result is answered unchanged`)
    assert.equal(out.value, value, at)
    return
  }
  assert.equal(out.isError, false, at)
  assert.equal(out.text, value, `${at}: the original's result is answered unchanged`)
}

/** Runs `rows` ({caller, via, taskId | args, code, ...more}) and checks each refusal and zero business. */
async function refuseAll(rows, label) {
  const start = await counters()
  for (const row of rows) {
    const args = row.args ?? argsOf(row.taskId)
    const where = `${label}: ${name(row.caller)} asks ${json(args)} exec=${row.exec ?? 'own'}`
    assertRefused(await call(row.caller, row.via, args, row.more), row.code, where)
    const now = await counters()
    assert.deepEqual(business(now), business(start), `${where}: no handler entry, write, connector call or wake`)
  }
  const end = await counters()
  assert.equal(end.attempts - start.attempts, rows.length, `${label}: every row was attempted`)
  assert.deepEqual(await W.h.call('handled'), [], `${label}: the handler was never entered`)
}

// ---------------------------------------------------------------------------------------- contract

// TASK_TOOL's values and the TaskToolRefusalCode declaration: contracts/task-tool-cases.mjs (K3a-TASKTOOL-*).

test('S02 declaration: each scope (A, B, unbound U, main) declares taskId as a required string; own properties and required names kept; the given definition is not changed', OPTIONS, async () => {
  await fresh()
  for (const id of [W.A, W.B, W.U, W.main]) {
    const reg = W.registered[id]
    assert.equal(reg.ok, true, `${name(id)} registers: ${json(reg)}`)
    assert.equal(reg.dispose, 'function', `${name(id)}: register answers the disposer`)
    assert.equal(reg.originalUnchanged, true, `${name(id)}: a guarded copy, the caller's definition keeps its parameters`)
    const { declared, resolved } = await W.h.call('declaration', { sessionId: id })
    assert.equal(declared.length, 1, `${name(id)} declares ${T.tool} once: ${json(declared)}`)
    const [{ description, parameters }] = declared
    assert.equal(description, T.description, `${name(id)}: same tool`)
    const taskId = parameters.properties?.[S02.argument]
    assert.equal(taskId?.type, 'string', `${name(id)}: taskId is a string: ${json(parameters)}`)
    assert.equal(typeof taskId.description, 'string', `${name(id)}: taskId has a description`)
    assert.ok(taskId.description.trim().length > 0, `${name(id)}: the description is not blank`)
    const { original } = reg
    for (const [key, schema] of Object.entries(original.properties)) assert.deepEqual(parameters.properties[key], schema, `${name(id)}: own property ${key} kept`)
    assert.deepEqual(Object.keys(parameters.properties).sort(), [...Object.keys(original.properties), S02.argument].sort(), `${name(id)}: properties`)
    assert.deepEqual([...parameters.required].sort(), [...original.required, S02.argument].sort(), `${name(id)}: required = own + taskId`)
    assert.deepEqual(resolved?.parameters, parameters, `${name(id)}: DSH resolves the same declaration for the Agent`)
  }
  assert.deepEqual(business(await counters()), ZERO, 'declaring calls nothing')
})

// ------------------------------------------------------------------------------- S02-1 missing id

// EP/BVA: absent, empty and whitespace-only strings (length 0, 1, many), and every non-string JSON kind.
const MISSING = Object.freeze([
  { label: 'absent', taskId: ABSENT, vias: VIAS },
  { label: 'empty', taskId: '', vias: VIAS },
  { label: 'one space', taskId: ' ', vias: VIAS },
  { label: 'tab', taskId: '\t', vias: [T.via.native, T.via.definition] },
  { label: 'newline', taskId: '\n', vias: [T.via.native, T.via.definition] },
  { label: 'mixed whitespace', taskId: ' \t\n  ', vias: [T.via.native, T.via.definition] },
  ...[42, 0, null, true, false, [], [S02.task.A], {}, { taskId: S02.task.A }].map((taskId) => ({ label: `non-string ${json(taskId)}`, taskId, vias: [T.via.native, T.via.definition] })),
])

test('S02-1 A omits taskId or passes empty, whitespace-only or a non-string: task-id-required on every path; handler, writes, connector, wakes stay 0', OPTIONS, async () => {
  await fresh()
  const rows = MISSING.flatMap(({ taskId, vias }) => vias.map((via) => ({ caller: W.A, via, taskId, code: S02.code.required })))
  await refuseAll(rows, 'S02-1')
  assert.deepEqual(await W.h.call('business'), (await seeded()), 'no document or wake moved')
})

/** The business state right after fresh(): every task's document revision 1, todo pending, one seed wake. */
function seeded() {
  const docs = {}
  const pending = {}
  for (const taskId of Object.values(S02.task)) {
    docs[taskId] = { revision: 1, todo: T.todo.pending, notes: [] }
    pending[taskId] = ['seed-wake-' + taskId]
  }
  return { docs, pending }
}

// Only an own data property counts: a getter or a prototype's taskId reads as absent, whatever id it yields.
const SHAPES = Object.freeze([T.argsShape.getter, T.argsShape.inherited].flatMap((kind) => [S02.task.A, S02.task.B].map((taskId) => ({ kind, taskId }))))

test('S02-1 own data property only: on the definition path a taskId getter or an inherited taskId (even A\'s own id) is task-id-required; the handler is not entered', OPTIONS, async () => {
  await fresh()
  const rows = SHAPES.map((argsShape) => ({ caller: W.A, via: T.via.definition, args: argsOf(ABSENT), more: { argsShape }, code: S02.code.required, exec: `${argsShape.kind} ${argsShape.taskId}` }))
  await refuseAll(rows, 'own data only')
  assert.deepEqual(await W.h.call('business'), seeded(), 'no document or wake moved')
  // Control: the same own id as an own data property is accepted.
  const out = await call(W.A, T.via.definition, argsOf(S02.task.A))
  assertAccepted(out, (await W.h.call('handled')).at(-1)?.value, 'own data property t_A')
})

// ------------------------------------------------------------------------------ S02-2 foreign id

test("S02-2 A submits B's real id on the native entry (and the other paths, also claiming B's identity in the arguments): task-not-owned; B's document and pending wake unchanged", OPTIONS, async () => {
  await fresh()
  const before = await W.h.call('business')
  const claims = { sessionId: W.B, agentId: W.B, taskSessionId: W.B }
  const rows = [
    { caller: W.A, via: T.via.native, taskId: S02.task.B, code: S02.code.notOwned },
    ...VIAS.map((via) => ({ caller: W.A, via, taskId: S02.task.B, code: S02.code.notOwned })),
    ...VIAS.map((via) => ({ caller: W.A, via, args: argsOf(S02.task.B, claims), code: S02.code.notOwned })),
  ]
  await refuseAll(rows, 'S02-2')
  const now = await W.h.call('business')
  assert.deepEqual(now.docs[S02.task.B], before.docs[S02.task.B], "B's document and todo unchanged")
  assert.deepEqual(now.pending[S02.task.B], before.pending[S02.task.B], "B's pending wake unchanged")
  assert.deepEqual(now, before, 'nothing moved')
  const lookups = await W.h.call('lookups')
  assert.ok(lookups.length > 0, 'the binding was read from the port')
  assert.deepEqual([...new Set(lookups)], [W.A], `the binding asked for is the calling Agent's (A), never the arguments' claim: ${json(lookups.map(name))}`)
})

// --------------------------------------------------------------------------------- S02-3 own id

test("S02-3 ST A passes its own id: the handler runs exactly once with the same args and exec and its result comes back; then B passes A's id: nothing increases", OPTIONS, async () => {
  await fresh()
  const args = argsOf(S02.task.A)
  const own = await call(W.A, T.via.native, args)
  let handled = await W.h.call('handled')
  assert.equal(handled.length, 1, `entered exactly once: ${json(handled)}`)
  assert.equal(handled[0].caller, W.A, 'exec.agent is A')
  assert.deepEqual(handled[0].args, args, 'the same args, taskId kept')
  assertAccepted(own, handled[0].value, 'A own id')
  const one = await counters()
  assert.deepEqual(business(one), ONE)
  const afterOwn = await W.h.call('business')
  assert.deepEqual(afterOwn.docs[S02.task.A], { revision: 2, todo: T.todo.done, notes: [args.note] }, "A's own document was written")
  assert.deepEqual(afterOwn.docs[S02.task.B], seeded().docs[S02.task.B], "B's document untouched")

  // B now passes A's id on every path: no counter moves.
  for (const via of VIAS) {
    assertRefused(await call(W.B, via, argsOf(S02.task.A)), S02.code.notOwned, `B asks A's id`)
    assert.deepEqual(business(await counters()), ONE, `B asks A's id [${via}]: counts do not increase`)
  }
  assert.deepEqual(await W.h.call('business'), afterOwn, 'no document or wake moved after B')

  // A again on the other two paths: one more entry each; the definition sees the very exec it was given.
  for (const via of [T.via.step, T.via.definition]) {
    const more = argsOf(S02.task.A)
    const out = await call(W.A, via, more)
    handled = await W.h.call('handled')
    assertAccepted(out, handled.at(-1).value, `A own id`)
    assert.equal(handled.at(-1).caller, W.A, via)
    assert.deepEqual(handled.at(-1).args, more, `${via}: the same args`)
    if (via === T.via.definition) assert.equal(handled.at(-1).sameExec, true, 'the same exec object')
  }
  assert.equal((await W.h.call('handled')).length, 3, 'one entry per accepted call')
  // Control: B with its own id is accepted in its own scope.
  const b = await call(W.B, T.via.native, argsOf(S02.task.B))
  handled = await W.h.call('handled')
  assertAccepted(b, handled.at(-1).value, 'B own id')
  assert.equal(handled.at(-1).caller, W.B)
  const end = await counters()
  assert.deepEqual(business(end), { handler: 4, writes: 4, connector: 4, wakes: 4 })
  assert.equal(end.attempts, 1 + VIAS.length + 2 + 1)
})

// ------------------------------------------------------------------- non-matching partitions

test('S02 EP/BVA not owned: unknown and near-miss ids (padded, case, prefix, extension), main and an unbound session, an exec without an Agent: task-not-owned, nothing entered', OPTIONS, async () => {
  await fresh()
  const both = [T.via.native, T.via.definition]
  const nearA = [S02.task.unknown, ` ${S02.task.A} `, `${S02.task.A} `, ` ${S02.task.A}`, `${S02.task.A}\n`, S02.task.A.toUpperCase(), S02.task.A.slice(0, -1), S02.task.A + 'B']
  const rows = [
    ...nearA.flatMap((taskId) => both.map((via) => ({ caller: W.A, via, taskId }))),
    { caller: W.A, via: T.via.step, taskId: ` ${S02.task.A} ` },
    ...[S02.task.A, S02.task.B].flatMap((taskId) => [...both, T.via.step].map((via) => ({ caller: W.main, via, taskId }))),
    ...[S02.task.A, S02.task.B, S02.task.unknown].flatMap((taskId) => both.map((via) => ({ caller: W.U, via, taskId }))),
    { caller: W.U, via: T.via.step, taskId: S02.task.A },
    { caller: W.A, via: T.via.definition, taskId: S02.task.A, exec: T.exec.noAgent, more: { exec: T.exec.noAgent } },
    { caller: W.A, via: T.via.definition, taskId: S02.task.A, exec: T.exec.agentWithoutId, more: { exec: T.exec.agentWithoutId } },
    // The definition registered in A's scope, called with B's Agent as exec: identity is the exec's, so A's id is foreign.
    { caller: W.A, via: T.via.definition, taskId: S02.task.A, exec: 'B', more: { exec: T.exec.other, otherSessionId: W.B } },
  ].map((row) => ({ ...row, code: S02.code.notOwned }))
  await refuseAll(rows, 'not owned')
  assert.deepEqual(await W.h.call('business'), seeded(), 'no document or wake moved')
  // Same definition, exec.agent = B, B's own id: accepted for B (the caller is the exec's Agent, never the scope's).
  const out = await call(W.A, T.via.definition, argsOf(S02.task.B), { exec: T.exec.other, otherSessionId: W.B })
  const handled = await W.h.call('handled')
  assertAccepted(out, handled.at(-1)?.value, 'exec.agent B with t_B')
  assert.equal(handled.length, 1)
  assert.equal(handled[0].caller, W.B)
})

// ---------------------------------------------------------------------------- the port: DT and ST

// Decision table over the port core holds when A passes its own id: only a held port that answers
// taskIdForSession(A) === 't_A' lets the call through.
const PORT_TABLE = Object.freeze([
  { label: 'no port held', kind: null, accepted: false },
  { label: 'port without taskIdForSession', kind: T.port.noLookup, accepted: false },
  { label: 'taskIdForSession throws', kind: T.port.throws, accepted: false },
  { label: 'full port', kind: T.port.full, accepted: true },
])

test('S02 DT port: no port, a port without taskIdForSession or one that throws refuse task-not-owned even for the own id; the full port accepts', OPTIONS, async () => {
  await fresh()
  try {
    for (const row of PORT_TABLE) {
      await W.h.call('portWithdraw')
      if (row.kind) assert.deepEqual(await W.h.call('portRegister', { kind: row.kind, bindings: defaultBindings() }), { ok: true }, `harness: ${row.label}`)
      const vias = row.kind === null ? VIAS : [T.via.native, T.via.definition]
      for (const via of vias) {
        const before = await W.h.call('handled')
        const out = await call(W.A, via, argsOf(S02.task.A))
        const handled = await W.h.call('handled')
        const where = `${row.label}: A asks t_A`
        if (row.accepted) {
          assert.equal(handled.length, before.length + 1, `${where} [${via}]: entered once`)
          assertAccepted(out, handled.at(-1).value, where)
        } else {
          assertRefused(out, S02.code.notOwned, where)
          assert.equal(handled.length, before.length, `${where} [${via}]: the handler was not entered`)
        }
      }
      if (row.kind === T.port.throws) assert.ok((await W.h.call('lookups')).includes(W.A), 'the throwing port was asked for A')
    }
    assert.deepEqual(business(await counters()), { handler: 2, writes: 2, connector: 2, wakes: 2 }, 'only the full port rows entered')
  } finally {
    await restorePort()
  }
})

async function restorePort() {
  await W.h.call('portWithdraw')
  assert.deepEqual(await W.h.call('portRegister', { kind: T.port.full, bindings: defaultBindings() }), { ok: true }, 'harness: preset port restored')
}

test('S02 ST port: held (accepted) -> withdrawn (refused) -> registered later with A bound to t_A2 (t_A refused, t_A2 accepted, B unbound) -> preset port again (accepted)', OPTIONS, async () => {
  await fresh()
  const steps = []
  const step = async (label, caller, taskId, accepted) => {
    const before = (await W.h.call('handled')).length
    const out = await call(caller, T.via.native, argsOf(taskId))
    const handled = await W.h.call('handled')
    if (accepted) assertAccepted(out, handled.at(-1).value, label)
    else assertRefused(out, S02.code.notOwned, label)
    assert.equal(handled.length, before + (accepted ? 1 : 0), `${label}: handler entries`)
    steps.push((await counters()).handler)
  }
  try {
    await step('held', W.A, S02.task.A, true)
    await W.h.call('portWithdraw')
    await step('withdrawn', W.A, S02.task.A, false)
    await step('withdrawn, B', W.B, S02.task.B, false)
    assert.deepEqual(await W.h.call('portRegister', { kind: T.port.full, bindings: { [S02.task.A2]: W.A } }), { ok: true })
    await step('later port, old id', W.A, S02.task.A, false)
    await step('later port, new id', W.A, S02.task.A2, true)
    await step('later port, B unbound', W.B, S02.task.B, false)
    await restorePort()
    await step('preset port again', W.A, S02.task.A, true)
    await step('preset port again, t_A2 foreign', W.A, S02.task.A2, false)
  } finally {
    await restorePort()
  }
  assert.deepEqual(steps, [1, 1, 1, 1, 2, 2, 3, 3], 'handler entries after each step')
})

// --------------------------------------------------------------------------- registration contract

test('S02 registration: a non-object definition, one without an execute function, or one whose parameters are absent, null, an array or a string throws TypeError and registers nothing; the disposer withdraws the tool (nothing runs) and a new registration works again', OPTIONS, async () => {
  await fresh()
  for (const kind of Object.values(T.invalid)) {
    const probe = `fbtest_s02_invalid_${kind.replaceAll('-', '_')}`
    // A definition that is not an object cannot carry this name; presence is still read for it.
    const out = await W.h.call('registerInvalid', { sessionId: W.U, kind, name: probe })
    assert.equal(out.threw?.isTypeError, true, `${kind}: TypeError at registration: ${json(out)}`)
    assert.equal(out.present, false, `${kind}: nothing registered`)
  }
  await W.h.call('dispose', { sessionId: W.A })
  try {
    const { declared } = await W.h.call('declaration', { sessionId: W.A })
    assert.deepEqual(declared, [], 'disposed: A no longer declares the tool')
    const native = await call(W.A, T.via.native, argsOf(S02.task.A))
    assert.equal(native.isError, true, `disposed: not executable: ${json(native)}`)
    const definition = await call(W.A, T.via.definition, argsOf(S02.task.A))
    assert.equal(definition.resolved, false, 'disposed: DSH resolves no definition for A')
    assert.deepEqual(business(await counters()), ZERO, 'disposed: nothing ran')
    const { declared: stillB } = await W.h.call('declaration', { sessionId: W.B })
    assert.equal(stillB.length, 1, "B's own registration is unaffected")
  } finally {
    const again = await W.h.call('register', { sessionIds: [W.A] })
    assert.equal(again[W.A].ok, true, `re-register A: ${json(again)}`)
  }
  const out = await call(W.A, T.via.native, argsOf(S02.task.A))
  const handled = await W.h.call('handled')
  assertAccepted(out, handled.at(-1)?.value, 're-registered')
  assert.equal(handled.length, 1)
})
// Real board (fishball-taskboard enabled, no preset port): not a case of this file, for two concrete reasons.
// 1. No entry point binds a task session on the real board. bindTaskSession exists only on the port object the
//    board hands to fishballInstance.taskPort.register; core keeps that port in a private holder and publishes
//    only register (contracts index.d.ts), and the board publishes no service, owner route or tool that binds a
//    session (its routes are drop/approve/sendBack/reopen/settings/projectDelete/procedure; its tools are the
//    manager's). Calling it here would mean reaching into either package's internals or replacing the port,
//    which is the fake this case is meant to avoid.
// 2. TESTING.md "Independence": cross-package scenarios belong in the release-only integration workspaces, and
//    support/core-world.mjs states that a row needing fishball-taskboard beside core is an integration row.
// Once a public binding path exists (e.g. core binding the task sessions it creates), the case belongs in
// packages/integration-release with the same oracles as S02-2 and S02-3 above.
