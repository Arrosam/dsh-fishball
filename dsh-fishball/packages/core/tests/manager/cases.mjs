/**
 * F-WIRE manager cases (USE-CASES.md): reminders in the manager (MGR-REM), the manager singleton
 * and its setup (MGR-SET), the generated identity (MGR-ID) and Fishball's model (MGR-MOD), each
 * on a real standalone DSH with core installed (../support/core-world.mjs over fishball-test-helpers
 * dsh-world), on the current DSH.
 *
 * One scenario: boot A is the home's first start; boot B is the next start of the same
 * home after a downtime long enough for a reminder created at the end of A to come due while DSH
 * is down. Every case reads the facts the two boots collected.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { startFakeTarget } from 'fishball-test-helpers/fake-connector'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CORE_EXTENSION, NATIVE_MANAGER, coreEnv, corePackages, post } from '../support/core-world.mjs'
import {
  BUDGET, CONNECT_INPUT, FISHBALL_MODEL, HTTP, IDENTITY, MCP, MODEL, OP, PERSONA, PERSONA_FIX, PRESET, REMINDER, ROLE,
  RETIRED, ROUTE, TOOLS, WORLD, personaLines,
} from './constants.mjs'
import { registerRfixManagerCases } from './rfix.mjs'
import { registerRfix2ManagerCases } from './rfix2.mjs'
import { registerWatchdogPersonaCases } from './watchdog-persona.mjs'
import { registerPresetsPersonaCases } from './presets-persona.mjs'

const SYS = Object.freeze({ timeout: 900000 })
const isCoreTool = (name) => TOOLS.reminders.includes(name) || name === TOOLS.ask || name === TOOLS.withdraw || name === TOOLS.message || TOOLS.privateSkill.test(name)
const set = (path, value) => ({ op: OP.set, path: [...path], value })
const unset = (path) => ({ op: OP.unset, path: [...path] })
/** Core's own settings namespace through DSH's settings service (the base world ops). */
const settingsOf = (h) => h.call('settings', { ns: WORLD.core })
const mutate = (h, ops) => h.call('mutate', { ns: WORLD.core, ops })
/** One manager turn (scripts optional): the model requests it made. */
const turnOf = (h, sessionId, scripts) => h.call('turn', { sessionId, ...(scripts ? { scripts } : {}) })
/** An ordinary new session and its first turn. */
async function newSession(h) {
  const { sessionId } = await h.call('create')
  return { sessionId, requests: await turnOf(h, sessionId) }
}

/** The schedule entries ({id, title, status}) in a schedule_list result text: every object carrying both, at any depth. */
function scheduleEntries(text) {
  let value
  try { value = JSON.parse(text) } catch {
    const start = text.indexOf('[')
    try { value = JSON.parse(text.slice(start, text.lastIndexOf(']') + 1)) } catch { return null }
  }
  const found = []
  const visit = (v) => {
    if (Array.isArray(v)) return v.forEach(visit)
    if (v === null || typeof v !== 'object') return undefined
    if (typeof v.id === 'string' && typeof v.title === 'string') found.push({ id: v.id, title: v.title, status: v.status })
    return Object.values(v).forEach(visit)
  }
  visit(value)
  return found
}
const entriesOf = (listed) => (listed?.result ? scheduleEntries(listed.result.text) : null)
const titlesOf = (listed) => entriesOf(listed)?.map((e) => e.title) ?? null

/** Whether a request of the manager carries a user-role (not tool-role) message with the reminder's prompt. */
const delivered = (requests, title) => requests.some((r) => r.last.some((m) => m.role === ROLE.user && m.text.includes(REMINDER.promptOf(title))))
async function waitDelivery(h, sessionId, title, since) {
  let seen = false
  await until(async () => { seen = delivered(await h.call('requests', { sessionId, since }), title); return seen }, BUDGET.fireMs, BUDGET.applyPollMs)
  return seen
}

/**
 * The id core's Connect passes to the target (R-OA-22 `agent_id`, R-ID-10): one Connect press from
 * the loopback page, the approval URL read, the attempt cancelled so the next press starts anew.
 */
