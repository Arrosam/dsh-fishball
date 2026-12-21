/**
 * PS1 native-open compose regression (fix/project-session-compose), written black-box from the fix's requirements.
 *
 * A Project Session (an ordinary DSH session under the reserved `session-fishball-project-` prefix that the board binds
 * 1:1 to a non-Default Project) must get the Project role setup however DSH opens it. Here DSH opens every session
 * through its OWN session controller, in a real booted standalone DSH (fishball-test-helpers dsh-world, isolated home,
 * scripted model): `sessionController.create` with a named id and preset, and `sessionController.resolveAgent`, the
 * path DSH resumes a session through when the owner (or DSH itself) reopens it after a restart. The harness never
 * calls ctx.agents.resume itself. The task board's own row is disabled; its port is a stand-in registered through
 * fishballInstance.taskPort.register (./ps1-compose/world.mjs), so the case decides when the port appears.
 *
 * Requirements restated (core-observable part):
 * - R1 open before the board is ready: the natively (re)opened Project-prefixed Agent gets the reply safety net at once
 *   (one `plugin:fishball/direct-reply-cutover` record; a completed owner turn whose final step is text-only and sent
 *   no message_user gets a `plugin:fishball/direct-reply` marker {turn, assistantSeq}); core warns that the Project
 *   session is not composed and logs an info diagnostic of the agent/created event naming the session, the start
 *   source, the project (`unresolved`) and the board port (`missing`). A later port registration that resolves the
 *   Project composes the running Agent without reopening it (message_user and core's Project card tools, the Fishball
 *   Project persona instead of only DSH's default prompt), exactly once (withdraw/re-register, another agent/created).
 * - R2 a running uncomposed Agent is composed (a) when the port registers and (b) when the Project lane activation is
 *   handed it (the board's coordinator message to that Project).
 * - R3 unchanged: a session opened while the port is registered and bound is composed at open, once; a non-Project
 *   session (id without the prefix) gets no Project setup, reply fallback or Project warning; an archived Project
 *   session is not composed by the registration sweep.
 * - R4 the fallback of a never-composed Project session: a completed owner turn ending in a text-only step gets the
 *   marker; a turn whose final step is a tool call (stopped by the owner) or that does not complete (model failure)
 *   gets none.
 *
 * One home, two boots, shared by every case: boot 1 persists the sessions (core's main row off, so nothing of core
 * touched them); boot 2 is the restart, where every fact is collected in order. Each case asserts its facts.
 */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { coreEnv, corePackages } from '../support/core-world.mjs'
import { eventsOf, selectedReplies, step } from '../support/direct-reply-oracle.mjs'
import { PSC } from './ps1-compose/names.mjs'

const persona = await importBound(path.join(import.meta.dirname, '..', '..', 'src', 'persona.js'))
const OPTIONS = Object.freeze({ timeout: 900_000 })
const EXTENSION = path.join(import.meta.dirname, 'ps1-compose', 'world.mjs')
const json = (value) => JSON.stringify(value)
const projectSessionId = () => PSC.prefix + randomBytes(16).toString('hex')

