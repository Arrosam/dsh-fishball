// TBPS-R-11 (the hostile review of 2026-12-06, the Task Board's procedure §0): the collapsed chat waiting panel names a
// procedure step review by its stage. The board's frame row carries the step {name, stage, stages} at its top level (core
// wraps each frame row as row.contributed); the collapsed line reads "Review stage n/N: <step>" beside the task title.
// Same harness as acceptance-task-review-waiting; no implementation file was read.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FORM } from 'fishball-test-helpers/manager-question-cards'
import { byAttr, textOf } from 'fishball-test-helpers/react-shim'
import { ASK, askCard } from './support/ask-card.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'

const UI = Object.freeze({ source: 'fishball-taskboard', panel: 'data-fishball-asks', toggle: 'data-fishball-asks-toggle',
  slot: 'fishball.waiting.row', id: 'r_fbtest_step_review', title: 'fbtest procedure task',
  step: Object.freeze({ name: 'fbtest second check', stage: 1, stages: 2 }) })
const LABEL = 'Review stage ' + UI.step.stage + '/' + UI.step.stages + ': ' + UI.step.name

test('TBPS-R-11: the collapsed waiting panel shows a step review as "' + LABEL + '"', async (t) => {
  const page = await uiPage(t, { prepareWorld(world) {
    world.services.slots.register({ name: UI.slot, id: UI.source }, ({ row }) => world.React.createElement('span', null, row.title))
  } })
  const { world } = page
  const key = 'step-review-manager'
  await page.mountAll(key, FORM.slot, { sessionId: FORM.sessionId })
  const trees = () => world.entries(FORM.slot).flatMap((_, i) => world.shim.treeOf(key + i))
  const panel = () => byAttr(trees(), UI.panel)
  const row = { id: UI.id, source: UI.source, title: UI.title, step: { ...UI.step } }
  await page.deliver(PAGE_STREAM.topic.asks, { managerSessionId: FORM.sessionId, cards: [askCard({ sessionId: FORM.sessionId })], rows: [row] })
  assert.equal(panel().length, 1, 'the waiting panel')
  const toggle = byAttr(panel(), UI.toggle)[0]
  if (String(toggle?.props[ASK.expanded]) === 'true') {
    toggle.props.onClick({ currentTarget: { focus() {} } })
    await page.settle()
  }
  assert.equal(String(byAttr(panel(), UI.toggle)[0]?.props[ASK.expanded]), 'false', 'precondition: collapsed')
  const text = textOf(panel()[0])
  assert.ok(text.includes(LABEL) && text.includes(UI.title), 'the collapsed line: ' + text)
})