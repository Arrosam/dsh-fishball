/**
 * S04 (异步首条任务简报 / the async first brief), fishball-core's half: `fishballInstance.taskSessions.create({taskId,
 * brief})`, the board's only way to start a task, in a booted DSH with core (real Agents, presets, DSH's compaction,
 * session logs, the scripted model; manager/task-brief-world.mjs is the child side). Written from the split task's
 * requirements only; core's src/ is a black box reached through fishballInstance and DSH's public surfaces.
 *
 * Requirement facts restated (never read from the implementation):
 * - Only the board producer (package fishball-taskboard) may call; another caller is refused with code 'wake-invalid'
 *   before any Session exists.
 * - request = {taskId, brief}. taskId: a non-blank string that is exactly one path segment (not '.', not '..', no '/'
 *   or '\\'); brief: a non-empty array. Otherwise a TypeError before any Session exists, nothing bound or delivered. A
 *   `cwd` member is ignored: the Session's folder is <profileContext.home>/fishball/tasks/<taskId> (made when missing,
 *   the header records its canonical spelling); different tasks get different folders.
 * - Creation is the S01/S03 path: a blank ordinary Session under preset 'fishball-task', the task role setup run with
 *   {role: 'task', sessionId, taskId}.
 * - Then core binds the card through the board's port (fishballInstance.taskPort.register): bindTaskSession({taskId,
 *   taskSessionId}) exactly once. {ok: true} → delivery. {ok: false, code} → create rejects with that .code. No port, or
 *   a port without bindTaskSession → 'task-session-unavailable'. A malformed answer or a throwing/rejecting
 *   bindTaskSession → 'task-session-unbound'. On every rejection the new Agent is disposed and nothing is delivered.
 * - (2026-12-18, after review) A bind that answered {ok: true} but whose brief DSH refuses to take (the followup
 *   throws) rejects with code 'task-brief-undelivered'; the card stays bound.
 * - Delivery: exactly one ordinary follow-up {id: 'fb_brief_' + taskId, role: 'user', content: brief (same blocks, same
 *   order), source: {kind: 'fishball-task-brief', taskId}}: not owner input, not system prompt or runtime context, never
 *   sent again (a later turn or a compaction re-injects nothing). It is the Session's first user message. create
 *   answers {sessionId, handle} right after handing it over, never waiting for the model turn.
 * - Concurrent creates are independent: each Session's first user message carries only its own brief.
 *
 * Assumptions (ambiguities of the contract, stated rather than read from the code):
 * - DSH 0.3 may log its own runtime-context snapshot as a user message (source kind 'runtime-context'); "first user
 *   message" is read as the first one of any other source, with only runtime-context messages before it.
 * - Only the array level of `brief` is partitioned (absent, non-array, empty); the shape of each block is DSH's.
 * - The order of the caller check and the request check is not specified, so a non-board caller is tried with valid
 *   requests only; an {ok: false} answer without a code, and a non-function bindTaskSession, are not tried.
 * - The task role setup runs before the bind (creation precedes binding).
 * - DSH refusing the followup is simulated by making the new Agent's own followup throw once the bind is answered ok
 *   (no public DSH switch refuses it); whether that Agent is then disposed is not specified, so it is not asserted.
 *
 * Techniques: EP/BVA (taskId segment classes and boundaries such as '.', '..', '...', '.x', 'x.', padded and unicode
 * ids; brief classes; cwd classes), decision tables (caller; port kind × answer), state transitions (created → bound →
 * brief handed over → first turn → later turn → compaction → later turn; created → refused bind → disposed), and
 * concurrency (two tasks at once; create answered while the model call is held open).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'

const S04 = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'task-brief-world.mjs'),
  board: 'fishball-taskboard',
  /** Other producers: a fixture package and two real Fishball members that are not the board. */
  nonBoard: Object.freeze(['fbtest-s04-other', 'fishball-heartbeat', 'fishball-consultant']),
  preset: 'fishball-task', prefix: 'session-fishball-task-',
  briefKind: 'fishball-task-brief', briefIdPrefix: 'fb_brief_', userRole: 'user', ownerKind: 'user',
  /** DSH 0.3's runtime-context snapshot (dsh-agent-loop), a user message of its own source (see Assumptions). */
  runtimeKind: 'runtime-context',
  userMessage: 'user/message', compactionEvent: 'compaction/', role: 'task',
  code: Object.freeze({ invalid: 'wake-invalid', unavailable: 'task-session-unavailable', unbound: 'task-session-unbound', undelivered: 'task-brief-undelivered' }),
  /** The world's port kinds (task-brief-world.mjs S04_WORLD.port) and its IPC stand-ins. */
  port: Object.freeze({ none: 'none', noBind: 'no-bind', ok: 'ok', refuse: 'refuse', malformed: 'malformed', throws: 'throws', rejects: 'rejects', okRefusedFollowup: 'ok-refused-followup' }),
  omit: Object.freeze({ request: 'request', taskId: 'taskId', brief: 'brief' }),
  undefinedValue: '$undefined',
  responseKeys: Object.freeze(['handle', 'sessionId']),
  bindKeys: Object.freeze(['taskId', 'taskSessionId']),
  /** Test data: board refusal codes a port may answer (any non-empty code is passed through). */
  refusals: Object.freeze([['TASK_NOT_FOUND', 'taskId'], ['fbtest-s04-refused', undefined]]),
  /** Harness timing only: how long a refused create's Session is watched for a late delivery or model request. */
  quietMs: 2_000,
  /** Harness bound: a create that waited for the (held) model turn is still pending after this. */
  answerMs: 20_000,
  /** Harness data: owner turns padded so DSH's manual compaction has a useful range. */
  pad: Object.freeze({ turns: 3, text: 'fbtest-s04 compaction filler line. ', repeat: 400 }),
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
const json = (value) => JSON.stringify(value)
const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 's04:' + label + ':' + crypto.randomUUID()
const taskIdOf = (label) => 'fbtest-s04-' + label + '-' + short()
const text = (value) => ({ type: 'text', text: value })
/** A brief of three text blocks (multi-line, unicode, padded); `marker` appears once, in its first block. */
function briefOf(label) {
  const mark = marker(label)
  return { mark, blocks: [text('Fishball task brief ' + mark + '\nGoal: do ' + label), text('\n验收：第二块\n'), text('  trailing block ' + label + '  ')] }
}
const count = (haystack, needle) => String(haystack).split(needle).length - 1
const userMessages = (events) => events.filter((e) => e.type === S04.userMessage)
const briefsOf = (events) => userMessages(events).filter((e) => e.data?.source?.kind === S04.briefKind)
const taskIdentity = (sessionId, taskId) => ({ role: S04.role, sessionId, taskId })

