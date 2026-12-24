/**
 * The board's model port: one session-less request on the given route (no agent loop, no retry, never another
 * model). The step judge's declares the given tools: only a reply ending in tool calls with exactly one call is
 * accepted, and only that call is returned; text and reasoning are never applied. The next-step suggestions'
 * declares none and takes only the text of a reply that ended by itself. Also lists the pickable models.
 */
import { Buffer } from 'node:buffer'
import { HOST } from './constants/host.js'
import { UPDATE_LIMIT, JUDGE, MODEL, WHY } from './updater-constants.js'

const identifier = (value) => typeof value === 'string' && value.length > 0 && value.length <= UPDATE_LIMIT.idChars
const modelRoute = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === 2 && identifier(value.provider) && identifier(value.model)

/** Buffering bounds even without a usage report: the answer's own cap, and the reasoning's headroom. */
const BYTE_LIMIT = Object.freeze({
  answer: UPDATE_LIMIT.outputTokens * MODEL.bytesPerToken,
  reasoning: UPDATE_LIMIT.reasoningOutputTokens * MODEL.bytesPerToken,
})
const CHUNK = Object.freeze({ start: 'block-start', delta: 'text-delta', reasoning: 'reasoning-delta', toolDelta: 'tool-call-delta', end: 'block-end', usage: 'usage', finish: 'finish' })
const { textInput: TEXT, reasoningBlock: REASONING, toolCallBlock: CALL } = MODEL
const SYSTEM = JUDGE.system
const FINISH = Object.freeze({ stop: 'stop', error: 'error', aborted: 'aborted', length: 'max-tokens', tools: 'tool-calls' })
/** How a reply ends without failing; one that is not the ending asked for is an unusable answer. */
const ENDINGS = Object.freeze([FINISH.stop, FINISH.length, FINISH.tools])
const MIN_INPUT = Buffer.byteLength(SYSTEM)
const supportsText = value => value.inputModalities === undefined || value.inputModalities.includes(TEXT)
/**
 * Reasoning off where the model offers it; a model that always reasons gets the reasoning headroom as
 * its output cap, so reasoning cannot use up the answer's budget (the user, 2026-11-29).
 */
const controlsFor = (controls, info) => info.reasoning?.efforts.some(({ id }) => id === MODEL.reasoningOff) === true
  ? { ...controls, reasoningEffort: MODEL.reasoningOff }
  : { ...controls, maxTokens: UPDATE_LIMIT.reasoningOutputTokens }

class ModelError extends Error {
  /** `field` names which check failed (a fixed word, never model text), for the updater's log line. */
  constructor(code, field) {
    super(code)
    this.code = code
    if (field !== undefined) this.field = field
  }
}

function safeFailure(error, signal, fallback = WHY.modelFailed) {
  if (signal?.aborted) return new ModelError(signal.reason?.name === MODEL.timeoutError ? WHY.timeout : WHY.modelFailed)
  if (error instanceof ModelError) return error
  const failure = error?.failure ?? error
  // No cooldown is kept: the updater never retries (one request per return).
  if (failure?.status === MODEL.rateLimitStatus || MODEL.quotaCodes.includes(failure?.code)) return new ModelError(WHY.rateLimited)
  if (failure?.code === MODEL.failure.timeout || error?.name === MODEL.timeoutError) return new ModelError(WHY.timeout)
  if (failure?.code === MODEL.failure.contextWindow) return new ModelError(WHY.inputBudget)
  if (MODEL.failure.unavailable.includes(failure?.code)) return new ModelError(WHY.modelUnavailable)
  return new ModelError(fallback)
}

// Race the host as well as passing it the signal. A stalled SDK iterator's return()
// can queue behind next(), so waiting for cleanup must not extend the deadline.
export async function untilAbort(signal, work) {
  signal.throwIfAborted()
  let abort
  try {
    const pending = new Promise((_, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener(MODEL.abortEvent, abort, { once: true })
    })
    const result = await Promise.race([pending, Promise.resolve().then(() => {
      signal.throwIfAborted()
      return work()
    })])
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener(MODEL.abortEvent, abort)
  }
}

/** The user message of `data`: control-marker starters are escaped in the serialized form only; decoded JSON is unchanged. */
export const dataText = (data) => JSON.stringify(data).replace(/[<｜]/gu, char => char === '<' ? '\\u003c' : '\\uff5c')

function requestInput({ system, data, tools }) {
  const text = dataText(data)
  // Bound the local payload without assuming a provider's tokenizer: bytes over-count tokens, so a
  // payload that fits is within the budget. Too large is skipped, never trimmed (no partial report).
  const tokens = Buffer.byteLength(system) + Buffer.byteLength(text) + (tools === undefined ? 0 : Buffer.byteLength(JSON.stringify(tools)))
  if (tokens > UPDATE_LIMIT.inputTokens) throw new ModelError(WHY.inputBudget)
  return { text, tokens }
}