async function connectAgentId(h) {
  // MULTI-0: Connect is per target ({targetId}); the boot added one target (connectTarget below).
  const body = { [ROUTE.targetIdField]: h.connectTargetId }
  const begin = await post(h, ROUTE.connect, body)
  await post(h, ROUTE.cancel, body)
  const url = begin.json?.outcome === CONNECT_INPUT.approvalUrl ? new URL(begin.json.url) : null
  return { status: begin.status, body: begin.json ?? begin.text, agentId: url?.searchParams.get(MCP.oauth.agentIdParameter) ?? null }
}
async function waitAgentId(h, test) {
  let last
  await until(async () => { last = await connectAgentId(h); return test(last.agentId) }, BUDGET.connectMs, BUDGET.applyPollMs)
  return last
}

/** The model of the manager's next turn, polled turn by turn until `want` (a live change needs no restart). */
async function waitModel(h, sessionId, want) {
  let last
  await until(async () => { last = (await turnOf(h, sessionId))[0]?.model ?? null; return last === want }, BUDGET.applyMs, BUDGET.applyPollMs)
  return last
}

const callTool = (h, sessionId, tool, args, n) => h.call('callTool', { sessionId, tool, args, id: REMINDER.callPrefix + n })
const createArgs = (row) => ({ title: row.title, prompt: REMINDER.promptOf(row.title), ...row.args })