/** One world for the file: main activated (with a marker turn), the recording task setup, a port answering ok. */
const W = { marks: [] }
before(async () => {
  W.h = await bootCore(undefined, { extension: S04.extension })
  W.cwd = (await W.h.call('info')).cwd
  W.mainId = (await W.h.call('ensure')).id
  W.mainMark = marker('main')
  await W.h.call('turn', { sessionId: W.mainId, text: W.mainMark })
  assert.equal(await W.h.call('s04Setup'), true, 'harness: the recording task setup')
  assert.deepEqual(await W.h.call('s04Port', { kind: S04.port.ok }), { ok: true }, 'harness: the board stand-in port')
})
after(() => W.h?.stop())

const call = (op, args) => W.h.call(op, args)
const logOf = (sessionId) => call('logEvents', { sessionId })
const setPort = async (kind, extra = {}) => assert.deepEqual(await call('s04Port', { kind, ...extra }), { ok: true }, 'harness: port ' + kind)
/** A board create of {taskId, brief} (plus `extra` IPC members); remembers the brief marker for the main-log check. */
async function create(taskId, brief, extra = {}) {
  if (brief?.mark) W.marks.push(brief.mark)
  return call('s04Create', { taskId, brief: brief?.blocks, ...extra })
}

/** A fulfilled create: {sessionId, handle} with a fresh fishball-task id that is the live handle.agent. */
function assertCreated(out, where) {
  const o = out.outcome
  assert.equal(o.status, 'fulfilled', where + ': ' + json(out))
  assert.ok(o.sessionId.startsWith(S04.prefix), where + ': id ' + o.sessionId)
  assert.ok(S04.responseKeys.every((k) => o.keys.includes(k)), where + ': {sessionId, handle}: ' + o.keys)
  assert.equal(o.agentId, o.sessionId, where + ': handle.agent.id')
  assert.equal(o.registered, true, where + ': DSH registers handle.agent')
  assert.equal(o.disposable, true, where + ': handle.dispose')
  return o.sessionId
}
/** Refused before any Session: no Agent was created, none is live, nothing was bound, no setup ran. */
function assertNothing(out, where) {
  assert.equal(out.outcome.status, 'rejected', where + ': ' + json(out))
  assert.deepEqual(out.created, [], where + ': an Agent was created')
  assert.equal(out.liveAfter, out.liveBefore, where + ': live Agents')
  assert.deepEqual(out.binds, [], where + ': the port was asked')
  assert.deepEqual(out.setups, [], where + ': a task setup ran')
}
/** The header of an ordinary, parentless fishball-task Session in the task folder of `taskId` (canonical spelling). */
async function assertTaskHeader(sessionId, taskId, where) {
  const header = await call('header', { sessionId })
  assert.ok(header, where + ': a durable header')
  assert.equal(header.agentPreset, S04.preset, where + ': agentPreset')
  assert.equal(Object.hasOwn(header, 'parentSession'), false, where + ': no parent')
  const dir = await call('s04TaskDir', { taskId })
  assert.equal(dir.isDir, true, where + ': the task folder ' + dir.dir + ' exists')
  assert.equal(header.cwd, dir.real, where + ': header cwd is <home>/fishball/tasks/<taskId> (canonical)')
  return dir
}
/** The brief message as the contract states it. */
const expectedBrief = (taskId, blocks) => ({ id: S04.briefIdPrefix + taskId, role: S04.userRole, content: blocks, source: { kind: S04.briefKind, taskId } })
/** The Session's first user message (only runtime-context snapshots may precede it) is exactly the brief, and the only brief. */
function assertFirstBrief(events, taskId, blocks, where) {
  const users = userMessages(events)
  const first = users.findIndex((e) => e.data?.source?.kind !== S04.runtimeKind)
  assert.ok(first >= 0, where + ': the log holds a user message: ' + json(users.map((e) => e.data?.source)))
  const m = users[first].data
  assert.deepEqual({ id: m.id, role: m.role, content: m.content, source: m.source }, expectedBrief(taskId, blocks), where + ': the first user message is the brief')
  assert.equal(briefsOf(events).length, 1, where + ': exactly one brief message')
}
/** A Session that was refused at the bind: never delivered to, never asked the model (watched for S04.quietMs). */
async function assertUndelivered(sessionId, mark, requestsFrom, where) {
  await new Promise((resolve) => setTimeout(resolve, S04.quietMs))
  const events = await logOf(sessionId)
  assert.deepEqual(briefsOf(events), [], where + ': a brief was delivered')
  assert.ok(!json(events).includes(mark), where + ': the brief text reached the log')
  assert.deepEqual(await call('s04Requests', { sessionId, from: requestsFrom }), [], where + ': the model was asked')
}

