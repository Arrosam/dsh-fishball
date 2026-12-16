import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { cleanups, openHost, tempRoot } from 'fishball-test-helpers/dsh-host'
import { journalImports } from '../src/wake-queue/notices.js'
import { PLUGIN_NOTICE_SOURCE } from '../src/manager/notice-source.js'

const { legacyEvidence } = await importBound(resolve(import.meta.dirname, '../src/main/index.js'))
// DSH 0.3 separates session data and the session store from the base session package.
const plugins = ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-agent', 'dsh-system-prompt', 'dsh-tools', 'dsh-llm', 'dsh-agent-loop']
  .map((name) => ({ name }))
const pluginId = 'example-plugin'
const notice = (id, owner = pluginId) => ({ id, role: 'user', content: [{ type: 'text', text: id }],
  source: { ...PLUGIN_NOTICE_SOURCE, pluginId: owner } })

// Use the installed loop's actual command facade and session log, without starting a model turn.
async function history(t, ids) {
  const scope = cleanups(t)
  const host = await openHost(tempRoot(scope), { plugins })
  scope.defer(host.close)
  const { inbox, session } = await host.ctx.agentLoop.create('reconciliation')
  const legacy = ids.map((notificationId) => ({ notificationId, pluginId, state: 'pending', wake: true, message: notice(notificationId) }))
  function read() {
    const events = session.snapshotEvents()
    const live = legacyEvidence(legacy, [...inbox.nextTurn, ...inbox.nextStep], events)
    assert.deepEqual(legacyEvidence(legacy, undefined, events), live, 'cold recovery agrees with native open')
    return live
  }
  return { inbox, session, legacy, read }
}

test('DSH claim of next-step and next-turn: a crash before admission leaves both pending notices importable', async (t) => {
  const { inbox, legacy, read } = await history(t, ['turn', 'step', 'canceled', 'parked'])
  inbox.append('next-turn', notice('turn'))
  inbox.append('next-turn', notice('canceled'))
  inbox.append('next-turn', notice('parked'))
  inbox.append('next-step', notice('step'))
  inbox.remove('canceled')
  inbox.claim('next-turn', 1)
  const evidence = read()
  assert.deepEqual(evidence.removed, new Set(['canceled']))
  assert.deepEqual(evidence.interrupted, new Set(['step', 'turn']))
  assert.deepEqual(evidence.parked, new Set(['parked']))
  const imports = journalImports(legacy, { evidence, isMail: () => false, pending: 'pending', accepted: 'accepted' })
  assert.deepEqual(imports.map((entry) => entry.notificationId), ['turn', 'step', 'parked'])
})

test('DSH admission supersedes a claim even when another claimed message is still unadmitted', async (t) => {
  const { inbox, session, read } = await history(t, ['first', 'second'])
  for (const id of ['first', 'second']) inbox.append('next-step', notice(id))
  const [first] = inbox.claim('next-step', 1)
  session.append('user/message', first, { surfaceOp: 'append' })
  const evidence = read()
  assert.deepEqual(evidence.admitted, new Set(['first']))
  assert.deepEqual(evidence.interrupted, new Set(['second']))
  assert.equal(evidence.removed.size, 0)
})

test('DSH replacement and re-insertion supersede cancellation; a foreign removal is not a dismissal', async (t) => {
  const { inbox, read } = await history(t, ['again', 'replacement', 'foreign'])
  inbox.append('next-turn', notice('foreign', 'another-plugin'))
  inbox.remove('foreign')
  inbox.append('next-turn', notice('replacement'))
  inbox.replace('replacement', notice('replacement'))
  inbox.append('next-step', notice('again'))
  inbox.remove('again')
  inbox.append('next-step', notice('again'))
  inbox.claim('next-step', 1)
  const evidence = read()
  assert.deepEqual(evidence.parked, new Set(['replacement']))
  assert.deepEqual(evidence.interrupted, new Set(['again']))
  assert.equal(evidence.removed.size, 0)
})
