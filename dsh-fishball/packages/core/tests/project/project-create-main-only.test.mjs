/**
 * Only main creates Projects (owner's decision, 2026-12-23), over the real core main row and the real task board
 * (./ps1-world.mjs): a Project session, a task session and any other session cannot. Written from the requirements.
 *
 * Creation calls are the scripted model's own tool calls in a real turn (`modelState.hook` `calls`), so they pass the
 * tool the board registered on that Session. Test data is marked `fbtest`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { P4, briefEvents, callTool, eventsOfType, json, waitFor, waitIdle } from './p4-world.mjs'
import { PS1, waitProjectSettled, withPs1Restart, withPs1World } from './ps1-world.mjs'

const TOOL = 'taskboard_project'
const PROGRAM = 'run_code'
/** The refusal as the requirement spells it; roles-contracts.test.mjs checks the contract constant. */
const MAIN_ONLY = 'project-create-main-only'
const OPTIONS = Object.freeze({ timeout: 180_000 })
const createArgs = (name, over = {}) => ({ action: 'create', name, ...PS1.brief, ...over })

/** The board's committed Projects and tasks: what a refused creation leaves unchanged. */
async function boardOf(w) {
  const { revision, projects, tasks } = await w.viewOf()
  return {
    revision, tasks: tasks.map((task) => task.id).sort(),
    projects: projects.map(({ id, name, parent_project_id, projectSessionId }) => ({ id, name, parent_project_id, projectSessionId })).sort((a, b) => a.id.localeCompare(b.id)),
  }
}

/** Creation calls a Project session may try: every parent partition, an omitted parent and a name already taken. */
const attemptsOf = ({ own, parent, other, takenName }) => [
  createArgs('fbtest under itself', { parent_project_id: own }),
  createArgs('fbtest under root', { parent_project_id: PS1.defaultProject }),
  createArgs('fbtest no parent'),
  createArgs('fbtest under its parent', { parent_project_id: parent }),
  createArgs('fbtest under another Project', { parent_project_id: other }),
  createArgs(takenName, { parent_project_id: own }),
]

/** The next model request `accepts(sessionId)` holds for answers with `argsOf(sessionId)` as TOOL calls in one message. */
function armCalls(w, accepts, argsOf) {
  w.raw.modelState.hook = async ({ sessionId }) => {
    if (!accepts(sessionId)) return undefined
    w.raw.modelState.hook = undefined
    return { calls: (await argsOf(sessionId)).map((args) => ({ name: TOOL, args })) }
  }
}

/** Every TOOL call of a Session's log: its turn, arguments and parsed answer. */
async function toolCallsOf(w, sessionId) {
  const log = await w.logOf(sessionId)
  const answers = new Map(eventsOfType(log, 'tool/result').map(({ data }) => [data.message.toolCallId, data.message.content.map((block) => block.text).join('')]))
  return eventsOfType(log, 'tool/call').filter(({ data }) => data.name === TOOL)
    .map(({ data }) => ({ turn: data.turn, args: JSON.parse(data.arguments), answer: JSON.parse(answers.get(data.callId)) }))
}

/** One owner turn of a live Session whose model makes `attempts` at once; answers those calls. */
async function attemptInTurn(w, sessionId, attempts, text = 'fbtest please split this up') {
  const agent = w.raw.ctx.agents.get(sessionId)
  await waitIdle(agent, 'idle before the attempt')
  const [callsBefore, turnsBefore] = [(await toolCallsOf(w, sessionId)).length, eventsOfType(await w.logOf(sessionId), 'turn/end').length]
  armCalls(w, (id) => id === sessionId, () => attempts)
  const { createUserMessage } = await w.raw.sdk.host('dsh-llm')
  agent.followup(createUserMessage({ source: { ...P4.userSource }, content: [{ type: P4.textBlock, text }] }))
  await waitFor(async () => eventsOfType(await w.logOf(sessionId), 'turn/end').length > turnsBefore, { label: 'attempt turn ended' })
  await waitIdle(agent, 'idle after the attempt')
  return (await toolCallsOf(w, sessionId)).slice(callsBefore)
}

function assertRefused(calls, attempts, label) {
  assert.deepEqual(calls.map((call) => call.args), attempts, label + ': every attempt reached the tool')
  for (const { args, answer } of calls) assert.deepEqual([answer.ok, answer.code], [false, MAIN_ONLY], label + ': ' + args.name + ' ' + json(answer))
}

