/**
 * Legacy notice reconciliation (audit B3, M4):
 * - journalImports decides every pre-queue notice against the session's admission, parked and
 *   removal evidence before selecting it: a positively admitted notice is never re-enqueued,
 *   whatever its journal state; a removed one is never replayed;
 * - a pre-queue pending-request reminder key (`<pluginId>:<sessionId>:<seq>`) converts to the
 *   queue's key (`<sessionId>:<seq>`) only for the recorded manager session.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { coreModule } from './manager/inproc.mjs'

const load = (file) => coreModule(path.resolve(import.meta.dirname, '../src', file))
const { journalImports, NO_LEGACY_EVIDENCE } = await load('wake-queue/notices.js')
const { PENDING_REQUESTS, reminderKeyOfLegacy } = await load('manager/pending-requests.js')

const STATE = { pending: 'pending', accepted: 'accepted' }
const options = (evidence) => ({ evidence, isMail: (entry) => entry.pluginId === 'fishball-mail-triage', ...STATE })
const entry = (id, fields) => ({ pluginId: 'example-plugin', dedupeKey: 'k-' + id, notificationId: id, text: 't', message: { id }, ...fields })
const evidence = ({ admitted = [], parked = [], removed = [] } = {}) => ({ admitted: new Set(admitted), parked: new Set(parked), removed: new Set(removed) })
const ids = (list) => list.map(({ notificationId }) => notificationId)

const pending = (id, wake = true) => entry(id, { state: STATE.pending, wake })
const held = (id) => entry(id, { state: STATE.accepted, wake: false, holding: true })
const waking = (id) => entry(id, { state: STATE.accepted, wake: true, holding: false })

test('B3-DT-01 decision table: evidence before journal state', () => {
  const rows = [
    // [entry, evidence, imported?]
    [pending('p-none'), {}, true],
    [pending('p-parked'), { parked: ['p-parked'] }, true],
    [pending('p-admitted'), { admitted: ['p-admitted'] }, false],
    [pending('p-removed'), { removed: ['p-removed'] }, false],
    [held('h-none'), {}, true],
    [held('h-admitted'), { admitted: ['h-admitted'] }, false],
    [held('h-removed'), { removed: ['h-removed'] }, false],
    [waking('w-none'), {}, false],
    [waking('w-parked'), { parked: ['w-parked'] }, true],
    [waking('w-admitted'), { admitted: ['w-admitted'] }, false],
  ]
  for (const [item, given, expected] of rows) {
    assert.deepEqual(ids(journalImports([item], options(evidence(given)))), expected ? [item.notificationId] : [], item.notificationId)
  }
})

test('B3-EP-01 no evidence keeps the pre-queue selection; mail, retired and post-queue entries are never imported', () => {
  const list = [pending('a'), held('b'), waking('c'), { ...pending('m'), pluginId: 'fishball-mail-triage' }, { ...pending('r'), retired: true }, { ...pending('n'), message: undefined }]
  assert.deepEqual(ids(journalImports(list, options(NO_LEGACY_EVIDENCE))), ['a', 'b'])
  assert.deepEqual(ids(journalImports(list, { isMail: options().isMail, ...STATE })), ['a', 'b'])
})

test('M4-DT-01 legacy reminder keys convert only for the recorded session', () => {
  const plugin = PENDING_REQUESTS.pluginId
  assert.equal(reminderKeyOfLegacy(`${plugin}:s-1:0`, 's-1'), PENDING_REQUESTS.key('s-1', 0))
  assert.equal(reminderKeyOfLegacy(`${plugin}:s-1:42`, 's-1'), PENDING_REQUESTS.key('s-1', 42))
  assert.ok(PENDING_REQUESTS.key('s-1', 42).startsWith(PENDING_REQUESTS.key('s-1', '')), 'the converted key passes the current eligibility prefix')
  // A session id that itself contains the separator still belongs to its own session.
  assert.equal(reminderKeyOfLegacy(`${plugin}:a:b:7`, 'a:b'), PENDING_REQUESTS.key('a:b', 7))
  for (const [key, session] of [
    [`${plugin}:s-1:42`, 's-2'],
    [`${plugin}:s-1:42`, undefined],
    [`${plugin}:s-1:42`, ''],
    [`${plugin}:s-1:-1`, 's-1'],
    [`${plugin}:s-1:01`, 's-1'],
    [`${plugin}:s-1:1.5`, 's-1'],
    [`${plugin}:s-1:`, 's-1'],
    [`${plugin}:s-1`, 's-1'],
    [`${plugin}:s-1:99999999999999999999`, 's-1'],
    ['s-1:42', 's-1'],
    [`other-plugin:s-1:42`, 's-1'],
    [undefined, 's-1'],
  ]) assert.equal(reminderKeyOfLegacy(key, session), undefined, String(key) + ' / ' + String(session))
})
