/**
 * set_page_url (constants.mjs). Techniques: a decision table over the caller (hosted or not; first hosted in
 * settings order; enabled; paired; connected, which wins over the order) and state transitions through reorders, a
 * disable and a connection; EP/BVA over the URL
 * (the Exposed URL rule); the offer's life (set, replace, withdraw, revoke).
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { K1, PAGE_URL, SIDEBAR, URLS } from './constants.mjs'
import { agent, call, eventually, expectSidebar, listenOn, okCall, putFirst, refusedCall, setEnabled, sidebarOf, sidebarWorld, snapshot } from './steps.mjs'

const { TOOL } = K1
const offer = (a, url) => call(a.client, TOOL.setPageUrl, { url })
const accepted = (a, url) => okCall(a.client, TOOL.setPageUrl, { url })
const forbidden = (a, url = URLS.exposed) => refusedCall(a.client, TOOL.setPageUrl, { url }, SIDEBAR.refusal.forbidden)

export function registerPageUrlCases(sdk) {
  row(sdk, 'PAGEURL-DT-02', 'caller', 'the current hosted entry is accepted; a token made on the page (paired, connected) is forbidden and offers nothing', async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true })
    const plain = await agent(t, w, { listen: true })
    await forbidden(plain)
    assert.deepEqual(await accepted(hosted, URLS.exposed), { ok: true })
    await expectSidebar(w, hosted.entryKey, { exposedUrl: URLS.exposed }, 'the accepted offer')
    await expectSidebar(w, plain.entryKey, { exposedUrl: null, agentUrl: null, url: null }, 'the refused caller')
  })

  row(sdk, 'PAGEURL-ST-02', 'current hosted entry', 'H0 hosted unpaired first, H1, H2 paired: H1 accepted, H2 forbidden; H2 moved first → H2 accepted, H1 forbidden; H2 disabled → H1 accepted again', async (t) => {
    const w = await sidebarWorld(sdk)
    const h0 = await agent(t, w, { hosted: true, pair: false })
    const h1 = await agent(t, w, { hosted: true })
    const h2 = await agent(t, w, { hosted: true })
    await putFirst(w, [h0.entryKey, h1.entryKey, h2.entryKey])
    await accepted(h1, URLS.exposed)
    await forbidden(h2)
    await putFirst(w, [h2.entryKey])
    await accepted(h2, URLS.exposedNewer)
    await forbidden(h1)
    await setEnabled(w, h2.entryKey, false)
    await accepted(h1, URLS.exposed)
  })

  row(sdk, 'PAGEURL-ST-03', 'connected wins', 'H1, H2 eligible, neither connected: H1 (first) is current; H2 connects → H2 accepted and drives the snapshot\'s hosted, H1 forbidden', async (t) => {
    const w = await sidebarWorld(sdk)
    const h1 = await agent(t, w, { hosted: true })
    const h2 = await agent(t, w, { hosted: true })
    await accepted(h1, URLS.exposed)
    await forbidden(h2)
    await listenOn(t, w, h2)
    await accepted(h2, URLS.exposedNewer)
    await forbidden(h1)
    await eventually(async () => (await snapshot(w)).hosted?.url === URLS.exposedNewer)
    assert.deepEqual((await snapshot(w)).hosted, { show: true, url: URLS.exposedNewer })
  })

  row(sdk, 'PAGEURL-EP-03', 'accepted URLs', `each of ${PAGE_URL.accepted.map(([label]) => label).join(', ')} is accepted and becomes the entry's Exposed URL; null withdraws it`, async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true })
    for (const [label, url] of PAGE_URL.accepted) {
      assert.deepEqual(await offer(hosted, url), { ok: true }, label)
      await expectSidebar(w, hosted.entryKey, { exposedUrl: url, url, source: SIDEBAR.source.exposed }, label)
    }
    await accepted(hosted, null)
    await expectSidebar(w, hosted.entryKey, { exposedUrl: null, url: null, source: SIDEBAR.source.local }, 'null')
  })

  row(sdk, 'PAGEURL-EP-03', 'refused URLs', `each of ${PAGE_URL.refused.map(([label]) => label).join(', ')} is invalid-arguments and leaves the last Exposed URL`, async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true })
    await accepted(hosted, URLS.exposed)
    for (const [label, url] of PAGE_URL.refused) {
      const answer = await offer(hosted, url)
      assert.deepEqual([answer.ok, answer.code], [false, SIDEBAR.refusal.invalid], label + ': ' + JSON.stringify(answer))
      assert.equal((await sidebarOf(w, hosted.entryKey)).exposedUrl, URLS.exposed, label + ' changed the offer')
    }
  })

  row(sdk, 'PAGEURL-ST-01', 'offer life', 'none → set → replaced → withdrawn (null) → set → the entry revoked (switched off): no Exposed URL, and none again when it is switched back on', async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true })
    const exposed = (url) => expectSidebar(w, hosted.entryKey, { exposedUrl: url }, String(url))
    await exposed(null)
    await accepted(hosted, URLS.exposed)
    await exposed(URLS.exposed)
    await accepted(hosted, URLS.exposedNewer)
    await exposed(URLS.exposedNewer)
    await accepted(hosted, null)
    await exposed(null)
    await accepted(hosted, URLS.exposed)
    await setEnabled(w, hosted.entryKey, false)
    await exposed(null)
    await setEnabled(w, hosted.entryKey, true)
    await exposed(null)
  })

  row(sdk, 'PAGEURL-ST-01', 'revoke clears the access offer', 'an agent\'s quick access offer (set_access_url) is gone after its entry is revoked and does not come back when it is switched on', async (t) => {
    const w = await sidebarWorld(sdk)
    const plain = await agent(t, w, { listen: true })
    await okCall(plain.client, TOOL.setAccessUrl, { url: URLS.agent })
    await expectSidebar(w, plain.entryKey, { agentUrl: URLS.agent }, 'the offer')
    await setEnabled(w, plain.entryKey, false)
    await expectSidebar(w, plain.entryKey, { agentUrl: null, url: null }, 'after the revocation')
    await setEnabled(w, plain.entryKey, true)
    await expectSidebar(w, plain.entryKey, { agentUrl: null, url: null }, 'switched back on')
  })
}
