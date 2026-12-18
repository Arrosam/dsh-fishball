/**
 * A02 "a watching task arms only its own watch" (DESIGN §41.3 External monitoring; split task A02): the lead's
 * requirements of 2026-12-19. Written from the requirements alone (the product source of the new behaviour was not
 * read); techniques: equivalence partitions (EP), boundary values (BVA), decision tables (DT) and state transitions
 * (ST), each named on its case. Two harnesses, as L02's rows: the v4 unit harness (the board's real service, store and
 * scheduler with an injected, fixed clock) driving the task table's own entries (src/task-entries.js) for the exact
 * clock boundaries, and the system world (a real DSH with this package and the fake core offering registerTaskSetup,
 * taskTools with the S02 guard and taskPort) for the acceptance rows through the registered tools.
 *
 * Requirement facts restated:
 * - taskboard_watch_own {taskId, hook, expectedVersion?} is a task-role tool (registered only in a task Session's role
 *   setup). Any other argument is invalid-input naming that field. hook is {title, kind: "timer", delayMs} (delayMs a
 *   positive safe integer; dueAt = the write's clock + delayMs) or {title, kind: "time", at} (an ISO instant with a zone
 *   or epoch ms, strictly later than the write's clock; dueAt = that instant). title 1–200 characters after trimming.
 *   Other kinds → hook.kind; not a record / missing → hook; an extra member → hook; bad delayMs → hook.delayMs; bad,
 *   past, equal-to-now or zoneless at → hook.at; bad title → hook.title.
 * - The caller is exec.agent.id; in the board's one write the card's LATEST persisted taskSessionId must equal it, else
 *   task-not-owned. Also in that write: a closed card → TASK_CLOSED (taskId), expectedVersion mismatch → stale, a work
 *   card → TASK_KIND_WATCHING (taskId).
 * - Success is ONE commit: watchHooks grows by exactly one (the definition) and card.watch = {id wa_… (new each arm),
 *   hookId wh_… (the new definition), title, kind, state armed, armedAt = the write clock, dueAt}; status stays
 *   watching, the version increases; a replacement (armed or fired) leaves exactly one current arm. The answer is
 *   {ok: true, task} with task = taskboard_read_own's card. A refusal writes nothing (no orphan definition).
 * - Main's arming paths are refused task-not-owned: taskboard_update {status watching, watch {hookId}} on a watching
 *   card, and taskboard_write_watch_hook {taskId: <watching card>} before its subagent starts. write_watch_hook keeps
 *   TASK_KIND_WATCHING for a work card, not-found for an unknown id, and saving a definition alone without taskId.
 *   Main's other updates are unchanged. A task calling main's tools is not-manager; a task calling watch_own with
 *   another task's id or none is refused by the guards (task-not-owned / task-id-required).
 *
 * Assumptions (stated, not read from the code):
 * - At the unit level the board's own entry guard stands in front (as in L02-U6): a missing taskId reads task-not-owned
 *   there; core's S02 guard answers task-id-required in the system world.
 * - dueAt and armedAt are stored as epoch milliseconds; an answer's dueAt may be epoch ms or an ISO string of the same
 *   instant. A missing delayMs / at / kind may be named on the member or on hook.
 * - An unknown taskId whose identity a (misrouted) core vouches for is refused (not-found or task-not-owned).
 *
 * Case matrix (measured input → observation points → expected result):
 * A02-U1 (acceptance A02-1, ST unarmed → armed) timer 60000 at a fixed clock → one commit, watch armed, dueAt = clock
 *   + 60000, armedAt = clock, watchHooks + 1 holding the hookId, version up, answer = read_own's card.
 * A02-U2 (acceptance A02-2, DT caller × path) B (own Session) without taskId / with A's taskId / with its own work id;
 *   main's update {watching, watch {A's hookId}}; main's write_watch_hook {taskId A} (check and commit) → refused, A's
 *   version, watch id, dueAt and watchHooks unchanged byte for byte; main's write_watch_hook keeps not-found and
 *   TASK_KIND_WATCHING and saving alone; main's note/title update and drop still work; B arms its own watch.
 * A02-U3 (acceptance A02-3, ST armed → armed) delayMs 0 and a past instant → no write, same arm; a future instant →
 *   exactly one current arm (new id, kind time, dueAt that instant).
 * A02-U4 (BVA delayMs) 0, −1, 1.5, 0.5, "60000", null, true, MAX_SAFE+1, missing refused; 1 accepted.
 * A02-U5 (BVA/EP at) now−1, now (ISO and epoch), zoneless ISO, garbage, '', null, true, missing refused; now+1 (ISO Z,
 *   epoch) and a +13:00 offset ISO accepted with dueAt that instant.
 * A02-U6 (BVA/EP title) '', blank, 201, 201 padded, a number, missing refused; 1, 200, 200 padded accepted.
 * A02-U7 (EP hook shape) hook missing / null / string / array / number → hook; kind poll / taskDone / Timer / '' →
 *   hook.kind; timer with at / script / intervalMs / id / hookId, time with delayMs → hook.
 * A02-U8 (EP arguments) id, status, author, sessionId, watch, hookId, note → invalid-input naming the key.
 * A02-U9 (ST/DT card state) stale v−1 / v+1; v accepted; dropped → TASK_CLOSED taskId; work card → TASK_KIND_WATCHING
 *   taskId; fired → re-armed (new id, armed).
 * A02-U10 (DT binding) the card bound to another Session, an unbound card, a binding changed in the persisted board
 *   (cold reload): the identity names the card but the latest binding differs → task-not-owned, nothing written;
 *   the newly bound Session arms it.
 * A02-1/2/3 (system) the acceptance rows through the registered tools; tool set and declaration.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { inputs, row } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, KIND as SYS_KIND, STATUS as SYS_STATUS, TOOL, TOOLS, WATCH } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'
import { HOOK_DEF, KIND, STATUS, answer, v4World } from './v4-support.mjs'

// The table module imports DSH's own packages (peers), so it is imported bound to the current DSH like the row.
const { taskEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'task-entries.js'))

/** The A02 oracle (the lead's requirements of 2026-12-19). */
const A02 = Object.freeze({
  tool: 'taskboard_watch_own', read: 'taskboard_read_own',
  parameters: Object.freeze(['expectedVersion', 'hook', 'taskId']),
  answerKeys: Object.freeze(['ok', 'task']),
  kind: Object.freeze({ timer: 'timer', time: 'time' }),
  armPrefix: 'wa_', hookPrefix: 'wh_', armed: 'armed', fired: 'fired',
  titleMax: 200,
  code: Object.freeze({
    invalidInput: 'invalid-input', notOwned: 'task-not-owned', required: 'task-id-required', closed: 'TASK_CLOSED',
    stale: 'stale', kindWatching: 'TASK_KIND_WATCHING', notFound: 'not-found', notManager: 'not-manager',
  }),
  field: Object.freeze({ hook: 'hook', kind: 'hook.kind', delayMs: 'hook.delayMs', at: 'hook.at', title: 'hook.title', taskId: 'taskId' }),
})
/** Test data only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  session: (label) => 'session-fbtest-a02-' + label, callId: 'fbtest-a02-call',
  minuteMs: 60_000, hourMs: 3_600_000, dayMs: 86_400_000,
  /** A clock step before the first write, so the write's clock is not the harness's start. */
  offsetMs: 12_345,
  /** +13:00 (Pacific/Auckland in summer) in minutes: an ISO instant with an explicit non-UTC offset. */
  plus13Minutes: 13 * 60, plus13: '+13:00',
  blank: ' \t\n ', note: 'fbtest a02 note', instruction: 'fbtest a02 write a watch hook',
  unknownTask: FIXTURE.oldId(402), unknownHook: 'wh_fbtest-a02-unknown',
  script: 'printf ok',
})

