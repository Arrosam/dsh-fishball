/**
 * World ops of ../task-own-permission.test.mjs (child side), on top of the PS1-WORKER world (../project/ps1-worker/world.mjs): holding
 * a Session's next model request, ending what a case left running, and DSH's own facts of a Session's permission requests, read from its
 * log. Harness only.
 */
import { ops as ps1wOps } from '../project/ps1-worker/world.mjs'
import { OWN } from './names.mjs'
export { prepare, ready } from '../project/ps1-worker/world.mjs'

const IDLE = 'idle'
const textOf = (content) => (Array.isArray(content) ? content.map((block) => block?.text ?? (block?.content === undefined ? '' : textOf(block.content))).join('\n') : String(content ?? ''))

export function ops(input) {
  const { ctx, model, world } = input
  const letGo = (sessionId) => { const go = model.holds?.get(sessionId); model.holds?.delete(sessionId); go?.() }
  return {
    ...ps1wOps(input),
    /** The Session's next model request waits until ownRelease. */
    ownHoldNext({ sessionId }) { (model.holdNth ??= new Map()).set(sessionId, { at: 1, seen: 0 }); return true },
    /** Lets the held model request go; the model then makes `calls`, one step each. `holdNext`: the request after them waits again. */
    ownRelease({ sessionId, calls = [], holdNext = false }) {
      if (calls.length > 0) model.queue(sessionId, ...calls.map((call) => [call]))
      if (holdNext) (model.holdNth ??= new Map()).set(sessionId, { at: Math.max(1, calls.length), seen: 0 })
      letGo(sessionId)
      return true
    },
    /** Ends what a case left: the turns of `tasks` are stopped, then `managers` go on without a script; answers whether all are idle. */
    async ownReset({ tasks, managers }) {
      let idle = true
      for (const sessionId of [...tasks, ...managers]) {
        model.queues.delete(sessionId)
        model.holdNth?.delete(sessionId)
        const agent = ctx.agents.get(sessionId)
        if (agent !== undefined && agent.status !== IDLE && tasks.includes(sessionId)) agent.cancel({ kind: 'user' })
        letGo(sessionId)
        if (agent !== undefined) idle = Boolean(await world.whenIdle(agent)) && idle
      }
      return idle
    },
    /** Every permission request in the Session's log, in order: {toolName, callId, outcome (null: undecided), results of that call}. */
    async ownRequests({ sessionId }) {
      const events = await world.logEvents(sessionId)
      const of = (type) => events.filter((event) => event.type === type).map(({ data }) => data)
      const results = of(OWN.event.toolResult).map(({ message }) => ({ callId: message?.toolCallId, isError: Boolean(message?.isError), text: textOf(message?.content) }))
      return of(OWN.event.asked).map(({ id, toolName, callId }) => ({
        toolName, callId, outcomes: of(OWN.event.decided).filter((one) => one.id === id).map(({ outcome }) => outcome), results: results.filter((one) => one.callId === callId),
      }))
    },
    /** What the Session was given to read, one text per user message or tool result. */
    async ownRead({ sessionId }) {
      return (await world.logEvents(sessionId)).filter(({ type }) => type === OWN.event.userMessage || type === OWN.event.toolResult).map(({ data }) => textOf(data?.message?.content ?? data?.content))
    },
  }
}
