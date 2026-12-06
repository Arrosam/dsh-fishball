/**
 * HT-KILL (ARCHITECTURE.md §5.3, real-kill variant; §2.5 recovery, §2.8 layer 1): a real child process
 * (t9-child.mjs: the T9 rig with core's manager session, SessionStore, journal, durable files, fence and
 * coordinator over a temp home) is held at a faults-port barrier and killed with SIGKILL there, so no finally,
 * release or close runs. A fresh process then starts as the app does: recover() inside session.start(),
 * activation, resume() (repeated while the latest generation is a crash rollback, which retries at once).
 *
 * Cut points (ST): the pointer publication before and after its rename; the fence while it holds the process lock
 * and the old session's write lease (before the backup); after publication while the old lease is kept (§2.8).
 * Oracle per row: exactly one writable manager (the pointer's session, live and leased by it alone), the pointer
 * names a stored session at every moment, no lost or duplicated archive or successor (the stored sessions are
 * exactly the cleaned generations' archives and the last successor), the backup exists from backed-up until
 * complete, and neither the lock nor a lease is stuck after the kill.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { REQ, T9, T9Home, T9Process, idOf, spawnChild } from './t9-fixtures.mjs'
import { between } from './b6-fixtures.mjs'

const CASE = Object.freeze({ timeout: 300000 })
/** A crash rollback retries at once; one more resume() per possible rollback is enough (harness bound). */
const MAX_RESUMES = 3
/** [point, phase, what the kill interrupts, the generation the pointer names right after the kill]. */
const CUTS = Object.freeze([
  ['pointer', 'before', 'the pointer publication before its rename', 'source'],
  ['pointer', 'after', 'the pointer publication after its rename', 'successor'],
  ['backup', 'before', 'the fence holding the process lock and the old lease', 'source'],
  ['rebind', 'before', 'the old lease kept after publication (§2.8 layer 1)', 'successor'],
])

/** One case's home; processes are closed and the home removed in one teardown. */
function scope(t) {
  const home = T9Home.create()
  const procs = []
  t.after(async () => { for (const p of procs.reverse()) await p.close().catch(() => {}); home.dispose() })
  return { home, open: async (options) => { const p = await T9Process.open(home, options); procs.push(p); return p } }
}
/** Lease id and give it back at once: nothing else holds it. */
const leasable = async (p, id, what) => (await p.store.lease(id).catch((e) => assert.fail(what + ' is stuck after the kill (' + e?.name + ')'))).release()

/** The sessions a finished history may store: every cleaned generation's archives and the last successor. */
async function expectedSessions(home) {
  const ids = []
  for (const g of await home.generations()) {
    const j = await home.journalOf(g)
    if (j?.state === 'cleaned') ids.push(...j.archives.map((a) => a.sessionId))
  }
  ids.push((await home.pointer()).sessionId)
  return ids.sort()
}

export function registerT9KillCases() {
  for (const [point, phase, what, names] of CUTS) {
    caseTest('HT-KILL-ST-01', point + ' ' + phase, 'SIGKILL at ' + what + ', then a fresh process: one writable manager, the pointer resumable, no lost or duplicated archive or successor, backup until complete, lock and lease not stuck', CASE, async (t) => {
      const s = scope(t)
      const seed = await s.open({ coordinator: 'none', seed: true })
      await seed.close()
      const source = s.home.seeded.header.id

      const child = spawnChild({ mode: T9.child.mode.rotate, root: s.home.root, point, phase })
      t.after(() => child.kill())
      const at = await child.next(T9.child.message.reached)
      assert.equal((await child.kill()).signal, T9.child.kill, 'harness: the child was not killed')

      const killed = await s.home.latest()
      const pointer = await s.home.pointer()
      assert.equal(pointer.sessionId, names === 'source' ? source : killed.successor?.sessionId, 'the pointer after the kill')
      if (between(killed.state, 'backed-up', 'complete')) assert.ok(await s.home.backupExists(killed.generation), 'no backup at ' + killed.state)

      // Before any recovery: the pointer's session is stored, and no lease died with the child.
      const probe = await s.open({ coordinator: 'none', recover: false })
      assert.ok(await probe.exists(pointer.sessionId), 'the pointer names no stored session')
      for (const id of new Set([source, killed.successor?.sessionId].filter(Boolean))) if (await probe.exists(id)) await leasable(probe, id, id)
      await probe.close()

      const p = await s.open({ coordinator: 'rotation' })
      await p.ready()
      for (let i = 0; i < MAX_RESUMES && (await s.home.latest())?.state !== 'cleaned'; i++) await p.coordinator.resume()
      const j = await s.home.until(['cleaned'])
      if (names === 'successor') assert.equal(j.generation, killed.generation, 'a published generation was not carried forward')
      else assert.equal((await s.home.journalOf(killed.generation)).state, REQ.rolledBack, 'the killed generation was not rolled back')

      const now = await s.home.pointer()
      assert.deepEqual(now, { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) })
      assert.deepEqual(p.ctx.agents.list().map((a) => idOf(a)), [now.sessionId], 'not exactly one live manager')
      assert.equal(idOf(p.port.live()), now.sessionId)
      await assert.rejects(p.store.lease(now.sessionId), 'a second writer could lease the manager')
      assert.deepEqual((await p.listed()).sort(), await expectedSessions(s.home), 'orphan, duplicate or missing sessions')
      for (const g of await s.home.generations()) assert.equal(await s.home.backupExists(g), false, 'backup left in generation ' + g)
      assert.ok(at.arg, 'harness: no barrier argument')
    })
  }
}