// Decision table caller: only the board producer creates.
test('S04 DT caller: a non-board producer is refused wake-invalid before any Session (no Agent, no bind, no setup); the board creates', OPTIONS, async () => {
  await setPort(S04.port.ok)
  for (const caller of S04.nonBoard) {
    const taskId = taskIdOf('caller')
    const out = await create(taskId, briefOf('caller-' + caller), { caller })
    assertNothing(out, caller)
    assert.equal(out.outcome.code, S04.code.invalid, caller + ': ' + json(out.outcome))
  }
  const control = await create(taskIdOf('caller-control'), briefOf('caller-control'))
  assertCreated(control, 'control: the board')
})

// EP/BVA taskId: only a non-blank single path segment is valid.
const INVALID_TASK_IDS = Object.freeze([
  ['absent', { omit: [S04.omit.taskId] }], ['empty', { taskId: '' }], ['one space', { taskId: ' ' }], ['whitespace', { taskId: ' \t\n ' }],
  ["'.'", { taskId: '.' }], ["'..'", { taskId: '..' }], ['a/b', { taskId: 'a/b' }], ['a\\b', { taskId: 'a\\b' }],
  ["'/'", { taskId: '/' }], ["'\\'", { taskId: '\\' }], ['trailing /', { taskId: 'task/' }], ['leading /', { taskId: '/task' }],
  ['../escape', { taskId: '../escape' }], ['absolute path', { taskId: '/tmp/fbtest-s04' }],
  ['number', { taskId: 7 }], ['null', { taskId: null }], ['boolean', { taskId: true }], ['object', { taskId: {} }], ['array of an id', { taskId: ['task-x'] }],
])
test('S04 EP/BVA taskId: absent, blank, non-string, \'.\', \'..\' or containing / or \\ → TypeError before any Session, nothing bound', OPTIONS, async () => {
  await setPort(S04.port.ok)
  for (const [label, row] of INVALID_TASK_IDS) {
    const brief = briefOf('bad-id')
    const out = await call('s04Create', { brief: brief.blocks, ...row })
    assertNothing(out, 'taskId ' + label)
    assert.equal(out.outcome.isTypeError, true, 'taskId ' + label + ': TypeError: ' + json(out.outcome))
  }
  const out = await call('s04Create', { omit: [S04.omit.request] })
  assertNothing(out, 'no request')
  assert.equal(out.outcome.isTypeError, true, 'no request: TypeError: ' + json(out.outcome))
})

