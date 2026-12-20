// WLG-PROMPT-02: the wake-loop guard's persona rule (FIX-WAKELOOP, the lead's requirement 8 of 2026-12-20; design
// docs/design/wake-loop-guard "Prompts"). Black box: both manager personas core publishes (src/persona.js PERSONA_ROLE
// for main, PROJECT_PERSONA_ROLE for a Project session) tell the manager that when the owner says to wait / hold off on a
// task, or it decides not to act on it this turn, it sets the task blocked with a hook before ending the turn (a turn that
// ends while a task still wakes it would otherwise be woken again). EP: one row per persona; the rule's words in one line.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

/** Oracle: the rule's words (requirement 8). */
const RULE = Object.freeze({ trigger: 'hold off', status: 'blocked', when: 'before ending the turn' })
const PERSONAS = Object.freeze(['PERSONA_ROLE', 'PROJECT_PERSONA_ROLE'])

let persona
before(async () => { persona = await importBound(path.join(import.meta.dirname, '..', 'src', 'persona.js')) })

/** The persona text as one string (an array of lines is joined). */
const textOf = (value) => [value].flat().map(String).join('\n')

for (const name of PERSONAS) {
  test('WLG-PROMPT-02: ' + name + ' tells the manager to set a task it holds off on (owner said wait, or not acting this turn) blocked with a hook before ending the turn', () => {
    const text = textOf(persona[name])
    assert.ok(text.trim().length > 0, name + ' is published')
    const lines = text.split('\n').filter((line) => line.toLowerCase().includes(RULE.trigger))
    assert.ok(lines.length >= 1, name + ' names "' + RULE.trigger + '": ' + text)
    const rule = lines.find((line) => line.includes(RULE.status) && line.includes(RULE.when))
    assert.ok(rule, name + ': the hold-off line says "' + RULE.status + '" and "' + RULE.when + '": ' + JSON.stringify(lines))
    assert.ok(/hook/i.test(rule), name + ': the rule asks for a hook: ' + rule)
  })
}
