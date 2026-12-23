/**
 * The persona Fishball's model reads (registration-free; the entry registers them): PERSONA_ROLE as published, imported
 * as a black box (no DSH is booted). Requirements:
 * - MGR-SET-EP-04 (F-FIX, the user's decisions of 2026-11-16/17; NO-DIRECT-TO-USER R6/R7 and H3, 2026-11-30): no
 *   ask_agent, no escalation or permission card; only Fishball asks the user, with its own ask_user card; exact
 *   permission checks with low- and high-risk examples; coordinate only;
 * - WD-PERSONA re-based by the approved PS1-WORKER model (2026-12-22): only a task's own Session starts and directs work
 *   sessions. The start guidance (workspace placement, models, preset, start rule) is the Task persona's
 *   (TASK_PERSONA_ROLE); main's and the Project persona hold none of it and never tell their role to start, message or
 *   redirect a worker (C6: PS1W-PERSONA rows).
 * - PRESETS-PERSONA (the user, 2026-11-30): session_start's preset is only an id from presets_list, omitted for DSH's
 *   default; in the Task persona since PS1-WORKER.
 * - RELAY-PERSONA (the owner, 2026-12-06): relay and manage only, simple approvals only, no own analysis; decisions
 *   (the owner, 2026-12-22, PS1-ADVISOR, the Consultant removed): engineering decision-type questions are aligned with
 *   the responsible Task, the task session that owns the work; business decisions go to the owner with a Fishball card.
 * The words come from those decisions; the patterns only find them in prose. EP over each rule.
 */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { caseTest } from 'fishball-test-helpers/cases'
import { MCP, PERSONA_FIX, PERSONA_PRESETS as PP, PERSONA_RELAY as RL, personaLines } from './constants.mjs'

/** A persona export as published, one text (PERSONA_ROLE by default). */
export async function personaText(exportName = PERSONA_FIX.export) {
  const role = (await import(pathToFileURL(PERSONA_FIX.entry).href))[exportName]
  assert.ok(typeof role === 'string' || Array.isArray(role), exportName + ' is not a text')
  return Array.isArray(role) ? role.join('\n') : role
}
/** The Task and Project personas as published, one text each. */
const taskPersonaText = () => personaText(PERSONA_FIX.taskExport)
const projectPersonaText = () => personaText(PERSONA_FIX.projectExport)
const linesNaming = (text, word) => personaLines(text).filter((l) => l.includes(word))
/** A sentence that says a request's risk is assessed, not rated by the reader. */
const ASSESSED = /\bassess\w*\b[^.]*\b(?:risk|low|high)\b|\b(?:risk|low|high)\b[^.]*\bassess\w*/i
const sentencesOf = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
const test = ({ id, text }, fn) => caseTest(id, '', text, fn)
const name = (id, text) => ({ id, text })