test('S04 EP/BVA taskId: one segment (\'x\', \'...\', \'.x\', \'x.\', padded, unicode, board-shaped) creates in <home>/fishball/tasks/<taskId>, one folder per task; an existing folder is used', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const suffix = short()
  // Exact boundary spellings: the world's home is fresh, so each folder is new.
  const valid = ['x', '...', '.x', 'x.', ' x ', 'タスク-' + suffix, 't_00000000-0000-4000-8000-' + suffix + '0000']
  const existing = 'existing-' + suffix
  const made = await call('s04Mkdir', { dir: (await call('s04TaskDir', { taskId: existing })).dir })
  const dirs = new Set()
  for (const taskId of [...valid, existing]) {
    const out = await create(taskId, briefOf('valid-id'))
    const id = assertCreated(out, 'taskId ' + json(taskId))
    const dir = await assertTaskHeader(id, taskId, 'taskId ' + json(taskId))
    dirs.add(dir.real)
    if (taskId === existing) assert.equal(dir.real, made, 'the existing folder is the task\'s')
    assert.equal(out.binds.length, 1, 'taskId ' + json(taskId) + ': one bind')
  }
  assert.equal(dirs.size, valid.length + 1, 'different tasks get different folders: ' + json([...dirs]))
})

// EP brief: only a non-empty array is valid.
const INVALID_BRIEFS = Object.freeze([
  ['absent', { omit: [S04.omit.brief] }], ['null', { brief: null }], ['empty array', { brief: [] }], ['a string', { brief: 'do the task' }],
  ['one block, not an array', { brief: text('do the task') }], ['number', { brief: 1 }], ['boolean', { brief: true }], ['empty object', { brief: {} }],
])
test('S04 EP/BVA brief: absent, null, [], a string, a lone block or another non-array → TypeError before any Session; one block and several blocks create', OPTIONS, async () => {
  await setPort(S04.port.ok)
  for (const [label, row] of INVALID_BRIEFS) {
    const out = await call('s04Create', { taskId: taskIdOf('bad-brief'), ...row })
    assertNothing(out, 'brief ' + label)
    assert.equal(out.outcome.isTypeError, true, 'brief ' + label + ': TypeError: ' + json(out.outcome))
  }
  const one = { mark: marker('one-block') }
  one.blocks = [text('single block ' + one.mark)]
  for (const [label, brief] of [['one block (lower bound)', one], ['three blocks', briefOf('three-blocks')]]) {
    const taskId = taskIdOf('brief')
    const id = assertCreated(await create(taskId, brief), label)
    await call('s04FirstTurn', { sessionId: id })
    assertFirstBrief(await logOf(id), taskId, brief.blocks, label)
  }
})

