/**
 * W16/TBROUTE real-composition tests: real core main row + real taskboard index.js.
 * - the real owner routes project/archive and project/unarchive publish a new board topic frame
 *   (SSE) with the live archived state while the board revision stays unchanged;
 * - project/start migrates a legacy Project through the shared core Project start path with real
 *   Project sessions, idempotent double clicks, and archived refusal;
 * - a cold Project (no live agent at unarchive time) still receives the queued instruction exactly
 *   once after resume, and repeated unarchive with the same instruction does not duplicate it;
 * - unarchive without instruction queues one non-waking notice delivered on the next natural step
 *   (P4-8 covers the same real core behavior over the shared P4 world).
 * Written from the W16 requirements only.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { PS1, sleep, withPs1World } from './ps1-world.mjs'
import { P4, briefBlocks, briefEvents, createBoard, json, readLog, waitFor, waitIdle, withP4 } from './p4-world.mjs'

const ROUTE = Object.freeze({
  board: '/api/fishball-taskboard/board',
  archive: '/api/fishball-taskboard/project/archive',
  unarchive: '/api/fishball-taskboard/project/unarchive',
  start: '/api/fishball-taskboard/project/start',
  pageTopic: 'fishball-taskboard',
  storageDomain: 'fishball_task_scopes_v4',
})
const BRIEF = Object.freeze({ goal: 'fbtest W16 route goal', criteria: 'fbtest W16 route criteria', background: 'fbtest W16 route background' })
const UNARCHIVED = 'Project unarchived'
// Project icon (2026-12-20): entries also carry drawnIcon, iconColor and iconRevision beside the built-in icon.
const PROJECT_ENTRY_KEYS = Object.freeze(['archived', 'direct', 'drawnIcon', 'icon', 'iconColor', 'iconRevision', 'id', 'name', 'parent_project_id', 'projectSessionId', 'projectSessionStatus', 'project_path', 'running', 'subtree'])
const START_KEYS = Object.freeze(['handoff', 'ok', 'project', 'revision', 'session'])
const textOf = (event) => (event?.data?.content ?? []).filter((block) => block?.type === P4.textBlock).map((block) => block.text).join('\n')
/** Exact text of each rendered wake item (message.source.items[].blocks), or each text block for a raw message. */
const wakeItemTexts = (event) => {
  const content = event?.data?.content ?? []
  const blocksText = (range) => content.slice(range[0], range[1]).filter((block) => block?.type === P4.textBlock).map((block) => block.text).join('\n')
  if (event?.data?.source?.kind === 'fishball-wake' && Array.isArray(event.data.source.items)) {
    return event.data.source.items.filter((item) => Array.isArray(item.blocks)).map((item) => blocksText(item.blocks))
  }
  return content.filter((block) => block?.type === P4.textBlock).map((block) => block.text)
}
const sortedKeys = (value) => Object.keys(value ?? {}).sort()

const ownerRoute = (w, route, body) => w.raw.http('POST', route, { body })
const projectIn = (view, id) => view.projects.find((project) => project.id === id) ?? null
const waitProject = (w, id, predicate, label) => waitFor(async () => {
  const project = projectIn(await w.viewOf(), id)
  return project !== null && predicate(project) ? project : null
}, { label })

function taskboardDomain(w) {
  const storage = w.raw.ctx.storage ?? w.raw.ctx.get?.('storage')
  assert.ok(storage?.domain?.get, 'storage domain service is available in the real host')
  return storage.domain.get(ROUTE.storageDomain)
}
async function storedProjectRecord(w, id) {
  return taskboardDomain(w).global.get().projects.find((project) => project.id === id) ?? null
}
/**
 * Waits until the Project's committed record has settled: active, admitted, and its first turn completed (`firstTurn` gone,
 * 2026-12-23), the last of the start's async board writes.
 */
