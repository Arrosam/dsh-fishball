// Core UI owns the waiting-panel chrome; the Task Board amenity owns the row actions.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FORM } from 'fishball-test-helpers/manager-question-cards'
import { byAttr, textOf } from 'fishball-test-helpers/react-shim'
import { ASK, askCard } from './support/ask-card.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'

const UI = Object.freeze({ title: 'Review the fixture reconciliation', source: 'fishball-taskboard',
  marker: 'data-fishball-waiting-source', panel: 'data-fishball-asks', toggle: 'data-fishball-asks-toggle',
  violet: '--dsw-alias-state-done-primary', slot: 'fishball.waiting.row', id: 'r_fbtest_review' })

test('TBPICK-PANEL-ST: pending review sits in the violet waiting panel alongside questions', async (t) => {
  const page = await uiPage(t, { prepareWorld(world) {
    world.services.slots.register({ name: UI.slot, id: UI.source }, ({ row }) =>
      world.React.createElement('span', null, row.title))
  } })
  const { world } = page
  const manager = 'review-manager'
  const other = 'review-other'
  await page.mountAll(manager, FORM.slot, { sessionId: FORM.sessionId })
  await page.mountAll(other, FORM.slot, { sessionId: FORM.otherSessionId })
  const trees = (key) => world.entries(FORM.slot).flatMap((_, i) => world.shim.treeOf(key + i))
  const normal = askCard({ sessionId: FORM.sessionId })
  const deliver = (rows) => page.deliver(PAGE_STREAM.topic.asks, { managerSessionId: FORM.sessionId, cards: [normal], rows })
  const panel = () => byAttr(trees(manager), UI.panel)
  const rows = () => byAttr(panel(), UI.marker, UI.source)
  await deliver([{ id: UI.id, source: UI.source, title: UI.title }])
  assert.equal(panel().length, 1)
  assert.ok(textOf(panel()[0]).includes('Waiting for you'))
  const toggle = byAttr(panel(), UI.toggle)[0]
  if (String(toggle?.props[ASK.expanded]) === 'false') {
    toggle.props.onClick({ currentTarget: { focus() {} } })
    await page.settle()
  }
  assert.equal(rows().length, 1)
  assert.ok(textOf(rows()[0]).includes(UI.title))
  assert.equal(byAttr(trees(other), UI.marker, UI.source).length, 0, 'no review in another conversation')
  const css = world.page.styleTexts().join('\n')
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  assert.ok(rules.some(([, selector, declaration]) => selector.includes(UI.marker) && selector.includes(UI.source) &&
    /background[^:]*:/.test(declaration) && declaration.includes(UI.violet)), 'review row has a violet background')
  await deliver([])
  assert.equal(rows().length, 0)
  assert.equal(byAttr(panel(), ASK.card).length, 1, 'question remains after review withdrawal')
})