// EP cwd: a request cwd of any class is ignored.
test('S04 EP cwd: an absolute, relative or non-string cwd in the request is ignored: the Session lives in the task folder and the given folder is not made', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const elsewhere = path.join(W.cwd, 'fbtest-s04-elsewhere-' + short())
  for (const [label, cwd] of [['absolute, missing', elsewhere], ['relative', 'fbtest-s04-relative'], ['number', 42], ['null', null]]) {
    const taskId = taskIdOf('cwd')
    const id = assertCreated(await create(taskId, briefOf('cwd'), { cwd, hasCwd: true }), 'cwd ' + label)
    await assertTaskHeader(id, taskId, 'cwd ' + label)
  }
  assert.equal(await call('s04Exists', { file: elsewhere }), false, 'the request\'s cwd was not made')
})

test('S04 path: a blank ordinary fishball-task Session; the task setup once with {role: task, sessionId, taskId}; then bindTaskSession({taskId, taskSessionId}) once, while the Agent is live and before any brief; create answers {sessionId, handle}', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const taskId = taskIdOf('path')
  const brief = briefOf('path')
  const out = await create(taskId, brief)
  const id = assertCreated(out, 'path')
  await assertTaskHeader(id, taskId, 'path')
  assert.deepEqual(out.created.map((c) => c.id), [id], 'one new Agent')
  assert.equal(out.liveAfter - out.liveBefore, 1, 'one more live Agent')
  assert.equal(out.setups.length, 1, 'the task setup ran once: ' + json(out.setups))
  const [setup] = out.setups
  assert.deepEqual([setup.liveId, setup.identity, setup.frozen, setup.argCount], [id, taskIdentity(id, taskId), true, 3], json(setup))
  assert.equal(out.binds.length, 1, 'bindTaskSession once: ' + json(out.binds))
  const [bind] = out.binds
  assert.deepEqual(bind.args, { taskId, taskSessionId: id }, 'bindTaskSession({taskId, taskSessionId})')
  assert.deepEqual(Object.keys(bind.args).sort(), [...S04.bindKeys], 'exactly taskId and taskSessionId')
  assert.equal(bind.argCount, 1, 'one argument')
  assert.equal(bind.live, true, 'the Agent is live when bound')
  assert.equal(bind.briefsAtBind, 0, 'no brief was delivered before the bind answered')
  assert.ok(setup.seq < bind.seq, 'the task setup ran before the bind')
  assert.ok(bind.seq < out.outcome.seq, 'the bind happened before create answered')
  await call('s04FirstTurn', { sessionId: id })
  assertFirstBrief(await logOf(id), taskId, brief.blocks, 'path')
})

