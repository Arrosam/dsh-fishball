/**
 * HIGH-RISK-APPROVAL K1 rows (the user, 2026-11-21: a manager may approve high-risk requests; it
 * must give a reason; the record says what was approved at which risk and why), through the public
 * mcp-schema exports and each SDK's validator. EP over the settlement payload's optional fields, the
 * new refusal code, and what a connected agent reads in approval_answer / prompt_answer.
 */
import assert from 'node:assert/strict'
import { caseTest } from './cases.mjs'
import { validatorFor } from './schema-module.mjs'

const ID = 'K1-HR'
const SETTLEMENT = 'settlement'
const base = Object.freeze({ approvalId: 'apr_00000000000000000000000000000000', outcome: 'allowed', by: 'principal' })
/**
 * What the descriptions must tell a connected agent (the requirement's words, not the implementation's). H1 (the
 * user, 2026-11-30, final): the connector has no owner switch, so allow-needs-low-risk is gone from REFUSAL and from
 * every description; a grant still needs low risk.
 */
const TOLD = Object.freeze({ approval_answer: [/high/i, /reason/i, /grant/i, /grant-needs-low-risk/], prompt_answer: [/high/i, /reason/i] })
const REMOVED = Object.freeze({ refusal: 'allow-needs-low-risk', key: 'allowNeedsLowRisk', owner: /owner can switch|owner switched/i })

export function registerHighRiskContractCases(sdk) {
  caseTest(sdk, 'RV-C6-K1', 'permission payload', 'a permission offer may name the asking session\'s sandboxMode: declared, optional, a string (the formal review of 2026-12-22, #12)', (mod) => {
    const schema = mod.payloadSchemaOf('permission')
    assert.equal(schema.properties.sandboxMode?.type, 'string')
    assert.equal(schema.required.includes('sandboxMode'), false)
  })
  caseTest(sdk, ID, 'refusal', 'REFUSAL.grantNeedsLowRisk is grant-needs-low-risk; REFUSAL has no allowNeedsLowRisk / allow-needs-low-risk (H1, 2026-11-30)', (mod) => {
    assert.equal(mod.REFUSAL.grantNeedsLowRisk, 'grant-needs-low-risk')
    assert.equal(Object.hasOwn(mod.REFUSAL, REMOVED.key), false)
    assert.equal(Object.values(mod.REFUSAL).includes(REMOVED.refusal), false)
  })
  for (const [label, payload, admitted] of [
    ['risk high and a reason', { ...base, risk: 'high', reason: 'deploy needed' }, true],
    ['risk low and a reason', { ...base, risk: 'low', reason: 'read only' }, true],
    ['a reason only (a reject with no risk)', { ...base, outcome: 'rejected', reason: 'no' }, true],
    ['neither (a user settlement)', { ...base, by: 'user' }, true],
    ['a delegate\'s settlement (removed 2026-12-22)', { ...base, by: 'delegate' }, false],
    ['a delegate field (removed 2026-12-22)', { ...base, delegate: { name: 'x', toolName: 'bash', reason: 'x' } }, false],
    ['an unknown risk', { ...base, risk: 'medium', reason: 'x' }, false],
    ['a non-string reason', { ...base, risk: 'high', reason: 1 }, false],
  ]) {
    caseTest(sdk, ID, `settlement (${label})`, `the settlement payload schema ${admitted ? 'admits' : 'refuses'} it`, async (mod) => {
      assert.equal((await validatorFor(sdk))(mod.payloadSchemaOf(SETTLEMENT))(payload), admitted, JSON.stringify(payload))
    })
  }
  for (const [tool, words] of Object.entries(TOLD)) {
    caseTest(sdk, ID, `${tool} description`, 'tells a connected agent that a high-risk allow is accepted and needs a reason; names no owner switch and no allow-needs-low-risk', (mod) => {
      const definition = mod.toolDefinition(tool)
      for (const word of words) assert.match(definition.description, word)
      // H1: no owner switch to mention, and no refusal that no longer exists.
      assert.doesNotMatch(definition.description, new RegExp(REMOVED.refusal))
      assert.doesNotMatch(definition.description, REMOVED.owner)
      const risk = tool === 'approval_answer' ? definition.inputSchema.properties.answer.properties.risk : definition.inputSchema.properties.risk
      assert.deepEqual([...risk.enum].sort(), ['high', 'low'])
      assert.match(risk.description, /high/i)
    })
  }
}