/** The sessions: p* Project-prefixed, n* ordinary (n1 the default preset, n2 the Project preset under an ordinary id). */
const S = Object.freeze({
  p1: projectSessionId(), p3: projectSessionId(), p5: projectSessionId(), p6: projectSessionId(), p7: projectSessionId(), p8: projectSessionId(),
  n1: PSC.ordinaryPrefix + randomUUID(), n2: PSC.ordinaryPrefix + randomUUID(),
})
const PRESET = Object.freeze({ n1: undefined })
/** The board's committed Projects (stand-in data). p3 is never bound: its port lookups answer nothing. */
const PROJECT = Object.freeze({ p1: 'p_fbtest_open', p5: 'p_fbtest_bound', p6: 'p_fbtest_archived', p7: 'p_fbtest_second', p8: 'p_fbtest_lane' })
const BOUND = Object.freeze(Object.fromEntries(Object.entries(PROJECT).map(([key, projectId]) => [projectId, S[key]])))
const T = Object.freeze({
  p1Reply: 'fbtest P1 reply before the board', p1Composed: 'fbtest P1 reply after composition', p1Churn: 'fbtest P1 reply after re-registration',
  p5Reply: 'fbtest P5 reply composed at open', ordinary: 'fbtest ordinary final reply',
  r4First: 'fbtest R4 first final', r4Draft: 'fbtest R4 draft before a tool', r4Last: 'fbtest R4 last final',
  laneMessage: 'fbtest coordinator message to the lane Project',
})
const CORE_OFF = Object.freeze({ id: PSC.row.core, disabled: true })
const BOARD_OFF = Object.freeze({ id: PSC.row.board, disabled: true })

const journalOf = (h, sessionId) => h.call('logEvents', { sessionId })
const surfaceOf = (h, sessionId) => h.call('pscSurface', { sessionId })
const turn = (h, sessionId, scripts, text) => h.call('turn', { sessionId, scripts, text })
const typesOf = (journal, type) => eventsOf(journal, type).length
const count = (list, item) => list.filter((value) => value === item).length
const occurrences = (text, needle) => String(text ?? '').split(needle).length - 1
const markerTurns = (journal) => eventsOf(journal, PSC.record.reply).map((event) => event.data.turn)
const turnEnds = (journal) => eventsOf(journal, PSC.event.turnEnd).map((event) => ({ turn: event.data.turn, kind: event.data.reason?.kind }))

async function open(h, sessionId, via = 'resolve', agentPreset) {
  const out = await h.call('pscOpen', { sessionId, via, ...(agentPreset === undefined ? {} : { agentPreset }) })
  assert.equal(out?.ok, true, 'DSH session controller ' + via + ' of ' + sessionId + ': ' + json(out))
  assert.equal(out.sessionId, sessionId, 'the controller opened the named session')
  return out
}

/** Polls `read` until `accept` holds (harness budget); answers the last value read either way. */
async function settle(read, accept, ms = PSC.budget.waitMs) {
  let last
  await until(async () => { last = await read(); return accept(last) }, ms, PSC.budget.pollMs)
  return last
}
const composedTools = (surface) => surface?.tools?.includes(PSC.tool.message) === true
/** A journal once every completed turn's marker had the chance to land (markers follow turn/end). */
const settledJournal = (h, sessionId, wanted) => settle(() => journalOf(h, sessionId), (journal) => markerTurns(journal).length >= wanted, PSC.budget.settleMs + PSC.budget.waitMs * (wanted > 0 ? 1 : 0))

/** Owner stops a turn whose model request `holdAt` is held (the previous scripted step called a tool). */
async function stopAfterTool(h, sessionId, scripts) {
  await h.call('startTurn', { sessionId, scripts, holdAt: scripts.length + 1, text: T.r4Draft })
  assert.ok(await until(() => h.call('held', { sessionId }), PSC.budget.heldMs, PSC.budget.pollMs), 'the turn reached its held model request')
  await h.call('stopTurn', { sessionId })
}

/** Boot 1: persist every session through DSH's own controller with core's main row off (nothing of core ran). */
async function persist(boot, f) {
  const h = await boot({ overlay: [CORE_OFF], env: { [PSC.env.coreOff]: '1' } })
  f.persisted = {}
  for (const [key, sessionId] of Object.entries(S)) {
    const out = await open(h, sessionId, 'create', Object.hasOwn(PRESET, key) ? PRESET[key] : PSC.preset.project)
    f.persisted[key] = { preset: out.preset, types: (await journalOf(h, sessionId)).map((event) => event.type) }
  }
}