/** The instant ms as an ISO string with Z. */
const isoZ = (ms) => new Date(ms).toISOString()
/** The instant ms as an ISO string in the local time of the given offset (minutes east of UTC) with that offset. */
const isoAt = (ms, offsetMinutes, suffix) => new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, -1) + suffix
/** The local wall time of ms with no zone at all (refused). */
const zoneless = (ms) => new Date(ms).toISOString().slice(0, -1)
const titleOf = (n) => 'x'.repeat(n)
const timer = (delayMs, title = 'fbtest a02 timer') => ({ title, kind: A02.kind.timer, delayMs })
const timeAt = (at, title = 'fbtest a02 time') => ({ title, kind: A02.kind.time, at })
/** An instant value (epoch ms or an ISO string) equals ms. */
function sameInstant(value, ms, label) {
  const read = typeof value === 'number' ? value : Date.parse(value)
  assert.equal(read, ms, label + ': ' + json(value) + ' is ' + isoZ(ms))
}

/** A refusal {ok: false, code, field?}; code or field may list the accepted values; no card record. */
function assertRefusal(value, code, field) {
  assert.equal(value?.ok, false, 'refused: ' + json(value))
  if (Array.isArray(code)) assert.ok(code.includes(value.code), 'code one of ' + json(code) + ': ' + json(value))
  else assert.equal(value.code, code, 'code: ' + json(value))
  if (Array.isArray(field)) assert.ok(field.includes(value.field), 'field one of ' + json(field) + ': ' + json(value))
  else if (field !== undefined) assert.equal(value.field, field, 'field: ' + json(value))
  assert.ok(!Object.hasOwn(value, 'task'), 'no card in a refusal: ' + json(value))
}
/** The success answer: exactly {ok: true, task}. */
function assertAnswer(value) {
  assert.equal(value?.ok, true, 'accepted: ' + json(value))
  assert.deepEqual(Object.keys(value).sort(), [...A02.answerKeys].sort(), 'only ok and task: ' + json(Object.keys(value)))
}
/** What A02-2 compares byte for byte: A's version, watch id and dueAt, and the saved definitions. */
const armOf = (card, hooks) => json({ version: card?.version, watchId: card?.watch?.id ?? null, dueAt: card?.watch?.dueAt ?? null, state: card?.watch?.state ?? null, hooks })

// ------------------------------------------------------------------------- unit harness (injected clock, exact bounds)

const execOf = (agent) => ({ callId: DATA.callId, rootCallId: DATA.callId, agent, signal: new AbortController().signal })
/** One task entry's execute; a throw fails the case (the operation returns its refusals). */
async function execute(entry, args, agent) {
  try { return await entry.execute(args, execOf(agent)) } catch (error) { return assert.fail(entry.name + ' threw: ' + (error?.code ?? '') + ' ' + error?.message) }
}
/**
 * The own entries of a task Session: Agent sessionId whose identity (as core vouches for it) names taskId. The default
 * sessionId is the one ownCard binds; another one stands for a misrouted call or a binding that changed.
 */
