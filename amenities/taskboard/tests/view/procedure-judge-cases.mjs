/**
 * The procedure auto-judge on the owner page (TBJ-V-*; the lead's requirements of 2026-12-07, J §7; copy and hooks in
 * view/constants.mjs AUTO_JUDGE): the editor's second step disclosure "Auto-judge instructions" (after Instruction, open
 * when the step has text) with its field and code-point counter, Save sending every step's autoJudge, a refusal marking
 * its field; the task flow's judge button showing and hiding a step's autoJudge. The privacy note: view/cases.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AUTO_JUDGE as AJ, DIR, FIXTURE, HARNESS, R3 } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'
import { attrOn, norm, parentsOf, show, truthy } from './board-readers.mjs'

const H = AJ.hook
const JUDGED = 'fbtest judge ' + R3.astral + ' 判断 the report names the release'
/** Test data: one global procedure, step A with autoJudge, step B without. */
const LIBRARY = Object.freeze({
  id: 'pr_fbtest_judge', project_id: null, name: 'fbtest judge procedure', version: 1, createdAt: 1, updatedAt: 1, scope: null, tasks_using: 0,
  stages: [{ steps: [{ name: 'fbtest step A', instruction: 'fbtest do A', review: false, autoJudge: JUDGED }, { name: 'fbtest step B', instruction: '', review: false, autoJudge: '' }] }],
})
const FLOW_TASK = 1
const STEP = Object.freeze({ a: 'ps_fbtest_judge_a', b: 'ps_fbtest_judge_b' })
const flowTask = () => task(FLOW_TASK, {
  status: 'in_progress',
  procedure: { source: null, name: 'fbtest judge flow', stage: 0, complete: false, stages: [{ steps: [
    { id: STEP.a, name: 'fbtest step A', instruction: '', autoJudge: JUDGED, review: false, status: 'in_progress', sessions: [] },
    { id: STEP.b, name: 'fbtest step B', instruction: '', autoJudge: '', review: false, status: 'in_progress', sessions: [] },
  ] }] },
})
const codePoints = (s) => [...s].length

/** The editor of LIBRARY, opened from Home's library (directory-cases TBD-ST-04's path). */
async function editor(c, lang = 'en') {
  const tab = await boardTab(c, { open: null, lang })
  await tab.deliver({ ...board([]), procedures: [LIBRARY] })
  await tab.press(tab.action(DIR.action.procedures)[0], 'Home\'s Procedures')
  await tab.press(tab.byAttr(DIR.procedure, LIBRARY.id)[0], 'the procedure')
  return tab
}
const fieldOf = (tab, j) => tab.byAttr(H.field, AJ.field(0, j))[0]
const detailsOf = (tab, node) => { const parents = parentsOf(tab); for (let at = parents.get(node); at; at = parents.get(at)) if (at.tag === AJ.tag.details) return at; return undefined }
const counterIn = (details) => findAll([details], (n) => n.props?.[H.counter] !== undefined)[0]
const judgeSummaries = (tab, lang) => findAll(tab.tree(), (n) => n.tag === AJ.tag.summary && norm(textOf(n)) === AJ.label[lang])
/** Step j's auto-judge field, opening its disclosure first when the field is not drawn while closed. */
async function judgeField(tab, j, lang = 'en') {
  if (!fieldOf(tab, j)) {
    const summary = judgeSummaries(tab, lang)[j]
    await tab.press(summary, 'the auto-judge summary of step ' + j)
    const details = parentsOf(tab).get(summary)
    details?.props?.onToggle?.({ currentTarget: { open: true }, target: { open: true } })
    await tab.settle()
  }
  return fieldOf(tab, j)
}
/** Answers the procedure route with `answer` and records the bodies sent. */
function routeCalls(tab, answer) { const calls = []; tab.answer(AJ.route, (call) => { calls.push(call.json()); return answer }); return calls }
const saved = (version) => ({ status: HARNESS.ok, json: { ok: true, procedure: { ...LIBRARY, version } } })
const save = (tab) => tab.press(tab.buttons().find((b) => norm(textOf(b)) === AJ.save), 'Save')
const autoJudgesOf = (body) => body?.stages?.flatMap((s) => s.steps.map((x) => x.autoJudge))

