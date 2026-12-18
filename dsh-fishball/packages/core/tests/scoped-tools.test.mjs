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
    // F04a: the task fixture runs on the task root, which keeps every F04 denial.
    preset(F.task, 'fishball-core/task-tool-registry'),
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

// ---- F04 retraction of guidance the denied providers wrote themselves (requirements R1–R4) ----
// Real host rows: generic session query, subagent control and both delegation tools, Team.
// CUA cannot run in the fixture, so its section is contributed under its exact name through
// DSH's own systemPrompt.section. maxDepth 0 (the lower bound) makes both depth contexts
// non-empty for a root Agent, so their absence is observable.
const R = Object.freeze({
  rows: [
    { insert: [{ id: 'tool-session-query', name: '@deepseek-ai/dsh-tool-session-query' }] },
    { id: 'tool-subagent-control', disabled: false },
    { id: 'tool-subagent', disabled: false, config: { provider: 'spawn', toolName: 'subagent', maxDepth: 0 } },
    { id: 'tool-subagent-fork', disabled: false, config: { provider: 'fork', toolName: 'subagent_fork', maxDepth: 0 } },
  ],
  denied: [
    { name: 'tool:session-query', text: 'Use session_search to find relevant work from prior sessions' },
    { name: 'computer-use:dsh-cua', text: 'F04 CUA operation guidance marker', order: 'TOOL_COMPUTER_USE' },
    { name: 'team:policy', text: F.teamPolicy },
  ],
  contexts: ['subagent:identity', 'tool:subagent:depth', 'tool:subagent_fork:depth'],
  unrelated: {
    section: { name: 'fixture:unrelated-section', text: 'F04 unrelated section marker', order: 'TOOL_COMPUTER_USE' },
    context: { name: 'fixture:unrelated-context', text: 'F04 unrelated context marker' },
  },
  externalOwn: 'fixture_external_own',
  turns: 2,
})
const notice = name => `The earlier instructions from ${name} no longer apply.`
const occurrences = (text, part) => text.split(part).length - 1

async function retractionWorld(t, extra = []) {
  const h = await boot(t, [...R.rows, ...extra])
  const cua = R.denied.find(({ order }) => order)
  await h.call('contribute', { key: crypto.randomUUID(), sections: [cua, R.unrelated.section], contexts: [R.unrelated.context] })
  return h
}

/** A live session with Team mode on, so the Team provider writes its policy for it. */
async function teamSession(h, preset) {
  const sessionId = await session(h, preset)
  assert.equal(await h.call('setManagerTeamMode', { sessionId, enabled: true }), true)
  return sessionId
}

/** One turn: the cumulative system messages of its first request and the newest admitted context names. */
async function observe(h, sessionId) {
  const [request] = await h.call('turn', { sessionId })
  return { system: request.system, contexts: await h.call('contextNames', { sessionId }) }
}

// Section states: 'admitted' (in effect, never retracted), 'retracted' (admitted once, then exactly
// one retraction notice after it), 'never' (neither the text nor a notice ever reached the session).
const SECTION_STATE = Object.freeze({
  admitted: ({ system }, { name, text }) => system.includes(text) && occurrences(system, notice(name)) === 0,
  retracted: ({ system }, { name, text }) => system.includes(text) && occurrences(system, notice(name)) === 1
    && system.lastIndexOf(text) < system.lastIndexOf(notice(name)),
  never: ({ system }, { name, text }) => !system.includes(text) && occurrences(system, notice(name)) === 0,
})

function expect(view, label, { sections, contexts }) {
  for (const section of R.denied) assert.ok(SECTION_STATE[sections](view, section), `${label}: ${section.name} should be ${sections}`)
  assert.ok(SECTION_STATE.admitted(view, R.unrelated.section), `${label}: unrelated section`)
  assert.ok(view.contexts.includes(R.unrelated.context.name), `${label}: unrelated context`)
  assert.deepEqual(R.contexts.filter(name => view.contexts.includes(name)), contexts ? R.contexts : [], `${label}: subagent contexts in ${JSON.stringify(view.contexts)}`)
}

test('F04-R1/R2/R3 fresh scopes: Fishball never admits denied guidance or subagent contexts; ordinary keeps them', OPTIONS, async t => {
  const h = await retractionWorld(t)
  for (const role of [F.ordinary, F.main, F.task]) {
    const sessionId = await teamSession(h, role)
    const ordinary = role === F.ordinary
    // never admitted → still never admitted on the next step, with no spurious notice
    for (let step = 0; step < R.turns; step++) {
      expect(await observe(h, sessionId), `${role} step ${step}`, { sections: ordinary ? 'admitted' : 'never', contexts: ordinary })
    }
  }
})

test('F04-R1/R2/R3 adopted Agent: admitted → retracted once → stays retracted; ordinary peer unchanged', OPTIONS, async t => {
  const h = await retractionWorld(t)
  const adopted = await teamSession(h, F.ordinary)
  const peer = await teamSession(h, F.ordinary)
  for (const id of [adopted, peer]) expect(await observe(h, id), 'before adoption', { sections: 'admitted', contexts: true })
  await h.call('adoptRegistry', { sessionId: adopted, key: crypto.randomUUID() })
  for (let step = 0; step < R.turns; step++) {
    expect(await observe(h, adopted), `adopted step ${step}`, { sections: 'retracted', contexts: false })
    expect(await observe(h, peer), `peer step ${step}`, { sections: 'admitted', contexts: true })
  }
})

test('F04-R4 a shared section keeps allowed tools\' guidance when the Fishball root takes over', OPTIONS, async t => {
  const h = await retractionWorld(t)
  const shared = { section: 'fixture:shared', guide: 'shared-admission:', shared: true }
  const names = [F.external, 'cua']
  await mount(h, probes('shared', names).map(probe => ({ ...probe, ...shared })))
  // A second external tool with its own section, unrelated to every denied provider.
  const [own] = probes('own', [R.externalOwn])
  await mount(h, [own])
  const adopted = await session(h, F.ordinary)
  // DSH lists a shared section's tools in name order.
  const admitted = list => shared.guide + JSON.stringify(list.toSorted())
  const before = await observe(h, adopted)
  assert.ok(before.system.includes(admitted(names)), 'ordinary scope names every tool')
  await h.call('adoptRegistry', { sessionId: adopted, key: crypto.randomUUID() })
  for (let step = 0; step < R.turns; step++) {
    const { system } = await observe(h, adopted)
    assert.equal(occurrences(system, notice(shared.section)), 0, `step ${step}: shared section must not be retracted`)
    assert.ok(system.lastIndexOf(admitted([F.external])) > system.lastIndexOf(admitted(names)), `step ${step}: allowed guidance in effect`)
    assertGuide(system, own, true)
  }
})