function ownPort(w, taskId, sessionId = DATA.session(taskId)) {
  const agent = Object.freeze({ id: sessionId })
  const identity = Object.freeze({ role: FAKE_CORE.role.task, sessionId, taskId })
  const entries = taskEntries({ service: w.service, agent, identity })
  const entry = (name) => { const found = entries.find((e) => e.name === name); assert.ok(found, name + ' in the task table: ' + json(entries.map((e) => e.name))); return found }
  return {
    id: taskId, agent,
    watch: (args) => execute(entry(A02.tool), args, agent),
    async read() { const out = await execute(entry(A02.read), { taskId }, agent); assert.equal(out?.ok, true, json(out)); return out.task },
  }
}
/** A new card (watching unless extra says otherwise) bound to its own task Session; answers its port. */
async function ownCard(w, label, extra = { kind: KIND.watching, status: STATUS.watching }) {
  const id = await w.addOne('fbtest a02 ' + label, extra)
  const bound = await w.service.taskPort.bindTaskSession({ taskId: id, taskSessionId: DATA.session(id) })
  assert.equal(bound?.ok, true, 'precondition: bound to its own Session: ' + json(bound))
  await w.stop()
  return ownPort(w, id)
}
const ownArgs = (port, hook, extra = {}) => ({ taskId: port.id, hook, ...extra })
const state = (w) => ({ doc: json(w.doc()), commits: w.commits.length, notices: w.notices.length })
/** The board document without the card id, the definitions, the revision and the wake bookkeeping. */
function othersOf(doc, id) {
  const { revision: _revision, wakes: _wakes, watchHooks: _hooks, tasks = [], activity = {}, ...rest } = JSON.parse(json(doc))
  delete activity[id]
  return { ...rest, tasks: tasks.filter((t) => t.id !== id), activity }
}
/** port.watch(args) is refused (code, field) with no commit, no notice and the board document unchanged. */
async function refusedUnit(w, port, args, code, field) {
  await w.tick()
  const before = state(w)
  const out = await port.watch(args)
  assertRefusal(out, code, field)
  await w.tick()
  assert.deepEqual(state(w), before, 'nothing written')
  return out
}
const refusedTable = (w, port, rows) => inputs(rows, (label, args, code, field) => refusedUnit(w, port, args, code, field))
/** Main's call (fn) is refused (code, field) and writes nothing. */
async function mainRefused(w, fn, code, field) {
  await w.tick()
  const before = state(w)
  assertRefusal(await answer(fn), code, field)
  await w.tick()
  assert.deepEqual(state(w), before, 'nothing written')
}
/**
 * port.watch(args) arms: {ok, task} = the own read, ONE commit, the card watching with one new arm {wa_ id, the new
 * wh_ hookId, title, kind, armed, armedAt = the clock, dueAt}, the version up, watchHooks grown by exactly that
 * definition, nothing else on the board changed. expected: {title, kind, dueAt}. Answers the stored card.
 */
async function armsUnit(w, port, args, expected) {
  await w.tick()
  const [doc, card, commits] = [JSON.parse(json(w.doc())), w.task(port.id), w.commits.length]
  const clock = w.now()
  const out = await port.watch(args)
  assertAnswer(out)
  assert.equal(w.commits.length, commits + 1, 'one board write')
  assert.deepEqual(out.task, await port.read(), 'the answer is the card taskboard_read_own shows')
  const stored = w.task(port.id)
  assert.deepEqual([stored.kind ?? KIND.work, stored.status], [KIND.watching, STATUS.watching], 'still a watching card: ' + json(stored))
  assert.ok(stored.version > card.version, 'the version increases: ' + card.version + ' → ' + stored.version)
  const arm = stored.watch
  assert.ok(String(arm?.id).startsWith(A02.armPrefix), 'arm id: ' + json(arm))
  assert.notEqual(arm.id, card.watch?.id, 'a new arm id')
  assert.ok(String(arm.hookId).startsWith(A02.hookPrefix), 'hook id: ' + json(arm))
  assert.deepEqual([arm.title, arm.kind, arm.state, arm.armedAt, arm.dueAt], [expected.title, expected.kind, A02.armed, clock, expected.dueAt], 'the arm: ' + json(arm))
  const hooks = w.doc().watchHooks ?? []
  const was = doc.watchHooks ?? []
  assert.equal(hooks.length, was.length + 1, 'the saved definitions grow by exactly one')
  assert.deepEqual(hooks.filter((h) => h.id !== arm.hookId), was, 'the earlier definitions are unchanged')
  const saved = hooks.find((h) => h.id === arm.hookId)
  assert.ok(saved && !was.some((h) => h.id === arm.hookId), 'the arm\'s hookId is the new definition: ' + json(hooks))
  assert.deepEqual([saved.title, saved.kind], [expected.title, expected.kind], 'the definition: ' + json(saved))
  assert.deepEqual([out.task.watch?.id, out.task.watch?.state], [arm.id, A02.armed], 'the answer carries the arm: ' + json(out.task.watch))
  sameInstant(out.task.watch?.dueAt, expected.dueAt, 'the answer\'s dueAt')
  assert.deepEqual(othersOf(w.doc(), port.id), othersOf(doc, port.id), 'only the caller\'s card and the definitions change')
  return stored
}
/** A timer arm of delayMs at the current clock (expected dueAt = clock + delayMs). */
const armTimer = (w, port, delayMs, extra) => armsUnit(w, port, ownArgs(port, timer(delayMs), extra), { title: timer(delayMs).title, kind: A02.kind.timer, dueAt: w.now() + delayMs })

test('A02-U1 acceptance A02-1 (ST unarmed → armed): at a fixed clock the unarmed watching task\'s own Session submits {title, kind timer, delayMs 60000}: armed, dueAt exactly 60000 ms after the submit clock, the answer carries id, state and dueAt', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'acceptance 1')
  assert.equal(w.task(A.id).watch?.state ?? null, null, 'precondition: unarmed: ' + json(w.task(A.id).watch))
  w.advance(DATA.offsetMs)
  const clock = w.now()
  const stored = await armTimer(w, A, DATA.minuteMs)
  assert.equal(stored.watch.dueAt - clock, DATA.minuteMs, 'due one minute after the submit clock')
})

