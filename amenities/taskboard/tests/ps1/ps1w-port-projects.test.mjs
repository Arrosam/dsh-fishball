// PS1-WORKER (owner, 2026-12-20: 「这里要显示 Project 名和头像，不要显示 ID」) — the board port's projects() read now also carries
// each Project's display name, its icon (a legacy record without one resolves to folder) and its Project session's start
// status (null when none), beside the tree and session binding core's asks frame needs. Service-level over the real
// store/service with the projectSessions boundary double (./world.mjs). Written from the requirements only.
// Techniques: EP (Default / created active / child without icon / legacy without icon or session / start-failed), DT
// over the entry fields, ST (start-failed → retried active with a new icon) and a read-only check (no write on read).
import assert from 'node:assert/strict'
import test from 'node:test'
import { PS1_BRIEF, PS1_DEFAULTS, clone, domainWithProjects, json, openPs1, reservedProjectSessionId } from './world.mjs'

/** The fields projects() answers for each Project (U1). */
const KEYS = Object.freeze(['icon', 'id', 'name', 'parent_project_id', 'projectSessionId', 'projectSessionStatus'])
const createArgs = (name, extra = {}) => ({ action: 'create', name, ...PS1_BRIEF, ...extra })
const listed = (w) => w.port().projects()
function entryOf(w, id) {
  const list = listed(w)
  assert.ok(Array.isArray(list), 'projects() answers a list: ' + json(list))
  const found = list.find((item) => item?.id === id)
  assert.ok(found, 'projects() lists ' + id + ': ' + json(list))
  assert.deepEqual(Object.keys(found).sort(), [...KEYS].sort(), id + ': projects() entry fields: ' + json(found))
  return found
}

test('PS1W-PORT-PROJECTS-EP-01 projects() names each Project with its icon and session status: Default, created (icon given), child (no icon), legacy record', async (t) => {
  const legacy = { id: 'p_fbtest_ps1w_legacy', name: 'fbtest PS1W legacy project', parent_project_id: null }
  const w = await openPs1(t, { domain: domainWithProjects([legacy]) })
  const parentName = 'fbtest PS1W parent ' + Date.now()
  const parent = await w.project(createArgs(parentName, { icon: 'rocket' }), { requestId: 'fbtest-ps1w-parent' })
  assert.equal(parent?.ok, true, 'create parent: ' + json(parent))
  const childName = 'fbtest PS1W child ' + Date.now()
  const child = await w.project(createArgs(childName, { parent_project_id: parent.project.id }), { requestId: 'fbtest-ps1w-child' })
  assert.equal(child?.ok, true, 'create child: ' + json(child))
  const DT = [
    ['Default Project: sessionless, folder, no status', PS1_DEFAULTS.defaultProjectId,
      { id: PS1_DEFAULTS.defaultProjectId, parent_project_id: null, projectSessionId: null, name: 'Default Project', icon: PS1_DEFAULTS.icon, projectSessionStatus: null }],
    ['created with an icon: its name, icon, reserved session, active', parent.project.id,
      { id: parent.project.id, parent_project_id: null, projectSessionId: reservedProjectSessionId('fbtest-ps1w-parent', 0), name: parentName, icon: 'rocket', projectSessionStatus: PS1_DEFAULTS.status.active }],
    ['child created without an icon: folder, its parent', child.project.id,
      { id: child.project.id, parent_project_id: parent.project.id, projectSessionId: reservedProjectSessionId('fbtest-ps1w-child', 0), name: childName, icon: PS1_DEFAULTS.icon, projectSessionStatus: PS1_DEFAULTS.status.active }],
    ['legacy record without icon or session: folder, null session and status', legacy.id,
      { id: legacy.id, parent_project_id: null, projectSessionId: null, name: legacy.name, icon: PS1_DEFAULTS.icon, projectSessionStatus: null }],
  ]
  for (const [label, id, expected] of DT) assert.deepEqual({ ...entryOf(w, id) }, expected, label)
  for (const item of listed(w)) assert.notEqual(item.name, item.id, 'a listed name is never just the id: ' + json(item))
})

test('PS1W-PORT-PROJECTS-ST-01 projects() follows the Project session status: start-failed, then active with the retried icon; reads write nothing', async (t) => {
  const w = await openPs1(t)
  w.core.ps1.ensure = [{ action: 'reject', code: 'fbtest-ps1w-ensure-refused' }]
  const name = 'fbtest PS1W retried ' + Date.now()
  const created = await w.project(createArgs(name), { requestId: 'fbtest-ps1w-retry' })
  assert.equal(created?.ok, true, 'create answers ok with a failed start: ' + json(created))
  const id = created.project.id
  const session = reservedProjectSessionId('fbtest-ps1w-retry', 0)
  assert.deepEqual({ ...entryOf(w, id) }, { id, parent_project_id: null, projectSessionId: session, name, icon: PS1_DEFAULTS.icon, projectSessionStatus: PS1_DEFAULTS.status.startFailed }, 'start-failed')
  const before = clone(w.store.read())
  listed(w); listed(w)
  assert.deepEqual(clone(w.store.read()), before, 'projects() reads write nothing')
  const retried = await w.start({ id, icon: 'flask' })
  assert.equal(retried?.ok, true, 'start retry: ' + json(retried))
  assert.deepEqual({ ...entryOf(w, id) }, { id, parent_project_id: null, projectSessionId: session, name, icon: 'flask', projectSessionStatus: PS1_DEFAULTS.status.active }, 'active after the retry, with its new icon')
})
