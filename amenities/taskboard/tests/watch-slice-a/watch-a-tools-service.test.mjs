// Watch slice A tool surfaces and service integration: projectEntries watch tools, service.watch, add/update/attach.
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { answer } from '../v4-support.mjs'
import { activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, NOW } from './helpers.mjs'

// tools.js and project-entries.js read DSH's defineTool, so they are imported bound to the current DSH.
const { projectEntries, projectScopeOf } = await importBound(path.join(import.meta.dirname, '..', '..', 'src', 'project-entries.js'))

function findTool(defs, name) {
  const tool = defs.find((entry) => entry.name === name)
  assert.ok(tool, 'tool ' + name + ' is mounted: ' + JSON.stringify(defs.map((entry) => entry.name)))
  return tool
}
const sortedKeys = (value) => Object.keys(value ?? {}).sort()
const fieldKeys = (tool) => sortedKeys(tool.parameters?.properties ?? tool.parameters)

test('projectEntries mounts taskboard_watch_pause/resume/convert for main and Project managers with exact fields', () => {
  const service = {}
  const agent = { id: 'agent-main' }
  for (const [label, identity] of [
    ['main', { role: 'main', sessionId: 'main-session' }],
    ['project', { role: 'project', projectId: 'p_other' }],
  ]) {
    const defs = projectEntries({ service, agent, identity, ownerWords: async () => [] })
    const pause = findTool(defs, 'taskboard_watch_pause')
    const resume = findTool(defs, 'taskboard_watch_resume')
    const convert = findTool(defs, 'taskboard_watch_convert')
    assert.deepEqual(fieldKeys(pause), ['expectedVersion', 'id'], label + ' pause fields include optional expectedVersion')
    assert.deepEqual(fieldKeys(resume), ['expectedVersion', 'id'], label + ' resume fields include optional expectedVersion')
    assert.deepEqual(fieldKeys(convert), ['expectedVersion', 'id', 'watch'], label + ' convert fields')
    for (const tool of [pause, resume, convert]) assert.ok(typeof tool.description === 'string' && tool.description.length > 0, tool.name + ' description')
    assert.equal(typeof pause.execute, 'function')
  }
  assert.deepEqual(projectScopeOf({ role: 'main', sessionId: 'x' }), { role: 'main', projectId: 'p_default' })
  assert.deepEqual(projectScopeOf({ role: 'project', projectId: 'p_other' }), { role: 'project', projectId: 'p_other' })
  assert.equal(projectScopeOf({ role: 'project', projectId: 'p_default' }), undefined)
  assert.equal(projectScopeOf({ role: 'task' }), undefined)
})