/** Boot 2: the restart. Each section is recorded on its own so one failure does not hide the other facts. */
async function restart(boot, f) {
  const h = await boot()
  f.errors = {}
  const section = async (name, fn) => { try { f[name] = await fn() } catch (error) { f.errors[name] = error } }

  await section('cold', async () => ({ live: await h.call('sessions') }))
  // R1: P1 reopened by DSH's controller while no board port is registered.
  await section('p1Open', async () => {
    await open(h, S.p1)
    const journal = await settle(() => journalOf(h, S.p1), (events) => typesOf(events, PSC.record.cutover) > 0, PSC.budget.settleMs)
    return { journal, surface: await surfaceOf(h, S.p1) }
  })
  await section('p1Reply', async () => {
    const requests = await turn(h, S.p1, [step(T.p1Reply)], 'fbtest owner asks P1')
    return { requests, journal: await settledJournal(h, S.p1, 1) }
  })
  // R4: P3 is never composed (the board never binds it).
  await section('r4', async () => {
    await open(h, S.p3)
    await turn(h, S.p3, [step(T.r4First)], 'fbtest owner R4 first')
    await stopAfterTool(h, S.p3, [[...step(T.r4Draft), { tool: PSC.tool.unknown, args: {} }]])
    await turn(h, S.p3, [[{ tool: PSC.tool.unknown, args: {} }], [{ fail: PSC.modelFailure }]], 'fbtest owner R4 failing')
    await turn(h, S.p3, [step(T.r4Last)], 'fbtest owner R4 last')
    return { journal: await settledJournal(h, S.p3, 2) }
  })
  // R3: ordinary sessions (no prefix), one with the default preset and one with the Project preset.
  await section('ordinary', async () => {
    const out = {}
    for (const key of ['n1', 'n2']) {
      await open(h, S[key])
      const requests = await turn(h, S[key], [step(T.ordinary)], 'fbtest owner ordinary')
      await new Promise((resolve) => setTimeout(resolve, PSC.budget.settleMs))
      out[key] = { requests, journal: await journalOf(h, S[key]), surface: await surfaceOf(h, S[key]) }
    }
    return out
  })
  // R3: P6 opened natively, then archived by DSH before the port appears.
  await section('archived', async () => {
    await open(h, S.p6)
    return { archive: await h.call('pscArchive', { sessionId: S.p6 }), surface: await surfaceOf(h, S.p6) }
  })
  // R2b: P8 opened natively; the board will not answer its reverse lookup, so the registration cannot resolve it.
  await section('laneOpen', async () => { await open(h, S.p8); return { surface: await surfaceOf(h, S.p8) } })
  await section('preLogs', async () => h.call('logs'))

  // R1/R2a: the board port registers late; P1 is still the same running Agent.
  const projectsNow = { [PROJECT.p1]: S.p1, [PROJECT.p6]: S.p6, [PROJECT.p8]: S.p8 }
  await section('register', async () => {
    const registered = await h.call('pscRegisterPort', { projects: projectsNow, unresolved: [S.p8] })
    const p1 = await settle(() => surfaceOf(h, S.p1), composedTools)
    await new Promise((resolve) => setTimeout(resolve, PSC.budget.settleMs))
    return { registered, p1, p3: await surfaceOf(h, S.p3), p6: await surfaceOf(h, S.p6), p8: await surfaceOf(h, S.p8) }
  })
  await section('p1Composed', async () => {
    const requests = await turn(h, S.p1, [step(T.p1Composed)], 'fbtest owner asks P1 again')
    return { requests, journal: await settledJournal(h, S.p1, 2) }
  })
  // R1 once: withdraw, re-register (now also binding P5 and P7), and another agent/created (P7 opened natively).
  await section('churn', async () => {
    await h.call('pscWithdrawPort')
    const registered = await h.call('pscRegisterPort', { projects: BOUND, unresolved: [S.p8] })
    await open(h, S.p7)
    const p7 = await settle(() => surfaceOf(h, S.p7), composedTools)
    await new Promise((resolve) => setTimeout(resolve, PSC.budget.settleMs))
    const p1 = await surfaceOf(h, S.p1)
    const requests = await turn(h, S.p1, [step(T.p1Churn)], 'fbtest owner asks P1 a third time')
    return { registered, p1, p7, requests, journal: await settledJournal(h, S.p1, 3) }
  })
  // R3: P5 opened natively while the port is registered and binds it.
  await section('bound', async () => {
    await open(h, S.p5)
    const surface = await settle(() => surfaceOf(h, S.p5), composedTools)
    const requests = await turn(h, S.p5, [step(T.p5Reply)], 'fbtest owner asks P5')
    return { surface, requests, journal: await settledJournal(h, S.p5, 1) }
  })
  // R2b: the Project lane activation is handed the running uncomposed P8 (the board's coordinator message).
  await section('lane', async () => {
    await h.call('ensure')
    // The board's reverse index for P8 becomes readable only now (after the registration sweep ran): the running Agent is
    // still uncomposed when the lane activation is handed it.
    await h.call('pscResolve', { sessionId: S.p8 })
    const before = await surfaceOf(h, S.p8)
    const sent = await h.call('pscMessage', { projectId: PROJECT.p8, text: T.laneMessage })
    const journal = await settle(() => journalOf(h, S.p8), (events) => eventsOf(events, PSC.event.userMessage).some((event) => JSON.stringify(event.data?.content ?? '').includes(T.laneMessage)) && typesOf(events, PSC.event.turnEnd) > 0)
    await h.call('idle', { sessionId: S.p8 })
    const after = await settle(() => surfaceOf(h, S.p8), composedTools)
    return { before, sent, after, journal, requests: await h.call('requests', { sessionId: S.p8 }) }
  })
  await section('archivedAfter', async () => surfaceOf(h, S.p6))
  await section('logs', async () => h.call('logs'))
  await section('portCalls', async () => h.call('pscPortCalls'))
}

