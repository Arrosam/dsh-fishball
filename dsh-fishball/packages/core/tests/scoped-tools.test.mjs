import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { bootCore } from './support/core-world.mjs'

// Independent rc.2 inventory. Batches fit in the scripted provider's recent-message window.
const SESSION = ['list_session', 'session_send_message', 'session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read']
const SUBAGENT = ['subagent', 'subagent_fork', 'subagent_oar', 'list_subagent_models', 'list_agents', 'send_message', 'interrupt_agent', 'wait_agent']
const TEAM = ['team_task_create', 'team_task_get', 'team_task_list', 'team_task_update']
const SKILL = 'skill'
const BLOCKED = [...SESSION, ...SUBAGENT, ...TEAM, SKILL, 'cua', 'cua_run_code']
const F = Object.freeze({
  extension: join(import.meta.dirname, 'manager', 'scoped-tools-world.mjs'),
  main: 'fishball', task: 'fixture-task', ordinary: 'fixture-ordinary',
  external: 'session_search_extension', batchSize: 4,
  skill: { name: 'scope-check', description: 'F04 general catalog marker', content: 'scope check' },
  teamPolicy: 'Agent Teams is available in this session.',
})
const OPTIONS = { timeout: 120_000 }
const preset = (id, name) => ({
  id: `preset-${id}`, name: '@deepseek-ai/dsh-agent-preset',
  config: { id, plugins: [{ id: 'registry', name }] },
})

// rc.2 rejects two definitions in the same host layer, even with Team mode off.
async function boot(t, extra = [{ id: 'tool-agent-team', disabled: true }]) {
  const overlay = [{ insert: [
    preset(F.ordinary, '@deepseek-ai/dsh-tool-registry-native'),
    preset(F.task, 'fishball-core/tool-registry'),
  ] }, ...extra]
  const h = await bootCore(undefined, { extension: F.extension, overlay })
  t.after(() => h.stop())
  return h
}

async function session(h, preset) {
  const sessionId = preset === F.main ? (await h.call('ensure')).id : (await h.call('create', { agentPreset: preset })).sessionId
  assert.equal((await h.call('presets', { sessionId })).preset, preset)
  return sessionId
}

function probes(source, names = BLOCKED) {
  return names.map(name => ({
    name, marker: `result:${source}:${name}`, guide: `guidance:${source}:${name}:end`, section: `fixture:${source}:${name}`,
  }))
}

// rc.2 appends retractions; it preserves historical system messages until compaction.
// A forbidden tool, unlike a removed extension, must never have been admitted at all.
function assertGuide(system, { name, guide, section }, visible) {
  const admission = system.lastIndexOf(guide)
  const retirement = system.lastIndexOf(`The earlier instructions from ${section} no longer apply.`)
  if (name !== F.external && !visible) assert.ok(!system.includes(guide), guide)
  assert.equal(admission > retirement, visible, guide)
}

async function mount(h, definitions, sessionId) {
  const key = crypto.randomUUID()
  await h.call('mount', { key, probes: definitions, sessionId })
  return () => h.call('unmount', { key })
}

// A denied or absent tool must fail by both paths without entering *any* handler,
// not just the one expected to win in a given scope.
async function check(h, sessionId, definitions, allowed, retired = []) {
  let declarations
  for (let i = 0; i < definitions.length; i += F.batchSize) {
    const batch = definitions.slice(i, i + F.batchSize)
    const names = batch.map(({ name }) => name)
    const row = await h.call('exercise', { sessionId, names })
    declarations ??= row.declarations
    const expected = batch.filter(probe => allowed.includes(probe))
    const markers = expected.map(({ marker }) => marker)
    for (const step of [true, false]) {
      assert.deepEqual(row.calls.filter(call => call.step === step).map(call => call.marker).sort(), markers.toSorted(), `step=${step}, ${names}`)
    }
    for (const [index, probe] of batch.entries()) {
      const { name, marker } = probe
      const visible = expected.includes(probe)
      const offered = row.declarations.filter(tool => tool.name === name)
      assert.deepEqual(offered.map(tool => tool.description), visible ? [marker] : [], name)
      assertGuide(row.system, probe, visible)
      assert.equal(row.step[index].isError, !visible, `model: ${marker}`)
      assert.equal(row.direct[index].isError, !visible, `direct: ${marker}`)
      if (visible) {
        assert.equal(row.step[index].text, marker)
        assert.equal(row.direct[index].value, marker)
      }
    }
    for (const probe of retired) assertGuide(row.system, probe, false)
  }
  return declarations
}

