import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { applyWith } from '../index.js'
import { createShadow } from '../src/shadow.js'
import { INSTANT, MAIL, ZONE } from './fixtures.mjs'
import { DENIED, fakeOwnerConnection } from './phase2-http.mjs'
import { fakeLlm, PRIMARY } from './phase2-llm.mjs'

const FIRST = 1
const OLD_FRONTIER = 0
const MAX_STEPS = 10
const SHADOW_SUBJECT = 'Fixture important Shadow mail'
const LIVE_SUBJECT = 'Fixture important Live mail'
const PLUGIN_ID = 'fishball-mail-triage'
const SECOND = FIRST + 1
const CONFIG = {
  host: 'fixture.example.test', user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL', timeZone: ZONE.utc,
}

test('hosted settings authorize the exact model and only fresh Live mail reaches the manager through its policy', { timeout: 5_000 }, async (t) => {
  const home = await mkdtemp('/tmp/mail-triage-plugin-')
  const disposers = []
  t.after(async () => {
    try { for (const dispose of disposers.reverse()) await dispose() }
    finally { await rm(home, { recursive: true, force: true }) }
  })
  const http = fakeOwnerConnection()
  const sdk = fakeLlm()
  const ready = new Set()
  const notices = []
  const polls = []
  const logs = []
  const timers = new Map()
  let timerAdded = Promise.withResolvers()
  let latest
  let attached = false
  let time = Date.parse(INSTANT.start)
  let uidNext = FIRST
  let closed = false
  let policy
  const manager = {
    apiVersion: 2,
    registerSetup: () => () => {},
    sessionId: () => 'fixture-manager',
    registerMailWakePolicy(callback) { policy = callback; return () => { policy = undefined } },
    async notify(message) {
      const allowed = policy?.({ dedupeKey: message.dedupeKey })
      notices.push({ ...message, allowed })
      return allowed ? { status: 'queued', delivery: 'admitted' } : { status: 'held', delivery: 'pending' }
    },
  }
  const services = {
    llm: sdk.llm,
    fishballInstance: { apiVersion: 2, manager },
    nativeRuntime: { hostId: 'fixture-host', instanceId: 'fixture-child' },
    profileContext: { home },
    credentials: { resolve: async () => ({ value: 'synthetic-only' }) },
    appReady: { onReady(callback) { ready.add(callback); return () => ready.delete(callback) } },
  }
  const ctx = {
    connection: http.connection,
    get: (name) => services[name],
    on() { return () => {} },
    effect(factory) { disposers.push(factory()) },
    logger: () => ({ info() {}, warn: (...args) => logs.push(args), error: (...args) => logs.push(args) }),
  }
  const deps = {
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
  }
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
  await applyWith(ctx, CONFIG, deps)
  assert.equal(attached, false)
  assert.deepEqual(polls, [])
  assert.ok(ready.size > 0, 'plugin listens for child readiness')
  for (const callback of [...ready]) await callback()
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
  assert.deepEqual(logs, [], 'no lifecycle errors')
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  assert.ok(closed, 'unload closes the mailbox port')
  assert.equal(timers.size, 0, 'unload cancels polling')
  assert.equal(policy, undefined, 'unload drops manager policy')
  assert.equal(http.route, undefined, 'unload unmounts owner settings')
})
