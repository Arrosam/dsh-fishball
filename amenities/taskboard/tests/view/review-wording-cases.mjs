/**
 * TBPS-R-10 (the hostile review of 2026-12-06): wording by review kind. A final review (kind final, every plain task's
 * review too) reads AP.label ("Accept" / "接受"); a step review (kind step) reads AP.stepLabel ("Approve" / "批准") with
 * "Review stage n/N: <step>" — on the Project card, in Home's Needs you and in the published waiting-row slot.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, HOME, HOOK, PROCEDURE_COPY, TASKBOARD } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'
import { id, norm, onBoard, rowOf, show } from './board-readers.mjs'

const REVIEW = Object.freeze({ whatToReview: 'fbtest check it', howToVerify: 'fbtest compare', createdAt: 1 })
const SLOT = 'fishball.waiting.row'
const STEP = Object.freeze({ id: 'ps_fbtest_wording', name: 'fbtest wording step' })
const PLAIN = 1
const STEPPED = 2
const flowOf = () => ({ source: null, name: 'fbtest wording flow', stage: 0, complete: false, stages: [{ steps: [{ ...STEP, instruction: '', review: true, status: 'awaiting_review', sessions: [], review_record: { id: 'r_fbtest_wording_step', kind: 'step', ...REVIEW } }] }] })
const tasksOf = () => [
  task(PLAIN, { status: 'awaiting_review', review: { id: 'r_fbtest_wording_final', kind: 'final', ...REVIEW } }),
  task(STEPPED, { status: 'awaiting_review', procedure: flowOf() }),
]
/** The approve controls inside `node` (a task's Approve or a step's Approve step). */
const approvesIn = (node) => findAll([node], (n) => n.tag === HOOK.button && [AP.action, HOME.action.approveStep].includes(n.props?.[HOOK.action]))
const labelOf = (n) => norm(textOf(n))
const LABEL = PROCEDURE_COPY.reviewStage(1, 1, STEP.name)

/** Asserts the final review's control reads AP.label and the step review's AP.stepLabel beside its stage label (en). */
function assertWording(lang, finalNode, stepNode, where) {
  assert.deepEqual(approvesIn(finalNode).map(labelOf), [AP.label[lang]], where + ': the final review reads ' + AP.label[lang])
  assert.deepEqual(approvesIn(stepNode).map(labelOf), [AP.stepLabel[lang]], where + ': the step review reads ' + AP.stepLabel[lang])
  // The stage label may be the row's text or its Approve's accessible name (as TBPS-V-01 reads it).
  const named = [norm(textOf(stepNode)), ...findAll([stepNode], (n) => n.props?.[HOOK.ariaLabel] !== undefined).map((n) => String(n.props[HOOK.ariaLabel]))]
  if (lang === 'en') assert.ok(named.some((s) => s.includes(LABEL)), where + ': "' + LABEL + '": ' + show(named))
}

export function registerReviewWordingCases() {
  for (const lang of ['en', 'zh']) {
    caseTest('TBPS-R-10', 'card ' + lang, '(' + lang + ') on Project cards a final review\'s control reads "' + AP.label[lang] + '", a step review\'s "' + AP.stepLabel[lang] + '"' + (lang === 'en' ? ' with "' + LABEL + '"' : ''), async (c) => {
      const tab = await onBoard(c, tasksOf(), { lang })
      assertWording(lang, rowOf(tab, PLAIN), rowOf(tab, STEPPED), 'card')
    })
    caseTest('TBPS-R-10', 'Home ' + lang, '(' + lang + ') in Home\'s Needs you the same wording', async (c) => {
      const tab = await boardTab(c, { open: null, lang })
      await tab.deliver(board(tasksOf()))
      const homeRow = (n) => tab.byAttr(HOME.hook.row, id(n))[0]
      assert.ok(homeRow(PLAIN) && homeRow(STEPPED), 'both rows in Needs you: ' + show(tab.byAttr(HOME.hook.row).map((r) => r.props[HOME.hook.row])))
      assertWording(lang, homeRow(PLAIN), homeRow(STEPPED), 'Home')
    })
    caseTest('TBPS-R-10', 'waiting row ' + lang, '(' + lang + ') the published waiting-row slot: a final review row reads "' + AP.label[lang] + '", a step review row (step {name, stage, stages}) "' + AP.stepLabel[lang] + '"', async (c) => {
      const tab = await boardTab(c, { lang })
      const { world } = tab
      const entry = world.entries(SLOT).find(({ options }) => options.id === TASKBOARD.moduleId)
      assert.ok(entry, 'the waiting-row slot')
      const rowOfKind = (n, review, more = {}) => ({ id: review.id, source: TASKBOARD.moduleId, taskId: id(n), title: 'fbtest wording ' + n, version: 1, review, ...more })
      const rows = {
        final: rowOfKind(PLAIN, { id: 'r_fbtest_wording_final', kind: 'final', ...REVIEW }),
        step: rowOfKind(STEPPED, { id: 'r_fbtest_wording_step', kind: 'step', ...REVIEW }, { step: { id: STEP.id, name: STEP.name, stage: 1, stages: 1 } }),
      }
      const trees = {}
      for (const [kind, row] of Object.entries(rows)) {
        world.shim.mount(SLOT + kind, () => world.renderEntry(entry, { row, expanded: true, stale: false, refresh() {} }))
        await tab.settle()
        trees[kind] = { tag: 'div', props: {}, children: world.shim.treeOf(SLOT + kind) }
      }
      assertWording(lang, trees.final, trees.step, 'waiting row')
    })
  }
}