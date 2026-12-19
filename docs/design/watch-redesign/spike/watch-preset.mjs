// Spike-only preset child plugin: custom exact-name root + watch_finish tool.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const RUNTIME = process.env.WATCH_SPIKE_RUNTIME
const { NativeToolRegistry } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai/dsh-tool-registry-native/lib/index.js')).href)
const { defineTool } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai/dsh-tools/lib/index.js')).href)

export const name = 'watch-spike-preset-tools'
export const inject = ['tools']
const ALLOWED = new Set((process.env.WATCH_SPIKE_ALLOWLIST ?? 'watch_finish').split(',').filter(Boolean))

class AllowlistToolRegistry extends NativeToolRegistry {
  #allowed
  constructor(allowed) { super('watch spike allowlist'); this.#allowed = allowed }
  getAll(scope) { return super.getAll(scope).filter((tool) => this.#allowed.has(tool.name)) }
  get(name, scope) { return this.#allowed.has(name) ? super.get(name, scope) : undefined }
}

const field = (text, name, json) => {
  const line = text.split('\n').find((candidate) => candidate.startsWith(name + ': '))
  if (line === undefined) return null
  const raw = line.slice(name.length + 2)
  if (!json) return raw
  try { return JSON.parse(raw) } catch { return null }
}

export function apply(ctx) {
  const tool = defineTool({
    name: 'watch_finish',
    description: 'Finish the scheduled Watch check and report the outcome.',
    parameters: { status: { type: 'string', required: true }, coverage: { type: 'json' }, watchId: { type: 'string' }, runId: { type: 'string' }, occurrenceAt: { type: 'string' } },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      const agent = exec?.agent
      const session = agent?.session
      const events = session?.snapshotEvents?.() ?? []
      const event = events.filter((item) => item.type === 'user/message' && item.data?.source?.kind === 'schedule').at(-1)
      const text = event?.data?.content?.filter((block) => block?.type === 'text').map((block) => block.text).join('') ?? ''
      const result = {
        argsSeen: args,
        agentId: agent?.id ?? null,
        sessionId: session?.id ?? null,
        agentPreset: session?.header?.agentPreset ?? null,
        delegationDepth: session?.header?.delegationDepth ?? null,
        parentSession: session?.header?.parentSession ?? null,
        cwd: session?.header?.cwd ?? null,
        eventType: event?.type ?? null,
        messageKeys: event?.data ? Object.keys(event.data).sort() : [],
        source: event?.data?.source ?? null,
        scheduleId: field(text, 'schedule_id_json', true),
        occurrenceAt: field(text, 'occurrence_at', false),
        prompt: field(text, 'reminder_prompt_json', true),
        text: text,
        hasScheduleService: ctx.get?.('schedule') !== undefined,
        scheduleApi: typeof ctx.get?.('schedule')?.history === 'function',
      }
      globalThis.__watchSpikeResult = result
      return { ok: true }
    },
  })
  ctx.tools.register(tool)
  ctx.tools.setRoot(new AllowlistToolRegistry(ALLOWED))
}
