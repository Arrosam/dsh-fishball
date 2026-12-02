import { VERDICT } from './fixtures.mjs'

export const PRIMARY = Object.freeze({ provider: 'fixture-custom', model: 'shared-name' })
export const OTHER_PROVIDER = Object.freeze({ ...PRIMARY, provider: 'fixture-stock' })
export const OTHER_MODEL = Object.freeze({ ...PRIMARY, model: 'custom-second' })
export const CATALOG = Object.freeze({
  [PRIMARY.provider]: { name: 'Fixture custom provider', models: [PRIMARY.model, OTHER_MODEL.model] },
  [OTHER_PROVIDER.provider]: { name: 'Fixture stock provider', models: [OTHER_PROVIDER.model, 'stock-second'] },
})

export function fakeLlm() {
  const calls = { prepares: [], streams: [] }
  const controls = { onPrepare: null, unavailable: new Set() }
  const llm = {
    async listProviders() {
      return Object.entries(CATALOG).map(([id, { name }]) => ({ id, name }))
    },
    async listModels(provider) {
      return (CATALOG[provider]?.models ?? []).filter((id) => !controls.unavailable.has(provider + '/' + id))
        .map((id) => ({ id, name: 'Fixture ' + id, inputModalities: ['text'] }))
    },
    async prepareCall(config) {
      calls.prepares.push(config)
      const prepared = await controls.onPrepare?.(config) ?? config
      return {
        config: prepared,
        context: { contextWindow: 8_192 },
        inputModalities: ['text'],
        async *stream(options) {
          calls.streams.push(options)
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: VERDICT.important }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: VERDICT.important } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  return { llm, calls, controls, ctx: { get: (key) => key === 'llm' ? llm : undefined } }
}
