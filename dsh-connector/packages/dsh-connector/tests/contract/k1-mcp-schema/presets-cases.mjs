/**
 * Requirements-first SESSION-PRESETS contract rows (oracles: presets-constants.mjs): K1's definition
 * of presets_list and session_start's new optional preset, read through the public mcp-schema
 * exports and checked with each SDK's own validator; the K3 declaration of dshConnectorSessions'
 * start args.
 * EP: the new name vs its neighbours; session_start with / without preset / preset of another type.
 * BVA: empty / one / several presets; optional name and description absent / present; zero
 * properties in the input vs one argument.
 * DT: success branch vs refusal branch of the oneOf output (each admits only its own shape).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, declarationText } from './cases.mjs'
import { PRESETS_FIXTURE as F, SESSION_PRESETS as P } from './presets-constants.mjs'
import { validatorFor } from './schema-module.mjs'
import { FOLDER as K3_FOLDER } from '../k3-host-services/constants.mjs'

export function registerPresetsContractCases(sdk) {
  caseTest(sdk, 'PRESETS-EP-01', 'names', `TOOL.${P.key} is ${P.name}; TOOL_NAMES / TOOLS list it right after ${P.after}`, (mod) => {
    assert.equal(mod.TOOL[P.key], P.name)
    assert.deepEqual([...mod.TOOL_NAMES], [...P.all])
    assert.deepEqual(mod.TOOLS.map((t) => t.name), [...P.all])
    const at = mod.TOOL_NAMES.indexOf(P.after)
    assert.equal(mod.TOOL_NAMES[at + 1], P.name)
  })
  caseTest(sdk, 'PRESETS-EP-01', 'declarations', 'the public TOOL declaration names presets_list', () => {
    const [, text] = declarationText()
    const declaration = text.match(/export declare const TOOL:\s*\{([^}]+)\}/)?.[1] ?? ''
    assert.ok(declaration.includes(`${P.key}: ${JSON.stringify(P.name)}`), declaration)
  })
  caseTest(sdk, 'PRESETS-BVA-01', 'input', 'the input is exactly the closed empty object: {} admitted, any argument refused', async (mod) => {
    const def = mod.toolDefinition(P.name)
    assert.ok(def, 'no definition for ' + P.name)
    assert.deepEqual(def.inputSchema, P.emptyInput)
    assert.equal(typeof def.description, 'string')
    const validate = (await validatorFor(sdk))(def.inputSchema)
    assert.equal(validate({}), true)
    for (const args of F.arguments) assert.equal(validate(args), false, JSON.stringify(args))
  })
  caseTest(sdk, 'PRESETS-DT-01', 'output', 'the output is a oneOf of the success shape and the refusal envelope (feature-off admitted)', async (mod) => {
    const out = mod.toolDefinition(P.name).outputSchema
    assert.ok(Array.isArray(out?.oneOf), 'not a oneOf root')
    const validate = (await validatorFor(sdk))(out)
    assert.equal(validate({ ok: false, code: mod.REFUSAL.featureOff }), true, 'feature-off refusal')
    assert.equal(validate({ ok: false, code: mod.REFUSAL.operationFailed, message: 'text' }), true, 'refusal with message')
  })
  for (const [label, value] of F.accepted) {
    caseTest(sdk, 'PRESETS-BVA-02', `admits (${label})`, 'the output schema admits the success shape', async (mod) => {
      assert.equal((await validatorFor(sdk))(mod.toolDefinition(P.name).outputSchema)(value), true, JSON.stringify(value))
    })
  }
  for (const [label, value] of F.refused) {
    caseTest(sdk, 'PRESETS-BVA-03', `refuses (${label})`, 'the output schema refuses a result outside the success and refusal shapes (closed)', async (mod) => {
      assert.equal((await validatorFor(sdk))(mod.toolDefinition(P.name).outputSchema)(value), false, JSON.stringify(value))
    })
  }

  // ------------------------------------------------------------------ session_start's preset
  caseTest(sdk, 'PRESETS-EP-02', 'session_start input', 'session_start declares an optional string preset; its required arguments are unchanged; model and reasoningEffort stay optional', async (mod) => {
    const schema = mod.toolDefinition(P.start.tool).inputSchema
    assert.deepEqual([...(schema.required ?? [])].sort(), [...P.start.required])
    assert.equal(schema.properties?.[P.start.argument]?.type, 'string')
    const optional = Object.keys(schema.properties).filter((k) => !(schema.required ?? []).includes(k)).sort()
    assert.deepEqual(optional, [...P.start.optional])
    assert.equal(schema.additionalProperties, false, 'session_start\'s input is no longer closed')
  })
  caseTest(sdk, 'PRESETS-EP-02', 'session_start validates', 'session_start arguments without preset and with a string preset are admitted; a preset of another JSON type is refused', async (mod) => {
    const validate = (await validatorFor(sdk))(mod.toolDefinition(P.start.tool).inputSchema)
    assert.equal(validate({ ...F.start.base }), true, 'without preset')
    assert.equal(validate({ ...F.start.base, [P.start.argument]: F.start.preset }), true, 'with preset')
    assert.equal(validate({ ...F.start.base, [P.start.argument]: F.start.preset, model: 'p/m1', reasoningEffort: 'low' }), true, 'with preset, model and effort')
    for (const bad of F.start.wrongTypes) assert.equal(validate({ ...F.start.base, [P.start.argument]: bad }), false, JSON.stringify(bad))
  })
  caseTest(sdk, 'PRESETS-EP-03', 'session_start description', 'session_start\'s description mentions presets_list and says an explicit model and reasoningEffort override the preset', (mod) => {
    const text = mod.toolDefinition(P.start.tool).description
    assert.ok(text.includes(P.start.mentions), text)
    const sentences = text.split(/(?<=[.!?])\s+/)
    assert.ok(sentences.some((s) => P.start.override.every((re) => re.test(s))), 'no sentence says model and reasoningEffort override the preset: ' + text)
  })
  caseTest(sdk, 'PRESETS-EP-04', 'sessions.d.ts', 'K3: dshConnectorSessions\' SessionStartArgs declares readonly preset?: string', () => {
    const file = path.join(K3_FOLDER.hostServices, P.declaration.file)
    const text = fs.readFileSync(file, 'utf8')
    const body = text.match(new RegExp('interface\\s+' + P.declaration.args + '\\s*\\{([^}]*)\\}'))?.[1]
    assert.ok(body, 'no ' + P.declaration.args + ' in ' + file)
    assert.match(body, P.declaration.member)
  })
}
