/**
 * Procedure cards under §0 (TBPS-V-*; the owner, 2026-12-06: steps as task-like units; copy in view/constants.mjs
 * PROCEDURE_COPY): the procedure line "Stage n/N" (v4: no "· staffing" label, no todo step), each current step row
 * [data-fishball-step] with its status chip in the task status names, a step review labelled "Review stage n/N: <step>"
 * and the final review's Approve labelled "Accept". Test data: four procedure tasks in the Default Project.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, FIXTURE, HOOK, PROCEDURE_COPY, Q } from './constants.mjs'
import { session, task } from './page.mjs'
import { norm, onBoard, ownText, rowOf, show } from './board-readers.mjs'

const C = PROCEDURE_COPY
const REVIEW = Object.freeze({ whatToReview: 'fbtest check it', howToVerify: 'fbtest compare', createdAt: 1 })
const RUNNING = session(FIXTURE.sessionId(1), { state: 'running' })
const BLOCK = Object.freeze({ id: 'k_fbtest_card', reason: 'fbtest wait for the deadline', hook: Object.freeze({ kind: 'time', at: '2099-01-01T00:00:00Z' }), createdAt: 1 })
/** A step view (test data); `more` adds members (a review record, a blocked reason, sessions). */
const stepOf = (key, status, more = {}) => ({ id: 'ps_fbtest_card_' + key, name: 'fbtest card step ' + key, instruction: '', review: false, status, sessions: [], ...more })
const flowOf = (stage, stages, complete = false) => ({ source: null, name: 'fbtest card flow', stage, complete, stages: stages.map((steps) => ({ steps })) })
/** [task number, task view, procedure line, [step key, status] rows of the current stage]. */
const CARDS = Object.freeze([
  [1, { status: 'blocked', sessions: [RUNNING], procedure: flowOf(0, [[stepOf('A', 'in_progress', { sessions: [RUNNING.bindingId] }), stepOf('B', 'blocked', { block: BLOCK })], [stepOf('Z', 'pending')]]) }, C.stage(1, 2), [['A', 'in_progress'], ['B', 'blocked']]],
  // v4: a stage opened with no session (its steps in_progress, each "Needs a session") is no longer "staffing".
  [2, { status: 'in_progress', procedure: flowOf(1, [[stepOf('P', 'done')], [stepOf('C', 'in_progress'), stepOf('D', 'in_progress')], [stepOf('Y', 'pending')]]) }, C.stage(2, 3), [['C', 'in_progress'], ['D', 'in_progress']]],
  [3, { status: 'awaiting_review', procedure: flowOf(0, [[stepOf('R', 'awaiting_review', { review: true, review_record: { id: 'r_fbtest_card_step', kind: 'step', ...REVIEW } })]]) }, C.stage(1, 1), [['R', 'awaiting_review']]],
])
const FINAL = 4
const finalTask = () => task(FINAL, { status: 'awaiting_review', review: { id: 'r_fbtest_card_final', kind: 'final', ...REVIEW }, procedure: flowOf(0, [[stepOf('F', 'done')]], true) })
const tasksOf = () => [...CARDS.map(([n, view]) => task(n, view)), finalTask()]

export function registerProcedureCardCases() {
  caseTest('TBPS-V-01', 'procedure cards', '§0 (updated, v4): the procedure line ' + show(CARDS.map(([, , line]) => line)) + ' (no "' + C.staffingSuffix + '" on any card); each current step row [' + C.stepHook + '] shows its status chip (' + show(Q.label) + '); a step review reads "' + C.reviewStage(1, 1, '<step>') + '"; the final review\'s Approve reads "' + C.accept + '"', async (c) => {
    const tab = await onBoard(c, tasksOf())
    for (const [n, , line, steps] of CARDS) {
      const card = rowOf(tab, n)
      assert.ok(card, 'card ' + n + ' is drawn')
      const text = norm(ownText(card))
      assert.ok(text.includes(line), 'card ' + n + ' reads ' + show(line) + ': ' + text)
      assert.ok(!text.includes(C.staffingSuffix), 'card ' + n + ' is not staffing: ' + text)
      for (const [key, status] of steps) {
        const row = findAll([card], (x) => x.props?.[C.stepHook] === stepOf(key).id)[0]
        assert.ok(row, 'card ' + n + ' step row ' + key + ': ' + text)
        assert.ok(norm(textOf(row)).includes(Q.label[status]), 'step ' + key + ' chip ' + Q.label[status] + ': ' + norm(textOf(row)))
      }
    }
    // The label may be the card's text or its Approve's accessible name.
    const labels = [norm(ownText(rowOf(tab, 3))), ...findAll([rowOf(tab, 3)], (x) => x.props?.[HOOK.ariaLabel] !== undefined).map((x) => String(x.props[HOOK.ariaLabel]))]
    assert.ok(labels.some((l) => l.includes(C.reviewStage(1, 1, stepOf('R').name))), 'the step review label: ' + show(labels))
    const approves = findAll([rowOf(tab, FINAL)], (x) => x.tag === HOOK.button && x.props?.[HOOK.action] === AP.action)
    assert.ok(approves.length === 1 && norm(textOf(approves[0])).includes(C.accept), 'the final review\'s Approve reads Accept: ' + show(approves.map(textOf)))
  })
}