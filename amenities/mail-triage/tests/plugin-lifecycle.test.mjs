import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { settle, until } from 'fishball-test-helpers/wait'
import { source } from './support/source.mjs'
import { gate, INSTANT, MAIL, ownerSettings, PRIMARY, TIMEOUT, ZONE } from './fixtures.mjs'
import { CREDENTIAL, hostedRow } from './host.mjs'
const { createShadow } = await source('src/shadow.js')
const { openShadowStore } = await source('src/store.js')

const CASE = { timeout: 5_000 }
const FIRST = 1
const MAX_STEPS = 10
const SUBJECT = 'Fixture important mail'
const PLUGIN_ID = 'fishball-mail-triage'
const LOG = Object.freeze({ startFailed: 'Mail triage could not start.' })
/** How long a case watches for mailbox work that must not happen (or waits for work that must). */
const WATCH_MS = 500
/** Today's fixed reason text of an important hand-off entry. */
const IMPORTANT_REASON = 'Clearly important'
const CONFIG = Object.freeze({ host: MAIL.binding.host, user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL', timeZone: ZONE.utc })
const { timeZone: _unused, ...CONFIG_WITHOUT_ZONE } = CONFIG
const LEGACY_KEYS = Object.freeze({ mode: 'live', route: PRIMARY, disclosure: { ...PRIMARY, destination: 'https://triage.example.test' }, pollIntervalSeconds: 5 })

/**
 * A bound row whose mailbox (one important mail at FIRST, below `uidNext`) counts calls and announces new mail through the
 * transport's onChange (`announce()`); timers fire only via nextTimer().
 */
async function scriptedRow(t, { config = CONFIG, manager, saved } = {}) {
  const mailbox = { uidNext: FIRST, calls: 0, closed: false, onChange: null }
  const timers = new Map()
  let time = Date.parse(INSTANT.start)
  const counted = (call) => async (input) => { mailbox.calls++; return call(input) }
  const row = hostedRow(t, { config, manager, ports: {
    now: () => time,
    setTimeout(callback, delay) { const handle = { unref() {} }; timers.set(handle, { callback, delay }); return handle },
    clearTimeout(handle) { timers.delete(handle) },
    createImap({ onChange }) {
      mailbox.onChange = onChange
      return {
        snapshot: counted(async () => ({ uidNext: mailbox.uidNext, uidValidity: MAIL.epoch, push: true })),
        disconnect() {},
        headers: counted(async ({ from, to }) => from <= FIRST && FIRST <= to && FIRST < mailbox.uidNext
          ? [{ uid: FIRST, sender: MAIL.sender, subject: SUBJECT, receivedAt: time }] : []),
        body: counted(async () => ({ text: MAIL.body, truncated: false })),
        async close() { mailbox.closed = true },
      }
    },
  } })
  if (saved) {
    // The row's account store: <profile home>/<plugin id>, keyed by the bound account (MAIL.binding).
    const store = await openShadowStore(join(row.home, PLUGIN_ID), MAIL.binding)
    try { await store.change((draft) => { draft.ownerSettings = saved }) } finally { await store.close() }
  }
  const r = {
    row, mailbox, timers,
    modelCalls: () => row.sdk.calls.prepares.length + row.sdk.calls.streams.length,
    /** Whether the mailbox is touched within WATCH_MS. */
    touched: async () => Boolean(await until(() => mailbox.calls > 0, WATCH_MS)),
    /** The transport's EXISTS: new mail announced. */
    announce: () => mailbox.onChange?.(),
    /** Fire the loop's one timer at its due time. */
    async nextTimer() {
      await until(() => timers.size > 0, WATCH_MS) // the tick that schedules it may still be running
      assert.equal(timers.size, 1, 'plugin has one scheduled loop')
      const [[handle, { callback, delay }]] = timers
      timers.delete(handle)
      time += delay
      await callback()
    },
  }
  return r
}

// TS-06 / TT-01 / TS-10: these row configs load; nothing saved: OFF, the effective timeout, no credential in GET.
for (const [id, label, config, seconds] of [
  ['TS-06 TT-01 TT-03', 'a bound row without modelTimeoutSeconds', CONFIG, TIMEOUT.defaultSeconds],
  ['TT-01 TT-03', 'modelTimeoutSeconds ' + TIMEOUT.minSeconds, { ...CONFIG, modelTimeoutSeconds: TIMEOUT.minSeconds }, TIMEOUT.minSeconds],
  ['TT-01', 'modelTimeoutSeconds ' + TIMEOUT.maxSeconds, { ...CONFIG, modelTimeoutSeconds: TIMEOUT.maxSeconds }, TIMEOUT.maxSeconds],
  ['TS-10 PUSH', 'the legacy keys mode live, route, disclosure and pollIntervalSeconds', { ...CONFIG, ...LEGACY_KEYS }, TIMEOUT.defaultSeconds],
  ['TS-10', 'a bound row without a time zone', CONFIG_WITHOUT_ZONE, TIMEOUT.defaultSeconds],
]) {
  test(id + ' row config with ' + label + ' loads; nothing saved: OFF, timeout ' + seconds + ', mailbox and model untouched', CASE, async (t) => {
    const { row, modelCalls, touched } = await scriptedRow(t, { config })
    await row.start()
    const { body } = await row.http.request()
    assert.deepEqual([body.settings.enabled, body.settings.modelTimeoutSeconds, JSON.stringify(body).includes(CREDENTIAL)], [false, seconds, false])
    assert.deepEqual([await touched(), modelCalls(), row.logs], [false, 0, []])
  })
}

// TT-02 / TS-10: these row configs are refused at load.
for (const [id, label, changes, field] of [
  ...[TIMEOUT.minSeconds - 1, TIMEOUT.maxSeconds + 1, 5.5, '120', -1, null].map((seconds) =>
    ['TT-02', 'modelTimeoutSeconds ' + JSON.stringify(seconds), { modelTimeoutSeconds: seconds }, 'modelTimeoutSeconds']),
  ['TS-10', 'an invalid time zone', { timeZone: 'Not/AZone' }, 'timeZone'],
]) {
  test(id + ' row config with ' + label + ' is refused at load (invalid-config, field ' + field + ')', async (t) => {
    await assert.rejects(async () => hostedRow(t, { config: { ...CONFIG, ...changes } }).apply(), { code: 'invalid-config', field })
  })
}

// TS-15: saved ON, a bound row needs the core's hand-off API; without it the row does not start.
for (const [id, label, manager, starts] of [
  ['TS-15', 'a manager without enqueueWake', { enqueueWake: undefined }, false],
  ['TS-15', 'a manager without registerMailWakePolicy', { registerMailWakePolicy: undefined }, false],
  ['TS-15 control', 'a complete manager', {}, true],
]) {
  test(id + ' saved ON with ' + label + (starts ? ' reads the mailbox' : ': "' + LOG.startFailed + '" and the mailbox is never touched'), CASE, async (t) => {
    const { row, touched } = await scriptedRow(t, { manager, saved: ownerSettings() })
    await row.apply()
    await row.readyAll()
    assert.deepEqual([await touched(), row.logs.some(([text]) => text === LOG.startFailed)], [starts, !starts])
  })
}

test('TS-04 PUSH switched ON with a model and no consent field, mail announced by the transport is read at once (no timer fired) and reaches the manager once through its policy: sender, subject and reason at guarded ingress, never the body', CASE, async (t) => {
  const notices = []
  let policy
  const r = await scriptedRow(t, { manager: {
    registerMailWakePolicy(callback) { policy = callback; return () => { policy = undefined } },
    async enqueueWake(message) {
      const allowed = policy?.({ dedupeKey: message.key })
      notices.push({ message, allowed })
    },
  } })
  const { http, sdk } = r.row
  await r.row.start()
  assert.deepEqual([await r.touched(), r.modelCalls()], [false, 0], 'OFF until the owner switches it on')
  const { body: { settings: defaults } } = await http.request()
  const { body } = await http.request({ ...defaults, enabled: true, route: PRIMARY })
  assert.equal(body.ok, true, JSON.stringify(body))
  // The first tick has ended once it scheduled the loop's timer (the digest's); an announcement during it may join it.
  assert.ok(await until(() => r.mailbox.calls > 0 && r.timers.size > 0, WATCH_MS), 'switched ON, the row connects at once')
  r.mailbox.uidNext = FIRST + 1
  r.announce()
  assert.ok(await until(() => sdk.calls.streams.length > 0, WATCH_MS), 'the announced mail is read and classified with no timer fired')
  for (let step = 0; step < MAX_STEPS && !notices.length; step++) await r.nextTimer()
  assert.equal(notices.length, 1)
  const [{ message, allowed }] = notices
  assert.deepEqual([message.source, message.wake, allowed], [PLUGIN_ID, true, true], 'the live policy recognizes the queued head')
  assert.ok(message.key.startsWith(PLUGIN_ID + ':'))
  for (const shown of [SUBJECT, MAIL.sender, IMPORTANT_REASON]) assert.ok(message.summary.includes(shown))
  assert.ok(!JSON.stringify(message).includes(MAIL.body))
  assert.equal(policy({ dedupeKey: message.key, phase: 'admission' }), true)
  assert.equal(policy({ dedupeKey: message.key + '-not-head', phase: 'admission' }), false)
  assert.deepEqual(sdk.calls.streams.map(({ provider, model }) => ({ provider, model })), [PRIMARY])
  assert.deepEqual(r.row.logs, [], 'no lifecycle errors')
  await r.row.stop()
  assert.deepEqual([r.mailbox.closed, r.timers.size, policy, http.route], [true, 0, undefined, undefined], 'unload closes the mailbox, cancels the loop, drops the policy and the settings route')
})

/** A bound row with idle timers logging into one ordered `events`; `openGate` holds the store open, `setupThrows` fails startup. */
function recordedRow(t, { openGate, setupThrows = false } = {}) {
  const events = []
  const opened = []
  const registered = { policy: 0, setup: 0 }
  const watcherClosed = Promise.withResolvers()
  const leaseReleased = Promise.withResolvers()
  const row = hostedRow(t, {
    config: CONFIG,
    log: events,
    manager: {
      registerSetup() {
        registered.setup++
        if (setupThrows) throw new Error('Synthetic setup registration failure')
        return () => { events.push('setup withdrawn') }
      },
      registerMailWakePolicy() { registered.policy++; return () => { events.push('policy withdrawn') } },
    },
    ports: {
      setTimeout: () => ({ unref() {} }),
      clearTimeout() {},
      createImap: () => ({ snapshot: async () => ({ uidNext: FIRST, uidValidity: MAIL.epoch }), async close() { events.push('mailbox closed') } }),
      createShadow(input) {
        const shadow = createShadow(input)
        return { ...shadow, close() { events.push('watcher closed'); const closing = shadow.close(); watcherClosed.resolve(closing); return closing } }
      },
      async openShadowStore(...args) {
        opened.push(args)
        await openGate?.hold()
        const store = await openShadowStore(...args)
        return { ...store, async close() { events.push('lease closing'); try { await store.close() } finally { leaseReleased.resolve() } } }
      },
    },
  })
  return {
    row, events, registered, watcherClosed: watcherClosed.promise, leaseReleased: leaseReleased.promise,
    /** The same account store opened by this test: proof the row's lease is free (or 'store-busy'). */
    async reopen() { const store = await openShadowStore(...opened[0]); await store.close() },
  }
}

test('a startup failure withdraws its registrations, closes the mailbox, then releases the store lease', CASE, async (t) => {
  const r = recordedRow(t, { setupThrows: true })
  await r.row.apply()
  await r.row.readyAll()
  await r.leaseReleased
  await settle()
  const { counts } = r.row.http
  assert.ok(counts.registered > 0 && r.registered.policy === 1 && r.registered.setup === 1, 'startup reached the registrations before failing')
  assert.deepEqual([counts.withdrawn, r.row.http.route, r.events.includes('policy withdrawn'), r.events.includes('mailbox closed')], [counts.registered, undefined, true, true],
    'failed startup withdraws the settings route and the wake policy and closes the mailbox')
  const lease = r.events.indexOf('lease closing')
  assert.ok(r.events.lastIndexOf('policy withdrawn') < lease && r.events.lastIndexOf('route withdrawn') < lease, 'registrations are withdrawn before the lease is released: ' + r.events)
  await r.reopen()
})

test('stop closes the watcher at once but keeps the store lease until the route withdrawal settles', CASE, async (t) => {
  const r = recordedRow(t)
  await r.row.start()
  const settleWithdrawal = r.row.http.holdWithdrawals()
  const stopping = r.row.stop()
  await r.watcherClosed
  await settle()
  assert.deepEqual([r.events.includes('watcher closed'), r.events.some((event) => event.endsWith(' withdrawn')), r.events.includes('lease closing')], [true, true, false],
    'the watcher stops and registrations are withdrawn at once; the lease is held while a withdrawal is pending: ' + r.events)
  await assert.rejects(r.reopen(), { code: 'store-busy' })
  settleWithdrawal()
  await stopping
  assert.ok(r.events.includes('lease closing'))
  await r.reopen()
})

test('stop while the store is still opening registers nothing and then frees the lease', CASE, async (t) => {
  const openGate = gate()
  const r = recordedRow(t, { openGate })
  await r.row.apply()
  await r.row.readyAll()
  await openGate.entered
  const stopping = r.row.stop()
  openGate.release()
  await stopping
  assert.deepEqual([r.row.http.counts.registered, r.registered.policy, r.registered.setup, r.events.includes('lease closing')], [0, 0, 0, true], 'no route, wake policy or setup')
  await r.reopen()
})
