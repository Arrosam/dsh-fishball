/**
 * PS1 cold-restart native-open regression (real core + real taskboard composition).
 *
 * A persisted non-Default Project session reopened directly through DSH's native open/restore path (the
 * session controller's resume: installModelSelection + the stored preset's mount, never core's
 * projectSessionControls) must still get the full Project role setup: Project persona (not the default
 * coding-agent text or main persona), every Project tool, read/read_image-only file tools, read-only
 * permissions, the direct-reply boundary, and no duplicated history or brief. A normal core-resumed
 * Project session must not run the setup twice or duplicate its listeners.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { P4, briefEvents, eventsOfType, readLog, waitFor, waitIdle } from './p4-world.mjs'
import { PS1, waitProjectSettled, withPs1Restart } from './ps1-world.mjs'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const persona = await importBound(path.join(SRC, 'persona.js'))
const { MAIN } = await importBound(path.join(SRC, 'main', 'constants.js'))
const MAIN_DIRECT = MAIN.sessionDirectReply
const DIRECT_CUTOVER = 'plugin:fishball/direct-reply-cutover'
const DIRECT_REPLY = 'plugin:fishball/direct-reply'
const HISTORY_EVENTS = new Set(['user/message', 'assistant/message', 'assistant/attempt', 'turn/start', 'turn/end', 'step/start', 'step/end'])
const PROJECT_TOOLS = Object.freeze([
  'ask_user', 'ask_user_withdraw', 'message_user',
  'taskboard_read', 'taskboard_add', 'taskboard_update', 'taskboard_append', 'taskboard_attach',
  'taskboard_detach', 'taskboard_procedure', 'taskboard_step', 'taskboard_project', 'taskboard_write_watch_hook',
  'taskboard_project_exchange', 'taskboard_project_search',
  'read', 'read_image',
])
const FORBIDDEN_TOOLS = Object.freeze([
  'ask_user_question', 'run_code', 'write', 'edit', 'apply_patch', 'str_replace_editor', 'bash', 'pwsh',
  'taskboard_memo', 'taskboard_project_message', 'taskboard_watch_own', 'taskboard_read_own',
  'session_start', 'session_message', 'session_read', 'session_stop',
  'own_schedule_create', 'own_schedule_list', 'own_schedule_view', 'own_schedule_edit',
  'private_skill_list', 'private_skill_read', 'private_skill_create', 'private_skill_update',
  'private_skill_remove', 'private_skill_reload',
])
const textOf = (event) => (event?.data?.content ?? []).filter((block) => block?.type === P4.textBlock).map((block) => block.text).join('\n')
const requestsOf = (raw, sessionId) => raw.requests.filter((request) => request.sessionId === sessionId)

/** DSH's native session-controller resume composition for a stored preset: model selection + preset mount only. */
async function nativeOpenProject(w, sessionId) {
  const { installModelSelection } = await w.raw.sdk.host('dsh-agent')
  const presets = w.raw.ctx.agentPresets
  const preset = await presets.resolve(P4.preset)
  const selection = w.raw.ctx.agentDefaultModel.currentSelection()
  const { agent } = await w.raw.ctx.agents.resume({
    resumeSessionId: sessionId,
    agentOptions: {
      provider: selection.provider, model: selection.model,
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
    },
    setup: async (agentCtx) => {
      installModelSelection(agentCtx)
      await presets.mount(agentCtx, preset.id)
    },
  })
  return agent
}

function assertProjectSurface(w, agent, { system, tools }) {
  assert.ok(system.includes(persona.PROJECT_PERSONA_ROLE), 'Project persona is composed in the system prompt')
  assert.equal(system.includes(persona.PERSONA_ROLE), false, 'main persona is not composed for a Project session')
  assert.doesNotMatch(system, /\bcoding agent\b/i, 'the default coding-agent prompt is replaced')
  assert.equal(new Set(tools).size, tools.length, 'every tool is registered once: ' + JSON.stringify(tools))
  for (const name of PROJECT_TOOLS) assert.ok(tools.includes(name), 'Project has tool ' + name + ': ' + JSON.stringify(tools))
  for (const name of FORBIDDEN_TOOLS) assert.equal(tools.includes(name), false, 'Project must not have tool ' + name + ': ' + JSON.stringify(tools))
  for (const name of tools) assert.equal(name.startsWith('terminal_'), false, 'Project has no terminal tool ' + name)
  const policy = w.raw.ctx.sandboxPolicy
  const resolved = policy.resolve({ session: agent.session })
  assert.equal(resolved.mode, 'read-only', 'Project session resolves to the read-only sandbox mode')
  assert.equal(policy.overrideOf(agent.session) ?? null, null, 'Project session has no per-session sandbox override')
  assert.equal(typeof w.raw.instance[MAIN_DIRECT], 'function', 'direct-reply lookup is exposed')
}