test('A02-U2 acceptance A02-2 (DT caller × path): B without taskId, with A\'s taskId, with its own work id; main\'s update naming A\'s hookId; main\'s write_watch_hook {taskId A}: refused, A\'s version, watch id, dueAt and definitions byte for byte unchanged; main\'s other paths unchanged', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'A')
  const armed = await armTimer(w, A, DATA.hourMs)
  const B = await ownCard(w, 'B work', { status: STATUS.inProgress })
  const C = await ownCard(w, 'C watching')
  const snapshot = () => armOf(w.task(A.id), w.doc().watchHooks)
  const before = snapshot()
  await refusedTable(w, B, [
    ['B without taskId', { hook: timer(DATA.minuteMs) }, A02.code.notOwned],
    ['B with A\'s taskId', ownArgs(A, timer(DATA.minuteMs)), A02.code.notOwned],
    ['B with A\'s taskId and A\'s version', ownArgs(A, timer(DATA.minuteMs), { expectedVersion: armed.version }), A02.code.notOwned],
    ['B with its own (work) taskId', ownArgs(B, timer(DATA.minuteMs)), A02.code.kindWatching, A02.field.taskId],
  ])
  await refusedTable(w, C, [['C (watching) with A\'s taskId', ownArgs(A, timer(DATA.minuteMs)), A02.code.notOwned]])
  const hookId = armed.watch.hookId
  await inputs([
    ['main\'s update with A\'s existing hookId', () => w.service.update({ id: A.id, status: STATUS.watching, watch: { hookId } })],
    ['main\'s update with A\'s hookId at A\'s version', () => w.service.update({ id: A.id, status: STATUS.watching, watch: { hookId }, expectedVersion: armed.version })],
    ['main\'s update arming C with A\'s hookId', () => w.service.update({ id: C.id, status: STATUS.watching, watch: { hookId } })],
    ['main\'s write_watch_hook check {taskId A}', () => w.service.checkWatchHook({ instruction: DATA.instruction, taskId: A.id })],
    ['main\'s write_watch_hook {taskId A} with a written definition', () => w.writeWatch({ taskId: A.id }, HOOK_DEF.timer('fbtest a02 main hook'))],
  ], (label, fn) => mainRefused(w, fn, A02.code.notOwned))
  assert.equal(snapshot(), before, 'A\'s version, watch id, dueAt and the definitions are unchanged')
  assert.equal(w.task(C.id).watch?.state ?? null, null, 'C is still unarmed')

  // write_watch_hook's earlier checks stay: a work card and an unknown id; without taskId it saves a definition only.
  await mainRefused(w, () => w.service.checkWatchHook({ instruction: DATA.instruction, taskId: B.id }), A02.code.kindWatching)
  await mainRefused(w, () => w.service.checkWatchHook({ instruction: DATA.instruction, taskId: DATA.unknownTask }), A02.code.notFound)
  const tasks = json(w.doc().tasks)
  const hooks = w.doc().watchHooks.length
  const saved = await w.writeWatch({}, HOOK_DEF.timer('fbtest a02 saved only'))
  assert.equal(saved?.ok, true, 'saving a definition alone: ' + json(saved))
  assert.deepEqual([json(w.doc().tasks), w.doc().watchHooks.length], [tasks, hooks + 1], 'a definition only, no card changed')
  await mainRefused(w, () => w.service.update({ id: C.id, status: STATUS.watching, watch: { hookId: saved.hook.id } }), A02.code.notOwned)

  // Main's other uses of taskboard_update are unchanged on a watching card.
  await w.ok({ id: A.id, note: DATA.note })
  await w.ok({ id: A.id, title: 'fbtest a02 A retitled' })
  const edited = w.task(A.id)
  assert.deepEqual([edited.note, edited.title, edited.watch.id, edited.watch.dueAt, edited.watch.state], [DATA.note, 'fbtest a02 A retitled', armed.watch.id, armed.watch.dueAt, A02.armed], 'edited, the arm kept')
  // C arms its own watch; A is untouched by it.
  const beforeC = armOf(w.task(A.id), null)
  await armTimer(w, C, DATA.minuteMs)
  assert.equal(armOf(w.task(A.id), null), beforeC, 'C\'s arm leaves A alone')
  await w.ok({ id: A.id, status: STATUS.dropped })
  assert.equal(w.task(A.id).status, STATUS.dropped, 'main still drops a watching card')
})

test('A02-U3 acceptance A02-3 (ST armed → armed): A replaces with delayMs 0 or an already past absolute time: no write, the original arm stays; a valid future time leaves exactly one current arm', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'replace')
  const first = await armTimer(w, A, DATA.minuteMs)
  w.advance(DATA.offsetMs)
  const keep = armOf(w.task(A.id), w.doc().watchHooks)
  await refusedTable(w, A, [
    ['delayMs 0', ownArgs(A, timer(0)), A02.code.invalidInput, A02.field.delayMs],
    ['an already past instant (ISO)', ownArgs(A, timeAt(isoZ(w.now() - DATA.hourMs))), A02.code.invalidInput, A02.field.at],
    ['an already past instant (epoch ms)', ownArgs(A, timeAt(w.now() - DATA.hourMs)), A02.code.invalidInput, A02.field.at],
  ])
  assert.equal(armOf(w.task(A.id), w.doc().watchHooks), keep, 'the original arm is still effective')
  const at = w.now() + DATA.dayMs
  const replaced = await armsUnit(w, A, ownArgs(A, timeAt(isoZ(at))), { title: timeAt(at).title, kind: A02.kind.time, dueAt: at })
  assert.notEqual(replaced.watch.id, first.watch.id, 'the new arm replaced the old one')
  assert.notEqual(replaced.watch.hookId, first.watch.hookId, 'with its own definition')
  assert.ok(!json(w.task(A.id)).includes(first.watch.id), 'the old arm id is gone from the card: exactly one current arm')
})

