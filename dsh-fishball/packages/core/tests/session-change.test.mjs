/**
 * `fishballInstance.manager.onSessionChange(listener)` (R1 of the restart board refusal, 2026-12-22), in process over the
 * manager service with a session port whose id the case changes (./manager/role-setup-service.mjs). Written from the
 * requirement only: the listener gets `(sessionId | undefined)` once after each change of what `manager.sessionId()`
 * answers, which is then the new value already; the answer unsubscribes; a non-function is a TypeError and registers
 * nothing; the registration ends with the calling plugin; a closed service refuses. As with onTurnEnd, a change already
 * being told may still reach a listener withdrawn meanwhile; no later one does (the lead's decision).
 * Over the real manager session, with a throwing listener: CLR-ST-06 (./manager/clear-session.mjs). With the real board:
 * restart-board-frame-system.test.mjs.
 *
 * Techniques: state transitions (id absent / known / replaced; subscribed / withdrawn / unloaded / closed), EP (listener kinds).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { roleServiceWorld, sessionPort } from './manager/role-setup-service.mjs'

const SC = Object.freeze({
  member: 'onSessionChange', plugin: 'fishball-taskboard', other: 'fbtest-sesschg-other',
  id: Object.freeze({ a: 'session-fishball-fbtest-sesschg-a', b: 'session-fishball-fbtest-sesschg-b' }),
  /** The refusal code once core has closed (contracts/index.d.ts onSessionChange). */
  closed: 'closed',
})
const { a: A, b: B } = SC.id
/** In-process cases settle in milliseconds; a bound keeps a hang from holding the file. */
const OPTIONS = Object.freeze({ timeout: 30_000 })

/** A service whose main id is `id` (changed by `port.set`), and the loaded rows of two plugins. */
async function world(t, id) {
  const port = sessionPort(id)
  const w = await roleServiceWorld(t, { port })
  const [plugin, other] = [await w.host.load(SC.plugin), await w.host.load(SC.other)]
  assert.equal(typeof plugin.instance.manager[SC.member], 'function', 'manager.' + SC.member)
  return { port, service: w.service, plugin, other, manager: plugin.instance.manager }
}
/** A listener keeping what each call gave it and what `manager.sessionId()` answered at that moment. */
function recorder(manager) {
  const calls = []
  return { calls, listener: (...args) => { calls.push({ args, answered: manager.sessionId() }) } }
}
const told = (...ids) => ids.map((id) => ({ args: [id], answered: id }))

const TRANSITIONS = Object.freeze([
  ['main attached', undefined, [A]],
  ['main replaced by a clear', A, [undefined, B]],
])
for (const [label, start, steps] of TRANSITIONS) {
  caseTest('SESSCHG-ST-01', label, 'the listener hears nothing at registration, then each new value once, which sessionId() already answers; nothing after its unsubscribe, while another listener goes on', OPTIONS, async (t) => {
    const { port, manager } = await world(t, start)
    const [seen, kept] = [recorder(manager), recorder(manager)]
    const off = manager.onSessionChange(seen.listener)
    manager.onSessionChange(kept.listener)
    assert.deepEqual(seen.calls, [], 'a registration is not a change')
    for (const [at, id] of steps.entries()) {
      port.set(id)
      assert.deepEqual(seen.calls, told(...steps.slice(0, at + 1)), 'after change ' + (at + 1))
    }
    off()
    port.set(undefined)
    assert.deepEqual(seen.calls, told(...steps), 'nothing after the unsubscribe')
    assert.deepEqual(kept.calls, told(...steps, undefined), 'the other listener is still told')
  })
}

caseTest('SESSCHG-EP-01', 'non-function listeners', 'undefined, null, a string, a number, an object → TypeError, nothing registered: a later change is told to the one valid listener only and raises nothing', OPTIONS, async (t) => {
  const { port, manager } = await world(t)
  for (const listener of [undefined, null, SC.member, 42, { call() {} }]) assert.throws(() => manager.onSessionChange(listener), TypeError, 'listener ' + JSON.stringify(listener))
  const seen = recorder(manager)
  manager.onSessionChange(seen.listener)
  assert.doesNotThrow(() => port.set(A))
  assert.deepEqual(seen.calls, told(A))
})

caseTest('SESSCHG-ST-02', 'plugin unloaded', 'unloading the calling plugin ends its registrations only: another plugin goes on hearing, also through the very same function', OPTIONS, async (t) => {
  const { port, plugin, other, manager } = await world(t)
  const [own, shared] = [recorder(manager), recorder(other.instance.manager)]
  manager.onSessionChange(own.listener)
  for (const row of [plugin, other]) row.instance.manager.onSessionChange(shared.listener)
  await plugin.unload()
  port.set(A)
  assert.deepEqual(own.calls, [], 'the unloaded plugin')
  assert.deepEqual(shared.calls, told(A), 'the other plugin')
})

caseTest('SESSCHG-ST-03', 'service closed', 'after the service is closed a new registration is refused `closed` and is never told', OPTIONS, async (t) => {
  const { port, service, manager } = await world(t)
  await service.close()
  const seen = recorder(manager)
  assert.throws(() => manager.onSessionChange(seen.listener), { code: SC.closed })
  port.set(A)
  assert.deepEqual(seen.calls, [])
})
