/**
 * P2 system exclusion tests over a booted fishball-core world:
 * - ownerInputBlocks never returns raw or composite project-message prose as owner words, even
 *   in a turn whose only admitted user input is a project message;
 * - direct-reply selection never marks a turn containing only raw/composite project-message
 *   input as an owner/reportable reply.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { WAKE_ORIGIN, wakeSource } from 'fishball-shared/wake-source'
import { bootCore, NATIVE_MANAGER, post } from '../support/core-world.mjs'
import { selectedReplies, step } from '../support/direct-reply-oracle.mjs'

const EXTENSION = path.join(import.meta.dirname, 'p2-direct-reply-ext.mjs')
const OPTIONS = { timeout: 120_000 }
const ROUTE = '/api/fishball/session'
const PROJECT_SOURCE = (id) => ({ kind: 'fishball-project-message', projectId: 'proj-A', fromSessionId: 'session-main', marker: id })
const text = (value) => ({ type: 'text', text: value })
const compositeSource = () => wakeSource([{
  seq: 1, origin: WAKE_ORIGIN.projectMessage, class: 'immediate', legacy: false,
  source: 'fishball-core', key: 'caller-p2', blocks: [0, 2],
}])

test('P2-system exclusion: raw and composite project-message inputs are not owner words and never select a direct reply; an owner control still does', OPTIONS, async (t) => {
  const h = await bootCore(undefined, { extension: EXTENSION, profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } } })
  t.after(() => h.stop())
  const opened = await post(h, ROUTE)
  assert.ok(opened.status >= 200 && opened.status < 300, opened.text)
  const sessionId = opened.json.sessionId
  assert.ok(sessionId)

  const projectMarker = 'P2_PROJECT_ONLY_' + crypto.randomUUID()
  const projectFinal = '**A project reply that must stay unpublished.**'
  await h.call('queue', { sessionId, scripts: [step(projectFinal)] })
  await h.call('p2SteerMessage', {
    sessionId, source: PROJECT_SOURCE(projectMarker), content: [text(projectMarker)],
  })
  await h.call('idle', { sessionId })
  let log = await h.call('logEvents', { sessionId })
  let seen = await h.call('p2TurnOfUserText', { sessionId, marker: projectMarker })
  assert.ok(seen?.turn !== null && seen?.turn !== undefined, 'the raw project message reached a turn')
  assert.equal(seen.source?.kind, 'fishball-project-message', 'the raw source was admitted exactly')
  assert.deepEqual(selectedReplies(log), [], 'a turn whose only input is a raw project message selects no direct reply')
  assert.deepEqual(await h.call('p2OwnerInputBlocks', { sessionId, turn: seen.turn }), [], 'raw project-message prose is not owner words')
  assert.ok(!log.some((event) => event.type === 'plugin:fishball/direct-reply' && event.data?.turn === seen.turn), 'no direct-reply marker for that turn')

  const compositeMarker = 'P2_COMPOSITE_PROJECT_' + crypto.randomUUID()
  const compositeFinal = '**A composite project reply that must stay unpublished.**'
  await h.call('queue', { sessionId, scripts: [step(compositeFinal)] })
  await h.call('p2SteerMessage', {
    sessionId, source: compositeSource(), content: [text('context block'), text(compositeMarker)],
  })
  await h.call('idle', { sessionId })
  log = await h.call('logEvents', { sessionId })
  seen = await h.call('p2TurnOfUserText', { sessionId, marker: compositeMarker })
  assert.ok(seen?.turn !== null && seen?.turn !== undefined, 'the composite project message reached a turn')
  assert.equal(seen.source?.kind, 'fishball-wake', 'the composite wake source was admitted')
  assert.deepEqual(selectedReplies(log), [], 'a turn whose only input is a composite project message selects no direct reply')
  assert.deepEqual(await h.call('p2OwnerInputBlocks', { sessionId, turn: seen.turn }), [], 'composite project-message prose is not owner words')
  assert.ok(!log.some((event) => event.type === 'plugin:fishball/direct-reply' && event.data?.turn === seen.turn), 'no direct-reply marker for the composite turn')

  // Control: a real owner turn selects its completed reply and blocks are its owner words.
  const ownerMarker = 'P2_OWNER_CONTROL_' + crypto.randomUUID()
  const ownerFinal = '**Owner control reply.**'
  await h.call('queue', { sessionId, scripts: [step(ownerFinal)] })
  await h.call('p2SteerMessage', { sessionId, source: { kind: 'user' }, content: [text(ownerMarker)] })
  await h.call('idle', { sessionId })
  log = await h.call('logEvents', { sessionId })
  seen = await h.call('p2TurnOfUserText', { sessionId, marker: ownerMarker })
  assert.ok(seen?.turn !== null && seen?.turn !== undefined, 'the owner input reached a turn')
  assert.deepEqual(await h.call('p2OwnerInputBlocks', { sessionId, turn: seen.turn }), [text(ownerMarker)], 'the owner control words are returned')
  assert.deepEqual(selectedReplies(log), [[ownerFinal]], 'only the owner control turn is selected as a direct reply; neither project turn qualifies')
})
