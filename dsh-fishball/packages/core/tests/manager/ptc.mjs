/** Native Fishball composition and lifecycle alongside ordinary native and PTC sessions. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { installLoader, loadCaller } from './traced-receiver.mjs'
import { ManagerHostWorld, mountModel, replyOf, sdkMissing } from './ptc-host.mjs'

const id = 'MGR-PTC'

const FIXTURE = Object.freeze({
  tempPrefix: 'fishball-core-ptc-',
  patch: 'cordis.patch.yml',
  row: 'fishball-core',
  encoding: 'utf8',
  service: 'fishballInstance',
  timeoutMs: 30_000,
  probe: 'fishball_test_read',
  marker: 'fishball nested tool marker',
  samples: Object.freeze(['one', 'two']),
  parameter: 'sample',
  bindingNamespace: 'tools',
  escalation: Object.freeze({ sandbox_permissions: 'workspace-write', justification: 'Exercise the fixture approval boundary' }),
  allowed: 'allowed-once',
  message: 'message_user',
  send: Object.freeze({
    argument: 'message', metadata: 'fishballMessage', description: 'Send two progress updates',
    markdown: '![Build screenshot](</tmp/fbtest-artifacts/Build report (final).png>)',
    count: 2,
  }),
  question: 'ask_user',
  legacyQuestion: 'ask_user_question',
  program: 'run_code',
  programDescription: 'Read a Fishball fixture value',
  guide: 'Keep the fixture taskboard current after each meaningful change.',
  section: 'fishball-test-taskboard',
  webSurface: Object.freeze({ name: 'app:web-surface', text: 'Fixture host web surface instructions', order: 1 }),
  runtimeContext: Object.freeze({ name: 'app:runtime-context', text: 'Fixture host runtime context', order: 1 }),
  events: Object.freeze({ start: 'tool/ptc-dispatch-start', result: 'tool/ptc-dispatch' }),
})

/** Core mounted from the saved patch row (reloadable), with the external taskboard's setup port emulated. */
class PtcWorld extends ManagerHostWorld {
  static tempPrefix = FIXTURE.tempPrefix
  static callBudgetMs = FIXTURE.timeoutMs

  async open() {
    await super.open()
    this.renderPrompt = (await this.sdk.host('dsh-system-prompt')).renderPrompt
    this.defineTool = (await this.sdk.host('dsh-tools')).defineTool
  }

  api() {
    return { ...super.api(), save: (config) => this.save(config), call: (agent, name, args) => this.call(agent, name, args), registerProbe: (ctx, observe) => this.registerProbe(ctx, observe) }
  }

  save(config) { return writeFile(join(this.home, FIXTURE.patch), JSON.stringify([{ id: FIXTURE.row, config }]), FIXTURE.encoding) }

  async mount({ ctx }, { beforeMount }, scope) {
    await installLoader(ctx)
    let row
    const reload = async () => {
      scope.disposeSetup?.()
      await row?.dispose()
      const config = JSON.parse(await readFile(join(this.home, FIXTURE.patch), FIXTURE.encoding)).find(({ id }) => id === FIXTURE.row).config
      row = ctx.plugin(this.main, config)
      await row.await()
      const { instance: { manager } } = await loadCaller(ctx, FIXTURE.section)
      // The optional taskboard is external; emulate its use of the public manager setup port.
      scope.disposeSetup = manager.registerSetup(FIXTURE.section, (agentCtx) => {
        agentCtx.systemPrompt.section({ name: FIXTURE.section, order: 1, text: FIXTURE.guide })
      })
      return manager
    }
    const preexisting = await beforeMount?.(ctx)
    return { ctx, manager: await reload(), preexisting, reload, sdk: this.sdk }
  }

  async unmount(scope) { scope.disposeSetup?.() }

  async inspect(agent) {
    const assembly = await super.inspect(agent)
    return { tools: assembly.tools.map(({ name }) => name), system: this.renderPrompt(assembly), sections: assembly.sections }
  }

