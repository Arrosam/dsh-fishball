// The step judge (C §7, the procedure auto-judge of 2026-12-07; the note-append auto-update is gone, Q16): when an attached
// session of a procedure step with autoJudge returns, one prepared call with the one forced step_transition tool; the
// trigger's decision table and skip words, the request, the accepted reply only, model failures as an unsure handoff,
// the apply table (done / redo applied, else a handoff), the fences at apply and the wake hold (TBJ-*).
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CLOSE_END, FAKE_CORE, FIXTURE, JUDGE, JUDGE_FIXTURE, MODEL, PROCEDURE, ROUTE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inputs, row, sessionOf, sortedKeys, worker } from './system/cases.mjs'
import { assertStopThenRelease, bodyOf as ownerBodyOf, drop, sessionOps } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { STEP_REVIEW, assertNotNamed, assertStatuses, assertStepEntry, entriesOfStep, finish, inReview, reviewStep, staff, stepIdOf, stepOf, stepOk, stepsOf, taskWith } from './system/procedures.mjs'
import {
  assertHandoff, assertNotJudged, blockChunks, eventIds, handedOff, judgeLines, judgedStep, keyOf, reply, requestOf, returnWith,
  sessionReturn, setModel, settledCalls, skipLines, timeline, transition, verdictOf,
} from './system/judge.mjs'

const world = sharedWorld('tb-step-judge')
const { status, step } = PROCEDURE
const { verdict: V, failure: F, skip: SKIP } = JUDGE
const X = JUDGE_FIXTURE
/** Test data: the judged step A (with autoJudge) of stage 0, then Z. */
const judgedSpec = (label, more = {}) => [[stepOf('A', { autoJudge: X.autoJudge(label), ...more })], ['Z']]
/** Test data: [Prep] → [A (autoJudge) ‖ B] → [Z]; A is judged once Prep is done. */
const stagedSpec = (label, b = 'B') => [[stepOf('Prep', { autoJudge: X.autoJudge(label + ' prep') })], [stepOf('A', { autoJudge: X.autoJudge(label) }), b], ['Z']]
/** The model on and step A of `spec` in_progress on an idle session (`done`: steps finished first). */
async function ready(tb, label, spec = judgedSpec(label), done = []) {
  await setModel(tb, MODEL)
  return judgedStep(tb, label, spec, { done })
}
/** One return of A answered by `answer`: exactly one request, then the task. */
async function judgeOnce(tb, f, answer, options) {
  const calls = await returnWith(tb, f.s, [answer], options)
  assert.equal(calls.length, 1, 'exactly one request, no retry: ' + json(calls.map((c) => c.user.slice(0, 200))))
  return { call: calls[0], task: await tb.task(f.id) }
}

// ---------------------------------------------------------------- the request (J §4, R1, R3)
row(world, 'TBJ-UC-01', 'R1 R3 request', 'J §4 narrowed by R3: one request per qualifying return: a non-empty fixed system text (the same for every call), exactly one user message of one text block, the JSON exactly {instruction, autoJudge, run 1, report, targets} with < and ｜ JSON-escaped and no task id or title, real step id, stage or review flag; targets are {id, name} keyed S1, S2, … in order, for the judged step and every step of every earlier stage in stage order (a skipped one too), never a sibling or a later step; R1: report is this turn\'s turnFinal.message text, not the payload\'s older finalMessage; exactly one tool step_transition {verdict enum, redoStepId enum exactly the target keys, note 1–1000} (additionalProperties false, required verdict and note)', async (tb) => {
  await setModel(tb, MODEL)
  const [aj, bj, instruction] = [X.autoJudge('request A'), X.autoJudge('request B'), FIXTURE.title('instruction <a> ｜')]
  const id = await taskWith(tb, 'request', [['P1', 'P2'], [stepOf('A', { autoJudge: aj, instruction }), stepOf('B', { autoJudge: bj })], ['Z']])
  await finish(tb, id, 'P1')
  await staff(tb, id, 'P2')
  await stepOk(tb, id, 'P2', step.skip)
  const [a, b] = [await staff(tb, id, 'A'), await staff(tb, id, 'B')]
  const t = await tb.task(id)
  const report = X.reportOf(400)
  const older = { text: FIXTURE.reportText('older'), truncated: false }
  const [callA] = await returnWith(tb, a.s, [reply(verdictOf(V.unsure, X.note('A')))], { text: report, finalMessage: older })
  const [callB, ...more] = await returnWith(tb, b.s, [reply(verdictOf(V.unsure, X.note('B')))])
  assert.ok(callA && callB && more.length === 0, 'one request per return: ' + json([callA, callB, more].map((c) => Boolean(c))))
  assert.ok(typeof callA.system === 'string' && callA.system.trim() !== '' && callB.system === callA.system, 'a fixed, non-empty system text')
  assert.deepEqual([callA.roles, callA.userBlocks], [[JUDGE.userRole], [JUDGE.textBlock]], 'one user message of one text block')
  for (const [char, escape] of JUDGE.escaped) assert.ok(!callA.user.includes(char) && callA.user.includes(escape), char + ' is sent as ' + escape)
  const body = requestOf(callA)
  assert.deepEqual([sortedKeys(body), body.instruction, body.autoJudge, body.run, body.report], [JUDGE.requestKeys, instruction, aj, 1, report], callA.user)
  for (const call of [callA, callB]) {
    for (const hidden of [id, t.title, JUDGE.realStepId, '"stage"', '"review"']) assert.ok(!call.user.includes(hidden) && !call.user.includes(JSON.stringify(hidden).slice(1, -1)), 'not sent: ' + hidden)
  }
  for (const [call, name] of [[callA, 'A'], [callB, 'B']]) {
    const targets = requestOf(call).targets
    for (const target of targets) assert.deepEqual(sortedKeys(target), JUDGE.targetKeys, json(target))
    assert.deepEqual(targets.map((x) => x.id), targets.map((_, i) => JUDGE.targetKey(i + 1)), name + ': keys S1, S2, … in order: ' + json(targets))
    assert.deepEqual(targets.map((x) => x.name).sort(), ['P1', 'P2', name].sort(), name + ': the judged step and the earlier stage only: ' + json(targets))
    assert.deepEqual(targets.map((x) => x.name).filter((n) => n !== name), ['P1', 'P2'], name + ': earlier steps in stage order')
    const [tool, ...others] = call.tools
    assert.deepEqual([others, tool?.name, typeof tool?.description, String(tool?.description ?? '').trim() !== ''], [[], JUDGE.tool, 'string', true], 'one ToolSchema: ' + json(call.tools))
    const p = tool.parameters
    assert.deepEqual([p?.type, p?.additionalProperties, p?.required, sortedKeys(p?.properties)], ['object', false, JUDGE.required, JUDGE.argKeys], json(p))
    const { verdict, redoStepId, note } = p.properties
    assert.deepEqual([verdict.type, verdict.enum, redoStepId.type, redoStepId.enum, note.type, note.minLength, note.maxLength],
      ['string', JUDGE.verdicts, 'string', targets.map((x) => x.id), 'string', JUDGE.noteMin, JUDGE.noteMax], json(p))
  }
  assert.equal(requestOf(callB).autoJudge, bj)
})