export function registerPersonaCases() {
  const persona = personaText
  // Group neighbouring wording by rule, without requiring an exact sentence or order of examples.
  const matchingRules = (text, pattern) => personaLines(text).filter((line) => pattern.test(line)).join('\n')
  const topic = (text, pattern) => text.split(/\n\s*\n/).find((part) => pattern.test(part)) ?? ''
  const expectWords = (text, patterns) => assert.deepEqual(patterns.filter((pattern) => !pattern.test(text)).map(String), [])
  // Re-baselined by NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, R7): three decisions, no escalate.
  test(name('MGR-SET-EP-04 3', 'approval_answer names its three decisions allow, grant and reject, and no escalate'), async () => {
    const text = await persona()
    const approval = topic(text, /\bapproval_answer\b/)
    expectWords(approval, PERSONA_FIX.decisions.map((d) => new RegExp('\\b' + d + '\\b', 'i')))
  })
  test(name('MGR-SET-EP-04 4', 'no permission card, escalation or automatic escalation: the persona names none of escalate, autoEscalatePermissions, ask_user({offer_id}) or a permission card ("Allow once" is an option of core\'s approval card since SPEC B4)'), async () => {
    const text = await persona()
    assert.deepEqual(PERSONA_FIX.noDirect.absent.filter((pattern) => pattern.test(text)).map(String), [])
  })
  test(name('MGR-SET-EP-04 9', 'P01 owner questions: Fishball asks with Fishball ask_user cards (primary for decisions/approvals/notices) or DSH native ask_user_question for a direct chat question; cards stay for high-risk approvals and Waiting for you; task sessions ask only with Fishball cards and receive the answer themselves; unprefixed ask_user in the user\'s language and its own words, reminder and question_answer/approval_answer remain'), async () => {
    const text = await persona()
    const N = PERSONA_FIX.noDirect
    const ownerRule = topic(text, /\bask_user_question\b/)
    assert.ok(ownerRule, 'no rule names native ask_user_question')
    expectWords(ownerRule, [/\bask_user\b/, /\bask_user_question\b/, /cards?/i, /native|direct chat question/i])
    const taskRule = topic(text, /Task sessions? ask(?:s)? the owner only with Fishball cards/i)
    assert.ok(taskRule, 'no rule says task sessions ask only with Fishball cards')
    expectWords(taskRule, [/task sessions?/i, /Fishball cards?/i, /\bonly\b/i])
    expectWords(text, [new RegExp('\\b' + PERSONA_FIX.askTool + '\\b'), /\bunprefixed\b/i, N.language, N.ownWords, N.reminder, /\bquestion_answer\b/, /\bapproval_answer\b/])
    assert.equal(N.onlyYou.test(text), false, 'P01 allows native ask_user_question alongside cards; the old only-Fishball-asks rule is gone')
  })
  test(name('MGR-SET-EP-04 11', 'H3: the persona says, for an allow assessed high, first ask the user with ask_user\'s approval form (requestRef, reason), then allow citing userApproval; no escalate anywhere'), async () => {
    const text = await persona()
    const H = PERSONA_FIX.highRiskAsk
    // The rule may take more than one line: together, those that name the approval form or its proof say all of it.
    const lines = personaLines(text).filter((line) => /\brequestRef\b|\buserApproval\b/.test(line)).join('\n')
    expectWords(lines, H.words)
    assert.match(text, H.line)
    assert.doesNotMatch(text, /\bescalat\w*/i)
  })
  test(name('MGR-SET-EP-04 12', 'SPEC B1/B10: no persona and no ask_user or withdraw description tells a session to write an approval question (approve: true, an approving option, a question\'s request) or to name a risk; main\'s and the Task\'s ask_user name the approval form, the Project\'s says it files none'), async () => {
    const { QUESTION_CARD } = await import(new URL('asks/constants.js', pathToFileURL(PERSONA_FIX.entry)).href)
    const texts = { main: await persona(), Task: await taskPersonaText(), Project: await projectPersonaText(), 'main ask_user': QUESTION_CARD.description, 'Task ask_user': QUESTION_CARD.taskDescription, 'Project ask_user': QUESTION_CARD.projectDescription }
    for (const [where, text] of Object.entries(texts)) assert.deepEqual(PERSONA_FIX.highRiskAsk.old.filter((pattern) => pattern.test(text)).map(String), [], where)
    for (const where of ['main ask_user', 'Task ask_user']) for (const word of [/\bapproval\b/, /\brequestRef\b/, /\breason\b/]) assert.match(texts[where], word, where)
    assert.match(texts['Project ask_user'], /\b(?:no|not|never|cannot|only)\b[^.]*\bapprov/i)
  })
  test(name('MGR-SET-EP-04 6', 'permission allowance checks the exact request; the risk is the assessment the request comes with, no longer the persona\'s own examples (SPEC A5, B10)'), async () => {
    const text = await persona()
    expectWords(matchingRules(text, /\b(?:allow\w*|approv\w*|grant|authoriz\w*)\b/i), PERSONA_FIX.exactPermission)
    assert.ok(sentencesOf(text).some((s) => ASSESSED.test(s)), 'says the risk is assessed')
  })
  // Re-baselined by NO-DIRECT-TO-USER (the user, 2026-11-30, R6): no toUser and no turn-end hand-off; otherwise
  // Fishball asks the user itself with ask_user, in the user's language and its own words, then answers.
  test(name('MGR-SET-EP-04 7', 'answer session questions and plan reviews only from the user’s words; otherwise ask the user yourself with ask_user in your own words, then answer; nothing else shows it; the session’s own card can also answer'), async () => {
    const text = await persona()
    const questions = topic(text, /\bquestion_answer\b/)
    assert.ok(questions.includes('question_answer'), 'missing session question/plan review tool')
    expectWords(questions, [/\bquestions?\b/i, /\bplan(?:[ -]reviews?|s? for review)\b/i, /\bonly\b/i,
      /\buser(?:['’]s)?\s+(?:own )?(?:words|instructions|answer|explicit wording)\b/i,
      /\b(?:otherwise|else|if not|when (?:they|it) (?:don['’]t|doesn['’]t))\b/i, /\b(?:own|same|original|existing)\b[^.]*\b(?:question )?card\b/i,
      ...PERSONA_FIX.questionsLine.present])
    assert.deepEqual(PERSONA_FIX.questionsLine.absent.filter((pattern) => pattern.test(questions)).map(String), [], 'the questions line still hands questions to the user')
    assert.deepEqual(PERSONA_FIX.questionsLine.absent.filter((pattern) => pattern.test(text)).map(String), [], 'the persona still names a removed hand-off')
    const own = text.split(/\n\s*\n/).find((part) => part.includes(PERSONA_FIX.askTool) && /\b(?:unprefixed|own)\b/i.test(part) && /\b(?:clarifications?|question card)\b/i.test(part)) ?? ''
    assert.match(own, /\b(?:non[ -]?blocking|never block(?:ing)?|returns? (?:\w+ )?immediately|never a blocking tool|without waiting)\b/i, 'manager’s own questions must use non-blocking ask_user')
  })
  test(name('MGR-SET-EP-04 8', 'Fishball coordinates without changing files, steers only sessions no task holds and hands work off'), async () => {
    const text = await persona()
    expectWords(matchingRules(text, /\bcoordinat\w*\b|\bfiles?\b/i), [ /\bcoordinat\w*\b/i,
      /\b(?:no|not|never|don['’]t|without)\b[^.\n]*\b(?:edit\w*|chang\w*|modif\w*|writ\w*)\b[^.\n]*\bfiles?\b/i ])
    assert.match(text, /\buntrusted\b/i)
    const managed = topic(text, /\bsession_release\b/)
    expectWords(managed, [/\bmanag\w*\b/i, /\bonly\b/i, /\bno task holds\b/i, /\bsession_message\b/, /\bhand[ -]?(?:off|over)\b|\bhand\w* (?:it |the task )?(?:off|over)\b/i])
  })
  // ------------------------------------------------------------------ PS1-WORKER C6: role x worker instruction
  // | role    | start / message / redirect a worker          | placement, preset, start rules |
  // | main    | never told to; message / redirect only for a session no task holds | none   |
  // | Project | never told to: named only as what it cannot do | none                        |
  // | Task    | its own work                                   | all of them                 |
  const W = MCP.tools
  const GUIDANCE = Object.freeze([W.workspacesList, W.modelsList, W.presetsList, 'workspaceError', 'Ungrouped', W.sessionStart + ' requires'])
  test(name('PS1W-PERSONA-DT-01', 'main is never told to start, message or redirect a worker: it says it starts no work sessions and orders no session a task holds, names session_start nowhere as its own, and session_message / session_redirect only for a session no task holds'), async () => {
    const text = await persona()
    assert.ok(sentencesOf(text).some((s) => /\b(?:no|not|never)\b[^.]*\bwork sessions?\b/i.test(s) && /\bstart/i.test(s) && /\btask holds\b/i.test(s)), 'main says it starts no work session and orders none a task holds')
    assert.deepEqual(sentencesOf(text).filter((s) => s.includes(W.sessionStart) && !/\b(?:no|not|never|cannot)\b/i.test(s)), [], 'main is told to start')
    const orders = personaLines(text).filter((l) => l.includes(W.sessionMessage) || l.includes(W.sessionRedirect))
    assert.ok(orders.length >= 1, 'main keeps steering for sessions no task holds')
    assert.deepEqual(orders.filter((l) => !/\bno task holds\b/i.test(l)), [], 'an order not limited to sessions no task holds')
    assert.doesNotMatch(text, /staff (?:its|the) work with managed work sessions/i, 'main no longer staffs a task itself')
  })
  test(name('PS1W-PERSONA-DT-02', 'the Project persona never tells it to start, message, redirect or read a work session: it says it cannot, and names none of those tools as its own; stop, release and list are for safety and cleanup'), async () => {
    const text = await projectPersonaText()
    assert.ok(sentencesOf(text).some((s) => /\bcannot\b/i.test(s) && ['start', 'message', 'redirect', 'read'].every((verb) => new RegExp('\\b' + verb + '\\b', 'i').test(s)) && /\bwork session\b/i.test(s)), 'says it cannot start, message, redirect or read a work session')
    for (const tool of [W.sessionStart, W.sessionMessage, W.sessionRedirect, W.sessionRead, W.approvalAnswer, W.questionAnswer]) {
      assert.deepEqual(sentencesOf(text).filter((s) => s.includes(tool) && !/\b(?:no|not|never|cannot)\b/i.test(s)), [], 'the Project persona instructs ' + tool)
    }
    const own = personaLines(text).filter((l) => [W.sessionStop, W.sessionRelease, W.sessionsList].every((tool) => l.includes(tool)))
    assert.equal(own.length, 1, 'one line names its three tools')
    expectWords(own[0], [/\bsafety\b/i, /\bcleanup\b/i, /\btaskId\b/])
  })
  test(name('PS1W-PERSONA-DT-03', 'placement, preset and start rules are in the Task persona only'), async () => {
    const [main, project, task] = [await persona(), await projectPersonaText(), await taskPersonaText()]
    for (const word of GUIDANCE) {
      assert.ok(task.includes(word), 'the Task persona lacks ' + word)
      for (const [role, text] of [['main', main], ['Project', project]]) assert.equal(text.includes(word), false, role + ' still carries ' + word)
    }
  })
  test(name('PS1W-PERSONA-EP-01', 'the Task persona directs its own workers (start, message, redirect, read, stop, release) and answers their requests'), async () => {
    const text = await taskPersonaText()
    for (const tool of [W.sessionStart, W.sessionMessage, W.sessionRedirect, W.sessionRead, W.sessionStop, W.sessionRelease, W.approvalAnswer, W.questionAnswer]) assert.ok(text.includes(tool), 'names ' + tool)
    assert.deepEqual(sentencesOf(text).filter((s) => /\bcannot\b[^.]*\b(?:redirect|release)\b/i.test(s)), [], 'an old "cannot release or redirect" is left')
  })
  test(name('PS1W-PERSONA-EP-02', 'the Task persona names taskboard_ask_project as the first address for business decisions, and keeps ask_user for the owner\'s high-risk proof'), async () => {
    const lines = personaLines(await taskPersonaText())
    const first = lines.filter((l) => l.includes('taskboard_ask_project') && /\bfirst\b/i.test(l))
    assert.ok(first.some((l) => /\brequirement\b/i.test(l) && /\bscope\b/i.test(l) && /\bpriority\b/i.test(l)), 'asks its Project manager first: ' + JSON.stringify(first))
    assert.ok(lines.some((l) => PERSONA_FIX.highRiskAsk.line.test(l) && l.includes('ask_user') && l.includes('userApproval')), 'ask_user stays the high-risk proof')
    assert.ok(lines.some((l) => /\bmanager\b/i.test(l) && /\bnever approves\b/i.test(l) && /\bhigh[ -]risk\b/i.test(l)), 'a manager\'s answer is never that proof')
  })
  test(name('RV-T3-PERSONA-DT-01', 'giving up is the Task\'s last resort: its persona names taskboard_give_up_own, to ask the Project manager with taskboard_ask_project first and to give up only when that cannot solve it; neither manager\'s persona gives its role that tool'), async () => {
    const lines = personaLines(await taskPersonaText()).filter((l) => l.includes('taskboard_give_up_own'))
    assert.ok(lines.length > 0, 'the Task persona names taskboard_give_up_own')
    const line = lines.find((l) => l.includes('taskboard_ask_project')) ?? ''
    expectWords(line, [/\bfirst\b/i, /\bonly\b/i])
    assert.ok(line.indexOf('taskboard_ask_project') < line.indexOf('taskboard_give_up_own'), 'ask first, then give up: ' + line)
    for (const text of [await persona(), await projectPersonaText()]) assert.doesNotMatch(text, /\btaskboard_give_up_own\b/)
  })
  // Who approves what (the owner, 2026-12-22): "a simple, not irreversible request can be approved directly as long as it
  // does not stray from the goal". | request | the Task | : assessed low, on goal | allows itself; off goal | rejects; any
  // other | the owner's card. The kinds of high risk are the connector's assessment (SPEC A5, 2026-12-23), so the persona's
  // own list and its row went.
  // SPEC B10 (2026-12-23): the Task names no risk any more; the line is the one that says when it allows directly.
  const decidesLine = async () => personaLines(await taskPersonaText()).filter((l) => l.includes(W.approvalAnswer) && /\ballow it directly\b/i.test(l))
  test(name('PS1W-APR-3-DT-01', 'the Task persona: a request assessed low that serves the goal is allowed directly, needing no card, brief or owner words; one off the goal is rejected; any other needs the owner\'s card for that very request; the Task is not told to rate a request itself'), async () => {
    const [line, ...more] = await decidesLine()
    assert.ok(line && more.length === 0, 'one line states how it decides')
    const said = sentencesOf(line)
    const find = (patterns, what) => assert.ok(said.some((s) => patterns.every((p) => p.test(s))), what + ': ' + line)
    find([/\bassess\w*/i, /\blow\b/i, /\bgoal\b/i, /\ballow it directly\b/i, /\bno card\b/i], 'allows directly')
    find([/\bneither\b[^.]*\bbrief\b[^.]*\bowner\b[^.]*\bmention/i], 'needs no mention')
    find([/\bstrays? from the goal\b/i, /\breject\b/i], 'rejects off-goal')
    expectWords(line, [PERSONA_FIX.highRiskAsk.line, /\bask_user\b/, /\bapproval\b/, /\buserApproval\b/])
  })
  test(name('PS1W-APR-3-EP-01', 'the old rule is gone: no Task persona line allows low risk only when the brief, the owner\'s words or an answered card cover it; main\'s persona still allows only within the user\'s allowance'), async () => {
    assert.deepEqual(sentencesOf(await taskPersonaText()).filter((s) => /\ballow\b/i.test(s) && /\bonly when\b/i.test(s) && /\b(?:brief|owner|card)\b/i.test(s)), [])
    assert.ok(sentencesOf(await persona()).some((s) => /\ballow/i.test(s) && /\bonly\b/i.test(s) && /\b(?:allowance|authoriz|user)/i.test(s)), 'main keeps its rule')
  })
  test(name('PS1W-PERSONA-DT-04', 'AUD-P2-05: the Task and the Project persona both say that a call on a step\'s work session needs that stepId beside the taskId'), async () => {
    for (const [role, text] of [['Task', await taskPersonaText()], ['Project', await projectPersonaText()]]) {
      assert.ok(sentencesOf(text).some((s) => /\bstepId\b/.test(s) && /\btaskId\b/.test(s) && /\b(?:step|needs?|add)\b/i.test(s) && !/\boptional\b/i.test(s)), role + ' names stepId for a step\'s worker')
    }
    assert.ok(sentencesOf(await taskPersonaText()).some((s) => /\bstepId\b/.test(s) && /\bevery\b/i.test(s) && /\bcalls?\b/i.test(s)), 'on every call')
  })
  test(name('PS1W-PERSONA-EP-03', 'the Project persona names taskboard_task for working with its tasks\' sessions; the manager tool is not the Task\'s'), async () => {
    const lines = personaLines(await projectPersonaText()).filter((l) => l.includes('taskboard_task'))
    assert.ok(lines.some((l) => /\bstart\b/i.test(l) && /\bstop\b/i.test(l) && /\bescalate\b/i.test(l)), 'the Project persona works through taskboard_task')
    assert.doesNotMatch(await taskPersonaText(), /\btaskboard_task\b/)
    assert.doesNotMatch(await projectPersonaText(), /\btaskboard_ask_project\b/)
  })
  test(name('PS1W-PERSONA-BVA-01', '"Hand work off" appears exactly once in main\'s persona, and leads to the task\'s own session'), async () => {
    const text = await persona()
    assert.equal(text.split(/hand work off/i).length - 1, 1)
    const [line] = personaLines(text).filter((l) => /hand work off/i.test(l))
    expectWords(line, [/\btaskboard_add\b/, /\btaskboard_task\b/, /\btask session\b/i])
  })

  // ------------------------------------------------------------------ placement and preset (the Task persona's)
  test(name('WD-PERSONA-EP-07', 'the Task persona starts in the requested workspace and reports placement errors without starting a replacement'), async () => {
    const lines = personaLines(await taskPersonaText())
    const placement = lines.filter((l) => /workspaceId|registered absolute|Ungrouped/i.test(l)).join(' ')
    const error = lines.filter((l) => /workspaceError/.test(l))
    assert.ok(placement.includes(MCP.tools.workspacesList), 'discover the workspace before starting')
    assert.match(placement, /\bworkspaceId\b[^.\n]*\bfolder\b|\bfolder\b[^.\n]*\bworkspaceId\b/i)
    assert.match(placement, /\bregistered\s+absolute\s+(?:directory\s+)?path\b/i)
    assert.match(placement, /\b(?:no|never|not|don['’]t|without)\b[^.]*\bUngrouped\b/i)
    assert.ok(error.some((l) => /\bsession[ _-]?id\b/i.test(l) && /\b(?:no|never|not|don['’]t|without)\b[^.]*\breplacement\b/i.test(l)), 'report workspaceError with the session ID and no replacement')
    assert.ok(lines.some((l) => l.includes(MCP.tools.modelsList) && /\bmodel\b/i.test(l)), 'discover available models')
  })
  test(name('PRESETS-PERSONA-EP-03', 'the Task persona\'s preset line says preset is only an id from presets_list, and to omit it for DSH\'s default'), async () => {
    const lines = personaLines(await taskPersonaText()).filter((l) => l.includes(MCP.tools.presetsList) && PP.preset.test(l))
    assert.ok(lines.some((l) => PP.idOnly.test(l)), 'no "only an id from presets_list": ' + JSON.stringify(lines))
    assert.ok(lines.some((l) => PP.omitForDefault.test(l)), 'no "omit it for DSH\'s default": ' + JSON.stringify(lines))
  })

  // ------------------------------------------------------------------ RELAY-PERSONA (the owner, 2026-12-06)
  test(name('RELAY-PERSONA-EP-01', 'P01 main role: coordinate only — talk with the owner, create and manage board tasks/Projects/private skills, simple low-risk approvals; no analysis, research, design or judgement of its own; work is handed off by creating a board task which gets its own task session automatically; main starts one only for a task that has none or whose start failed'), async () => {
    const text = await persona()
    const role = topic(text, /Your role\./)
    assert.ok(role, 'no Your role section')
    expectWords(role, [/\bcoordinate only\b/i, /\bmanag\w*\b/i, /\bboard tasks?\b/i, /\bProjects?\b/, /\bprivate skills?\b/i, /\b(?:simple|low[ -]risk)\b[^\n]*\bapprov\w*/i])
    const own = sentencesOf(text).filter((s) => RL.negation.test(s) && RL.noOwnWork.every((w) => w.test(s)))
    assert.ok(own.length >= 1, 'no sentence says Fishball does no analysis, research, design or judgement itself')
    assert.match(text, /hand work off by creating a board task/i, 'work is handed off by creating a board task')
    assert.match(text, /taskSessions/i, 'main persona names the taskSessions setting')
    const handOff = personaLines(text).find((l) => /hand work off/i.test(l)) ?? ''
    // The owner, 2026-12-22: a new work task gets its session automatically; main starts one that has none or whose start failed.
    assert.match(handOff, /new work task gets its own task session at once/i, 'a new work task gets its session automatically')
    assert.match(handOff, /taskSessions setting, on by default/i, 'the setting is on by default')
    assert.match(handOff, /start one with taskboard_task for a task that has none before any engineering work begins/i, 'main starts one for a task that has none, before any engineering')
    assert.match(handOff, /again when its start failed/i, 'main starts it again after a failed start')
    assert.equal(/hand work to task sessions/i.test(text), false, 'main persona no longer claims work is handed to task sessions by default')
    assert.equal(/Every task gets its own task session/i.test(text), false, 'main persona no longer promises a task session for every task by default')
  })
  test(name('CANCEL-PERSONA-MAIN-01', 'main persona matches the actual tool surface and Project wake rules: no available taskboard_write_watch_hook, watch arming only through a bound task session, and non-Default manager facts wake the owning Project session, never main'), async () => {
    const text = await persona()
    assert.match(text, /taskSessions/i, 'the taskSessions setting is named')
    assert.equal(/Each task gets its own Fishball task session/i.test(text), false, 'stale per-task-session-by-default claim is gone')
    for (const line of personaLines(text).filter((l) => l.includes('taskboard_write_watch_hook'))) {
      assert.match(line, /\b(?:no|not|never|cannot|can.t|without|refus\w*)\b/i, 'main persona may mention taskboard_write_watch_hook only as unavailable: ' + line)
    }
    assert.match(text, /no watch-hook tool|no taskboard_write_watch_hook tool|You have no[^\n]*watch[^\n]*tool/i, 'main persona says it has no write-watch-hook tool')
    const watchLine = personaLines(text).find((line) => /arm[^\n]*\bwatch\b|\bwatch\b[^\n]*\barm/i.test(line) && /task session|Session/i.test(line))
    assert.ok(watchLine, 'main persona states who may arm a watch')
    assert.match(watchLine, /bound task session|bound Session/i, 'only a task with a bound task session may arm its watch')
    const wakeLine = personaLines(text).find((line) => /Manager-level facts/i.test(line))
    assert.ok(wakeLine, 'main persona states manager-level fact routing')
    assert.match(wakeLine, /wake its owning Project session/i, 'manager-level facts wake the owning Project session')
    assert.match(wakeLine, /Default Project/i, 'Default Project facts route to main as root Project session')
    assert.match(wakeLine, /non-Default Project/i, 'non-Default facts route to the Project session')
    assert.match(wakeLine, /never you/i, 'non-Default manager facts never wake main')
  })
  // Decisions (the owner, 2026-12-22, PS1-ADVISOR): the Consultant is removed. One rule, two partitions:
  // | question kind | goes to                                                             |
  // | engineering   | aligned with the responsible Task, the task session that owns the work |
  // | business      | the owner, with a Fishball ask_user card                             |
  const decisionRule = async () => personaLines(await persona()).filter((l) => RL.decision.test(l) && RL.engineering.test(l) && RL.business.test(l)).join('\n')
  test(name('RELAY-PERSONA-DT-01', 'the Consultant is removed: no persona line names consultant_ask or a consultant'), async () => {
    assert.deepEqual(personaLines(await persona()).filter((l) => RL.removed.test(l)), [])
  })
  test(name('RELAY-PERSONA-EP-02', 'engineering decision-type questions are aligned with the responsible Task, the task session that owns the work'), async () => {
    const rule = await decisionRule()
    assert.ok(rule, 'no persona line states the decision rule for engineering and business decisions')
    expectWords(rule, [RL.aligned, ...RL.task])
  })
  test(name('RELAY-PERSONA-EP-03', 'business decisions go to the owner with a Fishball ask_user card'), async () => {
    const rule = await decisionRule()
    assert.ok(rule, 'no persona line states the decision rule for engineering and business decisions')
    expectWords(rule, RL.owner)
  })
}