test('PS1-COLD-NATIVE-OPEN-01 cold restart + DSH native open of a persisted Project session: full Project persona/tools/read-only/direct-reply setup, no resent brief or duplicated history', { timeout: 180000 }, async (t) => {
  const followUp = 'fbtest native-open owner follow-up'
  await withPs1Restart(t, { taskSessions: false }, async (w) => {
    const project = await w.createProject('fbtest native open')
    await waitProjectSettled(w, project.id)
    return { projectId: project.id, sessionId: project.sessionId }
  }, async (w, persisted) => {
    const { projectId, sessionId } = persisted
    assert.ok((await w.viewOf()).projects.some((project) => project.id === projectId), 'persisted Project survives the restart')
    assert.equal(w.raw.ctx.agents.get(sessionId), undefined, 'Project session is cold after the restart')
    const beforeLog = await readLog(w.raw, sessionId)
    assert.equal(briefEvents(beforeLog).length, 1, 'one brief in the persisted log before native open')
    const beforeBrief = briefEvents(beforeLog)[0]
    const beforeSeqs = new Set(beforeLog.map((event) => event.seq))
    const beforeOwners = beforeLog.filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'user').length
    const beforeTurns = eventsOfType(beforeLog, 'turn/start').length

    const agent = await nativeOpenProject(w, sessionId)
    assert.equal(agent.id, sessionId, 'native open resumes under the same persisted id')
    assert.equal(w.raw.ctx.agentPresets.presetForSession(agent.session), P4.preset, 'native open keeps the stored fishball-project preset')
    await waitIdle(agent, 'natively opened Project idle')

    const afterOpen = await readLog(w.raw, sessionId)
    assert.equal(briefEvents(afterOpen).length, 1, 'brief is not resent by the native open')
    assert.deepEqual(briefEvents(afterOpen)[0].data, beforeBrief.data, 'the stored brief event is unchanged')
    assert.deepEqual(afterOpen.filter((event) => !beforeSeqs.has(event.seq) && HISTORY_EVENTS.has(event.type)), [], 'native open appends no user/model/turn history')
    assert.equal(requestsOf(w.raw, sessionId).length, 0, 'native open alone makes no model request')

    const system = await w.raw.systemOf(agent)
    const tools = w.raw.toolsOf(agent)
    assertProjectSurface(w, agent, { system, tools })
    assert.deepEqual(eventsOfType(afterOpen, 'sandbox/mode'), [], 'native open appends no sandbox override event')
    const boundary = w.raw.instance[MAIN_DIRECT](sessionId)
    assert.ok(boundary && typeof boundary === 'object' && boundary.sessionId === sessionId, 'direct-reply boundary is available after native open: ' + JSON.stringify(boundary))
    const route = await w.raw.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(sessionId) })
    assert.equal(route.status, 200, 'session route: ' + route.text)
    assert.deepEqual(route.json, { sessionId, directReply: boundary }, 'session route exposes the Project direct-reply boundary')

    // One owner follow-up turn: the model request carries the Project persona and tools, the brief once, and only
    // this turn's new history; the stored log never re-appends the old model/history events.
    const { createUserMessage } = await w.raw.sdk.host('dsh-llm')
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: P4.textBlock, text: followUp }] }))
    await waitFor(() => requestsOf(w.raw, sessionId).length > 0, { label: 'native-opened Project follows up with a model request' })
    const request = requestsOf(w.raw, sessionId)[0]
    const modelMessages = JSON.parse(request.messages)
    const modelSystem = modelMessages.filter((message) => message.role === 'system')
      .map((message) => (message.content ?? []).filter((block) => block?.type === 'text').map((block) => block.text).join('\n')).join('\n')
    assert.ok(modelSystem.includes(persona.PROJECT_PERSONA_ROLE), 'follow-up model request system message carries the Project persona')
    assert.equal(modelSystem.includes(persona.PERSONA_ROLE), false, 'follow-up model request system message carries no main persona')
    assert.doesNotMatch(modelSystem, /\bcoding agent\b/i, 'follow-up model request is not the default coding-agent prompt')
    for (const name of PROJECT_TOOLS) assert.ok(request.tools.includes(name), 'follow-up request declares Project tool ' + name)
    assert.equal(request.messages.split(PS1.brief.goal).length - 1, 1, 'the brief appears exactly once in the model history')
    assert.ok(request.messages.includes(followUp), 'the owner follow-up is in the model history')
    await waitFor(async () => eventsOfType(await readLog(w.raw, sessionId), 'turn/end').length > 0, { label: 'native-opened follow-up turn ended' })
    await waitIdle(agent, 'native-opened Project idle after follow-up')
    const afterTurn = await readLog(w.raw, sessionId)
    assert.equal(briefEvents(afterTurn).length, 1, 'brief still appears exactly once after a follow-up turn')
    const owners = afterTurn.filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'user')
    assert.equal(owners.length, beforeOwners + 1, 'only the one owner follow-up user message was added')
    assert.ok(textOf(owners.at(-1)).includes(followUp), 'the new owner message is the follow-up')
    assert.equal(afterTurn.filter((event) => event.type === 'user/message' && textOf(event).includes(PS1.brief.goal)).length, 1, 'the stored brief appears exactly once in the session log')
    assert.equal(eventsOfType(afterTurn, 'turn/start').length, beforeTurns + 1, 'only this turn starts; old model/history events are not re-appended')
    for (const seq of beforeSeqs) assert.equal(afterTurn.filter((event) => event.seq === seq).length, 1, 'persisted event seq ' + seq + ' is not duplicated')
  })
})