test('A02-U4 BVA delayMs: a positive safe integer; 0, −1, a fraction, a string, null, a boolean, MAX_SAFE_INTEGER + 1 and missing are refused on hook.delayMs; 1 is accepted with dueAt one ms after the clock', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'delay')
  const { delayMs: _gone, ...missing } = timer(1)
  await refusedTable(w, A, [
    ['0', ownArgs(A, timer(0)), A02.code.invalidInput, A02.field.delayMs],
    ['−1', ownArgs(A, timer(-1)), A02.code.invalidInput, A02.field.delayMs],
    ['1.5', ownArgs(A, timer(1.5)), A02.code.invalidInput, A02.field.delayMs],
    ['0.5', ownArgs(A, timer(0.5)), A02.code.invalidInput, A02.field.delayMs],
    ['the string "60000"', ownArgs(A, timer(String(DATA.minuteMs))), A02.code.invalidInput, A02.field.delayMs],
    ['null', ownArgs(A, timer(null)), A02.code.invalidInput, A02.field.delayMs],
    ['true', ownArgs(A, timer(true)), A02.code.invalidInput, A02.field.delayMs],
    ['MAX_SAFE_INTEGER + 1', ownArgs(A, timer(Number.MAX_SAFE_INTEGER + 1)), A02.code.invalidInput, A02.field.delayMs],
    // Infinity and NaN are not JSON values: DSH's tool boundary rejects them before the tool runs, so they are no input here.
    ['missing', ownArgs(A, missing), A02.code.invalidInput, [A02.field.delayMs, A02.field.hook]],
  ])
  w.advance(DATA.offsetMs)
  const stored = await armTimer(w, A, 1)
  assert.equal(stored.watch.dueAt, w.now() + 1, 'due 1 ms after the clock')
})

test('A02-U5 BVA/EP at: strictly later than the write\'s clock, with a zone or as epoch ms; now − 1, now, a zoneless ISO, garbage, empty, null, a boolean and missing are refused on hook.at; now + 1 (ISO Z and epoch) and a +13:00 offset are accepted with dueAt that instant', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'at')
  w.advance(DATA.offsetMs)
  const now = w.now()
  const { at: _gone, ...missing } = timeAt(isoZ(now + DATA.hourMs))
  await refusedTable(w, A, [
    ['now − 1 ms (ISO Z)', ownArgs(A, timeAt(isoZ(now - 1))), A02.code.invalidInput, A02.field.at],
    ['now (ISO Z)', ownArgs(A, timeAt(isoZ(now))), A02.code.invalidInput, A02.field.at],
    ['now (+13:00)', ownArgs(A, timeAt(isoAt(now, DATA.plus13Minutes, DATA.plus13))), A02.code.invalidInput, A02.field.at],
    ['now (epoch ms)', ownArgs(A, timeAt(now)), A02.code.invalidInput, A02.field.at],
    ['now − 1 (epoch ms)', ownArgs(A, timeAt(now - 1)), A02.code.invalidInput, A02.field.at],
    ['a future ISO without a zone', ownArgs(A, timeAt(zoneless(now + DATA.dayMs))), A02.code.invalidInput, A02.field.at],
    ['not a date', ownArgs(A, timeAt('fbtest tomorrow')), A02.code.invalidInput, A02.field.at],
    ['empty', ownArgs(A, timeAt('')), A02.code.invalidInput, A02.field.at],
    ['null', ownArgs(A, timeAt(null)), A02.code.invalidInput, A02.field.at],
    ['true', ownArgs(A, timeAt(true)), A02.code.invalidInput, A02.field.at],
    ['missing', ownArgs(A, missing), A02.code.invalidInput, [A02.field.at, A02.field.hook]],
  ])
  const title = timeAt(0).title
  await armsUnit(w, A, ownArgs(A, timeAt(isoZ(now + 1))), { title, kind: A02.kind.time, dueAt: now + 1 })
  await armsUnit(w, A, ownArgs(A, timeAt(now + 1)), { title, kind: A02.kind.time, dueAt: now + 1 })
  const later = now + DATA.dayMs
  await armsUnit(w, A, ownArgs(A, timeAt(isoAt(later, DATA.plus13Minutes, DATA.plus13))), { title, kind: A02.kind.time, dueAt: later })
})

test('A02-U6 BVA/EP title: 1–200 characters after trimming; empty, blank, 201, 201 inside padding, a number and missing are refused on hook.title; 1, 200 and 200 inside padding are accepted', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'title')
  const { title: _gone, ...missing } = timer(DATA.minuteMs)
  await refusedTable(w, A, [
    ['empty', ownArgs(A, timer(DATA.minuteMs, '')), A02.code.invalidInput, A02.field.title],
    ['blank', ownArgs(A, timer(DATA.minuteMs, DATA.blank)), A02.code.invalidInput, A02.field.title],
    ['201 characters', ownArgs(A, timer(DATA.minuteMs, titleOf(A02.titleMax + 1))), A02.code.invalidInput, A02.field.title],
    ['201 characters inside padding', ownArgs(A, timer(DATA.minuteMs, '  ' + titleOf(A02.titleMax + 1) + ' ')), A02.code.invalidInput, A02.field.title],
    ['a number', ownArgs(A, timer(DATA.minuteMs, 42)), A02.code.invalidInput, A02.field.title],
    ['missing', ownArgs(A, missing), A02.code.invalidInput, [A02.field.title, A02.field.hook]],
  ])
  for (const title of ['x', titleOf(A02.titleMax)]) await armsUnit(w, A, ownArgs(A, timer(DATA.minuteMs, title)), { title, kind: A02.kind.timer, dueAt: w.now() + DATA.minuteMs })
  // 200 characters inside padding: accepted (the bound applies after trimming); the stored title is not asserted here.
  const padded = await answer(() => A.watch(ownArgs(A, timer(DATA.minuteMs, '  ' + titleOf(A02.titleMax) + ' \n'))))
  assert.equal(padded?.ok, true, '200 inside padding: ' + json(padded))
  assert.equal(w.task(A.id).watch.title.trim(), titleOf(A02.titleMax))
})

