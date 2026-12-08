/**
 * HOST-BIND (R2): fishball-ui's Node row binds to core through fishball-shared's FISHBALL_HOST, so the row
 * attaches exactly to an instance whose apiVersion is FISHBALL_HOST.apiVersion, whatever that number is
 * (today 2; the legacy UI_INSTANCE.apiVersion 1 is no longer the row's version). Black box: the real row
 * (index.js) applied in a real cordis Context of the current DSH, a fake `fishballInstance` whose members
 * are recorded when read; "attached" = the row read any member of the instance other than apiVersion.
 * The case is parametrised over FISHBALL_HOST.apiVersion − 1, itself and + 1, so a change of the host's
 * version moves the compatible row with it.
 */
import assert from 'node:assert/strict'
import { rowModule } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { settle } from 'fishball-test-helpers/wait'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { UI_INSTANCE } from 'fishball-shared/ui-seam'
import { SUBJECT } from '../pairing/constants.mjs'

/** An instance of `apiVersion` whose member reads are recorded; every member is a harmless no-op proxy. */
function spyInstance(apiVersion) {
  const reads = []
  const quiet = () => new Proxy(function quiet() { return quiet.proxy }, {
    get: (_t, name) => (typeof name === 'symbol' || name === 'then' ? undefined : quiet()),
    apply: () => undefined,
  })
  const instance = new Proxy({ apiVersion }, {
    get(target, name) {
      if (name === 'apiVersion') return apiVersion
      if (typeof name === 'string') reads.push(name)
      return typeof name === 'symbol' || name === 'then' ? undefined : quiet()
    },
  })
  return { instance, reads }
}

async function attachedReads(t, apiVersion) {
  const { Context } = await importDsh('cordis')
  const ctx = new Context()
  ctx.provide('connection', { fetch: { register: () => () => {} } })
  t.after(() => ctx.fiber.dispose())
  const { instance, reads } = spyInstance(apiVersion)
  ctx.provide(FISHBALL_HOST.service, instance)
  const fiber = ctx.plugin(await rowModule(SUBJECT.row))
  await fiber.catch?.(() => {})
  await settle()
  return reads
}

export function registerHostBindingCases() {
  caseTest('HOST-BIND-BVA-01', 'version', 'the row attaches exactly to FISHBALL_HOST.apiVersion, not one below or above', async (t) => {
    const mismatches = []
    for (const [label, version, attached] of [
      ['host − 1', FISHBALL_HOST.apiVersion - 1, false],
      ['host', FISHBALL_HOST.apiVersion, true],
      ['host + 1', FISHBALL_HOST.apiVersion + 1, false],
    ]) {
      const reads = await attachedReads(t, version)
      if ((reads.length > 0) !== attached) mismatches.push(`${label} (apiVersion ${version}): expected ${attached ? 'attached' : 'not attached'}, member reads ${JSON.stringify(reads)}`)
    }
    assert.deepEqual(mismatches, [])
  })

  caseTest('HOST-BIND-EP-01', 'legacy', 'the legacy UI_INSTANCE.apiVersion no longer binds unless it equals FISHBALL_HOST.apiVersion', async (t) => {
    const reads = await attachedReads(t, UI_INSTANCE.apiVersion)
    assert.equal(reads.length > 0, UI_INSTANCE.apiVersion === FISHBALL_HOST.apiVersion, `reads ${JSON.stringify(reads)}`)
  })
}