const facts = scenario(PSC.label, [persist, restart], {
  packages: corePackages(), extension: EXTENSION, overlay: [BOARD_OFF],
  env: coreEnv({ profileConfig: { wake: { quietWindowSeconds: 0 } } }),
})

/** The facts of `names`, failing with the step's or section's own error when it did not complete. */
async function need(...names) {
  const f = await facts()
  if (f.error) throw f.error
  for (const name of names) {
    if (f.errors?.[name]) throw f.errors[name]
    assert.ok(Object.hasOwn(f, name), 'fact ' + name + ' was collected')
  }
  return f
}

/** Log lines (any logger) of one type whose text names `sessionId`. */
const linesOf = (logs, type, sessionId) => (logs ?? []).filter((line) => line.type === type && line.text.includes(sessionId))

function assertProjectComposed(surface, label) {
  assert.equal(surface?.live, true, label + ': Agent live')
  for (const name of [PSC.tool.message, PSC.tool.card]) assert.ok(surface.tools.includes(name), label + ' has ' + name + ': ' + json(surface.tools))
  assert.equal(new Set(surface.tools).size, surface.tools.length, label + ': every tool registered once: ' + json(surface.tools))
  assert.ok(surface.system.includes(persona.PROJECT_PERSONA_ROLE), label + ': the Fishball Project persona is in the system prompt')
  assert.equal(occurrences(surface.system, persona.PROJECT_PERSONA_ROLE), 1, label + ': the Project persona is composed once')
  assert.equal(surface.system.includes(persona.PERSONA_ROLE), false, label + ': no main persona')
  assert.doesNotMatch(surface.system, PSC.dshDefault, label + ': not only DSH\'s default prompt')
}
function assertNotComposed(surface, label) {
  assert.equal(surface.tools.includes(PSC.tool.message), false, label + ': no message_user: ' + json(surface.tools))
  assert.equal(surface.system.includes(persona.PROJECT_PERSONA_ROLE), false, label + ': no Project persona')
}
/**
 * A model request of a composed Project Agent. An Agent composed after its first request keeps its earlier system
 * prompt in the cached history and DSH appends the change after it (`The following replaces the earlier instructions
 * …`), so the persona must come after any earlier DSH default text, never before it or not at all.
 */
