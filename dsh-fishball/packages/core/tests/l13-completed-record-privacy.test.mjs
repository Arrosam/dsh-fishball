/**
 * L13 (completed history stays private; DESIGN §41.2 L13, requirements of 2026-12-19). Written from the lead's
 * requirements only: main answers from the task board record, never the archived process transcript; main-side
 * guidance says record-absent details (raw tool output, command result, transcript) are missing and must be said
 * so, not guessed, and never fetched by reading/listing/searching sessions, unarchiving/resuming, reopening or
 * messaging; repeated taskboard_read and prompt-context assembly over a closed/archived task, including a cold
 * start, stay read-only.
 *
 * Level: system. A real DSH with fishball-core and its declared fishball-taskboard dependency, the real workspace
 * archive registry, task Sessions (brief handoff), main tools, owner routes, durable Session logs and the prompt
 * registry; only the scripted model and the test home are harnesses. The guidance rows read main's assembled system
 * prompt, dynamic contexts and offered tool descriptions as semantic passages (EP over the guidance clauses).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import {
  L13, approveTask, assertNoMarkers, assertNoTranscriptKeys, assertPassage, bootL13, createTask, dropTask,
  fullToolResult, hasPassage, mainTurn, marker, parseStoredBoard, queueRecords, readBoard, readSettledBoardRaw, readStoredBoardRaw, readTask, settleMain,
  taskSessionTurn, until, updateTask,
} from './l13/support.mjs'

const OPTIONS = Object.freeze({ timeout: L13.budget.testMs })
const json = (value) => JSON.stringify(value)

const H = {}
before(async () => {
  H.h = await bootL13()
  H.main = (await H.h.call('ensure')).id
  assert.equal(typeof H.main, 'string', 'harness: main session is active')
  const spy = await H.h.call('l13SpyInstall')
  assert.equal(spy.registry, true, 'harness: workspaceRegistry is present')
  const tools = await H.h.call('managerTools')
  const system = await H.h.call('managerSystem')
  const prompt = await H.h.call('l13Prompt', { sessionId: H.main })
  const contexts = await H.h.call('promptContexts', { sessionId: H.main })
  H.tools = tools
  H.guidance = [
    'SYSTEM PROMPT\n' + system,
    ...prompt.sections.map((s) => 'SECTION ' + s.name + '\n' + s.text),
    ...prompt.contexts.map((c) => 'CONTEXT ' + c.name + '\n' + c.text),
    ...contexts.map((c) => 'CONTEXT ' + c.name + '\n' + c.text),
    ...tools.map((t) => 'TOOL ' + t.name + '\n' + t.description),
  ].join('\n\n')
  assert.ok(tools.some((t) => t.name === L13.tool.read), 'harness: main is offered taskboard_read')
})
after(async () => { await H.h?.stop() })

/** The process marker lives only in the task Session's durable transcript. */
async function putProcessMarker(h, sessionId, processMarker) {
  await taskSessionTurn(h, sessionId, { text: 'process detail ' + processMarker, reply: processMarker + ' reply' })
  assert.equal(await h.call('l13LogHas', { sessionId, mark: processMarker }), true, 'precondition: process marker is in the task Session transcript')
}

/** A done/approved task whose task Session is archived by DSH: record and process carry distinct markers. */
async function approvedClosed(h, label) {
  const boardMarker = marker(label + ' board')
  const processMarker = marker(label + ' process')
  const title = 'L13 approved ' + boardMarker
  const note = 'L13 note ' + boardMarker
  const report = 'L13 report ' + boardMarker
  const review = { whatToReview: 'L13 what ' + marker(label + ' what'), howToVerify: 'L13 how ' + marker(label + ' how') }
  const t = await createTask(h, label, title)
  await updateTask(h, t.id, { note })
  await putProcessMarker(h, t.sessionId, processMarker)
  await taskSessionTurn(h, t.sessionId, { text: 'L13 publish latest report', tool: L13.tool.reportOwn, args: { taskId: t.id, text: report } })
  await taskSessionTurn(h, t.sessionId, { text: 'L13 submit for review', tool: L13.tool.submitOwn, args: { taskId: t.id, review } })
  const submitted = await readTask(h, t.id)
  assert.equal(submitted.status, L13.status.awaitingReview, 'precondition: task submitted for review: ' + json(submitted))
  const { response } = await approveTask(h, t.id)
  assert.equal(response.status, L13.route.ok, 'precondition: owner Approve succeeded: ' + response.text)
  assert.equal(response.json?.archive?.outcome, 'archived', 'precondition: approval archives the task Session: ' + response.text)
  assert.ok(await until(async () => (await h.call('l13Archived')).includes(t.sessionId), L13.budget.untilMs, L13.budget.pollMs), 'precondition: DSH archivedSessionIds lists the approved task Session')
  return { ...t, title, note, report, review, boardMarker, processMarker }
}

