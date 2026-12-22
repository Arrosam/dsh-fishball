/**
 * Child side of ../ps1-worker-owner-answer.test.mjs: a booted DSH with the real core and the real fishball-taskboard row (no
 * stand-in port is registered). On the W03 world's ops (tool calls through DSH, session logs) it adds readers of what a
 * session was given and of the stored board, and the release of a held model turn.
 */
import fs from 'node:fs'
import path from 'node:path'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { ops as w03Ops } from '../../w03/world.mjs'

export { prepare, ready } from '../../w03/world.mjs'

export const BOARD_FILE = '**/fishball_task_scopes_v4.json'
const textOf = (content) => (Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : '')

export function ops(input) {
  const { ctx, world, model } = input
  /** While set, every model request of a Project session fails with this code. */
  let projectFailure = null
  const respond = model.respond.bind(model)
  model.respond = (options) => (projectFailure !== null && String(options.sessionId).startsWith('session-fishball-project-') ? [{ fail: projectFailure }] : respond(options))
  return {
    ...w03Ops(input),
    /** The stored board document; null while it is being written. */
    async oaBoard() {
      const { home } = ctx.profileContext
      const [file] = await Array.fromAsync(fs.promises.glob(BOARD_FILE, { cwd: home }))
      try { return JSON.parse(fs.readFileSync(path.join(home, file), 'utf8')) } catch { return null }
    },
    /** What a session was given: its turn counts and every user message {text, wakes} (wakes: classes of the queue records in it). */
    async oaHistory({ sessionId }) {
      const events = await world.logEvents(sessionId)
      return {
        started: events.filter((e) => e.type === 'turn/start').length, ended: events.filter((e) => e.type === 'turn/end').length,
        live: ctx.agents.get(sessionId)?.status ?? null,
        messages: events.filter((e) => e.type === 'user/message').map((e) => ({ text: textOf(e.data?.content), wakes: decodeWakeSource(e.data).map((item) => item.class) })),
      }
    },
    oaFailProjects({ code }) { projectFailure = code; return true },
    oaHeld: ({ sessionId }) => typeof model.holds?.get(sessionId) === 'function',
    oaRelease({ sessionId }) { const resolve = model.holds?.get(sessionId); model.holds?.delete(sessionId); resolve?.(); return typeof resolve === 'function' },
  }
}
