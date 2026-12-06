/**
 * HT-REV: regression cases for the independent review of the history trim (P1-1 … P3-12), black box from the
 * review's "Test:" lines and ARCHITECTURE.md §2.6–2.8. The principle every case checks: when the disk pointer, the
 * journal or ownership is uncertain, both copies are preserved and the rotation stops; nothing is deleted on a cached
 * or in-memory belief. Rig: t9-fixtures.mjs (real in-process DSH, core's manager session and port, real
 * SessionStore, journal, fence, coordinator).
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { historyError, hostError } from './b6-fixtures.mjs'
import { REQ, barrier, cutRun, idOf, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
/** A one-letter change inside a stored text block (the JSON line stays valid). */
const DAMAGE = Object.freeze({ textKey: '"text":"', letter: /[a-z]/, from: 'a', to: 'b', blocker: 'rebind-question-open' })
/** Changes one letter of the first text block in a stored session file. */
async function damageText(file) {
  const text = await fsp.readFile(file, 'utf8')
  const at = text.indexOf(DAMAGE.textKey) + DAMAGE.textKey.length
  const i = text.slice(at).search(DAMAGE.letter) + at
  await fsp.writeFile(file, text.slice(0, i) + (text[i] === DAMAGE.from ? DAMAGE.to : DAMAGE.from) + text.slice(i + 1))
}
const locationOf = async (p, id) => (await p.ctx.sessionPersistence.stat(id)).location.path
const ALL = Object.freeze(['cleaned', 'rolled-back', 'paused'])

const scope = t9Scope
/** Runs fn once: the first call's outcome, later calls pass through to fallback. */
const once = (fn, fallback) => { let done = false; return (...args) => (done ? fallback(...args) : (done = true, fn(...args))) }
/** Settles a job: ready() (the job runs inside resume()), its outcome swallowed; answers the latest journal. */
async function settle(s, p) {
  await p.ready().catch(() => {})
  await p.quiet()
  return s.home.latest()
}
/** A seeded rotation process; setup(p) runs before ready() (the job runs inside it). */
async function seededReady(s, setup, options = {}) {
  const p = await s.open({ coordinator: 'rotation', seed: true, ...options })
  await setup?.(p)
  return { p, ready: p.ready() }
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

  // ============================================================== P1-2: app-ready keeps a fail-closed recovery closed
  /** [row, cut point, pointer change, the recovery code]: pairings recovery refuses (§2.5, §2.8). */
  const REFUSED = [
    ['complete, the pointer on the source', 'journal:complete', (src) => ({ sessionId: src }), REQ.code.rollbackInterrupted],
    ['retired, a pointer naming another session', 'journal:retired', () => ({ sessionId: REQ.successorPrefix + 'ht-rev-02-other' }), REQ.code.pointerUnknown],
  ]
  for (const [row, point, pointerOf, code] of REFUSED) {
    t('HT-REV-02', row, row + ': recovery refuses (' + code + '); app-ready resume() and a later notice advance nothing: pointer, journal, both sessions and the backup unchanged', async (tc) => {
      const s = scope(tc)
      const { source, journal } = await cutRun(s, point, 'after')
      await (await s.home.files()).writePointer(pointerOf(source))
      const journalFile = await s.home.journalPath(journal.generation)
      const before = { pointer: await s.home.pointerBytes(), journal: await fsp.readFile(journalFile, 'utf8'), backup: await s.home.backupExists(journal.generation) }
      assert.ok(before.backup, 'harness: no backup at ' + journal.state)
      const p = await s.open({ coordinator: 'rotation' })
      const refusal = await p.coordinator.recover().then(() => undefined, (e) => e)
      assert.equal(refusal?.code, code, 'harness: recovery did not refuse')
      await p.manager.activate().catch(() => {})
      await p.coordinator.resume().catch(() => {})
      p.coordinator.notice({ sessionId: source, ...journal.trigger })
      await p.quiet()
      assert.equal(await s.home.pointerBytes(), before.pointer, 'the pointer changed')
      assert.equal(await fsp.readFile(journalFile, 'utf8'), before.journal, 'the journal advanced')
      assert.ok(await p.exists(source), 'the source was deleted')
      assert.ok(await p.exists(journal.successor.sessionId), 'the successor was deleted')
      assert.ok(await s.home.backupExists(journal.generation), 'the backup was deleted')
    })
  }

  // ============================================================== P1-3: cleanup verifies the stored copies
  t('HT-REV-03', 'the successor\'s disk image damaged after reopen', 'the live successor stays intact but its stored seed is damaged: cleanup does not delete the source or the backup', async (tc) => {
    const s = scope(tc)
    let p
    const hold = barrier('rebind', 'before', { onReach: async () => damageText(await locationOf(p, (await s.home.latest()).successor.sessionId)) })
    p = await s.open({ coordinator: 'rotation', seed: true, faults: hold.faults })
    const ready = p.ready()
    await hold.reached
    hold.open()
    await ready.catch(() => {})
    await p.quiet()
    const j = await s.home.latest()
    assert.notEqual(j.state, 'cleaned', 'cleaned over a damaged stored successor')
    assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted')
    assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted')
  })
  t('HT-REV-03', 'an archive removed during a deferral', 'an archive verified before a deferral is gone when the job continues: no generation is cleaned without its stored archives; otherwise source and backup are kept', async (tc) => {
    const s = scope(tc)
    const { p, ready } = await seededReady(s, (proc) => { proc.participants[0].codes = [DAMAGE.blocker] })
    await ready
    const deferred = await s.home.latest()
    assert.equal(deferred.state, 'archive-verified', 'harness: the fence did not defer')
    const archive = deferred.archives[0].sessionId
    await fsp.rm(path.dirname(await locationOf(p, archive)), { recursive: true, force: true })
    p.participants[0].codes = []
    p.coordinator.notice({ sessionId: s.home.seeded.header.id, ...deferred.trigger })
    await s.home.until(ALL).catch(() => {})
    await p.quiet()
    const j = await s.home.latest()
    if (j.state === 'cleaned') {
      for (const a of j.archives) assert.ok(await p.exists(a.sessionId), 'cleaned while archive ' + a.sessionId + ' is not stored')
      return
    }
    assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted')
    if (j.backup) assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted')
  })
}