async function waitProjectSettled(w, id) {
  return waitFor(async () => {
    const record = await storedProjectRecord(w, id)
    return record?.projectSessionStatus === 'active' && record?.projectHandoff?.state === 'admitted' && record.firstTurn === undefined ? record : null
  }, { label: 'Project handoff admitted, first turn completed and its board writes settled' })
}
/** Seeds one legacy Project directly into the real taskboard storage domain (fixture precondition). */
async function seedLegacyProject(w, id, name) {
  const domain = taskboardDomain(w)
  const doc = domain.global.get()
  await domain.global.set({ ...doc, revision: doc.revision + 1, projects: [...doc.projects, { id, name, parent_project_id: null }] })
  await waitFor(async () => projectIn(await w.viewOf(), id)?.name === name, { label: 'seeded legacy Project visible on the board' })
}

/**
 * One open page stream (SEAM_PAGE_STREAM): returns parsed SSE topic frames in order. A frame is
 * yielded only when the core page stream actually publishes it, so an unchanged view never passes.
 */
async function openPageStream(raw, { timeoutMs = 20_000 } = {}) {
  const fetch = raw.routes.get('GET ' + SEAM_PAGE_STREAM.route)
  assert.equal(typeof fetch, 'function', 'page stream route is registered')
  const response = await fetch(new Request('http://127.0.0.1' + SEAM_PAGE_STREAM.route))
  assert.ok(response.ok, 'page stream opened: ' + response.status)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  async function next(predicate, label) {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const boundary = buffer.indexOf('\n\n')
      if (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const line = block.split('\n').find((item) => item.startsWith('data: '))
        if (line !== undefined) {
          const parsed = JSON.parse(line.slice('data: '.length))
          if (predicate(parsed)) return parsed
        }
        continue
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) assert.fail('timed out waiting for page frame: ' + label)
      let timer
      let result
      try {
        result = await Promise.race([
          reader.read(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), remaining) }),
        ])
      } catch (error) {
        if (error?.message === 'timeout') assert.fail('timed out waiting for page frame: ' + label)
        throw error
      } finally { clearTimeout(timer) }
      if (result.done) assert.fail('page stream closed before frame: ' + label)
      buffer += decoder.decode(result.value, { stream: true })
    }
  }
  async function close() { try { await reader.cancel() } catch { /* already closed */ } }
  return { next, close }
}

test('PS1-W16-REAL-ARCHIVE-FRAME-01 real core + real taskboard: archive/unarchive publish a new page-topic board frame with live archived state without changing the board revision', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false }, async (w) => {
    const p = await w.createProject('fbtest W16 real archive frame')
    const active = await waitProject(w, p.id, (project) => project.projectSessionStatus === 'active', 'created Project active')
    const sessionId = active.projectSessionId
    // The brief admission settles the committed handoff (queued -> admitted) in an async board write; wait for it
    // so the baseline revision below is quiescent and archive/unarchive are the only routes under test.
    await waitProjectSettled(w, p.id)
    const before = await w.viewOf()
    const revision = before.revision
    const stream = await openPageStream(w.raw)
    try {
      const initial = await stream.next((parsed) => parsed.topic === ROUTE.pageTopic && Boolean(projectIn(parsed.frame.board, p.id)), 'initial board topic frame')
      assert.equal(projectIn(initial.frame.board, p.id).archived, false, 'initial frame archived false')
      assert.equal(initial.frame.board.revision, revision)
      const archived = await ownerRoute(w, ROUTE.archive, { projectId: p.id })
      assert.equal(archived.status, 200, 'archive route succeeds: ' + archived.text)
      assert.equal(archived.json.ok, true)
      assert.deepEqual(archived.json.sessions, [sessionId])
      const archivedFrame = await stream.next((parsed) => parsed.topic === ROUTE.pageTopic && projectIn(parsed.frame.board, p.id)?.archived === true, 'archive board frame')
      assert.equal(projectIn(archivedFrame.frame.board, p.id).archived, true)
      assert.equal(archivedFrame.frame.board.revision, revision, 'archive publishes a frame with the unchanged board revision')
      const afterArchive = await w.viewOf()
      assert.equal(afterArchive.revision, revision, 'archive changed no board revision')
      assert.equal(projectIn(afterArchive, p.id).archived, true)
      const unarchived = await ownerRoute(w, ROUTE.unarchive, { projectId: p.id })
      assert.equal(unarchived.status, 200, 'unarchive route succeeds: ' + unarchived.text)
      assert.equal(unarchived.json.ok, true)
      const unarchivedFrame = await stream.next((parsed) => parsed.topic === ROUTE.pageTopic && projectIn(parsed.frame.board, p.id)?.archived === false, 'unarchive board frame')
      assert.equal(projectIn(unarchivedFrame.frame.board, p.id).archived, false)
      assert.equal(unarchivedFrame.frame.board.revision, revision, 'unarchive publishes a frame with the unchanged board revision')
      const afterUnarchive = await w.viewOf()
      assert.equal(afterUnarchive.revision, revision, 'unarchive changed no board revision')
      assert.equal(projectIn(afterUnarchive, p.id).archived, false)
    } finally { await stream.close() }
  })
})