test('watch tools refuse a foreign agent and extra keys before any service call, and delegate to owner service methods', async () => {
  const calls = []
  const service = {
    async watchPause(...args) { calls.push(['pause', clone(args)]); return { ok: true, marker: 'paused' } },
    async watchResume(...args) { calls.push(['resume', clone(args)]); return { ok: true, marker: 'resumed' } },
    async watchConvert(...args) { calls.push(['convert', clone(args)]); return { ok: true, marker: 'converted' } },
  }
  const agent = { id: 'agent-main' }
  const identity = { role: 'main', sessionId: 'main-session' }
  const defs = projectEntries({ service, agent, identity, ownerWords: async () => [] })
  const pause = findTool(defs, 'taskboard_watch_pause')
  const resume = findTool(defs, 'taskboard_watch_resume')
  const convert = findTool(defs, 'taskboard_watch_convert')

  const foreign = await pause.execute({ id: 't_1' }, { agent: { id: 'other-agent' }, callId: 'call-foreign' })
  assert.equal(foreign.ok, false)
  assert.equal(foreign.code, 'not-manager')
  assert.equal(calls.length, 0, 'foreign agent never reaches service')
  const foreignProject = projectEntries({ service, agent, identity: { role: 'project', projectId: 'p_other' }, ownerWords: async () => [] })
  const projectPause = findTool(foreignProject, 'taskboard_watch_pause')
  const foreignProjOut = await projectPause.execute({ id: 't_1' }, { agent: { id: 'other' } })
  assert.equal(foreignProjOut.ok, false)
  assert.equal(foreignProjOut.code, 'project-not-owned')
  assert.equal(calls.length, 0)

  const extra = await pause.execute({ id: 't_1', surprise: true }, { agent, callId: 'call-extra' })
  assert.equal(extra.ok, false)
  assert.equal(extra.code, 'invalid-input')
  assert.equal(extra.field, 'surprise')
  assert.equal(calls.length, 0, 'extra key never reaches service')

  const paused = await pause.execute({ id: 't_1', expectedVersion: 4 }, { agent, callId: 'call-1' })
  assert.equal(paused.ok, true, JSON.stringify(paused))
  assert.equal(paused.marker, 'paused')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'pause')
  const pauseArgs = JSON.stringify(calls[0][1])
  assert.ok(pauseArgs.includes('t_1'), 'task id reaches service: ' + pauseArgs)
  assert.ok(pauseArgs.includes('p_default'), 'trusted main scope reaches service: ' + pauseArgs)
  assert.ok(pauseArgs.includes('expectedVersion') && pauseArgs.includes('4'), 'optional expectedVersion reaches service: ' + pauseArgs)

  const resumed = await resume.execute({ id: 't_2', expectedVersion: 7 }, { agent })
  assert.equal(resumed.ok, true, JSON.stringify(resumed))
  assert.equal(resumed.marker, 'resumed')
  assert.equal(calls[1][0], 'resume')
  assert.ok(JSON.stringify(calls[1][1]).includes('expectedVersion') && JSON.stringify(calls[1][1]).includes('7'), 'resume expectedVersion reaches service')
  const converted = await convert.execute({ id: 't_3', watch: makeWatchInput(), expectedVersion: 2 }, { agent, callId: 'call-3' })
  assert.equal(converted.ok, true, JSON.stringify(converted))
  assert.equal(converted.marker, 'converted')
  assert.equal(calls[2][0], 'convert')
  const convertArgs = JSON.stringify(calls[2][1])
  assert.ok(convertArgs.includes('t_3') && convertArgs.includes('schema') && convertArgs.includes('p_default'), 'convert args carry id/watch/trusted scope: ' + convertArgs)
})

test('service.watch surface and owner methods exist and delegate to the bound coordinator', async (t) => {
  const h = await coordinatorHarness(t)
  for (const name of ['finish', 'inspect', 'reconcile']) assert.equal(typeof h.service.watch[name], 'function', 'service.watch.' + name)
  for (const name of ['watchPause', 'watchResume', 'watchConvert']) assert.equal(typeof h.service[name], 'function', 'service.' + name)
  const out = await h.addWatch(makeWatchInput())
  const id = out.created[0].id
  const inspected = await h.service.watch.inspect({ taskId: id })
  assert.equal(inspected.ok, true)
  assert.equal(inspected.detail.watchId, h.watch(id).id)
  const paused = await h.service.watchPause({ id })
  assert.equal(paused.ok, true, JSON.stringify(paused))
  assert.equal(h.watch(id).lifecycle.state, 'paused')
  const resumed = await h.service.watchResume({ id })
  assert.equal(resumed.ok, true, JSON.stringify(resumed))
  assert.equal(h.watch(id).lifecycle.state, 'active')
  const reconciled = await h.service.watch.reconcile()
  assert.equal(reconciled.ok, true, JSON.stringify(reconciled))
  const a = await activeWatch(h)
  const ack = await h.service.watch.finish(a.request(foundResult()))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'found')
})

test('coordinator pause/resume honor expectedVersion: a stale version is refused stale without Host edits; the matching version succeeds', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput())
  assert.equal(out.ok, true)
  const id = out.created[0].id
  const version = h.task(id).version
  h.clearCalls()
  const stalePause = await answer(() => h.service.watchPause({ id, expectedVersion: version + 99 }))
  assert.equal(stalePause.ok, false, JSON.stringify(stalePause))
  assert.equal(stalePause.code, 'stale')
  assert.equal(stalePause.field, 'expectedVersion')
  assert.equal(h.callsOf('edit').length, 0, 'stale pause never edits Host')
  assert.equal(h.watch(id).lifecycle.state, 'active')
  const paused = await answer(() => h.service.watchPause({ id, expectedVersion: version }))
  assert.equal(paused.ok, true, JSON.stringify(paused))
  assert.equal(h.watch(id).lifecycle.state, 'paused')
  // Simulate a concurrent board write bumping the task version after the read used for Resume.
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === id ? { ...task, version: task.version + 1 } : task),
  }))
  const newVersion = h.task(id).version
  assert.notEqual(newVersion, version, 'task version changed since the stale resume snapshot')
  h.clearCalls()
  const staleResume = await answer(() => h.service.watchResume({ id, expectedVersion: version }))
  assert.equal(staleResume.ok, false, JSON.stringify(staleResume))
  assert.equal(staleResume.code, 'stale')
  assert.equal(h.callsOf('edit').length, 0, 'stale resume never edits Host')
  assert.equal(h.watch(id).lifecycle.state, 'paused')
  const resumed = await answer(() => h.service.watchResume({ id, expectedVersion: newVersion }))
  assert.equal(resumed.ok, true, JSON.stringify(resumed))
  assert.equal(h.watch(id).lifecycle.state, 'active')
})

