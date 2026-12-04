import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createWatchRunner } from '../src/watch-runner.js'
import { saveWatch } from '../src/watches.js'
import { emptyDoc } from '../src/store.js'
import { WAKE_TEXT } from './unit/constants.mjs'
import { START, WATCH, ids, schedulerFixture } from './unit/scheduler.mjs'

const LIMITS = Object.freeze({ maxIntervalMs: 86_400_000, maxScriptBytes: 16_384 })
const STOPS = Object.freeze({ initial: 'stop-before-poll', later: 'a-later-settled-stop' })
const setup = schedulerFixture

const armed = (fixture, armId) => {
  assert.equal(fixture.read().status, 'watching')
  assert.equal(fixture.read().watch.id, armId)
  assert.equal(fixture.notices.length, 0)
}

function oneWake(fixture) {
  assert.equal(fixture.notices.length, 1)
  const [notice] = fixture.notices
  assert.equal(notice.wake, true)
  assert.ok(notice.dedupeKey)
  assert.ok(notice.text.includes(fixture.read().title))
  assert.ok(!notice.text.includes('private-script-marker'))
}

test('poll definitions enforce millisecond and UTF-8 byte boundaries', async (t) => {
  const doc = emptyDoc()
  const meta = { at: START, newId: ids() }
  const maxBytes = 'é'.repeat(LIMITS.maxScriptBytes / 2)
  for (const [name, patch] of [
    ['minimum interval and one-byte script', { script: ':' }],
    ['maximum interval and maximum UTF-8 bytes', { intervalMs: LIMITS.maxIntervalMs, script: maxBytes }],
  ]) {
    await t.test(name, () => {
      const { doc: saved, hook } = saveWatch(doc, { ...WATCH, ...patch }, meta)
      assert.equal(hook.kind, WATCH.kind)
      assert.equal(hook.intervalMs, patch.intervalMs ?? WATCH.intervalMs)
      assert.equal(hook.script, patch.script)
      assert.ok(saved.watchHooks.some(({ id }) => id === hook.id))
      assert.deepEqual(saved.tasks, doc.tasks)
    })
  }
  for (const [name, patch] of [
    ['interval below minimum', { intervalMs: WATCH.intervalMs - 1 }],
    ['interval above maximum', { intervalMs: LIMITS.maxIntervalMs + 1 }],
    ['non-integer interval', { intervalMs: WATCH.intervalMs + 0.5 }],
    ['string interval', { intervalMs: String(WATCH.intervalMs) }],
    ['missing interval', { intervalMs: undefined }],
    ['script exceeds byte limit without exceeding character limit', { script: maxBytes + ':' }],
    ['missing script', { script: undefined }],
    ['empty script', { script: '' }],
    ['blank script', { script: '  \t\n' }],
    ['NUL in script', { script: ':\0' }],
  ]) {
    await t.test(name, () => {
      assert.throws(() => saveWatch(doc, { ...WATCH, ...patch }, meta), { code: 'invalid-input' })
    })
  }
  assert.equal(doc.watchHooks?.length ?? 0, 0)
})

