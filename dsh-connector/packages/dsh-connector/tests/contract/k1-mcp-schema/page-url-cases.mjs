/**
 * The single sidebar URL withdraws set_page_url (PLAN.md "Removed"; oracle REMOVED_PAGE_URL), read through the
 * public mcp-schema exports and its declaration. EP: every place a core tool is named.
 */
import assert from 'node:assert/strict'
import { caseTest, declarationText } from './cases.mjs'
import { REMOVED_PAGE_URL as P } from './constants.mjs'

export function registerPageUrlContractCases(sdk) {
  caseTest(sdk, 'PAGEURL-RM-01', 'K1', `${P.name} is gone: no TOOL.${P.key}, no TOOL_NAMES / TOOLS entry, no definition, not in the public declaration`, (mod) => {
    assert.equal(Object.hasOwn(mod.TOOL, P.key), false)
    assert.deepEqual([...mod.TOOL_NAMES, ...mod.TOOLS.map((t) => t.name)].filter((name) => name === P.name), [])
    assert.ok(!mod.toolDefinition(P.name), 'a definition of ' + P.name)
    assert.ok(!declarationText()[1].includes(P.name), 'the public declaration names ' + P.name)
  })
}
