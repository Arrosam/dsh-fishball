/** Quick access projection: explicit URLs, eligible principals, stable selection and attention. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { FISH } from 'dsh-connector-test-helpers/static/icon-set'
import { fakeTimers } from '../../../tests/oauth-web/fakes.mjs'
import { fishEntries, mainEntries, mountFish, mountHostedFish, mountOverlay, noticeNode, routePathOf } from './cases.mjs'
import { ATTR, EXPECT, FIXTURE, PORTAL, SLOT, TAG, TEXT, TOOL, WAIT, WINDOW } from './constants.mjs'
import { attrOf, byTag, hostWorld, openPage, row, subtreeOf, textIn, withAttr } from './world.mjs'

const ID = Object.freeze({ bva: 'WIN-DRAW-BVA-01', cap: 'WIN-DRAW-EP-01', label: 'WIN-DRAW-EP-02', src: 'WIN-DRAW-EP-03', dt: 'WIN-DRAW-DT-01', light: 'WIN-DRAW-DT-02', st: 'WIN-DRAW-ST-01', unknown: 'WIN-DRAW-ST-02', open: 'WIN-DRAW-UC-01' })
const draw = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)
const F = FIXTURE
const A1 = WINDOW.agent(1, 'fishball2')
const A2 = WINDOW.agent(2, 'Navigator')
/** The sidebar shows the display name; the embedded header keeps its quick-access suffix. */
const labelOf = (p) => p.name === null ? TEXT.idLabel(p.id) : p.name.charAt(0).toUpperCase() + p.name.slice(1)
/** An entry's label as DSH's sidebar resolves it (a string, or a function of the entry's locale). */
const labelOfEntry = (e) => (typeof e.options.label === 'function' ? e.options.label() : e.options.label)
const ids = (page) => fishEntries(page).map((e) => e.options.id)
const labels = (page) => fishEntries(page).map(labelOfEntry)
const mainKeys = (page) => mainEntries(page).map((e) => e.options.key)
const embedPanels = (page) => page.embedDrawn().filter((r) => r.slot === SLOT.main).map((r) => r.key)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Each listed agent publishes a URL unless excluded by the test partition. */
export async function windowsWorld(t, sdk, { agents = [[A1, { online: true }]], host = {}, page: pageOptions = {}, publish = () => true } = {}) {
  const w = await hostWorld(t, sdk, { windowAgent: false, ...host })
  w.handover.set({ principals: agents.map(([p, over]) => row(p, over)) })
  // A paired principal has its pair in the store too, as the real pair store and hand-over service agree.
  for (const [p, over] of agents) if (over.paired !== false) w.pairs.bind(p)
  agents.forEach(([p], i) => { if (publish(i)) w.publishAccess(p.key) })
  const page = await openPage(t, w, pageOptions)
  return { w, page }
}
export const mountAccess = (page, index = 0) => {
  const entry = mainEntries(page)[index]
  return page.mount(SLOT.main, {}, (e) => e === entry)
}
async function assertAccessFrame(page, view, w) {
  assert.ok(await page.waitFor(() => withAttr(view.tree(), WINDOW.frame).length === EXPECT.once))
  assert.equal(withAttr(view.tree(), WINDOW.frame)[0].props.src, WINDOW.url)
  assert.deepEqual(w.child.admissions, [], 'quick access must never mint a trusted admission')
}
export const expectEntries = async (page, keys, what) => {
  const want = keys.map(WINDOW.id)
  assert.ok(await page.waitFor(() => same(ids(page), want) && same(mainKeys(page), want)), `${what}: sidebar ${JSON.stringify(ids(page))}, main ${JSON.stringify(mainKeys(page))}`)
}
/** The plain fish: an svg drawing exactly the FishMark body and eye. */
const plainFish = (nodes) => byTag(nodes, TAG.svg).some((svg) => same(subtreeOf(svg).slice(1).filter((n) => typeof n !== 'string').map((n) => n.props.d), [FISH.body, FISH.eye]))
/** The window's header shows exactly `label` as a text run. */
const headerTitle = (view, label) => { const header = byTag(view.tree(), 'header')[0]; return Boolean(header) && subtreeOf(header).some((n) => textIn(n) === label) }

