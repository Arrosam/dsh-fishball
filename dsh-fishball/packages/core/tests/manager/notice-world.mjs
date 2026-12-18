/**
 * The notice journal world (child side, a dsh-world extension over ../support/core-world-ext.mjs): what the journal,
 * recovery, Task Board rollback and retired-mail (F02) entries observe of the manager beyond core's own ops. Every op
 * reads a public surface (fishballInstance and its traced callers, the session log, the inbox, the scripted model) or
 * materializes state on disk; no production wake or receipt code runs in a seeding path.
 */
import { open } from 'node:fs/promises'
import path from 'node:path'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps, prepare, ready } from '../support/core-world-ext.mjs'
import { loadCaller, rootContext } from './traced-receiver.mjs'
import { NOTICE_WORLD } from './notice-fixture.mjs'

export { prepare, ready }
const F = NOTICE_WORLD
const SYSTEM_PROMPT = 'system-prompt'
const SESSION_STORE = 'dsh-session-store'

/** Every notice view of one message: the legacy notice source, or each rendered member of a composite. */
function noticeViews(message) {
  const { id, source, content } = message
  const view = (pluginId, blocks) => ({ id, pluginId, text: blocks.map((p) => p.text).join('') })
  if (source?.kind === F.noticeKind) return [view(source.pluginId, content)]
  return decodeWakeSource(message).filter((item) => item.blocks).map((item) => view(item.source, content.slice(...item.blocks)))
}

/** A historical plugin notice message (the pre-queue journal's `message`). */
export const noticeMessage = ({ id, pluginId, text }) => ({
  id, role: 'user', content: [{ type: 'text', text }], source: { kind: F.noticeKind, form: F.noticeForm, pluginId },
})

/** The error code of `call`, or null when it resolved. */
async function refusalOf(call) {
  try { await call(); return null } catch (error) { return error?.code ?? String(error?.message ?? error) }
}

export function ops(input) {
  const { ctx, model, world } = input
  const base = coreOps(input)
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const journalFile = () => path.join(ctx.get('profileContext').home, F.journal)
  // One live, manifest-backed Cordis row per producer id, kept for the process.
  const callers = new Map()
  async function caller(name) {
    if (!callers.has(name)) callers.set(name, rootContext(ctx).then((root) => loadCaller(root, name)))
    return (await callers.get(name)).instance
  }
  async function appendJournal(row) {
    const file = await open(journalFile(), 'a', F.fileMode)
    try { await file.writeFile(JSON.stringify(row) + '\n'); await file.sync() } finally { await file.close() }
  }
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
    /**
     * A pre-queue journal row with its message (`state` pending unless given), and at `cut` its copy parked in the
     * inbox or admitted to the log; the parent SIGKILLs the process after this to model a crash at that cut.
     */
    async seedJournalNotice({ sessionId, notice, id, cut = F.cut.journalOnly, state = F.state.pending }) {
      const agent = await world.agentOf(sessionId)
      const message = noticeMessage({ id, pluginId: notice.pluginId, text: notice.text })
      await appendJournal({ ...notice, message, state })
      if (cut === F.cut.parked) agent.inbox.append(F.inbox, message)
      if (cut === F.cut.admitted) agent.session.append(F.event.message, message, { surfaceOp: 'append' })
      await ctx.sessions.flush(agent.session)
      return true
    },
    /**
     * Mail traces in the manager's log as an earlier version left them: an admitted mail notice and the
     * `plugin:fishball/mail-exposure` mark (an ignorable plugin record).
     */
    async seedMailHistory({ sessionId, id, text }) {
      const agent = await world.agentOf(sessionId)
      agent.session.append(F.event.message, noticeMessage({ id, pluginId: F.mail.pluginId, text }), { surfaceOp: 'append' })
      const { appendPluginRecord } = await importRuntime(SESSION_STORE)
      appendPluginRecord(agent.session, F.mail.exposure, {})
      await ctx.sessions.flush(agent.session)
      const events = await world.logEvents(sessionId)
      return { notice: events.some((e) => e.type === F.event.message && e.data.id === id), mark: events.some((e) => e.type === F.mail.exposure) }
    },
    /** Every system-prompt section name DSH admitted to the session log, with its text when active. */
    async promptSections({ sessionId }) {
      const events = await world.logEvents(sessionId)
      // DSH logs each admission as system/message {turn, step, message}; the message's source names its sections.
      return events.map((e) => e.data?.message).filter((message) => message?.source?.kind === SYSTEM_PROMPT).flatMap((message) => message.source.sections.map((section) => ({
        name: section.name, text: section.contentIndex === undefined ? '' : message.content[section.contentIndex]?.text ?? '',
      })))
    },
    /** The removed mail members fishballInstance.manager still exposes (none expected). */
    removedManagerMembers: () => F.mail.members.filter((name) => instance()?.manager?.[name] !== undefined),
    /** One fact from a loader-backed board row through manager.enqueueWake. */
    async boardFact({ key, wake, summary }) {
      await (await caller(F.board)).manager.enqueueWake({ source: F.board, key, wake, summary })
      return true
    },
    /** The refusal code of each submission the retired mail producer tries (null: accepted). */
    async mailSubmissions({ key, text }) {
      const { manager } = await caller(F.mail.pluginId)
      const result = {}
      for (const wake of [true, false]) {
        result['enqueueWake:' + wake] = await refusalOf(() => manager.enqueueWake({ source: F.mail.pluginId, key: key + ':enqueue:' + wake, wake, summary: text }))
        result['notify:' + wake] = await refusalOf(() => manager.notify({ pluginId: F.mail.pluginId, dedupeKey: F.mail.pluginId + ':' + key + ':notify:' + wake, text, wake }))
      }
      return result
    },
    /**
     * Waits for recovery through the board's capability (boardQueue.open() resolves only after core's start-up
     * recovery), without ensureSession; answers the live session ids at that point.
     */
    async recoveredSessions() {
      await (await caller(F.board)).boardQueue.open()
      return ctx.agents.list().map((agent) => agent.session.id)
    },
  }
}
