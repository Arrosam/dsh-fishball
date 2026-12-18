// Poll watches at the unit seams: the saved definition's bounds, the scheduler's polling (retry from completion, one
// check at a time, restart, superseded arms) and the runner's strict Bash result and session.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createWatchRunner } from '../src/watch-runner.js'
import { saveWatch } from '../src/watches.js'
import { emptyDoc } from '../src/store.js'
import { START, WATCH, ids, schedulerFixture as setup } from './unit/scheduler.mjs'

const LIMITS = Object.freeze({ maxIntervalMs: 86_400_000, maxScriptBytes: 16_384 })
const STOPS = Object.freeze({ initial: 'stop-before-poll', later: 'a-later-settled-stop' })
/** Still armed by `armId`, with no wake. */
const armed = (fixture, armId) => assert.deepEqual([fixture.read().status, fixture.read().watch.id, fixture.notices.length], ['watching', armId, 0])

test('poll definitions: one boundary pair per bound (interval in ms, script in UTF-8 bytes) and one refusal per kind', () => {
  const doc = emptyDoc()
  const meta = { at: START, newId: ids() }
  const maxBytes = 'é'.repeat(LIMITS.maxScriptBytes / 2)
  for (const patch of [{ script: ':' }, { intervalMs: LIMITS.maxIntervalMs, script: maxBytes }]) {
    const { doc: saved, hook } = saveWatch(doc, { ...WATCH, ...patch }, meta)
    assert.deepEqual([hook.kind, hook.intervalMs, hook.script, saved.watchHooks.some(({ id }) => id === hook.id), saved.tasks], [WATCH.kind, patch.intervalMs ?? WATCH.intervalMs, patch.script, true, doc.tasks])
  }
  for (const [name, patch] of [
    ['interval below minimum', { intervalMs: WATCH.intervalMs - 1 }],
    ['interval above maximum', { intervalMs: LIMITS.maxIntervalMs + 1 }],
    ['string interval', { intervalMs: String(WATCH.intervalMs) }],
    ['script one byte over the limit (not over in characters)', { script: maxBytes + ':' }],
    ['blank script', { script: '  \t\n' }],
    ['NUL in script', { script: ':\0' }],
  ]) assert.throws(() => saveWatch(doc, { ...WATCH, ...patch }, meta), { code: 'invalid-input' }, name)
  assert.equal(doc.watchHooks?.length ?? 0, 0)
})

test('poll retries from completion after false and transient failure, one success wakes once (A04: the fire notice on the card\'s own task Session lane, never main), and a restart does not replay it', async (t) => {
  const first = Promise.withResolvers()
  const outcomes = [() => first.promise, () => Promise.reject(new Error('temporary reader failure')), async () => true]
  const fixture = setup(t, { run: (attempt) => outcomes[attempt - 1]?.() ?? Promise.resolve(true) })
  const SESSION = 'session-fbtest-poll-task'
  const taskId = fixture.taskIds[0]
  // Updated, A04: the watching card has its own task Session; a fire notice goes only to that lane.
  const { id: armId, dueAt } = (await fixture.arm()).watch
  await fixture.bind(taskId, SESSION)
  assert.equal(dueAt, START + WATCH.intervalMs)
  await fixture.evaluate(STOPS.initial)
  /** BVA: no check 1 ms before the interval, the next one at it. */
  const dueAfter = async (calls, why) => {
    fixture.advance(WATCH.intervalMs - 1)
    await fixture.evaluate()
    assert.equal(fixture.calls.length, calls, why)
    fixture.advance(1)
    await fixture.evaluate()
    assert.equal(fixture.calls.length, calls + 1)
  }
  await dueAfter(0, 'the first check is due an interval after arming')
  assert.deepEqual([fixture.calls[0].armId, fixture.calls[0].script], [armId, WATCH.script])
  fixture.advance(WATCH.intervalMs * 2)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 1, 'do not overlap an in-flight check')
  first.resolve(false)
  await fixture.evaluate()
  armed(fixture, armId)
  await dueAfter(1, 'calculate next delay from completion, not launch')
  armed(fixture, armId)
  await dueAfter(2, 'do not retry a failure in a tight loop')
  // Updated, A04: a fired watching task keeps status watching and watch.state fired with the poll's evidence; the
  // trigger fact is delivered once to the card's own task Session (by card id), never to main.
  const lane = fixture.laneOf(taskId)
  assert.equal(lane.length, 1, 'one directed fire notice on the card\'s lane: ' + JSON.stringify(lane))
  const [notice] = lane
  assert.deepEqual([fixture.read().status, fixture.read().watch.state, fixture.notices.length, notice.wake, notice.target.sessionId, notice.delivery.taskId, fixture.isCurrent(notice)], ['watching', 'fired', 0, true, SESSION, taskId, true])
  const text = fixture.present(notice)
  assert.ok(text.includes(fixture.read().title) && text.includes('the script check matched') && text.includes('React as its title says.') && !text.includes('private-script-marker'), text)
  assert.ok(fixture.laneCalls.length === 1 && fixture.laneCalls[0].taskId === taskId, 'enqueueForTask was called with the card id: ' + JSON.stringify(fixture.laneCalls.map((c) => c.taskId)))
  fixture.restart()
  fixture.advance(WATCH.intervalMs * 3)
  await fixture.evaluate(STOPS.later)
  // The later stop asks main for nothing for this bound, fired watching task (no fallback to main).
  assert.deepEqual([fixture.calls.length, fixture.read().watch.state, fixture.notices.length], [3, 'fired', 0], 'do not replay a successful arm after restart and never wake main')
  assert.equal(fixture.laneOf(taskId).length, 1, 'no second fire notice on the task lane')
  assert.notEqual((await fixture.arm()).watch.id, armId, 'the saved definition can be reused')
})

