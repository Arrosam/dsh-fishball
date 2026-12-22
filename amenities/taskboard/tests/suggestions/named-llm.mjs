/** The scripted adapter under more provider names (SUG.providers), a DSH row the world loads by file: test data only. */
import { FakeAdapter } from 'fishball-test-helpers/fake-llm'
import { SUG } from './names.mjs'

class NamedAdapter extends FakeAdapter {
  async listModels(provider) { return (await super.listModels(provider)).map((entry) => ({ ...entry, provider })) }
  async resolveModel(provider, id, signal) { return { ...await super.resolveModel(provider, id, signal), provider } }
  async prepareCall(provider, id) {
    const call = await super.prepareCall(provider, id)
    return { ...call, model: { ...call.model, provider } }
  }
}
export const name = 'fbtest-named-llm'
export const inject = ['llm']
export function apply(ctx) { ctx.effect(() => ctx.llm.registerAdapter([...SUG.providers], new NamedAdapter()), name) }
