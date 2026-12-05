/**
 * set_page_url's K1 definition (oracles: page-url-constants.mjs), read through the public mcp-schema
 * exports and checked with each SDK's own validator.
 * EP: the name and its place after set_access_url; the input's url partitions (string, null, other types,
 * missing, an extra argument). DT: the output's success branch vs the refusal envelope.
 */
import assert from 'node:assert/strict'
import { caseTest, declarationText } from './cases.mjs'
import { assertSchemaMatrix } from './schema-matrix.mjs'
import { PAGE_URL_INPUT, PAGE_URL_OUTPUT, PAGE_URL_TOOL as P } from './page-url-constants.mjs'
import { validatorFor } from './schema-module.mjs'

export function registerPageUrlContractCases(sdk) {
  caseTest(sdk, 'PAGEURL-EP-01', 'names', `TOOL.${P.key} is ${P.name}; TOOL_NAMES / TOOLS list it right after ${P.after} (${P.all.length} core tools)`, (mod) => {
    assert.equal(mod.TOOL[P.key], P.name)
    assert.deepEqual([...mod.TOOL_NAMES], [...P.all])
    assert.deepEqual(mod.TOOLS.map((t) => t.name), [...P.all])
    assert.equal(mod.TOOL_NAMES[mod.TOOL_NAMES.indexOf(P.after) + 1], P.name)
    const [, text] = declarationText()
    const declaration = text.match(/export declare const TOOL:\s*\{([^}]+)\}/)?.[1] ?? ''
    assert.ok(declaration.includes(`${P.key}: ${JSON.stringify(P.name)}`), 'the public TOOL declaration does not name ' + P.name)
  })
  caseTest(sdk, 'PAGEURL-EP-02', 'input', 'the input is the closed {url: string | null}', async (mod) => {
    const def = mod.toolDefinition(P.name)
    assert.ok(def, 'no definition for ' + P.name)
    assert.equal(typeof def.description, 'string')
    assertSchemaMatrix((await validatorFor(sdk))(def.inputSchema), PAGE_URL_INPUT)
  })
  caseTest(sdk, 'PAGEURL-DT-01', 'output', 'the output admits exactly {ok: true} and the refusal envelope', async (mod) => {
    assertSchemaMatrix((await validatorFor(sdk))(mod.toolDefinition(P.name).outputSchema), PAGE_URL_OUTPUT)
    for (const code of P.refusals) assert.ok(Object.values(mod.REFUSAL).includes(code), 'REFUSAL has no ' + code)
  })
}
