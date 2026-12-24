/**
 * Approval cards, server side, SPEC A1 / A2: the frozen vocabulary ASSESSMENT and where `assessment` is declared
 * (a permission descriptor, so its event and `approvals_list` row, and a `prompts_list` row), through the public
 * mcp-schema exports and each SDK's validator. EP over the assessment's shapes.
 */
import assert from 'node:assert/strict'
import { caseTest } from './cases.mjs'
import { validatorFor } from './schema-module.mjs'

const ID = 'K1-ASSESS'
const VOCABULARY = Object.freeze({
  risk: ['low', 'high', 'unknown'],
  label: ['full-access', 'recursive-delete', 'delete', 'overwrite', 'publish', 'upload', 'system', 'credential', 'unknown'],
  mark: ['danger', 'masked'],
  blocked: ['incomplete', 'hidden'],
})
const HEX = '0'.repeat(32)
const LOW = Object.freeze({ risk: 'low', labels: [], fields: [] })
/** [part, assessment, admitted]. */
const ASSESSMENTS = Object.freeze([
  ['low, the required members only', LOW, true],
  ['high, every member and every part', {
    risk: 'high', labels: ['recursive-delete', 'credential', 'unknown'], mode: 'workspace-write', requestedMode: 'danger-full-access', workdir: '/work/project', blocked: 'hidden',
    fields: [{ name: 'command', parts: [{ text: 'tool ' }, { text: 'rm -rf x', mark: 'danger' }, { mark: 'masked' }] }, { name: 'empty', parts: [] }, { name: 'note', parts: [{ text: 'x' }], extra: true }],
  }, true],
  ['unknown, incomplete', { risk: 'unknown', labels: ['unknown'], fields: [], blocked: 'incomplete' }, true],
  ['a risk nobody defined', { ...LOW, risk: 'medium' }, false],
  ['no object', 'low', false],
])
const TOLD = Object.freeze({
  descriptor: Object.freeze({
    approvalId: 'apr_' + HEX, offerId: `apr_${HEX}.r1`, kind: 'approval', prompt: 'p', choices: ['allow', 'grant', 'reject'], title: 't', at: 1, toolName: 'bash', callId: null,
    reason: 'r', quotes: [], arguments: '{}', argumentsStatus: 'complete',
  }),
  prompt: Object.freeze({ promptId: 'prm_' + HEX, sessionId: 's', title: 't', toolName: 'bash', argumentsStatus: 'complete', since: 1, managed: true }),
})
/** Each place an assessment travels: the schema and one value of it around the assessment. */
const PLACES = Object.freeze({
  'the permission event': (mod, assessment) => [mod.payloadSchemaOf('permission'), { ...TOLD.descriptor, assessment }],
  approvals_list: (mod, assessment) => [mod.toolDefinition('approvals_list').outputSchema, { ok: true, approvals: [{ ...TOLD.descriptor, assessment }] }],
  prompts_list: (mod, assessment) => [mod.toolDefinition('prompts_list').outputSchema, { ok: true, prompts: [{ ...TOLD.prompt, assessment }] }],
})

export function registerAssessmentContractCases(sdk) {
  for (const [group, words] of Object.entries(VOCABULARY)) {
    caseTest(sdk, ID, `ASSESSMENT.${group}`, words.join(', '), (mod) => {
      assert.deepEqual(Object.values(mod.ASSESSMENT?.[group] ?? {}).sort(), [...words].sort())
    })
  }
  for (const [place, valueOf] of Object.entries(PLACES)) for (const [part, assessment, admitted] of ASSESSMENTS) {
    caseTest(sdk, ID, `${place}: ${part}`, admitted ? 'the schema admits it' : 'the schema refuses it, and admits the same value with a sound assessment', async (mod) => {
      const validator = await validatorFor(sdk)
      const verdict = (value) => { const [schema, whole] = valueOf(mod, value); return validator(schema)(whole) }
      assert.equal(verdict(LOW), true, 'a sound assessment is not admitted')
      assert.equal(verdict(assessment), admitted)
    })
  }
}
