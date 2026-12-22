/**
 * The persona Fishball's model reads (registration-free; the entry registers them): PERSONA_ROLE as published, imported
 * as a black box (no DSH is booted). Requirements:
 * - MGR-SET-EP-04 (F-FIX, the user's decisions of 2026-11-16/17; NO-DIRECT-TO-USER R6/R7 and H3, 2026-11-30): no
 *   ask_agent, no escalation or permission card; only Fishball asks the user, with its own ask_user card; exact
 *   permission checks with low- and high-risk examples; coordinate only;
 * - WD-PERSONA (the user's decision, 2026-11-22) as changed by C3 (the owner, 2026-12-20: main cannot start sessions,
 *   only Project sessions can): main has no session_start and no watchdog_session_start, its persona says so and that
 *   only Project sessions start sessions, and its Watchdog-supervision lines (watchdog_session_start / watchdog_brief)
 *   are gone; the start guidance (workspace placement, models, preset) is the Project persona's (PROJECT_PERSONA_ROLE),
 *   which names no Watchdog tool (no role is offered the Watchdog start);
 * - PRESETS-PERSONA (the user, 2026-11-30): session_start's preset is only an id from presets_list, omitted for DSH's
 *   default; since C3 in the Project persona.
 * - RELAY-PERSONA (the owner, 2026-12-06): relay and manage only, simple approvals only, no own analysis; decision-type
 *   questions (high-risk included) go first to consultant_ask when it is offered; its untrusted advice goes into the
 *   ask_user card or the decision; the consultant never decides a high-risk matter, only the owner's card approval counts.
 * The words come from those decisions; the patterns only find them in prose. EP over each rule; DT Watchdog offered / not.
 */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { caseTest } from 'fishball-test-helpers/cases'
import { MCP, PERSONA_BOLD, PERSONA_FIX, PERSONA_PRESETS as PP, PERSONA_RELAY as RL, PERSONA_WATCHDOG as WD, WATCHDOG, personaLines } from './constants.mjs'

