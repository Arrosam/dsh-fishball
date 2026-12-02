/**
 * R4 (the user, 2026-11-30: managed sessions' requests and reports reach the user only in Fishball's own
 * words): fishball-page registers a Conversation Definition on `ctx.uiConversation.events` (target
 * 'chat') that claims, exclusively, every 'user/message' event whose data.source.kind is 'fishball-event',
 * or whose source is a Fishball notice from heartbeat, taskboard or the pending-requests reminder,
 * and builds no view node (buildViewNode always null), so DSH draws no row for them. Other sources (the
 * user, other plugins' notices, schedule reminders, question-card answers) are not claimed. Disposed with
 * the page.
 *
 * Level: component. fishball-page's real client runs unread in ../support/nav-page.mjs, which records
 * every registered Definition; the rows drive the registered Definition's public contract (dsh-client-
 * ui-conversation contract/conversation.d.ts: `match[eventType](event) → {id, role, exclusive?} | null`,
 * `start`, `buildViewNode`). No harness here runs DSH's real conversation engine (its dispatch is not
 * exported apart from the chat view), so the engine's own handling of `exclusive` is DSH's.
 *
 * Techniques: EP HIDE-EP-01 (source partitions, claimed), EP HIDE-EP-02 (not claimed), DT HIDE-DT-01
 * (source kind × pluginId), EP HIDE-EP-03 (other event types), ST HIDE-ST-01 (registered → disposed),
 * EP HIDE-EP-04 (no view node).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { navPage } from '../support/nav-page.mjs'

const H = Object.freeze({
  target: 'chat',
  event: 'user/message',
  eventKind: 'fishball-event',
  notice: 'fishball-notice',
  reminder: 'fishball-core-pending-requests',
  internalWakes: Object.freeze(['fishball-heartbeat', 'fishball-taskboard']),
  otherPlugin: 'fishball-core',
  /** Other DSH user/message sources (the user's own words, a question-card answer is one too; a schedule). */
  shown: Object.freeze([{ kind: 'user' }, { kind: 'schedule' }, { kind: 'time-context' }, { kind: 'runtime-context' }]),
  otherEvents: Object.freeze(['assistant/message', 'tool/call', 'tool/result', 'turn/start', 'turn/end']),
  messageId: 'fbtest-message-1',
  answerText: 'Answered: Q → yes\n\nFishball question card answer: {"cardId":"question-1","answers":[]}',
})
const show = (v) => JSON.stringify(v)
const eventOf = (source, { type = H.event, id = H.messageId, text = 'fbtest' } = {}) => ({
  type, seq: 7, time: 0, data: { id, role: 'user', source, content: [{ type: 'text', text }] },
})

/** The live Definitions registered on the chat target that know user/message, with their entries. */
function chatDefinitions(page) {
  return page.log.conversationDefinitions.filter((e) => !e.disposed && e.target === H.target && typeof e.definition?.match?.[H.event] === 'function')
}
/** What every live chat Definition answers for `event`: the claims (non-null matches). */
function claimsOf(page, event) {
  return chatDefinitions(page).map((e) => ({ kind: e.kind, result: e.definition.match[event.type]?.(event) ?? null })).filter((c) => c.result)
}
/** The one Definition that claims `event` exclusively, asserting there is exactly one and no other claim. */
function exclusiveClaim(page, event) {
  const claims = claimsOf(page, event)
  const exclusive = claims.filter((c) => c.result.exclusive === true)
  assert.equal(exclusive.length, 1, 'exclusive claims: ' + show(claims))
  assert.equal(claims.length, 1, 'another chat Definition also matches: ' + show(claims))
  return { claim: exclusive[0], entry: chatDefinitions(page).find((e) => e.kind === exclusive[0].kind) }
}

