/**
 * HT-KILL (ARCHITECTURE.md §5.3 real-kill variant, §2.4 settle): a real child process (t9-child.mjs, the T9 rig) is
 * held at the faults-port barrier right after the pointer rename and killed with SIGKILL, so no finally, release or
 * close runs. A fresh process then starts as the app does (recover() in session.start(), activation, resume()).
 * Oracle: the published generation is carried forward to done, exactly one writable manager (the pointer's session),
 * nothing deleted or unaccounted for, no lease stuck. Every other cut point is a crash fault of HT-V3-FUZZ.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { REQ, T9, idOf, spawnChild, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 300000 })
/** One more resume() per possible crash rollback is enough (harness bound). */
const MAX_RESUMES = 3
/** [point, phase, what the kill interrupts, the generation the pointer names right after the kill]. */
const CUTS = Object.freeze([['pointer', 'after', 'the pointer publication after its rename', 'successor']])

const scope = t9Scope
/** Lease id and give it back at once: nothing else holds it. */
const leasable = async (p, id, what) => (await p.store.lease(id).catch((e) => assert.fail(what + ' is stuck after the kill (' + e?.name + ')'))).release()


export function registerT9KillCases() {
  for (const [point, phase, what, names] of CUTS) {
    caseTest('HT-KILL-ST-01', point + ' ' + phase, 'SIGKILL at ' + what + ', then a fresh process: one writable manager on a done generation, the pointer resumable, nothing deleted, lock and lease not stuck', CASE, async (t) => {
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

      // Before any recovery: the pointer's session is stored, and no lease died with the child.
      const probe = await s.open({ coordinator: 'none', recover: false })
      assert.ok(await probe.exists(pointer.sessionId), 'the pointer names no stored session')
      for (const id of new Set([source, killed.successor?.sessionId].filter(Boolean))) if (await probe.exists(id)) await leasable(probe, id, id)
      await probe.close()

      const p = await s.open({ coordinator: 'rotation' })
      await p.ready()
      for (let i = 0; i < MAX_RESUMES && (await s.home.latest())?.state !== REQ.done; i++) await p.coordinator.resume()
      const j = await s.home.until([REQ.done])
      if (names === 'successor') assert.equal(j.generation, killed.generation, 'a published generation was not carried forward')
      else assert.equal((await s.home.journalOf(killed.generation)).state, REQ.rolledBack, 'the killed generation was not rolled back')

      const now = await s.home.pointer()
      assert.deepEqual(now, { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) })
      assert.deepEqual(p.ctx.agents.list().map((a) => idOf(a)), [now.sessionId], 'not exactly one live manager')
      assert.equal(idOf(p.port.live()), now.sessionId)
      await assert.rejects(p.store.lease(now.sessionId), 'a second writer could lease the manager')
      assert.deepEqual((await p.listed()).sort(), await s.home.keptSessions((id) => p.exists(id)), 'a session outside every generation, or the pointer\'s missing')
      assert.ok(await p.exists(source), 'the source was deleted')
      assert.ok(at.arg, 'harness: no barrier argument')
    })
  }
}
