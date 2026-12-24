// Child side of watch-checks.test.mjs: the owner-answer world, and what the check sessions of a watch do, by a word of its prompt.
import { ops as base } from './owner-answer/world.mjs'
export { prepare, ready } from './owner-answer/world.mjs'

const PREFIX = 'session-fishball-check-'
export function ops(input) {
  const { ctx, model } = input
  const own = base(input)
  /** word → {scripts, delayMs, fail}: the answers of a check whose prompt has `word`, one script per model request. */
  const plans = new Map()
  const seen = new Map()
  const respond = model.respond
  model.respond = (options) => {
    const id = String(options.sessionId)
    if (!id.startsWith(PREFIX)) return respond(options)
    const text = JSON.stringify(options.messages)
    const [word, plan] = [...plans].find(([key]) => text.includes(key)) ?? []
    if (plan === undefined) return respond(options)
    const check = seen.get(id) ?? { id, word, at: Date.now(), step: 0 }
    seen.set(id, check)
    if (plan.fail) return [{ fail: plan.fail }]
    return plan.scripts[check.step++] ?? [{ text: 'fbtest done' }]
  }
  const checkOf = (id) => ctx.agents.get(id)
  return {
    ...own,
    /** `status` nothing/found (with text, note) after `ms` of thinking and any `before` tool calls; or `fail`: a model error. */
    wcPlan({ word, status = 'nothing', text, note, ms = 0, before = [], fail, silent = false }) {
      const wait = ms > 0 ? [[{ text: 'fbtest thinking', delayMs: ms }, { tool: 'read', args: { path: '/fbtest/none', file_path: '/fbtest/none' } }]] : []
      plans.set(word, { fail, scripts: [...wait, ...before.map((call) => [call]), ...(silent ? [] : [[{ tool: 'watch_result', args: { status, ...(text === undefined ? {} : { text }), ...(note === undefined ? {} : { note }) } }]])] })
      return true
    },
    /** The checks of `word` so far: when each started, the first message it got, the tools it was offered, and the results of its calls. */
    wcChecks: ({ word }) => [...seen.values()].filter((check) => check.word === word).map(({ id, at }) => {
      const requests = model.requests.filter((request) => request.sessionId === id)
      return { id, at, open: checkOf(id) !== undefined, tools: requests[0].tools.map((tool) => tool.name).sort(), texts: requests[0].texts, last: requests.at(-1).texts, model: requests[0].model ?? null }
    }),
    wcOpen: () => ctx.agents.list().map((agent) => agent.session.id).filter((id) => id.startsWith(PREFIX)),
    /** What DSH lists for its sidebars: every session's id, origin and archive mark. */
    async wcListed() { return (await ctx.sessionQuery.listSessions()).map(({ header }) => ({ id: header.id, origin: header.origin ?? null })) },
    wcHostTools: () => ctx.tools.getAll().map((tool) => tool.name),
  }
}
