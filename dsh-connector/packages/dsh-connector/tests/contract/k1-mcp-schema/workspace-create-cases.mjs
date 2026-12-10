/**
 * Requirements-first DSH-WORKSPACE-CREATE contract rows (oracles: workspace-create-constants.mjs):
 * K1's definition of workspace_create read through the public mcp-schema exports and checked with
 * each SDK's own validator.
 * EP: the new name vs its neighbours; string path vs other JSON types; extra arguments.
 * BVA: the tool's position (exactly between workspaces_list and models_list); zero vs one vs two
 * arguments; created true / false.
 * DT: success branch vs refusal branch of the oneOf output.
 */
import assert from 'node:assert/strict'
import { caseTest, declarationText } from './cases.mjs'
import { assertSchemaMatrix } from './schema-matrix.mjs'
import { WORKSPACE_CREATE as WC, WORKSPACE_CREATE_FIXTURE as F } from './workspace-create-constants.mjs'
import { validatorFor } from './schema-module.mjs'

export function registerWorkspaceCreateContractCases(sdk) {
  caseTest(sdk, 'WSCREATE-EP-01', 'names', `TOOL.${WC.key} is ${WC.name}; TOOL_NAMES / TOOLS list it between ${WC.after} and ${WC.before}`, (mod) => {
    assert.equal(mod.TOOL[WC.key], WC.name)
    assert.deepEqual([...mod.TOOL_NAMES], [...WC.all])
    assert.deepEqual(mod.TOOLS.map((t) => t.name), [...WC.all])
    const at = mod.TOOL_NAMES.indexOf(WC.after)
    assert.deepEqual(mod.TOOL_NAMES.slice(at, at + 3), [WC.after, WC.name, WC.before])
  })
  caseTest(sdk, 'WSCREATE-EP-01', 'declarations', 'the public TOOL declaration names workspace_create', () => {
    const [, text] = declarationText()
    const declaration = text.match(/export declare const TOOL:\s*\{([^}]+)\}/)?.[1] ?? ''
    assert.ok(declaration.includes(`${WC.key}: ${JSON.stringify(WC.name)}`), declaration)
  })
  caseTest(sdk, 'WSCREATE-BVA-01', 'input', 'the input is the closed object {path: string}, path required: only a lone string path is admitted', async (mod) => {
    const def = mod.toolDefinition(WC.name)
    assert.ok(def, 'no definition for ' + WC.name)
    assert.equal(typeof def.description, 'string')
    assert.equal(def.inputSchema.type, 'object')
    assert.deepEqual(Object.keys(def.inputSchema.properties ?? {}), [WC.argument])
    assert.deepEqual([...(def.inputSchema.required ?? [])], [WC.argument])
    assert.equal(def.inputSchema.additionalProperties, false)
    assertSchemaMatrix((await validatorFor(sdk))(def.inputSchema), F.input)
  })
  caseTest(sdk, 'WSCREATE-DT-01', 'output', 'the output is a oneOf of the success shape and the refusal envelope', async (mod) => {
    const out = mod.toolDefinition(WC.name).outputSchema
    assert.ok(Array.isArray(out?.oneOf), 'not a oneOf root')
    assertSchemaMatrix((await validatorFor(sdk))(out), F.output)
  })
}