// Decision table: the port's kind × its answer → create's rejection code; the Agent disposed, nothing delivered.
const BIND_FAILURES = Object.freeze([
  ...S04.refusals.map(([code, field]) => ['refused ' + code + (field ? ' (field ' + field + ')' : ''), { kind: S04.port.refuse, code, field }, code, 1]),
  ['no port held', { kind: S04.port.none }, S04.code.unavailable, 0],
  ['a port without bindTaskSession', { kind: S04.port.noBind }, S04.code.unavailable, 0],
  ...[['undefined', S04.undefinedValue], ['null', null], ['a string', 'ok'], ['true', true], ['an array', []], ['{}', {}], ['{ok: "true"}', { ok: 'true' }], ['{ok: 1}', { ok: 1 }]]
    .map(([label, value]) => ['malformed answer ' + label, { kind: S04.port.malformed, value }, S04.code.unbound, 1]),
  ['bindTaskSession throws', { kind: S04.port.throws }, S04.code.unbound, 1],
  ['bindTaskSession rejects', { kind: S04.port.rejects }, S04.code.unbound, 1],
])
test('S04 DT bind: a refusal rejects with its code; no port or no bindTaskSession → task-session-unavailable; a malformed answer, throw or rejection → task-session-unbound; each time the Agent is disposed and nothing is delivered', OPTIONS, async () => {
  try {
    for (const [label, port, code, binds] of BIND_FAILURES) {
      await setPort(port.kind, port)
      const taskId = taskIdOf('bind')
      const brief = briefOf('bind-' + label)
      const requestsFrom = await call('s04RequestCount')
      const out = await create(taskId, brief)
      const where = label
      assert.equal(out.outcome.status, 'rejected', where + ': ' + json(out))
      assert.equal(out.outcome.code, code, where + ': code ' + json(out.outcome))
      assert.equal(out.outcome.isError, true, where + ': an Error')
      assert.equal(out.binds.length, binds, where + ': bindTaskSession calls ' + json(out.binds))
      assert.equal(out.created.length, 1, where + ': the Session was created first: ' + json(out.created))
      const [agent] = out.created
      if (binds) assert.deepEqual(out.binds[0].args, { taskId, taskSessionId: agent.id }, where + ': bound the new Session')
      assert.equal(agent.live, false, where + ': the new Agent is disposed')
      assert.equal(out.liveAfter, out.liveBefore, where + ': no live Agent was left')
      await assertUndelivered(agent.id, brief.mark, requestsFrom, where)
    }
  } finally { await setPort(S04.port.ok) }
  assertCreated(await create(taskIdOf('bind-control'), briefOf('bind-control')), 'control: an ok port again')
})

// State transition: bound → the brief refused by DSH → create rejects task-brief-undelivered, the card stays bound.
test('S04 ST undelivered: the bind answers ok but DSH refuses the brief\'s followup → create rejects task-brief-undelivered; the port was asked once and keeps the binding; no brief and no model request', OPTIONS, async () => {
  const taskId = taskIdOf('undelivered')
  const brief = briefOf('undelivered')
  try {
    await setPort(S04.port.okRefusedFollowup)
    const requestsFrom = await call('s04RequestCount')
    const out = await create(taskId, brief)
    assert.equal(out.outcome.status, 'rejected', json(out))
    assert.equal(out.outcome.code, S04.code.undelivered, 'code ' + json(out.outcome))
    assert.equal(out.outcome.isError, true, 'an Error')
    assert.equal(out.created.length, 1, 'the Session was created: ' + json(out.created))
    const [agent] = out.created
    assert.equal(out.binds.length, 1, 'bindTaskSession once: ' + json(out.binds))
    assert.deepEqual(out.binds[0].args, { taskId, taskSessionId: agent.id }, 'bound the new Session')
    assert.equal(await call('s04Bound', { taskId }), agent.id, 'the card stays bound to it')
    await assertUndelivered(agent.id, brief.mark, requestsFrom, 'undelivered')
  } finally { await setPort(S04.port.ok) }
  assertCreated(await create(taskIdOf('undelivered-control'), briefOf('undelivered-control')), 'control: an ok port again')
})

