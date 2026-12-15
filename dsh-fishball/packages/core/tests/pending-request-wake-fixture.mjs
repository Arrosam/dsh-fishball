import { WAKE_SOURCE } from 'fishball-shared/wake-source'
import { createHash } from 'node:crypto'
import { APPROVAL_KIND, EVENT_TYPE, OFFER_ID, TOOL, formatOfferId } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { FAKE_DSH } from 'fishball-test-helpers/fake-connector'
import { multiWorld } from './wire/world.mjs'

export const FIX = Object.freeze({
  target: 'FBTEST managed DSH', sessionId: 'fbtest-pending-session', title: 'FBTEST managed session',
  approvalId: 'apr_' + 'a'.repeat(32), permission: 'FBTEST allow the build?', tool: 'bash',
  userText: 'FBTEST user asks for status',
  eventId: 'fbtest-reminder-mailbox-event', eventText: 'FBTEST connector update',
  finishedText: 'FBTEST managed turn finished',
  card: { id: 'branch', question: 'Which branch?' },
  plugins: { taskboard: 'fishball-taskboard', pending: 'fishball-core-pending-requests' },
  noticeKind: WAKE_SOURCE.kind, contextKinds: ['runtime-context', 'time-context', 'compact-checkpoint'],
  context: 'Fishball notice: the next item was recorded without waking you (no action is needed for it by itself):',
  taskboardNotices: ['FBTEST task-board approval', 'FBTEST task-board drop'],
  event: { message: 'user/message', end: 'turn/end' },
  waitMs: 10_000, quietMs: 1_000, pollMs: 50, timeout: 90_000,
  // Wake idle trigger (the owner, 2026-12-10: "不应该是回合结束 30s 后这种固定的机制…只要会话是 idle 状态就
  // 发出"): the reminder goes as soon as the manager agent is idle after the work turn, with no fixed wait.
  // It must come well inside the old 30 s gap (oldGapMs, kept only as the bound that proves the gap is
  // gone); a "no (more) reminder" wait of noReminderMs outlasts any idle edge on a booted DSH.
  oldGapMs: 30_000, noReminderMs: 5_000,
})

const open = multiWorld({ coreConfig: { ptc: false, wake: { quietWindowSeconds: 0, classes: { message: 'wake', [EVENT_TYPE.turnFinished]: 'wake' } } } })

export async function fixture(t, beforeApprovals = () => {}) {
  let approvalReads = 0
  const world = await open()
  t.after(() => world.stop())
  const { h } = world
  const session = { sessionId: FIX.sessionId, title: FIX.title, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: true }
  const approval = {
    approvalId: FIX.approvalId, offerId: formatOfferId(FIX.approvalId, OFFER_ID.firstRevision),
    kind: APPROVAL_KIND.approval, prompt: FIX.permission, title: FIX.permission, choices: [],
    at: Date.now(), toolName: FIX.tool, callId: null, reason: FIX.permission, quotes: [],
  }
  const remote = await world.fake({ name: FIX.target, onTool(name, args) {
    if (name === TOOL.sessionsList) return { sessions: [session] }
    if (name === TOOL.approvalsList && args.sessionId === FIX.sessionId) {
      const result = { approvals: [approval] }
      return Promise.resolve(beforeApprovals(++approvalReads)).then(() => result)
    }
  } })
  await world.connect(remote)
  const { id: sessionId } = await h.call('ensure')
  const manager = (op, args = {}) => h.call(op, { sessionId, ...args })
  return {
    h, remote, world, manager, sessionId,
    async after(action) {
      const initial = (await h.call('managerTurnJournal')).length
      await action()
      return async () => (await h.call('managerTurnJournal')).slice(initial)
    },
  }
}

export function mailboxEvent(type, payload, sourceSessionId = null) {
  return {
    type, eventId: FIX.eventId, mailboxGeneration: FAKE_DSH.generation,
    sequence: 1, at: Date.now(), sourceSessionId, correlationId: null, payload,
    payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
  }
}