export function registerManagerCases() {
  // R-FIX-CORE (F05–F08, F15, F17, F18): in-process rows, rfix.mjs.
  registerRfixManagerCases()
  // R-FIX-CORE-2 (the 90% create/update bound, delivery's reserve): in-process rows, rfix2.mjs.
  registerRfix2ManagerCases()
  let target
  after(async () => target?.stop())

  const facts = scenario(WORLD.homeLabel, [
    async (boot, f) => {
      const h = await boot()
      f.firstStart = (await h.call('info')).firstStart
      f.patchesA = await h.call('patches')
      f.settingsA = await settingsOf(h)
      // MGR-SET-ST-01: two concurrent page opens, then a third: one manager.
      f.posts = [...await Promise.all([post(h, ROUTE.session), post(h, ROUTE.session)]), await post(h, ROUTE.session)]
      f.getA = await h.request(ROUTE.session)
      f.serviceA = await h.call('managerId')
      const id = f.posts[2].json?.sessionId
      f.managerA = id
      f.presetsA = await h.call('presets', { sessionId: id })
      f.managerTurn = await turnOf(h, id)
      f.ordinary = await newSession(h)
      f.retired = []
      for (const route of RETIRED.api) for (const method of [HTTP.get, HTTP.post]) f.retired.push({ route, method, status: (await h.request(route, { method, ...(method === HTTP.post ? { body: {} } : {}) })).status })
      f.retired.push({ route: RETIRED.embed, method: HTTP.get, status: (await h.request(RETIRED.embed)).status })

      // MGR-REM: the decision-table creates, one call per turn.
      let n = 0
      const started = await h.call('now')
      f.creates = {}
      for (const row of REMINDER.rows) f.creates[row.title] = await callTool(h, id, TOOLS.reminders[0], createArgs(row), ++n)
      f.fired = await waitDelivery(h, id, REMINDER.fire, started)
      f.list1 = await callTool(h, id, TOOLS.reminders[1], {}, ++n)
      const entries = scheduleEntries(f.list1.result?.text ?? '') ?? []
      const idOf = (title) => entries.find((e) => e.title === title)?.id
      f.update = await callTool(h, id, TOOLS.reminders[2], { id: idOf(REMINDER.keep), title: REMINDER.renamed }, ++n)
      f.delete = await callTool(h, id, TOOLS.reminders[3], { id: idOf(REMINDER.deleted) }, ++n)
      f.list2 = await callTool(h, id, TOOLS.reminders[1], {}, ++n)

      // MGR-ID: the id Connect passes, with identity.id unset.
      target = await startFakeTarget()
      // MULTI-0 withdrew `target.url`: the Connect target is added through ui.targets (a record that persists).
      await mutate(h, [set(CONNECT_INPUT.metadataPath, CONNECT_INPUT.metadataUrl)])
      f.targetAdded = await h.call('targetAction', { op: 'add', args: [target.url] })
      h.connectTargetId = f.targetAdded?.targetId
      f.settingsConfigured = await settingsOf(h)
      f.connectA = await waitAgentId(h, (v) => v !== null)

      // MGR-MOD: unset → set → unroutable → unset → set (kept for boot B's activation).
      f.modelUnset = (await turnOf(h, id))[0]?.model ?? null
      await mutate(h, [set(FISHBALL_MODEL.path, MODEL.routable)])
      f.modelSet = await waitModel(h, id, MODEL.routable.model)
      await mutate(h, [set(FISHBALL_MODEL.path, MODEL.unroutable)])
      f.modelUnroutable = await waitModel(h, id, MODEL.dshDefault.model)
      await mutate(h, [set(FISHBALL_MODEL.path, MODEL.routable)])
      await waitModel(h, id, MODEL.routable.model)
      await mutate(h, [unset(FISHBALL_MODEL.path)])
      f.modelUnsetAgain = await waitModel(h, id, MODEL.dshDefault.model)
      await mutate(h, [set(FISHBALL_MODEL.path, MODEL.routable)])
      f.modelBeforeStop = await waitModel(h, id, MODEL.routable.model)

      // MGR-REM-ST-05: a reminder that comes due while DSH is down.
      f.missedCreate = await callTool(h, id, TOOLS.reminders[0], { title: REMINDER.missed.title, prompt: REMINDER.promptOf(REMINDER.missed.title), after_seconds: REMINDER.missed.after_seconds }, ++n)
    },
    async (boot, f) => {
      await sleep(BUDGET.downtimeMs)
      const h = await boot()
      // The target added in boot A is a durable record (MULTI-1 requirement 1): the same id after the restart.
      h.connectTargetId = f.targetAdded?.targetId
      f.firstStartB = (await h.call('info')).firstStart
      f.postB = await post(h, ROUTE.session)
      f.getB = await h.request(ROUTE.session)
      const id = f.postB.json?.sessionId
      f.modelOnActivation = (await turnOf(h, id))[0]?.model ?? null
      await mutate(h, [unset(FISHBALL_MODEL.path)])
      f.modelUnsetB = await waitModel(h, id, MODEL.dshDefault.model)
      f.missedDelivered = await waitDelivery(h, id, REMINDER.missed.title, 0)
      f.listB = await callTool(h, id, TOOLS.reminders[1], {}, 1)
      f.connectB = await waitAgentId(h, (v) => v !== null)
      await mutate(h, [set(IDENTITY.path, IDENTITY.user)])
      f.connectUser = await waitAgentId(h, (v) => v === IDENTITY.user)
      await mutate(h, [unset(IDENTITY.path)])
      f.connectBack = await waitAgentId(h, (v) => v !== IDENTITY.user && v !== null)
      // R-FIX-CORE F09: invalid ids are never used or sent; the id in force stays the previous valid one.
      f.f09 = {}
      for (const [key, value] of Object.entries(IDENTITY.invalid)) {
        const from = (await h.call('logs')).length
        await mutate(h, [set(IDENTITY.path, value)])
        await sleep(BUDGET.applyPollMs)
        f.f09[key] = { connect: await connectAgentId(h), logs: await h.call('logs', { from }) }
      }
      await mutate(h, [set(IDENTITY.path, IDENTITY.user)])
      f.f09.validAfter = await waitAgentId(h, (v) => v === IDENTITY.user)
      await mutate(h, [set(IDENTITY.path, IDENTITY.invalid.dot)])
      await sleep(BUDGET.applyPollMs)
      f.f09.invalidAfterUser = await connectAgentId(h)
      await mutate(h, [set(IDENTITY.path, IDENTITY.longestValid)])
      f.f09.longest = await waitAgentId(h, (v) => v === IDENTITY.longestValid)
      await mutate(h, [set(IDENTITY.path, IDENTITY.blank)])
      f.f09.blank = await waitAgentId(h, (v) => v !== IDENTITY.longestValid && v !== null)
      await mutate(h, [unset(IDENTITY.path)])
    },
  ], { packages: corePackages(), extension: CORE_EXTENSION, env: coreEnv({ profileConfig: NATIVE_MANAGER }) })
  /** The facts, failing the case with the scenario's own error when a step failed before them. */
  const read = async (...keys) => {
    const f = await facts()
    for (const key of keys) if (f[key] === undefined) throw f.error ?? new Error('fact ' + key + ' was not collected')
    return f
  }
  /** One case: `<id> [DSH v] <text>` (an id may carry its row, e.g. 'MGR-SET-EP-04 1'). */
  const name = (id, text) => ({ id, text })
  const test = (n, options, fn) => (typeof options === 'function' ? caseTest(n.id, '', n.text, SYS, options) : caseTest(n.id, '', n.text, { ...SYS, ...options }, fn))

  // ------------------------------------------------------------------ MGR-REM: reminders (DESIGN §20)
  test(name('MGR-REM-EP-01', 'the manager\'s model-visible tools include schedule_create/list/update/delete'), async () => {
    const f = await read('managerTurn')
    const tools = f.managerTurn[0]?.tools ?? []
    for (const tool of TOOLS.reminders) assert.ok(tools.includes(tool), `${tool} missing from the manager's tools: ${tools.join(', ')}`)
  })
  test(name('MGR-REM-EP-02', 'an ordinary new session sees none of core\'s tools (reminders, ask_user, message_user, private skills)'), async () => {
    const f = await read('ordinary')
    assert.notEqual(f.ordinary.sessionId, f.managerA, 'the new session is the manager')
    const tools = f.ordinary.requests[0]?.tools
    assert.ok(tools, 'the ordinary session made no model request')
    assert.deepEqual(tools.filter(isCoreTool), [], 'core tools leaked outside the manager scope')
  })
  test(name('MGR-REM-EP-03', 'the V2 reminder page API is not served (404)'), async () => {
    const f = await read('retired')
    for (const r of f.retired) assert.equal(r.status, RETIRED.missing, `${r.method} ${r.route} answered ${r.status}`)
  })
  for (const row of REMINDER.rows) {
    test(name('MGR-REM-DT-01', `schedule_create ${row.row}: ${row.accepted ? 'created' : 'refused, never listed'}`), async () => {
      const f = await read('creates', 'list1')
      const call = f.creates[row.title]
      assert.ok(call.offered, 'schedule_create was not offered to the manager')
      assert.notEqual(call.result, null, 'no tool result reached the model')
      const titles = titlesOf(f.list1)
      assert.ok(titles, 'schedule_list result is not readable: ' + JSON.stringify(f.list1.result))
      // The 1 s one-shot may already have fired and ended (MGR-REM-ST-01), so it is not read from the list.
      if (row.fires) return assert.ok(f.fired || titles.includes(row.title), 'the accepted one-shot neither fired nor is listed')
      assert.equal(titles.includes(row.title), row.accepted, `listed titles: ${titles.join(', ')}; create result: ${call.result.text}`)
    })
  }
  // V2 T10 "a one-shot task ends": after it fired it is either gone from the list or listed as no longer active.
  test(name('MGR-REM-ST-01', 'a one-shot reminder fires into the manager as a user message, then has ended'), async () => {
    const f = await read('fired', 'list1', 'list2')
    assert.equal(f.fired, true, 'no manager request carried the reminder\'s prompt within the budget')
    const active = entriesOf(f.list1)?.find((e) => e.title === REMINDER.keep)?.status
    const fired = entriesOf(f.list2)?.find((e) => e.title === REMINDER.fire)
    assert.ok(active !== undefined, 'precondition: a scheduled reminder lists a status: ' + f.list1.result?.text)
    assert.ok(fired === undefined || fired.status !== active, 'still active after it fired: ' + JSON.stringify(fired))
  })
  test(name('MGR-REM-ST-02', 'schedule_update renames a listed reminder in place'), async () => {
    const f = await read('update', 'list2')
    const titles = titlesOf(f.list2)
    assert.ok(titles?.includes(REMINDER.renamed), `after update: ${JSON.stringify(f.list2.result)}; update result: ${JSON.stringify(f.update.result)}`)
    assert.equal(titles.includes(REMINDER.keep), false)
  })
  test(name('MGR-REM-ST-03', 'schedule_delete removes a reminder from the list'), async () => {
    const f = await read('delete', 'list2')
    assert.equal(titlesOf(f.list2)?.includes(REMINDER.deleted), false, `after delete: ${JSON.stringify(f.list2.result)}; delete result: ${JSON.stringify(f.delete.result)}`)
  })
  test(name('MGR-REM-ST-04', 'a reminder survives a restart of the same home'), async () => {
    const f = await read('listB')
    assert.ok(titlesOf(f.listB)?.includes(REMINDER.renamed), 'after restart: ' + JSON.stringify(f.listB.result))
  })
  test(name('MGR-REM-ST-05', 'a reminder that came due while DSH was down is delivered after the next start'), async () => {
    const f = await read('missedCreate', 'missedDelivered')
    assert.equal(f.missedDelivered, true)
  })
  // ------------------------------------------------------------------ MGR-SET: the manager singleton and setup
  test(name('MGR-SET-ST-01', 'POST /api/fishball/session twice at once and once more: 200 and one id; GET and the service then answer it'), async () => {
    const f = await read('posts', 'getA')
    for (const p of f.posts) assert.equal(p.status, HTTP.ok, JSON.stringify(p.json ?? p.text))
    const ids = f.posts.map((p) => p.json?.sessionId)
    assert.equal(typeof ids[0], 'string')
    assert.ok(ids[0].length > 0)
    assert.deepEqual(new Set(ids).size, 1, 'ids: ' + ids.join(', '))
    assert.equal(f.getA.status, HTTP.ok)
    assert.equal(f.getA.json?.sessionId, ids[0])
    assert.equal(f.serviceA, ids[0])
  })
  test(name('MGR-SET-ST-02', 'after a restart of the same home, POST then GET answer the same manager id'), async () => {
    const f = await read('postB', 'getB', 'managerA')
    assert.equal(f.firstStartB, false, 'precondition: boot B is not a first start')
    assert.equal(f.postB.json?.sessionId, f.managerA)
    assert.equal(f.getB.json?.sessionId, f.managerA)
  })
  test(name('MGR-SET-EP-01', `the manager runs on core's ${PRESET.fishball} preset, the default`), async () => {
    const f = await read('presetsA')
    // The current DSH reports a session's preset (agentPresets.presetForSession; 0.2.1-rc.5 could not).
    assert.equal(f.presetsA.supported, true, 'precondition: this DSH cannot report a session preset')
    // Ambiguity reported to F-WIRE: 0.2.2-rc.1 records no preset (null) for the manager, so DSH
    // runs it on the default preset. The requirement names the preset it runs on, not a recorded
    // selection, so the effective preset is the oracle: the recorded one, else the default.
    assert.equal(f.presetsA.preset ?? f.presetsA.defaultId, PRESET.fishball, JSON.stringify(f.presetsA))
  })
  test(name('MGR-SET-EP-01b', `the default agent preset is ${PRESET.fishball}`), async () => {
    const f = await read('presetsA')
    assert.equal(f.presetsA.defaultId, PRESET.fishball)
  })
  test(name('MGR-SET-EP-02', 'the manager\'s tools are exactly read, read_image, working_directory plus core\'s own'), async () => {
    const f = await read('managerTurn')
    const tools = f.managerTurn[0]?.tools ?? []
    assert.ok(tools.includes(TOOLS.ask), 'the manager should offer its own nonblocking question tool')
    assert.deepEqual(tools.filter((t) => !isCoreTool(t)).sort(), [...TOOLS.base].sort())
  })
  test(name('MGR-SET-EP-03', 'the persona names session_message and approval_answer and none of the V2 names'), async () => {
    const f = await read('managerTurn')
    const system = f.managerTurn.map((r) => r.system).join('\n')
    for (const word of PERSONA.present) assert.ok(system.includes(word), word + ' missing from the persona')
    for (const word of PERSONA.absent) assert.equal(system.includes(word), false, word + ' still in the persona')
  })

  // ------------------------------------------------------------------ MGR-SET-EP-04: the persona text (F-FIX)
  // The user's decisions of 2026-11-16/17: no ask_agent tool ("不给ask_agent工具"); approval_answer
  // with decision `ask` is refused ("Refuse it"); permission requests become cards ("Permission
  // requests become cards"). Unit level: PERSONA_ROLE, the text Fishball's model reads, imported as a
  // black box (no DSH is booted). EP: a forbidden mention / a required one.
  const persona = async () => {
    const mod = await import(pathToFileURL(PERSONA_FIX.entry).href)
    const role = mod[PERSONA_FIX.export]
    assert.ok(typeof role === 'string' || Array.isArray(role), PERSONA_FIX.export + ' is not a text')
    return Array.isArray(role) ? role.join('\n') : role
  }
  test(name('MGR-SET-EP-04 1', `the persona does not mention ${PERSONA_FIX.absentTool} (no such tool)`), async () => {
    assert.equal((await persona()).includes(PERSONA_FIX.absentTool), false)
  })
  test(name('MGR-SET-EP-04 2', 'the persona does not offer ask as an approval_answer decision (no "ask the session a question")'), async () => {
    const text = await persona()
    assert.deepEqual(PERSONA_FIX.askDecision.map((re) => text.match(re)?.[0]).filter(Boolean), [])
  })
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
  test(name('MGR-SET-EP-04 9', 'only Fishball asks the user: one rule says so, naming the unprefixed ask_user card, the user\'s language and Fishball\'s own words, then question_answer / approval_answer; it mentions the turn-end reminder'), async () => {
    const text = await persona()
    const N = PERSONA_FIX.noDirect
    const rule = text.split(/\n\s*\n/).find((part) => N.onlyYou.test(part)) ?? ''
    assert.ok(rule, 'no rule says only Fishball asks the user')
    expectWords(rule, [new RegExp('\\b' + PERSONA_FIX.askTool + '\\b'), N.unprefixed, N.language, N.ownWords, N.reminder])
    expectWords(text, [/\bquestion_answer\b/, /\bapproval_answer\b/])
  })
  test(name('MGR-SET-EP-04 11', 'H3: one persona line says, for a high-risk allow, first ask the user with your own ask_user card in their language (an approve: true option), then allow citing userApproval; no escalate anywhere'), async () => {
    const text = await persona()
    const H = PERSONA_FIX.highRiskAsk
    const lines = personaLines(text).filter((line) => H.words.every((word) => word.test(line)))
    assert.equal(lines.length >= 1, true, 'no single line names all of ' + H.words.map(String).join(', '))
    assert.ok(lines.some((line) => H.line.test(line)), 'that line does not speak of high risk')
    assert.doesNotMatch(text, /\bescalat\w*/i)
  })
  test(name('MGR-SET-EP-04 10', 'the persona\'s opening identity line is unchanged'), async () => {
    assert.ok(personaLines(await persona()).includes(PERSONA_FIX.noDirect.identityLine), 'the identity line changed')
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
  test(name('MGR-SET-EP-04 5', 'the persona no longer speaks of "an ask event" as the card source'), async () => {
    assert.equal((await persona()).match(PERSONA_FIX.askEvent)?.[0] ?? null, null)
  })
  // WD-PERSONA (the user's decision, 2026-11-22): Watchdog's session start, watchdog-persona.mjs.
  registerWatchdogPersonaCases({ read, name, test })
  // PRESETS-PERSONA (the user, 2026-11-30): session_start's preset comes from presets_list, presets-persona.mjs.
  registerPresetsPersonaCases({ name, test })

  // ------------------------------------------------------------------ MGR-ID: generated identity (R-ID-10, DESIGN §20)
  test(name('MGR-ID-EP-01', 'the first start writes no settings document and saves no identity.id into settings'), async () => {
    const f = await read('patchesA', 'settingsA')
    assert.equal(f.firstStart, true, 'precondition: boot A is the home\'s first start')
    for (const file of f.patchesA.files) if (file.before !== undefined) assert.equal(file.now, file.before, file.file + ' was written at first start')
    assert.equal(f.settingsA?.user?.[IDENTITY.group]?.[IDENTITY.key], undefined, 'identity.id was written to the settings document')
  })
  test(name('MGR-ID-EP-02', 'with identity.id unset, the id core sends (Connect agent_id) is fb- + 16 of [a-z2-7]'), async () => {
    const f = await read('connectA', 'settingsConfigured')
    assert.match(String(f.connectA.agentId), IDENTITY.generated, 'Connect answered ' + JSON.stringify(f.connectA))
    assert.equal(f.settingsConfigured?.user?.[IDENTITY.group]?.[IDENTITY.key], undefined, 'identity.id appeared in the settings document')
  })
  test(name('MGR-ID-ST-01', 'the generated id is the same after a restart of the same home'), async () => {
    const f = await read('connectA', 'connectB')
    assert.equal(f.connectB.agentId, f.connectA.agentId)
  })
  test(name('MGR-ID-ST-02', 'a user-set identity.id overrides the generated id'), async () => {
    const f = await read('connectUser')
    assert.equal(f.connectUser.agentId, IDENTITY.user, 'Connect answered ' + JSON.stringify(f.connectUser))
  })
  test(name('MGR-ID-ST-03', 'identity.id unset again: the kept generated id is used again'), async () => {
    const f = await read('connectBack', 'connectA')
    assert.equal(f.connectBack.agentId, f.connectA.agentId)
  })

  // ------------------------------------------------------------------ RFIX-F09: identity.id validation (R-ID-02)
  for (const [key, value] of Object.entries(IDENTITY.invalid)) {
    test(name('RFIX-F09-EP-01', `${key}: identity.id ${JSON.stringify(value.length > 20 ? value.slice(0, 8) + '…(' + value.length + ')' : value)} is not used or sent; the generated id stays in force; ${IDENTITY.idInvalid} is logged by code only`), async () => {
      const f = await read('f09', 'connectA')
      const got = f.f09[key]
      assert.equal(got.connect.agentId, f.connectA.agentId, 'Connect passed ' + JSON.stringify(got.connect))
      const lines = got.logs.filter((l) => l.text.includes(IDENTITY.idInvalid))
      assert.ok(lines.length >= 1, `no ${IDENTITY.idInvalid} log line: ` + JSON.stringify(got.logs.slice(-5)))
      assert.deepEqual(lines.filter((l) => l.text.includes(value)), [], 'the refused value was logged')
    })
  }
  test(name('RFIX-F09-ST-01', 'a valid user id after invalid ones is used at once'), async () => {
    const f = await read('f09')
    assert.equal(f.f09.validAfter.agentId, IDENTITY.user)
  })
  test(name('RFIX-F09-ST-01', 'an invalid id after a valid user id: the user id stays in force (the previous valid one)'), async () => {
    const f = await read('f09')
    assert.equal(f.f09.invalidAfterUser.agentId, IDENTITY.user)
  })
  test(name('RFIX-F09-BVA-01', 'a 64-character id (the grammar\'s maximum) is valid and used; 65 is refused (EP row long)'), async () => {
    const f = await read('f09')
    assert.equal(f.f09.longest.agentId, IDENTITY.longestValid)
  })
  test(name('RFIX-F09-EP-02', 'a blank identity.id means the generated id'), async () => {
    const f = await read('f09', 'connectA')
    assert.equal(f.f09.blank.agentId, f.connectA.agentId)
  })

  // ------------------------------------------------------------------ MGR-MOD: Fishball's model (DESIGN §20)
  const modelRows = [
    ['MGR-MOD-ST-01', 'model unset: the manager runs on DSH\'s default model', 'modelUnset', MODEL.dshDefault.model],
    ['MGR-MOD-ST-02', 'set to a routable model: the live manager uses it, no restart', 'modelSet', MODEL.routable.model],
    ['MGR-MOD-ST-03', 'set to an unroutable model: DSH\'s default is kept', 'modelUnroutable', MODEL.dshDefault.model],
    ['MGR-MOD-ST-04', 'unset again: DSH\'s default', 'modelUnsetAgain', MODEL.dshDefault.model],
    ['MGR-MOD-ST-05', 'set before a restart: the manager uses it on activation', 'modelOnActivation', MODEL.routable.model],
    ['MGR-MOD-ST-06', 'unset after the restart: DSH\'s default', 'modelUnsetB', MODEL.dshDefault.model],
  ]
  for (const [id, text, key, want] of modelRows) {
    test(name(id, text), async () => {
      const f = await read(key)
      assert.equal(f[key], want)
    })
  }
}