/** A call of a tool that is not on `agent`'s surface. */
async function assertUnknownTool(agent, name, args, label) {
  const out = await callTool(agent, name, args)
  assert.equal(out.isError, true, label + ': ' + out.text)
  assert.ok(out.text.includes('unknown tool "' + name + '"'), label + ': ' + out.text)
}

/** One created Project: its own Session, which holds one brief, settled on the board. */
async function assertStartedOnce(w, project) {
  const record = await waitProjectSettled(w, project.id)
  assert.equal(record.projectSessionId, project.sessionId, project.name + ': bound to its Session')
  assert.equal(briefEvents(await w.logOf(project.sessionId)).length, 1, project.name + ': one brief')
}

/** Settles the board and waits out late writes, then checks it is still `before`. */
async function assertBoardUnchanged(w, before, label) {
  await w.quiet()
  assert.deepEqual(await boardOf(w), before, label + ': board unchanged')
}

/** Main's three-level chain plus one Project beside it. */
async function createTree(w) {
  const first = await w.createProject('fbtest level 1')
  const second = await w.createProject('fbtest level 2', first.id)
  const third = await w.createProject('fbtest level 3', second.id)
  const beside = await w.createProject('fbtest beside')
  const tree = [first, second, third, beside]
  for (const project of tree) await assertStartedOnce(w, project)
  return tree
}

test('CREATE-MAIN-01 main creates one, two and three levels through its own tool: every Project has its chosen parent, its own Session and one brief', OPTIONS, async (t) => {
  await withPs1World(t, {}, async (w) => {
    const tree = await createTree(w)
    const [first, second, third] = tree
    const { projects } = await boardOf(w)
    assert.equal(projects.length, tree.length + 1, 'the created Projects and Default: ' + json(projects))
    const parentOf = (project) => projects.find((entry) => entry.id === project.id).parent_project_id
    assert.deepEqual([parentOf(second), parentOf(third)], [first.id, second.id], 'main chose the parents')
    assert.equal(new Set(tree.map((project) => project.sessionId)).size, tree.length, 'one Session each')
  })
})

test('CREATE-PROJECT-01 a Project session is refused in its first turn: several creations in one message, with other names and parents, all answer project-create-main-only and add nothing', OPTIONS, async (t) => {
  await withPs1World(t, {}, async (w) => {
    const parent = await w.createProject('fbtest parent')
    const other = await w.createProject('fbtest other')
    for (const project of [parent, other]) await assertStartedOnce(w, project)
    const known = new Set([parent.sessionId, other.sessionId])
    let attempts
    armCalls(w, (id) => id?.startsWith(P4.prefix) && !known.has(id), async (sessionId) => {
      const own = (await w.viewOf()).projects.find((project) => project.projectSessionId === sessionId).id
      attempts = attemptsOf({ own, parent: parent.id, other: other.id, takenName: other.name })
      return attempts
    })
    const project = await w.createProject('fbtest first turn', parent.id)
    const calls = await toolCallsOf(w, project.sessionId)
    assertRefused(calls, attempts, 'first turn')
    assert.deepEqual([...new Set(calls.map((call) => call.turn))], [1], 'all in the first turn')
    await assertStartedOnce(w, project)
    assert.deepEqual((await boardOf(w)).projects.map((entry) => entry.id), [PS1.defaultProject, parent.id, other.id, project.id].sort(), 'only main\'s Projects exist')
  })
})

test('CREATE-PROJECT-02 a Project session at every level is refused in a later turn, again and again, with the board unchanged; main still creates afterwards', OPTIONS, async (t) => {
  await withPs1World(t, {}, async (w) => {
    const tree = await createTree(w)
    const [first, second, third, beside] = tree
    const before = await boardOf(w)
    for (const [project, parent] of [[first, PS1.defaultProject], [second, first.id], [third, second.id]]) {
      const attempts = attemptsOf({ own: project.id, parent, other: beside.id, takenName: beside.name })
      assertRefused(await attemptInTurn(w, project.sessionId, attempts), attempts, project.name)
    }
    const again = [createArgs('fbtest again', { parent_project_id: first.id })]
    assertRefused(await attemptInTurn(w, first.sessionId, again), again, 'a repeated attempt')
    await assertBoardUnchanged(w, before, 'Project sessions')
    assert.deepEqual(new Set(w.raw.requests.map((request) => request.sessionId).filter((id) => id.startsWith(P4.prefix))), new Set(tree.map((project) => project.sessionId)), 'no other Project Session ran')
    await assertStartedOnce(w, await w.createProject('fbtest again', second.id))
  })
})

