import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createShadow } from '../src/shadow.js'
import { openShadowStore } from '../src/store.js'
import { INSTANT, MAIL, PRIMARY, ZONE } from './fixtures.mjs'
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

test('a startup failure after registration withdraws the settings route and wake policy and releases the store lease', { timeout: 5_000 }, async (t) => {
  const policy = { registered: 0, withdrawn: 0 }
  const opened = []
  const released = Promise.withResolvers()
  const row = hostedRow(t, {
    config: CONFIG,
    manager: {
      registerSetup() { throw new Error('Synthetic setup registration failure') },
      registerMailWakePolicy() { policy.registered++; return () => { policy.withdrawn++ } },
    },
    ports: {
      setTimeout: () => ({ unref() {} }),
      clearTimeout() {},
      createImap: quietImap,
      async openShadowStore(...args) {
        opened.push(args)
        const store = await openShadowStore(...args)
        return { ...store, async close() { try { await store.close() } finally { released.resolve() } } }
      },
    },
  })
  await row.apply()
  await row.readyAll()
  await released.promise
  await setImmediate()
  const { counts } = row.http
  assert.ok(counts.registered > 0 && policy.registered === 1, 'startup reached the registrations before failing')
  assert.equal(counts.withdrawn, counts.registered, 'failed startup withdraws its settings route')
  assert.equal(row.http.route, undefined, 'owner settings are no longer served')
  assert.equal(policy.withdrawn, policy.registered, 'failed startup drops its manager wake policy')
  const again = await openShadowStore(...opened[0])
  await again.close()
})
