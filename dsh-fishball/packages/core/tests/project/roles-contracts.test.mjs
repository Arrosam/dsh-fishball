/**
 * PS1 independent tests: roles.js project identity, contracts/constants.js Project values and the
 * static project preset/export/type-contract rows. Written from the PS1 requirements and the public
 * contract; implementation modules are imported as black boxes bound to the installed DSH.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { PROJECT_SESSION as CONTRACT_SESSION, PROJECT_BRIEF, PROJECT_REFUSAL, PROJECT_MESSAGE, PROJECT_CARD } from '../../contracts/constants.js'

const CORE = path.join(import.meta.dirname, '..', '..')
const SRC = path.join(CORE, 'src')
const load = (rel) => importBound(path.join(SRC, rel))
const json = (value) => JSON.stringify(value)

const BLANK_IDS = Object.freeze([
  { label: 'empty', value: '' }, { label: 'one space', value: ' ' }, { label: 'whitespace', value: ' \t\n ' },
  { label: 'number', value: 42 }, { label: 'zero', value: 0 }, { label: 'null', value: null }, { label: 'boolean', value: true },
  { label: 'object', value: {} }, { label: 'array', value: ['proj-a'] },
])

test('PS1 roles EP/BVA: SESSION_ROLE is frozen {main, task, project}; project identity is frozen and carries no p_default', async () => {
  const { SESSION_ROLE, isProjectId, isTaskId, sessionIdentity } = await load('manager/roles.js')
  assert.equal(Object.isFrozen(SESSION_ROLE), true)
  assert.deepEqual({ ...SESSION_ROLE }, { main: 'main', task: 'task', project: 'project' })
  assert.equal(isProjectId('proj-a'), true)
  assert.equal(isProjectId('x'), true)
  for (const { label, value } of [...BLANK_IDS, { label: 'undefined', value: undefined }]) {
    assert.equal(isProjectId(value), false, 'isProjectId ' + label)
    assert.equal(isTaskId(value), false, 'isTaskId ' + label)
  }
  const live = { id: 'session-role-probe' }
  const main = sessionIdentity(live)
  assert.deepEqual({ ...main }, { role: 'main', sessionId: live.id }, 'main identity')
  assert.deepEqual(Object.keys(main).sort(), ['role', 'sessionId'], 'main identity stores no root Project id')
  assert.equal(Object.isFrozen(main), true)
  assert.deepEqual({ ...sessionIdentity(live, 'task-1') }, { role: 'task', sessionId: live.id, taskId: 'task-1' })
  assert.deepEqual({ ...sessionIdentity(live, { taskId: 'task-2' }) }, { role: 'task', sessionId: live.id, taskId: 'task-2' })
  for (const [label, binding] of [
    ['string task id', 'task-3'], ['object task id', { taskId: 'task-3' }],
  ]) {
    const identity = sessionIdentity(live, binding)
    assert.equal(Object.isFrozen(identity), true, label)
    assert.deepEqual(Object.keys(identity).sort(), ['role', 'sessionId', 'taskId'], label)
  }
  const project = sessionIdentity(live, { projectId: 'proj-a' })
  assert.deepEqual({ ...project }, { role: 'project', sessionId: live.id, projectId: 'proj-a' })
  assert.deepEqual(Object.keys(project).sort(), ['projectId', 'role', 'sessionId'], 'project identity keys')
  assert.equal(Object.isFrozen(project), true, 'project identity frozen')
})

test('PS1 roles EP/BVA: blank or non-string taskId/projectId is a TypeError; p_default is never stored in an identity', async () => {
  const { sessionIdentity } = await load('manager/roles.js')
  const live = { id: 'session-role-invalid' }
  for (const { label, value } of [...BLANK_IDS, { label: 'undefined', value: undefined }]) {
    assert.throws(() => sessionIdentity(live, { projectId: value }), TypeError, 'projectId ' + label)
    assert.throws(() => sessionIdentity(live, { taskId: value }), TypeError, 'taskId ' + label)
  }
  assert.throws(() => sessionIdentity(live, {}), TypeError, 'empty binding object')
  assert.throws(() => sessionIdentity(live, null), TypeError, 'null binding')
  assert.throws(() => sessionIdentity(live, { projectId: 'p_default' }), TypeError, 'p_default is not a project identity')
})

test('PS1 contracts PROJECT_SESSION: frozen role/defaultProjectId/preset/sessionPrefix/folder/statuses/handoff/state/error', () => {
  const P = CONTRACT_SESSION
  assert.equal(Object.isFrozen(P), true)
  assert.equal(P.role, 'project')
  assert.equal(P.defaultProjectId, 'p_default')
  assert.equal(P.preset, 'fishball-project')
  assert.equal(P.sessionPrefix, 'session-fishball-project-')
  assert.equal(P.folder, 'projects')
  assert.deepEqual({ ...P.status }, { starting: 'starting', active: 'active', startFailed: 'start-failed' })
  assert.deepEqual({ ...P.handoff }, { reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' })
  assert.deepEqual({ ...P.state }, { admitted: 'admitted', queued: 'queued' })
  assert.equal(Array.isArray(P.status), false)
  for (const [key, value] of Object.entries(P.error)) assert.ok(typeof value === 'string' && value !== '', 'PROJECT_SESSION.error.' + key)
  assert.equal(P.error.unavailable, 'project-session-unavailable')
  assert.equal(P.error.defaultProject, 'default-project')
  for (const [key, value] of Object.entries(P.reopenError)) assert.ok(typeof value === 'string' && value !== '', 'PROJECT_SESSION.reopenError.' + key)
})

test('PS1 contracts PROJECT_BRIEF/PROJECT_REFUSAL/PROJECT_MESSAGE/PROJECT_CARD: exact values, lowercase codes and legacy aliases', () => {
  assert.equal(PROJECT_BRIEF.messageIdPrefix, 'fb_project_brief_')
  assert.equal(PROJECT_BRIEF.sourceKind, 'fishball-project-brief')
  const briefRefusals = Object.values(PROJECT_BRIEF.refusal)
  assert.ok(briefRefusals.length > 0)
  for (const value of briefRefusals) assert.match(value, /^[a-z][a-z0-9-]*$/, 'PROJECT_BRIEF refusal lowercase: ' + value)
  assert.equal(PROJECT_BRIEF.refusal.unavailable, 'project-session-unavailable')
  assert.equal(PROJECT_BRIEF.refusal.unbound, 'project-session-unbound')
  assert.equal(PROJECT_BRIEF.refusal.undelivered, 'project-brief-undelivered')
  assert.equal(PROJECT_BRIEF.refusal.mismatch, 'project-session-mismatch')
  assert.equal(PROJECT_BRIEF.refusal.logMissing, 'project-session-log-missing')
  assert.equal(PROJECT_BRIEF.refusal.logUnreadable, 'project-session-log-unreadable')
  assert.equal(PROJECT_BRIEF.refusal.projectNotFound, 'project-not-found')
  assert.equal(PROJECT_BRIEF.refusal.defaultProject, 'default-project')

  const expectedRefusal = {
    defaultProject: 'default-project', projectDeleting: 'project-deleting', projectNotFound: 'project-not-found',
    projectNameTaken: 'project-name-taken', projectSessionUnavailable: 'project-session-unavailable',
    projectArchived: 'project-archived', projectNotOwned: 'project-not-owned', taskNotInProject: 'task-not-in-project',
    projectNotAllowed: 'project-not-allowed', invalidInput: 'invalid-input',
    projectCreateMainOnly: 'project-create-main-only',
  }
  for (const [key, value] of Object.entries(expectedRefusal)) {
    assert.equal(PROJECT_REFUSAL[key], value, 'PROJECT_REFUSAL.' + key)
    assert.match(PROJECT_REFUSAL[key], /^[a-z][a-z0-9-]*$/, 'lowercase ' + key)
  }
  assert.equal(Object.isFrozen(PROJECT_REFUSAL), true)
  assert.deepEqual({ ...PROJECT_REFUSAL.legacy }, {
    DEFAULT_PROJECT: 'default-project', PROJECT_DELETING: 'project-deleting',
    PROJECT_NOT_FOUND: 'project-not-found', PROJECT_NAME_TAKEN: 'project-name-taken',
  })
  assert.equal(PROJECT_REFUSAL.legacy.DEFAULT_PROJECT, PROJECT_REFUSAL.defaultProject)
  assert.equal(PROJECT_REFUSAL.legacy.PROJECT_DELETING, PROJECT_REFUSAL.projectDeleting)
  assert.equal(PROJECT_REFUSAL.legacy.PROJECT_NOT_FOUND, PROJECT_REFUSAL.projectNotFound)
  assert.equal(PROJECT_REFUSAL.legacy.PROJECT_NAME_TAKEN, PROJECT_REFUSAL.projectNameTaken)

  assert.equal(PROJECT_MESSAGE.sourceKind, 'fishball-project-message')
  assert.equal(Object.isFrozen(PROJECT_MESSAGE), true)
  for (const [key, value] of Object.entries(PROJECT_MESSAGE.refusal)) {
    assert.match(value, /^[a-z][a-z0-9-]*$/, 'PROJECT_MESSAGE refusal lowercase ' + key)
  }
  assert.equal(PROJECT_MESSAGE.refusal.defaultProject, 'default-project')
  assert.equal(PROJECT_MESSAGE.refusal.projectNotFound, 'project-not-found')
  assert.equal(PROJECT_MESSAGE.refusal.projectSessionUnavailable, 'project-session-unavailable')
  assert.equal(PROJECT_MESSAGE.refusal.projectArchived, 'project-archived')
  assert.equal(PROJECT_MESSAGE.refusal.invalidInput, 'invalid-input')

  assert.equal(PROJECT_CARD.approvalProof, false)
  assert.equal(Object.isFrozen(PROJECT_CARD), true)
  assert.deepEqual({ ...PROJECT_CARD.scope }, { all: 'all', subtree: 'subtree' })
})

/** The lines of cordis.patch.yml's row `id`, up to its next sibling. */
async function presetRow(id) {
  const yaml = await readFile(path.join(CORE, 'cordis.patch.yml'), 'utf8')
  const lines = yaml.split('\n')
  const start = lines.findIndex((line) => new RegExp('^\\s*-\\s*id:\\s*' + id + '\\s*$').test(line))
  assert.ok(start >= 0, id + ' row exists')
  const indent = lines[start].match(/^\s*/)[0].length
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const sibling = lines[i].match(/^(\s*)-\s/)
    if (sibling && sibling[1].length <= indent) { end = i; break }
  }
  return lines.slice(start, end).join('\n')
}

