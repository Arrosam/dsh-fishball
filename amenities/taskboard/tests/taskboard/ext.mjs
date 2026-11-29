/**
 * The booted DSH world's extension for the fishball-taskboard cases (fishball-test-helpers/dsh-world):
 * more world ops, run inside the DSH child. Everything they read is public: DSH's tool registry and
 * command service in an agent's own scope, the session log, the agent inbox, the scripted model's
 * requests, and the fake Fishball core's records (fake-core.mjs).
 *
 * The scripted judge. A judge call is the LLM request with no session id; its last user message is
 * the judge's JSON input (the requirement: the user content is that JSON). The cases cannot know a
 * turn key in advance, so a plan is keyed by a needle the case writes into its final text; each step
 * renders one response from that input (ext.mjs `render`). An unplanned call answers a valid
 * stop / no-action with an empty patch.
 */
import { FAKE, FakeAdapter } from 'fishball-test-helpers/fake-llm'

const FAKE_PROVIDER = () => FAKE.provider
import { importRuntime } from 'fishball-test-helpers/runtime'
import { EXT } from './constants.mjs'

const { createUserMessage } = await importRuntime('dsh-llm')

const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('') : String(content ?? ''))

/** One template value with its $tokens replaced from the judge input. */
function substitute(value, input) {
  if (Array.isArray(value)) return value.map((v) => substitute(v, input))
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, input)]))
  if (typeof value !== 'string') return value
  const task = EXT.taskToken.exec(value)
  if (task) return input.tasks.find((t) => t.title === task[1])?.id ?? value
  const field = EXT.fieldToken.exec(value)
  if (!field) return value
  const base = input[field[1]]
  return field[2] === undefined ? base : base + Number(field[2])
}

/** A raw template: {{field}} / {{task:Title}} / {{json}} replaced. */
function substituteRaw(text, input, json) {
  return text.replace(EXT.rawToken, (_, name) => {
    if (name === EXT.jsonName) return json
    if (name === EXT.jsonTailName) return json.slice(1)
    if (name.startsWith(EXT.taskPrefix)) return input.tasks.find((t) => t.title === name.slice(EXT.taskPrefix.length))?.id ?? name
    return String(input[name])
  })
}

/**
 * The text padded with insignificant JSON whitespace right after its opening brace to exactly `bytes`
 * UTF-8 bytes (unchanged when `bytes` is undefined or the text is already that long).
 */
function padded(text, bytes) {
  const size = Buffer.byteLength(text)
  if (bytes === undefined || bytes <= size) return text
  return text.slice(0, 1) + EXT.padChar.repeat(bytes - size) + text.slice(1)
}

/**
 * One judge response text: `step.value` (template) over a valid stop, `step.omit` keys removed,
 * then `step.raw` (a raw template, {{json}} = that object) or `step.before` + JSON + `step.after`.
 */
function render(step, input) {
  const value = { ...EXT.validStop(input), ...substitute(step.value ?? {}, input) }
  for (const key of step.omit ?? []) delete value[key]
  const json = JSON.stringify(value)
  if (step.raw !== undefined) return substituteRaw(step.raw, input, json)
  return (step.before ?? '') + json + (step.after ?? '')
}

