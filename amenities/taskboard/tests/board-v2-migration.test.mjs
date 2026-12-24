// The board store step from version 1 to 2 (src/watch/migration.js): backup bytes, version gate, failure leaves board.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { migrateWatchBoard } from '../src/watch/migration.js'
import { STORE, WATCH_MIGRATION } from '../src/constants/persistence.js'
import { emptyDoc, openStore } from '../src/store.js'

const DOMAIN = STORE.domain
const FILE = DOMAIN + '.json'
const AT = Date.parse('2026-12-20T01:02:03.456Z')
const BACKUP = DOMAIN + '.pre-watch-v2-20261220T010203Z.json.bak'

function tempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'board-v2-migration-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, 'storages')
  fs.mkdirSync(dir, { recursive: true })
  return { home, dir, file: path.join(dir, FILE) }
}
function fakeStore(log, { restamp } = {}) {
  return {
    async restamp() { log.push('restamp'); if (restamp) return restamp() },
    async change(fn) { log.push('change'); return fn({}) },
    read() { return {} },
  }
}
function ctxOf(home) { return { get: (key) => (key === 'profileContext' ? { home } : undefined) } }
const v1Body = (tasks = [{ id: 't_1', title: 'Legacy watch', kind: 'watching', status: 'watching' }]) =>
  JSON.stringify({ unit: { name: DOMAIN, version: 1 }, global: { revision: 3, tasks, watchHooks: [{ id: 'wh_1', title: 'Legacy' }] }, tables: {} })
const v2Body = (tasks = [{ id: 't_2', title: 'Already v2', kind: 'watching', status: 'watching', watch: { schema: 2 } }]) =>
  JSON.stringify({ unit: { name: DOMAIN, version: 2 }, global: { revision: 4, tasks }, tables: {} })

test('board domain is version 2 with compatible version 1 and the watch backup naming pattern', () => {
  assert.equal(STORE.domain, 'fishball_task_scopes_v4')
  assert.equal(STORE.version, 2)
  assert.deepEqual([...STORE.compatibleVersions], [1])
  assert.equal(WATCH_MIGRATION.backup(DOMAIN, AT), BACKUP)
  assert.match(BACKUP, /^fishball_task_scopes_v4\.pre-watch-v2-\d{8}T\d{6}Z\.json\.bak$/)
})

test('migrateWatchBoard on a v1 board makes a byte-identical backup and calls restamp only', async (t) => {
  const { home, dir, file } = tempHome(t)
  const original = v1Body()
  fs.writeFileSync(file, original)
  const log = []
  const logger = { warn() {}, info() {}, error() {} }
  await migrateWatchBoard({ ctx: ctxOf(home), store: fakeStore(log), now: () => AT, logger })
  const files = fs.readdirSync(dir).sort()
  assert.deepEqual(files, [FILE, BACKUP].sort(), 'exactly the board and one backup exist')
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'board file is not rewritten by the migration itself')
  assert.equal(fs.readFileSync(path.join(dir, BACKUP), 'utf8'), original, 'backup holds the original bytes')
  assert.deepEqual(log, ['restamp'], 'restamp is used (not a content change) to stamp domain version 2')
})

test('migrateWatchBoard is a no-op when the file is absent or already version 2', async (t) => {
  const { home, dir, file } = tempHome(t)
  const logger = { warn() {}, info() {}, error() {} }
  let log = []
  await migrateWatchBoard({ ctx: ctxOf(home), store: fakeStore(log), now: () => AT, logger })
  assert.deepEqual(fs.readdirSync(dir), [], 'no file: no backup/write')
  assert.deepEqual(log, [])
  const original = v2Body()
  fs.writeFileSync(file, original)
  log = []
  await migrateWatchBoard({ ctx: ctxOf(home), store: fakeStore(log), now: () => AT, logger })
  assert.deepEqual(fs.readdirSync(dir), [FILE], 'v2 file: no backup is made')
  assert.deepEqual(log, [], 'v2 file: restamp/change not called')
  assert.equal(fs.readFileSync(file, 'utf8'), original)
})