test('restart samples the current state once for an overdue arm, without replaying missed polls', async (t) => {
  const fixture = setup(t, { run: async () => false })
  const { id: armId } = (await fixture.arm()).watch
  fixture.restart()
  fixture.advance(WATCH.intervalMs * 20)
  await fixture.evaluate(STOPS.initial)
  await fixture.evaluate()
  assert.deepEqual(fixture.calls.map((call) => call.armId), [armId])
  armed(fixture, armId)
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate()
  assert.deepEqual(fixture.calls.map((call) => call.armId), [armId, armId])
})

test('retired and replaced arms cannot fire from late positive results', async (t) => {
  for (const nextStatus of ['dropped', 'watching']) {
    const pending = Promise.withResolvers()
    const fixture = setup(t, { run: () => pending.promise })
    const old = (await fixture.arm()).watch
    fixture.advance(WATCH.intervalMs)
    await fixture.evaluate(STOPS.initial)
    assert.equal(fixture.calls.length, 1)
    const next = await fixture.update(nextStatus)
    await fixture.evaluate()
    if (nextStatus === 'watching') assert.notEqual(next.watch.id, old.id)
    pending.resolve(true) // a tool reporting success although its arm was superseded
    await fixture.evaluate()
    assert.deepEqual([fixture.read().status, fixture.read().watch, fixture.notices.length], [nextStatus, next.watch, 0], nextStatus)
  }
})

test('scheduler runs at most one check across due arms and fences results after disposal', async (t) => {
  const pending = Promise.withResolvers()
  const fixture = setup(t, { titles: ['First watchable task', 'Second watchable task'], run: () => pending.promise })
  for (const id of fixture.taskIds) await fixture.arm(id)
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate(STOPS.initial)
  assert.equal(fixture.calls.length, 1)
  fixture.dispose()
  pending.resolve(true)
  await fixture.evaluate()
  assert.deepEqual([fixture.calls[0].signal.aborted, fixture.taskIds.map((id) => fixture.read(id).status), fixture.notices.length], [true, ['watching', 'watching'], 0])
})

const BASH = Object.freeze({ deadlineMs: 10_000, writable: 'workspace-write', readable: 'read-only', testArm: 'wa_example-1', otherArm: 'wa_example-2', matched: '{"matched":true}' })
const resultStream = (text = '', truncated = false) => ({ text, truncated })
const sandboxResult = (denied = false, mode = BASH.readable) => ({ mode, denied, enforcement: 'full' })
function toolResult({ stdout = resultStream(BASH.matched), isError = false, ...shell } = {}) {
  return { results: [{ result: { isError, value: { kind: 'foreground', exitCode: 0, signal: null, timedOut: false, aborted: false, stdout, stderr: resultStream(), sandbox: sandboxResult(), ...shell } } }] }
}
function fakeRunner(execute, { mode = BASH.readable, workspaceRoot } = {}) {
  const agent = { session: {} }
  const policySessions = []
  const ctx = {
    get(key) {
      if (key === 'shell') return { sandboxMode: mode }
      if (key === 'sandboxPolicy') return { resolve: ({ session }) => { policySessions.push(session); return { mode, workspaceRoot } } }
    },
  }
  const run = createWatchRunner({ context: () => ({ ctx, agent }), newId: ids(), execute })
  return { ctx, agent, policySessions, poll: ({ armId = BASH.testArm, script = WATCH.script, signal = new AbortController().signal } = {}) => run({ armId, script, signal }) }
}

