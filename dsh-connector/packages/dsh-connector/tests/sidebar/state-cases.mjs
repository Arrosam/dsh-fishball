/**
 * The settings state route's sidebar fields (constants.mjs). Techniques: decision tables of the URL precedence
 * (hosted: Override ▸ its offer ▸ local; other agents: Override ▸ its offer ▸ none; both offered with set_access_url),
 * walked as one state transition per kind; EP of the entry's fields (the removed exposedUrl absent); EP of the token
 * item's sidebar field (absent / true / false); a state transition showing that changing it keeps the entry, its
 * pairing, its offer and its generation. Display name (the owner's bug report, 2026-12-09): EP of the token item's
 * displayName (absent / a name / blank) through DSH's real settings service: accepted as written, no default, kept by
 * a later write of another item, and never the token's label.
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { DISPLAY, K1, SIDEBAR, SURFACE, URLS } from './constants.mjs'
import { agent, changeItem, entryOf, expectSidebar, okCall, setOverride, sidebarWorld, tokensOf } from './steps.mjs'

const { TOOL } = K1
const S = SIDEBAR.source
const withoutSidebar = ({ sidebar: _sidebar, ...rest }) => rest
const withoutDisplayName = ({ [DISPLAY.field]: _name, ...rest }) => rest

export function registerStateCases(sdk) {
  row(sdk, 'SIDEBAR-EP-02', 'fields', `every state entry carries ${SIDEBAR.stateFields.join(', ')}, never ${SIDEBAR.removedFields.join(', ')}; sidebar is {${SIDEBAR.sidebarFields.join(', ')}}; an unpaired token: not hosted, shown, no URL, source none`, async (t) => {
    const w = await sidebarWorld(sdk)
    const unused = await agent(t, w, { pair: false })
    const entry = await entryOf(w, unused.entryKey)
    assert.deepEqual(SIDEBAR.stateFields.filter((field) => !Object.hasOwn(entry, field)), [], JSON.stringify(entry))
    assert.deepEqual(SIDEBAR.removedFields.filter((field) => Object.hasOwn(entry, field)), [], JSON.stringify(entry))
    assert.deepEqual(Object.keys(entry.sidebar).sort(), [...SIDEBAR.sidebarFields])
    assert.deepEqual([entry.hosted, entry.sidebar, entry.agentUrl], [false, { show: true, url: null, source: S.none }, null])
  })

  // One walk per kind: [hosted, the source without any URL, the offered URL].
  for (const [kind, hosted, none] of [['hosted entry', true, S.local], ['other agent', false, S.none]]) {
    row(sdk, 'SIDEBAR-DT-01', kind, `${kind}: neither → ${none}; its offer → agent; Override + its offer → override (its offer still reported); Override alone → override; neither → ${none}; quickAccessPublishedUrl always equals agentUrl`, async (t) => {
      const w = await sidebarWorld(sdk)
      const a = await agent(t, w, { hosted, listen: true })
      const expect = (url, source, agentUrl, what) => expectSidebar(w, a.entryKey, { hosted, url, source, agentUrl, publishedUrl: agentUrl }, what)
      await expect(null, none, null, 'neither')
      await okCall(a.client, TOOL.setAccessUrl, { url: URLS.agent })
      await expect(URLS.agent, S.agent, URLS.agent, 'its offer only')
      await setOverride(w, a.entryKey, URLS.override)
      await expect(URLS.override, S.override, URLS.agent, 'Override URL wins')
      await okCall(a.client, TOOL.setAccessUrl, { url: null })
      await expect(URLS.override, S.override, null, 'Override URL only')
      await setOverride(w, a.entryKey, null)
      await expect(null, none, null, 'both cleared')
    })
  }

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

  row(sdk, 'SIDEBAR-EP-03', 'displayName', `the token item's displayName: absent (no default) → "${DISPLAY.name}" saved as written through DSH's settings service → kept by a later write of another item → blank saved as written → removed; the item's label and the state route's label never change`, async (t) => {
    const w = await sidebarWorld(sdk)
    const a = await agent(t, w)
    const other = await agent(t, w, { pair: false, label: SIDEBAR.label.other })
    const item = async () => (await tokensOf(w)).find((i) => i.key === a.entryKey)
    const labelsStay = async (what) => {
      assert.equal((await item()).label, SIDEBAR.label.agent, 'the item\'s label moved: ' + what)
      assert.equal((await entryOf(w, a.entryKey)).label, SIDEBAR.label.agent, 'the state route\'s label moved: ' + what)
    }
    assert.equal(Object.hasOwn(await item(), DISPLAY.field), false, 'a new item was given a displayName: ' + JSON.stringify(await item()))
    for (const value of [DISPLAY.name, DISPLAY.blank]) {
      await changeItem(w, a.entryKey, (i) => ({ ...i, [DISPLAY.field]: value }))
      assert.equal((await item())[DISPLAY.field], value, 'the settings service did not keep displayName ' + JSON.stringify(value))
      await changeItem(w, other.entryKey, (i) => ({ ...i, label: i.label + DISPLAY.suffix }))
      assert.equal((await item())[DISPLAY.field], value, 'a later write of another item dropped displayName ' + JSON.stringify(value))
      await labelsStay(JSON.stringify(value))
    }
    await changeItem(w, a.entryKey, withoutDisplayName)
    assert.equal(Object.hasOwn(await item(), DISPLAY.field), false, 'displayName came back after its removal')
    await labelsStay('removed')
  })

  row(sdk, 'SIDEBAR-ST-02', 'never a revocation', 'hosted, connected, its URL offered: sidebar false then absent keeps it enabled and connected, keeps its offer and the same generation (set_access_url still accepted, entryState enabled)', async (t) => {
    const w = await sidebarWorld(sdk)
    const hosted = await agent(t, w, { hosted: true, listen: true })
    await okCall(hosted.client, TOOL.setAccessUrl, { url: URLS.offer })
    for (const change of [(i) => ({ ...i, sidebar: false }), withoutSidebar]) {
      await changeItem(w, hosted.entryKey, change)
      const entry = await entryOf(w, hosted.entryKey)
      assert.deepEqual([entry.enabled, entry.connected, entry.agentUrl], [true, true, URLS.offer], JSON.stringify(entry))
      assert.equal((await w.service(SURFACE.service.tokens, 'entryState', hosted.entryKey)).value, SURFACE.k3.entryState.enabled)
      assert.deepEqual(await okCall(hosted.client, TOOL.setAccessUrl, { url: URLS.offerNewer }), { ok: true }, 'the old credential no longer matches the generation')
      await okCall(hosted.client, TOOL.setAccessUrl, { url: URLS.offer })
    }
  })
}