test('PS1-W16-REAL-START-01 real core + real taskboard: project/start migrates a legacy Project through the shared start path, returns the shared response shape, delivers one real brief, replays identical sequential/concurrent requests idempotently, and refuses an archived Project', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: false }, async (w) => {
    const legacyId = 'p_fbtest_w16_real_start_legacy'
    const legacyName = 'fbtest W16 real legacy start'
    await seedLegacyProject(w, legacyId, legacyName)
    const beforeStart = (await w.viewOf()).projects.length
    const response = await ownerRoute(w, ROUTE.start, { projectId: legacyId, ...BRIEF })
    assert.equal(response.status, 200, 'project/start migrates legacy: ' + response.text)
    const body = response.json
    assert.equal(body.ok, true)
    assert.deepEqual(sortedKeys(body), START_KEYS, 'response top-level matches the shared start path')
    assert.equal(body.revision, (await w.viewOf()).revision)
    assert.deepEqual(sortedKeys(body.project), PROJECT_ENTRY_KEYS, 'project entry is the board projection')
    assert.deepEqual([body.project.id, body.project.name, body.project.parent_project_id, body.project.icon], [legacyId, legacyName, null, 'folder'])
    assert.match(body.project.projectSessionId, new RegExp('^session-fishball-project-'))
    assert.deepEqual(body.session, { sessionId: body.project.projectSessionId, status: body.project.projectSessionStatus })
    assert.deepEqual(body.handoff, { ok: true, sessionId: body.project.projectSessionId })
    const sessionId = body.project.projectSessionId
    const active = await waitProject(w, legacyId, (project) => project.projectSessionStatus === 'active' && project.projectSessionId === sessionId, 'migrated legacy Project active')
    assert.equal((await w.viewOf()).projects.length, beforeStart, 'no second Project created for the migration')
    assert.equal(active.archived, false)
    const agent = await waitFor(() => w.raw.ctx.agents.get(sessionId), { label: 'real Project session live for legacy migration' })
    assert.equal(agent.id, sessionId)
    await waitFor(() => briefEvents(agent.session.snapshotEvents()).length >= 1, { label: 'real Project brief admitted' })
    await waitFor(() => agent.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'brief turn ended' })
    await waitIdle(agent, 'Project idle after brief')
    const briefLog = await readLog(w.raw, sessionId)
    assert.equal(briefEvents(briefLog).length, 1, 'one brief delivered to the real Project session')
    const brief = briefLog.find((event) => event.data?.source?.kind === P4.briefSource)
    const briefText = textOf(brief)
    for (const value of Object.values(BRIEF)) assert.ok(briefText.includes(value), 'brief carries ' + JSON.stringify(value))
    // Sequential identical replay after the migration settled active and its brief-admission board write is quiescent.
    await waitProjectSettled(w, legacyId)
    const revisionBeforeReplay = (await w.viewOf()).revision
    const replay = await ownerRoute(w, ROUTE.start, { projectId: legacyId, ...BRIEF })
    assert.equal(replay.status, 200, 'identical sequential start replay succeeds: ' + replay.text)
    assert.equal(replay.json.ok, true)
    assert.deepEqual(sortedKeys(replay.json), START_KEYS)
    assert.equal(replay.json.project.id, legacyId)
    assert.equal(replay.json.project.projectSessionId, sessionId)
    assert.deepEqual(replay.json.session, body.session)
    assert.deepEqual(replay.json.handoff, body.handoff)
    assert.equal(replay.json.revision, (await w.viewOf()).revision, 'replay response carries the current board revision')
    assert.equal(replay.json.revision, revisionBeforeReplay, 'replay bumps no revision')
    assert.equal((await w.viewOf()).revision, revisionBeforeReplay, 'replay leaves the board revision unchanged')
    await sleep(PS1.quietMs)
    assert.equal(briefEvents(await readLog(w.raw, sessionId)).length, 1, 'replay sends no second brief')
    assert.equal((await w.viewOf()).projects.filter((project) => project.id === legacyId).length, 1, 'replay creates no second Project')
    // Concurrent identical double click on another legacy Project.
    const doubleId = 'p_fbtest_w16_real_start_double'
    const doubleName = 'fbtest W16 real legacy double'
    await seedLegacyProject(w, doubleId, doubleName)
    const countBeforeDouble = (await w.viewOf()).projects.length
    const doubleBody = { projectId: doubleId, ...BRIEF }
    const [first, second] = await Promise.all([
      ownerRoute(w, ROUTE.start, doubleBody),
      ownerRoute(w, ROUTE.start, doubleBody),
    ])
    for (const [label, answer] of [['first', first], ['second', second]]) {
      assert.equal(answer.status, 200, label + ' concurrent start succeeds: ' + answer.text)
      assert.equal(answer.json?.ok, true, label + ' ok: ' + answer.text)
      assert.deepEqual(sortedKeys(answer.json), START_KEYS)
      assert.equal(answer.json.project.id, doubleId)
    }
    assert.equal(first.json.project.projectSessionId, second.json.project.projectSessionId, 'identical concurrent starts share one Project session')
    const doubleSession = first.json.project.projectSessionId
    await waitProject(w, doubleId, (project) => project.projectSessionStatus === 'active', 'double-click legacy Project active')
    assert.equal((await w.viewOf()).projects.length, countBeforeDouble, 'concurrent double click creates one Project')
    const doubleAgent = await waitFor(() => w.raw.ctx.agents.get(doubleSession), { label: 'one real Project session for double click' })
    await waitFor(() => briefEvents(doubleAgent.session.snapshotEvents()).length >= 1, { label: 'double-click brief admitted' })
    await waitFor(() => doubleAgent.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'double-click brief turn ended' })
    await waitIdle(doubleAgent, 'double-click Project idle')
    await sleep(PS1.quietMs)
    assert.equal(briefEvents(await readLog(w.raw, doubleSession)).length, 1, 'concurrent double click delivers brief once')
    // Archived Project refuses the start route with project-archived over the real registry.
    const archived = await ownerRoute(w, ROUTE.archive, { projectId: doubleId })
    assert.equal(archived.status, 200, archived.text)
    const refused = await ownerRoute(w, ROUTE.start, { projectId: doubleId })
    assert.equal(refused.status, 409, 'archived start refused 409: ' + refused.text)
    assert.equal(refused.json?.ok, false)
    assert.equal(refused.json?.code, 'project-archived')
  })
})