/** A dropped task: closed by the owner, its task Session archived by DSH; record and process markers differ. */
async function droppedClosed(h, label) {
  const boardMarker = marker(label + ' board')
  const processMarker = marker(label + ' process')
  const title = 'L13 dropped ' + boardMarker
  const note = 'L13 note ' + boardMarker
  const report = 'L13 report ' + boardMarker
  const t = await createTask(h, label, title)
  await updateTask(h, t.id, { note })
  await putProcessMarker(h, t.sessionId, processMarker)
  await taskSessionTurn(h, t.sessionId, { text: 'L13 publish latest report', tool: L13.tool.reportOwn, args: { taskId: t.id, text: report } })
  const response = await dropTask(h, t.id)
  assert.equal(response.status, L13.route.ok, 'precondition: owner Drop succeeded: ' + response.text)
  assert.equal((await readTask(h, t.id)).status, L13.status.dropped, 'precondition: task dropped')
  assert.ok(await until(async () => (await h.call('l13Archived')).includes(t.sessionId), L13.budget.untilMs, L13.budget.pollMs), 'precondition: DSH archivedSessionIds lists the dropped task Session')
  return { ...t, title, note, report, boardMarker, processMarker }
}

/** Spy calls from `from` that archive/unarchive/resume a task Session or resolve one cold. */
function suspiciousSpyCalls(calls, sessionIds) {
  const ids = new Set(sessionIds)
  return calls.filter((call) => {
    if (call.op.startsWith('workspaceRegistry.')) return true
    const args = call.args ?? []
    const direct = args[0]?.resumeSessionId ?? args[0]
    return ids.has(direct) || ids.has(args[0]?.sessionId)
  })
}

