/**
 * The updater's model port: one tool-less, session-less request (UPDATE_SYSTEM and one JSON user
 * message) through DSH's LLM service on the owner's route; no agent loop, no retry, never another
 * model. A reply ending in tool calls or at max-tokens, or with any chunk other than text or reasoning,
 * is refused (`invalid-output`); only the visible text is returned. Also lists the pickable models.
 */
import { Buffer } from 'node:buffer'
import { HOST } from './constants/host.js'
import { UPDATE_LIMIT, UPDATE_SYSTEM as SYSTEM, MODEL, WHY } from './updater-constants.js'

const identifier = (value) => typeof value === 'string' && value.length > 0 && value.length <= UPDATE_LIMIT.idChars
export const modelRoute = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === 2 && identifier(value.provider) && identifier(value.model)

/** Buffering bounds even without a usage report: the answer's own cap, and the reasoning's headroom. */
const BYTE_LIMIT = Object.freeze({
  answer: UPDATE_LIMIT.outputTokens * MODEL.bytesPerToken,
  reasoning: UPDATE_LIMIT.reasoningOutputTokens * MODEL.bytesPerToken,
})
const CHUNK = Object.freeze({ start: 'block-start', delta: 'text-delta', reasoning: 'reasoning-delta', end: 'block-end', usage: 'usage', finish: 'finish' })
const { textInput: TEXT, reasoningBlock: REASONING } = MODEL
const FINISH = Object.freeze({ stop: 'stop', error: 'error', aborted: 'aborted', length: 'max-tokens', tools: 'tool-calls' })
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
async function untilAbort(signal, work) {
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

function requestInput(input) {
  // Escape control-marker starters in the serialized data only; decoded JSON is unchanged.
  const text = JSON.stringify(input).replace(/[<｜]/gu, char => char === '<' ? '\\u003c' : '\\uff5c')
  // Bound the local payload without assuming a provider's tokenizer: bytes over-count tokens, so a
  // payload that fits is within the budget. Too large is skipped, never trimmed (no partial board).
  const tokens = Buffer.byteLength(SYSTEM) + Buffer.byteLength(text)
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

async function readText(call, options, signal) {
  const blocks = new Map()
  // Reasoning and the answer are bounded apart: the answer always by its own cap.
  const buffered = { [TEXT]: 0, [REASONING]: 0 }
  let finish
  for await (const chunk of call.stream(options)) {
    signal.throwIfAborted()
    if (finish !== undefined) throw new ModelError(WHY.invalidOutput)
    switch (chunk?.type) {
      case CHUNK.finish:
        finish = chunk.reason?.kind
        if (finish === FINISH.error || finish === FINISH.aborted) throw safeFailure(chunk.reason.failure, signal)
        if (finish === FINISH.length || finish === FINISH.tools) throw new ModelError(WHY.invalidOutput, MODEL.check.finish + finish)
        if (finish !== FINISH.stop) throw new ModelError(WHY.modelFailed)
        break
      case CHUNK.usage:
        checkUsage(chunk.usage, call.context?.contextWindow, call.config.maxTokens ?? UPDATE_LIMIT.outputTokens)
        break
      case CHUNK.start:
      case CHUNK.delta:
      case CHUNK.reasoning:
      case CHUNK.end: {
        const { index, type } = chunk
        const kind = type === CHUNK.start ? chunk.blockType : type === CHUNK.end ? chunk.block?.type
          : type === CHUNK.reasoning ? REASONING : TEXT
        const previous = blocks.get(index)
        if ((kind !== TEXT && kind !== REASONING) || !Number.isSafeInteger(index) || index < 0 ||
            previous?.closed || (previous && previous.kind !== kind)) throw new ModelError(WHY.invalidOutput)
        if (type === CHUNK.start) {
          if (previous) throw new ModelError(WHY.invalidOutput)
          blocks.set(index, { kind, text: '', framed: true })
          break
        }
        const next = type === CHUNK.end ? chunk.block?.text : chunk.text
        if (typeof next !== 'string') throw new ModelError(WHY.invalidOutput)
        // DSH treats the finalized block as canonical, even if the adapter amended its deltas.
        buffered[kind] += Buffer.byteLength(next) - (type === CHUNK.end ? Buffer.byteLength(previous?.text ?? '') : 0)
        if (buffered[TEXT] > BYTE_LIMIT.answer || buffered[REASONING] > BYTE_LIMIT.reasoning) throw new ModelError(WHY.invalidOutput, MODEL.check.bytes)
        blocks.set(index, { kind, text: type === CHUNK.end ? next : (previous?.text ?? '') + next,
          framed: previous?.framed, closed: type === CHUNK.end })
        break
      }
      default:
        throw new ModelError(WHY.invalidOutput, MODEL.check.chunk + chunk?.type)
    }
  }
  if (finish !== FINISH.stop || [...blocks.values()].some(block => block.framed && !block.closed)) throw new ModelError(WHY.invalidOutput)
  // Reasoning is never part of the answer; the protocol parses the visible text strictly.
  return [...blocks.values()].filter(block => block.kind === TEXT).map(block => block.text).join('')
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

  return {
    available,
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
    /** Prepare one call for `input`; resolves a single-use send() that returns the reply text. */
    async prepare(model, input, signal) {
      const deadline = AbortSignal.timeout(UPDATE_LIMIT.timeoutMs)
      const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline
      try {
        bounded.throwIfAborted()
        const request = requestInput(input)
        const call = await prepareRoute(model, request.tokens, bounded)
        const options = Object.freeze({ ...call.config, system: SYSTEM, signal: bounded, messages: Object.freeze([
          Object.freeze({ role: MODEL.userRole, source: Object.freeze({ kind: MODEL.userRole }), content: Object.freeze([
            Object.freeze({ type: TEXT, text: request.text }),
          ]) }),
        ]) })
        let sent = false
        return async () => {
          try {
            bounded.throwIfAborted()
            if (sent) throw new ModelError(WHY.modelFailed)
            sent = true
            // No agent loop, session identity, tools, or retry executor. Prepared SDK streams are single-dispatch.
            return await untilAbort(bounded, () => readText(call, options, bounded))
          } catch (error) {
            throw safeFailure(error, bounded)
          }
        }
      } catch (error) {
        throw safeFailure(error, bounded, WHY.modelUnavailable)
      }
    },
  }
}
