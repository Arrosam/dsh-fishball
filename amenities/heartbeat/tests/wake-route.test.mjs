/**
 * HB-WAKE-UC-01 (wake-unified, the owner 2026-12-09: "所有的持续唤醒功能应该都走同一套逻辑，复用一样的代码"; the wake idle
 * trigger 2026-12-10 left the heartbeat's own wait, its interval, as the shared trigger's caller gap): the heartbeat
 * fires through fishball-shared/idle-wake. Static, over this package's own source files (index.js and src/**).
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const PACKAGE = path.join(import.meta.dirname, '..')
const SHARED = Object.freeze({ module: 'fishball-shared/idle-wake', name: 'createIdleWake' })

function sources() {
  const out = [path.join(PACKAGE, 'index.js')]
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.js')) out.push(full)
    }
  }
  walk(path.join(PACKAGE, 'src'))
  return out.map((file) => readFileSync(file, 'utf8'))
}

test('HB-WAKE-UC-01: the heartbeat imports createIdleWake from \'fishball-shared/idle-wake\' (the one trigger of every persistent wake)', () => {
  const pattern = new RegExp('import\\s*\\{[^}]*\\b' + SHARED.name + '\\b[^}]*\\}\\s*from\\s*[\'"]' + SHARED.module + '[\'"]')
  assert.ok(sources().some((code) => pattern.test(code)), SHARED.name + ' is not imported from ' + SHARED.module)
})
