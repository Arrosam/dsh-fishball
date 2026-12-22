/**
 * Required task start (2026-12-16): the persona (src/persona.js) and the fishball-task-dispatch skill
 * (src/skills/fishball-task-dispatch/SKILL.md) both state the start rule. C3 (the owner, 2026-12-20: main cannot start
 * sessions, only Project sessions can): the persona's rule is the Project persona's (PROJECT_PERSONA_ROLE) and names only
 * session_start; main's persona (PERSONA_ROLE) says it has no start and that only Project sessions start sessions. The
 * skill's rule names only session_start too, and says only a Project session or a task's own task session starts
 * sessions and main cannot (the lead's correction, 2026-12-20).
 * Written from the requirement alone, by the implementing agent (no test subagent was available).
 *
 * | id     | technique              | requirement                                                       | expected |
 * |--------|------------------------|-------------------------------------------------------------------|----------|
 * | PTS-01 | DT (document x rule)   | each of the nine parts of the rule, in each document              | one passage of the document names session_start and taskId and matches the part |
 * | PTS-02 | EP (invalid: old rule) | neither document tells Fishball to call taskboard_attach           | every sentence naming the tool with "call" forbids it |
 * | PTS-03 | EP (kept rules)        | F04 removes the loader instruction only                            | folder and skill step rules remain (Project persona); no generic loader instruction |
 * | PTS-05 | DT (role x start)      | C3: main cannot start; neither the Project persona nor the skill has a Watchdog start | main's start lines only say it cannot; no start rule in main's; no Watchdog start in the Project persona or the skill; the skill's rule passage says who starts |
 * | PTS-04 | EP (runtime unchanged) | the persona row still carries the persona text                     | PERSONA_ROW.config.prefix is PERSONA_ROLE |
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { PERSONA_BOLD, TASK_START_RULE as R } from './constants.mjs'

const persona = async () => importBound(PERSONA_BOLD.module)

const lines = async (roleExport) => (await persona())[roleExport].split(PERSONA_BOLD.lineBreak)
/** Each document's passages (the Project persona's lines, the skill's sections) and the start tools its rule names. */
const DOCUMENTS = Object.freeze({
  persona: Object.freeze({ passages: () => lines(R.projectRoleExport), startTools: R.projectStartTools }),
  skill: Object.freeze({ passages: async () => (await readFile(R.skillFile, 'utf8')).split(R.sectionBreak), startTools: R.projectStartTools }),
})

/**
 * The passage stating the rule part `pattern`: among the passages naming the document's start tools and taskId (the
 * Project persona also names session_start in its staffing and preset lines), exactly one matches it.
 */
async function rulePassage(document, pattern) {
  const { passages: all, startTools } = DOCUMENTS[document]
  const candidates = (await all()).filter((text) => startTools.every((tool) => text.includes(tool)) && text.includes(R.taskId))
  const passages = candidates.filter((text) => pattern.test(text))
  assert.equal(passages.length, 1, document + ' states the start rule in one passage')
  return passages[0]
}

export function registerTaskStartCases() {
  for (const document of Object.keys(DOCUMENTS)) {
    for (const [name, pattern] of R.rules) {
      caseTest('PTS-01', document, name, async () => assert.match(await rulePassage(document, pattern), pattern))
    }
    caseTest('PTS-01', document, 'every part of the rule is in the same passage', async () => {
      const passages = new Set(await Promise.all(R.rules.map(([, pattern]) => rulePassage(document, pattern))))
      assert.equal(passages.size, 1, document + ': the rule is split over ' + passages.size + ' passages')
    })
    caseTest('PTS-02', document, 'never tells Fishball to call ' + R.attachTool, async () => {
      const sentences = (await DOCUMENTS[document].passages()).join(PERSONA_BOLD.lineBreak).split(R.sentenceBreak)
      for (const sentence of sentences.filter((s) => s.includes(R.attachTool) && R.call.test(s))) {
        assert.match(sentence, R.forbids)
      }
    })
  }
  caseTest('PTS-03', 'persona', 'keeps the other start rules (in the Project persona)', async () => {
    const text = (await persona())[R.projectRoleExport]
    for (const rule of R.keptPersona) assert.ok(text.includes(rule), 'missing: ' + rule)
    assert.doesNotMatch(text, R.genericLoader)
  })
  caseTest('PTS-03', 'skill', 'keeps the step and release rules', async () => {
    const text = await readFile(R.skillFile, 'utf8')
    for (const rule of R.keptSkill) assert.ok(text.includes(rule), 'missing: ' + rule)
  })
  caseTest('PTS-05', 'persona', 'main cannot start: every line of main\'s persona naming a start says main has none, one says only Project sessions start, and no part of the start rule is main\'s', async () => {
    const main = await lines(PERSONA_BOLD.roleExport)
    const naming = main.filter((line) => R.startTools.some((tool) => line.includes(tool)))
    assert.ok(naming.length > 0, 'main\'s persona says it has no start')
    for (const line of naming) assert.match(line, R.mainCannot, 'a main line names a start without saying main cannot: ' + line)
    assert.ok(naming.some((line) => R.projectsStart.test(line)), 'main\'s persona says only Project sessions start sessions')
    for (const [name, pattern] of R.rules) assert.equal(main.some((line) => pattern.test(line)), false, 'main\'s persona still states the start rule part: ' + name)
    assert.equal(main.some((line) => line.includes('Pass the same arguments plus purpose and approvable scope.')), false, 'main keeps the Watchdog start line')
  })
  caseTest('PTS-05', 'project', 'the Project persona names no Watchdog start', async () => {
    const text = (await persona())[R.projectRoleExport]
    assert.equal(text.includes(R.watchdogStart), false, 'the Project persona names ' + R.watchdogStart)
  })
  caseTest('PTS-05', 'skill', 'the skill names no Watchdog start, and its start-rule passage says only a Project session or a task\'s own task session starts sessions and main cannot', async () => {
    const text = await readFile(R.skillFile, 'utf8')
    assert.equal(text.includes(R.watchdogStart), false, 'the skill names ' + R.watchdogStart)
    const passage = await rulePassage('skill', R.rules[0][1])
    assert.match(passage, R.skillWhoStarts, 'the rule passage says who starts sessions')
    assert.match(passage, R.skillMainCannot, 'the rule passage says main cannot start sessions')
  })
  caseTest('PTS-04', undefined, 'the persona row carries the persona text', async () => {
    const module = await persona()
    assert.equal(module.PERSONA_ROW.config.prefix, module[PERSONA_BOLD.roleExport])
  })
}