// ---------------------------------------------------------------- the trigger (J §3)
/** [label, make(tb) → {id, s}]: a return that meets a) or b) not: no request, no judge activity. */
const NOT_JUDGED = Object.freeze([
  ['the model is off', async (tb) => { const f = await ready(tb, 'off'); await setModel(tb, null); return f }],
  ['the step has no autoJudge (omitted)', (tb) => ready(tb, 'no autojudge', [['A'], ['Z']])],
  ['the step\'s autoJudge is whitespace only (stored empty)', (tb) => ready(tb, 'blank autojudge', judgedSpec('blank', { autoJudge: X.blank }))],
  ['a plain task', async (tb) => { await setModel(tb, MODEL); const id = await tb.addOne(FIXTURE.title('plain')); const s = await worker(tb); await tb.attach(id, s, TARGET.a.targetId); return { id, s } }],
  ['the step is blocked', async (tb) => { const f = await ready(tb, 'blocked'); await stepOk(tb, f.id, 'A', step.block, { block: AUTHORED.block }); return f }],
  ['the step is in review', async (tb) => { await setModel(tb, MODEL); const id = await taskWith(tb, 'in review', [[{ ...reviewStep('A'), autoJudge: X.autoJudge('review') }], ['Z']]); return { id, s: (await inReview(tb, id, 'A')).s } }],
  ['the procedure is complete (a plain binding)', async (tb) => {
    await setModel(tb, MODEL)
    const id = await taskWith(tb, 'complete', [[stepOf('A', { autoJudge: X.autoJudge('complete') })]])
    await finish(tb, id, 'A')
    const s = await worker(tb)
    await tb.attach(id, s, TARGET.a.targetId)
    return { id, s }
  }],
])
row(world, 'TBJ-DT-01', 'no request', 'J §3 a), b): a completed return with a report makes zero requests and writes no judge activity line when ' + NOT_JUDGED.map(([l]) => l).join(' / '), async (tb) => {
  await inputs(NOT_JUDGED, async (label, make) => {
    const f = await make(tb)
    const from = await tb.call('judgeCallCount')
    await sessionReturn(tb, f.s)
    await assertNotJudged(tb, f.id, from)
  })
})
/** [label, return options or null (not current work), skip word]. */
const SKIPPED = Object.freeze([
  ['a stopped turn', { outcome: FAKE_CORE.outcome.stopped }, SKIP.notCompleted],
  // R1: only this turn's turnFinal.message counts, and only when turnFinal.reason is completed.
  ['R1 turnFinal reason max-tokens', { reason: JUDGE.maxTokensReason }, SKIP.notCompleted],
  ['R1 no message this turn (an older finalMessage)', { message: null, finalMessage: { text: FIXTURE.reportText('older'), truncated: false } }, SKIP.emptyReport],
  ['R1 this turn\'s message truncated (finalMessage not)', { message: { text: FIXTURE.reportText('cut'), truncated: true }, finalMessage: { text: FIXTURE.reportText('whole'), truncated: false } }, SKIP.truncated],
  ['a truncated final text', { truncated: true }, SKIP.truncated],
  ['an empty final text', { text: FIXTURE.emptyText }, SKIP.emptyReport],
  ['a whitespace-only final text', { text: X.blank }, SKIP.emptyReport],
  ['not current work', null, SKIP.notCurrent],
])
row(world, 'TBJ-DT-02', 'R1 skipped returns', 'J §3 c), d), R1: with a model and an in_progress step with autoJudge, ' + SKIPPED.map(([l, , w]) => l + ' → ' + w).join(', ') + ': zero requests, one skip line with the word, no step-judge line, no handoff; the step stays in_progress', async (tb) => {
  await inputs(SKIPPED, async (label, options, word) => {
    const f = await ready(tb, 'skip ' + word)
    const from = await tb.call('judgeCallCount')
    if (options === null) await tb.call('coreCurrentWork', { value: false })
    try { await sessionReturn(tb, f.s, options ?? {}) } finally { await tb.call('coreCurrentWork', { value: true }) }
    assert.deepEqual(await settledCalls(tb, from), [], 'no request')
    const t = await tb.taskWhen(f.id, (x) => skipLines(x).length > 0, 'the skip line')
    assert.equal(skipLines(t).length, 1, json(t.activity))
    assert.ok(skipLines(t)[0].includes(word), 'the word ' + word + ': ' + json(skipLines(t)))
    assert.deepEqual([judgeLines(t), stepsOf(t).A.status, stepsOf(t).A.handoff ?? null], [[], status.inProgress, null])
  })
})