test('A02-U7 EP hook shape: missing, null, a string, an array or a number → hook; kind poll, taskDone, Timer, empty or missing → hook.kind; a member another kind owns or none owns → hook', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'shape')
  const valid = timer(DATA.minuteMs)
  const { kind: _gone, ...noKind } = valid
  await refusedTable(w, A, [
    ['hook missing', { taskId: A.id }, A02.code.invalidInput, A02.field.hook],
    ['hook null', ownArgs(A, null), A02.code.invalidInput, A02.field.hook],
    ['hook a string', ownArgs(A, 'in a minute'), A02.code.invalidInput, A02.field.hook],
    ['hook an array', ownArgs(A, [valid]), A02.code.invalidInput, A02.field.hook],
    ['hook a number', ownArgs(A, DATA.minuteMs), A02.code.invalidInput, A02.field.hook],
    ['kind poll', ownArgs(A, { title: valid.title, kind: 'poll', intervalMs: DATA.minuteMs, script: DATA.script }), A02.code.invalidInput, A02.field.kind],
    ['kind poll (bare)', ownArgs(A, { ...valid, kind: 'poll' }), A02.code.invalidInput, A02.field.kind],
    ['kind taskDone', ownArgs(A, { title: valid.title, kind: 'taskDone' }), A02.code.invalidInput, A02.field.kind],
    ['kind Timer (case differs)', ownArgs(A, { ...valid, kind: 'Timer' }), A02.code.invalidInput, A02.field.kind],
    ['kind empty', ownArgs(A, { ...valid, kind: '' }), A02.code.invalidInput, A02.field.kind],
    ['kind missing', ownArgs(A, noKind), A02.code.invalidInput, [A02.field.kind, A02.field.hook]],
    ['timer with at', ownArgs(A, { ...valid, at: isoZ(w.now() + DATA.dayMs) }), A02.code.invalidInput, A02.field.hook],
    ['timer with script', ownArgs(A, { ...valid, script: DATA.script }), A02.code.invalidInput, A02.field.hook],
    ['timer with intervalMs', ownArgs(A, { ...valid, intervalMs: DATA.minuteMs }), A02.code.invalidInput, A02.field.hook],
    ['timer with its own id', ownArgs(A, { ...valid, id: DATA.unknownHook }), A02.code.invalidInput, A02.field.hook],
    ['timer with a hookId', ownArgs(A, { ...valid, hookId: DATA.unknownHook }), A02.code.invalidInput, A02.field.hook],
    ['timer with a taskId', ownArgs(A, { ...valid, taskId: A.id }), A02.code.invalidInput, A02.field.hook],
    ['time with delayMs', ownArgs(A, { ...timeAt(isoZ(w.now() + DATA.dayMs)), delayMs: DATA.minuteMs }), A02.code.invalidInput, A02.field.hook],
  ])
  await armTimer(w, A, DATA.minuteMs)
})

test('A02-U8 EP arguments: id, status, author, sessionId, watch, hookId and note are invalid-input naming the key; nothing written', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'args')
  const hook = timer(DATA.minuteMs)
  await refusedTable(w, A, [
    ['id', ownArgs(A, hook, { id: A.id }), A02.code.invalidInput, 'id'],
    ['status watching', ownArgs(A, hook, { status: STATUS.watching }), A02.code.invalidInput, 'status'],
    ['status dropped', ownArgs(A, hook, { status: STATUS.dropped }), A02.code.invalidInput, 'status'],
    ['author', ownArgs(A, hook, { author: A.agent.id }), A02.code.invalidInput, 'author'],
    ['sessionId', ownArgs(A, hook, { sessionId: A.agent.id }), A02.code.invalidInput, 'sessionId'],
    ['watch', ownArgs(A, hook, { watch: { hookId: DATA.unknownHook } }), A02.code.invalidInput, 'watch'],
    ['hookId', ownArgs(A, hook, { hookId: DATA.unknownHook }), A02.code.invalidInput, 'hookId'],
    ['note', ownArgs(A, hook, { note: DATA.note }), A02.code.invalidInput, 'note'],
  ])
  await armTimer(w, A, DATA.minuteMs)
})

