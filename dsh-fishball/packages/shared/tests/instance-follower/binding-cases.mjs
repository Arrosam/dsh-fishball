/**
 * fishball-shared's `./instance-follower`, the binding lifecycle: how a row keeps one contribution
 * bound to the live, compatible `fishballInstance` (README; DESIGN.md §33; extension points §1).
 * Black box over a real cordis Context of the current DSH (world.mjs): the observations are
 * `binding.attached()`, the instances `attach` is handed and the disposes it returns being called.
 * Oracles and their sources: constants.mjs. The id index is ../README.md.
 *
 * - FOLLOW-EP-01 / FOLLOW-EP-02: newer or unversioned at load; compatible, older, newer or unversioned on arrival;
 * - FOLLOW-BVA-01: apiVersion v − 1, v, v + 1 for a row requesting v1 (the host's version is honoured);
 * - FOLLOW-ST-01: the walk present → replaced → removed → present, then FOLLOW-ST-02 one row per
 *   transition (incompatible replacements, unrelated services, a provider still loading, the row's
 *   own disposal, a failed attach, a replacement during attach);
 * - FOLLOW-HOST-01: the shared v2 host contract.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FISHBALL_HOST, followInstance } from 'fishball-shared/instance-follower'
import { ABSENT_VERSION, API, BOUNDS, FIXTURE, HOST, PARTITIONS } from './constants.mjs'
import { assertBound, worldFor } from './world.mjs'
import { assertTable } from '../support/table.mjs'

const versionLabel = (v) => (v === ABSENT_VERSION ? 'none' : String(v))

/** Every attachment so far was disposed exactly once, except the live ones (never disposed). */
function assertDisposedOnce(w, what) {
  assert.deepEqual(w.attaches.filter((a) => a.disposed > 1).map((a) => a.instance.gen), [], what + ': disposed more than once')
}

