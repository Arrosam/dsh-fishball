/**
 * The UI snapshot (the owner's ui/state route; constants.mjs): quickAccess rows and the hosted entry.
 * Techniques: a decision table over the agents (hosted or not, sidebar false, an offer or an Override URL) for
 * the quickAccess rows and the Hand over targets; a state transition of `hosted` through the current hosted
 * entry's changes (none, paired, its set_access_url offer, Override URL, hidden, another hosted entry first, the connected one disabled).
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { HOSTED, K1, SIDEBAR, URLS } from './constants.mjs'
import { agent, changeItem, eventually, okCall, putFirst, refusedCall, setEnabled, setOverride, sidebarWorld, snapshot } from './steps.mjs'

const { TOOL } = K1
const rowsOf = async (w) => Object.fromEntries(((await snapshot(w)).quickAccess ?? []).map((r) => [r.id, r.url]))

/** Waits until the snapshot's hosted equals `hosted`; then asserts it. */
const expectHostedOf = (w) => async (hosted, what) => {
  await eventually(async () => JSON.stringify((await snapshot(w)).hosted) === JSON.stringify(hosted))
  assert.deepEqual((await snapshot(w)).hosted, hosted, what)
}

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
    // HOSTED-NAME (2026-12-09): hosted also states the current entry's chosen name; these agents sent none, so a
    // generated placeholder, which is not shown (R2b): name null.
    await expect({ show: true, url: null, name: h1.shownName }, 'paired, nothing sent')
    await okCall(h1.client, TOOL.setAccessUrl, { url: URLS.offer })
    await expect({ show: true, url: URLS.offer, name: h1.shownName }, 'offered URL')
    await setOverride(w, h1.entryKey, URLS.override)
    await expect({ show: true, url: URLS.override, name: h1.shownName }, 'Override URL')
    await changeItem(w, h1.entryKey, (i) => ({ ...i, sidebar: false }))
    await expect({ show: false, url: URLS.override, name: h1.shownName }, 'hidden')
    const h2 = await agent(t, w, { hosted: true })
    await putFirst(w, [h2.entryKey])
    await expect({ show: false, url: URLS.override, name: h1.shownName }, 'another hosted entry first, not connected')
    await setEnabled(w, h1.entryKey, false)
    await expect({ show: true, url: null, name: h2.shownName }, 'the connected one disabled')
  })

  // HOSTED-NAME (the user, 2026-12-09): the sidebar row's name is the hosted Fishball's Identity "Name" when CHOSEN (sent
  // with pair / set_name), kept as the pair's name and stated as hosted.name live, exactly as spelled (R2c); a name the
  // connector generated as a placeholder (set_name(null), a nameless pair) is not stated: name null (R2b).
  row(sdk, 'SNAP-ST-02', 'hosted name', `no hosted entry → null; H paired with its name "${HOSTED.name}" → hosted.name "${HOSTED.name}" → set_name "${HOSTED.renamed}" → that name → set_name null (a generated placeholder) → null → set_name "${HOSTED.cased}" → exactly "${HOSTED.cased}" → a refused set_name ("${HOSTED.blank}") → "${HOSTED.cased}" kept → hidden (sidebar false): show false, the name kept`, async (t) => {
    const w = await sidebarWorld(sdk)
    const expect = expectHostedOf(w)
    await expect(null, 'no hosted entry')
    const h = await agent(t, w, { hosted: true, listen: true, name: HOSTED.name })
    assert.equal(h.name, HOSTED.name, 'pair did not keep the sent name')
    await expect({ show: true, url: null, name: HOSTED.name }, 'paired with its name')
    await okCall(h.client, TOOL.setName, { name: HOSTED.renamed })
    await expect({ show: true, url: null, name: HOSTED.renamed }, 'renamed live')
    const cleared = await okCall(h.client, TOOL.setName, { name: null })
    assert.equal(typeof cleared.name, 'string', 'set_name null answered no generated name: ' + JSON.stringify(cleared))
    await expect({ show: true, url: null, name: null }, 'name cleared: the generated placeholder is not shown')
    await okCall(h.client, TOOL.setName, { name: HOSTED.cased })
    await expect({ show: true, url: null, name: HOSTED.cased }, 'a chosen name after a generated one, spelled as sent')
    await refusedCall(h.client, TOOL.setName, { name: HOSTED.blank }, SIDEBAR.refusal.nameInvalid)
    await expect({ show: true, url: null, name: HOSTED.cased }, 'a refused set_name keeps the chosen name')
    await changeItem(w, h.entryKey, (i) => ({ ...i, sidebar: false }))
    await expect({ show: false, url: null, name: HOSTED.cased }, 'hidden')
  })

  row(sdk, 'SNAP-ST-03', 'hosted name generated', `H paired without a name → its generated name is not stated (null); a second hosted H2 pairing with H's chosen name is refused and named by the generator → null while it is current; H2 then sets "${HOSTED.lower}" → exactly that`, async (t) => {
    const w = await sidebarWorld(sdk)
    const expect = expectHostedOf(w)
    const h = await agent(t, w, { hosted: true, listen: true })
    assert.equal(typeof h.name, 'string', 'precondition: the pair got a generated name')
    await expect({ show: true, url: null, name: null }, 'paired without a name')
    await okCall(h.client, TOOL.setName, { name: HOSTED.name })
    await expect({ show: true, url: null, name: HOSTED.name }, 'H chose a name')
    const h2 = await agent(t, w, { hosted: true, name: HOSTED.name })
    assert.equal(h2.shownName, null, 'precondition: H2\'s name was refused')
    await setEnabled(w, h.entryKey, false)
    await expect({ show: true, url: null, name: null }, 'H2 current, its name generated after the refusal')
    await okCall(h2.client, TOOL.setName, { name: HOSTED.lower })
    await expect({ show: true, url: null, name: HOSTED.lower }, 'H2 chose a lower-case name')
  })
}
