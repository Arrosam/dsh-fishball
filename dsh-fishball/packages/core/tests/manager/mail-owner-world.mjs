import path from 'node:path'
import { MAIL_WORLD } from './mail-wake-fixture.mjs'
import { ops as mailOps, prepare, ready } from './mail-wake-world.mjs'

export { prepare, ready }

/** Mail-wake world plus what the owner-Stop and notify-journal tests need beyond it. */
export function ops(input) {
  const { ctx, world } = input
  const base = mailOps(input)
  const managerNotify = (notice) => ctx.get(notice.pluginId === MAIL_WORLD.pluginId ? MAIL_WORLD.pluginId : MAIL_WORLD.legacyId)(notice)
  return {
    ...base, managerNotify,
    /** Where the notify journal lives (a path the parent may read and seed, never write while DSH runs). */
    journalFile: () => path.join(ctx.get('profileContext').home, MAIL_WORLD.journal),
    /** A user/message with an explicit `source` (the principal shape under test), as one turn. */
    async turnAs({ sessionId, source, text }) {
      const agent = await world.agentOf(sessionId)
      await world.whenIdle(agent)
      await base.steerFrom({ sessionId, source, text })
      await world.whenIdle(agent)
      return true
    },
    /** A cancel with an arbitrary reason (a user Stop is `{kind:'user'}`, see stopTurn). */
    async cancelWith({ sessionId, reason }) {
      const agent = await world.agentOf(sessionId)
      agent.cancel(reason)
      await world.ops.release({ sessionId }) // a held model request is let go after the cancel, as stopTurn does
      await world.whenIdle(agent)
      return true
    },
    /** Many notices in one round trip: their receipts in order. */
    async notifyBatch({ notices }) {
      const receipts = []
      for (const notice of notices) receipts.push(await managerNotify(notice))
      return receipts
    },
  }
}
