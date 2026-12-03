// Connector UI consumes the owner's live snapshot; synthetic destinations are never opened by a real browser.
import assert from 'node:assert/strict'
import { forEachVersion, caseName } from 'dsh-connector-test-helpers/cases'
import { test } from 'node:test'
import { routePathOf, world } from './draw/cases.mjs'
import { SLOT, WAIT } from './draw/constants.mjs'
import { withAttr } from './draw/world.mjs'

const ACCESS = Object.freeze({ key: 'fixture-agent', id: 'fixture-agent', name: 'Fixture agent',
  published: 'https://published.example.invalid/task-board', updated: 'https://updated.example.invalid/board',
  override: 'https://override.example.invalid/board', frame: 'data-connector-quick-access-frame' })

forEachVersion((sdk) => {
  test(caseName(sdk, 'TBPICK-ACCESS-ST', '0 → 1 → override → removal', 'live effective URL exclusively controls quick access'), { timeout: WAIT.testMs }, async (t) => {
    const { w, page } = await world(t, sdk, { page: { prepareBrowser({ sandbox, window }) {
      class FrameElement {}
      FrameElement.prototype.credentialless = false
      sandbox.HTMLIFrameElement = window.HTMLIFrameElement = FrameElement
    } } })
    const { state: original } = (await w.request('GET', routePathOf('state'))).json
    assert.ok(original, 'owner snapshot is available')
    const source = () => page.streams.find((s) => !s.closed && new URL(s.url).pathname === routePathOf('events'))
    assert.ok(await page.waitFor(() => source() && original), 'initial snapshot received by the connector UI')
    const side = () => page.entries(SLOT.fish).map((e) => e.options.id)
    const base = side()
    const project = async (url) => {
      const quickAccess = url ? [{ key: ACCESS.key, id: ACCESS.id, name: ACCESS.name, url }] : []
      source().deliver('message', { data: JSON.stringify({ ...original, quickAccess }) })
      await page.settle()
    }
    await project(ACCESS.published)
    assert.ok(await page.waitFor(() => side().filter((id) => !base.includes(id)).length === 1), 'the first effective URL adds one entry')
    const id = side().find((candidate) => !base.includes(candidate))
    const mount = () => page.mount(SLOT.main, {}, (e) => e.options.key === id)
    const frameOf = (view) => withAttr(view.tree(), ACCESS.frame)[0]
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