export function registerBindingCases() {
  // ================================================================ FOLLOW-EP-01 / -02: the partitions
  caseTest('FOLLOW-EP-01', 'at load', 'a newer or unversioned instance present at load: nothing attached', async (t) => {
    for (const p of PARTITIONS.filter((p) => p.atLoad)) {
      const w = await worldFor(t, { apiVersion: API.current })
      await w.provideCore(p.instance)
      await w.loadRow()
      assertBound(w, null, p.label)
      assert.equal(w.attaches.length, 0, p.label + ': attach calls')
    }
  })
  caseTest('FOLLOW-EP-02', 'on arrival', 'arriving after load, followed through internal/service: only a compatible instance is attached', async (t) => {
    for (const p of PARTITIONS) {
      const w = await worldFor(t, { apiVersion: API.current })
      await w.loadRow()
      assertBound(w, null, p.label + ', before')
      const instance = await w.provideCore(p.instance)
      assertBound(w, p.attached ? instance : null, p.label)
      assert.equal(w.attaches.length, p.attached ? 1 : 0, p.label + ': attach calls')
    }
  })

  // ================================================================ FOLLOW-BVA-01: apiVersion boundaries
  caseTest('FOLLOW-BVA-01', 'v1 host', 'a row requesting v1 attaches exactly v1: not v0, not v2', async (t) => {
    for (const b of BOUNDS) {
      const w = await worldFor(t, { apiVersion: b.host })
      const instance = await w.provideCore(b.instance)
      await w.loadRow()
      assertBound(w, b.attached ? instance : null, `host ${b.host}, instance ${versionLabel(b.instance)}`)
    }
  })

  // ================================================================ FOLLOW-ST-01: the main walk
  caseTest('FOLLOW-ST-01', 'walk', 'present → replaced → removed → present: each instance attached while it is the live one, each detached exactly once', async (t) => {
    const w = await worldFor(t, { apiVersion: API.current })
    const first = await w.provideCore(API.current)
    await w.loadRow()
    assertBound(w, first, 'present')

    const second = await w.replaceCore(API.current)
    assertBound(w, second, 'replaced')
    assert.equal(w.attaches[0].disposed, 1, 'the replaced instance\'s contribution was disposed')

    await w.removeCore()
    assertBound(w, null, 'removed')
    assert.equal(w.attaches[1].disposed, 1, 'the removed instance\'s contribution was disposed')

    const third = await w.provideCore(API.current)
    assertBound(w, third, 'present again')
    assert.deepEqual(w.attaches.map((a) => a.instance), [first, second, third], 'one attach per instance, in order')
    assertDisposedOnce(w, 'walk')
  })

  // ================================================================ FOLLOW-ST-02: one row per transition
  const TRANSITIONS = [
    [1, 'compatible → older', 'the contribution leaves the old instance; the older one gets nothing', async (w) => {
      await w.provideCore(API.current); await w.loadRow()
      await w.replaceCore(API.older)
      assertBound(w, null, 'older')
      assert.equal(w.attaches[0].disposed, 1)
    }],
    [2, 'older → compatible', 'nothing until the compatible instance arrives, then attached', async (w) => {
      await w.provideCore(API.older); await w.loadRow()
      assertBound(w, null, 'older')
      const next = await w.replaceCore(API.current)
      assertBound(w, next, 'compatible')
    }],
    [4, 'present, another service changes', 'an internal/service event for another name changes nothing', async (w) => {
      const core = await w.provideCore(API.current); await w.loadRow()
      await w.provideOther()
      assertBound(w, core, 'unchanged')
      assert.equal(w.attaches.length, 1, 'no second attach')
      assert.equal(w.attaches[0].disposed, 0, 'not detached')
    }],
    [5, 'loading → active', 'a provider still loading reads as absent; it is attached when it becomes active', async (w) => {
      await w.loadRow()
      const loading = await w.provideLoadingCore(API.current)
      assertBound(w, null, 'loading')
      await loading.finish()
      assertBound(w, loading.instance, 'active')
    }],
    [6, 'row disposed while bound', 'disposing the row disposes the contribution once; a later core change reaches nothing', async (w) => {
      await w.provideCore(API.current); await w.loadRow()
      await w.disposeRow()
      assert.equal(w.attaches[0].disposed, 1, 'disposed with the row')
      await w.replaceCore(API.current)
      await w.removeCore()
      assert.equal(w.attaches.length, 1, 'no attach after the row left')
      assert.equal(w.attaches[0].disposed, 1, 'not disposed twice')
    }],
    [7, 'attach throws → same instance announced again', 'a failed attach is not a binding: the error is contained (R1: not thrown to the publisher), attached() stays false, the next announcement retries and binds once, disposed once with the row', async (w) => {
      await w.loadRow()
      await assert.doesNotReject(w.provideCore(API.current), 'the attach error is contained, not thrown to the publisher')
      assert.equal(w.attempts, 1, 'attach was tried')
      assertBound(w, null, 'after the failed attach')
      await w.announceCore()
      assert.equal(w.attempts, 2, 'retried on the same-instance announcement')
      assert.equal(w.attaches.length, 1, 'one successful attach')
      assertBound(w, w.attaches[0].instance, 'after the retry')
      await w.announceCore()
      assert.equal(w.attempts, 2, 'a bound instance is not attached again')
      await w.disposeRow()
      assert.equal(w.attaches[0].disposed, 1, 'disposed once with the row')
    }, { failingAttaches: 1 }],
  ]
  for (const [row, from, title, walk, options] of TRANSITIONS) {
    caseTest('FOLLOW-ST-02', row, `${from}: ${title}`, async (t) => {
      const w = await worldFor(t, { apiVersion: API.current, ...options })
      await walk(w)
      assertDisposedOnce(w, from)
    })
  }

  caseTest('FOLLOW-ST-02', 8, 'events while attach runs: the same instance is not attached twice; a replacement, a removal or the row\'s disposal makes the attempt give its contribution back and never leaves a stale binding', () => {
    // A synchronous stand-in host: cordis cannot change a provider inside a listener call.
    const [first, second] = [{ apiVersion: API.current, gen: 1 }, { apiVersion: API.current, gen: 2 }]
    const DURING = Object.freeze({
      'same instance announced': [(h) => h.announce(first), { attached: true, attaches: [1], disposed: [] }],
      'replaced': [(h) => h.announce(second), { attached: true, attaches: [1, 2], disposed: [1] }],
      'removed': [(h) => h.announce(undefined), { attached: false, attaches: [1], disposed: [1] }],
      'row disposed': [(h) => h.disposeRow(), { attached: false, attaches: [1], disposed: [1] }],
    })
    return assertTable(Object.entries(DURING).map(([label, [during, expected]]) => ({ label, during, expected })), ({ during }) => {
      const listeners = []
      const effects = []
      let current
      const h = {
        announce(instance) { current = instance; for (const listener of [...listeners]) listener(HOST.service) },
        disposeRow() { for (const cleanup of effects.splice(0)) cleanup(); listeners.length = 0 },
      }
      const ctx = { get: () => current, on: (_event, listener) => listeners.push(listener), effect: (fn) => effects.push(fn()) }
      const attaches = []
      const disposed = []
      const binding = followInstance(ctx, { ...HOST, apiVersion: API.current }, (instance) => {
        attaches.push(instance.gen)
        if (instance === first) during(h)
        return () => disposed.push(instance.gen)
      })
      h.announce(first)
      return { attached: binding.attached(), attaches, disposed }
    })
  })

  // ================================================================ FOLLOW-HOST-01 / -02: the shared v2 host
  caseTest('FOLLOW-HOST-01', 'contract', 'FISHBALL_HOST is the frozen v2 contract: fishballInstance, apiVersion 2, internal/service, appReady', () => {
    assert.deepEqual(FISHBALL_HOST, { ...HOST, apiVersion: API.current })
    assert.ok(Object.isFrozen(FISHBALL_HOST), 'frozen')
  })
}
