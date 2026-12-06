/**
 * The G0 spike's DSH row (lab only). Config: {phase: 'stage' | 'cold', out: <evidence folder>}. Runs
 * its phase once per evidence folder (a phase whose result file exists is skipped, so a restart does
 * not repeat it) and writes <out>/<phase>.json; the stage phase also writes <out>/state.json for the
 * cold phase. It mounts test-helpers' scripted model itself, after binding the runtime it needs.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { SPIKE } from './constants.mjs'
import { bindLabRuntime } from './runtime-env.mjs'

export const name = 'history-spike-probe'
export const inject = ['agents', 'sessionPersistence', 'sessionQuery', 'workspaceRegistry', 'agentPresets', 'sessionController', 'llm']

const exists = (file) => fs.access(file).then(() => true, () => false)

export function apply(ctx, config) {
  const { phase, out } = config
  const target = path.join(out, SPIKE.files[phase])
  ctx.effect(() => {
    let disposed = false
    void (async () => {
      if (await exists(target)) return
      bindLabRuntime(path.join(out, SPIKE.files.versions))
      const fake = await import('../../packages/test-helpers/fake-llm.mjs')
      ctx.plugin(fake)
      const gates = await import('./gates.mjs')
      const started = new Date().toISOString()
      let record
      try {
        if (phase === SPIKE.phases.stage) {
          const { result, state } = await gates.stagePhase(ctx)
          await fs.writeFile(path.join(out, SPIKE.files.state), JSON.stringify(state, null, 2) + '\n')
          record = result
        } else {
          const state = JSON.parse(await fs.readFile(path.join(out, SPIKE.files.state), 'utf8'))
          record = (await gates.coldPhase(ctx, state)).result
        }
      } catch (error) {
        record = { failed: { name: error?.name, message: String(error?.message ?? error), stack: String(error?.stack ?? '').split('\n').slice(0, 8) } }
      }
      if (disposed) return
      await fs.writeFile(target, JSON.stringify({ phase, started, finished: new Date().toISOString(), pid: process.pid, ...record }, null, 2) + '\n')
    })()
    return () => { disposed = true }
  }, 'history-spike-probe')
}
