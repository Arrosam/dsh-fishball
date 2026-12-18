import assert from 'node:assert/strict'
import path from 'node:path'
import { ops as coreOps, prepare, ready } from '../support/core-world-ext.mjs'
import { MAIL_WORLD as F } from './mail-wake-fixture.mjs'
import { loadCaller, rootContext } from './traced-receiver.mjs'

export { prepare, ready }

/** DSH's surface op for an admitted history message and its next-step inbox target. */
const PARK = Object.freeze({ surfaceOp: 'append', step: 'next-step' })

export function ops(input) {
  const { ctx, world } = input
  const base = coreOps(input)
  const load = async (name) => loadCaller(await rootContext(ctx), name)
  return {
    ...base,
    async publishedCapabilities() {
      const board = await load('fishball-taskboard')
      const adapter = await load('dsh-qq-adapter')
      const { boardQueue, manager } = board.instance
      // An authenticated control on the very same published instance.
      await manager.enqueueWake([])
      const result = {}
      const checks = {
        open: async () => { assert.equal(typeof (await boardQueue.open()).migration.importSource, 'function') },
        setSource: () => boardQueue.setSource(undefined),
        registerAdapter: () => adapter.instance.directChannels.registerAdapter('qq')(),
      }
      for (const [name, call] of Object.entries(checks)) {
        try { await call(); result[name] = true } catch (error) { result[name] = error.code ?? error.message }
      }
      return result
    },
    async refusedReset({ sessionId, registration, history }) {
      const agent = await world.agentOf(sessionId)
      const { instance, unload } = await load('dsh-qq-adapter')
      const { manager, directChannels } = instance
      directChannels.registerAdapter(registration)
      try {
        for (const kind of history) {
          const source = { kind: 'user' }
          if (kind !== null) source.principal = { kind, id: 'fixture' }
          await base.steerFrom({ sessionId, source, text: 'origin control' })
          await world.whenIdle(agent)
        }
        const snapshot = () => ({ id: manager.sessionId(), events: agent.session.snapshotEvents().length,
          state: agent.status, pending: [...agent.inbox.nextStep, ...agent.inbox.nextTurn] })
        const before = snapshot()
        assert.equal(before.id, sessionId)
        await assert.rejects(manager.clearSession(), { code: 'wake-invalid' })
        assert.deepEqual(snapshot(), before)
        assert.equal(await world.agentOf(sessionId), agent)
        return true
      } finally { await unload() }
    },
    async parkInbox({ sessionId, admitted, step, turn }) {
      const { inbox, session } = await world.agentOf(sessionId)
      session.append(F.event.message, admitted, { surfaceOp: PARK.surfaceOp })
      for (const message of step) inbox.append(PARK.step, message)
      for (const message of turn) inbox.append(F.inbox, message)
      await ctx.sessions.flush(session)
      assert.deepEqual([...inbox.nextStep, ...inbox.nextTurn], [...step, ...turn])
    },
    async restoredInbox({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      await world.whenIdle(agent)
      const { inbox, session } = agent
      const events = session.snapshotEvents()
      return { step: inbox.nextStep, turn: inbox.nextTurn, starts: events.filter(e => e.type === F.event.turn).length,
        history: events.filter(e => e.type === F.event.message).map(e => e.data) }
    },
    async legacyHistory({ sessionId, messages, target }) {
      const agent = await world.agentOf(sessionId)
      const { inbox, session } = agent
      assert.equal(inbox.hasPending, false)
      const [canceled, admitted, interrupted, parked] = messages
      // Only DSH writes the splice records. Both a claim and a cancellation remove
      // a message, but only the latter carries an explicit cancellation outcome.
      for (const message of [canceled, admitted]) inbox.append(target, message)
      assert.equal(inbox.remove(canceled.id), true)
      const claim = () => inbox.claim(target, 1)
      assert.deepEqual(claim().map(({ id }) => id), [admitted.id])
      session.append(F.event.message, admitted, { surfaceOp: 'append' })
      // A step claim drains the whole batch, unlike a turn claim.
      inbox.append(target, interrupted)
      assert.deepEqual(claim().map(({ id }) => id), [interrupted.id])
      if (parked) inbox.append(target, parked)
      await ctx.sessions.flush(session)
      const events = session.snapshotEvents()
      const removals = events.filter(({ type, data }) => type === F.event.splice && data.removedCount)
      assert.deepEqual(removals.map(({ data }) => data.outcome), ['canceled', undefined, undefined])
      return path.join(ctx.get('profileContext').home, F.journal)
    },
  }
}