/** The reported usage within the input budget and the output cap the call was prepared with (`maxTokens`). */
function checkUsage(usage, contextWindow, maxTokens) {
  const counts = [usage?.inputTokens, usage?.cacheReadTokens ?? 0, usage?.cacheWriteTokens ?? 0, usage?.outputTokens]
  if (!counts.every(value => Number.isSafeInteger(value) && value >= 0)) throw new ModelError(WHY.invalidOutput, MODEL.check.usage)
  const [input, read, write, output] = counts
  if (input + read + write > UPDATE_LIMIT.inputTokens || (contextWindow !== undefined && input + read + write + output > contextWindow)) throw new ModelError(WHY.inputBudget)
  if (output > maxTokens) throw new ModelError(WHY.invalidOutput, MODEL.check.outputTokens)
}

/** The blocks of a reply that ended as `ending` (one of FINISH), bounded while they stream; any other ending is refused. */
async function readBlocks(call, options, signal, ending) {
  const blocks = new Map()
  // Reasoning and the answer (text and the call's arguments) are bounded apart: the answer always by its own cap.
  const buffered = { [TEXT]: 0, [REASONING]: 0 }
  let finish
  for await (const chunk of call.stream(options)) {
    signal.throwIfAborted()
    if (finish !== undefined) throw new ModelError(WHY.invalidOutput)
    switch (chunk?.type) {
      case CHUNK.finish:
        finish = chunk.reason?.kind
        if (finish === FINISH.error || finish === FINISH.aborted) throw safeFailure(chunk.reason.failure, signal)
        if (finish === ending) break
        throw ENDINGS.includes(finish) ? new ModelError(WHY.invalidOutput, MODEL.check.finish + finish) : new ModelError(WHY.modelFailed)
      case CHUNK.usage:
        checkUsage(chunk.usage, call.context?.contextWindow, call.config.maxTokens ?? UPDATE_LIMIT.outputTokens)
        break
      case CHUNK.start:
      case CHUNK.delta:
      case CHUNK.reasoning:
      case CHUNK.toolDelta:
      case CHUNK.end: {
        const { index, type } = chunk
        const kind = type === CHUNK.start ? chunk.blockType : type === CHUNK.end ? chunk.block?.type
          : type === CHUNK.reasoning ? REASONING : type === CHUNK.toolDelta ? CALL : TEXT
        const previous = blocks.get(index)
        if (![TEXT, REASONING, CALL].includes(kind) || !Number.isSafeInteger(index) || index < 0 ||
            previous?.closed || (previous && previous.kind !== kind)) throw new ModelError(WHY.invalidOutput)
        if (type === CHUNK.start) {
          if (previous) throw new ModelError(WHY.invalidOutput)
          blocks.set(index, { kind, text: '', framed: true })
          break
        }
        const next = type === CHUNK.end ? (kind === CALL ? chunk.block.arguments : chunk.block.text) : type === CHUNK.toolDelta ? chunk.argumentsDelta : chunk.text
        if (typeof next !== 'string') throw new ModelError(WHY.invalidOutput)
        // DSH treats the finalized block as canonical, even if the adapter amended its deltas.
        buffered[kind === REASONING ? REASONING : TEXT] += Buffer.byteLength(next) - (type === CHUNK.end ? Buffer.byteLength(previous?.text ?? '') : 0)
        if (buffered[TEXT] > BYTE_LIMIT.answer || buffered[REASONING] > BYTE_LIMIT.reasoning) throw new ModelError(WHY.invalidOutput, MODEL.check.bytes)
        blocks.set(index, { kind, text: type === CHUNK.end ? next : (previous?.text ?? '') + next,
          framed: previous?.framed, closed: type === CHUNK.end, ...(type === CHUNK.end && kind === CALL ? { name: chunk.block.name } : {}) })
        break
      }
      default:
        throw new ModelError(WHY.invalidOutput, MODEL.check.chunk + chunk?.type)
    }
  }
  if (finish !== ending || [...blocks.values()].some(block => block.framed && !block.closed)) throw new ModelError(WHY.invalidOutput)
  return [...blocks.values()]
}

/** The reply's one tool call `{name, arguments}` (block-end's canonical form); any other reply is refused. */
async function readCall(call, options, signal) {
  const calls = (await readBlocks(call, options, signal, FINISH.tools)).filter(block => block.kind === CALL)
  if (calls.length !== 1 || !calls[0].closed) throw new ModelError(WHY.invalidOutput, MODEL.check.calls)
  return { name: calls[0].name, arguments: calls[0].text }
}