test('CREATE-OTHER-01 with DSH\'s program executor, a Project session has no run_code, and its child Agent and an ordinary Session have no taskboard_project, called directly or from a program', OPTIONS, async (t) => {
  const programs = []
  // Stands in for the program process only (a nested macOS sandbox cannot start one): DSH's own executor builds the bindings.
  const scriptedRuntime = async ({ bindings }) => {
    const { functions } = bindings.find(({ global }) => global === 'tools')
    programs.push({ offered: Object.hasOwn(functions, TOOL), type: typeof functions[TOOL] })
    return { success: true, output: [] }
  }
  await withPs1World(t, { executor: 'ptc', scriptedRuntime }, async (w) => {
    const project = await w.createProject('fbtest program')
    await assertStartedOnce(w, project)
    const before = await boardOf(w)
    const args = createArgs('fbtest from elsewhere', { parent_project_id: project.id })
    const program = { description: 'Create a Project', code: 'await tools.' + TOOL + '(' + json(args) + ')' }
    assert.equal(w.raw.toolsOf(project.agent).includes(PROGRAM), false, 'the Project session is offered no run_code')
    await assertUnknownTool(project.agent, PROGRAM, program, 'Project session program')
    assert.deepEqual(programs, [], 'its program never ran')
    for (const [label, meta] of [['child Agent', { parentSession: project.sessionId, origin: 'subagent' }], ['ordinary Session', {}]]) {
      const { agent } = await w.raw.ctx.agents.create({
        sessionId: 'session-fbtest-' + label.toLowerCase().replaceAll(' ', '-'), meta: { cwd: w.raw.home, ...meta },
        agentOptions: w.raw.ctx.agentDefaultModel.currentSelection(),
      })
      assert.deepEqual(w.raw.toolsOf(agent).filter((name) => [PROGRAM, TOOL].includes(name)), [PROGRAM], label + ': programs, but no ' + TOOL)
      await assertUnknownTool(agent, TOOL, args, label + ' direct call')
      const ran = await callTool(agent, PROGRAM, program)
      assert.deepEqual(programs.splice(0), [{ offered: false, type: 'undefined' }], label + ': the program has no ' + TOOL + ' to call: ' + ran.text)
    }
    await assertBoardUnchanged(w, before, 'other callers')
  })
})

test('CREATE-TASK-01 a task session has no taskboard_project, for a task of Default and of a Project alike', OPTIONS, async (t) => {
  await withPs1World(t, { taskSessions: true }, async (w) => {
    const project = await w.createProject('fbtest tasks')
    await assertStartedOnce(w, project)
    for (const projectId of [PS1.defaultProject, project.id]) {
      const task = await w.addTask(projectId, 'fbtest task of ' + projectId)
      const agent = w.raw.ctx.agents.get(task.taskSessionId)
      assert.ok(agent, 'precondition: the task has a live task session')
      const before = await boardOf(w)
      assert.equal(w.raw.toolsOf(agent).includes(TOOL), false, projectId + ': not offered')
      await assertUnknownTool(agent, TOOL, createArgs('fbtest from a task', { parent_project_id: projectId }), projectId)
      await assertBoardUnchanged(w, before, projectId)
    }
  })
})

test('CREATE-RESTART-01 after a restart over the same data the same Projects are there, none is added, and a resumed Project session is still refused', OPTIONS, async (t) => {
  await withPs1Restart(t, {}, async (w) => {
    const [first, second, , beside] = await createTree(w)
    return { board: await boardOf(w), first, second, beside }
  }, async (w, { board, first, second, beside }) => {
    await assertBoardUnchanged(w, board, 'restart')
    const attempts = attemptsOf({ own: second.id, parent: first.id, other: beside.id, takenName: beside.name })
    const message = 'fbtest coordinator message after the restart'
    armCalls(w, (id) => id === second.sessionId, () => attempts)
    const sent = await w.raw.instance.projectSessions.message({ projectId: second.id, text: message })
    assert.equal(sent.ok, true, 'main\'s message resumes the Project session: ' + json(sent))
    await waitFor(async () => (await toolCallsOf(w, second.sessionId)).length === attempts.length, { label: 'resumed Project session tried' })
    await waitIdle(w.raw.ctx.agents.get(second.sessionId), 'resumed Project session idle')
    assertRefused(await toolCallsOf(w, second.sessionId), attempts, 'resumed Project session')
    await assertBoardUnchanged(w, board, 'after the resumed attempts')
    assert.equal(briefEvents(await w.logOf(second.sessionId)).length, 1, 'no second brief')
  })
})
