/**
 * Required task start (2026-12-16): the persona (src/persona.js, PERSONA_ROLE) and the
 * fishball-task-dispatch skill (src/skills/fishball-task-dispatch/SKILL.md) both state the start rule.
 * Written from the requirement alone, by the implementing agent (no test subagent was available).
 *
 * | id     | technique              | requirement                                                       | expected |
 * |--------|------------------------|-------------------------------------------------------------------|----------|
 * | PTS-01 | DT (document x rule)   | each of the nine parts of the rule, in each document              | one passage of the document names the start tool and taskId and matches the part |
 * | PTS-02 | EP (invalid: old rule) | neither document tells Fishball to call taskboard_attach           | every sentence naming the tool with "call" forbids it |
 * | PTS-03 | EP (kept rules)        | F04 removes the loader instruction only                            | folder and skill step rules remain (the Watchdog rule left with Watchdog, PS1-ADVISOR); no generic loader instruction |
 * | PTS-04 | EP (runtime unchanged) | the persona row still carries the persona text                     | PERSONA_ROW.config.prefix is PERSONA_ROLE |
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { PERSONA_BOLD, TASK_START_RULE as R } from './constants.mjs'

const persona = async () => importBound(PERSONA_BOLD.module)

/** Each document's passages: the persona's lines, the skill's sections. */
const DOCUMENTS = Object.freeze({
  persona: async () => (await persona())[PERSONA_BOLD.roleExport].split(PERSONA_BOLD.lineBreak),
  skill: async () => (await readFile(R.skillFile, 'utf8')).split(R.sectionBreak),
})

/** The passage stating the rule: it names both start tools and taskId. */
async function rulePassage(document) {
  const passages = (await DOCUMENTS[document]()).filter((text) =>
    R.startTools.every((tool) => text.includes(tool)) && text.includes(R.taskId))
  assert.equal(passages.length, 1, document + ' states the start rule in one passage')
  return passages[0]
}

export function registerTaskStartCases() {
  for (const document of Object.keys(DOCUMENTS)) {
    for (const [name, pattern] of R.rules) {
      caseTest('PTS-01', document, name, async () => assert.match(await rulePassage(document), pattern))
    }
    caseTest('PTS-02', document, 'never tells Fishball to call ' + R.attachTool, async () => {
      const sentences = (await DOCUMENTS[document]()).join(PERSONA_BOLD.lineBreak).split(R.sentenceBreak)
      for (const sentence of sentences.filter((s) => s.includes(R.attachTool) && R.call.test(s))) {
        assert.match(sentence, R.forbids)
      }
    })
  }
  caseTest('PTS-03', 'persona', 'keeps the other start rules', async () => {
    const text = (await persona())[PERSONA_BOLD.roleExport]
    for (const rule of R.keptPersona) assert.ok(text.includes(rule), 'missing: ' + rule)
    assert.doesNotMatch(text, R.genericLoader)
  })
  caseTest('PTS-03', 'skill', 'keeps the step and release rules', async () => {
    const text = await readFile(R.skillFile, 'utf8')
    for (const rule of R.keptSkill) assert.ok(text.includes(rule), 'missing: ' + rule)
  })
  caseTest('PTS-04', undefined, 'the persona row carries the persona text', async () => {
    const module = await persona()
    assert.equal(module.PERSONA_ROW.config.prefix, module[PERSONA_BOLD.roleExport])
  })
}