export function registerProcedureJudgeCases() {
  for (const lang of Object.keys(AJ.label)) {
    caseTest('TBJ-V-02', 'editor ' + lang, '(' + lang + ') each step has a second disclosure after Instruction: summary "' + AJ.label[lang] + '", a textarea [' + H.field + '=stages[0].steps[j].autoJudge] labelled and placeholdered so, a counter "<code points> / 1000"; open when the step has autoJudge text (A), closed without (B)', async (c) => {
      const tab = await editor(c, lang)
      const a = fieldOf(tab, 0)
      assert.ok(a, 'A\'s field: ' + show(tab.byAttr(H.field).map((n) => n.props[H.field])))
      const details = [detailsOf(tab, a)]
      // details[0]: A's auto-judge disclosure.
      const all = findAll(tab.tree(), (n) => n.tag === AJ.tag.details)
      assert.deepEqual([a.tag, a.props.value ?? textOf(a), a.props['aria-label'], a.props[H.placeholder]], [AJ.tag.textarea, JUDGED, AJ.label[lang], AJ.label[lang]], 'A\'s textarea')
      assert.ok(attrOn(details[0]?.props?.open), 'A\'s disclosure starts open')
      assert.equal(norm(textOf(counterIn(details[0]))), AJ.counter(codePoints(JUDGED)), 'A\'s counter')
      const at = all.indexOf(details[0])
      assert.ok(at > 0 && !findAll([all[at - 1]], (n) => n.props?.[H.field] === AJ.field(0, 0)).length && findAll([all[at - 1]], (n) => [AJ.tag.textarea, 'input'].includes(n.tag)).length > 0, 'after the Instruction disclosure')
      const summaries = judgeSummaries(tab, lang)
      assert.equal(summaries.length, 2, 'one auto-judge summary per step')
      const bDetails = parentsOf(tab).get(summaries[1])
      assert.ok(bDetails?.tag === AJ.tag.details && !attrOn(bDetails.props.open), 'B\'s disclosure starts closed')
      const b = await judgeField(tab, 1, lang)
      assert.ok(b && contains(detailsOf(tab, b), b), 'B\'s field')
      assert.equal(norm(textOf(counterIn(detailsOf(tab, b)))), AJ.counter(0), 'B\'s counter')
    })
  }
  caseTest('TBJ-V-03', 'editor save', 'Save sends every step\'s autoJudge (A\'s unchanged, B\'s ""); in a newly opened editor, text typed into B\'s field updates its counter in code points and Save sends it', async (c) => {
    const tab = await editor(c)
    const calls = routeCalls(tab, saved(2))
    await save(tab)
    assert.deepEqual(calls.map(autoJudgesOf), [[JUDGED, '']], 'the round trip: ' + show(calls))
    // A saved editor may close, so the typed text is saved from a fresh one.
    const again = await editor(c)
    const sent = routeCalls(again, saved(2))
    const typed = 'fbtest ' + R3.astral.repeat(3) + ' 判断'
    await again.type(await judgeField(again, 1), typed)
    assert.equal(norm(textOf(counterIn(detailsOf(again, fieldOf(again, 1))))), AJ.counter(codePoints(typed)), 'the counter counts code points')
    await save(again)
    assert.deepEqual(sent.map(autoJudgesOf), [[JUDGED, typed]])
  })
  caseTest('TBJ-V-04', 'editor refusal', 'a 400 invalid-input refusal at ' + AJ.field(0, 1) + ' marks B\'s field aria-invalid "true", not A\'s', async (c) => {
    const tab = await editor(c)
    routeCalls(tab, { status: 400, json: { ok: false, code: 'invalid-input', field: AJ.field(0, 1) } })
    await save(tab)
    const b = await judgeField(tab, 1)
    assert.deepEqual([String(b?.props?.[H.invalid]), truthy(fieldOf(tab, 0)?.props?.[H.invalid])], ['true', false], show([b?.props, fieldOf(tab, 0)?.props?.[H.invalid]]))
  })
  for (const lang of Object.keys(AJ.label)) {
    caseTest('TBJ-V-05', 'task flow ' + lang, '(' + lang + ') the task flow shows button[' + H.judge + '=<step>] "' + AJ.label[lang] + '" (aria-expanded false) for a step with autoJudge only; a press shows p[' + H.judgeText + '] with its text (true), a second press hides it', async (c) => {
      const tab = await boardTab(c, { lang })
      await tab.deliver(board([flowTask()]))
      const link = findAll(tab.byAttr(DIR.procedure, FIXTURE.id(FLOW_TASK)), (n) => n.props?.['data-fishball-action'] === DIR.action.taskProcedure)[0]
      await tab.press(link, 'the task\'s Procedure link')
      const button = () => tab.byAttr(H.judge, STEP.a)[0]
      const text = () => tab.byAttr(H.judgeText).filter((n) => !attrOn(n.props.hidden))
      assert.deepEqual([button()?.tag, button()?.props['aria-label'], String(button()?.props[H.expanded]), text().length, tab.byAttr(H.judge, STEP.b).length], ['button', AJ.label[lang], 'false', 0, 0], 'at rest')
      await tab.press(button(), 'the judge button')
      assert.deepEqual([String(button().props[H.expanded]), text().map((n) => [n.tag, norm(textOf(n))])], ['true', [[AJ.tag.p, norm(JUDGED)]]], 'shown')
      await tab.press(button(), 'the judge button again')
      assert.deepEqual([String(button().props[H.expanded]), text().length], ['false', 0], 'hidden again')
    })
  }
}