test('A02-U9 ST/DT card state: expectedVersion v − 1 and v + 1 are stale, v arms; a dropped card is TASK_CLOSED and a work card TASK_KIND_WATCHING on taskId; a fired watch is re-armed with a new id', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'state')
  const v = w.task(A.id).version
  await refusedTable(w, A, [
    ['expectedVersion v − 1', ownArgs(A, timer(1), { expectedVersion: v - 1 }), A02.code.stale],
    ['expectedVersion v + 1', ownArgs(A, timer(1), { expectedVersion: v + 1 }), A02.code.stale],
  ])
  // ST armed → fired → armed: a 1 ms timer fires one ms later; the own Session re-arms it.
  const first = await armTimer(w, A, 1, { expectedVersion: v })
  await w.tick(1)
  const fired = w.task(A.id)
  assert.deepEqual([fired.status, fired.watch?.state, fired.watch?.id], [STATUS.watching, A02.fired, first.watch.id], 'precondition: the watch fired: ' + json(fired.watch))
  const rearmed = await armTimer(w, A, DATA.hourMs, { expectedVersion: fired.version })
  assert.notEqual(rearmed.watch.id, first.watch.id, 'a new arm id')

  const closed = await ownCard(w, 'dropped')
  await w.ok({ id: closed.id, status: STATUS.dropped })
  const work = await ownCard(w, 'work', { status: STATUS.inProgress })
  const blocked = await ownCard(w, 'blocked work', { status: STATUS.blocked, block: { reason: 'fbtest a02 wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } } })
  await inputs([
    ['a dropped watching card', closed, A02.code.closed, A02.field.taskId],
    ['an in_progress work card', work, A02.code.kindWatching, A02.field.taskId],
    ['a blocked work card', blocked, A02.code.kindWatching, A02.field.taskId],
  ], (label, port, code, field) => refusedUnit(w, port, ownArgs(port, timer(DATA.minuteMs)), code, field))
  // A card the board does not hold, though a (misrouted) identity names it.
  const nowhere = ownPort(w, DATA.unknownTask)
  await refusedUnit(w, nowhere, ownArgs(nowhere, timer(DATA.minuteMs)), [A02.code.notFound, A02.code.notOwned])
})

test('A02-U10 DT binding: the identity names the card but its latest persisted binding is another Session (bound elsewhere, unbound, or changed in the stored board) → task-not-owned, nothing written; the Session the board binds arms it', async (t) => {
  const w = await v4World(t)
  const A = await ownCard(w, 'bound A')
  await armTimer(w, A, DATA.hourMs)
  const keep = armOf(w.task(A.id), w.doc().watchHooks)
  const intruder = ownPort(w, A.id, DATA.session('intruder'))
  await refusedUnit(w, intruder, ownArgs(A, timer(DATA.minuteMs)), A02.code.notOwned)
  assert.equal(armOf(w.task(A.id), w.doc().watchHooks), keep, 'A unchanged')

  const unboundId = await w.addOne('fbtest a02 unbound', { kind: KIND.watching, status: STATUS.watching })
  await w.stop()
  const unbound = ownPort(w, unboundId)
  await refusedUnit(w, unbound, ownArgs(unbound, timer(DATA.minuteMs)), A02.code.notOwned)
  assert.equal(w.task(unboundId).watch?.state ?? null, null, 'still unarmed')

  // The persisted binding changed (seeded: the stored card now names another Session); a cold board reads it.
  const doc = JSON.parse(json(w.doc()))
  const card = doc.tasks.find((x) => x.id === A.id)
  assert.equal(card.taskSessionId, A.agent.id, 'precondition: the stored card carries its binding: ' + json(Object.keys(card)))
  card.taskSessionId = DATA.session('successor')
  const cold = await v4World(t, { doc })
  assert.equal(cold.service.taskPort.taskSessionIdFor(A.id), DATA.session('successor'), 'precondition: the cold board reads the new binding')
  const former = ownPort(cold, A.id, A.agent.id)
  await refusedUnit(cold, former, ownArgs(A, timer(DATA.minuteMs)), A02.code.notOwned)
  const successor = ownPort(cold, A.id, DATA.session('successor'))
  await armTimer(cold, successor, DATA.minuteMs)
})

// ---------------------------------------------------------------------------------- system world (acceptance)

const world = sharedWorld('tb-a02', { env: DATA.worldEnv })

/** A watching card made by main's taskboard_add, bound to a new task Session as core makes one: {id, session}. */
async function watchingTask(tb, label) {
  const id = (await tb.ok(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title(label), kind: SYS_KIND.watching, status: SYS_STATUS.watching }] })).created[0].id
  return { id, session: await taskSession(tb, id) }
}
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}
/** One tool executed in a Session's scope: {value} or {threw} (the S02 guard throws its refusal). */
async function ownTool(tb, sessionId, name, args) {
  const out = await tb.call('tool', { sessionId, name, args })
  assert.ok(!out.missing, name + ' is registered in the Session')
  return out
}
function refusedOut(out, code, field) {
  if (out.threw) return assert.equal(out.threw.code, code, 'thrown refusal: ' + json(out.threw))
  assertRefusal(out.value, code, field)
}
const storedCard = async (tb, id) => (await tb.storedBoard()).tasks.find((x) => x.id === id)
const storedArm = async (tb, id) => armOf(await storedCard(tb, id), (await tb.storedBoard()).watchHooks)
/** t arms hook through its own tool: the answer {ok, task} with the arm; answers the stored card. */
async function armed(tb, t, hook) {
  const hooks = (await tb.storedBoard()).watchHooks?.length ?? 0
  const out = await ownTool(tb, t.session, A02.tool, { taskId: t.id, hook })
  assert.ok(!out.threw, 'not thrown: ' + json(out.threw))
  assertAnswer(out.value)
  const card = await storedCard(tb, t.id)
  assert.deepEqual([card.status, card.watch?.state, card.watch?.kind, card.watch?.title], [SYS_STATUS.watching, A02.armed, hook.kind, hook.title], json(card.watch))
  assert.ok(String(card.watch.id).startsWith(A02.armPrefix) && String(card.watch.hookId).startsWith(A02.hookPrefix), json(card.watch))
  assert.deepEqual([out.value.task.watch?.id, out.value.task.watch?.state], [card.watch.id, A02.armed], 'the answer carries the arm: ' + json(out.value.task.watch))
  sameInstant(out.value.task.watch?.dueAt, card.watch.dueAt, 'the answer\'s dueAt')
  const board = await tb.storedBoard()
  assert.equal(board.watchHooks.length, hooks + 1, 'one new definition')
  assert.ok(board.watchHooks.some((h) => h.id === card.watch.hookId), 'the arm\'s definition is saved')
  const read = await ownTool(tb, t.session, A02.read, { taskId: t.id })
  assert.deepEqual(out.value.task, read.value?.task, 'the answer is the card taskboard_read_own shows')
  return card
}

