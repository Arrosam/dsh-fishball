// The step judge's outcome and its activity line in one board commit (the lead, 2026-12-07: TBJ-BVA-02 flaked under load
// with the handoff {unsure, timeout} but no 'step-judge …' line). Deterministic: ext.mjs records the task as the page
// topic's change listener reads it inside each commit, so no observer may see a handoff or an applied verdict without
// its line. Not covered: a failing board write (R3); one latches the board unavailable until a restart, which would end
// this file's shared world, and the harness has no hook to fail one write.
import { JUDGE, JUDGE_FIXTURE, MODEL, PROCEDURE } from './system/constants.mjs'
import { inputs, row } from './system/cases.mjs'
import { sharedWorld } from './system/world.mjs'
import { reviewStep, stepOf, stepsOf } from './system/procedures.mjs'
import { assertLinedCommits, judgeLines, judgedStep, keyOf, reply, returnWith, setModel, verdictOf, watchCommits } from './system/judge.mjs'

const world = sharedWorld('tb-step-judge-commit')
const { status } = PROCEDURE
const { verdict: V, failure: F } = JUDGE
const X = JUDGE_FIXTURE
/** Test data: the judged step A. */
const judged = (label, base = stepOf('A')) => ({ ...base, autoJudge: X.autoJudge(label) })
/** A scripted verdict {verdict, note, answer} with a new note. */
const said = (label, verdict, target) => { const note = X.note(label); return { verdict, note, answer: reply(verdictOf(verdict, note, target)) } }

/** Step A of `spec` (`done` finished first) judged once by `outcome.answer` while every commit is recorded. */
async function assertOneCommit(tb, [label, spec, done, outcome, shows]) {
  await setModel(tb, MODEL)
  const f = await judgedStep(tb, label, spec, { done })
  await watchCommits(tb, f.id)
  const line = JUDGE.line(outcome.verdict, f.stepId, outcome.note)
  await returnWith(tb, f.s, [outcome.answer])
  await tb.taskWhen(f.id, (t) => judgeLines(t).includes(line), 'the step-judge line')
  await assertLinedCommits(tb, shows, line)
}
const handedOff = (t) => Boolean(stepsOf(t).A?.handoff)

const HANDOFFS = [
  ['unsure: invalid output', [[judged('commit unsure')], ['Z']], [], { verdict: V.unsure, note: F.invalidOutput, answer: X.prose }, handedOff],
  ['done of an owner-review step', [[judged('commit review', reviewStep('A'))], ['Z']], [], said('review', V.done), handedOff],
  ['done of a last-stage step', [['Prep'], [judged('commit last')]], ['Prep'], said('last', V.done), handedOff],
]
row(world, 'TBJ-RR2-06', 'handoff and line in one commit', 'J §5: the commit in which the judged step gains its handoff (' + HANDOFFS.map(([l]) => l).join(' / ') + ') also carries "step-judge <verdict> <stepId> <note>"; no change listener sees the handoff without it', async (tb) => {
  await inputs(HANDOFFS, (...input) => assertOneCommit(tb, input))
})

const APPLIED = [
  ['done applied', [[judged('commit done')], ['Z']], [], said('done', V.done), (t) => stepsOf(t).A?.status === status.done],
  ['redo of itself applied', [[judged('commit redo')], ['Z']], [], said('redo', V.redo, keyOf('A')), (t) => stepsOf(t).A?.status === status.inProgress && stepsOf(t).A?.run === 2],
]
row(world, 'TBJ-RR2-07', 'applied verdict and line in one commit', 'J §5: the commit that applies the verdict to the step (' + APPLIED.map(([l]) => l).join(' / ') + ') also carries its step-judge line; no change listener sees the step done or redone without it', async (tb) => {
  await inputs(APPLIED, (...input) => assertOneCommit(tb, input))
})
