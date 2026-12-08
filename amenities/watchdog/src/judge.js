/**
 * The judge: one side session per supervised session, on Watchdog's own agent preset `watchdog`
 * (notes 1.24, U8; the user's decision of 2026-11-20). Each judgement is one user message with the
 * whole brief and the new messages (judgement.js builds it), and the side session's next assistant
 * message is read as one JSON object `{verdict, reason}`.
 *
 * - The judge has no tools: the `watchdog` preset mounts only the native executor, and every side agent gets
 *   SIDE.toolMask, which hides the global tools it would still inherit (review 2026-12-08 finding 1).
 * - The side session is created on first use in `<home>/dsh-connector-watchdog/side` and its id is
 *   kept in the brief, so a restart resumes the same conversation.
 * - Judgements of one side session run one after another (a queue per session). The caller's signal
 *   (Stop, `checkTimeoutSeconds`, a revoked lease) bounds the caller's wait, queued time included,
 *   and cancels the side turn. A judgement whose caller gave up keeps its place in the queue until its
 *   work actually stops (a model lookup cannot be cancelled), and a side turn starts only once the
 *   side agent is idle (a cancelled turn ends later), so two side turns never overlap.
 * - A side turn with no assistant text rejects with JUDGE_FAILURE.noAnswer; an answer that is not
 *   one JSON object with a string `verdict` resolves undefined (read as unreadable).
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { checkAborted, untilAborted } from './abort.js'
import { JUDGE_FAILURE, SIDE, STORE, WATCHDOG } from './constants.js'
import { validateModelSelection } from './model.js'
import { judgeFailure, parseVerdict } from './verdict.js'

const textOf = (event) => (event.data?.message?.content ?? []).filter((block) => block?.type === SIDE.textBlock).map((block) => block.text).join('')
const ignore = () => undefined

/**
 * Side agents already masked. Module-wide, not per judge: a settings change builds a new judge, and
 * the mask is an effect of the agent's own scope that lasts as long as the agent, so it is applied
 * once per agent whatever judge resolves it.
 */
const masked = new WeakSet()

/**
 * `agent` with SIDE.toolMask applied once. Without a tools service the agent has no tools to hide.
 * A refused mask (or an agent without its `ctx`) throws, so the judgement fails (judge-failed)
 * rather than run with inherited tools.
 */
function withoutTools(agent) {
  if (!masked.has(agent)) {
    agent.ctx.tools?.restrict(SIDE.toolMask)
    masked.add(agent)
  }
  return agent
}

/**
 * @param ctx - the row's context (`sessionController`, `on`, `get`)
 * @param deps.home - the profile home
 * @param deps.store - store.js (the side session id is kept in the brief)
 * @param deps.model - Watchdog's configured `{provider, model, reasoningEffort?}` selection
 * @param deps.logger - `{warn}`
 */
export function createJudge(ctx, { home, store, model, logger }) {
  const dir = path.join(home, STORE.directory, SIDE.directory)
  /** sessionId → the tail of its queue; deleted once idle, so a judged session retains nothing. */
  const queues = new Map()

  async function sideAgent(brief) {
    if (brief.sideSessionId !== null) {
      const resolved = await ctx.sessionController.resolveAgent(brief.sideSessionId).catch(ignore)
      if (resolved?.agent !== undefined) return withoutTools(resolved.agent)
    }
    await mkdir(dir, { recursive: true, mode: STORE.directoryMode })
    const { sessionId } = await ctx.sessionController.create({ cwd: dir, agentPreset: WATCHDOG.preset })
    await store.update(brief.sessionId, { sideSessionId: sessionId })
    return withoutTools((await ctx.sessionController.resolveAgent(sessionId)).agent)
  }

  /**
   * Steers `prompt` into the idle side session and returns the events of its turn. Waiting for idle
   * first keeps a cancelled earlier turn, still converging, from taking this steer or ending this
   * wait with its own `turn/end`. The listener is installed before the steer (its events may be
   * synchronous) and removed on every exit, so a failed steer leaves no waiter behind; an abort while
   * waiting cancels the side turn.
   */
  async function sideTurn(agent, prompt, signal) {
    const sessionId = agent.session.id
    await untilAborted(agent.whenIdle(), signal)
    const before = agent.session.snapshotEvents().length
    const { promise: ended, resolve } = Promise.withResolvers()
    const off = ctx.on(SIDE.sessionEvent, (session, event) => { if (session.id === sessionId && event.type === SIDE.turnEnd) resolve() })
    const cancel = () => { void Promise.resolve(ctx.sessionController.cancel({ sessionId })).catch(ignore) }
    try {
      checkAborted(signal)
      signal?.addEventListener('abort', cancel, { once: true })
      agent.steer(createUserMessage({ content: [{ type: SIDE.textBlock, text: prompt }], source: { kind: SIDE.userSource } }))
      await untilAborted(ended, signal)
    } finally {
      off()
      signal?.removeEventListener('abort', cancel)
    }
    return agent.session.snapshotEvents().slice(before)
  }

  async function once(brief, prompt, signal) {
    checkAborted(signal)
    // Validate the configured model before touching the side session so an unavailable model
    // never silently falls back to DSH's default model.
    await validateModelSelection(ctx, model, logger)
    checkAborted(signal)
    const agent = await sideAgent(store.get(brief.sessionId) ?? brief)
    checkAborted(signal)
    // DSH owns the persisted selection and skips unchanged choices when a side session resumes.
    agent.model.select(model)
    const events = await sideTurn(agent, prompt, signal)
    const answer = events.filter((event) => event.type === SIDE.assistantEvent).map(textOf).filter((t) => t !== '').at(-1)
    if (answer === undefined) throw judgeFailure(JUDGE_FAILURE.noAnswer)
    return parseVerdict(answer)
  }

  return Object.freeze({
    judge(brief, prompt, signal) {
      const key = brief.sessionId
      const run = (queues.get(key) ?? Promise.resolve()).then(() => once(brief, prompt, signal))
      const tail = run.catch(ignore)
      queues.set(key, tail)
      void tail.then(() => { if (queues.get(key) === tail) queues.delete(key) })
      return untilAborted(run, signal)
    },
  })
}
