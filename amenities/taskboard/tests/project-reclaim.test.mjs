// Four Project levels, and reclaim = archive of a Project with its sub-Projects (owner, 2026-12-24), written by the test subagent
// from the requirements only. Main path: the depth boundary; the owner's archive, whatever is still open, and a direct parent's
// where nothing is, with the one notice to the parent; the refusals that change nothing; unarchive. What an archive does to
// unfinished tasks is project-archive-any.test.mjs, a parent's question to the owner project-archive-ask.test.mjs.
// Level: the real board row over ps1-worker/world.mjs (ROOT > OWN > CHILD, SIB beside OWN). Techniques: BVA (level 4 / 5),
// decision tables (caller x Project; what is still open x caller), state transition (archived -> unarchived).
import assert from 'node:assert/strict'
import test from 'node:test'
import { PROJECT } from './system/constants/projects.mjs'
import { TB2A, pid, projectRecord, taskRecord, tid } from './tb2a/world.mjs'
import { BRIEF, pageEntry, project } from './ps1-worker/unstarted.mjs'
import { P, T1, accepted, fixture, json, world } from './ps1-worker/world.mjs'

const TOOL = TB2A.tool.project
const { code: CODE, routes: ROUTE } = PROJECT
const DEPTH = Object.freeze({ code: 'project-depth-limit', field: 'parent_project_id', maxDepth: 4, attemptedDepth: 5 })
const OPEN_WORK = 'project-open-work'
const NOTICE_MAX = 600
/** A Project at Home without tasks: main is its direct parent's session. */
const HOME = pid(81)
const DONE = Object.freeze({ title: 'fbtest reclaim finished task', report: 'fbtest reclaim latest report' })

/** SIB has one done task (with `report`) and two dropped ones, so it can be reclaimed; OWN has two open tasks and an active child. */
async function reclaimWorld(t, { report = DONE.report } = {}) {
  const doc = fixture({
    patch: { [T1.sib]: { title: DONE.title, status: TB2A.status.done, closedAt: 1, latestReport: { text: report, at: 1 } } },
    tasks: [81, 82].map((n) => taskRecord({ id: tid(n), projectId: P.sib, status: TB2A.status.dropped, closedAt: 1 })),
  })
  const w = await world(t, { doc: { ...doc, projects: [...doc.projects, projectRecord({ id: HOME, name: 'fbtest reclaim Home' })] } })
  await w.settle(12)
  return w
}
const sessionOf = (w, id) => project(w, id).projectSessionId
const byOwner = (w, id) => w.ownerPost(ROUTE.archive, { projectId: id })
const byManager = (w, manager, id) => w.manage(manager, TOOL, { action: 'archive', id })
const archiveRequests = (w) => w.projectCalls.archive.map((call) => call.request)
/** Every notice about Project id (none of its tasks) that the board ever stored, on the queue's facts or the outbox. */
function noticesOf(w, id) {
  const stored = w.writes().flatMap((doc) => [...Object.values(doc.facts ?? {}), ...(doc.outbox ?? [])])
  const about = stored.filter((fact) => fact.taskIds?.length === 0 && String(fact.text).includes(id))
  return [...new Map(about.map((fact) => [fact.noticeId, fact])).values()]
}
/** The one core archive of X's own session, after those of `along`, and the one waking notice to its parent; answers the notice's text. */
function assertReclaimed(w, out, id, parent, along = []) {
  const sessions = [...along, id].map((each) => sessionOf(w, each))
  assert.deepEqual([out?.ok, out?.projectId, out?.sessions, out?.pending], [true, id, sessions, undefined], json(out))
  assert.deepEqual(archiveRequests(w), [{ projectId: id, projectSessionIds: sessions }], 'one call, its own session last')
  assert.deepEqual(along.flatMap((each) => noticesOf(w, each).filter((fact) => fact.projectId !== parent)), [], 'no other notice')
  const notices = noticesOf(w, id)
  assert.deepEqual(notices.map((fact) => [fact.wake, fact.recipient, fact.projectId]), [[true, 'project', parent]], json(notices))
  const [{ text }] = notices
  assert.ok([...text].length <= NOTICE_MAX, [...text].length + ' code points')
  assert.ok(text.includes(project(w, id).name), text)
  return text
}
/** The text counts `count` tasks as `word`. */
function assertCount(text, count, word) {
  assert.match(text, new RegExp('\\b' + count + '\\b[^\\d\\n]{0,12}' + word + '|' + word + '[^\\d\\n]{0,12}\\b' + count + '\\b', 'i'))
}
function assertCounts(text, done, dropped) { for (const [count, word] of [[done, 'done'], [dropped, 'dropped']]) assertCount(text, count, word) }
/** `run` is refused with `expected` and neither archives, notifies nor writes. */
async function assertRefused(w, id, run, expected) {
  const facts = () => ({ doc: json(w.doc()), archive: w.projectCalls.archive.length, notices: noticesOf(w, id).length })
  const before = facts()
  const out = await run()
  assert.deepEqual(Object.fromEntries(['ok', ...Object.keys(expected)].map((key) => [key, out?.[key]])), { ok: false, ...expected }, json(out))
  assert.deepEqual(facts(), before, 'nothing changed: ' + json(expected))
  return out
}
const assertHint = (out) => assert.ok(typeof out.hint === 'string' && out.hint.trim() !== '', 'a hint: ' + json(out))