// ---------------------------------------------------------------- the reply (J §4)
/** [label, answer(args)]: the accepted reply's shapes (text and reasoning blocks beside the call are ignored). */
const ACCEPTED = Object.freeze([
  ['the call alone', (args) => reply(args)],
  ['a text block beside the call', (args) => ({ script: [{ text: X.prose }, transition(args)] })],
  ['a reasoning block beside the call', (args) => reply(args, { tail: blockChunks('reasoning', X.reasoning) })],
])
/** [label, note]: the note's bounds (code points; an astral symbol is one). */
const NOTES = Object.freeze([['a note of 1 code point', 'n'], ['a note of 1000 code points', X.codePointsOf(JUDGE.noteMax)]])
row(world, 'TBJ-EP-01', 'accepted replies', 'J §4, §5: ' + [...ACCEPTED, ...NOTES].map(([l]) => l).join(' / ') + ' with verdict unsure: one request, the step stays in_progress with the handoff {unsure, note, at}, one line "step-judge unsure <step> <note JSON>"', async (tb) => {
  const table = [...ACCEPTED.map(([l, make]) => [l, make, X.note(l)]), ...NOTES.map(([l, note]) => [l, reply, note])]
  await inputs(table, async (label, make, note) => {
    const f = await ready(tb, label)
    await judgeOnce(tb, f, make(verdictOf(V.unsure, note)))
    assertHandoff(await handedOff(tb, f.id, 'A'), 'A', V.unsure, note)
  })
})
/** Valid arguments of A's judge (test data). */
const unsure = () => verdictOf(V.unsure, X.note('shape'))
/** [label, answer] of a reply whose shape is not the one accepted. */
const BAD_SHAPES = Object.freeze([
  ['text only (finish stop)', () => X.prose],
  ['two calls', () => ({ script: [transition(unsure()), transition(unsure())] })],
  ['a wrong tool name', () => ({ script: [transition(unsure(), X.wrongTool)] })],
  ['arguments that are not JSON', () => ({ script: [{ tool: JUDGE.tool, rawArgs: '{"verdict":"unsure",' }] })],
  ['finish max-tokens', () => reply(unsure(), { finish: 'max-tokens' })],
  ['finish stop with the call', () => reply(unsure(), { finish: 'stop' })],
  ['an unknown chunk beside the call', () => reply(unsure(), { tail: [{ type: X.unknownChunk, index: 0 }] })],
])
/** [label, args(ids)] of a step_transition call whose arguments are not accepted; ids: the task's step ids by name. */
const BAD_ARGS = Object.freeze([
  ['an extra key', () => ({ ...unsure(), [X.extraKey]: true })],
  ['no verdict', () => ({ note: X.note('no verdict') })],
  ['a verdict outside the enum', () => verdictOf(X.badVerdict, X.note('verdict'))],
  ['redo without redoStepId', () => verdictOf(V.redo, X.note('redo'))],
  ['redo of a key outside the targets', () => verdictOf(V.redo, X.note('redo'), JUDGE.targetKey(9))],
  // R3: redoStepId is a request key; a real step id (the earlier step's, a sibling's, a later one's) is not.
  ['R3 redo naming the earlier step\'s real id', (ids) => verdictOf(V.redo, X.note('redo'), ids.Prep)],
  ['R3 redo naming a sibling\'s real id', (ids) => verdictOf(V.redo, X.note('redo'), ids.B)],
  ['done with redoStepId', () => verdictOf(V.done, X.note('done'), keyOf('Prep'))],
  ['unsure with redoStepId', () => verdictOf(V.unsure, X.note('unsure'), keyOf('A'))],
  ['an empty note', () => verdictOf(V.unsure, '')],
  ['a whitespace-only note', () => verdictOf(V.unsure, X.blank)],
  ['a note of 1001 code points', () => verdictOf(V.unsure, X.codePointsOf(JUDGE.noteMax + 1))],
  ['a note that is a number', () => verdictOf(V.unsure, 42)],
  ['no note', () => ({ verdict: V.unsure })],
])
/** Each `table` input on a new task: one request, nothing applied, the handoff {unsure, invalid-output}. */
async function assertInvalid(tb, table, answerOf) {
  await inputs(table, async (label, make) => {
    const f = await ready(tb, label, stagedSpec(label), ['Prep'])
    const ids = Object.fromEntries(Object.entries(stepsOf(await tb.task(f.id))).map(([n, s]) => [n, s.id]))
    await judgeOnce(tb, f, answerOf(make, ids))
    const t = await handedOff(tb, f.id, 'A')
    assertStatuses(t, { Prep: status.done, A: status.inProgress, B: status.inProgress, Z: status.pending }, 'nothing applied')
    assertHandoff(t, 'A', V.unsure, F.invalidOutput)
  })
}
row(world, 'TBJ-EP-02', 'invalid reply shapes', 'J §4: a reply with ' + BAD_SHAPES.map(([l]) => l).join(' / ') + ' is invalid-output: one request (no retry), nothing applied, the step handed off {unsure, "invalid-output"}', async (tb) => {
  await assertInvalid(tb, BAD_SHAPES, (make) => make())
})
row(world, 'TBJ-EP-03', 'R3 invalid arguments', 'J §4: one step_transition call with ' + BAD_ARGS.map(([l]) => l).join(' / ') + ' is invalid-output: nothing applied, the step handed off {unsure, "invalid-output"}', async (tb) => {
  await assertInvalid(tb, BAD_ARGS, (make, ids) => reply(make(ids)))
})
row(world, 'TBJ-EP-04', 'model failures', 'J §4: an error finish is model-failed, a rate-limit failure (RATE_LIMIT, 429) rate-limited, each one request handed off {unsure, word}; a report over the 32768-byte input budget starts no stream and is handed off {unsure, "input-budget"}; a ~20 KB report fits (one request carrying it whole)', async (tb) => {
  const ERROR = (failure) => ({ script: [], finish: { kind: 'error', failure: { message: X.prose, ...failure } } })
  await inputs([
    ['an error finish', ERROR({ code: X.failCode }), F.modelFailed],
    ['a rate limit', ERROR(X.rateLimit), F.rateLimited],
  ], async (label, answer, word) => {
    const f = await ready(tb, label)
    await judgeOnce(tb, f, answer)
    assertHandoff(await handedOff(tb, f.id, 'A'), 'A', V.unsure, word)
  })
  const over = await ready(tb, 'over budget')
  assert.deepEqual(await returnWith(tb, over.s, [reply(unsure())], { text: X.reportOf(JUDGE.inputBudgetBytes + 1) }), [], 'no stream over the budget')
  assertHandoff(await handedOff(tb, over.id, 'A'), 'A', V.unsure, F.inputBudget)
  await tb.call('judgeReset') // the reply no stream took
  const fits = await ready(tb, 'fits')
  const report = X.reportOf(JUDGE.fittingReportBytes)
  const note = X.note('fits')
  const { call } = await judgeOnce(tb, fits, reply(verdictOf(V.unsure, note)), { text: report })
  assert.equal(requestOf(call)?.report, report, 'the whole report')
  assertHandoff(await handedOff(tb, fits.id, 'A'), 'A', V.unsure, note)
})
const utf8 = (s) => Buffer.byteLength(s, 'utf8')
row(world, 'TBJ-BVA-01', 'input budget', 'J §4: the input is the UTF-8 bytes of the system text, the user JSON text and the JSON of the tools array: on one handed-off step returning again, a report making it exactly 32768 bytes is sent (one request), one byte more starts no stream and is handed off {unsure, "input-budget"}', async (tb) => {
  const f = await ready(tb, 'budget')
  const base = X.reportOf(100)
  const { call } = await judgeOnce(tb, f, reply(unsure()), { text: base })
  const room = JUDGE.inputBudgetBytes - (utf8(call.system) + utf8(call.user) + utf8(JSON.stringify(call.tools)))
  assert.ok(room > 0, 'precondition: the probe fits: ' + room)
  // The same step returns again: only the report changes, and each added ASCII character adds one byte to the user JSON.
  await inputs([['exactly at the budget', 0, 1], ['one byte over', 1, 0]], async (label, extra, requests) => {
    const calls = await returnWith(tb, f.s, [reply(unsure())], { text: base + 'r'.repeat(room + extra) })
    assert.equal(calls.length, requests, json(calls.map((c) => utf8(c.system) + utf8(c.user) + utf8(JSON.stringify(c.tools)))))
  })
  const t = await tb.taskWhen(f.id, (x) => judgeLines(x)[0] === JUDGE.line(V.unsure, f.stepId, F.inputBudget), 'the over-budget handoff line (activity is newest first)')
  assert.deepEqual([stepsOf(t).A.handoff?.verdict, stepsOf(t).A.handoff?.note], [V.unsure, F.inputBudget])
})

