/**
 * The notice journal world (child side, a dsh-world extension over ../support/core-world-ext.mjs): what the journal,
 * refused-journal recovery and Task Board rollback entries observe of the manager beyond core's own ops. Every op
 * reads a public surface (the session log, the inbox, the scripted model) or the journal's place on disk.
 */
import path from 'node:path'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { ops as coreOps, prepare, ready } from '../support/core-world-ext.mjs'
import { NOTICE_WORLD } from './notice-fixture.mjs'

export { prepare, ready }
const F = NOTICE_WORLD

/** Every notice view of one message: the legacy notice source, or each rendered member of a composite. */
function noticeViews(message) {
  const { id, source, content } = message
  const view = (pluginId, blocks) => ({ id, pluginId, text: blocks.map((p) => p.text).join('') })
  if (source?.kind === F.noticeKind) return [view(source.pluginId, content)]
  return decodeWakeSource(message).filter((item) => item.blocks).map((item) => view(item.source, content.slice(...item.blocks)))
}

export function ops(input) {
  const { ctx, model, world } = input
  const base = coreOps(input)
  const journalFile = () => path.join(ctx.get('profileContext').home, F.journal)
  return {
    ...base,
    /** Where the notice journal lives (the parent may read and seed it only while DSH is down). */
    journalFile,
    /** Turns, model requests, turn ends, notice admissions, inbox insertions and parked notices of one session. */
    async noticeSnapshot({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const events = await world.logEvents(sessionId)
      return {
        turns: events.filter((e) => e.type === F.event.turn).length,
        requests: model.requests.filter((r) => r.sessionId === sessionId).length,
        ends: events.filter((e) => e.type === F.event.end).map((e) => e.data.reason),
        admissions: events.filter((e) => e.type === F.event.message).flatMap((e) => noticeViews(e.data)),
        insertions: events.filter((e) => e.type === F.event.splice).flatMap((e) => (e.data.inserted ?? []).flatMap(noticeViews)),
        pending: [...agent.inbox.nextTurn, ...agent.inbox.nextStep].flatMap(noticeViews),
      }
    },
    async noticeWaitIdle({ sessionId }) {
      await (await world.agentOf(sessionId)).whenIdle()
      return true
    },
    /** A user/message with an explicit `source`, as one turn. */
    async turnAs({ sessionId, source, text }) {
      const agent = await world.agentOf(sessionId)
      await world.whenIdle(agent)
      await base.steerFrom({ sessionId, source, text })
      await world.whenIdle(agent)
      return true
    },
    /** Many notices in one round trip: their receipts in order. */
    async notifyBatch({ notices }) {
      const receipts = []
      for (const notice of notices) receipts.push(await base.managerNotify(notice))
      return receipts
    },
  }
}
