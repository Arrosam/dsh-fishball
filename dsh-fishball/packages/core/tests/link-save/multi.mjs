/**
 * MULTI-1 credential rows (contracts README "Added credentials", "Hosted reservation" and the
 * independent-review security amendment; link.d.ts MULTI-0 notes; TARGETS.credentials). Integration
 * level: core's real `createLinkCredentials` with `names` from its own `credentialNames(source)`
 * (relayed seam), over DSH's real credential store and authorization (fishball-test-helpers/dsh-host `openHost`).
 * Expected names come from the freeze (../support/targets-oracle.mjs), never from `credentialNames`'
 * answer: the first row checks core's names equal the frozen ones.
 *
 * Techniques: EP over the source (parent / added target), DT over the binding members (all match /
 * one differs), ST over the parent's epoch (bound → retired on a same-origin endpoint change).
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { sideBySide } from '../link/link-driver.mjs'
import { FIXTURE, HARNESS, LINK } from './constants.mjs'
import { PARENT_SOURCE, linkSaveWorld } from './subject.mjs'
import { PARENT_NAMES, TARGETS, credentialNamesOf } from '../support/targets-oracle.mjs'

const S = LINK.state
const letters = (n) => TARGETS.id.alphabet[n].repeat(TARGETS.id.randomChars)
/** An added target on one epoch, and the same target after an endpoint change (test data in the frozen grammar). */
const ADDED = Object.freeze({ targetId: TARGETS.id.prefix + letters(1), endpointEpoch: TARGETS.epoch.prefix + letters(1) })
const PARENT_NEXT = Object.freeze({ targetId: TARGETS.parentId, endpointEpoch: TARGETS.epoch.prefix + letters(2) })
const BINDING = TARGETS.credentials.bindingField

/** An added target's token in its own reference, accepted and saved: the world, the entry and its saved record's key. */
async function addedSaved(t) {
  const w = await linkSaveWorld(t, { source: ADDED })
  const e = w.f.addEntry()
  await w.ctx.credentials.set(w.targetNames().ref, e.secret)
  await w.untilStatus(S.connected)
  return { w, e }
}
/** The added target's saved copy with its binding rewritten by `mutate` while core is stopped. */
async function rebind(w, mutate) {
  const key = (await w.ctx.credentials.listRecords()).find((r) => String(r.key) === credentialNamesOf(ADDED).tokenRecord).key
  await w.ctx.credentials.modifyRecord(key, async (current) => ({ ...current, payload: { ...current.payload, [BINDING]: mutate(current.payload[BINDING]) } }))
}

/**
 * Saved copies whose binding no longer matches (DT-01: the epoch or the agentId differs; ST-01: the
 * parent's epoch retired by a same-origin endpoint change), side by side: `arrange` connects and
 * stops core, `retire` makes the mismatch.
 */
const MISMATCHES = [
  { label: 'DT-01 epoch differs', arrange: addedSaved, retire: ({ w }) => rebind(w, (b) => ({ ...b, endpointEpoch: PARENT_NEXT.endpointEpoch })) },
  { label: 'DT-01 agentId differs', arrange: addedSaved, retire: ({ w }) => rebind(w, (b) => ({ ...b, agentId: FIXTURE.coreId + FIXTURE.host.other })) },
  {
    label: 'ST-01 parent epoch retired (same origin)',
    arrange: async (t) => {
      const w = await linkSaveWorld(t)
      const e = w.f.addEntry()
      await w.importToken(e.secret)
      await w.untilStatus(S.connected)
      assert.equal((await w.hosted())?.payload?.[BINDING]?.endpointEpoch, PARENT_SOURCE.endpointEpoch, 'precondition: the hosted copy is bound to E1')
      return { w, e }
    },
    retire: ({ w }) => { w.source = PARENT_NEXT },
    // The new epoch may present a new handoff; only the retired copy's value is barred.
    barred: (p, e) => p.secret === e.secret,
  },
]

export function registerMultiLinkSaveCases() {
  caseTest('MULTI-CRED-EP-02', 'added target', 'an added target\'s token in its own reference: accepted → saved only as fishball-core/token-<id>-<epoch> with binding {targetId, endpointEpoch, origin, agentId}; DSH_AGENT_TOKEN, hosted-agent and pending-token-origin never written', async (t) => {
    const { w } = await addedSaved(t)
    const keys = await w.recordKeys()
    const frozen = credentialNamesOf(ADDED)
    assert.ok(keys.includes(frozen.tokenRecord), 'no saved copy under ' + frozen.tokenRecord + ': ' + JSON.stringify(keys))
    for (const name of [PARENT_NAMES.savedRecord, PARENT_NAMES.pendingRecord]) assert.equal(keys.includes(name), false, name + ' written by an added target')
    assert.equal(await w.refConfigured(), false, 'DSH_AGENT_TOKEN configured by an added target')
    const saved = (await w.ctx.credentials.readRecord(keys.find((k) => k === frozen.tokenRecord)))?.payload
    assert.deepEqual(saved?.[BINDING], { ...ADDED, origin: w.origin(), agentId: FIXTURE.coreId })
  })

  caseTest('MULTI-CRED-DT-01', 'binding mismatch / MULTI-CRED-ST-01 parent epoch retired (same origin)', 'a saved copy whose binding names another endpoint epoch or another agentId (nothing presented at all), or the parent\'s hosted copy bound to epoch E1 after a same-origin endpoint change (E2) and a restart (nothing presented from it), is not used: not connected without a new handoff', (t) => sideBySide(MISMATCHES, async ({ arrange, retire, barred = () => true }) => {
    const world = await arrange(t)
    const { w, e } = world
    await w.stop()
    await retire(world)
    const presented = w.f.presented().length
    await w.start()
    await sleep(HARNESS.quietMs)
    assert.notEqual(w.status()?.state, S.connected, 'a mismatched binding connected')
    assert.deepEqual(w.f.presented().slice(presented).filter((p) => barred(p, e)).map((p) => p.host), [], 'a mismatched saved copy was presented')
  }))
}