test('poll retries from completion after false and transient failure, and one success wakes once', async (t) => {
  const first = Promise.withResolvers()
  const outcomes = [() => first.promise, () => Promise.reject(new Error('temporary reader failure')), async () => true]
  const fixture = setup(t, { run: (attempt) => outcomes[attempt - 1]?.() ?? Promise.resolve(true) })
  const { id: armId, dueAt } = (await fixture.arm()).watch
  assert.equal(dueAt, START + WATCH.intervalMs)
  await fixture.evaluate(STOPS.initial)
  fixture.advance(WATCH.intervalMs - 1)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 0)
  fixture.advance(1)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 1)
  assert.equal(fixture.calls[0].armId, armId)
  assert.equal(fixture.calls[0].script, WATCH.script)

  fixture.advance(WATCH.intervalMs * 2)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 1, 'do not overlap an in-flight check')
  first.resolve(false)
  await fixture.evaluate()
  armed(fixture, armId)
  fixture.advance(WATCH.intervalMs - 1)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 1, 'calculate next delay from completion, not launch')
  fixture.advance(1)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 2)
  armed(fixture, armId)
  fixture.advance(WATCH.intervalMs - 1)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 2, 'do not retry a failure in a tight loop')
  fixture.advance(1)
  await fixture.evaluate()
  assert.equal(fixture.calls.length, 3)
  assert.equal(fixture.read().status, 'in_progress')
  assert.equal(fixture.read().watch.state, 'fired')
  oneWake(fixture)

  fixture.restart()
  fixture.advance(WATCH.intervalMs * 3)
  await fixture.evaluate(STOPS.later)
  assert.equal(fixture.calls.length, 3, 'do not replay a successful arm after restart')
  // Updated, persistent wake (the owner, 2026-12-05, R1 d / R2): the fired task is now unattended in_progress work, so
  // the later completed stop wakes again with a new key and the in_progress instruction; the watch does not re-fire.
  assert.equal(fixture.read().watch.state, 'fired')
  assert.equal(fixture.notices.length, 2, 'one more wake at the later stop')
  const [fired, again] = fixture.notices
  assert.equal(again.wake, true)
  assert.notEqual(again.dedupeKey, fired.dedupeKey, 'a new dedupe key')
  assert.ok(again.text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the unattended in_progress text: ' + again.text)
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
  for (const [label, nextStatus] of [['leave Watching', 'dropped'], ['replace the arm', 'watching']]) {
    await t.test(label, async (t) => {
      const pending = Promise.withResolvers()
      const fixture = setup(t, { run: () => pending.promise })
      const old = (await fixture.arm()).watch
      fixture.advance(WATCH.intervalMs)
      await fixture.evaluate(STOPS.initial)
      assert.equal(fixture.calls.length, 1)
      const next = await fixture.update(nextStatus)
      await fixture.evaluate()
      if (nextStatus === 'watching') assert.notEqual(next.watch.id, old.id)
      pending.resolve(true) // Simulates a tool that reports success even though its arm was superseded.
      await fixture.evaluate()
      assert.equal(fixture.read().status, nextStatus)
      assert.deepEqual(fixture.read().watch, next.watch)
      assert.equal(fixture.notices.length, 0)
    })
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
  assert.equal(fixture.calls[0].signal.aborted, true)
  for (const id of fixture.taskIds) assert.equal(fixture.read(id).status, 'watching')
  assert.equal(fixture.notices.length, 0)
})

const BASH = Object.freeze({
  deadlineMs: 10_000,
  writable: 'workspace-write',
  readable: 'read-only',
  testArm: 'wa_example-1',
  otherArm: 'wa_example-2',
  matched: '{"matched":true}',
})

const resultStream = (text = '', truncated = false) => ({ text, truncated })
const sandboxResult = (denied = false, mode = BASH.readable) => ({ mode, denied, enforcement: 'full' })
function toolResult({ stdout = resultStream(BASH.matched), isError = false, ...shell } = {}) {
  return { results: [{ result: { isError, value: {
    kind: 'foreground', exitCode: 0, signal: null, timedOut: false, aborted: false,
    stdout, stderr: resultStream(), sandbox: sandboxResult(), ...shell,
  } } }] }
}

function fakeRunner(execute, { mode = BASH.readable, workspaceRoot } = {}) {
  const agent = { session: {} }
  const policySessions = []
  const ctx = {
    get(key) {
      if (key === 'shell') return { sandboxMode: mode }
      if (key === 'sandboxPolicy') return { resolve: ({ session }) => {
        policySessions.push(session)
        return { mode, workspaceRoot }
      } }
    },
  }
  const run = createWatchRunner({ context: () => ({ ctx, agent }), newId: ids(), execute })
  return {
    ctx, agent, policySessions,
    poll: ({ armId = BASH.testArm, script = WATCH.script, signal = new AbortController().signal } = {}) => run({ armId, script, signal }),
  }
}

test('poll runner accepts only a clean, completed Bash result with an exact boolean payload', async (t) => {
  for (const [name, stdout, matched] of [
    ['matched', BASH.matched, true],
    ['valid whitespace around the boolean object', ' \t{ "matched" : true }\r\n', true],
    ['valid negative', '{"matched":false}', false],
    ['non-boolean', '{"matched":"true"}', false],
    ['unknown field', '{"matched":true,"evidence":"send this to the agent"}', false],
    ['duplicate keys', '{"matched":false,"matched":true}', false],
    ['two payloads', BASH.matched + '\n' + BASH.matched, false],
    ['scalar', 'true', false],
    ['malformed JSON', '{"matched":', false],
    ['logged stdout', 'reader ready\n' + BASH.matched, false],
  ]) {
    await t.test(name, async () => {
      const runner = fakeRunner(async () => toolResult({ stdout: resultStream(stdout) }))
      assert.equal(await runner.poll(), matched)
    })
  }
  for (const [name, state] of [
    ['tool error', { isError: true }],
    ['nonzero exit', { exitCode: 1 }],
    ['signal', { signal: 'SIGTERM' }],
    ['timeout', { timedOut: true }],
    ['aborted', { aborted: true }],
    ['background job', { kind: 'background' }],
    ['sandbox denied', { sandbox: sandboxResult(true) }],
    ['truncated stdout', { stdout: resultStream(BASH.matched, true) }],
  ]) {
    await t.test(name, async () => {
      const runner = fakeRunner(async () => toolResult(state))
      assert.equal(await runner.poll(), false, 'incomplete or failed tool result printed true but must not match')
    })
  }
})