test('F04-1/3 inherited → local shadow → inherited; ordinary native preset unchanged', OPTIONS, async t => {
  const h = await boot(t)
  const inherited = probes('host', [...BLOCKED, F.external])
  await mount(h, inherited)
  const ordinary = await session(h, F.ordinary)
  const control = () => check(h, ordinary, inherited, inherited)
  const before = await control()
  for (const role of [F.main, F.task]) {
    const id = await session(h, role)
    const local = probes(role, [...BLOCKED, F.external])
    await check(h, id, inherited, [inherited.at(-1)])
    const dispose = await mount(h, local, id)
    await check(h, id, local, [local.at(-1)], inherited)
    await dispose()
    await check(h, id, inherited, [inherited.at(-1)], local)
  }
  assert.deepEqual(await control(), before)
})

test('F04-1/2 local → absent → late host → absent → remounted host', OPTIONS, async t => {
  const h = await boot(t)
  const ids = []
  for (const role of [F.main, F.task]) {
    const id = await session(h, role)
    ids.push(id)
    const local = probes(role)
    const dispose = await mount(h, local, id)
    await check(h, id, local, [])
    await dispose()
  }
  const late = probes('late', [F.external, ...BLOCKED])
  const again = probes('remount', [F.external])
  for (const id of ids) await check(h, id, again, [])
  const dispose = await mount(h, late)
  for (const id of ids) await check(h, id, late, [late[0]])
  await dispose()
  for (const id of ids) await check(h, id, [late[0]], [])
  await mount(h, again)
  for (const id of ids) await check(h, id, again, again, late)
})

test('F04-1 disposal during prompt assembly cannot leak captured blocked guidance', OPTIONS, async t => {
  const h = await boot(t)
  for (const role of [F.ordinary, F.main, F.task]) {
    const sessionId = await session(h, role)
    const definitions = probes(role, TEAM)
    const key = crypto.randomUUID()
    await h.call('mount', { sessionId, key, probes: definitions })
    const { system, disposed } = await h.call('disposeDuringAssembly', { sessionId, key })
    assert.ok(disposed, role)
    for (const probe of definitions) assertGuide(system, probe, role === F.ordinary)
  }
})

test('F04-1 mixed guidance names only tools available to the caller', OPTIONS, async t => {
  const h = await boot(t)
  const shared = { section: 'fixture:mixed', guide: 'mixed-admission:', shared: true }
  const names = [F.external, ...TEAM]
  await mount(h, probes('mixed', names).map(probe => ({ ...probe, ...shared })))
  for (const role of [F.ordinary, F.main, F.task]) {
    const [request] = await h.call('turn', { sessionId: await session(h, role) })
    const admitted = role === F.ordinary ? names : [F.external]
    assert.ok(request.system.includes(shared.guide + JSON.stringify(admitted)), role)
  }
})

test('F04-1 native Team policy and generic skill catalog follow admission', OPTIONS, async t => {
  const h = await boot(t, [{ id: 'tool-skill', disabled: false }])
  await h.call('seedSkill', { skill: F.skill })
  for (const role of [F.ordinary, F.main, F.task]) {
    const sessionId = await session(h, role)
    assert.equal(await h.call('setManagerTeamMode', { sessionId, enabled: true }), true)
    const [request] = await h.call('turn', { sessionId })
    const visible = role === F.ordinary
    for (const name of [...TEAM, SKILL]) assert.equal(request.tools.includes(name), visible, `${role}: ${name}`)
    assert.equal(request.system.includes(F.teamPolicy), visible, `${role}: Team policy`)
    assert.equal(request.texts.includes(F.skill.description), visible, `${role}: skill catalog`)
  }
})