function assertRequestComposed(request, label) {
  assert.ok(request, label + ': a model request was made')
  assert.ok(request.system.includes(persona.PROJECT_PERSONA_ROLE), label + ': the request carries the Project persona')
  assert.equal(occurrences(request.system, persona.PROJECT_PERSONA_ROLE), 1, label + ': the persona once in the request')
  const lastDefault = [...request.system.matchAll(new RegExp(PSC.dshDefault.source, 'gi'))].at(-1)?.index ?? -1
  assert.ok(lastDefault < request.system.indexOf(persona.PROJECT_PERSONA_ROLE), label + ': the persona supersedes DSH\'s default prompt (comes after it)')
  for (const name of [PSC.tool.message, PSC.tool.card]) assert.ok(request.tools.includes(name), label + ': the request declares ' + name)
  assert.equal(count(request.tools, PSC.tool.message), 1, label + ': message_user declared once')
}

test('PSC-R0 precondition: every session was persisted by DSH\'s controller untouched by core, and is cold after the restart', OPTIONS, async () => {
  const f = await need('persisted', 'cold')
  for (const [key, row] of Object.entries(f.persisted)) {
    assert.equal(row.types.includes(PSC.record.cutover), false, key + ': no direct-reply record before core ever saw it')
    if (key !== 'n1') assert.equal(row.preset, PSC.preset.project, key + ': persisted under the Project preset')
  }
  for (const sessionId of Object.values(S)) assert.equal(f.cold.live.includes(sessionId), false, sessionId + ' is cold after the restart')
})

test('PSC-R1-1 native reopen before the board port: the reply safety net is installed at once (one cutover record) and a completed text-only owner turn gets its direct-reply marker', OPTIONS, async () => {
  const f = await need('p1Open', 'p1Reply')
  assert.equal(typesOf(f.p1Open.journal, PSC.record.cutover), 1, 'one direct-reply cutover right after the native open, before any turn')
  assert.equal(typesOf(f.p1Open.journal, PSC.event.turnStart), 0, 'the open itself ran no turn')
  assertNotComposed(f.p1Open.surface, 'P1 before the port (not composed yet)')
  const journal = f.p1Reply.journal
  const ends = turnEnds(journal)
  assert.deepEqual(ends.map((end) => end.kind), [PSC.reason.completed], 'one completed owner turn: ' + json(ends))
  assert.deepEqual(markerTurns(journal), [ends[0].turn], 'the marker names that turn')
  assert.deepEqual(selectedReplies(journal), [[T.p1Reply]], 'the marker selects the final text-only step')
  assert.equal(typesOf(journal, PSC.record.cutover), 1, 'still one cutover after the turn')
})

test('PSC-R1-2 native reopen before the board port: core warns the Project session is not composed and logs the agent/created diagnostic (session, start source, project unresolved, port missing)', OPTIONS, async (t) => {
  const f = await need('preLogs')
  const warns = linesOf(f.preLogs, PSC.log.warn, S.p1)
  assert.ok(warns.some((line) => PSC.notComposed.test(line.text)), 'a warning names P1 as not composed: ' + json(warns))
  const infos = linesOf(f.preLogs, PSC.log.info, S.p1).filter((line) => line.text.includes(PSC.diagnostic.unresolved) && line.text.includes(PSC.diagnostic.missing))
  assert.ok(infos.length > 0, 'an info diagnostic names P1, the unresolved project and the missing port: ' + json(linesOf(f.preLogs, PSC.log.info, S.p1)))
  t.diagnostic('warn: ' + json(warns.map((line) => line.text)))
  t.diagnostic('info: ' + json(infos.map((line) => line.text)))
})

