/**
 * PS1-WORKER (owner, 2026-12-20: 「这里要显示 Project 名和头像，不要显示 ID … 可以按一下这个头像+名称的按钮跳转到对应会话」) — core's
 * asks frame names each Project for the ask deck's chip: every frame.projects entry carries id, parent_project_id,
 * projectSessionId, name, icon, projectSessionStatus and archived (true only while DSH has archived the bound session).
 * Written from the requirements only over the real core + real taskboard world (./ps1-world.mjs).
 * Techniques: EP (Default sessionless / created root / created child), ST (bound session archived → unarchived), DT over
 * the entry fields.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PS1, waitProjectSettled, withPs1World } from './ps1-world.mjs'

/** The fields of a frame.projects entry (U1). */
const KEYS = Object.freeze(['archived', 'icon', 'id', 'name', 'parent_project_id', 'projectSessionId', 'projectSessionStatus'])
const FOLDER = 'folder'
const ACTIVE = 'active'
const entryIn = (frame, id) => (Array.isArray(frame?.projects) ? frame.projects.find((item) => item?.id === id) : undefined)
function fieldsOf(frame, id, label) {
  const found = entryIn(frame, id)
  assert.ok(found, label + ': frame.projects lists ' + id + ': ' + JSON.stringify(frame?.projects))
  assert.deepEqual(Object.keys(found).sort(), [...KEYS].sort(), label + ': entry fields: ' + JSON.stringify(found))
  return { ...found }
}
/** DSH's workspace registry of the booted host (archive / unarchive a session as the owner would). */
function registryOf(w) {
  const ctx = w.raw.ctx
  const registry = ctx.workspaceRegistry ?? ctx.get?.('workspaceRegistry')
  assert.ok(registry && typeof registry.archiveSession === 'function' && typeof registry.unarchiveSession === 'function', 'precondition: DSH workspaceRegistry archive/unarchive')
  return registry
}

test('PS1W-FRAME-PROJECTS-01 the asks frame names each Project (name, icon, session status) and marks it archived only while DSH archived its bound session', { timeout: 180000 }, async (t) => {
  await withPs1World(t, {}, async (w) => {
    const root = await w.createProject('fbtest PS1W Root')
    const child = await w.createProject('fbtest PS1W Child', root.id)
    await waitProjectSettled(w, root.id)
    await waitProjectSettled(w, child.id)
    const expected = (project, parent, archived) => ({
      id: project.id, parent_project_id: parent, projectSessionId: project.sessionId, name: project.name, icon: FOLDER, projectSessionStatus: ACTIVE, archived,
    })
    const settled = (frame) => [root, child].every((p) => entryIn(frame, p.id)?.projectSessionStatus === ACTIVE)
    let frame = await w.frame(settled)
    assert.deepEqual(fieldsOf(frame, root.id, 'root'), expected(root, null, false), 'root Project entry')
    assert.deepEqual(fieldsOf(frame, child.id, 'child'), expected(child, root.id, false), 'child Project entry')
    assert.deepEqual(fieldsOf(frame, PS1.defaultProject, 'Default'), {
      id: PS1.defaultProject, parent_project_id: null, projectSessionId: null, name: 'Default Project', icon: FOLDER, projectSessionStatus: null, archived: false,
    }, 'Default Project entry: sessionless, never archived')
    for (const item of frame.projects) assert.notEqual(item.name, item.id, 'a frame name is never just the id: ' + JSON.stringify(item))

    const registry = registryOf(w)
    await registry.archiveSession(child.sessionId, { stopActivity: true })
    frame = await w.frame((candidate) => entryIn(candidate, child.id)?.archived === true)
    assert.deepEqual(fieldsOf(frame, child.id, 'child archived'), expected(child, root.id, true), 'archived child session: archived true')
    assert.equal(fieldsOf(frame, root.id, 'root while child archived').archived, false, 'the parent stays unarchived')

    await registry.unarchiveSession(child.sessionId)
    frame = await w.frame((candidate) => entryIn(candidate, child.id)?.archived === false)
    assert.deepEqual(fieldsOf(frame, child.id, 'child unarchived'), expected(child, root.id, false), 'unarchived child session: archived false again')
  })
})