test('PS1-CORE-RESUME-NO-DOUBLE-SETUP-01 normal core-resumed Project session after restart gets one Project setup and one listener set (no duplicate tools, cutover or direct-reply markers)', { timeout: 180000 }, async (t) => {
  const message = 'fbtest core-resumed project message'
  await withPs1Restart(t, { taskSessions: false }, async (w) => {
    const project = await w.createProject('fbtest core resume')
    await waitProjectSettled(w, project.id)
    return { projectId: project.id, sessionId: project.sessionId }
  }, async (w, persisted) => {
    const { projectId, sessionId } = persisted
    assert.equal(w.raw.ctx.agents.get(sessionId), undefined, 'Project session is cold after restart')
    const beforeLog = await readLog(w.raw, sessionId)
    assert.equal(eventsOfType(beforeLog, DIRECT_CUTOVER).length, 1, 'one direct-reply cutover before resume')
    const sent = await w.raw.instance.projectSessions.message({ projectId, text: message, messageId: 'fbtest-core-resume-1' })
    assert.equal(sent?.ok, true, 'core project message queues: ' + JSON.stringify(sent))
    const agent = await waitFor(() => w.raw.ctx.agents.get(sessionId), { label: 'core-resumed Project agent live' })
    await waitFor(() => requestsOf(w.raw, sessionId).length > 0, { label: 'core-resumed Project model request' })
    await waitFor(() => eventsOfType(agent.session.snapshotEvents(), 'turn/end').length > 0, { label: 'core-resumed Project turn ended' })
    await waitIdle(agent, 'core-resumed Project idle')
    assert.equal(agent.id, sessionId, 'core resume keeps the same id')
    const system = await w.raw.systemOf(agent)
    const tools = w.raw.toolsOf(agent)
    assertProjectSurface(w, agent, { system, tools })
    assert.equal(system.split(persona.PROJECT_PERSONA_ROLE).length - 1, 1, 'Project persona is applied once, not duplicated')
    const log = await readLog(w.raw, sessionId)
    assert.equal(briefEvents(log).length, 1, 'brief is not resent by core resume')
    assert.equal(eventsOfType(log, DIRECT_CUTOVER).length, 1, 'core resume does not append a second direct-reply cutover')
    assert.equal(log.filter((event) => event.type === 'user/message' && event.data?.source?.kind === P4.projectMessageSource && textOf(event) === message).length, 1, 'coordinator message delivered once')
    const boundary = w.raw.instance[MAIN_DIRECT](sessionId)
    assert.ok(boundary && boundary.sessionId === sessionId, 'direct-reply boundary present after core resume')
    // One owner follow-up turn yields exactly one direct-reply selection marker (no duplicate listeners).
    const { createUserMessage } = await w.raw.sdk.host('dsh-llm')
    const beforeTurns = eventsOfType(log, 'turn/end').length
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: P4.textBlock, text: 'fbtest core-resumed follow-up' }] }))
    await waitFor(async () => eventsOfType(await readLog(w.raw, sessionId), 'turn/end').length > beforeTurns, { label: 'core-resumed follow-up turn ended' })
    await waitIdle(agent, 'core-resumed Project idle after follow-up')
    const after = await readLog(w.raw, sessionId)
    const replies = eventsOfType(after, DIRECT_REPLY)
    assert.equal(replies.length, 1, 'exactly one direct-reply marker for the single follow-up turn: ' + JSON.stringify(replies))
    assert.equal(eventsOfType(after, DIRECT_CUTOVER).length, 1, 'still one cutover after the follow-up')
  })
})
