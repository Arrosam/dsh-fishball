import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIXTURE, HEARTBEAT, TURN } from './support/constants.mjs'
import { HeartbeatScenarioHelper, TWO, config, row, show } from './support/scenario.mjs'

const PATH_OPS = ['access', 'appendFile', 'copyFile', 'cp', 'exists', 'link', 'lstat', 'open', 'readFile', 'realpath',
  'rename', 'rm', 'stat', 'symlink', 'truncate', 'unlink', 'writeFile', 'createReadStream', 'createWriteStream']

// Forward calls unchanged, including both paths for atomic replacement. Named ESM imports need syncing too.
function traceFile(t, target) {
  const accesses = []
  for (const api of [fs, fs.promises]) {
    for (const op of PATH_OPS.flatMap((name) => [name, `${name}Sync`])) {
      const original = api[op]
      if (typeof original !== 'function') continue
      t.mock.method(api, op, function (...args) {
        for (const value of args.slice(0, TWO)) {
          const file = value instanceof URL ? fileURLToPath(value) : value
          if ((typeof file === 'string' || Buffer.isBuffer(file)) && path.resolve(String(file)) === target) {
            accesses.push(op)
            break
          }
        }
        return Reflect.apply(original, this, args)
      })
    }
  }
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  return accesses
}

row('F07-2', 'legacy', 'no focus file access, tool declaration or marker on load, firing, re-arm and restart', async (t) => {
  const s = new HeartbeatScenarioHelper(t)
  const { home } = await s.ensureLab()
  const target = path.join(home, HEARTBEAT.storeDir, HEARTBEAT.storeFile)
  fs.mkdirSync(path.dirname(target))
  const accesses = traceFile(t, target)
  const seed = show({ v: HEARTBEAT.storeVersion, focus: FIXTURE.focus })
  await writeFile(target, seed)
  assert.equal(await readFile(target, 'utf8'), seed)
  const controls = accesses.splice(0)
  assert.ok(controls.includes('writeFile') && controls.includes('readFile'))
  const cfg = config(TWO)
  const initial = await s.open(cfg, { autoTurn: true })
  await initial.turn(TURN.real)
  await s.expectFire()
  await s.expectFire()
  const resumed = await s.restart(0, cfg)
  await resumed.turn(TURN.real)
  await s.expectFire()
  await resumed.close()
  const declarations = [initial.declarations, resumed.declarations]
  const summaries = [...initial.notices, ...resumed.notices].map((n) => n.summary)
  t.diagnostic('F07-2 ' + show({ controls, accesses, declarations, summaries }))
  assert.deepEqual(accesses, [])
  for (const tools of declarations) assert.deepEqual(tools, { manager: [], global: [] })
  for (const summary of summaries) {
    assert.ok(!summary.includes(FIXTURE.focus))
    assert.equal(summary, summaries[0])
  }
  assert.equal(await readFile(target, 'utf8'), seed)
})