/** The reply's text; a reply that calls a tool (none was declared) is refused. */
async function readText(call, options, signal) {
  const blocks = await readBlocks(call, options, signal, FINISH.stop)
  if (blocks.some(block => block.kind === CALL)) throw new ModelError(WHY.invalidOutput, MODEL.check.calls)
  return blocks.filter(block => block.kind === TEXT).map(block => block.text).join('')
}

export function createModelPort(ctx) {
  const service = name => typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]
  const available = () => {
    const llm = service(HOST.llm)
    return typeof llm?.prepareCall === 'function' && typeof llm.listModels === 'function' &&
      (typeof llm.listProviders === 'function' || typeof llm.listConfigurableProviders === 'function')
  }

  async function prepareListed(llm, route, tokens, signal) {
    const requested = { ...route, maxTokens: UPDATE_LIMIT.outputTokens }
    // Negotiate optional reasoning controls from the metadata captured by this exact prepared call.
    // No retry after dispatch: the adapter may materialize its own defaults when off isn't supported.
    const call = await untilAbort(signal, () => llm.prepareCall(requested, signal, controlsFor))
    if (call?.config?.provider !== route.provider || call.config.model !== route.model ||
        typeof call.stream !== 'function' || !supportsText(call)) throw new ModelError(WHY.modelUnavailable)
    const window = call.context?.contextWindow
    if (Number.isSafeInteger(window) && window < tokens + (call.config.maxTokens ?? UPDATE_LIMIT.outputTokens)) throw new ModelError(WHY.inputBudget)
    return call
  }

  async function prepareRoute(route, tokens, signal) {
    if (!available() || !modelRoute(route)) throw new ModelError(WHY.modelUnavailable)
    const llm = service(HOST.llm)
    const entries = await untilAbort(signal, () => llm.listModels(route.provider))
    if (!entries.some(entry => entry.id === route.model && supportsText(entry))) throw new ModelError(WHY.modelUnavailable)
    return prepareListed(llm, route, tokens, signal)
  }

  /** One request (`{system, data, tools?, timeoutMs?}`) and what `read` takes of its reply; a failure before dispatch reads model-unavailable. */
  async function dispatch(model, request, read, signal) {
    const { system, tools, timeoutMs = UPDATE_LIMIT.timeoutMs } = request
    const deadline = AbortSignal.timeout(timeoutMs)
    const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline
    let fallback = WHY.modelUnavailable
    try {
      bounded.throwIfAborted()
      const input = requestInput(request)
      const call = await prepareRoute(model, input.tokens, bounded)
      const options = Object.freeze({ ...call.config, system, ...(tools === undefined ? {} : { tools }), signal: bounded, messages: Object.freeze([
        Object.freeze({ role: MODEL.userRole, source: Object.freeze({ kind: MODEL.userRole }), content: Object.freeze([
          Object.freeze({ type: TEXT, text: input.text }),
        ]) }),
      ]) })
      fallback = WHY.modelFailed
      // No agent loop, session identity, tool executor, or retry. Prepared SDK streams are single-dispatch.
      return await untilAbort(bounded, () => read(call, options, bounded))
    } catch (error) {
      throw safeFailure(error, bounded, fallback)
    }
  }

  return {
    has: (model) => prepareRoute(model, MIN_INPUT, AbortSignal.timeout(UPDATE_LIMIT.timeoutMs)).then(() => true, () => false),
    async models() {
      if (!available()) return []
      const llm = service(HOST.llm)
      const signal = AbortSignal.timeout(UPDATE_LIMIT.timeoutMs)
      // The live registry includes adapters without settings rows and excludes dormant profiles.
      const providers = llm.listProviders?.() ?? llm.listConfigurableProviders().filter(entry => !entry.error)
        .map(entry => ({ id: entry.provider, name: entry.displayName }))
      const groups = await Promise.all(providers.map(async ({ id: provider, name: providerName }) => {
        let listed
        try { listed = await untilAbort(signal, () => llm.listModels(provider)) } catch { return [] }
        const entries = new Map(listed.filter(entry => identifier(entry.id) && supportsText(entry)).map(entry => [entry.id, entry]))
        return Promise.all([...entries].map(async ([model, entry]) => {
          const route = { provider, model }
          try { await prepareListed(llm, route, MIN_INPUT, signal) } catch { return null }
          return { ...route, providerName: providerName ?? provider, name: entry.name ?? model }
        }))
      }))
      return groups.flat().filter(Boolean)
    },
    /** One judge request (`request`: `{data, tools}`) and its one tool call. */
    call: (model, request, signal) => dispatch(model, { ...request, system: SYSTEM }, readCall, signal),
    /** One request without tools (`request`: `{system, data, timeoutMs}`, its own deadline) and its text. */
    complete: (model, { system, data, timeoutMs }, signal) => dispatch(model, { system, data, timeoutMs }, readText, signal),
  }
}
