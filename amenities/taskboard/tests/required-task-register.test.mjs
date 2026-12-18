// Required task start, the board's registration (core contracts index.d.ts `fishballInstance.taskPort`; the user's
// requirement of 2026-12-16): once the service is bound, index.js calls instance.taskPort.register(service.taskPort) only
// when that function exists, exactly once per binding, and calls the returned withdraw function on unbind. A core without
// taskPort still binds. Core's real register does not exist yet, so the row's apply runs over a fake core and a fake
// Cordis context (an in-memory board already reset and migrated, so no profile home is read).
// Techniques: EP over the taskPort member (absent, without register, register not a function, a register), state
// transitions (bind -> unbind, bind -> row disposed, bind -> replaced by another core, unbound while attach is still
// opening the queue). Written by the implementing agent at the user's instruction.
import assert from 'node:assert/strict'
import test from 'node:test'
import { deferred, settle, untilOrFail } from 'fishball-test-helpers/wait'
import { CORE, QUEUE_PORTS, applyRow, fakeCore, fakeHost } from './row-host.mjs'

/** Test data and harness timing. */
const FAKE = Object.freeze({
  bindMs: 5_000,
  /** A well-formed task ID no task holds; the board's port refuses it as taskboard_attach does. */
  missingTask: 't_00000000-0000-4000-8000-0000000000ff',
  notFound: 'not-found',
})

/** A taskPort member recording each registration and each withdrawal. */
function portRecorder() {
  const rec = { ports: [], withdrawn: 0 }
  rec.member = { [CORE.taskPort]: { register: (port) => { rec.ports.push(port); return () => { rec.withdrawn += 1 } } } }
  return rec
}

const bound = (core, what) => untilOrFail(() => core.setups > 0, FAKE.bindMs, what)

test('TBREG-ST-01: a core with taskPort.register gets the board port once after the bind; the port is the live board\'s', async (t) => {
  const host = fakeHost()
  const rec = portRecorder()
  const core = fakeCore(rec.member)
  host.provide(core.instance)
  await applyRow(t, host)
  await bound(core, 'the board to bind')
  await settle()
  assert.equal(rec.ports.length, 1, 'registered exactly once')
  assert.equal(rec.withdrawn, 0)
  const [port] = rec.ports
  assert.equal(typeof port.check, 'function')
  assert.equal(typeof port.attach, 'function')
  assert.equal((await port.check({ taskId: FAKE.missingTask }))?.code, FAKE.notFound)
  assert.deepEqual(host.warnings, [])
})

for (const [label, member] of [
  ['no taskPort member', {}],
  ['taskPort without register', { [CORE.taskPort]: {} }],
  ['taskPort.register not a function', { [CORE.taskPort]: { register: true } }],
  ['taskPort null', { [CORE.taskPort]: null }],
]) {
  test('TBREG-EP: a core with ' + label + ' still binds and nothing is registered', async (t) => {
    const host = fakeHost()
    const core = fakeCore(member)
    host.provide(core.instance)
    await applyRow(t, host)
    await bound(core, 'the board to bind')
    await settle()
    assert.equal(core.setups, 1)
    assert.deepEqual(host.warnings, [])
  })
}

test('TBREG-ST-02: unbinding (core gone) withdraws the port once and registers nothing more', async (t) => {
  const host = fakeHost()
  const rec = portRecorder()
  const core = fakeCore(rec.member)
  host.provide(core.instance)
  await applyRow(t, host)
  await bound(core, 'the board to bind')
  host.provide(undefined)
  await settle()
  assert.deepEqual([rec.ports.length, rec.withdrawn], [1, 1])
  host.disposeRow()
  assert.deepEqual([rec.ports.length, rec.withdrawn], [1, 1], 'the row\'s disposal withdraws nothing twice')
})

test('TBREG-ST-03: disposing the row withdraws the port once', async (t) => {
  const host = fakeHost()
  const rec = portRecorder()
  const core = fakeCore(rec.member)
  host.provide(core.instance)
  await applyRow(t, host)
  await bound(core, 'the board to bind')
  host.disposeRow()
  await settle()
  assert.deepEqual([rec.ports.length, rec.withdrawn], [1, 1])
})

test('TBREG-ST-04: a replacing core gets its own registration; the old one is withdrawn once', async (t) => {
  const host = fakeHost()
  const first = portRecorder()
  const second = portRecorder()
  const old = fakeCore(first.member)
  const next = fakeCore(second.member)
  host.provide(old.instance)
  await applyRow(t, host)
  await bound(old, 'the board to bind to the first core')
  host.provide(next.instance)
  await bound(next, 'the board to bind to the second core')
  await settle()
  assert.deepEqual([first.ports.length, first.withdrawn], [1, 1])
  assert.deepEqual([second.ports.length, second.withdrawn], [1, 0])
  assert.notEqual(second.ports[0], first.ports[0], 'each binding registers its own service\'s port')
})

test('TBREG-ST-05: a core gone before the service is bound (queue still opening) gets no registration', async (t) => {
  const host = fakeHost()
  const rec = portRecorder()
  const opening = deferred()
  const core = fakeCore(rec.member, { open: () => opening.promise })
  host.provide(core.instance)
  await applyRow(t, host)
  host.provide(undefined)
  opening.resolve(QUEUE_PORTS)
  await settle()
  assert.deepEqual([rec.ports.length, rec.withdrawn, core.setups], [0, 0, 0])
})
