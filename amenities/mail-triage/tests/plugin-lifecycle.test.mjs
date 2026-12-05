import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settle } from 'fishball-test-helpers/wait'
import { createShadow } from '../src/shadow.js'
import { openShadowStore } from '../src/store.js'
import { gate, INSTANT, MAIL, PRIMARY, ZONE } from './fixtures.mjs'
import { DENIED, hostedRow } from './host.mjs'

const FIRST = 1
const SECOND = FIRST + 1
const OLD_FRONTIER = 0
const MAX_STEPS = 10
const SHADOW_SUBJECT = 'Fixture important Shadow mail'
const LIVE_SUBJECT = 'Fixture important Live mail'
const PLUGIN_ID = 'fishball-mail-triage'
const CONFIG = Object.freeze({ host: MAIL.binding.host, user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL', timeZone: ZONE.utc })
const quietImap = () => ({
  async snapshot() { return { uidNext: FIRST, uidValidity: MAIL.epoch } },
  async headers() { return [] },
  async body() { return null },
  async close() {},
})

test('hosted settings authorize the exact model and only fresh Live mail reaches the manager through its policy', { timeout: 5_000 }, async (t) => {
  const notices = []
  const polls = []
  const timers = new Map()
  let timerAdded = Promise.withResolvers()
  let latest
  let attached = false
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
          return [[FIRST, SHADOW_SUBJECT], [SECOND, LIVE_SUBJECT]]
            .filter(([uid]) => from <= uid && uid <= to && uid < uidNext)
            .map(([uid, subject]) => ({ uid, sender: MAIL.sender, subject, receivedAt: time }))
        },
        async body() { return { text: MAIL.body, truncated: false } },
        async close() { closed = true },
      }),
      createShadow(input) {
        attached = true
        const shadow = createShadow(input)
        return { ...shadow, async tick() { latest = await shadow.tick(); return latest } }
      },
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
  await row.apply()
  assert.equal(attached, false)
  assert.deepEqual(polls, [])
  assert.ok(row.ready.size > 0, 'plugin listens for child readiness')
  await row.readyAll()
  await timerAdded.promise
  if (!latest) await nextTimer()
  assert.deepEqual(latest.cursor, { uidValidity: MAIL.epoch, uid: OLD_FRONTIER })
  const { body: { settings: defaults } } = await http.request()
  assert.equal(defaults.mode, 'shadow')
  assert.equal(defaults.route, null)
  const selection = { ...defaults, route: PRIMARY, excerptConsent: true }
  assert.equal((await http.request(selection, { browser: {} })).status, DENIED)
  assert.deepEqual((await http.request()).body.settings, defaults)
  async function save(payload) {
    timerAdded = Promise.withResolvers()
    const { body } = await http.request(payload)
    assert.equal(body.ok, true, JSON.stringify(body))
    await timerAdded.promise
    return body.settings
  }
  const shadow = await save(selection)
  assert.equal((await http.request({ ...shadow, mode: 'live' })).body.ok, false)
  uidNext = SECOND
  for (let step = 0; step < MAX_STEPS && !latest.batches.length; step++) await nextTimer()
  assert.deepEqual(latest.batches.map(({ kind, entries }) => [kind, entries.map((e) => e.subject)]), [['important', [SHADOW_SUBJECT]]])
  assert.deepEqual(notices, [], 'even important Shadow mail only creates a local would-wake')
  assert.equal(sdk.calls.streams.length, 1)
  await save({ ...shadow, mode: 'live', wakeConsent: true })
  uidNext = SECOND + 1
  for (let step = 0; step < MAX_STEPS && !notices.length; step++) await nextTimer()
  assert.equal(notices.length, 1)
  const [{ dedupeKey, pluginId, text, wake, allowed }] = notices
  assert.equal(pluginId, PLUGIN_ID)
  assert.equal(wake, true)
  assert.equal(allowed, true, 'manager policy approves the actual durable outbox key at handoff')
  assert.ok(dedupeKey.startsWith(PLUGIN_ID + ':'))
  assert.ok(text.includes(LIVE_SUBJECT))
  assert.ok(!text.includes(SHADOW_SUBJECT) && !text.includes(MAIL.body))
  assert.deepEqual(sdk.calls.streams.map(({ provider, model }) => ({ provider, model })), [PRIMARY, PRIMARY])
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