test('poll runner uses the ordinary session with no shell permission override', async (t) => {
  const calls = []
  const execute = async (ctx, request) => { calls.push({ ctx, request }); return toolResult() }
  const runner = fakeRunner(execute)
  assert.equal(await runner.poll(), true)
  assert.deepEqual(runner.policySessions, [runner.agent.session])
  assert.equal(calls.length, 1)
  const [{ ctx, request }] = calls
  assert.equal(ctx, runner.ctx)
  assert.equal(request.agent, runner.agent)
  assert.ok(request.signal instanceof AbortSignal)
  assert.equal(request.calls.length, 1)
  const [call] = request.calls
  assert.equal(call.type, 'tool-call')
  assert.equal(call.name, 'bash')
  const args = JSON.parse(call.arguments)
  assert.equal(typeof args.command, 'string')
  assert.equal(args.timeoutMs, BASH.deadlineMs)
  assert.equal(args.run_in_background, false)
  assert.equal(args.sandbox_permissions, undefined)
  assert.equal(args.justification, undefined)

  await t.test('danger-full-access is not used for an unattended check', async () => {
    const disallowed = fakeRunner(execute, { mode: 'danger-full-access' })
    assert.equal(await disallowed.poll(), false)
    assert.equal(calls.length, 1)
  })
})

test('poll runner ignores a native success that arrives after cancellation', { timeout: BASH.deadlineMs }, async () => {
  const start = Promise.withResolvers()
  const result = Promise.withResolvers()
  const runner = fakeRunner(async (_ctx, { signal }) => { start.resolve(signal); return result.promise })
  const controller = new AbortController()
  const poll = runner.poll({ signal: controller.signal })
  const signal = await Promise.race([start.promise, poll.then(() => null)])
  assert.ok(signal, 'native execution started before cancellation')
  controller.abort()
  result.resolve(toolResult())
  assert.equal(signal.aborted, true)
  assert.equal(await poll, false)
})

function fixedShellRunner(t, mode) {
  const isolated = mkdtempSync(join(tmpdir(), 'poll-runner-'))
  t.after(() => rmSync(isolated, { recursive: true, force: true }))
  const executions = []
  // This fake only runs fixed, local fixture commands; it does not emulate DSH's sandbox.
  const runner = fakeRunner(async (_ctx, { calls: [call] }) => {
    const { command, timeoutMs } = JSON.parse(call.arguments)
    const result = spawnSync('/bin/bash', ['-c', command], {
      cwd: isolated,
      env: { ...process.env, TMPDIR: isolated, TASKBOARD_WATCH_STATE_DIR: join(isolated, 'inherited') },
      encoding: 'utf8', timeout: timeoutMs,
    })
    executions.push(result)
    return toolResult({ exitCode: result.status, signal: result.signal, stdout: resultStream(result.stdout), sandbox: sandboxResult(false, mode) })
  }, { mode, workspaceRoot: isolated })
  function assertExecutions(count) {
    assert.equal(executions.length, count)
    for (const { error, status, stderr } of executions) {
      assert.ifError(error)
      assert.equal(status, 0, stderr)
    }
  }
  return { poll: runner.poll, isolated, assertExecutions }
}

test('read-only polls run stateless and cannot inherit a scratch directory', async (t) => {
  const { poll, isolated, assertExecutions } = fixedShellRunner(t, BASH.readable)
  const script = '[ -z "${TASKBOARD_WATCH_STATE_DIR+x}" ] || exit 1\n' + WATCH.script
  assert.equal(await poll({ script }), true)
  assertExecutions(1)
  assert.deepEqual(readdirSync(isolated), [])
})

test('poll runner persists scratch state across checks of only the same arm', async (t) => {
  const { poll, assertExecutions } = fixedShellRunner(t, BASH.writable)
  const script = [
    'case "$TASKBOARD_WATCH_STATE_DIR" in "$PWD"/.fishball-taskboard-watches/*) ;; *) exit 1;; esac',
    'if [ -f "$TASKBOARD_WATCH_STATE_DIR/test-marker" ]; then',
    '  printf \'%s\\n\' \'{"matched":true}\'',
    'else',
    '  touch "$TASKBOARD_WATCH_STATE_DIR/test-marker" || exit 1',
    '  printf \'%s\\n\' \'{"matched":false}\'',
    'fi',
  ].join('\n')
  for (const armId of [BASH.testArm, BASH.otherArm]) {
    assert.equal(await poll({ armId, script }), false, 'new arms start with empty state')
  }
  for (const armId of [BASH.testArm, BASH.otherArm]) {
    assert.equal(await poll({ armId, script }), true, 'the arm can read its own earlier state')
  }
  assertExecutions(4)
})
