/**
 * SESSION-PRESETS persona rows (the user, 2026-11-30; USE-CASES.md "PRESETS-PERSONA"): core's copy of
 * the connector tool names gains presetsList: presets_list, and the persona gains one short line telling
 * Fishball to pass session_start's preset only as an id from presets_list, and to omit it for DSH's
 * default. Black box: PERSONA_ROLE and core's contract MCP.tools are imported as published.
 */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { MCP, PERSONA_FIX, PERSONA_PRESETS as PP, personaLines } from './constants.mjs'

const loadPersona = async () => {
  const role = (await import(pathToFileURL(PERSONA_FIX.entry).href))[PERSONA_FIX.export]
  return Array.isArray(role) ? role.join('\n') : String(role)
}
/** The persona lines naming presets_list and the preset argument. */
const presetLines = (text) => personaLines(text).filter((l) => l.includes(MCP.tools.presetsList) && PP.preset.test(l))

export function registerPresetsPersonaCases({ name, test }) {
  test(name('PRESETS-PERSONA-EP-01', 'core\'s contract MCP.tools has presetsList: presets_list'), () => {
    assert.equal(MCP.tools.presetsList, PP.tool)
  })
  test(name('PRESETS-PERSONA-EP-02', 'one persona line names presets_list and session_start\'s preset'), async () => {
    const lines = presetLines(await loadPersona())
    assert.ok(lines.length >= 1, 'no persona line names ' + MCP.tools.presetsList + ' and preset')
    assert.ok(lines.some((l) => l.includes(MCP.tools.sessionStart)), 'the preset line does not name ' + MCP.tools.sessionStart)
  })
  test(name('PRESETS-PERSONA-EP-03', 'that line says preset is only an id from presets_list, and to omit it for DSH\'s default'), async () => {
    const lines = presetLines(await loadPersona())
    assert.ok(lines.some((l) => PP.idOnly.test(l)), 'no "only an id from presets_list": ' + JSON.stringify(lines))
    assert.ok(lines.some((l) => PP.omitForDefault.test(l)), 'no "omit it for DSH\'s default": ' + JSON.stringify(lines))
  })
}
