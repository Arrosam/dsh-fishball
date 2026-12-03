// The real UI client with scripted asks frames and owner route; no live browser is launched.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FORM } from 'fishball-test-helpers/manager-question-cards'
import { byAttr, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { ASK, askCard } from './support/ask-card.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'

const UI = Object.freeze({
  title: 'Review the synthetic reconciliation', what: 'Compare the current and prior reports', summary: 'Five records matched',
  source: 'fishball-taskboard', marker: 'data-fishball-waiting-source', panel: 'data-fishball-asks', toggle: 'data-fishball-asks-toggle',
  violet: '--dsw-alias-state-done-primary', approve: 'Approve', sendBack: 'Send back',
  route: '/api/fishball-taskboard/send-back', taskId: 't_fbtest_review', reviewId: 'r_fbtest_review', version: 4,
  feedback: 'Recheck the unmatched record', method: 'POST', ok: 200,
})
const review = { source: UI.source, id: UI.reviewId, taskId: UI.taskId, title: UI.title, version: UI.version,
  review: { id: UI.reviewId, whatToReview: UI.what, resultSummary: UI.summary } }
const button = (tree, label) => findAll(tree, (node) => node.tag === 'button' &&
  (textOf(node).trim() === label || node.props['aria-label'] === label))[0]

async function click(page, node, description) {
  assert.equal(typeof node?.props.onClick, 'function', description + ' is actionable')
  node.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
  await page.settle()
}

test('TBPICK-PANEL-ST: violet review sits alongside questions, expands, sends guarded feedback and withdraws', async (t) => {
  const page = await uiPage(t, { prepareWorld(world) { world.route(UI.route, () => ({ status: UI.ok, json: { ok: true } }), { method: UI.method }) } })
  const { world } = page
  const mount = (key, sessionId) => page.mountAll(key, FORM.slot, { sessionId })
  await mount('review-manager', FORM.sessionId)
  await mount('review-other', FORM.otherSessionId)
  const other = () => world.entries(FORM.slot).flatMap((_, i) => world.shim.treeOf('review-other' + i))
  const normal = askCard({ sessionId: FORM.sessionId })
  const deliver = (rows) => page.deliver(PAGE_STREAM.topic.asks, { managerSessionId: FORM.sessionId, cards: [normal], rows })
  await deliver([review])
  const panel = () => byAttr(page.tree(), UI.panel)[0]
  const rows = () => byAttr([panel()].filter(Boolean), UI.marker, UI.source)
  assert.ok(panel() && textOf(panel()).includes('Waiting for you'))
  const toggle = byAttr([panel()], UI.toggle)[0]
  if (String(toggle?.props[ASK.expanded]) === 'false') await click(page, toggle, 'Waiting for you disclosure')
  assert.equal(rows().length, 1, 'one owner review inside the waiting panel')
  assert.equal(byAttr(other(), UI.marker, UI.source).length, 0, 'never in another conversation')
  assert.equal(byAttr([panel()], ASK.card).filter((row) => row.props[UI.marker] !== UI.source).length, 1, 'ordinary question remains')
  const css = world.page.styleTexts().join('\n')
  const rules = [...css.matchAll(/([^{}]+){([^{}]+)}/g)]
  assert.ok(rules.some(([, selector, declaration]) => selector.includes(UI.marker) && selector.includes(UI.source) &&
    /background[^:]*:/.test(declaration) && declaration.includes(UI.violet)), 'review row has a violet background scoped to its source')

  const disclosure = () => findAll(rows(), (node) => node.tag === 'button' && node.props[ASK.expanded] !== undefined)[0]
  assert.ok(textOf(rows()[0]).includes(UI.title))
  assert.equal(String(disclosure()?.props[ASK.expanded]), 'false')
  await click(page, disclosure(), 'review disclosure')
  const row = () => rows()[0]
  assert.equal(String(disclosure()?.props[ASK.expanded]), 'true')
  assert.ok(textOf(row()).includes(UI.what) && textOf(row()).includes(UI.summary))
  assert.ok(button([row()], UI.approve), 'Approve is offered')
  await click(page, button([row()], UI.sendBack), 'Send back')
  const field = findAll([row()], (node) => ['textarea', 'input'].includes(node.tag))[0]
  assert.ok(field, 'Send back asks for feedback')
  const sent = () => world.fetches.filter(({ path, method }) => path === UI.route && method === UI.method).map((call) => call.json())
  assert.deepEqual(sent(), [], 'opening feedback does not post')
  edit(field, UI.feedback)
  await page.settle()
  await click(page, button([row()], UI.sendBack), 'Send back with feedback')
  assert.deepEqual(sent(), [{ taskId: UI.taskId, reviewId: UI.reviewId, expectedVersion: UI.version, feedback: UI.feedback }])
  await deliver([])
  assert.equal(rows().length, 0, 'new frame withdraws the resolved review')
  assert.equal(byAttr([panel()], ASK.card).length, 1, 'question remains after review withdrawal')
})
