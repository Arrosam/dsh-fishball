/**
 * RUNNING-SUBAGENTS K1 rows (oracles: running-subagents-constants.mjs, from the requirement, not
 * the implementation), through the public mcp-schema exports and each SDK's validator.
 * EP: the declaration (integer, required, kept fields, closed summary); admitted vs refused results.
 * BVA: no session / 0 / 1 / several running subagents; a fraction; the field absent.
 * DT: the success branch vs the refusal envelope (the refusal needs no summary).
 */
import assert from 'node:assert/strict'
import { caseTest } from './cases.mjs'
import { RUNNING_SUBAGENTS as R, RUNNING_SUBAGENTS_RESULTS as F } from './running-subagents-constants.mjs'
import { validatorFor } from './schema-module.mjs'

/** The session summary schema inside sessions_list's success branch. */
function summarySchema(mod) {
  const out = mod.toolDefinition(R.tool).outputSchema
  const success = (out.oneOf ?? [out]).find((branch) => branch.properties?.sessions)
  assert.ok(success, 'sessions_list has no success branch with sessions')
  return success.properties.sessions.items
}

export function registerRunningSubagentsContractCases(sdk) {
  caseTest(sdk, R.id.ep, 'declaration', `sessions_list's summary declares ${R.field} as a required integer beside the kept required fields, and stays closed`, (mod) => {
    const s = summarySchema(mod)
    assert.equal(s.properties?.[R.field]?.type, R.integerType, R.field + ' type')
    for (const key of [...R.kept, R.field]) assert.ok(s.required?.includes(key), key + ' is not required')
    assert.equal(s.additionalProperties, false, 'the summary is no longer closed')
  })
  for (const [label, value] of F.accepted) {
    caseTest(sdk, R.id.bva, `admits (${label})`, 'the sessions_list output schema admits the success', async (mod) => {
      assert.equal((await validatorFor(sdk))(mod.toolDefinition(R.tool).outputSchema)(value), true, JSON.stringify(value))
    })
  }
  for (const [label, value] of F.refused) {
    caseTest(sdk, R.id.bva, `refuses (${label})`, 'the sessions_list output schema refuses the result', async (mod) => {
      assert.equal((await validatorFor(sdk))(mod.toolDefinition(R.tool).outputSchema)(value), false, JSON.stringify(value))
    })
  }
  caseTest(sdk, R.id.dt, 'refusal', 'the refusal envelope needs no session summary', async (mod) => {
    assert.equal((await validatorFor(sdk))(mod.toolDefinition(R.tool).outputSchema)({ ok: false, code: mod.REFUSAL.featureOff }), true)
  })
}