const CLAIMED = Object.freeze([
  ['a connector event batch', { kind: H.eventKind }],
  ['a connector event batch with its records', { kind: H.eventKind, events: [{ key: 'k', eventId: 'e-1', type: 'permission', targetId: 't-a' }] }],
  ['the pending-requests reminder', { kind: H.notice, form: 'plugin', pluginId: H.reminder }],
  ['the pending-requests reminder, minimal source', { kind: H.notice, pluginId: H.reminder }],
  ...H.internalWakes.map((pluginId) => [pluginId, { kind: H.notice, form: 'plugin', pluginId }]),
])

export function registerHiddenInputCases() {
  for (const [label, source] of CLAIMED) {
    caseTest('HIDE-EP-01', label, `a user/message with source ${show(source)} is claimed exclusively by exactly one chat Definition: {id: data.id, role: start, exclusive: true}`, async (t) => {
      const page = await navPage(t)
      const { claim } = exclusiveClaim(page, eventOf(source))
      // The page runs in its own realm: compare plain copies.
      assert.deepEqual(JSON.parse(show(claim.result)), { id: H.messageId, role: 'start', exclusive: true })
    })
  }
  for (const [label, source] of CLAIMED) {
    caseTest('HIDE-EP-04', label, `the claiming Definition builds no view node for ${label}: buildViewNode is always null`, async (t) => {
      const page = await navPage(t)
      const { entry } = exclusiveClaim(page, eventOf(source))
      const def = entry.definition
      assert.equal(typeof def.buildViewNode, 'function')
      const state = typeof def.start === 'function' ? def.start(eventOf(source)) : undefined
      assert.equal(def.buildViewNode(state), null)
      assert.equal(def.buildViewNode(undefined), null)
      assert.equal(def.buildViewNode({}), null)
    })
  }

  // HIDE-EP-02 / HIDE-DT-01: what is never claimed (source kind × pluginId).
  const NOT_CLAIMED = Object.freeze([
    ...H.shown.map((s) => ['source ' + s.kind, s]),
    ['an unrelated plugin notice', { kind: H.notice, form: 'plugin', pluginId: H.otherPlugin }],
    ['a fishball-notice with no pluginId', { kind: H.notice }],
    ['the reminder pluginId under another kind', { kind: 'user', pluginId: H.reminder }],
    ['no source', undefined],
    ['a null source', null],
  ])
  for (const [label, source] of NOT_CLAIMED) {
    caseTest('HIDE-DT-01', label, `a user/message with ${label} is not claimed exclusively by any chat Definition of the page`, async (t) => {
      const page = await navPage(t)
      const claims = claimsOf(page, eventOf(source))
      assert.deepEqual(claims.filter((c) => c.result.exclusive === true), [], show(claims))
    })
  }
  caseTest('HIDE-EP-02', 'question-card answer', 'the user\'s question-card answer (source user, text ending in the envelope) is not claimed', async (t) => {
    const page = await navPage(t)
    const claims = claimsOf(page, eventOf({ kind: 'user' }, { text: H.answerText }))
    assert.deepEqual(claims.filter((c) => c.result.exclusive === true), [], show(claims))
  })
  caseTest('HIDE-EP-03', 'other event types', `the hiding Definition claims only user/message: it has no matcher for ${H.otherEvents.join(', ')}`, async (t) => {
    const page = await navPage(t)
    const { entry } = exclusiveClaim(page, eventOf({ kind: H.eventKind }))
    assert.deepEqual([...Object.keys(entry.definition.match)], [H.event])
  })

  // HIDE-ST-01: registered with the page, gone with it.
  caseTest('HIDE-ST-01', 'disposed with the page', 'the hiding Definition is live while the page runs; after the page is disposed no live chat Definition claims a fishball-event message', async (t) => {
    const page = await navPage(t)
    const source = { kind: H.eventKind }
    exclusiveClaim(page, eventOf(source))
    await page.unmount()
    assert.deepEqual(claimsOf(page, eventOf(source)), [])
  })
  caseTest('HIDE-ST-01', 'replaced page', 'a replacement page scope leaves exactly one live hiding claim', async (t) => {
    const page = await navPage(t)
    await page.replace()
    exclusiveClaim(page, eventOf({ kind: H.eventKind }))
  })
}
