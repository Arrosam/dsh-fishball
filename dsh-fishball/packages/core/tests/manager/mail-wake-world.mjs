import assert from 'node:assert/strict'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { FakeAdapter } from 'fishball-test-helpers/fake-llm'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps, prepare, ready } from '../support/core-world-ext.mjs'

import { loadCaller, rootContext } from './traced-receiver.mjs'
import { MAIL_WORLD } from './mail-wake-fixture.mjs'

export { prepare, ready }
const F = MAIL_WORLD
// Keep legacy crash evidence visible alongside each rendered member of a composite.
function noticeViews(message) {
  const { id, source, content } = message
  const view = (pluginId, blocks) => ({ id, pluginId, text: blocks.map((p) => p.text).join('') })
  if (source?.kind === F.noticeKind) return [view(source.pluginId, content)]
  return decodeWakeSource(message).filter((item) => item.blocks).map((item) => view(item.source, content.slice(...item.blocks)))
}

export function ops(input) {
  const { ctx, model, world } = input
  const manager = () => ctx.get(CORE_WORLD.services.instance).manager
  // Owner worlds already install the notifier row. Other mail fixtures need a
  // real row as well; never use the world's root for policy changes or Resume.
  let row
  const mailManager = async () => {
    const entry = [...ctx.get('loader', false).entries()].find(({ options }) => options.name === F.pluginId)
    if (entry?.fiber) return entry.fiber.ctx.get(CORE_WORLD.services.instance).manager
    row ??= loadCaller(await rootContext(ctx), F.pluginId)
    return (await row).instance.manager
  }
  let removePolicy
  let mode
  let allowedKey
  const decisions = []
  let preparation
  return {
    ...coreOps(input),
    async mailPolicy({ value, dedupeKey } = {}) {
      mode = value
      allowedKey = dedupeKey
      if (value === undefined) {
        removePolicy?.()
        removePolicy = undefined
      } else if (!removePolicy) {
        const policy = (request) => {
          decisions.push(request)
          if (mode === F.modes.throws) throw new Error('synthetic policy failure')
          if (allowedKey !== undefined && request.dedupeKey !== allowedKey) return false
          return mode === F.modes.allow || (mode === F.modes.handoffOnly && request.phase === 'handoff')
        }
        // Historical control: this same callback used to be registered by the
        // unauthenticated world root, not by the loader's mail producer.
        assert.throws(() => manager().registerMailWakePolicy(policy), { code: 'wake-invalid' })
        removePolicy = (await mailManager()).registerMailWakePolicy(policy)
      }
      return true
    },
    mailDecisions: () => decisions,
    refreshMailPolicy: async () => (await mailManager()).refreshMailWakePolicy(),
    holdNextMailPrepare() {
      // Arm the synthetic adapter, not the agent guard: native DSH awaits this after pre-step
      // has claimed the input, but before it commits user/message or calls the stream.
      const base = FakeAdapter.prototype.prepareCall
      const gate = Promise.withResolvers()
      preparation = { entered: false, release: gate.resolve }
      FakeAdapter.prototype.prepareCall = async function (...args) {
        FakeAdapter.prototype.prepareCall = base
        preparation.entered = true
        await gate.promise
        return base.apply(this, args)
      }
    },
    mailPrepareHeld: () => preparation?.entered === true,
    releaseMailPrepare: () => preparation?.release(),
    mailDelivery: ({ dedupeKey }) => manager().mailWakeStatus(dedupeKey),
    resumeMailAfterOwnerStop: async () => (await mailManager()).resumeMailWakeAfterOwnerStop(),
    async mailSnapshot({ sessionId }) {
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
    async mailWaitIdle({ sessionId }) {
      await (await world.agentOf(sessionId)).whenIdle()
      return true
    },
    // Materialize the state on disk at each crash cut, then the parent SIGKILLs the process.
    // No production wake or receipt code runs in this fixture's write path.
    async seedMailCrash({ sessionId, notice, id, cut }) {
      const agent = await world.agentOf(sessionId)
      const message = {
        id, role: 'user', content: [{ type: 'text', text: notice.text }],
        source: { kind: F.noticeKind, form: 'plugin', pluginId: notice.pluginId },
      }
      const state = cut === F.cut.unknown ? F.state.accepted : F.state.pending
      const file = await open(path.join(ctx.get('profileContext').home, F.journal), 'a', F.fileMode)
      try { await file.writeFile(JSON.stringify({ ...notice, message, state }) + '\n'); await file.sync() }
      finally { await file.close() }
      if (cut === F.cut.parked || cut === F.cut.dismissed) agent.inbox.append(F.inbox, message)
      if (cut === F.cut.dismissed) agent.inbox.clear()
      if (cut === F.cut.admitted) agent.session.append(F.event.message, message, { surfaceOp: 'append' })
      await ctx.sessions.flush(agent.session)
      return true
    },
  }
}
