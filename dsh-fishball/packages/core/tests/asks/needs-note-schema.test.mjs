/**
 * ask_user's parameter schema tells the asker what needsNote does (card-answer R3.1), black box over the ask_user tool of
 * main, of a task and of a Project (tests/asks/world.mjs), from the requirement alone: each option's needsNote is a boolean
 * with a non-empty description that says it is enforced on approvals only and that a plain question card takes the option
 * alone.
 * Technique: EP NOTESCHEMA-EP-01 (the three roles' tools).
 */
import assert from 'node:assert/strict'
import { FIXTURE } from './constants.mjs'
import { row, worldFor } from './world.mjs'

/** The requirement's statements, forgiving of phrasing. */
const SAYS = Object.freeze([
  ['names approvals', /\bapprov(?:al|e|ing)/i],
  ['says only', /\bonly\b/i],
  // The plain question card by name, or as every question that is no approval.
  ['names the plain question card', /\b(?:plain|ordinary|normal|(?:any|every) other)\b/i],
  ['says the option goes alone there', /\balone\b|\bby itself\b|\bon its own\b|\bwithout (?:a |any |the )?(?:note|text)\b/i],
])
for (const [role, toolOf] of [
  ['main', (questions) => questions.toolFor(FIXTURE.managerSession)],
  ['task', (questions) => questions.taskToolDefinitions().find(({ name }) => name === 'ask_user')],
  ['Project', (questions) => questions.projectToolFor({ sessionId: 'fbtest-note-project-session', projectId: 'fbtest-note-project' })],
]) {
  row('NOTESCHEMA-EP-01', role, 'R3.1: the ' + role + ' ask_user tool\'s options[].needsNote is a boolean described as enforced on approvals only, a plain question card taking the option alone', async (t) => {
    const w = await worldFor(t)
    const { needsNote } = toolOf(w.questions).parameters.properties.questions.items.properties.options.items.properties
    assert.equal(needsNote.type, 'boolean')
    assert.ok(typeof needsNote.description === 'string' && needsNote.description.trim() !== '', 'a description: ' + JSON.stringify(needsNote))
    for (const [what, pattern] of SAYS) assert.match(needsNote.description, pattern, what)
  })
}