export function registerWindowDrawCases(sdk) {
  // ---------------------------------------------------------------- BVA: how many entries
  draw(sdk, ID.bva, '0 (no agent)', 'no connected agent → no quick access; only the trusted main panel remains', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [] })
    await page.settle()
    assert.deepEqual(w.backend.snapshot().quickAccess, [])
    await expectEntries(page, [], 'no quick access without a publisher')
    assert.deepEqual(embedPanels(page), [PORTAL.panelId])
  })
  draw(sdk, ID.bva, '0 (no instance)', 'a connected publisher needs no hosted instance for quick access', async (t) => {
    const { page } = await windowsWorld(t, sdk, { host: { child: null } })
    await page.settle()
    await expectEntries(page, [A1.key], 'quick access with no instance')
    assert.equal(embedPanels(page).includes(PORTAL.panelId), false)
  })
  draw(sdk, ID.bva, '1', `one window-capable agent → one entry connector-quick-access:<key>, order ${WINDOW.order(0)}, its label; one main entry with the same key`, async (t) => {
    const { page } = await windowsWorld(t, sdk)
    await expectEntries(page, [A1.key], 'one entry')
    const [entry] = fishEntries(page)
    assert.equal(entry.options.order, WINDOW.order(0))
    assert.equal(labelOfEntry(entry), labelOf(A1))
  })
  draw(sdk, ID.bva, '2', `two window-capable agents → two entries in snapshot order with orders ${WINDOW.order(0)} and ${WINDOW.order(1)}, both before Plugins (${WINDOW.plugins}) and Tasks (${WINDOW.tasks})`, async (t) => {
    const { page } = await windowsWorld(t, sdk, { agents: [[A1, { online: true }], [A2, { online: true }]] })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    const orders = fishEntries(page).map((e) => e.options.order)
    assert.deepEqual(orders, [WINDOW.order(0), WINDOW.order(1)])
    assert.ok(orders.every((o) => o < WINDOW.plugins && o < WINDOW.tasks), 'an entry sorts after Plugins or Tasks: ' + orders)
    assert.deepEqual(labels(page), [labelOf(A1), labelOf(A2)])
  })
  draw(sdk, ID.bva, '2 (order)', 'the second publisher moves first in principals() → its entry is first', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [[A1, { online: true }], [A2, { online: true }]] })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    w.handover.set({ principals: w.handover.principals().reverse() })
    await expectEntries(page, [A2.key, A1.key], 'the new order')
    assert.deepEqual(fishEntries(page).map((e) => [e.options.id, e.options.order]), [[WINDOW.id(A2.key), WINDOW.order(0)], [WINDOW.id(A1.key), WINDOW.order(1)]])
  })

  // ---------------------------------------------------------------- EP: capability, not identity
  draw(sdk, ID.cap, 'Fishball without a window', 'a connected agent named "Fishball" without a published URL → no entry; the publisher beside it has one', async (t) => {
    const { page } = await windowsWorld(t, sdk, { agents: [[A2, { online: true }], [F.fishball, { online: true }]], publish: (i) => i === 0 })
    await expectEntries(page, [A2.key], 'only the publisher')
  })
  draw(sdk, ID.cap, 'non-Fishball with a window', 'a connected agent that is not a Fishball (Navigator), publishing a URL → it gets an entry labelled "Navigator"', async (t) => {
    const { page } = await windowsWorld(t, sdk, { agents: [[A2, { online: true }]] })
    await expectEntries(page, [A2.key], 'the non-Fishball entry')
    assert.deepEqual(labels(page), [labelOf(A2)])
  })

  // The hosted locator must not grant or withdraw any sidebar item.
  draw(sdk, ID.src, 'locator changes', 'quick access survives a hosted locator change and disposal', async (t) => {
    const { w, page } = await windowsWorld(t, sdk)
    await expectEntries(page, [A1.key], 'the published URL')
    w.child.setAgentEntry(null)
    await w.setInstance(true)
    await expectEntries(page, [A1.key], 'quick access does not depend on the instance')
  })

  // ---------------------------------------------------------------- DT: connected = online, enabled, paired
  for (const [rule, title, over] of [[1, 'online, enabled, paired', { online: true }], [2, 'offline', { online: false }], [3, 'disabled', { online: true, enabled: false }], [4, 'unpaired', { online: true, paired: false }]]) {
    const listed = rule === 1
    draw(sdk, ID.dt, 'rule ' + rule, `the publishing agent ${title} → ${listed ? 'one entry' : 'no entry'}`, async (t) => {
      const { page } = await windowsWorld(t, sdk, { agents: [[A1, over]] })
      await expectEntries(page, listed ? [A1.key] : [], title)
    })
  }

  // ---------------------------------------------------------------- EP: the label
  for (const [part, name, label] of WINDOW.labels) {
    draw(sdk, ID.label, part, `name ${JSON.stringify(name)} → sidebar ${JSON.stringify(label)}, embedded header ${JSON.stringify(WINDOW.headerTitle(label))}`, async (t) => {
      const { w, page } = await windowsWorld(t, sdk, { agents: [[WINDOW.agent(9, name), { online: true }]] })
      await expectEntries(page, [WINDOW.agent(9, name).key], 'the entry')
      assert.equal(labelOfEntry(fishEntries(page)[0]), label)
      const view = await mountAccess(page)
      await assertAccessFrame(page, view, w)
      assert.ok(await page.waitFor(() => headerTitle(view, WINDOW.headerTitle(label))), 'the header does not show ' + JSON.stringify(label) + ': ' + textIn(byTag(view.tree(), 'header')))
    })
  }
  draw(sdk, ID.label, 'nameless', `a nameless agent → "${TEXT.idLabel(WINDOW.namelessId)}" (not capitalised) in the sidebar, with the usual suffix in the header`, async (t) => {
    const nameless = { ...WINDOW.agent(8, null), id: WINDOW.namelessId }
    const { w, page } = await windowsWorld(t, sdk, { agents: [[nameless, { online: true }]] })
    await expectEntries(page, [nameless.key], 'the entry')
    assert.equal(labelOfEntry(fishEntries(page)[0]), labelOf(nameless))
    const view = await mountAccess(page)
    await assertAccessFrame(page, view, w)
    assert.ok(await page.waitFor(() => headerTitle(view, WINDOW.headerTitle(labelOf(nameless)))), 'the header does not show the ID label')
  })

  // ---------------------------------------------------------------- UC: each entry opens its own window
  draw(sdk, ID.open, 'two windows', 'two entries → two main entries keyed as the entries; each embedded header names its own agent', async (t) => {
    const { page } = await windowsWorld(t, sdk, { agents: [[A1, { online: true }], [A2, { online: true }]] })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    for (const [i, p] of [A1, A2].entries()) {
      const view = await mountAccess(page, i)
      assert.ok(await page.waitFor(() => headerTitle(view, WINDOW.headerTitle(labelOf(p)))), `window ${i} header: ${textIn(byTag(view.tree(), 'header'))}`)
      await view.unmount()
    }
  })

  // ---------------------------------------------------------------- DT: hosted row, otherwise the first quick-access row
  draw(sdk, ID.light, 'hosted with quick access', 'signal lights only the hosted Fishball even when its agent publishes a URL', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [[F.fishball, { online: true }]] })
    await expectEntries(page, [F.fishball.key], 'paired Fishball publishes a URL')
    const hosted = await mountHostedFish(page)
    const quick = await mountFish(page)
    await w.call(TOOL.signal, { important: true })
    assert.ok(await page.waitFor(() => withAttr(hosted.tree(), ATTR.fishLight, ATTR.on).length === EXPECT.once), 'the hosted Fishball did not light')
    assert.deepEqual(withAttr(quick.tree(), ATTR.fishLight), [], 'quick access duplicated the hosted attention mark')
  })
  draw(sdk, ID.light, 'first only', 'no hosted Fishball, two quick-access entries, signal(important) → the first lights; the second has no light or dot', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { host: { child: null }, agents: [[A1, { online: true }], [A2, { online: true }]] })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    const first = await mountFish(page, 0)
    const second = await mountFish(page, 1)
    assert.equal(withAttr(first.tree(), ATTR.fishLight).length, EXPECT.once, 'the first entry has no light mark')
    assert.deepEqual(withAttr(second.tree(), ATTR.fishLight), [], 'the second entry carries the light mark')
    assert.ok(plainFish(second.tree()), 'the second entry is not the plain fish')
    await w.call(TOOL.signal, { important: true })
    assert.ok(await page.waitFor(() => attrOf(withAttr(first.tree(), ATTR.fishLight)[0], ATTR.fishLight) === ATTR.on), 'the first fish did not light')
    assert.deepEqual(withAttr(second.tree(), ATTR.fishLight), [], 'the second entry gained the light')
    assert.deepEqual(withAttr(second.tree(), 'data-fishball-dot'), [], 'the second entry shows a light dot')
  })
  draw(sdk, ID.light, 'moves with the order', 'no hosted Fishball: the agents swap places → the new first quick-access entry carries the light mark, the other is plain', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { host: { child: null }, agents: [[A1, { online: true }], [A2, { online: true }]] })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    w.handover.set({ principals: w.handover.principals().reverse() })
    await expectEntries(page, [A2.key, A1.key], 'swapped')
    const first = await mountFish(page, 0)
    const second = await mountFish(page, 1)
    assert.equal(withAttr(first.tree(), ATTR.fishLight).length, EXPECT.once, 'the new first entry has no light mark')
    assert.deepEqual(withAttr(second.tree(), ATTR.fishLight), [], 'the new second entry carries the light mark')
  })
  draw(sdk, ID.light, 'one entry', 'one quick-access entry and no hosted Fishball → notify lights it and the bubble shows', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { host: { child: null } })
    await expectEntries(page, [A1.key], 'one entry')
    await mountOverlay(page)
    const fish = await mountFish(page)
    await w.call(TOOL.notify, { message: F.message })
    assert.ok(await page.waitFor(() => noticeNode(page)), 'no bubble')
    assert.ok(await page.waitFor(() => attrOf(withAttr(fish.tree(), ATTR.fishLight)[0], ATTR.fishLight) === ATTR.on), 'the entry did not light')
  })

  // ---------------------------------------------------------------- ST: live changes
  draw(sdk, ID.st, 'offline → online', 'one agent: offline → no entry; comes online → its entry; goes offline → the entry goes; no reload', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [[A1, { online: false }]] })
    await expectEntries(page, [], 'offline')
    w.handover.patch(A1.key, { online: true })
    await expectEntries(page, [A1.key], 'online')
    w.handover.patch(A1.key, { online: false })
    await expectEntries(page, [], 'offline again')
  })
  draw(sdk, ID.st, 'one → two → one', 'a second capable agent comes online → two entries (the first unchanged); the first goes offline → the second becomes entry 0 (order -10)', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [[A1, { online: true }], [A2, { online: false }]] })
    await expectEntries(page, [A1.key], 'one entry')
    w.handover.patch(A2.key, { online: true })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    w.handover.patch(A1.key, { online: false })
    await expectEntries(page, [A2.key], 'the second alone')
    assert.equal(fishEntries(page)[0].options.order, WINDOW.order(0))
  })
  draw(sdk, ID.st, 'URL withdrawn', 'clearing the second published URL removes only that sidebar entry and its panel', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [[A1, { online: true }], [A2, { online: true }]] })
    await expectEntries(page, [A1.key, A2.key], 'two entries')
    w.publishAccess(A2.key, null)
    await expectEntries(page, [A1.key], 'the remaining published URL')
    assert.equal(page.entries(SLOT.main).some((e) => e.options.key === WINDOW.id(A2.key)), false)
  })
  draw(sdk, ID.st, 'rename', 'a rename → the entry is re-labelled and the open window\'s header shows the new label', async (t) => {
    const { w, page } = await windowsWorld(t, sdk)
    await expectEntries(page, [A1.key], 'the entry')
    const view = await mountAccess(page)
    await assertAccessFrame(page, view, w)
    const renamed = { ...A1, name: F.renamed.toLowerCase() }
    w.pairs.rename(A1.key, renamed.name)
    w.handover.patch(A1.key, { name: renamed.name })
    assert.ok(await page.waitFor(() => labels(page)[0] === labelOf(renamed)), 'the entry label: ' + labels(page))
    assert.ok(await page.waitFor(() => headerTitle(view, WINDOW.headerTitle(labelOf(renamed)))), 'the header: ' + textIn(byTag(view.tree(), 'header')))
  })

  // ---------------------------------------------------------------- ST: unknown snapshot keeps the entries
  draw(sdk, ID.unknown, 'hidden', 'the tab hidden → the entries stay as they were while agents change; shown → the next frame decides', async (t) => {
    const { w, page } = await windowsWorld(t, sdk, { agents: [[A1, { online: true }], [A2, { online: false }]] })
    await expectEntries(page, [A1.key], 'one entry')
    page.setHidden(true)
    await page.settle()
    w.handover.patch(A1.key, { online: false })
    w.handover.patch(A2.key, { online: true })
    await page.settle()
    assert.deepEqual(ids(page), [WINDOW.id(A1.key)], 'the entries changed while the snapshot was unknown')
    page.setHidden(false)
    await expectEntries(page, [A2.key], 'after the next frame')
  })
  draw(sdk, ID.unknown, 'stream dropped', 'the events stream drops (reconnect pending) → the entries stay; the stream back → the next frame decides', async (t) => {
    const clock = fakeTimers()
    const { w, page } = await windowsWorld(t, sdk, { page: { timers: clock } })
    await expectEntries(page, [A1.key], 'one entry')
    const events = () => page.streams.filter((s) => new URL(s.url).pathname === routePathOf('events') && !s.closed)
    assert.ok(await page.waitFor(() => events().some((s) => s.readyState === 1)), 'no open events stream')
    await events()[0].loseConnection()
    await page.settle()
    w.handover.patch(A1.key, { online: false })
    await page.settle()
    assert.deepEqual(ids(page), [WINDOW.id(A1.key)], 'the entry went while the stream was down')
    for (const ms of new Set(clock.delays())) clock.fire(ms)
    await expectEntries(page, [], 'after the stream came back')
  })
}