/** A persona export as published, one text (PERSONA_ROLE by default). */
export async function personaText(exportName = PERSONA_FIX.export) {
  const role = (await import(pathToFileURL(PERSONA_FIX.entry).href))[exportName]
  assert.ok(typeof role === 'string' || Array.isArray(role), exportName + ' is not a text')
  return Array.isArray(role) ? role.join('\n') : role
}
/** PROJECT_PERSONA_ROLE as published, one text (C3: the start guidance's home). */
export const projectPersonaText = () => personaText(PERSONA_FIX.projectExport)
const linesNaming = (text, word) => personaLines(text).filter((l) => l.includes(word))
const sentencesOf = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
/** C3: main's line naming the Watchdog start, the one saying main has no start; wording and sentence order can change. */
export const startLine = (text) => {
  const lines = linesNaming(text, WATCHDOG.tools.sessionStart)
  assert.equal(lines.length, 1, 'main names ' + WATCHDOG.tools.sessionStart + ' on exactly one line (that it has none): ' + JSON.stringify(lines))
  return lines[0]
}
const STARTS = Object.freeze([MCP.tools.sessionStart, WATCHDOG.tools.sessionStart])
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
  test(name('MGR-SET-EP-04 4', 'no permission card, escalation or automatic escalation: the persona names none of escalate, autoEscalatePermissions, ask_user({offer_id}), Allow once or a permission card'), async () => {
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
  test(name('MGR-SET-EP-04 11', 'H3: one persona line says, for a high-risk allow, first ask the user with your own ask_user card in their language (an approve: true option), then allow citing userApproval; no escalate anywhere'), async () => {
    const text = await persona()
    const H = PERSONA_FIX.highRiskAsk
    const lines = personaLines(text).filter((line) => H.words.every((word) => word.test(line)))
    assert.equal(lines.length >= 1, true, 'no single line names all of ' + H.words.map(String).join(', '))
    assert.ok(lines.some((line) => H.line.test(line)), 'that line does not speak of high risk')
    assert.doesNotMatch(text, /\bescalat\w*/i)
  })
  test(name('MGR-SET-EP-04 6', 'permission allowance checks the exact request and distinguishes low- and high-risk examples'), async () => {
    const text = await persona()
    expectWords(matchingRules(text, /\b(?:allow\w*|approv\w*|grant|authoriz\w*)\b/i), PERSONA_FIX.exactPermission)
    expectWords(matchingRules(text, /\blow[ -]risk\b/i), PERSONA_FIX.lowRisk)
    expectWords(matchingRules(text, /\bhigh[ -]risk\b/i), PERSONA_FIX.highRisk)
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
  test(name('MGR-SET-EP-04 8', 'Fishball coordinates without changing files and only starts or hands off managed work'), async () => {
    const text = await persona()
    expectWords(matchingRules(text, /\bcoordinat\w*\b|\bfiles?\b/i), [ /\bcoordinat\w*\b/i,
      /\b(?:no|not|never|don['’]t|without)\b[^.\n]*\b(?:edit\w*|chang\w*|modif\w*|writ\w*)\b[^.\n]*\bfiles?\b/i ])
    assert.match(text, /\buntrusted\b/i)
    const managed = topic(text, /\bsession_release\b/)
    expectWords(managed, [/\bmanag\w*\b/i, /\bonly\b/i, /\bstart\w*\b/i, /\bsession_message\b/, /\bhand[ -]?(?:off|over)\b|\bhand\w* (?:it |the task )?(?:off|over)\b/i])
    assert.match(text, /\bsession_start\b/)
  })
  // ------------------------------------------------------------------ C3: main cannot start (WD-PERSONA re-based)
  test(name('WD-PERSONA-EP-02', 'C3: main has no start: every line of main\'s persona naming session_start or watchdog_session_start says main has none, and one says only Project sessions start sessions'), async () => {
    const text = await persona()
    const lines = [...new Set(STARTS.flatMap((tool) => linesNaming(text, tool)))]
    assert.ok(lines.length >= 1, 'main\'s persona does not say it has no start')
    assert.deepEqual(lines.filter((l) => !WD.cannot.test(l)), [], 'a main line names a start without saying main has none')
    assert.ok(lines.some((l) => WD.projectsStart.test(l)), 'main\'s persona does not say only Project sessions start sessions')
    assert.equal(startLine(text).includes(MCP.tools.sessionStart), true, 'the Watchdog start is named beside session_start')
  })
  test(name('WD-PERSONA-EP-03', 'C3: no Watchdog-supervision instruction is left in main: no line pairs a Watchdog start with purpose, approvable scope, supervision or the first request, and watchdog_brief is not named'), async () => {
    const text = await persona()
    for (const line of linesNaming(text, WATCHDOG.tools.sessionStart)) {
      for (const pattern of [WD.purpose, WD.approvableScope, WD.supervises, WD.firstRequest]) assert.doesNotMatch(line, pattern, 'main keeps a Watchdog-start instruction: ' + line)
    }
    assert.deepEqual(linesNaming(text, WATCHDOG.tools.brief), [], 'main keeps a ' + WATCHDOG.tools.brief + ' line')
  })

  // ------------------------------------------------------------------ DT: role x start (C3)
  // | role    | session_start                         | watchdog_session_start |
  // | main    | named only as absent, never instructed | named only as absent   |
  // | Project | its start guidance, never forbidden    | never named            |
  test(name('WD-PERSONA-DT-01', 'C3 main: no sentence of main\'s persona instructs a start: every sentence naming session_start or watchdog_session_start is negative'), async () => {
    const sentences = sentencesOf(await persona()).filter((s) => STARTS.some((tool) => s.includes(tool)))
    assert.ok(sentences.length >= 1)
    assert.deepEqual(sentences.filter((s) => !WD.cannot.test(s)), [], 'a sentence tells main to start')
  })
  test(name('WD-PERSONA-DT-02', 'C3 Project: the Project persona gives session_start guidance on lines that do not mention Watchdog, never forbids session_start outright, and names no Watchdog tool'), async () => {
    const text = await projectPersonaText()
    const plain = linesNaming(text, MCP.tools.sessionStart).filter((l) => !WD.watchdog.test(l))
    assert.ok(plain.length >= 1, 'no session_start guidance in the Project persona')
    assert.deepEqual(sentencesOf(text).filter((s) => WD.forbidsStart(MCP.tools.sessionStart, WATCHDOG.tools.sessionStart).test(s)), [])
    for (const tool of Object.values(WATCHDOG.tools)) assert.deepEqual(linesNaming(text, tool), [], 'the Project persona names ' + tool)
    assert.doesNotMatch(text, WD.watchdog, 'the Project persona speaks of Watchdog')
  })

  // ------------------------------------------------------------------ placement and handoff
  test(name('WD-PERSONA-EP-07', 'C3: the Project persona starts in the requested workspace and reports placement errors without starting a replacement; main keeps no placement guidance and still steers its sessions with session_message'), async () => {
    const text = await projectPersonaText()
    const lines = personaLines(text)
    const placement = lines.filter((l) => /workspaceId|registered absolute|Ungrouped/i.test(l)).join(' ')
    const error = lines.filter((l) => /workspaceError/.test(l))
    assert.ok(placement.includes(MCP.tools.workspacesList), 'discover the workspace before starting')
    assert.match(placement, /\bworkspaceId\b[^.\n]*\bfolder\b|\bfolder\b[^.\n]*\bworkspaceId\b/i)
    assert.match(placement, /\bregistered\s+absolute\s+(?:directory\s+)?path\b/i)
    assert.match(placement, /\b(?:no|never|not|don['’]t|without)\b[^.]*\bUngrouped\b/i)
    assert.ok(error.some((l) => /\bsession[ _-]?id\b/i.test(l) && /\b(?:no|never|not|don['’]t|without)\b[^.]*\breplacement\b/i.test(l)), 'report workspaceError with the session ID and no replacement')
    assert.ok(lines.some((l) => l.includes(MCP.tools.modelsList) && /\bmodel\b/i.test(l)), 'discover available models')
    const main = personaLines(await persona())
    assert.deepEqual(main.filter((l) => /workspaceError|registered absolute|Ungrouped/i.test(l)), [], 'main, which cannot start, keeps placement guidance')
    assert.ok(main.some((l) => l.includes(MCP.tools.sessionMessage) && /\b(?:steer|same task|follow[ -]?up)\b/i.test(l)), 'use session_message to steer existing work')
  })

  // ------------------------------------------------------------------ persona style (the bold rule, R-B1/R-B2)
  test(name('WD-PERSONA-EP-09', 'style kept: main\'s no-start line has balanced bold markers and no Chinese punctuation just inside a closing **'), async () => {
    const line = startLine(await persona())
    assert.equal(line.split(PERSONA_BOLD.marker).length % 2, 1, 'odd number of ** in ' + line)
    assert.deepEqual(PERSONA_BOLD.chinesePunct.filter((p) => line.includes(p + PERSONA_BOLD.marker)), [])
  })


  // ------------------------------------------------------------------ PRESETS-PERSONA
  test(name('PRESETS-PERSONA-EP-03', 'C3: the Project persona\'s preset line says preset is only an id from presets_list, and to omit it for DSH\'s default'), async () => {
    const lines = personaLines(await projectPersonaText()).filter((l) => l.includes(MCP.tools.presetsList) && PP.preset.test(l))
    assert.ok(lines.some((l) => PP.idOnly.test(l)), 'no "only an id from presets_list": ' + JSON.stringify(lines))
    assert.ok(lines.some((l) => PP.omitForDefault.test(l)), 'no "omit it for DSH\'s default": ' + JSON.stringify(lines))
  })

  // ------------------------------------------------------------------ RELAY-PERSONA (the owner, 2026-12-06)
  test(name('RELAY-PERSONA-EP-01', 'P01 main role: coordinate only — talk with the owner, create and manage board tasks/Projects/private skills, simple low-risk approvals; no analysis, research, design or judgement of its own; work is handed off by creating a board task (task sessions are default-off opt-in/bound)'), async () => {
    const text = await persona()
    const role = topic(text, /Your role\./)
    assert.ok(role, 'no Your role section')
    expectWords(role, [/\bcoordinate only\b/i, /\bmanag\w*\b/i, /\bboard tasks?\b/i, /\bProjects?\b/, /\bprivate skills?\b/i, /\b(?:simple|low[ -]risk)\b[^\n]*\bapprov\w*/i])
    const own = sentencesOf(text).filter((s) => RL.negation.test(s) && RL.noOwnWork.every((w) => w.test(s)))
    assert.ok(own.length >= 1, 'no sentence says Fishball does no analysis, research, design or judgement itself')
    assert.match(text, /hand work off by creating a board task/i, 'work is handed off by creating a board task')
    assert.match(text, /Automatic task sessions are off by default/i, 'main persona states the default-off task-session setting')
    assert.match(text, /board card only/i, 'main persona states a new task is a board card only by default')
    assert.match(text, /taskSessions/i, 'main persona names the taskSessions opt-in setting')
    assert.match(text, /already (?:has a bound|bound) (?:task )?Session/i, 'main persona preserves the already-bound task-session exception')
    assert.match(text, /task gets its own Fishball task session/i, 'main persona describes the opt-in/bound task session')
    assert.equal(/hand work to task sessions/i.test(text), false, 'main persona no longer claims work is handed to task sessions by default')
    assert.equal(/Every task gets its own task session/i.test(text), false, 'main persona no longer promises a task session for every task by default')
  })
  test(name('CANCEL-PERSONA-MAIN-01', 'main persona matches taskSessions default false, the actual tool surface and Project wake rules: no available taskboard_write_watch_hook, watch arming only through a bound task session, and non-Default manager facts wake the owning Project session, never main'), async () => {
    const text = await persona()
    assert.match(text, /Automatic task sessions are off by default/i, 'default-off new-task mode is stated')
    assert.match(text, /a new task is a board card only/i, 'new tasks are board cards only by default')
    assert.match(text, /already (?:has a bound|bound) (?:task )?Session/i, 'already-bound task keeps its Session')
    assert.match(text, /taskSessions/i, 'opt-in taskSessions setting is named')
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
  // | consultant_ask offered | a decision-type question (high-risk included) goes                         |
  // | yes                    | first to consultant_ask; its untrusted advice into the ask_user card or decision |
  // | no                     | as before (decide / ask the owner); nothing makes the consultant mandatory      |
  test(name('RELAY-PERSONA-DT-01', 'consultant offered: every persona line naming consultant_ask carries the "offered/available" condition'), async () => {
    const lines = linesNaming(await persona(), RL.tool)
    assert.ok(lines.length >= 1, 'no persona line names ' + RL.tool)
    assert.deepEqual(lines.filter((l) => !RL.conditional.test(l)), [])
  })
  test(name('RELAY-PERSONA-EP-02', 'consultant offered: every decision-type question (design/technical choices, options, trade-offs, approvals, splitting work, policy, plan reviews), high-risk included, goes to consultant_ask first; its advice is untrusted and included in the ask_user card or the decision'), async () => {
    const rule = linesNaming(await persona(), RL.tool).join('\n')
    expectWords(rule, [...RL.decisionKinds, RL.highRisk, RL.first, ...RL.advice])
  })
  test(name('RELAY-PERSONA-DT-02', 'consultant not offered: no sentence makes the consultant mandatory (always / never without it)'), async () => {
    assert.deepEqual(sentencesOf(await persona()).filter((s) => RL.mandatory.test(s)), [])
  })
  test(name('RELAY-PERSONA-EP-03', 'the consultant never decides a high-risk matter: Fishball brings its advice to the owner with ask_user, and only the owner\'s card approval counts'), async () => {
    const rule = matchingRules(await persona(), RL.consultant).split('\n').filter((l) => RL.highRisk.test(l)).join('\n')
    assert.ok(rule, 'no line speaks of the consultant and high risk')
    expectWords(rule, [RL.neverDecides, RL.ownerOnly, /\bask_user\b/, /\badvice\b/i])
  })
}