for (const [label, root] of [['Home', undefined], ['the Default Project', P.default]]) {
  test('RECLAIM-DEPTH-BVA under ' + label + ' main creates levels 2, 3 and 4; level 5 is refused project-depth-limit with the depths and a hint, nothing written or reserved', async (t) => {
    const w = await reclaimWorld(t)
    const create = (name, parent) => w.manage(P.default, TOOL, { action: 'create', name, ...BRIEF, ...(parent === undefined ? {} : { parent_project_id: parent }) })
    let parent = root
    for (const level of [2, 3, 4]) parent = accepted(await create('fbtest level ' + level, parent), 'level ' + level).project.id
    await w.settle(12)
    const [doc, reserved] = [json(w.doc()), w.projectCalls.reserve.length]
    const out = await create('fbtest level 5', parent)
    assert.deepEqual([out?.ok, out?.code, out?.field, out?.maxDepth, out?.attemptedDepth], [false, DEPTH.code, DEPTH.field, DEPTH.maxDepth, DEPTH.attemptedDepth], json(out))
    assertHint(out)
    assert.deepEqual([json(w.doc()), w.projectCalls.reserve.length], [doc, reserved], 'nothing written or reserved')
  })
}

test('RECLAIM-OWNER-ST the owner archives a finished Project: its own session alone, and one waking notice to its parent with its name, id, goal, counts and the done task\'s title and latest report', async (t) => {
  const w = await reclaimWorld(t)
  const text = assertReclaimed(w, await byOwner(w, P.sib), P.sib, P.root)
  for (const part of [project(w, P.sib).brief.goal, DONE.title, DONE.report]) assert.ok(text.includes(part), part + ': ' + text)
  assertCounts(text, 1, 2)
  assert.equal((await pageEntry(w, P.sib)).archived, true)
})

for (const [label, manager, id] of [['a Project session its direct child', P.root, P.sib], ['main a Project at Home', P.default, HOME]]) {
  test('RECLAIM-PARENT-DT ' + label + ' reclaims with taskboard_project archive: one session, one short notice to that parent, also with a long report', async (t) => {
    const w = await reclaimWorld(t, { report: 'fbtest long report '.repeat(100) })
    assertReclaimed(w, await byManager(w, manager, id), id, manager)
  })
}