test('PSC-R1-3/R2a the board port registered later composes the running uncomposed Agent without reopening it: message_user, the Project card tool, the Project persona; its next reply still gets a marker', OPTIONS, async () => {
  const f = await need('p1Open', 'register', 'p1Composed')
  assert.deepEqual(f.register.registered, { ok: true }, 'the stand-in port registered')
  assert.equal(f.register.p1.same, true, 'P1 is still the Agent DSH opened: no reopen')
  assertProjectComposed(f.register.p1, 'P1 after the port registered')
  const [request] = f.p1Composed.requests
  assertRequestComposed(request, 'P1 first request after composition')
  const journal = f.p1Composed.journal
  const last = turnEnds(journal).at(-1)
  assert.equal(last.kind, PSC.reason.completed, 'the owner turn after composition completed')
  assert.ok(markerTurns(journal).includes(last.turn), 'its text-only final reply (no message_user) still gets a marker: ' + json(markerTurns(journal)))
  assert.deepEqual(selectedReplies(journal), [[T.p1Reply], [T.p1Composed]], 'both owner replies are selected, in order')
  assert.equal(typesOf(journal, PSC.record.cutover), 1, 'composition adds no second cutover')
})

test('PSC-R1-4 composed exactly once: withdrawing and re-registering the port and another agent/created duplicate no tool, persona or cutover', OPTIONS, async () => {
  const f = await need('churn')
  assert.deepEqual(f.churn.registered, { ok: true }, 'the port registered again after its withdrawal')
  assert.equal(f.churn.p1.same, true, 'P1 is still the same Agent')
  assertProjectComposed(f.churn.p1, 'P1 after withdraw/re-register and another open')
  assert.equal(count(f.churn.p1.tools, PSC.tool.message), 1, 'message_user once')
  assert.equal(count(f.churn.p1.tools, PSC.tool.card), 1, 'ask_user once')
  assertRequestComposed(f.churn.requests[0], 'P1 request after the churn')
  const journal = f.churn.journal
  assert.equal(typesOf(journal, PSC.record.cutover), 1, 'still exactly one cutover record')
  const completed = turnEnds(journal).filter((end) => end.kind === PSC.reason.completed).map((end) => end.turn)
  assert.deepEqual(markerTurns(journal), completed, 'exactly one marker per completed owner turn (no duplicate listener)')
  assert.deepEqual(selectedReplies(journal), [[T.p1Reply], [T.p1Composed], [T.p1Churn]])
  assertProjectComposed(f.churn.p7, 'P7 opened natively while bound (the other agent/created)')
})

test('PSC-R2b the Project lane activation handed a running uncomposed Agent composes it instead of returning it uncomposed', OPTIONS, async () => {
  const f = await need('laneOpen', 'register', 'lane')
  assertNotComposed(f.laneOpen.surface, 'P8 opened natively before the port')
  assertNotComposed(f.register.p8, 'P8 after a registration whose board could not resolve it yet')
  assertNotComposed(f.lane.before, 'P8 still uncomposed right before the lane activation')
  assert.equal(f.lane.sent?.ok, true, 'the board message call returned: ' + json(f.lane.sent))
  assert.equal(f.lane.sent.value?.ok, true, 'the coordinator message is accepted for the lane Project: ' + json(f.lane.sent.value))
  assert.equal(f.lane.after.same, true, 'P8 is still the Agent DSH opened')
  assertProjectComposed(f.lane.after, 'P8 after the lane activation')
  const delivered = eventsOf(f.lane.journal, PSC.event.userMessage).filter((event) => JSON.stringify(event.data?.content ?? '').includes(T.laneMessage))
  assert.equal(delivered.length, 1, 'the coordinator message reached P8 once (not left awaiting binding)')
  assertRequestComposed(f.lane.requests.at(-1), 'P8 request after the lane activation')
})