  async call(agent, name, args) {
    const { id, result } = await super.call(agent, name, args)
    return { id, error: result.isError, text: result.content.map((block) => block.text).join('\n') }
  }

  registerProbe(ctx, observe = () => {}) {
    return ctx.tools.register(this.defineTool({
      name: FIXTURE.probe,
      description: FIXTURE.programDescription,
      parameters: { [FIXTURE.parameter]: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      execute: (args) => {
        const sample = args[FIXTURE.parameter]
        observe(sample)
        return markerOf(sample)
      },
    }))
  }
}
const withWorld = (t, scenario) => PtcWorld.run(t, scenario)

async function managerAgent({ ctx, manager }) {
  const id = await manager.ensureSession()
  const agent = ctx.agents.get(id)
  assert.ok(agent, 'Fishball must have a live manager agent')
  return agent
}

function expectManager({ tools, system, sections }) {
  expectNative({ tools })
  assert.ok(tools.includes(FIXTURE.message), 'the coordinator sends directly')
  assert.ok(system.includes(FIXTURE.guide), 'manager contribution should still be in the prompt')
  // Use Fishball's prose rather than counting DSH's generic SDK instructions as its own guidance.
  const prose = sections.filter(({ name }) => !name.startsWith('tools:')).map(({ text }) => text).join('\n')
  assert.ok(!prose.includes(FIXTURE.program), 'no program guidance')
  return prose
}

// F04a (DESIGN §41.2 Q1): the Fishball main session keeps DSH's native ask_user_question beside its own
// ask_user card tool; an ordinary native session has only the native one.
const QUESTIONS = Object.freeze({
  fishball: Object.freeze([FIXTURE.question, FIXTURE.legacyQuestion]),
  ordinary: Object.freeze([FIXTURE.legacyQuestion]),
})

function expectNative({ tools }, offered = QUESTIONS.fishball) {
  assert.ok(!tools.includes(FIXTURE.program), 'The native session should not be offered run_code')
  for (const name of [FIXTURE.question, FIXTURE.legacyQuestion]) {
    assert.equal(tools.includes(name), offered.includes(name), 'The session should ' + (offered.includes(name) ? '' : 'not ') + 'be offered ' + name)
  }
}

const probeArgs = (sample) => ({ [FIXTURE.parameter]: sample })
const markerOf = (sample) => FIXTURE.marker + ': ' + sample

/** Observe exactly one start and a successful settlement for each submitted binding. */
function expectDispatches(agent, out, samples) {
  assert.equal(out.error, false, out.text)
  const events = agent.session.snapshotEvents().filter(({ data }) => data.parentCallId === out.id)
  const starts = events.filter(({ type }) => type === FIXTURE.events.start)
  const results = events.filter(({ type }) => type === FIXTURE.events.result)
  assert.equal(events.length, samples.length * 2)
  assert.deepEqual(starts.map(({ data }) => data.arguments[FIXTURE.parameter]), samples)
  assert.equal(new Set(starts.map(({ data }) => data.subCallId)).size, samples.length)
  for (const { seq, data } of starts) {
    const settled = results.find((entry) => entry.data.subCallId === data.subCallId)
    assert.ok(settled?.seq > seq, 'every recorded dispatch should settle after its start')
    assert.equal(settled.data.name, FIXTURE.probe)
    assert.equal(settled.data.isError, false)
    assert.ok(out.text.includes(markerOf(data.arguments[FIXTURE.parameter])), out.text)
  }
}

const OPTIONS = { skip: sdkMissing, timeout: FIXTURE.timeoutMs }

export function registerPtcCases() {
  caseTest(id, '', 'new Fishball manager uses native calls without changing a native session or losing prompt guidance', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    await world.boot(async (host) => {
      const { ctx } = host
      world.registerProbe(ctx)
      for (const section of [FIXTURE.webSurface, FIXTURE.runtimeContext]) ctx.systemPrompt.section(section)
      const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: world.home } })
      const before = await world.inspect(other)
      expectNative(before, QUESTIONS.ordinary)
      assert.ok(before.system.includes(FIXTURE.webSurface.text), 'ordinary session should retain the host web surface')
      assert.ok(before.system.includes(FIXTURE.runtimeContext.text), 'ordinary session should have the host runtime context')
      const manager = await managerAgent(host)
      const prompt = await world.inspect(manager)
      const prose = expectManager(prompt)
      assert.ok(!prompt.system.includes(FIXTURE.webSurface.text), 'host web surface text reached the manager')
      assert.ok(prompt.system.includes(FIXTURE.runtimeContext.text), 'the manager should retain the host runtime context')
      assert.deepEqual(await world.inspect(other), before)
      for (const agent of [manager, other]) {
        const direct = await world.call(agent, FIXTURE.probe, probeArgs(FIXTURE.samples[0]))
        assert.equal(direct.error, false, direct.text)
        assert.equal(direct.text, markerOf(FIXTURE.samples[0]))
      }
      // P01-1 / DESIGN §41.2 Q1: main keeps native ask_user_question alongside Fishball ask_user cards.
      assert.ok(prose.includes(FIXTURE.legacyQuestion), 'P01 main names native ask_user_question alongside Fishball cards')
      assert.ok(!prose.includes(FIXTURE.program), 'Fishball should not teach PTC/run_code guidance')
      assert.ok(prose.includes(FIXTURE.question), 'Fishball should tell the model how to ask the user')
      assert.ok(prose.includes(FIXTURE.message), 'Fishball explains owner-facing sends')
    })
  }))

  caseTest(id, 'one target per session', 'Fishball limits each managed session to one target in its assembled prompt', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    await world.boot(async (host) => {
      const { sections } = await world.inspect(await managerAgent(host))
      const role = sections.find(({ name, text }) => !name.startsWith('tools:') && text.includes('One session does one thing only'))
      assert.ok(role, 'missing the exact one-target regression anchor')
      const lifecycle = role.text.split(/\n\s*\n/).find((part) => part.includes('One session does one thing only'))
      const release = lifecycle.split(/(?<=[.!?])\s+|\n+/).find((part) => /\bsession_release\b/.test(part))
      assert.ok(release, 'missing session_release in the lifecycle rule')
      assert.match(release, /\b(?:done|complet\w*|finish\w*)\b/i)
      assert.match(release, /\bbackground job\b[^.\n]*\bstop\b[^.\n]*\brelease\b/i, 'a finished session must not be kept alive for a background job')
      assert.match(lifecycle, /\bManage only sessions whose target is still open\b/i, 'finished sessions must not stay managed')
      // C3 (the owner, 2026-12-20): main cannot start sessions, so a new target's own session is started by a Project
      // session; the one-target rule stands (a new target gets its own session, never a reused one).
      assert.match(lifecycle, /\bnew target(?:['’]s)?\b[^.\n]*\bsession\b[^.\n]*\bstarted by a Project session\b/i, 'a new target\'s session is its own, started by a Project session')
      assert.match(lifecycle, /\bnot by you\b/i, 'main does not start the new target\'s session')
      // The positive assertion lives in the skills suite, which mounts the optional provider.
      assert.doesNotMatch(role.text, /\bprivate_skill_\w+\b/i, 'private skill tool instructions do not belong in the role')
      assert.ok(!role.text.includes(FIXTURE.guide), 'taskboard upkeep does not belong in the role')
      assert.ok(sections.some(({ name, text }) => name === FIXTURE.section && text.includes(FIXTURE.guide)), 'taskboard upkeep belongs in its own prompt portion')
    })
  }))

  // Only the unrelated PTC session may submit this program to the test carrier.
  const PROBE_PROGRAM = 'console.log(await Promise.all(' + JSON.stringify(FIXTURE.samples)
    + '.map(sample => tools.' + FIXTURE.probe + '({ ' + FIXTURE.parameter + ': sample }))))'

  const textOutput = lines => ({ output: lines.map(text => ({ type: 'text', text })) })

  async function scriptedRuntime({ program, bindings }) {
    assert.equal(program, PROBE_PROGRAM)
    const binding = bindings.find(({ global }) => global === FIXTURE.bindingNamespace)
    const results = await Promise.all(FIXTURE.samples.map((sample) => binding.functions[FIXTURE.probe](probeArgs(sample))))
    return textOutput(results)
  }

  const programArgs = Object.freeze({ code: PROBE_PROGRAM, description: FIXTURE.programDescription })

  caseTest(id, '', 'Fishball rejects wider run_code before approval or dispatch without affecting unrelated PTC', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    const approvals = []
    const programs = []
    const carrier = (spec) => { programs.push(spec.sandboxPolicy?.mode); return scriptedRuntime(spec) }
    await world.boot(async ({ ctx, manager }) => {
      // Only the fake request port and carrier can grant this fixture authority: no actual escalation or file writes.
      t.mock.method(ctx.approval, 'request', async (request) => { approvals.push(request.agent.id); return FIXTURE.allowed })
      world.registerProbe(ctx)
      const { agent: other } = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: world.home } })
      const fishball = await managerAgent({ ctx, manager })
      const wider = { ...programArgs, ...FIXTURE.escalation }
      const denied = await world.call(fishball, FIXTURE.program, wider)
      assert.equal(denied.error, true, 'Fishball must not run under wider authority')
      assert.deepEqual(approvals, [], 'Fishball must not ask for outer approval')
      assert.deepEqual(programs, [], 'the denied Fishball program must not run')
      // This is the same valid request; an unaffected DSH session reaches approval and runs it.
      expectDispatches(other, await world.call(other, FIXTURE.program, wider), FIXTURE.samples)
      assert.deepEqual(approvals, [other.id])
      assert.deepEqual(programs, [FIXTURE.escalation.sandbox_permissions])
    }, { executor: 'ptc', scriptedRuntime: carrier })
  }))

  caseTest(id, 'message_user', 'native Fishball settles each coordinator send with its own durable Markdown', OPTIONS, (t) => withWorld(t, async (world) => {
    const { argument, metadata, description, markdown, count } = FIXTURE.send
    const args = { [argument]: markdown }
    await world.save({})
    await world.boot(async (host) => {
      const sends = Array.from({ length: count }, (_, i) => toolBlock(`${FIXTURE.message}-${i}`, FIXTURE.message, args))
      const model = await mountReplayModel(host, [...sends, replyBlock()])
      const manager = await managerAgent(host)
      await model.turn(manager, description)
      const settled = manager.session.snapshotEvents().filter(({ type }) => type === 'tool/result')
      assert.deepEqual(settled.map(({ data }) => data.message.source.callId), sends.map(({ id }) => id))
      for (const { data } of settled) {
        assert.equal(data.message.isError, false)
        assert.equal(data.meta?.[metadata], markdown)
        assert.equal(JSON.parse(textOf(data.message)).shown, true)
      }
    })
  }))

  caseTest(id, '', 'the recorded Fishball session stays native on core resume, DSH resume and already-live adoption', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    const id = await world.boot(async (host) => (await managerAgent(host)).id)
    await world.boot(async (host) => {
      assert.equal(host.ctx.agents.get(id), undefined, 'Fishball has not been opened by DSH')
      const agent = await managerAgent(host)
      assert.equal(agent.id, id)
      expectManager(await world.inspect(agent))
    })
    await world.boot(async (host) => {
      const { agent } = await host.ctx.agents.resume({ resumeSessionId: id })
      assert.equal(host.manager.sessionId(), undefined, 'Fishball has not activated the DSH-resumed agent')
      expectNative(await world.inspect(agent))
      assert.equal(await managerAgent(host), agent, 'later Fishball activation keeps the DSH-resumed agent')
      expectManager(await world.inspect(agent))
    })
    await world.boot(async (host) => {
      const agent = await managerAgent(host)
      assert.equal(agent, host.preexisting, 'Fishball must adopt the already-live DSH agent')
      expectManager(await world.inspect(agent))
    }, { beforeMount: async (ctx) => {
      const { agent } = await ctx.agents.resume({ resumeSessionId: id })
      expectNative(await world.inspect(agent), QUESTIONS.ordinary)
      return agent
    } })
  }))

  caseTest(id, '', 'only Fishball resumes natively under deployment-wide PTC', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    const id = await world.boot(async (host) => {
      const agent = await managerAgent(host)
      const prompt = await world.inspect(agent)
      expectNative(prompt)
      assert.ok(prompt.tools.includes(FIXTURE.message), 'the native coordinator is offered the send tool directly')
      return agent.id
    })
    await world.boot(async (host) => {
      const before = await world.inspect(host.preexisting)
      assert.ok(before.tools.includes(FIXTURE.program), 'fixture should inherit deployment-wide PTC')
      const agent = await managerAgent(host)
      assert.equal(agent.id, id)
      expectNative(await world.inspect(agent))
      assert.deepEqual(await world.inspect(host.preexisting), before)
    }, { executor: 'ptc', beforeMount: async (ctx) => (await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: world.home } })).agent })
  }))

  caseTest(id, '', 'reapplying the core row keeps live and reopened agents native', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    const id = await world.boot(async (host) => (await managerAgent(host)).id)
    await world.boot(async (host) => {
      // DSH owns the resumed agent, so removing the core row need not tear down the agent.
      const live = await host.ctx.agents.resume({ resumeSessionId: id })
      assert.equal(await managerAgent(host), live.agent)
      const before = await world.inspect(live.agent)
      expectManager(before)

      const manager = await host.reload()
      assert.notEqual(manager, host.manager, 'the core row must have a new manager service')
      const adopted = await managerAgent({ ...host, manager })
      assert.equal(adopted, live.agent, 'row reapply must preserve the live agent')
      assert.deepEqual(await world.inspect(adopted), before, 'composition and executor are unchanged on the live agent')
      world.registerProbe(host.ctx)
      const direct = await world.call(adopted, FIXTURE.probe, probeArgs(FIXTURE.samples[0]))
      assert.equal(direct.error, false, direct.text)
      assert.equal(direct.text, markerOf(FIXTURE.samples[0]))

      await live.dispose()
      assert.equal(host.ctx.agents.get(id), undefined)
      const reopened = await managerAgent({ ...host, manager })
      assert.notEqual(reopened, live.agent)
      assert.equal(reopened.id, id)
      expectNative(await world.inspect(reopened))
    })
  }))

  const REPLAY = Object.freeze({
    route: Object.freeze({ provider: 'history-fixture', model: 'scripted' }),
    oldCall: Object.freeze({ id: 'native-shadowed-call', sample: 'shadowed-native-read' }),
    retainedCall: Object.freeze({ id: 'native-retained-call', sample: 'retained-native-read' }),
    freshCall: Object.freeze({ id: 'fresh-native-call', sample: 'fresh-native-read' }),
    firstPrompt: 'Describe this native fixture result for a future compacted conversation. ',
    firstPromptRepeats: 24,
    retainedPrompt: 'Run a second native fixture read that should remain in history.',
    resumePrompt: 'Run a fresh fixture read.',
    summary: 'Compaction checkpoint: one native fixture read already finished.',
    reply: 'Fixture turn completed.',
  })

  /** Only provider responses are scripted: the conversation replies in order, a compaction request the summary. */
  async function mountReplayModel({ ctx, sdk }, script) {
    const { createUserMessage } = await sdk.host('dsh-llm')
    const inputs = []
    const replies = [...script]
    await mountModel({ ctx, sdk }, REPLAY.route, (options) => {
      const isSummary = options.purpose === 'compaction'
      if (!isSummary) inputs.push({ sessionId: options.sessionId, tools: options.tools.map(({ name }) => name), messages: options.messages })
      const reply = isSummary ? { type: 'text', text: REPLAY.summary } : replies.shift()
      assert.ok(reply, 'unexpected model request')
      return replyOf(reply)
    })
    const turn = async (agent, prompt) => {
      agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] }))
      await agent.whenIdle()
    }
    return { inputs, turn }
  }

  const replyBlock = () => ({ type: 'text', text: REPLAY.reply })
  const toolBlock = (id, name, args) => ({ type: 'tool-call', id, name, arguments: JSON.stringify(args) })
  const nativeBlock = ({ id, sample }) => toolBlock(id, FIXTURE.probe, probeArgs(sample))
  const textOf = (message) => message.content.filter(({ type }) => type === 'text').map(({ text }) => text).join(' ')

  function expectHistoricResult({ messages }, { id, sample }) {
    const assistant = messages.findIndex((msg) => msg.role === 'assistant' && msg.content.some((block) => block.type === 'tool-call' && block.id === id && block.name === FIXTURE.probe))
    const result = messages.findIndex((msg) => msg.role === 'tool' && msg.toolCallId === id)
    assert.ok(assistant >= 0 && result > assistant, 'the assistant call and its matching result should survive in order')
    assert.equal(messages[result].isError, false)
    assert.equal(textOf(messages[result]), markerOf(sample))
  }

  caseTest(id, '', 'restart gives the model the same session, compacted history, and a working fresh native call', OPTIONS, (t) => withWorld(t, async (world) => {
    await world.save({})
    const nativeReads = []
    const id = await world.boot(async (host) => {
      const model = await mountReplayModel(host, [nativeBlock(REPLAY.oldCall), replyBlock(), nativeBlock(REPLAY.retainedCall), replyBlock()])
      const { default: TokenMeter } = await host.sdk.host('dsh-token-meter')
      const { default: BasicCompaction } = await host.sdk.host('dsh-compaction-basic')
      await host.ctx.plugin(TokenMeter).await()
      await host.ctx.plugin(BasicCompaction, { auto: false }).await()
      world.registerProbe(host.ctx, (sample) => nativeReads.push(sample))
      const agent = await managerAgent(host)
      await model.turn(agent, REPLAY.firstPrompt.repeat(REPLAY.firstPromptRepeats))
      assert.ok(model.inputs[0].tools.includes(FIXTURE.probe), 'the native turn should advertise the direct fixture tool')
      expectHistoricResult(model.inputs[1], REPLAY.oldCall)
      const compacted = await host.ctx.compaction.compactNow(agent, AbortSignal.timeout(FIXTURE.timeoutMs))
      assert.ok(compacted, 'DSH should compact the first turn through its real compaction service')
      await model.turn(agent, REPLAY.retainedPrompt)
      expectHistoricResult(model.inputs.at(-1), REPLAY.retainedCall)
      return agent.id
    })
    assert.deepEqual(nativeReads, [REPLAY.oldCall.sample, REPLAY.retainedCall.sample])

    await world.boot(async (host) => {
      const executions = []
      const model = await mountReplayModel(host, [nativeBlock(REPLAY.freshCall), replyBlock()])
      world.registerProbe(host.ctx, (sample) => executions.push(sample))
      const agent = await managerAgent(host)
      assert.equal(agent.id, id)
      await model.turn(agent, REPLAY.resumePrompt)
      const [first, second] = model.inputs
      assert.equal(first.sessionId, id)
      assert.ok(first.tools.includes(FIXTURE.probe))
      assert.ok(!first.tools.includes(FIXTURE.program))
      assert.ok(first.messages.some((msg) => msg.source?.kind === 'compact-checkpoint' && textOf(msg).includes(REPLAY.summary)), 'the durable compaction summary should reach the model')
      assert.ok(!JSON.stringify(first.messages).includes(REPLAY.oldCall.id), 'the checkpoint should replace the shadowed native tool exchange')
      expectHistoricResult(first, REPLAY.retainedCall)
      assert.deepEqual(executions, [REPLAY.freshCall.sample], 'only the fresh call executes after reopening')
      expectHistoricResult(second, REPLAY.freshCall)
    })
  }))
}