test('taskboard add/update integration: new watching requires v2 watch, huge note/title rules hold, add creates no task session, attach/bind refused', async (t) => {
  const h = await coordinatorHarness(t)
  const noWatch = await h.service.add({ tasks: [{ title: 'No watch', kind: 'watching', status: 'watching', goal: 'g', criteria: 'c', background: 'b' }] }).catch((error) => ({ ok: false, code: error.code, field: error.field, details: error.details }))
  assert.equal(noWatch.ok, false)
  assert.equal(noWatch.code, 'invalid-input')
  assert.equal(noWatch.field, 'tasks[0].watch')
  assert.ok(String(noWatch.details?.hint ?? noWatch.message ?? '').length > 0)
  const legacyArm = await h.service.add({ tasks: [{ title: 'Legacy arm', kind: 'watching', status: 'watching', watch: { id: 'wa_1', hookId: 'wh_1', title: 'T', kind: 'timer', state: 'armed' } }] }).catch((error) => ({ ok: false, code: error.code, field: error.field, details: error.details }))
  assert.equal(legacyArm.ok, false)
  assert.equal(legacyArm.code, 'invalid-input')
  assert.ok(String(legacyArm.field).startsWith('tasks[0].watch'), 'legacy arm refused on new watching task: ' + legacyArm.field)

  const added = await h.addWatch(makeWatchInput(), { title: 'Scheduled card' })
  assert.equal(added.ok, true, JSON.stringify(added))
  const id = added.created[0].id
  const task = h.task(id)
  assert.ok(!task.taskSessionId, 'no task session for scheduled watch')
  assert.equal('procedure' in task, false)
  assert.equal('brief' in task, false)
  assert.equal(added.created[0].handoff?.code, 'scheduled-watch')

  const tooLongTitle = await h.service.add({ tasks: [{ title: 'x'.repeat(201), kind: 'watching', status: 'watching', watch: makeWatchInput() }] }).catch((error) => ({ ok: false, code: error.code, field: error.field, details: error.details }))
  assert.equal(tooLongTitle.ok, false)
  assert.equal(tooLongTitle.code, 'invalid-input')
  assert.ok(String(tooLongTitle.field).startsWith('tasks[0].title'), 'title limit field: ' + tooLongTitle.field)
  const hugeNote = await h.service.add({ tasks: [{ title: 'Huge note', kind: 'watching', status: 'watching', note: 'n'.repeat(20_000), watch: makeWatchInput() }] }).catch((error) => ({ ok: false, code: error.code, field: error.field, details: error.details }))
  assert.equal(hugeNote.ok, false)
  assert.equal(hugeNote.code, 'limit-reached')
  assert.ok(String(hugeNote.field).includes('note'), 'huge note refusal names note: ' + hugeNote.field)

  const bind = await h.service.taskPort.bindTaskSession({ taskId: id, taskSessionId: 'session-x' })
  assert.deepEqual(bind, { ok: false, code: 'watch-no-task-session', field: 'taskSessionId' })
  const attach = await answer(() => h.service.attach({ taskId: id, sessionId: 'session-x', target: 't-fbtestv4aaaaaaaaaa' }))
  assert.equal(attach.ok, false)
  assert.equal(attach.code, 'watch-not-attachable')
  assert.equal(attach.field, 'taskId')

  const invalidSource = await h.service.update({ id, watch: makeWatchInput({ lookIn: { sources: ['slack:workspace'] } }) }).catch((error) => ({ ok: false, code: error.code, field: error.field, details: error.details }))
  assert.equal(invalidSource.ok, false)
  assert.equal(invalidSource.code, 'watch-source-unavailable')
  assert.equal(invalidSource.field, 'watch.lookIn.sources[0]')
  assert.equal(h.task(id).title, 'Scheduled card', 'refused update leaves board unchanged')
})