test('PS1 static: package.json exports ./project-tool-registry; cordis.patch.yml preset-fishball-project has the read-only project row', async () => {
  const pkg = JSON.parse(await readFile(path.join(CORE, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./project-tool-registry'], './src/project-tool-registry.js')
  const block = await presetRow('preset-fishball-project')
  assert.match(block, /@deepseek-ai\/dsh-agent-preset/)
  assert.match(block, /^\s+id:\s*['"]?fishball-project['"]?\s*$/m, 'preset config id fishball-project')
  assert.ok(block.includes('fishball-core/project-tool-registry'), 'project tool root registered in the preset')
  assert.ok(block.includes('@deepseek-ai/dsh-tool-fs'), 'read-only file tools row')
  assert.match(block, /\bread:\s*true\b/)
  assert.match(block, /\breadImage:\s*true\b/)
  assert.match(block, /\bwrite:\s*false\b/)
  assert.match(block, /\bedit:\s*false\b/)
  assert.ok(!block.includes('dsh-tool-ask-user') && !block.includes('tool-ask-user'), 'no native ask-user row')
  assert.ok(!block.includes('dsh-tool-bash') && !block.includes('dsh-tool-pwsh') && !block.includes('tool-bash') && !block.includes('tool-pwsh'), 'no bash/pwsh row')
  assert.ok(!/\bwrite:\s*true\b/.test(block) && !/\bedit:\s*true\b/.test(block), 'no write/edit tool')
  const sameCompaction = block.includes('*compaction')
    || (block.includes('@deepseek-ai/dsh-compaction-basic') && block.includes('@deepseek-ai/dsh-command-compact'))
  assert.ok(sameCompaction, 'same built-in compaction group as main/task')
})

// docs/design/simple-watch: the session of one check of a watch.
test('watch check static: package.json exports ./check-tool-registry; cordis.patch.yml preset-fishball-check mounts that root, read-only file tools and the platform\'s shell, and nothing else', async () => {
  const pkg = JSON.parse(await readFile(path.join(CORE, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./check-tool-registry'], './src/check-tool-registry.js')
  const block = await presetRow('preset-fishball-check')
  assert.match(block, /@deepseek-ai\/dsh-agent-preset/)
  assert.match(block, /^\s+id:\s*['"]?fishball-check['"]?\s*$/m, 'preset config id fishball-check')
  const modules = [...block.matchAll(/^\s+name:\s*'?((?:@deepseek-ai|fishball-core)\/[\w-]+)'?\s*$/gm)].map(([, name]) => name).slice(1)
  assert.deepEqual(modules, ['fishball-core/check-tool-registry', '@deepseek-ai/dsh-tool-fs', '@deepseek-ai/dsh-tool-bash', '@deepseek-ai/dsh-tool-pwsh'])
  assert.match(block, /\{ read: true, readImage: true, write: false, edit: false \}/)
})

test('PS1 static contracts/index.d.ts: project identity, registerProjectSetup, port/record/standing/brief/card/message/projectSessions types', async () => {
  const dts = await readFile(path.join(CORE, 'contracts', 'index.d.ts'), 'utf8')
  assert.match(dts, /registerProjectSetup\s*\(pluginId:/)
  assert.match(dts, /role:\s*'project'/)
  assert.match(dts, /projectSessions\??:/)
  for (const name of [
    'ProjectBriefBlock', 'ProjectBrief', 'ProjectSessionStatus', 'ProjectHandoffStateName', 'ProjectHandoffRecord',
    'ProjectHandoffState', 'ProjectStanding', 'FishballProjectSessionPort', 'FishballProjectSessions',
    'ProjectArchiveResult', 'ProjectMessageResult', 'ProjectMessageSource', 'ProjectCardIssuer',
    'ProjectCardViewerScope', 'ProjectCardBinding', 'ProjectRefusalCode', 'LegacyProjectRefusalCode',
  ]) {
    assert.ok(new RegExp('export (interface|type) ' + name + '\\b').test(dts), 'index.d.ts declares ' + name)
  }
  const refusalType = dts.match(/export type ProjectRefusalCode\s*=([\s\S]*?)\n\s*\n/)?.[1] ?? ''
  assert.match(refusalType, /'project-create-main-only'/, 'ProjectRefusalCode has the main-only creation refusal')
  for (const method of ['projectHandoffState', 'bindProjectSession', 'projectBriefAdmitted']) {
    assert.ok(dts.includes(method), 'index.d.ts port method ' + method)
  }
})
