import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { applyWith } from '../index.js'
import { createShadow } from '../src/shadow.js'
import { INSTANT, MAIL, VERDICT, ZONE } from './fixtures.mjs'

const FIRST = 1
const OLD_FRONTIER = 0
const MAX_STEPS = 10
const SUBJECT = 'Fixture positive classification, never delivered'
const CONFIG = {
  mode: 'shadow', host: 'fixture.example.test', user: MAIL.sender, credentialRef: 'FIXTURE_CREDENTIAL',
  timeZone: ZONE.utc, route: { provider: 'fixture-provider', model: 'fixture-model' },
}

test('hosted shadow starts on ready, records would-wake without manager delivery, and stops on unload', { timeout: 5_000 }, async (t) => {
  const home = await mkdtemp('/tmp/mail-triage-plugin-')
  const disposers = []
  t.after(async () => {
    try { for (const dispose of disposers.reverse()) await dispose() }
    finally { await rm(home, { recursive: true, force: true }) }
  })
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
  const manager = {
    apiVersion: 2,
    registerSetup: () => () => {},
    sessionId: () => 'fixture-manager',
    notify: async (message) => { notices.push(message); return { ok: true } },
  }
  const services = {
    fishballInstance: { apiVersion: 2, manager },
    nativeRuntime: { hostId: 'fixture-host', instanceId: 'fixture-child' },
    profileContext: { home },
    credentials: { resolve: async () => ({ value: 'synthetic-only' }) },
    appReady: { onReady(callback) { ready.add(callback); return () => ready.delete(callback) } },
  }
  const ctx = {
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
      async headers() { return [{ uid: FIRST, sender: MAIL.sender, subject: SUBJECT, receivedAt: time }] },
      async body() { return { text: MAIL.body, truncated: false } },
      async close() { closed = true },
    }),
    createModel: () => ({ available: async () => true, classify: async () => VERDICT.important }),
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
  uidNext = FIRST + 1
  for (let step = 0; step < MAX_STEPS && !latest.batches.length; step++) await nextTimer()
  assert.deepEqual(latest.batches.map(({ kind, entries }) => [kind, entries.map((e) => e.subject)]), [['important', [SUBJECT]]])
  assert.deepEqual(notices, [], 'even important mail only creates a local would-wake')
  assert.deepEqual(logs, [], 'no lifecycle errors')
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  assert.ok(closed, 'unload closes the mailbox port')
  assert.equal(timers.size, 0, 'unload cancels polling')
})
