/**
 * Requirements-first CONN-TOOLS rows: withdraw only question_ask / question_answer_own.
 * EP: withdrawn vs retained tools, question vs plan-review descriptors, generic settlement answers.
 * BVA: zero / one / multiple answer items; missing required answer-item members.
 * DT: valid typed batches vs malformed nested fields. Schema checks deliberately do not impose
 * semantic/count limits that belong to the domain. Both SDK validators consume public K1 exports.
 */
import assert from 'node:assert/strict'
import { caseTest, declarationText } from './cases.mjs'
import { CONN_FIXTURE as F, CONN_TOOLS as C, NO_DIRECT_PERMISSION as ND } from './conn-tools-constants.mjs'
import { validatorFor } from './schema-module.mjs'

const sorted = (items) => [...items].sort()
const answerArgs = (rest) => ({ sessionId: F.sessionId, questionId: F.questionId, offerId: F.offerId, ...rest })

export function registerConnToolsContractCases(sdk) {
  caseTest(sdk, 'CONN-TOOLS-EP-01', 'public names', 'exactly the current core tools are exported and withdrawn definitions are unavailable', (mod) => {
    assert.deepEqual(sorted(mod.TOOL_NAMES), sorted(C.retained))
    assert.deepEqual(sorted(mod.TOOLS.map((tool) => tool.name)), sorted(C.retained))
    assert.deepEqual(sorted(Object.values(mod.TOOL)), sorted(C.retained))
    for (const name of C.removed) assert.equal(mod.toolDefinition(name), undefined, name)
  })
  caseTest(sdk, 'CONN-TOOLS-EP-02', 'declarations', 'the public TOOL declaration no longer offers either withdrawn name', () => {
    const [, text] = declarationText()
    const declaration = text.match(/export declare const TOOL:\s*\{([^}]+)\}/)?.[1]
    assert.ok(declaration, 'missing public TOOL declaration')
    for (const name of C.removed) assert.equal(declaration.includes(JSON.stringify(name)), false, name)
    assert.ok(declaration.includes(JSON.stringify(C.answer)))
  })
  // Re-baselined by NO-DIRECT-TO-USER (the user, 2026-11-30): toUser and note are no longer declared, so the
  // closed input schema refuses them, alone or beside a valid answer part; the three answer parts stay valid.
  caseTest(sdk, 'CONN-TOOLS-DT-01', 'question_answer', 'ordinary answers and plan approval/feedback remain valid typed inputs; toUser and note are not declared and fail the schema', async (mod) => {
    const compile = await validatorFor(sdk)
    const tool = mod.toolDefinition(C.answer)
    assert.ok(tool, 'question_answer was removed with the unsupported tools')
    const validate = compile(tool.inputSchema)
    for (const rest of [{ answers: F.answers }, { approve: true }, { approve: false, feedback: 'Revise the plan' }]) {
      assert.equal(validate(answerArgs(rest)), true, JSON.stringify(rest))
    }
    assert.deepEqual(C.noDirect.removed.filter((name) => Object.hasOwn(tool.inputSchema.properties ?? {}, name)), [], 'a removed argument is still declared')
    for (const rest of C.noDirect.invalid(F.answers)) {
      assert.equal(validate(answerArgs(rest)), false, JSON.stringify(rest))
    }
    const output = compile(tool.outputSchema)
    assert.equal(output({ ok: true, accepted: true }), true)
    assert.equal(output({ ok: false, code: 'bad-answer' }), true)
  })
  caseTest(sdk, 'CONN-TOOLS-BVA-01', 'answer batch shape', 'zero, one and multiple answer items remain schema-valid; missing or mistyped item fields remain invalid', async (mod) => {
    const compile = await validatorFor(sdk)
    const input = compile(mod.toolDefinition(C.answer).inputSchema)
    const settlement = compile(mod.payloadSchemaOf(C.settlement))
    for (const answers of [[], F.answers.slice(0, 1), F.answers]) {
      assert.equal(input(answerArgs({ answers })), true)
      assert.equal(settlement({ ...F.settlement, answers }), true)
    }
    for (const answers of [[{ selected: [] }], [{ id: 'choice' }], [{ id: 'choice', selected: 'Blue' }], [{ id: 'choice', selected: [false] }], [{ id: 'choice', selected: [], custom: false }], [{ id: 'choice', selected: [], extra: true }]]) {
      assert.equal(input(answerArgs({ answers })), false, JSON.stringify(answers))
      assert.equal(settlement({ ...F.settlement, answers }), false, JSON.stringify(answers))
    }
    assert.equal(settlement(F.settlement), true, 'generic settlements need not carry answers')
  })
  // C08 (DESIGN §41.1 Q2) and the card-answer cap removal: an ordinary question answer's custom text and a plan-review
  // card's feedback have no length cap; the old customChars/feedbackChars = 500 caps are removed from both the schema
  // and PAYLOAD_LIMITS/declarations, while decision reasons keep reasonChars 500.
  caseTest(sdk, 'C08-CONN-TOOLS-01', 'question_answer custom and feedback are unbounded', 'question_answer answers[].custom and feedback have no maxLength and admit 501 and 10,001 code points in the tool input (custom also in the settlement schema); PAYLOAD_LIMITS exposes neither customChars nor feedbackChars but keeps reasonChars 500, and index.d.ts declares neither customChars nor feedbackChars', async (mod) => {
    const compile = await validatorFor(sdk)
    const tool = mod.toolDefinition(C.answer)
    assert.ok(tool, 'question_answer is exported')
    const validate = compile(tool.inputSchema)
    const settlement = compile(mod.payloadSchemaOf(C.settlement))
    for (const n of [501, 10_001]) {
      const answers = [{ id: 'free', selected: [], custom: 'c'.repeat(n) }]
      assert.equal(validate(answerArgs({ answers })), true, 'question_answer custom length ' + n)
      assert.equal(settlement({ ...F.settlement, answers }), true, 'settlement custom length ' + n)
      assert.equal(validate(answerArgs({ feedback: 'f'.repeat(n) })), true, 'question_answer feedback length ' + n)
    }
    const custom = tool.inputSchema.properties?.answers?.items?.properties?.custom
    assert.ok(custom, 'answers[].custom is declared in question_answer')
    assert.equal(Object.hasOwn(custom, 'maxLength'), false, 'answers[].custom declares no maxLength')
    const feedback = tool.inputSchema.properties?.feedback
    assert.ok(feedback, 'feedback is declared in question_answer')
    assert.equal(Object.hasOwn(feedback, 'maxLength'), false, 'feedback declares no maxLength')
    assert.equal(Object.hasOwn(mod.PAYLOAD_LIMITS, 'customChars'), false, 'PAYLOAD_LIMITS no longer exposes customChars')
    assert.equal(Object.hasOwn(mod.PAYLOAD_LIMITS, 'feedbackChars'), false, 'PAYLOAD_LIMITS no longer exposes feedbackChars')
    assert.equal(mod.PAYLOAD_LIMITS.reasonChars, 500, 'decision reasons keep their 500 cap')
    const [, text] = declarationText()
    assert.equal(text.includes('customChars'), false, 'index.d.ts no longer declares customChars')
    assert.equal(text.includes('feedbackChars'), false, 'index.d.ts no longer declares feedbackChars')
  })
  // ---------------------------------------------------------------- NO-DIRECT-TO-USER part 2 (2026-11-30)
  const approvalArgs = (answer) => ({ sessionId: F.sessionId, approvalId: ND.descriptor.approvalId, offerId: ND.descriptor.offerId, answer })
  const decisionAnswer = (decision) => ({
    decision, risk: ND.risk, reason: ND.reason, ...(decision === ND.accepted[1] ? { grant: ND.grant } : {}),
  })
  caseTest(sdk, 'NODIRECT-K1-EP-01', 'approval_answer decisions', `approval_answer's input schema admits ${ND.accepted.join(', ')} and refuses ${ND.refused.join(', ')}; ANSWER_DECISIONS and APPROVAL_DECISION name no escalate`, async (mod) => {
    const compile = await validatorFor(sdk)
    const validate = compile(mod.toolDefinition(ND.tool).inputSchema)
    for (const decision of ND.accepted) assert.equal(validate(approvalArgs(decisionAnswer(decision))), true, decision)
    for (const decision of ND.refused) assert.equal(validate(approvalArgs(decisionAnswer(decision))), false, decision)
    assert.deepEqual(sorted(mod.ANSWER_DECISIONS), sorted(ND.accepted))
    assert.equal(Object.values(mod.APPROVAL_DECISION).includes(ND.refused[0]), false, 'APPROVAL_DECISION still names escalate')
    const [, text] = declarationText()
    assert.equal(/ANSWER_DECISIONS[^\n]*"escalate"/.test(text), false, 'index.d.ts still declares escalate in ANSWER_DECISIONS')
  })
  caseTest(sdk, 'NODIRECT-K1-EP-02', 'descriptor and notices', `a permission descriptor with choices [${ND.accepted.join(', ')}] is valid; the descriptor schema declares no ${ND.removedDescriptorField}; NOTICE.codes is exactly {questionCallEnded}`, async (mod) => {
    const compile = await validatorFor(sdk)
    const schema = mod.payloadSchemaOf(ND.permissionEvent)
    assert.equal(compile(schema)(ND.descriptor), true)
    assert.equal(Object.hasOwn(schema.properties ?? {}, ND.removedDescriptorField), false, 'the descriptor still declares ' + ND.removedDescriptorField)
    assert.deepEqual({ ...mod.NOTICE.codes }, ND.noticeCodes)
    assert.equal(Object.values(mod.NOTICE.codes).includes(ND.removedNoticeCode), false)
  })
  caseTest(sdk, 'CONN-TOOLS-DT-02', 'shared question shapes', 'question and plan-review event descriptors keep the shared question validator', async (mod) => {
    const compile = await validatorFor(sdk)
    for (const type of C.events) {
      const validate = compile(mod.payloadSchemaOf(type))
      for (const question of [F.question, F.plan]) assert.equal(validate({ ...F.descriptor, questions: [question] }), true, type)
      for (const question of [{ question: 'Missing id' }, { id: 'choice', question: false }, { ...F.question, options: [{ label: false }] }, { ...F.question, multiSelect: 'yes' }]) {
        assert.equal(validate({ ...F.descriptor, questions: [question] }), false, type + ': ' + JSON.stringify(question))
      }
    }
  })
}
