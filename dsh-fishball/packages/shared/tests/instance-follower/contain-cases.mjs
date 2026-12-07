/**
 * followInstance: a throwing `attach` is contained when core publishes (HOST-R1). Black box over a real
 * cordis Context (the same host as binding-cases.mjs); sources: the requirement (2026-12-08):
 * - when a row's `attach` throws while core publishes or re-publishes its instance through the service
 *   event, the error is contained and reported (a row-supplied `onError`, else the logger); it does not
 *   reach whoever emitted the event, and listeners registered after the throwing row still attach;
 * - when the instance is already present at load, a throwing attach still fails the row's apply.
 *
 * Ids: FOLLOW-CONTAIN-ST-01 (publish), -ST-02 (re-publish), -ST-03 (replacement), -DT-01 (onError),
 * -ST-04 (present at load fails the apply).
 * ASSUMPTION: the row-supplied handler is `onError(error)`, passed as `{ onError }` in a fourth argument
 * to followInstance; the helper below also puts it on the host object, so either placement is observed.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { settle } from 'fishball-test-helpers/wait'
import { followInstance } from 'fishball-shared/instance-follower'
import { API, FIXTURE, HOST } from './constants.mjs'

const { Context } = await importDsh('cordis')
const host = Object.freeze({ ...HOST, apiVersion: API.current })
const GOOD = 'fbtest-good-row'

/** A fresh Context; rows `bad` (its attach throws) then `good` (records) are mounted in that order. */
async function build(t, { onError, coreFirst = false } = {}) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const w = { ctx, errors: [], goodAttached: [], badTries: 0, failing: true, coreFiber: undefined, instances: [] }
  const rowHost = onError ? Object.freeze({ ...host, onError }) : host
  const mountRows = async () => {
    const bad = ctx.plugin({
      name: FIXTURE.row,
      apply(c) {
        const attach = () => { w.badTries++; if (w.failing) throw new Error(FIXTURE.attachFailure); return () => {} }
        followInstance(c, rowHost, attach, onError ? { onError } : undefined)
      },
    })
    const good = ctx.plugin({
      name: GOOD,
      apply(c) { followInstance(c, host, (instance) => { w.goodAttached.push(instance); return () => {} }) },
    })
    return [bad, good]
  }
  w.mount = async () => { const rows = await mountRows(); await Promise.all(rows.map((r) => r.catch?.(() => {}) ?? r)); await settle() }
  w.provide = async (version = API.current) => {
    const instance = { apiVersion: version, gen: w.instances.length + 1 }
    w.instances.push(instance)
    w.coreFiber = ctx.plugin({ name: FIXTURE.core, apply: (c) => { c.provide(HOST.service, instance) } })
    await w.coreFiber
    await settle()
    return instance
  }
  w.removeCore = async () => { await w.coreFiber?.dispose(); w.coreFiber = undefined; await settle() }
  return w
}

export function registerContainCases() {
  caseTest('FOLLOW-CONTAIN-ST-01', 'publish', 'a throwing attach on publish does not reach the publisher, and the next row still attaches', async (t) => {
    const w = await build(t)
    await w.mount()
    let instance
    await assert.doesNotReject(async () => { instance = await w.provide() }, 'core\'s publish settles')
    assert.equal(w.badTries, 1, 'the throwing row was tried')
    assert.deepEqual(w.goodAttached, [instance], 'the listener registered after the throwing row attached')
  })

  caseTest('FOLLOW-CONTAIN-ST-02', 're-publish', 're-announcing the instance does not throw to the emitter', async (t) => {
    const w = await build(t)
    await w.mount()
    await w.provide()
    assert.doesNotThrow(() => w.ctx.emit(HOST.serviceEvent, HOST.service), 'emit returns normally')
    await settle()
    assert.ok(w.badTries >= 2, 'the throwing row is retried on the re-publish')
  })

  caseTest('FOLLOW-CONTAIN-ST-03', 'replacement', 'a replaced core whose arrival makes attach throw does not break the publisher; the retry succeeds once attach stops throwing', async (t) => {
    const w = await build(t)
    await w.mount()
    await w.provide()
    await w.removeCore()
    await assert.doesNotReject(() => w.provide(), 'the replacement publishes')
    w.failing = false
    w.ctx.emit(HOST.serviceEvent, HOST.service)
    await settle()
    assert.ok(w.badTries >= 3, 'attach was tried again after the failures')
  })

  caseTest('FOLLOW-CONTAIN-DT-01', 'reporting', 'with a row-supplied onError, a contained attach error is handed to it (the error itself)', async (t) => {
    const errors = []
    const w = await build(t, { onError: (error) => errors.push(error) })
    await w.mount()
    await w.provide()
    assert.ok(errors.length >= 1, 'onError was called')
    assert.equal(errors[0]?.message, FIXTURE.attachFailure, 'with the attach error')
  })

  caseTest('FOLLOW-CONTAIN-ST-04', 'present at load', 'an instance already present at load: a throwing attach still fails the row\'s apply', async (t) => {
    const ctx = new Context()
    t.after(() => ctx.fiber.dispose())
    const instance = { apiVersion: API.current }
    await ctx.plugin({ name: FIXTURE.core, apply: (c) => { c.provide(HOST.service, instance) } })
    await settle()
    let applyError
    try {
      const fiber = ctx.plugin({
        name: FIXTURE.row,
        apply(c) { followInstance(c, host, () => { throw new Error(FIXTURE.attachFailure) }) },
      })
      await fiber
    } catch (error) { applyError = error }
    await settle()
    assert.equal(applyError?.message, FIXTURE.attachFailure, 'the row\'s load failed with the attach error')
  })
}
