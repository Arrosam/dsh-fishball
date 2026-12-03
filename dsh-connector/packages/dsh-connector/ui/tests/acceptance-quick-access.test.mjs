// Connector UI consumes the owner's live snapshot; synthetic destinations are never opened by a real browser.
import assert from 'node:assert/strict'
import { forEachVersion, caseName } from 'dsh-connector-test-helpers/cases'
import { test } from 'node:test'
import { one, routePathOf, world } from './draw/cases.mjs'
import { SLOT, WAIT, WINDOW } from './draw/constants.mjs'
import { byTag, press, textIn, withAttr } from './draw/world.mjs'
import { mountNativeSidebar } from './draw/native-sidebar.mjs'

const ACCESS = Object.freeze({ key: 'fixture-agent', id: 'fixture-agent', name: 'Fixture agent',
  published: 'https://published.example.invalid/task-board', updated: 'https://updated.example.invalid/board',
  override: 'https://override.example.invalid/board', longName: 'Local project planning and review workspace for the whole team',
  frame: 'data-connector-quick-access-frame', reference: 'Plugins', current: 'page' })

async function quickAccessWorld(t, sdk) {
  const { w, page } = await world(t, sdk)
  const { state } = (await w.request('GET', routePathOf('state'))).json
  assert.ok(state, 'owner snapshot is available')
  const source = () => page.streams.find((s) => !s.closed && new URL(s.url).pathname === routePathOf('events'))
  assert.ok(await page.waitFor(() => source()?.readyState === 1), 'owner snapshot stream opened')
  return { page, async project(url, name = ACCESS.name) {
    const quickAccess = url ? [{ key: ACCESS.key, id: ACCESS.id, name, url }] : []
    source().deliver('message', { data: JSON.stringify({ ...state, quickAccess }) })
    await page.settle()
  } }
}

const frameOf = (view) => withAttr(view.tree(), ACCESS.frame)[0]
const glyphSize = (button) => {
  const { props } = one(byTag([button], 'svg'), 'sidebar button glyph')
  return [props.width, props.height]
}
const titleOf = (button, label) => one(byTag([button], 'span').filter((node) => textIn(node) === label), 'visible sidebar title')

forEachVersion((sdk) => {
  test(caseName(sdk, 'QA-SIDEBAR', 'unpublished → published → selected → withdrawn', 'quick access uses the native sidebar row and opens its embedded panel'), { timeout: WAIT.testMs }, async (t) => {
    const { page, project } = await quickAccessWorld(t, sdk)
    const sidebar = await mountNativeSidebar(t, sdk, page, ACCESS.reference)
    const button = (name) => one(sidebar.buttons(name), 'sidebar button for ' + name)
    const reference = () => button(ACCESS.reference)
    const id = WINDOW.id(ACCESS.key)
    const embedded = () => page.entries(SLOT.main).some((entry) => entry.options.key === id)
    const publish = async (url, name) => { await project(url, name); await sidebar.sync() }
    const absent = () => {
      assert.equal(sidebar.buttons(ACCESS.reference).length, 1, 'Plugins navigation remains')
      for (const name of [ACCESS.name, ACCESS.longName]) assert.deepEqual(sidebar.buttons(name), [], 'the unpublished quick-access row is absent')
      assert.equal(embedded(), false, 'with no published URL there is no matching main panel')
    }

    await publish(null)
    absent()
    await press(page, reference())
    const rowStyle = (node) => { const { className, style } = sidebar.wrapper(node).props; return { className, style } }
    const selectedReference = rowStyle(reference())

    // Short and pressure-length names use the same host title (and thus the same single-line CSS).
    for (const name of [ACCESS.name, ACCESS.longName]) {
      await publish(ACCESS.published, name)
      const quick = button(name)
      assert.equal(quick.props.type, 'button')
      assert.ok(quick.props.className, 'the native button supplies the row class')
      assert.equal(quick.props.className, reference().props.className, 'native button height, font, padding and hover styling')
      assert.equal(quick.props.style, reference().props.style, 'the button does not override native styling')
      const label = titleOf(quick, name)
      const nativeLabel = titleOf(reference(), ACCESS.reference)
      assert.ok(nativeLabel.props.className, 'the host styles its title')
      assert.equal(label.props.className, nativeLabel.props.className, 'long names inherit the native single-line title styling')
      assert.equal(label.props.style, nativeLabel.props.style, 'the label does not override native styling')
      assert.deepEqual(glyphSize(quick), glyphSize(reference()), 'the glyph uses the host icon size')
      assert.equal(quick.props['aria-current'], undefined, 'another panel is selected')
    }

    await press(page, button(ACCESS.longName))
    assert.equal(page.activePanel(), id, 'the native row selects the existing quick-access main panel')
    assert.equal(button(ACCESS.longName).props['aria-current'], ACCESS.current)
    assert.equal(reference().props['aria-current'], undefined)
    assert.deepEqual(rowStyle(button(ACCESS.longName)), selectedReference, 'selected fill matches the native row')
    assert.notDeepEqual(rowStyle(reference()), selectedReference, 'selection changes the native wrapper')
    const panel = await page.mount(SLOT.main, {}, (entry) => entry.options.key === page.activePanel())
    assert.equal(frameOf(panel)?.props.src, ACCESS.published, 'clicking the sidebar opens the published URL embedded')
    await panel.unmount()

    await press(page, reference())
    assert.equal(reference().props['aria-current'], ACCESS.current, 'native navigation still works after opening quick access')
    assert.equal(button(ACCESS.longName).props['aria-current'], undefined, 'navigating away clears the quick-access selection')
    await publish(null)
    absent()
  })

  test(caseName(sdk, 'TBPICK-ACCESS-ST', '0 → 1 → override → removal', 'live effective URL exclusively controls quick access'), { timeout: WAIT.testMs }, async (t) => {
    const { page, project } = await quickAccessWorld(t, sdk)
    const side = () => page.entries(SLOT.fish).map((e) => e.options.id)
    const base = side()
    await project(ACCESS.published)
    assert.ok(await page.waitFor(() => side().filter((id) => !base.includes(id)).length === 1), 'the first effective URL adds one entry')
    const id = side().find((candidate) => !base.includes(candidate))
    const mount = () => page.mount(SLOT.main, {}, (e) => e.options.key === id)
    for (const url of [ACCESS.published, ACCESS.override, ACCESS.updated]) {
      await project(url)
      assert.ok(await page.waitFor(() => side().includes(id)), 'sidebar identity survives URL updates')
      const panel = await mount()
      const frame = frameOf(panel)
      assert.equal(frame?.props.src, url, 'main-panel frame follows the effective URL')
      assert.equal(frame.props.referrerPolicy, 'no-referrer')
      assert.ok(frame.props.sandbox !== undefined && !/allow-(same-origin|forms|top-navigation|popups)/.test(frame.props.sandbox), 'no elevated embed capabilities')
      await panel.unmount()
    }
    await project(null)
    assert.ok(await page.waitFor(() => !side().includes(id)), 'clearing the only effective URL withdraws the entry')
    assert.equal(page.entries(SLOT.main).some((e) => e.options.key === id), false, 'no hidden main embed remains')
  })
})
