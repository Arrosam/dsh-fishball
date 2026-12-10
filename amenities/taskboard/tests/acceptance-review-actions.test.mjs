// The owner's decision of 2026-12-11: a pending review is the waiting panel's question card, answered through core (the
// system rows of review-cards.test.mjs, RC-*). The Task Board's client no longer contributes a review row to the waiting
// panel's row slot (its Send back field and Approve buttons are gone).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REVIEW_ROW, TASKBOARD } from './view/constants.mjs'
import { boardTab } from './view/page.mjs'

test('TBPICK-REVIEW-UI: the Task Board contributes no waiting-row slot entry (reviews are question cards)', async (t) => {
  const { world } = await boardTab(t)
  const ours = world.entries(REVIEW_ROW.slot).filter(({ options }) => options?.id === TASKBOARD.moduleId)
  assert.deepEqual(ours.map(({ options }) => options.id), [], 'no Task Board entry in ' + REVIEW_ROW.slot)
})
