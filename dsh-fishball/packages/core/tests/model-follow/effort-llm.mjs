/**
 * S07's reasoning provider, a DSH LLM row the world loads by file (overlay insert `{id: S07_LLM.row, name: <this
 * file>}`). It is fishball-test-helpers' scripted adapter (same queues, holds and request digests in `model`) for
 * provider S07_LLM.provider, whose models declare reasoning efforts (S07_LLM.catalog), plus the observation S07 needs:
 * every conversation request records the provider, model and reasoningEffort DSH actually sent
 * (`model.s07.calls`, before any hold, so a held request is recorded when it reaches the adapter).
 * An unknown model id is not routed (lookups and calls reject), as a real provider would answer.
 * `model.s07.slowMs` (world op s07Slow) delays exact lookups of `slow` models and the next model listing: an older
 * routability check of the setting can then be overtaken by a newer one.
 */
import { FakeAdapter, model } from 'fishball-test-helpers/fake-llm'
import { sleep } from 'fishball-test-helpers/wait'
import { S07_LLM } from './constants.mjs'

const L = S07_LLM
const state = (model.s07 ??= { calls: [], slowMs: 0, listDelayArmed: false })

const known = (id) => Object.hasOwn(L.catalog, id)
function routed(id) { if (!known(id)) throw new Error(L.unknownModel + id) }

/** Exact-route model info, with reasoning metadata when the catalog declares efforts. */
function infoOf(id) {
  const { efforts, defaultEffort } = L.catalog[id]
  return {
    provider: L.provider, id, name: L.namePrefix + id, inputModalities: L.textModalities,
    context: { contextWindow: L.contextWindow }, defaultMaxTokens: L.defaultMaxTokens,
    ...(efforts ? { reasoning: { efforts: efforts.map((effort) => ({ id: effort, name: effort })), ...(defaultEffort ? { defaultEffort } : {}) } } : {}),
  }
}

class EffortAdapter extends FakeAdapter {
  providerInfo(provider) { return { id: provider, name: L.providerName } }
  async listModels() {
    if (state.listDelayArmed) { state.listDelayArmed = false; await sleep(state.slowMs) }
    return Object.keys(L.catalog).map(infoOf)
  }
  async resolveModel(_provider, id) {
    routed(id)
    if (state.slowMs > 0 && L.catalog[id].slow) await sleep(state.slowMs)
    return infoOf(id)
  }
  async prepareCall(_provider, id) {
    routed(id)
    return { model: infoOf(id), stream: (options) => this.stream(options) }
  }
  async *stream(options) {
    if (!options.purpose) state.calls.push({ sessionId: options.sessionId ?? null, provider: options.provider ?? null, model: options.model ?? null, effort: options.reasoningEffort ?? null, at: Date.now() })
    yield* super.stream(options)
  }
}

export const name = L.name
export const inject = L.inject
export function apply(ctx) {
  ctx.effect(() => ctx.llm.registerAdapter([L.provider], new EffortAdapter()), L.effectLabel)
}
