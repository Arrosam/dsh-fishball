/**
 * The settings state route's sidebar fields (constants.mjs). Techniques: decision tables of the URL precedence
 * (hosted: Override ▸ Exposed ▸ local; other agents: Override ▸ the agent's URL ▸ none), walked as one state
 * transition per kind; EP of the token item's sidebar field (absent / true / false); a state transition showing
 * that changing it keeps the entry, its pairing, its offers and its generation.
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { K1, SIDEBAR, SURFACE, URLS } from './constants.mjs'
import { agent, changeItem, entryOf, expectSidebar, okCall, setOverride, sidebarWorld, tokensOf } from './steps.mjs'

const { TOOL } = K1
const S = SIDEBAR.source
/** One expected view: url and its source, plus the offers the row reports. */
const view = (url, source, offers) => ({ url, source, ...offers })
const withoutSidebar = ({ sidebar: _sidebar, ...rest }) => rest

export function registerStateCases(sdk) {
  row(sdk, 'SIDEBAR-EP-02', 'fields', `every state entry carries ${SIDEBAR.stateFields.join(', ')}; sidebar is {${SIDEBAR.sidebarFields.join(', ')}}; an unpaired token: not hosted, shown, no URL, source none`, async (t) => {
    const w = await sidebarWorld(sdk)
    const unused = await agent(t, w, { pair: false })
    const entry = await entryOf(w, unused.entryKey)
    assert.deepEqual(SIDEBAR.stateFields.filter((field) => !Object.hasOwn(entry, field)), [], JSON.stringify(entry))
    assert.deepEqual(Object.keys(entry.sidebar).sort(), [...SIDEBAR.sidebarFields])
    assert.deepEqual([entry.hosted, entry.sidebar, entry.exposedUrl, entry.agentUrl], [false, { show: true, url: null, source: S.none }, null, null])
  })

  row(sdk, 'SIDEBAR-DT-01', 'hosted entry', 'hosted: neither → local default; Exposed → exposed; Override + Exposed → override (Exposed still reported); Override alone → override; neither → local', async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true, listen: true })
    const expect = (url, source, exposedUrl, what) => expectSidebar(w, hosted.entryKey, { hosted: true, ...view(url, source, { exposedUrl, agentUrl: null }) }, what)
    await expect(null, S.local, null, 'neither')
    await okCall(hosted.client, TOOL.setPageUrl, { url: URLS.exposed })
    await expect(URLS.exposed, S.exposed, URLS.exposed, 'Exposed URL only')
    await setOverride(w, hosted.entryKey, URLS.override)
    await expect(URLS.override, S.override, URLS.exposed, 'Override URL wins')
    await okCall(hosted.client, TOOL.setPageUrl, { url: null })
    await expect(URLS.override, S.override, null, 'Override URL only')
    await setOverride(w, hosted.entryKey, null)
    await expect(null, S.local, null, 'both cleared')
  })

  row(sdk, 'SIDEBAR-DT-01', 'other agent', 'another agent: neither → none; its URL → agent; Override + its URL → override (its URL still reported); Override alone → override; neither → none', async (t) => {
    const w = await sidebarWorld(sdk)
    const plain = await agent(t, w, { listen: true })
    const expect = (url, source, agentUrl, what) => expectSidebar(w, plain.entryKey, { hosted: false, ...view(url, source, { agentUrl, exposedUrl: null }) }, what)
    await expect(null, S.none, null, 'neither')
    await okCall(plain.client, TOOL.setAccessUrl, { url: URLS.agent })
    await expect(URLS.agent, S.agent, URLS.agent, 'its URL only')
    await setOverride(w, plain.entryKey, URLS.override)
    await expect(URLS.override, S.override, URLS.agent, 'Override URL wins')
    await okCall(plain.client, TOOL.setAccessUrl, { url: null })
    await expect(URLS.override, S.override, null, 'Override URL only')
    await setOverride(w, plain.entryKey, null)
    await expect(null, S.none, null, 'both cleared')
  })

  row(sdk, 'SIDEBAR-EP-01', 'show', 'the token item\'s sidebar: absent → shown; false → hidden; true → shown; each saved as written and kept by a later write of another item', async (t) => {
    const w = await sidebarWorld(sdk)
    const a = await agent(t, w)
    const other = await agent(t, w, { pair: false, label: SIDEBAR.label.other })
    const item = async () => (await tokensOf(w)).find((i) => i.key === a.entryKey)
    await expectSidebar(w, a.entryKey, { show: true }, 'absent')
    for (const value of [false, true]) {
      await changeItem(w, a.entryKey, (i) => ({ ...i, sidebar: value }))
      await expectSidebar(w, a.entryKey, { show: value }, String(value))
      await changeItem(w, other.entryKey, (i) => ({ ...i, label: i.label + ' ' + value }))
      assert.equal((await item()).sidebar, value, 'a later write of another item dropped sidebar ' + value)
    }
    await changeItem(w, a.entryKey, withoutSidebar)
    await expectSidebar(w, a.entryKey, { show: true }, 'absent again')
  })

  row(sdk, 'SIDEBAR-ST-02', 'never a revocation', 'hosted, connected, Exposed URL sent: sidebar false then absent keeps it enabled and connected, keeps its offer and the same generation (set_page_url still accepted, entryState enabled)', async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true, listen: true })
    await okCall(hosted.client, TOOL.setPageUrl, { url: URLS.exposed })
    for (const change of [(i) => ({ ...i, sidebar: false }), withoutSidebar]) {
      await changeItem(w, hosted.entryKey, change)
      const entry = await entryOf(w, hosted.entryKey)
      assert.deepEqual([entry.enabled, entry.connected, entry.exposedUrl], [true, true, URLS.exposed], JSON.stringify(entry))
      assert.equal((await w.service(SURFACE.service.tokens, 'entryState', hosted.entryKey)).value, SURFACE.k3.entryState.enabled)
      assert.deepEqual(await okCall(hosted.client, TOOL.setPageUrl, { url: URLS.exposedNewer }), { ok: true }, 'the old credential no longer matches the generation')
      await okCall(hosted.client, TOOL.setPageUrl, { url: URLS.exposed })
    }
  })
}