export const ops = ({ ctx, model, world }) => {
  model.judge ??= { plans: [], calls: [] }
  if (!model.judgeWrapped) {
    model.judgeWrapped = true
    const respond = model.respond.bind(model)
    model.respond = (options) => {
      if (options.sessionId !== undefined && options.sessionId !== null) return respond(options)
      const user = textOf((options.messages ?? []).filter((m) => m.role === EXT.userRole).at(-1)?.content)
      let input = null
      try { input = JSON.parse(user) } catch { /* recorded raw */ }
      const system = [options.system ?? '', ...(options.messages ?? []).filter((m) => m.role === EXT.systemRole).map((m) => textOf(m.content))].join('\n')
      model.judge.calls.push({ input, raw: input === null ? user.slice(0, EXT.rawChars) : null, system, model: options.model ?? null, provider: options.provider ?? null, tools: (options.tools ?? []).length, maxTokens: options.maxTokens ?? null, reasoningEffort: options.reasoningEffort ?? null, at: Date.now() })
      if (input === null || typeof input.finalText !== 'string') return [{ text: EXT.unparsableAnswer }]
      const race = model.judge.onJudge
      if (race && input.finalText.includes(race.needle)) { model.judge.onJudge = undefined; race.fn() }
      const plan = model.judge.plans.find((p) => p.steps.length > 0 && input.finalText.includes(p.needle))
      const step = plan?.steps.shift() ?? {}
      // The stream's extra shape (a reasoning block, a reported outputTokens), applied by the stream wrapper below.
      model.judge.shape = { reasoningBytes: step.reasoningBytes, outputTokens: step.outputTokens }
      const text = padded(render(step, input), step.padTo)
      return [{ text, ...(step.finish ? { finish: step.finish } : {}) }]
    }
  }
  // Every LLM call is prepared through the scripted adapter first; an armed race fires on the next one.
  // The scripted model declares no reasoning efforts; a judge model the case registers (judgeModel) does,
  // as DSH's LlmResolvedModelInfo.reasoning, on both prepareCall and resolveModel.
  model.reasoningFor ??= {}
  const withReasoning = (info) => (model.reasoningFor[info?.id] ? { ...info, reasoning: model.reasoningFor[info.id] } : info)
  if (!model.prepareWrapped) {
    model.prepareWrapped = true
    const prepare = FakeAdapter.prototype.prepareCall
    FakeAdapter.prototype.prepareCall = async function (...args) {
      const race = model.judge.onPrepare
      if (race?.armed) { model.judge.onPrepare = undefined; race.fn() }
      const call = await prepare.apply(this, args)
      return { ...call, model: withReasoning(call.model) }
    }
    const resolve = FakeAdapter.prototype.resolveModel
    FakeAdapter.prototype.resolveModel = async function (...args) { return withReasoning(await resolve.apply(this, args)) }
    // A judge call's stream (no session, no purpose) may carry a reasoning block and a reported outputTokens.
    const stream = FakeAdapter.prototype.stream
    FakeAdapter.prototype.stream = async function* (options) {
      if (options.purpose || (options.sessionId !== undefined && options.sessionId !== null)) { yield* stream.call(this, options); return }
      let reasoned = false
      for await (const chunk of stream.call(this, options)) {
        const shape = model.judge.shape ?? {}
        if (!reasoned && shape.reasoningBytes && chunk.type === 'block-start') {
          reasoned = true
          const reasoning = EXT.reasoningFill.repeat(shape.reasoningBytes)
          yield { type: 'block-start', index: EXT.reasoningIndex, blockType: EXT.reasoningBlock }
          yield { type: 'reasoning-delta', index: EXT.reasoningIndex, text: reasoning }
          yield { type: 'block-end', index: EXT.reasoningIndex, block: { type: EXT.reasoningBlock, text: reasoning } }
          // Recorded on the call, so a case can assert the block was really streamed.
          const call = model.judge.calls.at(-1)
          if (call) call.reasoningBytes = Buffer.byteLength(reasoning)
        }
        if (chunk.type === EXT.usage && shape.outputTokens !== undefined) { yield { ...chunk, usage: { ...chunk.usage, outputTokens: shape.outputTokens } }; continue }
        yield chunk
      }
    }
  }
  const agentOf = (sessionId) => world.agentOf(sessionId)
  const human = (agent, text, id) => createUserMessage({ ...(id ? { id } : {}), content: [{ type: EXT.textBlock, text }], source: { kind: EXT.userKind } })
  const core = () => globalThis[EXT.coreState]
  let callSeq = 0
  return {
    // ---- the scripted judge
    /** Registers a scripted model id with its reasoning info (null: none) and publishes the catalog change. */
    judgeModel: ({ id, reasoning, window }) => {
      if (reasoning) model.reasoningFor[id] = reasoning
      if (!Object.hasOwn(model.windows, id)) { model.windows[id] = window; model.adapterHandle?.replace([FAKE_PROVIDER()]) }
      return true
    },
    judgePlan: ({ needle, steps }) => { model.judge.plans.push({ needle, steps }); return true },
    /** The judge calls whose input's final text contains needle (all calls without one). */
    judgeCalls: ({ needle } = {}) => model.judge.calls.filter((c) => needle === undefined || c.input?.finalText?.includes(needle) || c.raw?.includes(needle)),
    /** Hold the next judge call open until releaseJudge (a judgment in flight). */
    holdJudge: () => { model.holds ??= new Map(); for (const key of EXT.judgeKeys) model.holds.set(key, null); return true },
    judgeHeld: () => EXT.judgeKeys.some((key) => typeof model.holds?.get(key) === 'function'),
    releaseJudge: () => {
      for (const key of EXT.judgeKeys) { const fn = model.holds?.get(key); model.holds?.delete(key); if (typeof fn === 'function') fn() }
      return true
    },

    /** A scripted answer for a session the case cannot name in advance (a subagent): fake-llm markers. */
    marker: ({ marker, except, scripts }) => { model.markers.set(marker, { except, script: scripts, sessions: new Set() }); return true },
    markerSessions: ({ marker }) => [...(model.markers.get(marker)?.sessions ?? [])],

    // ---- tools and prompt in an agent's own scope
    /** One tool call as DSH resolves it in the session's agent scope; {missing} when not visible. */
    async tool({ sessionId, name, args }) {
      const agent = await agentOf(sessionId)
      const definition = ctx.tools.get(name, agent)
      if (!definition) return { missing: true }
      const callId = EXT.callPrefix + ++callSeq
      try {
        return { value: await definition.execute(args, { callId, rootCallId: callId, name, arguments: args, agent, signal: new AbortController().signal }) }
      } catch (error) { return { threw: world.errorInfo(error) } }
    },
    /** Each named tool's description as DSH resolves it in the session's agent scope (null when not visible). */
    async toolDescriptions({ sessionId, names }) { const agent = await agentOf(sessionId); return Object.fromEntries(names.map((n) => [n, ctx.tools.get(n, agent)?.description ?? null])) },
    async visibleTools({ sessionId, names }) { const agent = await agentOf(sessionId); return Object.fromEntries(names.map((n) => [n, ctx.tools.get(n, agent) !== undefined])) },
    async promptSections({ sessionId, name }) {
      const agent = await agentOf(sessionId)
      const sp = ctx.get(EXT.systemPrompt)
      const assembly = await sp.assemble({ scope: agent })
      return { anchor: sp.getSectionOrder(EXT.orderAnchor), sections: assembly.sections.filter((s) => s.name === name).map((s) => ({ order: s.order })) }
    },
    async commands({ sessionId, name }) { return ctx.commands.list(await agentOf(sessionId)).filter((c) => c.name === name).map((c) => ({ definitionId: c.definitionId ?? null, name: c.name })) },
    async runCommand({ sessionId, line }) { return ctx.commands.execute(await agentOf(sessionId), line, [], new AbortController().signal) },

    // ---- the session
    /**
     * DSH's own manual compaction (the /compact command); `fail` makes the scripted summary call
     * answer no text, which DSH's summarizer rejects (a failed compaction). Answers the compaction
     * events the log gained ({type, error}).
     */
    async compaction({ sessionId, fail = false }) {
      const agent = await agentOf(sessionId)
      const before = (await world.logEvents(sessionId)).length
      model.compactionFails = fail
      try {
        await world.whenIdle(agent)
        const execution = await ctx.commands.execute(agent, EXT.compactCommand, [], new AbortController().signal)
        await world.whenIdle(agent)
        const events = (await world.logEvents(sessionId)).slice(before).filter((e) => e.type === EXT.compactionStart || e.type === EXT.compactionEnd)
        return { result: execution?.result ?? null, events: events.map((e) => ({ type: e.type, error: e.data?.error ?? null })) }
      } finally { model.compactionFails = false }
    },
    /** A human message as the composer sends it while the agent may be busy (a followup). */
    async human({ sessionId, text, id }) { (await agentOf(sessionId)).followup(human(null, text, id)); return true },
    async userMessages({ sessionId }) {
      return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.userMessage).map((e) => ({ id: e.data.id, kind: e.data.source?.kind ?? null, text: textOf(e.data.content), time: e.time }))
    },
    /** The session's user messages from index `from` on; a context snapshot's text is its sections' text (DSH's own framing left out). */
    async userMessagesFrom({ sessionId, from = 0 }) {
      return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.userMessage).slice(from).map((e) => ({ kind: e.data.source?.kind ?? null, text: e.data.source?.sections ? e.data.source.sections.map((x) => x.text ?? '').join('\n') : textOf(e.data.content) }))
    },
    /** The turn-end reasons in full (kind and error code), for diagnostics. */
    async turnEndReasons({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.turnEnd).map((e) => ({ kind: e.data.reason.kind, code: e.data.reason.error?.code ?? null })) },
    /** The times (ms epoch) the session's inbox received a taskboard continuation (DSH's own splice records). */
    async continuationInserts({ sessionId }) {
      return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.inboxSpliced && (e.data?.inserted ?? []).some((m) => m.source?.kind === EXT.continuationKind)).map((e) => e.time)
    },
    /** Each turn end's time (ms epoch) of a session's log. */
    async turnEndTimes({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.turnEnd).map((e) => e.time) },
    async turnEnds({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === EXT.turnEnd).map((e) => e.data.reason.kind) },
    async inbox({ sessionId }) { const a = await agentOf(sessionId); return { turn: a.inbox.nextTurn.map((m) => m.source?.kind ?? null), step: a.inbox.nextStep.map((m) => m.source?.kind ?? null), status: a.status } },
    async fork({ sessionId }) { return ctx.sessionController.fork({ sessionId }) },
    liveSessions: () => ctx.agents.list().map((a) => a.session.id),
    /** Race window (b): a human message is followed up while the next judge request is being answered (after the turn end, before any dispatch). */
    async raceOnJudge({ sessionId, text, needle }) {
      const agent = await agentOf(sessionId)
      // Keyed by the case's needle: a late judgment of an earlier case must not fire it.
      model.judge.onJudge = { needle, fn: () => agent.followup(human(agent, text)) }
      return true
    },
    /**
     * Race (after the turn end, before the judge request is sent): once the session's next turn/end
     * is appended, the next LLM call prepared (the judge's: nothing else runs then) first follows up
     * a human message.
     */
    async raceOnJudgePrepare({ sessionId, text }) {
      const agent = await agentOf(sessionId)
      const race = { armed: false, fired: false, fn: () => { race.fired = true; agent.followup(human(agent, text)) } }
      model.judge.onPrepare = race
      const off = ctx.on(EXT.sessionEvent, (session, event) => {
        if (session?.id !== sessionId || event?.type !== EXT.turnEnd) return
        off()
        race.armed = true
      })
      return true
    },
    prepareRaceFired: () => model.judge.onPrepare === undefined,
    /**
     * A crash right after the session's next continuation is inserted into its inbox: the session log
     * is flushed (the inbox splice is durable) and the DSH process is killed without a shutdown.
     */
    async crashOnContinuation({ sessionId }) {
      const agent = await agentOf(sessionId)
      const off = agent.ctx.on(EXT.inserted, ({ message }) => {
        if (message.source?.kind !== EXT.continuationKind) return
        off()
        void ctx.sessions.flush(agent.session).finally(() => process.kill(process.pid, EXT.killSignal))
      })
      return true
    },
    /** Race: when a continuation is inserted into the inbox (queued), a human message is followed up before its claim. */
    async raceOnInsert({ sessionId, text }) {
      const agent = await agentOf(sessionId)
      const off = agent.ctx.on(EXT.inserted, ({ message }) => {
        if (message.source?.kind !== EXT.continuationKind) return
        off()
        agent.followup(human(agent, text))
      })
      return true
    },
    /** Race: when a continuation is claimed, a human message is followed up in that same window. */
    async raceOnClaim({ sessionId, text }) {
      const agent = await agentOf(sessionId)
      const off = agent.ctx.on(EXT.claimed, ({ message }) => {
        if (message.source?.kind !== EXT.continuationKind) return
        off()
        agent.followup(human(agent, text))
      })
      return true
    },
    /** Race: a human message arrives after pre-step, inside prepareRequest (agent/request) of a continuation's step. */
    async raceOnRequest({ sessionId, text }) {
      const agent = await agentOf(sessionId)
      let armed = false
      const offClaim = agent.ctx.on(EXT.claimed, ({ message }) => { if (message.source?.kind === EXT.continuationKind) armed = true })
      const off = agent.ctx.on(EXT.request, async (_payload, next) => {
        const config = await next()
        if (armed) { armed = false; off(); offClaim(); agent.followup(human(agent, text)) }
        return config
      })
      return true
    },

    // ---- native goals (the takeover's import)
    async goalSeed({ sessionId, objective, then }) {
      const agent = await agentOf(sessionId)
      const view = ctx.goals.create(agent, { objective })
      const ref = { id: view.goal?.id ?? view.id, revision: view.goal?.revision ?? view.revision }
      if (then === EXT.goalThen.pause) ctx.goals.pause(agent, ref)
      if (then === EXT.goalThen.complete) ctx.goals.complete(agent, ref)
      if (then === EXT.goalThen.block) ctx.goals.block(agent, ref, EXT.blockReason)
      await ctx.sessions.flush(agent.session)
      const now = ctx.goals.get(agent)
      return { id: ref.id, phase: now?.goal?.phase ?? now?.phase ?? null }
    },

    // ---- the fake Fishball core (fake-core.mjs)
    coreSet: ({ manager, notify, cards }) => { const s = core(); if (manager !== undefined) s.manager = manager; if (notify !== undefined) s.notifyMode = notify; if (cards !== undefined) { s.cards = cards; for (const fn of [...s.cardListeners]) fn(s.cards) } return true },
    coreNotices: () => core()?.notices ?? [],
    coreTopics: () => [...(core()?.topics.keys() ?? [])],
    coreFrame: ({ topic }) => { const p = core()?.topics.get(topic); return p ? p.frame(EXT.frameUrl) : null },
  }
}