test('migrateWatchBoard backup failure rejects and never restamps the board', async (t) => {
  const { home, dir, file } = tempHome(t)
  const original = v1Body()
  fs.writeFileSync(file, original)
  fs.mkdirSync(path.join(dir, BACKUP), { recursive: true })
  const log = []
  let rejected
  try {
    await migrateWatchBoard({ ctx: ctxOf(home), store: fakeStore(log), now: () => AT, logger: { warn() {}, info() {}, error() {} } })
  } catch (error) { rejected = error }
  assert.ok(rejected, 'backup failure must reject')
  assert.equal(rejected.code, 'board-unavailable')
  assert.deepEqual(log, [], 'restamp is not called after failed backup')
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'board bytes unchanged after backup failure')
})

test('migrateWatchBoard rejects when the restamp write fails after backup', async (t) => {
  const { home, dir, file } = tempHome(t)
  const original = v1Body()
  fs.writeFileSync(file, original)
  const log = []
  const store = fakeStore(log, { restamp: async () => { throw Object.assign(new Error('disk failed'), { code: 'unavailable' }) } })
  await assert.rejects(() => migrateWatchBoard({ ctx: ctxOf(home), store, now: () => AT, logger: { warn() {}, info() {}, error() {} } }), (error) => error.code === 'board-unavailable')
  assert.deepEqual(log, ['restamp'])
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'stored board stays v1 on write failure')
  assert.ok(fs.existsSync(path.join(dir, BACKUP)), 'backup was written before the attempted restamp')
})

test('openStore spec is domain v2 compatible with v1 and restamp writes version 2 without changing tasks', async (t) => {
  const { home, dir, file } = tempHome(t)
  const baseDoc = JSON.parse(JSON.stringify(emptyDoc()))
  baseDoc.tasks = [{ id: 't_keep', kind: 'watching', status: 'watching', title: 'Legacy kept', version: 2, createdAt: 1, updatedAt: 1, project_id: 'p_default', note: 'n', taskSessionId: null }]
  const original = JSON.stringify({ unit: { name: DOMAIN, version: 1 }, global: baseDoc, tables: {} })
  fs.writeFileSync(file, original)
  let specSeen
  let current = JSON.parse(JSON.stringify(baseDoc))
  const writes = []
  const storageDir = path.join(home, 'storages')
  const ctx = {
    storage: { domain: { open: async (spec) => {
      specSeen = spec
      return {
        global: {
          get: () => current,
          set: async (next) => {
            writes.push(next)
            current = JSON.parse(JSON.stringify(next))
            fs.writeFileSync(file, JSON.stringify({ unit: { name: spec.name, version: spec.version }, global: next, tables: {} }))
          },
        },
        close() {},
      }
    } } },
    get: (key) => (key === 'profileContext' ? { home } : undefined),
  }
  const store = await openStore(ctx, { defineDomain: (spec) => spec })
  assert.equal(specSeen.name, DOMAIN)
  assert.equal(specSeen.version, 2)
  assert.deepEqual([...specSeen.compatibleVersions], [1])
  assert.deepEqual(store.read().tasks, baseDoc.tasks, 'v1 board opens with its tasks in memory')
  await migrateWatchBoard({ ctx, store, now: () => AT, logger: { warn() {}, info() {}, error() {} } })
  assert.equal(writes.length, 1, 'restamp triggers exactly one domain write')
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(stored.unit.version, 2, 'stored unit is stamped version 2')
  assert.deepEqual(stored.global.tasks, baseDoc.tasks, 'tasks are unchanged by restamp')
  assert.deepEqual(stored.global, baseDoc, 'global document content is unchanged')
  assert.equal(fs.readFileSync(path.join(dir, BACKUP), 'utf8'), original, 'byte-checked pre-migration backup exists')
})