test('PSC-R3-1 a Project session opened natively while the port is registered and binds it is composed at open, once, with the reply safety net and no not-composed warning', OPTIONS, async () => {
  const f = await need('bound', 'logs')
  assertProjectComposed(f.bound.surface, 'P5 composed at open')
  assert.equal(count(f.bound.surface.tools, PSC.tool.message), 1, 'message_user once')
  assertRequestComposed(f.bound.requests[0], 'P5 first request')
  const journal = f.bound.journal
  assert.equal(typesOf(journal, PSC.record.cutover), 1, 'one cutover record')
  assert.deepEqual(selectedReplies(journal), [[T.p5Reply]], 'its completed text-only owner reply gets a marker')
  assert.deepEqual(linesOf(f.logs, PSC.log.warn, S.p5).filter((line) => PSC.notComposed.test(line.text)), [], 'no not-composed warning for a bound session')
})

test('PSC-R3-2 a non-Project session (id without the prefix; default or Project preset) gets no Project setup, no reply fallback and no Project warning', OPTIONS, async () => {
  const f = await need('ordinary', 'logs')
  for (const key of ['n1', 'n2']) {
    const { journal, surface, requests } = f.ordinary[key]
    assert.deepEqual(turnEnds(journal).map((end) => end.kind), [PSC.reason.completed], key + ': one completed text-only owner turn')
    assert.equal(typesOf(journal, PSC.record.cutover), 0, key + ': no direct-reply cutover')
    assert.deepEqual(markerTurns(journal), [], key + ': no direct-reply marker')
    assertNotComposed(surface, key)
    assert.equal(requests[0]?.system.includes(persona.PROJECT_PERSONA_ROLE), false, key + ': its model request has no Project persona')
    assert.deepEqual(linesOf(f.logs, PSC.log.warn, S[key]), [], key + ': no warning names it')
  }
})

test('PSC-R3-3 an archived Project session is not composed by the port-registration sweep', OPTIONS, async () => {
  const f = await need('archived', 'register', 'archivedAfter')
  assert.equal(f.archived.archive?.ok, true, 'DSH archived P6: ' + json(f.archived.archive))
  assert.equal(f.archived.archive.archived, true, 'P6 is in DSH\'s archive set')
  for (const [label, surface] of [['after the first registration', f.register.p6], ['after re-registration', f.archivedAfter]]) {
    if (surface.live) assertNotComposed(surface, 'archived P6 ' + label)
  }
  assert.equal(f.register.p6.live || f.archivedAfter.live, true, 'precondition: the archived Agent stayed live for the sweep to see it')
})

test('PSC-R4 a never-composed Project session: completed text-only owner turns get the marker; a turn ending on a tool call (owner Stop) or a failed turn gets none', OPTIONS, async () => {
  const f = await need('r4', 'register')
  const journal = f.r4.journal
  const ends = turnEnds(journal)
  assert.equal(ends.length, 4, 'four owner turns ended: ' + json(ends))
  const [first, stopped, failed, last] = ends
  assert.equal(first.kind, PSC.reason.completed)
  assert.notEqual(stopped.kind, PSC.reason.completed, 'the stopped turn did not complete')
  const stoppedAssistant = eventsOf(journal, PSC.event.assistant).filter((event) => event.data.turn === stopped.turn).at(-1)
  assert.ok(stoppedAssistant?.data.message.content.some((block) => block.type !== PSC.textBlock), 'precondition: the stopped turn\'s final step holds a tool call')
  assert.notEqual(failed.kind, PSC.reason.completed, 'the failing turn did not complete')
  assert.equal(last.kind, PSC.reason.completed)
  assert.deepEqual(markerTurns(journal), [first.turn, last.turn], 'markers only for the two completed text-only turns')
  assert.deepEqual(selectedReplies(journal), [[T.r4First], [T.r4Last]])
  assert.equal(typesOf(journal, PSC.record.cutover), 1, 'one cutover record')
  assertNotComposed(f.register.p3, 'P3 (never bound) after the port registered')
})