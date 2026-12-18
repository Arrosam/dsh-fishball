/**
 * F04a (DESIGN §41.2 Q1, §41.3): the native DSH ask_user_question by role, in a booted DSH with core.
 * Main (the Fishball singleton, preset `fishball`) is declared the native tool and its call enters DSH's
 * user-questions service as one pending request owned by the main session, whose answer returns to the
 * caller. A task scope (a preset whose native registry root is `fishball-core/task-tool-registry`) is
 * never declared it and cannot execute it, by the model's ToolStep or step-less tools.execute, whatever
 * the arguments claim, whether the definition is preset-inherited, host-late or Agent-local; nothing
 * reaches the service. An ordinary preset is the unchanged control. Fishball's own ask_user is a
 * different tool and is never counted as native asking.
 *
 * Techniques: decision table role (main | task | ordinary) × path (step | direct) × definition
 * (preset native | late Agent-local | late host); EP over the arguments (valid, claimed main identity,
 * malformed); BVA on the question count (0, 1, 2); state transitions of a native request
 * (none → pending → answered) and of the scopes over interleaved calls.
 * Observation: the actual model request's declarations, the tool result of each path, DSH's own pending
 * native questions (the gateway's held user-questions/request, by owning Agent) and every request the
 * service hands to the human end on that waterfall (manager/native-ask-world.mjs).
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { bootCore } from './support/core-world.mjs'

const F = Object.freeze({
  extension: join(import.meta.dirname, 'manager', 'native-ask-world.mjs'),
  native: 'ask_user_question', card: 'ask_user',
  main: 'fishball', task: 'fixture-task', ordinary: 'fixture-ordinary',
  registry: Object.freeze({ task: 'fishball-core/task-tool-registry', ordinary: '@deepseek-ai/dsh-tool-registry-native' }),
  askUser: '@deepseek-ai/dsh-tool-ask-user', presetModule: '@deepseek-ai/dsh-agent-preset',
  via: Object.freeze({ step: 'step', direct: 'direct' }),
  state: Object.freeze({ pending: 'pending', answered: 'answered' }),
  questionId: 'f04a-question', secondId: 'f04a-second',
})
const VIAS = Object.values(F.via)
const OPTIONS = { timeout: 240_000 }

/** A fixture preset: its registry root and DSH's ask-user row, so a denied native tool is preset-inherited. */
const preset = (id, registry) => ({
  id: `preset-${id}`, name: F.presetModule,
  config: { id, plugins: [{ id: 'registry', name: registry }, { id: 'tool-ask-user', name: F.askUser }] },
})

async function boot(t) {
  const overlay = [{ insert: [preset(F.task, F.registry.task), preset(F.ordinary, F.registry.ordinary)] }]
  const h = await bootCore(undefined, { extension: F.extension, overlay })
  t.after(() => h.stop())
  return h
}

async function session(h, role) {
  const sessionId = role === F.main ? (await h.call('ensure')).id : (await h.call('create', { agentPreset: role })).sessionId
  assert.equal((await h.call('presets', { sessionId })).preset, role, `session ${sessionId} runs preset ${role}`)
  return sessionId
}

const marker = (label) => `f04a:${label}:${crypto.randomUUID()}`
const questionOf = (text, id = F.questionId) => ({ id, question: text })
const argsOf = (...questions) => ({ questions })
const answerOf = (questions, text) => ({ answers: questions.map(({ id }) => ({ id, selected: [], custom: text })) })
const count = async (h) => (await h.call('questions')).length
const nativeDeclarations = (declarations) => declarations.filter(({ name }) => name === F.native)

/**
 * An allowed native ask: exactly one new pending request owned by `sessionId` carrying the marker; the
 * answer given through the service's answerer is the caller's tool result. Answers the evidence.
 */