// State transitions of one task Session: brief delivered → first turn → owner turn; the brief exactly once throughout.
test('S04 delivery: one follow-up {id fb_brief_<taskId>, role user, the brief blocks in order, source fishball-task-brief} starts the first turn; not owner input, not in the system prompt or runtime context; a later owner turn carries it once and sends no second brief', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const taskId = taskIdOf('delivery')
  const brief = briefOf('delivery')
  const from = await call('s04RequestCount')
  const id = assertCreated(await create(taskId, brief), 'delivery')
  const first = await call('s04FirstTurn', { sessionId: id })
  assert.deepEqual(first, { ended: true, idle: true }, 'the brief started a turn that ended')
  const events = await logOf(id)
  assertFirstBrief(events, taskId, brief.blocks, 'after the first turn')
  const [message] = briefsOf(events)
  assert.notEqual(message.data.source.kind, S04.ownerKind, 'not owner input')
  assert.equal(userMessages(events).filter((e) => e.data?.source?.kind === S04.ownerKind).length, 0, 'no owner message in the task log')
  const requests = await call('s04Requests', { sessionId: id, from })
  assert.ok(requests.length > 0, 'the brief reached the model')
  for (const [i, r] of requests.entries()) {
    assert.ok(!r.system.includes(brief.mark), 'request ' + i + ': the brief is in the system prompt')
    assert.equal(count(r.texts, brief.mark), 1, 'request ' + i + ': the brief once in the conversation')
    const carriers = r.last.filter((m) => m.text.includes(brief.mark))
    assert.deepEqual(carriers.map((m) => [m.role, m.source]), [[S04.userRole, S04.briefKind]], 'request ' + i + ': carried only by the brief message: ' + json(carriers))
  }
  const said = marker('owner-later')
  const later = await call('s04Turn', { sessionId: id, text: said })
  assert.equal(later.idle, true, 'the owner turn ended')
  assert.ok(later.requests.length > 0, 'the owner turn reached the model')
  for (const r of later.requests) {
    assert.equal(count(r.texts, brief.mark), 1, 'the later request holds the brief once (history), never a second copy')
    assert.ok(!r.system.includes(brief.mark), 'the brief is in the later system prompt')
  }
  const after = await logOf(id)
  assert.equal(briefsOf(after).length, 1, 'still exactly one brief message')
  assert.equal(count(json(userMessages(after)), brief.mark), 1, 'no other user message carries the brief')
})

test('S04 compaction: after DSH compacts the task Session, no brief is re-injected: no new brief message and no new user message carrying it; the next request carries it at most once', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const taskId = taskIdOf('compact')
  const brief = briefOf('compact')
  const id = assertCreated(await create(taskId, brief), 'compaction')
  await call('s04FirstTurn', { sessionId: id })
  for (let i = 0; i < S04.pad.turns; i++) assert.equal((await call('s04Turn', { sessionId: id, text: marker('pad-' + i) + ' ' + S04.pad.text.repeat(S04.pad.repeat) })).idle, true, 'harness: filler turn ' + i)
  const seqBefore = (await logOf(id)).at(-1).seq
  const compacted = await call('s04Compact', { sessionId: id })
  assert.equal(compacted.compacted, true, 'harness: DSH compacted the task Session: ' + json(compacted))
  const said = marker('after-compaction')
  const turn = await call('s04Turn', { sessionId: id, text: said })
  assert.equal(turn.idle, true, 'the turn after compaction ended')
  const events = await logOf(id)
  const since = events.filter((e) => e.seq > seqBefore)
  assert.ok(since.some((e) => e.type.startsWith(S04.compactionEvent)), 'harness: the log holds the compaction')
  assert.deepEqual(briefsOf(since), [], 'a brief message was appended after the compaction')
  assert.ok(!json(userMessages(since)).includes(brief.mark), 'a user message after the compaction carries the brief')
  assert.equal(briefsOf(events).length, 1, 'the log holds the one original brief')
  for (const r of turn.requests) assert.ok(count(r.texts, brief.mark) <= 1, 'a request after compaction carries the brief more than once')
})

