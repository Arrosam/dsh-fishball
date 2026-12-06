import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { settle, until } from 'fishball-test-helpers/wait'
import { createShadow } from '../src/shadow.js'
import { openShadowStore } from '../src/store.js'
import { gate, INSTANT, MAIL, ownerSettings, PRIMARY, TIMEOUT, ZONE } from './fixtures.mjs'
import { hostedRow } from './host.mjs'

const CASE = { timeout: 5_000 }
const FIRST = 1
const SECOND = FIRST + 1
const MAX_STEPS = 10
const SUBJECT = 'Fixture important mail'
const PLUGIN_ID = 'fishball-mail-triage'
const LOG = Object.freeze({ startFailed: 'Mail triage could not start.' })
/** How long a case watches for mailbox work that must not happen (or waits for work that must). */
const WATCH_MS = 500
/** Today's fixed reason text of an important hand-off entry. */
const IMPORTANT_REASON = 'Clearly important'
const CONFIG = Object.freeze({ host: MAIL.binding.host, user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL', timeZone: ZONE.utc })
const CONFIG_WITHOUT_ZONE = Object.freeze(Object.fromEntries(Object.entries(CONFIG).filter(([key]) => key !== 'timeZone')))
const LEGACY_KEYS = Object.freeze({ mode: 'live', route: PRIMARY, disclosure: { ...PRIMARY, destination: 'https://triage.example.test' } })
const quietImap = () => ({
  async snapshot() { return { uidNext: FIRST, uidValidity: MAIL.epoch } },
  async headers() { return [] },
  async body() { return null },
  async close() {},
})

/** A bound row whose mailbox counts every IMAP call and whose timers never fire; `saved` is in its store before it starts. */
async function countedRow(t, { config = CONFIG, manager, saved } = {}) {
  const mailbox = { calls: 0 }
  const counted = (call) => async (...args) => { mailbox.calls++; return call(...args) }
  const imap = quietImap()
  const row = hostedRow(t, { config, manager, ports: {
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
    createImap: () => ({ ...imap, snapshot: counted(imap.snapshot), headers: counted(imap.headers), body: counted(imap.body) }),
  } })
  if (saved) {
    // The row's account store: <profile home>/<plugin id>, keyed by the bound account (MAIL.binding).
    const store = await openShadowStore(join(row.home, PLUGIN_ID), MAIL.binding)
    try { await store.change((draft) => { draft.ownerSettings = saved }) } finally { await store.close() }
  }
  return {
    row, mailbox,
    modelCalls: () => row.sdk.calls.prepares.length + row.sdk.calls.streams.length,
    /** Whether the mailbox is touched within WATCH_MS. */
    touched: async () => Boolean(await until(() => mailbox.calls > 0, WATCH_MS)),
  }
}

// TS-06 / TT-01 / TS-10: these row configs load; with nothing saved the row is OFF and GET shows the effective timeout.
for (const [id, label, config, seconds] of [
  ['TS-06 TT-01', 'a bound row without modelTimeoutSeconds', CONFIG, TIMEOUT.defaultSeconds],
  ['TT-01', 'modelTimeoutSeconds ' + TIMEOUT.minSeconds, { ...CONFIG, modelTimeoutSeconds: TIMEOUT.minSeconds }, TIMEOUT.minSeconds],
  ['TT-01', 'modelTimeoutSeconds ' + TIMEOUT.maxSeconds, { ...CONFIG, modelTimeoutSeconds: TIMEOUT.maxSeconds }, TIMEOUT.maxSeconds],
  ['TS-10', 'the legacy keys mode live, route and disclosure', { ...CONFIG, ...LEGACY_KEYS }, TIMEOUT.defaultSeconds],
  ['TS-10', 'a bound row without a time zone', CONFIG_WITHOUT_ZONE, TIMEOUT.defaultSeconds],
]) {
  test(id + ' row config with ' + label + ' loads; nothing saved: OFF, timeout ' + seconds + ', mailbox and model untouched', CASE, async (t) => {
    const { row, modelCalls, touched } = await countedRow(t, { config })
    await row.start()
    const { body } = await row.http.request()
    assert.deepEqual([body.settings.enabled, body.settings.modelTimeoutSeconds], [false, seconds])
    assert.deepEqual([await touched(), modelCalls()], [false, 0])
    assert.deepEqual(row.logs, [])
  })
}

// TT-02 / TS-10: these row configs are refused at load.
for (const [id, label, changes, field] of [
  ...[TIMEOUT.minSeconds - 1, TIMEOUT.maxSeconds + 1, 5.5, '120', -1, null].map((seconds) =>
    ['TT-02', 'modelTimeoutSeconds ' + JSON.stringify(seconds), { modelTimeoutSeconds: seconds }, 'modelTimeoutSeconds']),
  ['TS-10', 'an invalid time zone', { timeZone: 'Not/AZone' }, 'timeZone'],
]) {
  test(id + ' row config with ' + label + ' is refused at load (invalid-config, field ' + field + ')', async (t) => {
    const row = hostedRow(t, { config: { ...CONFIG, ...changes } })
    await assert.rejects(async () => row.apply(), { code: 'invalid-config', field })
  })
}

// TS-15: saved ON, a bound row needs the core's hand-off API; without it the row does not start.
for (const [id, label, manager, starts] of [
  ['TS-15', 'a manager without notify', { notify: undefined }, false],
  ['TS-15', 'a manager without registerMailWakePolicy', { registerMailWakePolicy: undefined }, false],
  ['TS-15 control', 'a complete manager', {}, true],
]) {
  test(id + ' saved ON with ' + label + (starts ? ' polls the mailbox' : ': "' + LOG.startFailed + '" and the mailbox is never touched'), CASE, async (t) => {
    const { row, touched } = await countedRow(t, { manager, saved: ownerSettings() })
    await row.apply()
    await row.readyAll()
    assert.equal(await touched(), starts)
    assert.equal(row.logs.some(([text]) => text === LOG.startFailed), !starts)
  })
}

test('TS-04 switched ON with a model and no consent field, important mail reaches the manager once through its policy: sender, subject and reason, never the body', CASE, async (t) => {
  const notices = []
  const polls = []
  const timers = new Map()
  let timerAdded = Promise.withResolvers()
  let time = Date.parse(INSTANT.start)
  let uidNext = FIRST
  let closed = false
  let policy
  const row = hostedRow(t, {
    config: CONFIG,
    manager: {
      registerMailWakePolicy(callback) { policy = callback; return () => { policy = undefined } },
      async notify(message) {
        const allowed = policy?.({ dedupeKey: message.dedupeKey })
        notices.push({ ...message, allowed })
        return allowed ? { status: 'queued', delivery: 'admitted' } : { status: 'held', delivery: 'pending' }
      },
    },
    ports: {
      now: () => time,
      setTimeout(callback, delay) {
        const handle = { unref() {} }
        timers.set(handle, { callback, delay })
        timerAdded.resolve()
        return handle
      },
      clearTimeout(handle) { timers.delete(handle) },
      createImap: () => ({
        async snapshot() { polls.push(time); return { uidNext, uidValidity: MAIL.epoch } },
        async headers({ from, to }) {
          return [[FIRST, SUBJECT]].filter(([uid]) => from <= uid && uid <= to && uid < uidNext)
            .map(([uid, subject]) => ({ uid, sender: MAIL.sender, subject, receivedAt: time }))
        },
        async body() { return { text: MAIL.body, truncated: false } },
        async close() { closed = true },
      }),
    },
  })
  const { http, sdk } = row
  const nextTimer = async () => {
    await timerAdded.promise
    assert.equal(timers.size, 1, 'plugin has one scheduled loop')
    const [[handle, { callback, delay }]] = timers
    timerAdded = Promise.withResolvers()
    timers.delete(handle)
    time += delay
    await callback()
    await timerAdded.promise
  }
  await row.start()
  assert.equal(await until(() => polls.length > 0, WATCH_MS), false, 'OFF until the owner switches it on')
  assert.deepEqual(sdk.calls.prepares, [])
  const { body: { settings: defaults } } = await http.request()
  timerAdded = Promise.withResolvers()
  const { body } = await http.request({ ...defaults, enabled: true, route: PRIMARY })
  assert.equal(body.ok, true, JSON.stringify(body))
  await timerAdded.promise
  uidNext = SECOND
  for (let step = 0; step < MAX_STEPS && !notices.length; step++) await nextTimer()
  assert.equal(notices.length, 1)
  const [{ dedupeKey, pluginId, text, wake, allowed }] = notices
  assert.deepEqual([pluginId, wake, allowed], [PLUGIN_ID, true, true], 'manager policy approves the actual durable outbox key at handoff')
  assert.ok(dedupeKey.startsWith(PLUGIN_ID + ':'))
  for (const shown of [SUBJECT, MAIL.sender, IMPORTANT_REASON]) assert.ok(text.includes(shown), shown)
  assert.ok(!text.includes(MAIL.body))
  assert.deepEqual(sdk.calls.streams.map(({ provider, model }) => ({ provider, model })), [PRIMARY])
  assert.deepEqual(row.logs, [], 'no lifecycle errors')
  await row.stop()
  assert.ok(closed, 'unload closes the mailbox port')
  assert.equal(timers.size, 0, 'unload cancels polling')
  assert.equal(policy, undefined, 'unload drops manager policy')
  assert.equal(http.route, undefined, 'unload unmounts owner settings')
})

/**
 * A bound row with idle timers whose ports report into one ordered `events` log. `openGate` holds the
 * store open; `setupThrows` fails startup at the last registration.
 */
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
      createImap: () => ({ ...quietImap(), async close() { events.push('mailbox closed') } }),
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
const withdrawals = (events) => events.filter((event) => event.endsWith(' withdrawn'))

test('a startup failure withdraws its registrations, closes the mailbox, then releases the store lease', { timeout: 5_000 }, async (t) => {
  const r = recordedRow(t, { setupThrows: true })
  await r.row.apply()
  await r.row.readyAll()
  await r.leaseReleased
  await settle()
  const { counts } = r.row.http
  assert.ok(counts.registered > 0 && r.registered.policy === 1 && r.registered.setup === 1, 'startup reached the registrations before failing')
  assert.equal(counts.withdrawn, counts.registered, 'failed startup withdraws its settings route')
  assert.equal(r.row.http.route, undefined, 'owner settings are no longer served')
  assert.ok(r.events.includes('policy withdrawn'), 'failed startup drops its manager wake policy')
  assert.ok(r.events.includes('mailbox closed'), 'failed startup closes the mailbox port')
  assert.ok(r.events.lastIndexOf('policy withdrawn') < r.events.indexOf('lease closing') &&
    r.events.lastIndexOf('route withdrawn') < r.events.indexOf('lease closing'), 'registrations are withdrawn before the lease is released: ' + r.events)
  await r.reopen()
})

test('stop closes the watcher at once but keeps the store lease until the route withdrawal settles', { timeout: 5_000 }, async (t) => {
  const r = recordedRow(t)
  await r.row.start()
  const settleWithdrawal = r.row.http.holdWithdrawals()
  const stopping = r.row.stop()
  await r.watcherClosed
  await settle()
  assert.ok(r.events.includes('watcher closed'), 'polling stops immediately')
  assert.ok(withdrawals(r.events).length > 0, 'registrations are being withdrawn')
  assert.ok(!r.events.includes('lease closing'), 'the store lease is held while a route withdrawal is pending: ' + r.events)
  await assert.rejects(r.reopen(), { code: 'store-busy' })
  settleWithdrawal()
  await stopping
  assert.ok(r.events.includes('lease closing'))
  await r.reopen()
})

test('stop while the store is still opening registers nothing and then frees the lease', { timeout: 5_000 }, async (t) => {
  const openGate = gate()
  const r = recordedRow(t, { openGate })
  await r.row.apply()
  await r.row.readyAll()
  await openGate.entered
  const stopping = r.row.stop()
  openGate.release()
  await stopping
  assert.deepEqual([r.row.http.counts.registered, r.registered.policy, r.registered.setup], [0, 0, 0], 'no route, wake policy or setup')
  assert.ok(r.events.includes('lease closing'))
  await r.reopen()
})
