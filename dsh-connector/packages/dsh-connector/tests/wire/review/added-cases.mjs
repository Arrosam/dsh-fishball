/** Plain-node exit regressions and historical C-WIRE-2 ownership markers. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test, { describe } from 'node:test'
import { NODE } from 'dsh-connector-test-helpers/legacy'
import { EXIT, LATER_ROWS, MOVED } from './added-constants.mjs'
import { BUDGET } from 'dsh-connector-test-helpers/connector-world/constants'

const T = Object.freeze({ timeout: BUDGET.testMs })
const SERIAL = Object.freeze({ concurrency: false })
/** One fixture run may boot, fail, stop and exit: the boot, the guard's wait and both stop waits. */
const EXIT_BUDGET_MS = BUDGET.bootMs + BUDGET.readyMs + 2 * BUDGET.stopMs
/** Runs the exit fixture under plain `node --test` (no --test-force-exit) and answers how it ended. */
function plainRun(sdk, mode) {
  const run = spawnSync(NODE, ['--test', EXIT.fixture], {
    env: { ...process.env, [EXIT.sdkEnv]: sdk, [EXIT.modeEnv]: mode },
    encoding: 'utf8',
    timeout: EXIT_BUDGET_MS,
    killSignal: 'SIGKILL',
  })
  return { status: run.status, signal: run.signal, tail: (run.stdout + run.stderr).slice(-4000) }
}

export function registerAddedReviewCases(sdk) {
  describe(`C-WIRE review added rows [SDK ${sdk}]`, SERIAL, () => {
    for (const [mode, title] of [[EXIT.mode.ok, 'after a normal boot'], [EXIT.mode.fail, 'after a boot that fails once the worker started (the services guard)']]) {
      test(`HARNESS ST (added): a wire file under plain node --test exits by itself ${title}`, T, () => {
        const run = plainRun(sdk, mode)
        assert.equal(run.signal, null, 'the run did not exit within its budget and was killed:\n' + run.tail)
        assert.equal(run.status, EXIT.exitedOk, run.tail)
      })
    }
  })

  for (const name of LATER_ROWS) test(`${name} [SDK ${sdk}]`, { skip: MOVED }, () => {})
}
