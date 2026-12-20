/**
 * The hosted entry's set_access_url offer (constants.mjs; PLAN.md C1, C4, C7, C9). Techniques: a state transition of
 * the current hosted entry (order, reorders, a connection, a disable) deciding whose offer drives the Fishball row;
 * EP/BVA over the offered URL (query kept, credentials refused, null withdraws); a state transition of the offer
 * through a revocation and the entry switched back on, per kind (hosted, another agent).
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { ACCESS_URL, K1, SIDEBAR, URLS } from './constants.mjs'
import { agent, eventually, expectSidebar, listenOn, okCall, putFirst, refusedCall, setEnabled, sidebarWorld, snapshot } from './steps.mjs'

const { TOOL } = K1
const S = SIDEBAR.source
const offer = (a, url) => okCall(a.client, TOOL.setAccessUrl, { url })
/** The snapshot's hosted entry: shown, framing `url`, with agent `a`'s chosen name or null (HOSTED-NAME, 2026-12-09) and its principal key (project icon, 2026-12-20). */
async function expectHosted(w, url, a, what) {
  await eventually(async () => (await snapshot(w)).hosted?.url === url)
  assert.deepEqual((await snapshot(w)).hosted, { show: true, url, name: a.shownName, key: a.key }, what)
}

export function registerHostedOfferCases(sdk) {
  row(sdk, 'HOSTED-OFFER-ST-01', 'current hosted entry', 'H0 hosted unpaired first, H1 and H2 paired, each offering its URL: H1 (first eligible) drives the Fishball row, H2 shows none → H2 moved first → H2\'s → H1 moved first → H1\'s → H2 connects (connected wins) → H2\'s → H2 disabled → H1\'s', async (t) => {
    const w = await sidebarWorld(sdk)
    const h0 = await agent(t, w, { hosted: true, pair: false })
    const h1 = await agent(t, w, { hosted: true })
    const h2 = await agent(t, w, { hosted: true })
    await putFirst(w, [h0.entryKey, h1.entryKey, h2.entryKey])
    const offered = new Map([[h1, URLS.offer], [h2, URLS.offerNewer]])
    for (const [a, url] of offered) await offer(a, url)
    for (const [what, step, current, other] of [
      ['H1 first', () => {}, h1, h2],
      ['H2 moved first', () => putFirst(w, [h2.entryKey]), h2, h1],
      ['H1 moved first', () => putFirst(w, [h1.entryKey]), h1, h2],
      ['H2 connects', () => listenOn(t, w, h2), h2, h1],
      ['H2 disabled', () => setEnabled(w, h2.entryKey, false), h1, h2],
    ]) {
      await step()
      await expectHosted(w, offered.get(current), current, what)
      await expectSidebar(w, current.entryKey, { url: offered.get(current), source: S.agent }, what)
      await expectSidebar(w, other.entryKey, { url: null, source: S.local }, what + ': the other hosted entry')
    }
  })

  row(sdk, 'HOSTED-OFFER-EP-01', 'offered URL', `the hosted entry offers ${ACCESS_URL.accepted.map(([label]) => label).join(', ')}: each kept unchanged as its URL (source agent, agentUrl, the snapshot's hosted url); ${ACCESS_URL.refused.map(([label]) => label).join(', ')}: invalid-arguments, the last offer kept; null withdraws it (local)`, async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true })
    for (const [label, url] of ACCESS_URL.accepted) {
      await offer(hosted, url)
      await expectSidebar(w, hosted.entryKey, { url, source: S.agent, agentUrl: url }, label)
      await expectHosted(w, url, hosted, label)
    }
    const [, last] = ACCESS_URL.accepted.at(-1)
    for (const [label, url] of ACCESS_URL.refused) {
      await refusedCall(hosted.client, TOOL.setAccessUrl, { url }, SIDEBAR.refusal.invalid)
      await expectSidebar(w, hosted.entryKey, { url: last, agentUrl: last }, label + ' changed the offer')
    }
    await offer(hosted, null)
    await expectSidebar(w, hosted.entryKey, { url: null, source: S.local, agentUrl: null }, 'null')
    await expectHosted(w, null, hosted, 'withdrawn')
  })

  for (const [kind, hosted, none] of [['hosted', true, S.local], ['other agent', false, S.none]]) {
    row(sdk, 'HOSTED-OFFER-ST-02', kind, `a connected ${kind} offers a URL → its sidebar URL (source agent); revoked (switched off) → the offer is gone (url null, source ${none}, agentUrl null) and stays gone when switched back on`, async (t) => {
      const w = await sidebarWorld(sdk)
      const a = await agent(t, w, { hosted, listen: true })
      await offer(a, URLS.agent)
      await expectSidebar(w, a.entryKey, { url: URLS.agent, source: S.agent, agentUrl: URLS.agent }, 'offered')
      for (const enabled of [false, true]) {
        await setEnabled(w, a.entryKey, enabled)
        await expectSidebar(w, a.entryKey, { url: null, source: none, agentUrl: null }, enabled ? 'switched back on' : 'revoked')
      }
    })
  }
}
