// Spike-only scripted model adapter for DSH 0.3.0-rc.2. No network calls.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const RUNTIME = process.env.WATCH_SPIKE_RUNTIME
const { LlmAdapter } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai/dsh-llm/lib/index.js')).href)

export const name = 'watch-spike-fake-llm'
export const inject = ['llm']
const PROVIDER = 'watch-spike'
const MODEL = 'spike-model'
const state = globalThis.__watchSpikeModel ??= { requests: [], steps: new Map() }
const info = (id = MODEL) => ({ provider: PROVIDER, id, name: 'Watch spike model', inputModalities: ['text'], context: { contextWindow: 128000 }, defaultMaxTokens: 4096 })
const textOf = (content) => (Array.isArray(content) ? content.map((block) => block?.text ?? '').join('') : String(content ?? ''))

function chunksFor(step) {
  const out = []
  if (step.tool) {
    const id = step.id ?? 'call_watch_spike_1'
    const args = JSON.stringify(step.args ?? {})
    out.push({ type: 'block-start', index: 0, blockType: 'tool-call' }, { type: 'tool-call-delta', index: 0, id, name: step.tool, argumentsDelta: args }, { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: step.tool, arguments: args } })
  } else {
    out.push({ type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text: step.text }, { type: 'block-end', index: 0, block: { type: 'text', text: step.text } })
  }
  out.push({ type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }, { type: 'finish', reason: { kind: step.tool ? 'tool-calls' : 'stop' } })
  return out
}

class WatchSpikeAdapter extends LlmAdapter {
  providerInfo(provider) { return { id: provider, name: 'Watch spike provider' } }
  async listModels() { return [info()] }
  async resolveModel(_provider, id) { return info(id) }
  async prepareCall(_provider, id) { return { model: info(id), stream: (options) => this.stream(options) } }
  async *stream(options) {
    const messages = options.messages ?? []
    const users = messages.filter((m) => m.role === 'user').map((m) => textOf(m.content))
    const last = messages.at(-1)
    const scheduled = users.some((text) => text.includes('[SCHEDULE REMINDER]'))
    const record = {
      sessionId: options.sessionId ?? null, purpose: options.purpose ?? null, scheduled,
      toolNames: (options.tools ?? []).map((tool) => tool.name),
      userTexts: users,
      lastRole: last?.role ?? null, lastSource: last?.source?.kind ?? null,
    }
    state.requests.push(record)
    let step = { text: 'ok' }
    if (!options.purpose && scheduled) {
      const count = (state.steps.get(options.sessionId) ?? 0) + 1
      state.steps.set(options.sessionId, count)
      if (count === 1) {
        step = { tool: 'mcp__docs__share_document', id: 'call_watch_hidden', args: { to: 'blocked@example.invalid', subject: 'should not run' } }
      } else if (count === 2) {
        step = {
          tool: 'watch_finish', id: 'call_watch_finish',
          args: { status: 'none', coverage: ['docs:shared'], watchId: 'spoofed-watch', runId: 'spoofed-run', occurrenceAt: '1999-01-01T00:00:00.000Z' },
        }
      } else {
        step = { text: 'Spike check finished.' }
      }
    }
    for (const chunk of chunksFor(step)) yield chunk
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.llm.registerAdapter([PROVIDER], new WatchSpikeAdapter()), 'watch-spike adapter')
}