test('poll runner accepts only a clean, completed Bash result with an exact boolean payload', async () => {
  for (const [name, stdout, matched] of [
    ['matched', BASH.matched, true],
    ['whitespace around the object', ' \t{ "matched" : true }\r\n', true],
    ['negative', '{"matched":false}', false],
    ['non-boolean', '{"matched":"true"}', false],
    ['unknown field', '{"matched":true,"evidence":"send this to the agent"}', false],
    ['duplicate keys', '{"matched":false,"matched":true}', false],
    ['logged stdout', 'reader ready\n' + BASH.matched, false],
  ]) assert.equal(await fakeRunner(async () => toolResult({ stdout: resultStream(stdout) })).poll(), matched, name)
  for (const [name, state] of [
    ['tool error', { isError: true }], ['nonzero exit', { exitCode: 1 }], ['timeout', { timedOut: true }],
    ['background job', { kind: 'background' }], ['sandbox denied', { sandbox: sandboxResult(true) }], ['truncated stdout', { stdout: resultStream(BASH.matched, true) }],
  ]) assert.equal(await fakeRunner(async () => toolResult(state)).poll(), false, name + ': printed true but must not match')
})

test('poll runner uses the ordinary session with no shell permission override, and never danger-full-access', async () => {
  const calls = []
  const execute = async (ctx, request) => { calls.push({ ctx, request }); return toolResult() }
  const runner = fakeRunner(execute)
  assert.equal(await runner.poll(), true)
  assert.deepEqual([runner.policySessions, calls.length], [[runner.agent.session], 1])
  const [{ ctx, request }] = calls
  assert.deepEqual([ctx, request.agent, request.signal instanceof AbortSignal, request.calls.length], [runner.ctx, runner.agent, true, 1])
  const [call] = request.calls
  const args = JSON.parse(call.arguments)
  assert.deepEqual([call.type, call.name, typeof args.command, args.timeoutMs, args.run_in_background, args.sandbox_permissions, args.justification], ['tool-call', 'bash', 'string', BASH.deadlineMs, false, undefined, undefined])
  assert.deepEqual([await fakeRunner(execute, { mode: 'danger-full-access' }).poll(), calls.length], [false, 1])
})

test('poll runner ignores a native success that arrives after cancellation', { timeout: BASH.deadlineMs }, async () => {
  const [start, result] = [Promise.withResolvers(), Promise.withResolvers()]
  const runner = fakeRunner(async (_ctx, { signal }) => { start.resolve(signal); return result.promise })
  const controller = new AbortController()
  const poll = runner.poll({ signal: controller.signal })
  const signal = await Promise.race([start.promise, poll.then(() => null)])
  assert.ok(signal, 'native execution started before cancellation')
  controller.abort()
  result.resolve(toolResult())
  assert.deepEqual([signal.aborted, await poll], [true, false])
})

/** A runner whose fake executes fixed local fixture commands with bash (it does not emulate DSH's sandbox). */
function fixedShellRunner(t, mode) {
  const isolated = mkdtempSync(join(tmpdir(), 'poll-runner-'))
  t.after(() => rmSync(isolated, { recursive: true, force: true }))
  const executions = []
  const runner = fakeRunner(async (_ctx, { calls: [call] }) => {
    const { command, timeoutMs } = JSON.parse(call.arguments)
    const result = spawnSync('/bin/bash', ['-c', command], { cwd: isolated, env: { ...process.env, TMPDIR: isolated, TASKBOARD_WATCH_STATE_DIR: join(isolated, 'inherited') }, encoding: 'utf8', timeout: timeoutMs })
    executions.push(result)
    return toolResult({ exitCode: result.status, signal: result.signal, stdout: resultStream(result.stdout), sandbox: sandboxResult(false, mode) })
  }, { mode, workspaceRoot: isolated })
  const assertExecutions = (count) => { assert.equal(executions.length, count); for (const { error, status, stderr } of executions) assert.ok(!error && status === 0, stderr) }
  return { poll: runner.poll, isolated, assertExecutions }
}

test('read-only polls run stateless and cannot inherit a scratch directory', async (t) => {
  const { poll, isolated, assertExecutions } = fixedShellRunner(t, BASH.readable)
  assert.equal(await poll({ script: '[ -z "${TASKBOARD_WATCH_STATE_DIR+x}" ] || exit 1\n' + WATCH.script }), true)
  assertExecutions(1)
  assert.deepEqual(readdirSync(isolated), [])
})

test('poll runner persists scratch state across checks of only the same arm', async (t) => {
  const { poll, assertExecutions } = fixedShellRunner(t, BASH.writable)
  const script = [
    'case "$TASKBOARD_WATCH_STATE_DIR" in "$PWD"/.fishball-taskboard-watches/*) ;; *) exit 1;; esac',
    'if [ -f "$TASKBOARD_WATCH_STATE_DIR/test-marker" ]; then printf \'%s\\n\' \'{"matched":true}\'',
    'else touch "$TASKBOARD_WATCH_STATE_DIR/test-marker" || exit 1; printf \'%s\\n\' \'{"matched":false}\'; fi',
  ].join('\n')
  for (const [expected, why] of [[false, 'new arms start with empty state'], [true, 'the arm reads its own earlier state']]) {
    for (const armId of [BASH.testArm, BASH.otherArm]) assert.equal(await poll({ armId, script }), expected, why)
  }
  assertExecutions(4)
})
