/**
 * P2 owner-source exclusion test: only source.kind fishball-project-message is a project message.
 * ownerInputBlocks and direct-reply exclusion are covered over a booted core world in
 * p2-direct-reply-exclusion.test.mjs.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

const loadManager = (file) => importBound(resolve(import.meta.dirname, '../../src/manager', file))
const { isProjectMessageSource } = await loadManager('owner-source.js')

test('P2-owner source: isProjectMessageSource is true only for source.kind fishball-project-message', () => {
  assert.equal(isProjectMessageSource({ source: { kind: 'fishball-project-message', projectId: 'proj-A', fromSessionId: 'session-main' } }), true)
  assert.equal(isProjectMessageSource({ source: { kind: 'fishball-project-message' } }), true)
  assert.equal(isProjectMessageSource({ source: { kind: 'fishball-project-message', extra: 'x' } }), true)
  for (const bad of [
    { source: { kind: 'user' } }, { source: { kind: 'fishball-wake' } }, { source: { kind: 'fishball-project-brief', projectId: 'proj-A' } },
    { source: { kind: 'fishball-event' } }, { source: { kind: 'schedule' } }, { source: { kind: 'fishball-notice' } },
    { source: { kind: 42 } }, { source: {} }, { source: null }, { source: undefined }, {}, { message: { source: { kind: 'fishball-project-message' } } },
    null, undefined, 'fishball-project-message', 42, true, [],
  ]) {
    assert.equal(isProjectMessageSource(bad), false, 'not a project message source: ' + JSON.stringify(bad))
  }
})