test('S04 no wait: with the task\'s first model call held open, create has already answered {sessionId, handle}; the brief is in the log while the call is pending', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const taskId = taskIdOf('nowait')
  const brief = briefOf('nowait')
  W.marks.push(brief.mark)
  const key = 'nowait-' + short()
  let id
  try {
    await call('s04HoldNew', { on: true, known: [W.mainId] })
    const raced = await call('s04CreateWithin', { key, ms: S04.answerMs, taskId, brief: brief.blocks })
    assert.equal(raced.settled, true, 'create answered while the task\'s model call is held (it did not wait for the turn)')
    id = assertCreated({ outcome: raced.outcome }, 'no wait')
    assert.ok(await until(() => call('held', { sessionId: id }), S04.answerMs, 50), 'the brief started the task\'s turn and its model call is held open')
    assert.equal(await call('s04Live', { sessionId: id }), true, 'the Agent is live')
    assertFirstBrief(await logOf(id), taskId, brief.blocks, 'while the model call is pending')
  } finally {
    await call('s04HoldNew', { on: false })
    if (id) await call('release', { sessionId: id })
    const settled = await call('s04Settle', { key })
    id ??= settled?.sessionId
    if (id) { await call('release', { sessionId: id }); await call('s04FirstTurn', { sessionId: id }) }
  }
  assert.equal(briefsOf(await logOf(id)).length, 1, 'still one brief after the turn')
})

test('S04 concurrency: two concurrent creates (A, B): two Sessions, two folders, two binds; each first user message is its own brief only, and no request or log of A carries B\'s or main\'s text (and vice versa)', OPTIONS, async () => {
  await setPort(S04.port.ok)
  const tasks = ['A', 'B'].map((label) => ({ taskId: taskIdOf('conc-' + label), brief: briefOf('conc-' + label) }))
  for (const t of tasks) W.marks.push(t.brief.mark)
  const from = await call('s04RequestCount')
  const out = await call('s04CreateMany', { requests: tasks.map((t) => ({ taskId: t.taskId, brief: t.brief.blocks })) })
  const ids = out.results.map((outcome, i) => assertCreated({ outcome }, tasks[i].taskId))
  assert.notEqual(ids[0], ids[1], 'two Sessions')
  assert.equal(out.liveAfter - out.liveBefore, 2, 'two new live Agents')
  const pairs = out.binds.map((b) => [b.args.taskId, b.args.taskSessionId]).sort()
  assert.deepEqual(pairs, tasks.map((t, i) => [t.taskId, ids[i]]).sort(), 'one bind per task, each to its own Session')
  const dirs = []
  for (const [i, t] of tasks.entries()) {
    dirs.push((await assertTaskHeader(ids[i], t.taskId, t.taskId)).real)
    assert.deepEqual(out.setups.filter((s) => s.liveId === ids[i]).map((s) => s.identity), [taskIdentity(ids[i], t.taskId)], t.taskId + ': its own task identity')
  }
  assert.notEqual(dirs[0], dirs[1], 'two folders')
  await Promise.all(ids.map((sessionId) => call('s04FirstTurn', { sessionId })))
  for (const [i, t] of tasks.entries()) {
    const other = tasks[1 - i].brief.mark
    const events = await logOf(ids[i])
    assertFirstBrief(events, t.taskId, t.brief.blocks, t.taskId)
    for (const foreign of [other, W.mainMark]) assert.ok(!json(events).includes(foreign), t.taskId + ': its log holds ' + foreign)
    const requests = await call('s04Requests', { sessionId: ids[i], from })
    assert.ok(requests.length > 0, t.taskId + ' reached the model')
    for (const r of requests) {
      assert.equal(count(r.texts, t.brief.mark), 1, t.taskId + ': its own brief once')
      for (const foreign of [other, W.mainMark]) assert.ok(!json(r).includes(foreign), t.taskId + ': a request carries ' + foreign)
    }
  }
})

test('S04 main untouched: no brief ever reaches main\'s log', OPTIONS, async () => {
  const mainLog = json(await logOf(W.mainId))
  assert.ok(mainLog.includes(W.mainMark), 'control: main\'s own marker')
  for (const mark of W.marks) assert.ok(!mainLog.includes(mark), 'main\'s log holds a task brief ' + mark)
  assert.equal(await call('managerId'), W.mainId, 'main\'s session id')
})