row(world, 'A02-1', 'own timer', 'ST unarmed → armed: a watching card created by taskboard_add and bound to its own task Session arms {title, kind timer, delayMs 60000} through taskboard_watch_own: stored armed, dueAt − armedAt = 60000, the answer carries id, state and dueAt; the tool is declared {taskId, hook, expectedVersion} and offered to task Sessions only', async (tb) => {
  const A = await watchingTask(tb, 'a02 A')
  assert.equal((await storedCard(tb, A.id)).watch?.state ?? null, null, 'precondition: unarmed')
  const card = await armed(tb, A, timer(DATA.minuteMs, 'fbtest a02 in a minute'))
  assert.equal(card.watch.dueAt - card.watch.armedAt, DATA.minuteMs, 'due one minute after the write: ' + json(card.watch))
  const params = await tb.call('toolParameters', { sessionId: A.session, name: A02.tool })
  assert.deepEqual(Object.keys(params?.properties ?? {}).sort(), [...A02.parameters], json(params))
  const names = [...TOOLS, A02.tool]
  const visible = await tb.call('visibleTools', { sessionId: A.session, names })
  assert.deepEqual(visible, Object.fromEntries(names.map((n) => [n, n === A02.tool || n === TOOL.step])), 'a task: the own watch and its own step (B07), no other management tool')
  assert.equal((await tb.call('visibleTools', { sessionId: tb.manager, names: [A02.tool] }))[A02.tool], false, 'main has no own watch')
  assert.ok((await tb.call('coreTaskRoles')).taskTools.includes(A02.tool), 'registered through taskTools.register')
})

row(world, 'A02-2', 'nobody else arms A', 'DT: B (own Session) without taskId and with A\'s taskId; B forcing main\'s update with A\'s hookId; main\'s update with A\'s hookId; main\'s write_watch_hook {taskId A} (no subagent call): all refused; A\'s version, watch id, dueAt and the stored definitions are byte for byte unchanged; write_watch_hook keeps TASK_KIND_WATCHING, not-found and saving alone', async (tb) => {
  const A = await watchingTask(tb, 'a02 A')
  const B = await watchingTask(tb, 'a02 B')
  const card = await armed(tb, A, timer(DATA.dayMs, 'fbtest a02 A hook'))
  await tb.quiet()
  const keep = await storedArm(tb, A.id)
  const children = async () => (await tb.call('fakeWatchCalls')).length
  await tb.call('fakeWatchOutput', { output: WATCH.armedOutput('fbtest a02 never used') })
  const calls = await children()
  await inputs([
    ['B without taskId', () => ownTool(tb, B.session, A02.tool, { hook: timer(DATA.minuteMs) }), A02.code.required],
    ['B with A\'s taskId', () => ownTool(tb, B.session, A02.tool, { taskId: A.id, hook: timer(DATA.minuteMs) }), A02.code.notOwned],
    ['B forcing main\'s update with A\'s hookId', () => tb.call('tool', { sessionId: tb.manager, name: TOOL.update, args: { id: A.id, status: SYS_STATUS.watching, watch: { hookId: card.watch.hookId } }, asSessionId: B.session }), A02.code.notManager],
    ['main\'s update with A\'s hookId', () => tb.call('tool', { sessionId: tb.manager, name: TOOL.update, args: { id: A.id, status: SYS_STATUS.watching, watch: { hookId: card.watch.hookId } } }), A02.code.notOwned],
    ['main\'s write_watch_hook {taskId A}', () => tb.call('tool', { sessionId: tb.manager, name: TOOL.writeWatchHook, args: { instruction: DATA.instruction, taskId: A.id } }), A02.code.notOwned],
  ], async (label, call, code) => {
    refusedOut(await call(), code)
    assert.equal(await storedArm(tb, A.id), keep, 'A\'s version, watch id, dueAt and the definitions unchanged')
  })
  assert.equal(await children(), calls, 'no write_watch_hook subagent ran')
  assert.equal((await storedCard(tb, B.id)).watch?.state ?? null, null, 'B is unarmed')

  const work = await tb.addBlocked(FIXTURE.title('a02 work'))
  await inputs([
    ['a work card', { instruction: DATA.instruction, taskId: work }, A02.code.kindWatching],
    ['an unknown id', { instruction: DATA.instruction, taskId: DATA.unknownTask }, A02.code.notFound],
  ], async (label, args, code) => {
    assertRefusal(await tb.tool(TOOL.writeWatchHook, args), code)
    assert.equal(await children(), calls, 'no subagent ran')
  })
  const tasks = json((await tb.storedBoard()).tasks.map(({ id, version, watch }) => ({ id, version, watch })))
  const saved = await tb.ok(TOOL.writeWatchHook, { instruction: DATA.instruction })
  assert.ok(String(saved.hook?.id).startsWith(A02.hookPrefix), 'a definition: ' + json(saved))
  const after = await tb.storedBoard()
  assert.ok(after.watchHooks.some((h) => h.id === saved.hook.id), 'saved')
  assert.equal(json(after.tasks.map(({ id, version, watch }) => ({ id, version, watch }))), tasks, 'no card changed')
})

row(world, 'A02-3', 'replace', 'ST armed → armed: A replaces with delayMs 0 and with an already past instant: refused, nothing written, the original arm stays; then a future instant: exactly one current arm (new id, kind time, dueAt that instant)', async (tb) => {
  const A = await watchingTask(tb, 'a02 replace')
  const first = await armed(tb, A, timer(DATA.dayMs, 'fbtest a02 first'))
  const keep = await storedArm(tb, A.id)
  await inputs([
    ['delayMs 0', timer(0), A02.field.delayMs],
    ['an already past instant', timeAt(isoZ(Date.now() - DATA.hourMs)), A02.field.at],
  ], async (label, hook, field) => {
    refusedOut(await ownTool(tb, A.session, A02.tool, { taskId: A.id, hook }), A02.code.invalidInput, field)
    assert.equal(await storedArm(tb, A.id), keep, 'nothing written: the original arm is effective')
  })
  const at = Date.now() + DATA.dayMs
  const replaced = await armed(tb, A, timeAt(isoZ(at), 'fbtest a02 at a time'))
  assert.equal(replaced.watch.dueAt, at, 'due at that instant')
  assert.notEqual(replaced.watch.id, first.watch.id, 'a new arm')
  assert.ok(!json(replaced).includes(first.watch.id), 'exactly one current arm')
})
