/**
 * HT-REV: regression cases for the independent review of the history trim (P1-1 … P3-12), black box from the
 * review's "Test:" lines and ARCHITECTURE.md §2.6–2.8. The principle every case checks: when the disk pointer, the
 * journal or ownership is uncertain, both copies are preserved and the rotation stops; nothing is deleted on a cached
 * or in-memory belief. Rig: t9-fixtures.mjs (real in-process DSH, core's manager session and port, real
 * SessionStore, journal, fence, coordinator).
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { historyError, hostError } from './b6-fixtures.mjs'
import { REQ, T9Home, T9Process, crashAt, idOf } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const ALL = Object.freeze(['cleaned', 'rolled-back', 'paused'])

/** One case's home and processes; one teardown closes every process, then removes the home. */
function scope(t) {
  const home = T9Home.create()
  const procs = []
  t.after(async () => { for (const p of procs.reverse()) await p.close().catch(() => {}); home.dispose() })
  return { home, open: async (options) => { const p = await T9Process.open(home, options); procs.push(p); return p } }
}
/** Runs fn once: the first call's outcome, later calls pass through to fallback. */
const once = (fn, fallback) => { let done = false; return (...args) => (done ? fallback(...args) : (done = true, fn(...args))) }
/** Settles a job: ready() (the job runs inside resume()), its outcome swallowed; answers the latest journal. */
async function settle(s, p) {
  await p.ready().catch(() => {})
  await p.quiet()
  return s.home.latest()
}
/** A restart as the app does it (recover in start, activation, resume); answers the new process. */
async function restart(s) {
  const p = await s.open({ coordinator: 'rotation' })
  await p.manager.activate().catch(() => {})
  await p.coordinator.resume().catch(() => {})
  await p.quiet()
  return p
}

export function registerT9ReviewCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, CASE, fn)

  // ============================================================== P1-1: a successful rename is a publication
  /** [row, options(s) for the first process]: the rename itself succeeds; what follows it fails. */
  const AFTER_RENAME = [
    ['the published journal write fails', () => ({
      filesWrap: (files) => {
        const write = once(async (j) => { if (j.state === 'published') throw hostError(); return files.writeJournal(j) }, (j) => files.writeJournal(j))
        return Object.freeze({ ...files, writeJournal: (j) => (j.state === 'published' ? write(j) : files.writeJournal(j)) })
      },
    })],
    ['the pointer read-back fails', () => ({
      portWrap: (port) => Object.freeze({ ...port, publish: once(async (next) => { await port.publish(next); throw await historyError(REQ.code.publishFailed) }, (next) => port.publish(next)) }),
    })],
  ]
  for (const [row, optionsOf] of AFTER_RENAME) {
    t('HT-REV-01', row, 'the pointer rename succeeded but ' + row + ': no rolled-back journal over a published pointer, source, successor and backup kept until cleanup; after a restart the successor is the manager', async (tc) => {
      const s = scope(tc)
      const p = await s.open({ coordinator: 'rotation', seed: true, ...optionsOf(s) })
      const j = await settle(s, p)
      const successor = j.successor?.sessionId
      assert.ok(successor, 'harness: no successor was staged')
      assert.equal((await s.home.pointer()).sessionId, successor, 'harness: the rename did not happen')
      assert.ok(await p.exists(successor), 'the pointed-to successor was deleted')
      assert.notEqual(j.state, REQ.rolledBack, 'the journal says rolled-back while the pointer names the successor')
      if (j.state !== 'cleaned') {
        assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted before cleanup')
        assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted before cleanup')
      }
      await p.close()
      const next = await restart(s)
      assert.equal((await s.home.pointer()).sessionId, successor, 'the restart moved the pointer')
      assert.equal(idOf(next.port.live()), successor, 'the rightful manager is not live after the restart')
    })
  }
  t('HT-REV-01', 'the disk pointer was replaced, the cached one was not', 'chat.json names another session while the port still caches the source: the rotation does not overwrite it and deletes nothing', async (tc) => {
    const s = scope(tc)
    const other = { sessionId: REQ.successorPrefix + 'ht-rev-01-other' }
    let replaced = false
    const p = await s.open({
      coordinator: 'rotation', seed: true,
      // just before the publication: the owner (or another core) moved the pointer on disk
      faults: async ({ point, phase }) => { if (!replaced && point === 'pointer' && phase === 'before') { replaced = true; await p.createSession(other.sessionId); await (await s.home.files()).writePointer(other) } },
    })
    const j = await settle(s, p)
    assert.ok(replaced, 'harness: the publication was not reached')
    assert.deepEqual(await s.home.pointer(), other, 'the disk pointer was overwritten')
    assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted')
    assert.ok(await p.exists(j.successor.sessionId), 'the successor was deleted')
    assert.ok(await p.exists(other.sessionId), 'the pointed-to session was deleted')
  })
}