test('PS1-W16-REAL-NOLIVE-01 real core cold Project: unarchive with an instruction while no agent is live queues it durably, resumes the same id and delivers the exact instruction once as a user-role wake message; repeated unarchive does not duplicate it and queues no unarchived notice', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projW16', { brief: briefBlocks('projW16') })
    let sid
    await api.boot(async (w) => {
      const main = await w.http('POST', P4.route)
      assert.equal(main.status, 200, 'POST /api/fishball/session: ' + main.text)
      const row = board.state.projects.get('projW16')
      sid = row.sessionId
      const ps = w.boardCaller.instance.projectSessions
      const result = await ps.ensure({ projectId: 'projW16', sessionId: sid, requestId: 'req-projW16', position: 0, brief: briefBlocks('projW16') })
      assert.equal(result.sessionId, sid, 'ensure answers the reserved session: ' + json(result))
      assert.ok(['queued', 'admitted'].includes(result.state), 'ensure queues or admits the brief: ' + json(result))
      const agent = await waitFor(() => w.ctx.agents.get(sid), { label: 'Project agent live before archive' })
      await waitFor(() => briefEvents(agent.session.snapshotEvents()).length >= 1, { label: 'brief admitted' })
      await waitFor(() => agent.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'brief turn end' })
      await waitIdle(agent, 'brief turn idle')
      await waitFor(() => board.state.projects.get('projW16')?.handoff?.state === 'admitted', { label: 'Project handoff admitted' })
      const archived = await ps.archive({ projectId: 'projW16', projectSessionIds: [sid] })
      assert.deepEqual(archived, { ok: true, projectId: 'projW16', sessions: [sid] }, 'Project archived before restart')
    }, { board })
    await api.boot(async (w) => {
      const main = await w.http('POST', P4.route)
      assert.equal(main.status, 200, 'POST /api/fishball/session after restart: ' + main.text)
      const mainId = main.json.sessionId
      assert.equal(w.ctx.agents.get(sid), undefined, 'no live Project agent at unarchive time')
      const ps = w.boardCaller.instance.projectSessions
      const instruction = 'fbtest W16 cold durable instruction'
      const unarchive = await ps.unarchive({ projectId: 'projW16', projectSessionIds: [sid], instruction })
      assert.deepEqual(unarchive, { ok: true, projectId: 'projW16', sessions: [sid] }, 'cold unarchive succeeds')
      const agent = await waitFor(() => w.ctx.agents.get(sid), { label: 'cold Project resumed by the queued unarchive instruction' })
      assert.equal(agent.id, sid, 'resumed original Project session id')
      await waitFor(() => agent.session.snapshotEvents().some((event) => event.type === 'user/message' && wakeItemTexts(event).includes(instruction)), { label: 'queued instruction admitted with exact text after resume' })
      await waitFor(() => agent.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'instruction turn ended' })
      await waitIdle(agent, 'Project idle after instruction turn')
      const log = await readLog(w, sid)
      const delivered = log.filter((event) => event.type === 'user/message' && wakeItemTexts(event).includes(instruction))
      assert.equal(delivered.length, 1, 'instruction delivered once after cold resume')
      assert.equal(delivered[0].data?.role, 'user', 'instruction is a user-role wake message')
      assert.notEqual(delivered[0].data?.source?.kind, 'user', 'instruction is a queued wake message, not a live owner followup')
      assert.equal(wakeItemTexts(delivered[0]).filter((text) => text === instruction).length, 1, 'the wake item text equals the exact instruction text: ' + json(wakeItemTexts(delivered[0])))
      assert.equal(briefEvents(log).length, 1, 'brief is not resent on unarchive')
      assert.equal(log.filter((event) => event.type === 'user/message' && textOf(event).includes(UNARCHIVED)).length, 0, 'instruction queues no Project unarchived notice')
      // Repeat and retry the same unarchive with the same instruction: no duplicate delivery, no notice.
      const repeat = await ps.unarchive({ projectId: 'projW16', projectSessionIds: [sid], instruction })
      assert.equal(repeat.ok, true, 'repeated unarchive succeeds')
      await waitIdle(agent, 'Project idle after repeated unarchive')
      await sleep(P4.wait.quietMs)
      const finalLog = await readLog(w, sid)
      assert.equal(finalLog.filter((event) => event.type === 'user/message' && wakeItemTexts(event).includes(instruction)).length, 1, 'repeated unarchive with same instruction does not duplicate it')
      assert.equal(finalLog.filter((event) => event.type === 'user/message' && textOf(event).includes(UNARCHIVED)).length, 0, 'still no Project unarchived notice')
      assert.equal(briefEvents(finalLog).length, 1, 'brief still once after repeat')
      assert.equal(typeof mainId, 'string')
    }, { board })
  })
})
