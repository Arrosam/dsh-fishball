/**
 * Stopping the owned child (src/native-runtime/index.js stop/shutdown/parentExit), black box from the
 * requirement:
 * - shutdown() first destroys the host's private lifetime pipe (child stdio fd 3, parentExit), which
 *   by itself makes the child exit gracefully;
 * - once that pipe is destroyed, a stop of the owned child never sends the graceful signal
 *   (LIFETIME.gracefulSignal, SIGTERM): DSH turns a SIGTERM during its graceful exit into an
 *   immediate process.exit that can corrupt a credential lock. It still waits for the child to exit
 *   and still escalates with LIFETIME.forceSignal (SIGKILL) when the child does not exit in time;
 * - with the pipe open (a plain stop()), an owned live child is still sent SIGTERM.
 *
 * Decision table: pipe {destroyed by shutdown, destroyed by parentExit then stop, open + stop}
 * × child {exits on pipe EOF, exits only on SIGKILL, exits on SIGTERM}.
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { settle } from '@dsh-instance/test-helpers/wait'
import { OWNED, ownedChildWorld } from './owned-child.mjs'

/** The child scripts: exits on its pipe's EOF; ignores everything but SIGKILL; exits on SIGTERM (or SIGKILL). */
const ON_PIPE_EOF = () => [OWNED.exitOn.pipeEof]
const ON_FORCE_ONLY = (LIFETIME) => [LIFETIME.forceSignal]
const ON_GRACEFUL_SIGNAL = (LIFETIME) => [LIFETIME.gracefulSignal, LIFETIME.forceSignal]

/** The stop's own outcome, and when it ended (to check it waited for the child). */
async function timed(fn) {
  const outcome = await settle(fn)
  return { ...outcome, endedAt: Date.now() }
}

eachSdk((sdk) => {
  caseTest(sdk, 'STOP-DT-01', 'shutdown, graceful child', 'shutdown destroys the lifetime pipe; the child exits on that alone: no signal at all, and shutdown waits for the exit', async (t) => {
    const { runtime, child } = await ownedChildWorld(t, sdk, ON_PIPE_EOF)
    const stopped = await timed(() => runtime.shutdown())
    assert.equal(child.pipe.destroyed, true, 'shutdown left the lifetime pipe open')
    assert.deepEqual(child.kills, [], 'a child exiting on pipe EOF was signalled')
    assert.equal(child.alive, false)
    assert.ok(stopped.endedAt >= child.exitedAt, 'shutdown settled before the child exited')
  })

  caseTest(sdk, 'STOP-DT-02', 'shutdown, child never exits gracefully', 'with the pipe destroyed no SIGTERM is ever sent; the child that does not exit is escalated with SIGKILL and shutdown waits for it', async (t) => {
    const { runtime, child, LIFETIME } = await ownedChildWorld(t, sdk, ON_FORCE_ONLY)
    const stopped = await timed(() => runtime.shutdown())
    assert.equal(child.pipe.destroyed, true, 'shutdown left the lifetime pipe open')
    assert.equal(child.kills.includes(LIFETIME.gracefulSignal), false, 'SIGTERM sent after the lifetime pipe was destroyed: ' + JSON.stringify(child.kills))
    assert.ok(child.kills.includes(LIFETIME.forceSignal), 'no SIGKILL escalation: ' + JSON.stringify(child.kills))
    assert.equal(child.alive, false)
    assert.ok(stopped.endedAt >= child.exitedAt, 'shutdown settled before the child exited')
  })

  caseTest(sdk, 'STOP-DT-03', 'parentExit, then stop', 'a stop after parentExit destroyed the pipe sends no SIGTERM and waits for the child\'s graceful exit', async (t) => {
    const { runtime, child, LIFETIME } = await ownedChildWorld(t, sdk, ON_PIPE_EOF)
    runtime.parentExit()
    assert.equal(child.pipe.destroyed, true, 'parentExit left the lifetime pipe open')
    const stopped = await timed(() => runtime.stop())
    assert.equal(child.kills.includes(LIFETIME.gracefulSignal), false, 'SIGTERM sent after the lifetime pipe was destroyed: ' + JSON.stringify(child.kills))
    assert.equal(child.alive, false)
    assert.ok(stopped.endedAt >= child.exitedAt, 'stop settled before the child exited')
  })

  caseTest(sdk, 'STOP-DT-04', 'stop, pipe open', 'a plain stop with the lifetime pipe open still sends SIGTERM to the owned live child (its authenticated stop cannot be answered)', async (t) => {
    const { runtime, child, LIFETIME } = await ownedChildWorld(t, sdk, ON_GRACEFUL_SIGNAL)
    const stopped = await timed(() => runtime.stop())
    assert.equal(child.pipe.destroyed, false, 'a plain stop destroyed the lifetime pipe')
    assert.equal(child.kills[0], LIFETIME.gracefulSignal, 'kills: ' + JSON.stringify(child.kills))
    assert.equal(child.alive, false)
    assert.ok(stopped.endedAt >= child.exitedAt, 'stop settled before the child exited')
  })
})