test('RECLAIM-SUBTREE-EP the notice also counts the tasks of the sub-Projects archived before, and names their done tasks', async (t) => {
  const w = await reclaimWorld(t)
  for (const id of [P.sib, P.own, P.child]) w.archiveProject(sessionOf(w, id))
  const text = assertReclaimed(w, await byManager(w, P.default, P.root), P.root, P.default)
  // SIB: one done, two dropped; OWN: one of each (the fixture's); ROOT has no task of its own.
  assertCounts(text, 2, 3)
  assert.ok(text.includes(DONE.title), text)
})

test('RECLAIM-CALLER-DT only the direct parent\'s session reclaims: main, the grandparent, a sibling and the Project itself are refused project-not-owned, also with open tasks, and no card is filed', async (t) => {
  const w = await reclaimWorld(t)
  for (const [manager, id] of [[P.default, P.sib], [P.root, P.child], [P.own, P.sib], [P.sib, P.sib]]) {
    await assertRefused(w, id, () => byManager(w, manager, id), { code: CODE.notOwned, field: 'id' })
  }
  assert.deepEqual(w.questions(), [])
})

/** A watching task of its manager's Project: no unfinished work. */
const addWatch = async (w, manager) => accepted(await w.manage(manager, TB2A.tool.add, { tasks: [{ kind: 'watching', watch: { prompt: 'fbtest look', everyMinutes: 60 } }] }), 'add a watch')

test('RECLAIM-OPEN-DT the owner archives a Project whose session runs, with open tasks and an active sub-Project: both sessions in one call, and the parent reads how many tasks are unfinished, watching ones not counted', async (t) => {
  const w = await reclaimWorld(t)
  await addWatch(w, P.own)
  w.runningProject(P.own)
  const text = assertReclaimed(w, await byOwner(w, P.own), P.own, P.root, [P.child])
  // OWN's two and CHILD's one.
  assertCount(text, 3, 'unfinished')
})

test('RECLAIM-OPEN-DT a parent\'s session archives at once a Project with only a watching task open, but not while its Project session runs: project-open-work, running, 1, with a hint, and no card', async (t) => {
  const w = await reclaimWorld(t)
  await addWatch(w, P.sib)
  w.runningProject(P.sib)
  assertHint(await assertRefused(w, P.sib, () => byManager(w, P.root, P.sib), { code: OPEN_WORK, reason: 'running', count: 1 }))
  assert.deepEqual(w.questions(), [])
  w.runningProject(P.sib, false)
  assertReclaimed(w, await byManager(w, P.root, P.sib), P.sib, P.root)
})

test('RECLAIM-REFUSE-EP the Default Project, an archived Project and a refusal of core\'s are answered with their codes and leave no notice', async (t) => {
  const w = await reclaimWorld(t)
  await assertRefused(w, P.default, () => byOwner(w, P.default), { code: CODE.isDefault })
  const member = w.core.instance.projectSessions
  const { archive } = member
  member.archive = async () => ({ ok: false, code: 'archive-failed' })
  await assertRefused(w, HOME, () => byOwner(w, HOME), { code: 'archive-failed' })
  member.archive = archive
  accepted(await byOwner(w, HOME), 'archived')
  await w.settle(12)
  await assertRefused(w, HOME, () => byOwner(w, HOME), { code: CODE.archived })
})

test('RECLAIM-UNARCHIVE-ST the owner\'s unarchive restores the selected Project\'s own session; its sub-Project that was archived on its own stays archived', async (t) => {
  const w = await reclaimWorld(t)
  for (const id of [P.own, P.child]) w.archiveProject(sessionOf(w, id))
  const out = await w.ownerPost(ROUTE.unarchive, { projectId: P.own })
  assert.deepEqual([out?.ok, out?.sessions], [true, [sessionOf(w, P.own)]], json(out))
  assert.deepEqual(w.projectCalls.unarchive.map((call) => call.request.projectSessionIds), [[sessionOf(w, P.own)]])
  assert.deepEqual([(await pageEntry(w, P.own)).archived, (await pageEntry(w, P.child)).archived], [false, true])
})
