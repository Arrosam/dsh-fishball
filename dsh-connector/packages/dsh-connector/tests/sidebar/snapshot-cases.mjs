/**
 * The UI snapshot (the owner's ui/state route; constants.mjs): quickAccess rows and the hosted entry.
 * Techniques: a decision table over the agents (hosted or not, sidebar false, an offer or an Override URL) for
 * the quickAccess rows and the Hand over targets; a state transition of `hosted` through the current hosted
 * entry's changes (none, paired, its set_access_url offer, Override URL, hidden, another hosted entry first, the connected one disabled).
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { K1, SIDEBAR, URLS } from './constants.mjs'
import { agent, changeItem, eventually, okCall, putFirst, setEnabled, setOverride, sidebarWorld, snapshot } from './steps.mjs'

const { TOOL } = K1
const rowsOf = async (w) => Object.fromEntries(((await snapshot(w)).quickAccess ?? []).map((r) => [r.id, r.url]))

export function registerSnapshotCases(sdk) {
  row(sdk, 'SNAP-DT-01', 'quickAccess rows', 'connected agents: with its URL → a row; with an Override URL → a row of it; saved sidebar false → no row but still a Hand over target; the hosted agent (even with a quick access offer) → no row', async (t) => {
    const w = await sidebarWorld(sdk)
    const [offered, overridden, hidden, hosted] = [await agent(t, w, { listen: true }), await agent(t, w, { listen: true }), await agent(t, w, { listen: true }), await agent(t, w, { hosted: true, listen: true })]
    await okCall(offered.client, TOOL.setAccessUrl, { url: URLS.agent })
    await setOverride(w, overridden.entryKey, URLS.override)
    await okCall(hidden.client, TOOL.setAccessUrl, { url: URLS.agent })
    await changeItem(w, hidden.entryKey, (i) => ({ ...i, sidebar: false }))
    await okCall(hosted.client, TOOL.setAccessUrl, { url: URLS.agent })
    const expected = { [offered.id]: URLS.agent, [overridden.id]: URLS.override }
    await eventually(async () => JSON.stringify(await rowsOf(w)) === JSON.stringify(expected))
    assert.deepEqual(await rowsOf(w), expected)
    const targets = (await snapshot(w)).targets.map((target) => target.id)
    assert.ok(targets.includes(hidden.id), 'the hidden agent left the Hand over targets: ' + JSON.stringify(targets))
  })

  row(sdk, 'SNAP-ST-01', 'hosted', 'null without a hosted entry → {show true, url null} once H1 pairs and connects → its offered URL → its Override URL → show false (saved sidebar false) → H2 (paired, not connected) moved first: still H1\'s (the connected one) → H1 disabled → H2\'s {true, null}', async (t) => {
    const w = await sidebarWorld(sdk)
    const expect = async (hosted, what) => {
      await eventually(async () => JSON.stringify((await snapshot(w)).hosted) === JSON.stringify(hosted))
      assert.deepEqual((await snapshot(w)).hosted, hosted, what)
    }
    await expect(null, 'no hosted entry')
    const h1 = await agent(t, w, { hosted: true, listen: true })
    await expect({ show: true, url: null }, 'paired, nothing sent')
    await okCall(h1.client, TOOL.setAccessUrl, { url: URLS.offer })
    await expect({ show: true, url: URLS.offer }, 'offered URL')
    await setOverride(w, h1.entryKey, URLS.override)
    await expect({ show: true, url: URLS.override }, 'Override URL')
    await changeItem(w, h1.entryKey, (i) => ({ ...i, sidebar: false }))
    await expect({ show: false, url: URLS.override }, 'hidden')
    const h2 = await agent(t, w, { hosted: true })
    await putFirst(w, [h2.entryKey])
    await expect({ show: false, url: URLS.override }, 'another hosted entry first, not connected')
    await setEnabled(w, h1.entryKey, false)
    await expect({ show: true, url: null }, 'the connected one disabled')
  })
}
