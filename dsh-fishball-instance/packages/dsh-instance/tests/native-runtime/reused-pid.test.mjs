/**
 * A crash leaves active.json and pid.json for a dead child, and the system may have given its number
 * to another program. The recorded child is alive only if the listed command line names its launch
 * (the instanceId in `--patch .../<instanceId>/launch.patch.yml`). A real /bin/ps reads a real process.
 *
 * Decision table: operation {start, stop, uninstall} × the process now holding the number {another
 * program: the child is dead, the program is never touched; the launch itself: alive, refused}.
 * (start over a live launch waits out the stop bound first and is left out.)
 */
import assert from 'node:assert/strict'
import { spawn as spawnProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { cleanups, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { settle } from '@dsh-instance/test-helpers/wait'
import { installAnchor } from '../placement/subject.mjs'
import { MODULE } from '../support/constants.mjs'
import { importInstance } from '../support/instance.mjs'
import { OWNED, ownedChildWorld } from './owned-child.mjs'
import { launchArgs, recordLaunch, standIn } from './recorded-launch.mjs'

const CODE = Object.freeze({ running: 'CHILD_RUNNING', unreachable: 'CHILD_UNREACHABLE' })
const STOPPED = 'stopped'
/** Bounds a wait for a child wrongly taken as alive. */
const STOP_TIMEOUT_MS = 500

/** A runtime over a recorded launch whose number belongs to a real process started with `argsOf(instanceId)`. */
async function recordedWorld(t, sdk, argsOf) {
  const scope = cleanups(t)
  const mainHome = path.join(tempRoot(scope, OWNED.tempPrefix), OWNED.homeDir)
  fs.mkdirSync(mainHome)
  let other
  const record = await recordLaunch(sdk, mainHome, { pid: async (instanceId) => { other = await standIn(scope, argsOf(instanceId)); return other.pid } })
  const { createNativeRuntime } = await importInstance(sdk, MODULE.runtime)
  const { RUNTIME_LIMITS } = await importInstance(sdk, MODULE.constants)
  const spawn = (command, ...rest) => {
    assert.equal(command, OWNED.ps, 'only ps may be run')
    return spawnProcess(command, ...rest)
  }
  const limits = { ...RUNTIME_LIMITS, ...OWNED.limits, stopTimeoutMs: STOP_TIMEOUT_MS }
  return { runtime: createNativeRuntime({ mainHome, installAnchor: installAnchor(sdk), limits }, { spawn }), record, other }
}
const ANOTHER_PROGRAM = () => []

eachSdk((sdk) => {
  caseTest(sdk, 'REUSEPID-DT-01', 'start, another program', 'the old record is retired, the new child starts, and the program still runs', async (t) => {
    const scope = cleanups(t)
    let other
    let record
    const { child } = await ownedChildWorld(t, sdk, (LIFETIME) => [LIFETIME.forceSignal], {
      ps: spawnProcess,
      limits: { stopTimeoutMs: STOP_TIMEOUT_MS },
      before: async (mainHome) => {
        other = await standIn(scope, ANOTHER_PROGRAM())
        record = await recordLaunch(sdk, mainHome, { pid: () => other.pid })
      },
    })
    assert.equal(child.alive, true)
    assert.equal(fs.existsSync(record.launch), false, 'the old launch was kept')
    assert.notEqual(JSON.parse(fs.readFileSync(record.active, 'utf8')).instanceId, record.instanceId)
    await other.assertUntouched()
  })

  caseTest(sdk, 'REUSEPID-DT-02', 'stop, another program', 'the stop succeeds, the record is gone and the program still runs', async (t) => {
    const { runtime, record, other } = await recordedWorld(t, sdk, ANOTHER_PROGRAM)
    const { value, error } = await settle(() => runtime.stop())
    await other.assertUntouched()
    assert.equal(error?.code, undefined)
    assert.equal(value.state, STOPPED)
    assert.equal(fs.existsSync(record.active), false, 'the record was kept')
  })

  caseTest(sdk, 'REUSEPID-DT-03', 'uninstall, another program', 'the runtime is removed and the program still runs', async (t) => {
    const { runtime, record, other } = await recordedWorld(t, sdk, ANOTHER_PROGRAM)
    const { value, error } = await settle(() => runtime.uninstall())
    await other.assertUntouched()
    assert.equal(error?.code, undefined)
    assert.equal(value.removed, true)
    assert.equal(fs.existsSync(path.dirname(record.active)), false, 'the tree is still there')
  })

  for (const [operation, code] of [['stop', CODE.unreachable], ['uninstall', CODE.running]]) {
    caseTest(sdk, 'REUSEPID-DT-04', operation + ', the launch itself', 'a process whose command line names the launch is alive: refused ' + code + ', record kept, no signal', async (t) => {
      const { runtime, record, other } = await recordedWorld(t, sdk, launchArgs)
      const { error } = await settle(() => runtime[operation]())
      await other.assertUntouched()
      assert.equal(error?.code, code)
      assert.ok(fs.existsSync(record.active), 'the refusal removed the record')
    })
  }
})