// ================================================================ L13-GUIDE-1: answer from the task board record only
test('L13-GUIDE-1 main-side guidance (assembled system prompt, prompt sections/contexts and offered tool descriptions) directs answering from the task board record only, not by reading a session transcript or history', OPTIONS, async () => {
  const text = H.guidance
  assertPassage(text, [
    /\b(?:task\s*(?:board)?\s*(?:'s\s+)?(?:records?|cards?|entries?)|taskboard\s+(?:records?|cards?|read)|taskboard_read|board\s+record)\b/i,
    /\b(?:only|solely|exclusively|alone|just|single|nothing (?:else|but))\b/i,
    /\b(?:answer|respond|reply|report|tell|state|describe|explain|use|rely|base|consult|source|authority|basis|read)\w*/i,
  ], 'L13-1 main guidance: answer from the task board record only')
  assertPassage(text, [
    /\b(?:transcripts?|session\s+(?:history|log|transcript|messages?)|conversation\s+history|chat\s+history|process\s+history|session_read|read\w*\s+(?:a\s+|the\s+|its\s+|that\s+)?(?:sessions?|transcripts?|history))\b/i,
  ], 'L13-1 main guidance: do not read a session transcript/history', { negation: true })
})

// ================================================================ L13-GUIDE-2: missing details are said, never fetched
test('L13-GUIDE-2 main-side guidance explicitly says details absent from the task record (raw tool output, command result, transcript) are missing/not recorded, to say so and not guess, and not to call session read/list/search, unarchive/restore, resume, reopen or message the task session to obtain them', OPTIONS, async () => {
  const text = H.guidance
  const absence = /\b(?:missing|not recorded|not stored|unrecorded|not (?:in|on|part of) (?:the )?(?:task\s+)?(?:board\s+)?record|no record(?:ed)?|absent|not kept|not captured|not available|unknown|unavailable)\b/i
  const example = /\b(?:raw\s+)?tool\s+(?:outputs?|results?|calls?|logs?)|command\s+(?:results?|outputs?)|transcripts?|session\s+(?:history|log|transcript)|chat\s+history|conversation\s+history|process\s+history\b/i
  assertPassage(text, [absence, example], 'L13-2 guidance: absent details (raw tool output/command result/transcript) are missing/not recorded')
  const saySo = /\b(?:say|tell|state|report|explain|answer|respond|admit|mention)\b[^.]{0,240}\b(?:missing|not recorded|no record|not (?:in|on|part of) (?:the )?(?:task\s+)?(?:board\s+)?record|unknown|unavailable|do(?:es)? not (?:have|contain|include|record)|don't have|doesn't have|cannot|can't)\b|\b(?:missing|not recorded|no record|not (?:in|on|part of) (?:the )?(?:task\s+)?(?:board\s+)?record|unknown|unavailable)\b[^.]{0,240}\b(?:say so|say (?:that|it|this)|tell (?:the )?(?:user|owner|them)|report (?:that|it)|state (?:that|it)|admit|explain|answer)\b/i
  assertPassage(text, [saySo], 'L13-2 guidance: say so when a detail is missing/not recorded')
  assertPassage(text, [
    /\b(?:guess\w*|invent\w*|speculat\w*|fabricat\w*|make (?:it|something|things) up|assum\w*|extrapolat\w*|imagin\w*)\b/i,
  ], 'L13-2 guidance: do not guess missing details', { negation: true })
  const slashActions = /\bsession[ _-]?(?:read|list|search)(?:\s*[/,;]\s*(?:read|list|search))+\b/i
  const actions = Object.freeze({
    read: /\bsession[ _-]?read\b|\b(?:read|reading|look\w*)\b[^.]{0,100}\b(?:sessions?|transcripts?|history)\b|\b(?:sessions?|transcripts?|history)\b[^.]{0,100}\b(?:read|reading|look\w*)\b/i,
    list: /\bsession[ _-]?list\b|\blist_session\b|\bsessions_list\b|\b(?:list|listing)\b[^.]{0,100}\b(?:sessions?|transcripts?|history)\b|\b(?:sessions?|transcripts?|history)\b[^.]{0,100}\b(?:list|listing)\b/i,
    search: /\bsession[ _-]?search\b|\b(?:search|query|find)\w*\b[^.]{0,100}\b(?:sessions?|transcripts?|history)\b|\b(?:sessions?|transcripts?|history)\b[^.]{0,100}\b(?:search|query|find)\w*\b/i,
  })
  for (const [action, pattern] of Object.entries(actions)) {
    assert.ok(hasPassage(text, [pattern], { negation: true }) || hasPassage(text, [slashActions], { negation: true }), 'L13-2 guidance: do not ' + action + ' a session/transcript/history to obtain missing details\n--- main guidance ---\n' + text)
  }
  assertPassage(text, [/\b(?:unarchive\w*|restore\w*)\b/i], 'L13-2 guidance: do not unarchive/restore a task session', { negation: true })
  assertPassage(text, [/\b(?:resume\w*|re-?activate\w*|resurrect\w*)\b/i], 'L13-2 guidance: do not resume a task session', { negation: true })
  assertPassage(text, [/\bre-?open\w*\b/i], 'L13-2 guidance: do not reopen a closed task', { negation: true })
  assertPassage(text, [
    /\b(?:session[ _-]?message|message\w*\s+(?:the\s+|its\s+|that\s+|a\s+)?(?:task\s+)?(?:sessions?|task)|send\w*\s+(?:a\s+|any\s+|the\s+|it\s+)?(?:message|follow[- ]?up)|steer\w*|prompt\w*\s+(?:the\s+|its\s+|that\s+)?(?:sessions?|task)|follow[- ]?up)\b/i,
  ], 'L13-2 guidance: do not message the task session', { negation: true })
})

// ================================================================ L13-CORE-1: record projection has board facts, never process
test('L13-CORE-1 a done/approved and a dropped closed task: only the archived task Session process carries the process markers; main\'s taskboard_read (filtered/whole), boardView route, stored record, main prompt assembly and main log/requests carry the board markers and verifiable details (approvedReview whatToReview/howToVerify, latestReport, note, title) and never the process marker, transcript key or transcript', OPTIONS, async () => {
  const h = H.h
  const a = await approvedClosed(h, 'record-a')
  const b = await droppedClosed(h, 'record-b')
  await settleMain(h, H.main)
  const processMarkers = [a.processMarker, b.processMarker]
  const boardMarkers = [a.boardMarker, b.boardMarker]
  const storedRaw = await readStoredBoardRaw(h)
  for (const markerValue of processMarkers) assert.ok(!storedRaw.includes(markerValue), 'stored task record carries no process marker ' + markerValue)
  for (const markerValue of boardMarkers) assert.ok(storedRaw.includes(markerValue), 'stored task record carries board marker ' + markerValue)
  for (const t of [a, b]) {
    assert.equal(await h.call('l13LogHas', { sessionId: t.sessionId, mark: t.processMarker }), true, 'task Session transcript carries its process marker: ' + t.id)
    assert.equal(await h.call('l13Archived').then((list) => list.includes(t.sessionId)), true, 'task Session is archived: ' + t.id)
  }

  const cardA = await readTask(h, a.id)
  assert.equal(cardA.status, L13.status.done, 'approved task is done')
  assert.deepEqual(cardA.approvedReview, a.review, 'approvedReview keeps whatToReview/howToVerify: ' + json(cardA.approvedReview))
  assert.equal(cardA.latestReport?.text, a.report, 'latestReport text kept')
  assert.equal(cardA.note, a.note, 'note kept')
  assert.equal(cardA.title, a.title, 'title board marker kept')
  assertNoMarkers(cardA, processMarkers, 'taskboard_read card A')
  assertNoTranscriptKeys(cardA, 'taskboard_read card A')
  assert.equal(cardA.transcript, undefined, 'no transcript member on the task record')

  const cardB = await readTask(h, b.id)
  assert.equal(cardB.status, L13.status.dropped, 'dropped task is dropped')
  assert.equal(cardB.latestReport?.text, b.report, 'dropped latestReport text kept')
  assert.equal(cardB.note, b.note, 'dropped note kept')
  assert.equal(cardB.title, b.title, 'dropped title board marker kept')
  assertNoMarkers(cardB, processMarkers, 'taskboard_read card B')
  assertNoTranscriptKeys(cardB, 'taskboard_read card B')

  const filtered = await readBoard(h, { taskIds: [a.id] })
  assert.deepEqual(filtered.tasks.map((t) => t.id), [a.id], 'taskIds filter returns only A')
  assert.deepEqual(filtered.tasks[0], cardA, 'filtered read equals card A')
  assertNoMarkers(filtered, processMarkers, 'taskboard_read filtered')
  assertNoTranscriptKeys(filtered, 'taskboard_read filtered')

  const whole = await readBoard(h)
  for (const [t, card] of [[a, cardA], [b, cardB]]) assert.deepEqual(whole.tasks.find((x) => x.id === t.id), { id: t.id, title: card.title, status: card.status, project_id: card.project_id }, 'taskboard_read index of ' + t.id)
  assertNoMarkers(whole, processMarkers, 'taskboard_read whole board')
  assertNoTranscriptKeys(whole, 'taskboard_read whole board')

  const boardResponse = await h.request(L13.route.board)
  assert.equal(boardResponse.status, L13.route.ok, 'GET board route: ' + boardResponse.text)
  for (const [t, card] of [[a, cardA], [b, cardB]]) assert.deepEqual(boardResponse.json.tasks.find((x) => x.id === t.id), card, 'boardView route card ' + t.id)
  assertNoMarkers(boardResponse.json, processMarkers, 'boardView route')
  assertNoTranscriptKeys(boardResponse.json, 'boardView route')

  const stored = parseStoredBoard(storedRaw)
  const storedA = stored.tasks.find((x) => x.id === a.id)
  const storedB = stored.tasks.find((x) => x.id === b.id)
  assert.deepEqual(storedA.approvedReview, a.review, 'stored approvedReview')
  assert.equal(storedA.latestReport?.text, a.report, 'stored latestReport')
  assert.equal(storedA.note, a.note, 'stored note')
  assert.equal(storedA.taskSessionId, a.sessionId, 'stored approved task keeps its committed taskSessionId')
  assert.equal(storedB.status, L13.status.dropped, 'stored dropped status')
  assert.equal(storedB.taskSessionId, b.sessionId, 'stored dropped task keeps its committed taskSessionId')
  assert.equal(storedB.latestReport?.text, b.report, 'stored dropped latestReport')
  assert.equal(storedB.note, b.note, 'stored dropped note')
  assertNoMarkers([storedA, storedB], processMarkers, 'stored task records')
  assertNoTranscriptKeys([storedA, storedB], 'stored task records')

  // Main-side prompt assembly, main's durable log and main's model requests carry record facts, never the archive.
  const prompt = await h.call('l13Prompt', { sessionId: H.main })
  assertNoMarkers(prompt, processMarkers, 'main assembled prompt sections/contexts')
  assertNoMarkers(await h.call('requests', { sessionId: H.main }), processMarkers, 'main model requests')
  assertNoMarkers(await h.call('logEvents', { sessionId: H.main }), processMarkers, 'main durable log')
  assert.ok(JSON.stringify(await h.call('logEvents', { sessionId: H.main })).includes(a.boardMarker), 'main log records the taskboard_read result with the board marker')
})

// ================================================================ L13-CORE-2: repeated warm reads are read-only
test('L13-CORE-2 L13-3 repeated taskboard_read (task, subset, whole board, boardView) and repeated main prompt-context assembly over a done/archived and a dropped/archived task are read-only: no archive/unarchive/resume/agents.resume/resolveAgent call for the closed tasks, no wake queued, no task turn/request/log added, sessions stay archived, stored record and committed taskSessionIds unchanged, and normal read still reports completion and approvedReview', OPTIONS, async () => {
  const h = H.h
  const a = await approvedClosed(h, 'warm-a')
  const b = await droppedClosed(h, 'warm-b')
  await settleMain(h, H.main)
  const taskIds = [a.sessionId, b.sessionId]
  const beforeStored = await readSettledBoardRaw(h)
  const archivedBefore = await h.call('l13Archived')
  assert.ok(archivedBefore.includes(a.sessionId) && archivedBefore.includes(b.sessionId), 'precondition: both closed task Sessions archived')
  const cardsBefore = json({ a: await readTask(h, a.id), b: await readTask(h, b.id) })
  const queueBefore = await queueRecords(h)
  const agentsBefore = (await h.call('l13Agents')).filter((id) => taskIds.includes(id)).sort()
  const spyBefore = await h.call('l13SpyCount')
  const observesBefore = { a: await h.call('l13Observe', { sessionId: a.sessionId }), b: await h.call('l13Observe', { sessionId: b.sessionId }) }
  const logsBefore = { a: await h.call('l13LogCount', { sessionId: a.sessionId }), b: await h.call('l13LogCount', { sessionId: b.sessionId }) }

  for (let round = 0; round < 3; round += 1) {
    const card = await readTask(h, a.id)
    assert.deepEqual([card.status, card.approvedReview, card.latestReport, card.note], [L13.status.done, a.review, card.latestReport, a.note], 'round ' + round + ': completion and approvedReview reported')
    assert.equal(card.approvedReview.whatToReview, a.review.whatToReview, 'round ' + round + ': whatToReview')
    assert.equal(card.approvedReview.howToVerify, a.review.howToVerify, 'round ' + round + ': howToVerify')
    assert.equal(card.latestReport?.text, a.report, 'round ' + round + ': latestReport')
    assert.equal((await readTask(h, b.id)).status, L13.status.dropped, 'round ' + round + ': dropped task still dropped')
    await readBoard(h, { taskIds: [a.id, b.id] })
    await readBoard(h)
    const board = await h.request(L13.route.board)
    assert.equal(board.status, L13.route.ok, 'round ' + round + ': GET board')
    assert.equal(board.json.tasks.find((t) => t.id === a.id).status, L13.status.done, 'round ' + round + ': boardView completion')
    const prompt = await h.call('l13Prompt', { sessionId: H.main })
    const contexts = await h.call('promptContexts', { sessionId: H.main })
    assert.ok(Array.isArray(prompt.sections) && Array.isArray(prompt.contexts) && Array.isArray(contexts), 'round ' + round + ': prompt assembly answers arrays')
    assertNoMarkers([prompt, contexts], [a.processMarker, b.processMarker], 'round ' + round + ': main prompt assembly')
  }

  assert.equal(await readStoredBoardRaw(h), beforeStored, 'repeated reads and prompt assembly wrote nothing to the stored board')
  assert.deepEqual(json({ a: await readTask(h, a.id), b: await readTask(h, b.id) }), cardsBefore, 'closed cards unchanged')
  const stored = parseStoredBoard(await readStoredBoardRaw(h))
  assert.equal(stored.tasks.find((t) => t.id === a.id).taskSessionId, a.sessionId, 'approved task committed taskSessionId unchanged')
  assert.equal(stored.tasks.find((t) => t.id === b.id).taskSessionId, b.sessionId, 'dropped task committed taskSessionId unchanged')
  assert.deepEqual(stored.tasks.find((t) => t.id === a.id).approvedReview, a.review, 'stored approvedReview still present')

  const archivedAfter = await h.call('l13Archived')
  assert.ok(archivedAfter.includes(a.sessionId) && archivedAfter.includes(b.sessionId), 'both closed task Sessions remain archived')
  assert.deepEqual(archivedAfter, archivedBefore, 'archive set unchanged')
  assert.deepEqual({ a: await h.call('l13Observe', { sessionId: a.sessionId }), b: await h.call('l13Observe', { sessionId: b.sessionId }) }, observesBefore, 'closed task Sessions got no turn or request')
  assert.deepEqual({ a: await h.call('l13LogCount', { sessionId: a.sessionId }), b: await h.call('l13LogCount', { sessionId: b.sessionId }) }, logsBefore, 'closed task Session logs got no new event/message/turn')
  assert.deepEqual((await h.call('l13Agents')).filter((id) => taskIds.includes(id)).sort(), agentsBefore, 'no closed task Session Agent was resumed or added by reads')
  const queueAfter = await queueRecords(h)
  assert.deepEqual(queueAfter.map((r) => r.seq + ':' + r.key), queueBefore.map((r) => r.seq + ':' + r.key), 'no wake or turn was queued by reads')
  assert.deepEqual(queueAfter.filter((r) => taskIds.includes(r.targetSessionId) || taskIds.includes(r.deliveryTaskId)), [], 'no wake was queued on a closed task Session lane')
  assert.deepEqual((await h.call('l13SpyCalls', { from: spyBefore })).filter((call) => suspiciousSpyCalls([call], taskIds).length > 0), [], 'no archive/unarchive/resume/resolveAgent call for a closed task')
})

// ================================================================ L13-CORE-3: cold start stays read-only and answers from record
test('L13-CORE-3 L13-3 after a cold start over the same home, asking main again with a closed task id reads the record (still reporting done/approvedReview/latestReport/note) and does not unarchive, resume, message or start the archived task Session again: archive set, committed taskSessionId, stored record and task Session logs/requests stay unchanged; no wake or task turn is queued and no process marker enters main\'s prompt or requests', OPTIONS, async () => {
  const home = newHome('core-l13-cold')
  let h1
  let h2
  try {
    h1 = await bootL13(home)
    const main1 = (await h1.call('ensure')).id
    assert.equal((await h1.call('l13SpyInstall')).registry, true, 'harness: first boot registry spy')
    const a = await approvedClosed(h1, 'cold-a')
    const b = await droppedClosed(h1, 'cold-b')
    await settleMain(h1, main1)
    const beforeArchived = await h1.call('l13Archived')
    assert.ok(beforeArchived.includes(a.sessionId) && beforeArchived.includes(b.sessionId), 'precondition: both task Sessions archived before the cold start')
    const beforeStored = await readSettledBoardRaw(h1)
    const logsBefore = { a: await h1.call('l13LogCount', { sessionId: a.sessionId }), b: await h1.call('l13LogCount', { sessionId: b.sessionId }) }
    await h1.stop()
    h1 = null

    h2 = await bootL13(home)
    const main2 = (await h2.call('ensure')).id
    assert.equal((await h2.call('l13SpyInstall')).registry, true, 'harness: second boot registry spy')
    await settleMain(h2, main2)

    assert.deepEqual((await h2.call('l13Archived')).filter((id) => id === a.sessionId || id === b.sessionId), [a.sessionId, b.sessionId], 'cold start keeps both task Sessions archived')
    assert.equal(await readStoredBoardRaw(h2), beforeStored, 'cold start persists the stored board')
    const stored = parseStoredBoard(beforeStored)
    assert.equal(stored.tasks.find((t) => t.id === a.id).taskSessionId, a.sessionId, 'cold start keeps A\'s committed taskSessionId')
    assert.equal(stored.tasks.find((t) => t.id === b.id).taskSessionId, b.sessionId, 'cold start keeps B\'s committed taskSessionId')
    assert.deepEqual([await h2.call('l13LogCount', { sessionId: a.sessionId }), await h2.call('l13LogCount', { sessionId: b.sessionId })], [logsBefore.a, logsBefore.b], 'cold start does not add a task Session event')
    assert.deepEqual({ a: await h2.call('l13Observe', { sessionId: a.sessionId }), b: await h2.call('l13Observe', { sessionId: b.sessionId }) }, { a: { live: false, status: null, nextTurn: 0, nextStep: 0, requests: 0 }, b: { live: false, status: null, nextTurn: 0, nextStep: 0, requests: 0 } }, 'cold archived task Sessions have no live Agent or inbox')

    const queueBefore = await queueRecords(h2)
    const agentsBefore = (await h2.call('l13Agents')).filter((id) => id === a.sessionId || id === b.sessionId).sort()
    const spyBefore = await h2.call('l13SpyCount')
    const archivedBefore = await h2.call('l13Archived')

    // The owner asks again with task A's id after the cold start; main calls taskboard_read and continues.
    const ask = 'What happened to task ' + a.id + '? ' + marker('cold ask')
    const callId = 'l13-cold-read-' + randomUUID()
    const requests = await mainTurn(h2, main2, {
      text: ask,
      scripts: [[{ tool: L13.tool.read, args: { taskIds: [a.id] }, id: callId }]],
    })
    assert.ok(requests.length >= 2, 'the cold main turn calls taskboard_read and continues to a final step: ' + requests.length)
    const toolText = await fullToolResult(h2, main2, callId)
    const toolResult = JSON.parse(toolText)
    const readA = toolResult.tasks.find((t) => t.id === a.id)
    assert.deepEqual([readA.status, readA.approvedReview, readA.latestReport?.text, readA.note, readA.title], [L13.status.done, a.review, a.report, a.note, a.title], 'the cold taskboard_read explains completion with verifiable details: ' + json(readA))
    assertNoMarkers(toolResult, [a.processMarker, b.processMarker], 'cold main taskboard_read result')
    assertNoTranscriptKeys(toolResult, 'cold main taskboard_read result')
    assert.ok(json(toolResult).includes(a.boardMarker), 'cold taskboard_read carries A\'s board marker: ' + a.boardMarker)

    // Further repeated reads and prompt assembly on the cold world are read-only too.
    for (let round = 0; round < 2; round += 1) {
      const card = await readTask(h2, a.id)
      assert.deepEqual([card.status, card.approvedReview, card.latestReport?.text, card.note], [L13.status.done, a.review, a.report, a.note], 'cold round ' + round + ': normal read explains completion')
      assert.equal((await readTask(h2, b.id)).status, L13.status.dropped, 'cold round ' + round + ': dropped task remains dropped')
      await readBoard(h2)
      await h2.request(L13.route.board)
      const prompt = await h2.call('l13Prompt', { sessionId: main2 })
      assertNoMarkers(prompt, [a.processMarker, b.processMarker], 'cold round ' + round + ': main prompt assembly')
    }

    assert.deepEqual((await h2.call('l13Archived')).filter((id) => id === a.sessionId || id === b.sessionId), [a.sessionId, b.sessionId], 'read-only cold reads keep both Sessions archived')
    assert.deepEqual(await h2.call('l13Archived'), archivedBefore, 'archive set unchanged after asking with the task id')
    assert.equal(await readStoredBoardRaw(h2), beforeStored, 'cold reads wrote nothing')
    const storedAfter = parseStoredBoard(await readStoredBoardRaw(h2))
    assert.deepEqual([storedAfter.tasks.find((t) => t.id === a.id).status, storedAfter.tasks.find((t) => t.id === a.id).taskSessionId, storedAfter.tasks.find((t) => t.id === a.id).approvedReview], [L13.status.done, a.sessionId, a.review], 'A remains done with unchanged session and approvedReview')
    assert.deepEqual([storedAfter.tasks.find((t) => t.id === b.id).status, storedAfter.tasks.find((t) => t.id === b.id).taskSessionId], [L13.status.dropped, b.sessionId], 'B remains dropped with unchanged session')
    assert.deepEqual([await h2.call('l13LogCount', { sessionId: a.sessionId }), await h2.call('l13LogCount', { sessionId: b.sessionId })], [logsBefore.a, logsBefore.b], 'cold reads added no task Session event/message/turn')
    assert.deepEqual({ a: await h2.call('l13Observe', { sessionId: a.sessionId }), b: await h2.call('l13Observe', { sessionId: b.sessionId }) }, { a: { live: false, status: null, nextTurn: 0, nextStep: 0, requests: 0 }, b: { live: false, status: null, nextTurn: 0, nextStep: 0, requests: 0 } }, 'cold reads started no task Session turn or live Agent')
    assert.deepEqual((await h2.call('l13Agents')).filter((id) => id === a.sessionId || id === b.sessionId).sort(), agentsBefore, 'no closed task Session is resumed or added into the Agent list')
    const queueAfter = await queueRecords(h2)
    assert.deepEqual(queueAfter.map((r) => r.seq + ':' + r.key), queueBefore.map((r) => r.seq + ':' + r.key), 'cold reads queued no wake/turn')
    assert.deepEqual(queueAfter.filter((r) => [a.sessionId, b.sessionId].includes(r.targetSessionId) || [a.sessionId, b.sessionId].includes(r.deliveryTaskId)), [], 'cold reads queued no wake on a closed task Session lane')
    assert.deepEqual(suspiciousSpyCalls(await h2.call('l13SpyCalls', { from: spyBefore }), [a.sessionId, b.sessionId]), [], 'no archive/unarchive/resume/resolveAgent call for a closed task during cold reads')
    for (const markerValue of [a.processMarker, b.processMarker]) {
      assert.ok(!json(await h2.call('requests', { sessionId: main2 })).includes(markerValue), 'cold main requests carry no process marker: ' + markerValue)
      assert.ok(!json(await h2.call('logEvents', { sessionId: main2 })).includes(markerValue), 'cold main log carries no process marker: ' + markerValue)
    }
    assert.ok(await h2.call('l13LogHas', { sessionId: a.sessionId, mark: a.processMarker }), 'the archived process transcript still holds its marker')
  } finally {
    await h1?.stop().catch(() => {})
    await h2?.stop().catch(() => {})
    removeHome(home, 'core-l13-cold')
  }
})