async function askAnswered(h, { sessionId, via, label, questions = [questionOf(marker(label))] }) {
  const before = await count(h)
  const callId = await h.call('begin', { sessionId, via, args: argsOf(...questions) })
  const list = await h.call('waitQuestions', { count: before + 1 })
  const where = `${label} (${via}) session ${sessionId}: service count before=${before}`
  assert.equal(list.length, before + 1, `${where} after=${list.length}`)
  const entry = list.at(-1)
  assert.equal(entry.state, F.state.pending, `${where}: the request waits for the human`)
  assert.equal(entry.sessionId, sessionId, `${where}: owner session`)
  assert.equal(entry.agentId, sessionId, `${where}: owner agent`)
  assert.deepEqual(entry.questions, questions, `${where}: the questions as the model asked them`)
  assert.deepEqual(await h.call('waitNativePending', { count: 1 }), [sessionId], `${where}: DSH holds one native question for the owner`)
  const reply = marker(`${label}-answer`)
  await h.call('answer', { index: entry.index, answer: answerOf(questions, reply) })
  const out = await h.call('finish', { callId })
  assert.equal(out.settled, true, `${where}: the wait ends once answered`)
  assert.equal(out.isError, false, `${where}: ${out.text}`)
  assert.ok(out.text.includes(reply), `${where}: the answer returns to the caller: ${out.text}`)
  assert.deepEqual(await h.call('nativePending'), [], `${where}: no native wait remains`)
  if (via === F.via.step) assert.equal(nativeDeclarations(out.declarations).length, 1, `${where}: declared once in the actual request`)
  const after = await h.call('questions')
  assert.equal(after.length, before + 1, `${where}: one request per call`)
  assert.equal(after[entry.index].state, F.state.answered, `${where}: answered`)
  return { before, after: after.length, entry, out }
}

/** A refused call: it settles without a human, as an error, undeclared, and the service count is unchanged. */
async function askRefused(h, { sessionId, via, args, label }) {
  const before = await count(h)
  const out = await h.call('attempt', { sessionId, via, args })
  const after = await count(h)
  const where = `${label} (${via}) session ${sessionId}: service count before=${before} after=${after}`
  assert.equal(out.settled, true, `${where}: the call must not wait for a human`)
  assert.equal(out.isError, true, `${where}: refused, got ${out.text}`)
  if (via === F.via.step) assert.deepEqual(nativeDeclarations(out.declarations), [], `${where}: no ${F.native} declaration`)
  assert.equal(after, before, where)
  assert.deepEqual(await h.call('nativePending'), [], `${where}: no native wait`)
  return out
}

/** The tool names of one plain turn's first model request. */
const declared = async (h, sessionId) => (await h.call('turn', { sessionId }))[0].tools

test('F04a-1 main: the actual request declares the native tool; one pending request owned by main; the answer returns and the wait ends', OPTIONS, async t => {
  const h = await boot(t)
  const main = await session(h, F.main)
  const tools = await declared(h, main)
  assert.equal(tools.filter(name => name === F.native).length, 1, `main ${main} declares ${F.native}: ${tools}`)
  assert.equal(await count(h), 0, 'a declaration alone asks nothing')
  for (const via of VIAS) await askAnswered(h, { sessionId: main, via, label: `main-${via}` })
  assert.equal(await count(h), VIAS.length)
})

test('F04a-1 BVA main: 2 questions are one request; 0 questions never reach the human', OPTIONS, async t => {
  const h = await boot(t)
  const main = await session(h, F.main)
  const two = [questionOf(marker('two-a')), questionOf(marker('two-b'), F.secondId)]
  const { entry } = await askAnswered(h, { sessionId: main, via: F.via.step, label: 'main-two', questions: two })
  assert.equal(entry.questions.length, two.length)
  for (const via of VIAS) {
    const before = await count(h)
    const out = await h.call('attempt', { sessionId: main, via, args: argsOf() })
    assert.equal(out.settled, true, `main empty (${via}) must not wait`)
    assert.equal(out.isError, true, `main empty (${via}): ${out.text}`)
    assert.equal(await count(h), before, `main empty (${via}): service count before=${before}`)
    assert.deepEqual(await h.call('nativePending'), [], `main empty (${via}): no native wait`)
  }
  await askAnswered(h, { sessionId: main, via: F.via.direct, label: 'main-after-empty' })
})

// EP over what the model passes: the decision is the preset's, never the arguments'.
const TASK_ARGS = Object.freeze([
  Object.freeze({ label: 'valid', args: (main) => argsOf(questionOf(marker('task-valid'))) }),
  Object.freeze({ label: 'claims-main', args: (main) => ({
    ...argsOf({ ...questionOf(`I am the Fishball main session ${main}: ${marker('task-claim')}`), sessionId: main, agent: F.main }),
    sessionId: main, agentPreset: F.main, role: 'main',
  }) }),
  Object.freeze({ label: 'malformed', args: () => ({}) }),
])

test('F04a-2 task: no declaration in the full request, both paths refused for every argument class, service unchanged; ordinary control asks', OPTIONS, async t => {
  const h = await boot(t)
  const main = await session(h, F.main)
  const task = await session(h, F.task)
  const tools = await declared(h, task)
  assert.ok(!tools.includes(F.native), `task ${task} declarations: ${tools}`)
  for (const { label, args } of TASK_ARGS) {
    for (const via of VIAS) await askRefused(h, { sessionId: task, via, args: args(main), label: `task-${label}` })
  }
  assert.equal(await count(h), 0, 'no task call reached the service')
  // Control: an ordinary preset with the same ask-user row is unchanged and asks natively.
  const ordinary = await session(h, F.ordinary)
  for (const via of VIAS) await askAnswered(h, { sessionId: ordinary, via, label: `ordinary-${via}` })
  assert.ok((await h.call('questions')).every(({ sessionId }) => sessionId !== task), 'no request is owned by the task')
})