// ---------------------------------------------------------------- apply (J §5)
row(world, 'TBJ-ST-01', 'done applied', 'J §5 done on a step without owner review, exactly as Fishball\'s done: the step done, its session stopped then released (binding ended closed), the next stage\'s steps in_progress with no session (v4), no handoff, one line "step-judge done"; the next stop wakes the new unstaffed steps and not the judged one (the last stage: TBJ-DT-05)', async (tb) => {
  const f = await ready(tb, 'done', [[stepOf('A', { autoJudge: X.autoJudge('done') })], ['B', 'C']])
  const note = X.note('done')
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')
  await judgeOnce(tb, f, reply(verdictOf(V.done, note)))
  const t = await tb.taskWhen(f.id, (x) => stepsOf(x).A.status === status.done, 'A done')
  assertStatuses(t, { A: status.done, B: status.inProgress, C: status.inProgress })
  assert.deepEqual([t.status, t.sessions, stepsOf(t).A.handoff ?? null, judgeLines(t)], [STATUS.inProgress, [], null, [JUDGE.line(V.done, f.stepId, note)]], json(t))
  assertStopThenRelease(await sessionOps(tb, from, f.s), f.s)
  assert.equal((await tb.endedBinding(f.bindingId)).endReason, CLOSE_END.closed)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(f.id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  for (const n of ['B', 'C']) assertStepEntry(wakes[0], t, n)
  assertNotNamed(wakes[0], t, 'A')
})
row(world, 'TBJ-DT-03', 'R3 P2b apply table', 'J §5 (R3: the redo names a request key; P2b: a handed-off redo keeps its real target): done of an owner-review step → handoff {done} (the step in_progress, no session stopped; a later status change removes the handoff); redo with no current step in review → applied as taskboard_step redo {redoStepId, note}: an earlier step (v4: in_progress with no session, run 2, the note, the current steps pending and their sessions stopped then released, the task in_progress; its wake entry carries " · run 2 · auto-judge … · redo note …") or the judged step itself (in_progress, run 2, the note); redo while a sibling is awaiting_review → handoff {redo, redoStepId: the real earlier step}, nothing rewound', async (tb) => {
  // done on an owner-review step
  await setModel(tb, MODEL)
  const rid = await taskWith(tb, 'review done', [[{ ...reviewStep('R'), autoJudge: X.autoJudge('review') }], ['Z']])
  const r = await staff(tb, rid, 'R')
  await tb.quiet()
  let from = await tb.call('coreBridgeCount')
  const doneNote = X.note('review done')
  await judgeOnce(tb, { id: rid, s: r.s }, reply(verdictOf(V.done, doneNote)))
  assertHandoff(await handedOff(tb, rid, 'R'), 'R', V.done, doneNote)
  assert.deepEqual(await sessionOps(tb, from), [], 'nothing stopped')
  await stepOk(tb, rid, 'R', step.done, STEP_REVIEW)
  const filed = await tb.task(rid)
  assert.deepEqual([stepsOf(filed).R.status, stepsOf(filed).R.handoff ?? null], [status.awaitingReview, null], 'a status change removes the handoff: ' + json(stepsOf(filed).R))
  // redo of an earlier step
  const e = await ready(tb, 'redo earlier', stagedSpec('redo earlier'), ['Prep'])
  const sib = await staff(tb, e.id, 'B')
  const before = await tb.task(e.id)
  await tb.quiet()
  from = await tb.call('coreBridgeCount')
  const redoNote = X.note('redo earlier')
  await judgeOnce(tb, e, reply(verdictOf(V.redo, redoNote, keyOf('Prep'))))
  const rewound = await tb.taskWhen(e.id, (x) => x.procedure.stage === 0 && stepsOf(x).Prep.status === status.inProgress, 'rewound to Prep')
  assertStatuses(rewound, { Prep: status.inProgress, A: status.pending, B: status.pending, Z: status.pending })
  const prep = stepsOf(rewound).Prep
  assert.deepEqual([rewound.status, rewound.procedure.stage, prep.id, prep.run, prep.note, stepsOf(rewound).A.handoff ?? null, judgeLines(rewound)],
    [STATUS.inProgress, 0, stepIdOf(before, 'Prep'), 2, redoNote, null, [JUDGE.line(V.redo, e.stepId, redoNote)]], json(rewound.procedure))
  for (const s of [e.s, sib.s]) assertStopThenRelease(await sessionOps(tb, from, s), s)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [wake, ...moreWakes] = await tb.wakesOf(e.id, mark)
  assert.ok(wake && moreWakes.length === 0, 'one wake')
  assertStepEntry(wake, rewound, 'Prep')
  assert.ok(wake.text.includes(JUDGE.suffix({ run: 2, autoJudge: prep.autoJudge, note: redoNote })), 'the step line\'s suffixes: ' + wake.text)
  // redo of the judged step itself
  const self = await ready(tb, 'redo self')
  from = await tb.call('coreBridgeCount')
  const selfNote = X.note('redo self')
  await judgeOnce(tb, self, reply(verdictOf(V.redo, selfNote, keyOf('A'))))
  const again = await tb.taskWhen(self.id, (x) => stepsOf(x).A.run === 2, 'A reopened (run 2)')
  assert.deepEqual([stepsOf(again).A.status, stepsOf(again).A.sessions, stepsOf(again).A.id, stepsOf(again).A.run, stepsOf(again).A.note, stepsOf(again).A.handoff ?? null], [status.inProgress, [], self.stepId, 2, selfNote, null])
  assertStopThenRelease(await sessionOps(tb, from, self.s), self.s)
  // redo while a sibling awaits the owner's review
  const held = await ready(tb, 'redo held', stagedSpec('redo held', reviewStep('B')), ['Prep'])
  await inReview(tb, held.id, 'B')
  const heldNote = X.note('redo held')
  await judgeOnce(tb, held, reply(verdictOf(V.redo, heldNote, keyOf('Prep'))))
  const kept = await handedOff(tb, held.id, 'A')
  assertStatuses(kept, { Prep: status.done, A: status.inProgress, B: status.awaitingReview, Z: status.pending }, 'nothing rewound')
  assertHandoff(kept, 'A', V.redo, heldNote, stepIdOf(kept, 'Prep'))
})
/** [label, act(tb, f) during the held request, skip word or null (applied)]. */
const FENCES = Object.freeze([
  ['Fishball skips the step', (tb, f) => stepOk(tb, f.id, 'A', step.skip), SKIP.stale, status.skipped],
  ['the binding is detached', (tb, f) => tb.ok(TOOL.detach, { taskId: f.id, bindingId: f.bindingId }), SKIP.stale, status.inProgress],
  // R4 (the lead's clarification, 2026-12-07): a re-check inside the close queue that fails is 'stale'.
  ['R4 current work is refused at apply', (tb) => tb.call('coreCurrentWork', { value: false }), SKIP.stale, status.inProgress],
  ['an unrelated task is added', (tb) => tb.addOne(FIXTURE.title('unrelated')), null, status.done],
])
row(world, 'TBJ-DT-04', 'R4 fences', 'J §5: a done verdict whose request is in flight while ' + FENCES.map(([l, , w]) => l + (w ? ' → ' + w : ' → applied')).join(', ') + ': a fenced one writes nothing to the step (no handoff) and one skip line with the word', async (tb) => {
  await inputs(FENCES, async (label, act, word, after) => {
    const f = await ready(tb, label, [[stepOf('A', { autoJudge: X.autoJudge(label) })], ['Z']])
    await tb.call('judgeAnswers', { answers: [reply(verdictOf(V.done, X.note(label)), { hold: true })] })
    const returned = sessionReturn(tb, f.s)
    assert.ok(await until(async () => (await tb.call('judgeHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the request is in flight')
    // The fake core's current-work answer is reset per case only, so each input restores it.
    try { await act(tb, f) } finally { await tb.call('judgeRelease'); await returned; await tb.call('coreCurrentWork', { value: true }) }
    await tb.quiet()
    const t = await tb.task(f.id)
    assert.deepEqual([stepsOf(t).A.status, stepsOf(t).A.handoff ?? null], [after, null], json(stepsOf(t).A))
    if (word === null) { assert.deepEqual(skipLines(t), []); return }
    assert.equal(skipLines(t).length, 1, json(t.activity))
    assert.ok(skipLines(t)[0].includes(word), 'the word ' + word + ': ' + json(skipLines(t)))
  })
})

/** [label, spec, steps done first, the judged step, verdict, the redo's target (a name) or undefined, a wake check]. */
const NEVER = Object.freeze([
  ['a single-stage single step, done', [[stepOf('A', { autoJudge: X.autoJudge('single') })]], [], 'A', V.done],
  ['a last-stage step, done', [['Prep'], [stepOf('A', { autoJudge: X.autoJudge('last done') })]], ['Prep'], 'A', V.done],
  ['a last-stage step, redo of the earlier step', [['Prep'], [stepOf('A', { autoJudge: X.autoJudge('last redo') })]], ['Prep'], 'A', V.redo, 'Prep', true],
  ['an owner-review step, redo of itself', [[{ ...reviewStep('R'), autoJudge: X.autoJudge('review redo') }], ['Z']], [], 'R', V.redo, 'R'],
])
row(world, 'TBJ-DT-05', 'R2 P2b never auto-transitioned', 'R2: an owner-review step and any step of the last stage are never transitioned by the model: ' + NEVER.map(([l]) => l).join(' / ') + ' → handoff {verdict, note, at[, redoStepId: the real target (P2b)]}, nothing applied or stopped, the procedure not complete; Fishball is woken with " · step judge: redo \"<note>\" (redo <real step id>)" on the step line', async (tb) => {
  await inputs(NEVER, async (label, spec, done, name, verdict, target, wake) => {
    await setModel(tb, MODEL)
    const f = await judgedStep(tb, label, spec, { name, done })
    const before = await tb.task(f.id)
    await tb.quiet()
    const from = await tb.call('coreBridgeCount')
    const note = X.note(label)
    await judgeOnce(tb, f, reply(verdictOf(verdict, note, target === undefined ? undefined : keyOf(target))))
    const t = await handedOff(tb, f.id, name)
    assertHandoff(t, name, verdict, note, target === undefined ? undefined : stepIdOf(t, target))
    assert.deepEqual([Object.fromEntries(Object.entries(stepsOf(t)).map(([n, s]) => [n, s.status])), t.procedure.complete, await sessionOps(tb, from)],
      [Object.fromEntries(Object.entries(stepsOf(before)).map(([n, s]) => [n, s.status])), false, []], 'nothing applied: ' + json(t.procedure))
    if (!wake) return
    await tb.quiet()
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    const wakes = await tb.wakesOf(f.id, mark)
    assert.equal(wakes.length, 1, 'Fishball is woken: ' + json(wakes.map((n) => n.text)))
    assertStepEntry(wakes[0], await tb.task(f.id), name, [f.s])
    assert.ok(wakes[0].text.includes(' · step judge: redo ' + JSON.stringify(note) + ' (redo ' + stepIdOf(t, target) + ')'), wakes[0].text)
  })
})
/** Holds the next request (or, with \`check\`, the current-work check) of A's return; answers the return's promise. */
async function heldReturn(tb, f, { check = false, answer, trace } = {}) {
  if (check) await tb.call('coreCurrentWorkHold', { value: true })
  else await tb.call('judgeAnswers', { answers: [{ ...answer, hold: true }] })
  trace?.at('return sent')
  const returned = sessionReturn(tb, f.s).then((r) => { trace?.at('return observed'); return r })
  const held = () => tb.call(check ? 'coreCurrentWorkHeld' : 'judgeHeld')
  assert.ok(await until(async () => (await held()) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the ' + (check ? 'current-work check' : 'request') + ' is in flight')
  trace?.at((check ? 'check' : 'request') + ' held')
  return { returned }
}
row(world, 'TBJ-DT-06', 'R3 model turned off', 'R3: the owner turning the Auto-update model off while the judge waits for the current-turn check → no model request; while the model call runs → its done is not applied, no handoff is stored, one skip line "off"', async (tb) => {
  const waiting = await ready(tb, 'off at the check')
  const from = await tb.call('judgeCallCount')
  const { returned } = await heldReturn(tb, waiting, { check: true })
  await setModel(tb, null)
  await tb.call('coreCurrentWorkHold', { value: false })
  await returned
  assert.deepEqual(await settledCalls(tb, from), [], 'no request once the model is off')
  assert.equal(stepsOf(await tb.task(waiting.id)).A.handoff ?? null, null)
  const calling = await ready(tb, 'off during the call')
  const trace = timeline()
  const { returned: running } = await heldReturn(tb, calling, { answer: reply(verdictOf(V.done, X.note('off'))), trace })
  const r = await setModel(tb, null)
  trace.at('settings updaterModel null answered ' + r.status)
  await tb.call('judgeRelease')
  trace.at('request released (done)')
  await running
  await tb.quiet()
  trace.at('quiet')
  const t = await tb.task(calling.id)
  assert.deepEqual([stepsOf(t).A.status, stepsOf(t).A.handoff ?? null], [status.inProgress, null], trace + '; A ' + json(stepsOf(t).A) + '; activity ' + json(t.activity))
  assert.ok(skipLines(t).length === 1 && skipLines(t)[0].includes(SKIP.off), 'one skip line "off": ' + json(t.activity))
})
row(world, 'TBJ-DT-07', 'R4 serialized with closes', 'R4 (a) the owner\'s Drop is closing the task (its session_stop held) when the judge decides done: after both settle the task is dropped, the step not done, a skip line "stale"; (b) a handoff does not raise task.version: Drop with the version read before it succeeds', async (tb) => {
  const f = await ready(tb, 'drop races done')
  const trace = timeline()
  const { returned } = await heldReturn(tb, f, { answer: reply(verdictOf(V.done, X.note('race'))), trace })
  await tb.call('coreSessionOps', { sessionId: f.s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  trace.at('Drop sent (session_stop to be held)')
  const dropping = drop(tb, await ownerBodyOf(tb, f.id)).then((r) => { trace.at('Drop answered ' + r.status); return r })
  try {
    assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the Drop\'s close is in progress: ' + trace)
    trace.at('session_stop held')
    await tb.call('judgeRelease')
    trace.at('request released (done)')
    // The judge's apply waits in the close queue behind the held stop; give it the harness quiet period to get there.
    await tb.quiet()
    trace.at('quiet')
  } finally { await tb.call('coreSessionOpsRelease'); trace.at('session_stop released') }
  assert.equal((await dropping).status, ROUTE.status.ok, 'the Drop')
  await returned
  await tb.quiet()
  const t = await tb.task(f.id)
  assert.ok(t.status === STATUS.dropped && stepsOf(t).A.status !== status.done, 'dropped, A not done: ' + trace + '; ' + json([t.status, stepsOf(t).A]))
  assert.ok(skipLines(t).some((l) => l.includes(SKIP.stale)), 'skip "stale": ' + trace + '; activity ' + json(t.activity))
  const g = await ready(tb, 'handoff version')
  const version = (await tb.task(g.id)).version
  await judgeOnce(tb, g, reply(unsure()))
  assert.equal((await handedOff(tb, g.id, 'A')).version, version, 'the handoff keeps the version')
  assert.equal((await drop(tb, { taskId: g.id, expectedVersion: version })).status, ROUTE.status.ok, 'Drop with the version read before the handoff')
})

// ---------------------------------------------------------------- wakes (J §6) and the return itself
row(world, 'TBJ-BVA-02', 'R5 deadline and wake hold', '(updated, wake-unified: the stop\'s turn ends just before the request) J §4, §6, R5 (the fake core answers an aborted check false, as core does): a request that never answers holds the step\'s wake (a settled stop during it wakes nothing for the task) and is handed off {unsure, "timeout"} within the ≈30 s deadline; the next stop wakes Fishball with the step\'s entry ending " · auto-judge … · step judge: unsure \\"timeout\\""; no wake for the task came before the handoff', async (tb) => {
  const f = await ready(tb, 'deadline')
  await tb.quiet()
  const mark = await tb.noticeMark()
  // Wake-unified: the settled stop's turn ends first, so its evaluation (the idle gap after that end) falls inside the
  // judge's hold, which starts after it.
  await tb.turnNow()
  await tb.call('judgeAnswers', { answers: [reply(unsure(), { hold: true })] })
  const returned = sessionReturn(tb, f.s)
  try {
    assert.ok(await until(async () => (await tb.call('judgeHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the request is in flight')
    await tb.stopDue()
    assert.deepEqual(await tb.wakesOf(f.id, mark), [], 'the wake is held while the judge runs')
    const t = await handedOff(tb, f.id, 'A', JUDGE.deadlineMs + WAIT.untilMs)
    assertHandoff(t, 'A', V.unsure, F.timeout)
    await tb.ownerTurn()
    const wakes = await tb.wakesOf(f.id, mark)
    assert.ok(wakes.length >= 1, 'woken after the handoff')
    for (const n of wakes) assert.ok(n.at >= stepsOf(t).A.handoff.at, 'no wake before the handoff: ' + json(wakes.map((w) => w.at)))
    assertStepEntry(wakes.at(-1), t, 'A', [f.s])
    assert.ok(wakes.at(-1).text.includes(JUDGE.suffix({ autoJudge: stepsOf(t).A.autoJudge, handoff: { verdict: V.unsure, note: F.timeout } })), wakes.at(-1).text)
  } finally { await tb.call('judgeRelease'); await returned }
})
row(world, 'TBJ-ST-02', 'the return itself', 'J §0: a judged return still records the report as the binding\'s lastReport and a held (wake false) notice carrying it; the task note is unchanged and nothing is sent as a patch', async (tb) => {
  const f = await ready(tb, 'return kept')
  const before = (await tb.task(f.id)).note
  const report = FIXTURE.reportText('kept')
  const mark = await tb.noticeMark()
  const { call } = await judgeOnce(tb, f, reply(unsure()), { text: report })
  const t = await tb.taskWhen(f.id, (x) => sessionOf(x, f.s)?.lastReport?.text === report, 'the binding\'s lastReport')
  assert.ok((await tb.notices(mark)).some((n) => n.wake === false && String(n.text).includes(report)), 'a held notice carries the report')
  assert.equal(t.note, before, 'no note change')
  assert.ok(!Object.hasOwn(requestOf(call), 'patch') && !call.system.includes('"patch"'), 'no patch request')
})
row(world, 'TBJ-ST-03', 'R6 re-offered return', '(updated, wake-unified: the stop\'s turn ends just before the hold; the next stop waits the idle gap) R6: a return re-offered to the interceptor only (after a restart no observer runs) holds the in_progress idle step\'s wake for at most the 30 s deadline, and a settled stop during the hold wakes Fishball for it by itself when the hold ends; re-offering a return already recorded holds nothing (the next stop wakes at once)', async (tb) => {
  const f = await ready(tb, 're-offered')
  await tb.quiet()
  const mark = await tb.noticeMark()
  // Wake-unified: the stop's turn ends first; its evaluation an idle gap later falls inside the hold that starts after it.
  await tb.turnNow()
  const at = Date.now()
  await sessionReturn(tb, f.s, { observe: false })
  let wakes = []
  await until(async () => { wakes = await tb.wakesOf(f.id, mark); return wakes.length > 0 }, JUDGE.deadlineMs + WAIT.untilMs, WAIT.pollMs)
  assert.ok(wakes.length > 0, 'woken with no other trigger')
  assert.ok(wakes[0].at - at <= JUDGE.deadlineMs + WAIT.gapMarginMs, 'held at most the deadline: ' + (wakes[0].at - at) + ' ms')
  assertStepEntry(wakes[0], await tb.task(f.id), 'A', [f.s])
  const g = await ready(tb, 're-offered recorded')
  const event = { ...eventIds(), text: FIXTURE.reportText('recorded') }
  await judgeOnce(tb, g, reply(unsure()), event)
  await handedOff(tb, g.id, 'A')
  await tb.quiet()
  const later = await tb.noticeMark()
  await sessionReturn(tb, g.s, { ...event, observe: false })
  await tb.ownerTurn()
  assert.ok((await tb.wakesOf(g.id, later)).length > 0, 'a recorded return re-offered holds nothing')
})
row(world, 'TBJ-ST-04', 'P2a hold scope', '(updated, wake-unified: each stop\'s turn ends just before the holds) P2a: while A is judged, its due parallel sibling B (in_progress, idle) still wakes Fishball at a settled stop (A not named); of two consecutive returns of A, the first round finishing late does not let Fishball wake for A during the second round\'s model call', async (tb) => {
  await setModel(tb, MODEL)
  const id = await taskWith(tb, 'hold scope', [[stepOf('A', { autoJudge: X.autoJudge('scope') }), 'B'], ['Z']])
  const a = await staff(tb, id, 'A')
  const b = await staff(tb, id, 'B')
  await tb.quiet()
  let mark = await tb.noticeMark()
  const trace = timeline()
  // Wake-unified: the settled stop's turn ends first; its evaluation an idle gap later falls inside A's judge hold.
  await tb.turnNow()
  trace.at('settled stop (owner turn) ended')
  const { returned } = await heldReturn(tb, { id, s: a.s }, { answer: reply(unsure()), trace })
  try {
    const t = await tb.task(id)
    await tb.stopDue()
    trace.at('the stop evaluated; requests still held: ' + (await tb.call('judgeHeld')))
    const wakes = await tb.wakesOf(id, mark)
    const why = trace + '; wakes at ' + json(wakes.map((n) => n.at)) + '; activity ' + json((await tb.task(id)).activity)
    assert.ok(wakes.length > 0, 'the sibling still wakes Fishball: ' + why)
    assertStepEntry(wakes[0], t, 'B', [b.s])
    assert.deepEqual(entriesOfStep(wakes[0], stepIdOf(t, 'A')), [], 'A is not named: ' + why)
  } finally { await tb.call('judgeRelease'); await returned }
  const f = await ready(tb, 'two rounds')
  await tb.quiet()
  mark = await tb.noticeMark()
  await tb.turnNow()
  await tb.call('judgeAnswers', { answers: [reply(unsure(), { hold: true }), reply(unsure(), { hold: true })] })
  const first = sessionReturn(tb, f.s)
  assert.ok(await until(async () => (await tb.call('judgeHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: round 1 in flight')
  const second = sessionReturn(tb, f.s)
  try {
    assert.ok(await until(async () => (await tb.call('judgeHeld')) > 1, WAIT.untilMs, WAIT.pollMs), 'precondition: round 2 in flight')
    await tb.call('judgeRelease', { count: 1 })
    await first
    await tb.stopDue()
    assert.deepEqual(await tb.wakesOf(f.id, mark), [], 'round 2 still holds A\'s wake')
  } finally { await tb.call('judgeRelease'); await first; await second }
})
