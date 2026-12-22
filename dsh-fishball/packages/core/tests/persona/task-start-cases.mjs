/**
 * Required task start (2026-12-16): the persona (src/persona.js) and the fishball-task-dispatch skill
 * (src/skills/fishball-task-dispatch/SKILL.md) both state the start rule. PS1-WORKER C6 (the approved model, 2026-12-22):
 * only a task's own Session starts work sessions, so the persona's rule is the Task persona's (TASK_PERSONA_ROLE) and
 * main's and the Project persona hold no part of it; the skill is for the Task and sends a manager to its session.
 *
 * | id     | technique              | requirement                                                       | expected |
 * |--------|------------------------|-------------------------------------------------------------------|----------|
 * | PTS-01 | DT (document x rule)   | each of the seven parts of the rule, in each document              | one passage of the document names session_start and taskId and matches the part |
 * | PTS-02 | EP (invalid: old rule) | the Task is never offered taskboard_attach                          | neither document names it |
 * | PTS-03 | EP (kept rules)        | F04 removes the loader instruction only                            | folder and skill step rules remain (Task persona); no generic loader instruction |
 * | PTS-05 | DT (role x start)      | only the Task persona holds the start rules; the skill is the Task's | no part of the rule or kept start rule in main's or the Project persona; the skill names the Task as the only starter and sends managers to its session |
 * | PTS-04 | EP (runtime unchanged) | the persona row still carries the persona text                     | PERSONA_ROW.config.prefix is PERSONA_ROLE |
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { PERSONA_BOLD, TASK_START_RULE as R } from './constants.mjs'

const persona = async () => importBound(PERSONA_BOLD.module)

const lines = async (roleExport) => (await persona())[roleExport].split(PERSONA_BOLD.lineBreak)
/** Each document's passages (the Task persona's lines, the skill's sections) and the start tools its rule names. */
const DOCUMENTS = Object.freeze({
  persona: Object.freeze({ passages: () => lines(R.taskRoleExport), startTools: R.taskStartTools }),
  skill: Object.freeze({ passages: async () => (await readFile(R.skillFile, 'utf8')).split(R.sectionBreak), startTools: R.taskStartTools }),
})

/**
 * The passage stating the rule part `pattern`: among the passages naming the document's start tools and taskId (the
 * Task persona also names session_start in its staffing and preset lines), exactly one matches it.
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
    caseTest('PTS-02', document, 'never names ' + R.attachTool + ', a tool the Task is not offered', async () => {
      assert.equal((await DOCUMENTS[document].passages()).join(PERSONA_BOLD.lineBreak).includes(R.attachTool), false)
    })
  }
  caseTest('PTS-03', 'persona', 'keeps the other start rules (in the Task persona)', async () => {
    const text = (await persona())[R.taskRoleExport]
    for (const rule of R.keptPersona) assert.ok(text.includes(rule), 'missing: ' + rule)
    assert.doesNotMatch(text, R.genericLoader)
  })
  caseTest('PTS-03', 'skill', 'keeps the step and release rules', async () => {
    const text = await readFile(R.skillFile, 'utf8')
    for (const rule of R.keptSkill) assert.ok(text.includes(rule), 'missing: ' + rule)
  })
  for (const role of R.managerRoleExports) {
    caseTest('PTS-05', role, 'a manager\'s persona holds no part of the start rule, nor the kept placement rules', async () => {
      const own = await lines(role)
      for (const [name, pattern] of R.rules) assert.equal(own.some((line) => R.taskStartTools.some((tool) => line.includes(tool)) && pattern.test(line)), false, role + ' still states the start rule part: ' + name)
      for (const rule of R.keptPersona) assert.equal(own.join('\n').includes(rule), false, role + ' still states: ' + rule)
    })
  }
  caseTest('PTS-05', 'skill', 'the skill is the Task\'s: the only role that starts work sessions; main or a Project session starts that task\'s session with taskboard_task instead; business decisions go to taskboard_ask_project', async () => {
    const text = await readFile(R.skillFile, 'utf8')
    assert.match(text, R.skillOnlyLead)
    const managers = text.split('\n').find((line) => R.skillManagers.test(line))
    assert.ok(managers?.includes(R.managerTool), 'sends a manager to the task\'s session with ' + R.managerTool)
    assert.ok(text.includes(R.askProject), 'names ' + R.askProject)
  })
  caseTest('PTS-04', undefined, 'the persona row carries the persona text', async () => {
    const module = await persona()
    assert.equal(module.PERSONA_ROW.config.prefix, module[PERSONA_BOLD.roleExport])
  })
}