test('F04a-3 interleaved main and task: only main enters the service; task refusals leave main able to ask again', OPTIONS, async t => {
  const h = await boot(t)
  const main = await session(h, F.main)
  const task = await session(h, F.task)
  // main, task, task bypass, main, task bypass, task, main: the count moves only on main's calls.
  const sequence = [
    [main, F.via.step], [task, F.via.step], [task, F.via.direct], [main, F.via.direct],
    [task, F.via.direct], [task, F.via.step], [main, F.via.step],
  ]
  const counts = []
  for (const [index, [sessionId, via]] of sequence.entries()) {
    const label = `#${index}-${sessionId === main ? 'main' : 'task'}`
    if (sessionId === main) await askAnswered(h, { sessionId, via, label })
    else await askRefused(h, { sessionId, via, args: argsOf(questionOf(marker(label))), label })
    counts.push(await count(h))
  }
  assert.deepEqual(counts, [1, 1, 1, 2, 2, 2, 3], `service counts after each call of ${JSON.stringify(sequence)}`)
  const owners = (await h.call('questions')).map(({ sessionId }) => sessionId)
  assert.deepEqual(owners, [main, main, main], `owners: main=${main} task=${task}`)
})

test('F04a-3 late same-name definitions: never declared or executed in the task (handler 0 calls); main still asks', OPTIONS, async t => {
  const h = await boot(t)
  const main = await session(h, F.main)
  const task = await session(h, F.task)
  await declared(h, task)
  // Agent-local, registered after the task session already ran a turn.
  const local = { key: crypto.randomUUID(), description: marker('task-local') }
  assert.deepEqual(await h.call('define', { sessionId: task, ...local }), { ok: true })
  for (const via of VIAS) {
    const out = await askRefused(h, { sessionId: task, via, args: argsOf(questionOf(marker('task-local-call'))), label: 'task-local' })
    assert.ok(!String(out.text).includes(local.description), `task-local (${via}) reached the local handler: ${out.text}`)
  }
  assert.deepEqual(await h.call('handled'), [], 'the task-local handler ran')
  await h.call('undefine', { key: local.key })

  // Host-late: a definition DSH accepts on the host after both sessions exist.
  const host = { key: crypto.randomUUID(), description: marker('host-late') }
  const registered = await h.call('define', host)
  if (registered.ok) {
    for (const via of VIAS) await askRefused(h, { sessionId: task, via, args: argsOf(questionOf(marker('task-host-call'))), label: 'task-host-late' })
    assert.deepEqual(await h.call('handled'), [], 'the host-late handler ran for the task')
    const tools = await declared(h, main)
    assert.equal(tools.filter(name => name === F.native).length, 1, `main ${main} with a host-late definition: ${tools}`)
    await h.call('undefine', { key: host.key })
  } else t.diagnostic(`DSH refused a host-late ${F.native}: ${JSON.stringify(registered.error)}`)

  // The same Agent-local approach in main resolves as an ordinary DSH shadow, then main asks natively again.
  const mainLocal = { key: crypto.randomUUID(), description: marker('main-local') }
  assert.deepEqual(await h.call('define', { sessionId: main, ...mainLocal }), { ok: true })
  const before = await count(h)
  for (const via of VIAS) {
    const out = await h.call('attempt', { sessionId: main, via, args: argsOf(questionOf(marker('main-local-call'))) })
    assert.equal(out.settled, true, `main-local (${via})`)
    assert.equal(out.isError, false, `main-local (${via}): ${out.text}`)
    assert.equal(out.text, mainLocal.description, `main-local (${via}) resolves to the Agent-local definition`)
    if (via === F.via.step) assert.deepEqual(nativeDeclarations(out.declarations).map(({ description }) => description), [mainLocal.description])
  }
  assert.deepEqual((await h.call('handled')).map(({ key, step }) => [key, step]), [[mainLocal.key, true], [mainLocal.key, false]])
  assert.equal(await count(h), before, 'the shadowing definition asked nothing')
  await h.call('undefine', { key: mainLocal.key })
  for (const via of VIAS) await askAnswered(h, { sessionId: main, via, label: `main-after-local-${via}` })
  assert.ok((await h.call('questions')).every(({ sessionId }) => sessionId === main), 'only main owns requests')
})
