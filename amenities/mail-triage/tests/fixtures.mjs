import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { normalizeConfig } from '../src/config-values.js'
import { createShadow } from '../src/shadow.js'
import { openShadowStore } from '../src/store.js'

export const INSTANT = Object.freeze({ start: '2026-02-10T12:00:00.000Z' })
export const ZONE = Object.freeze({ utc: 'Etc/UTC', newYork: 'America/New_York' })
export const INTERVAL = Object.freeze({ standard: 30_000, custom: 65_000 })
export const SECOND_MS = 1_000
export const MAIL = Object.freeze({
  // The same account identity status.js derives from its command line.
  binding: Object.freeze({ host: 'fixture.example.test', port: 993, user: 'fixture@example.test', mailbox: 'INBOX' }),
  epoch: 101, replacementEpoch: 202,
  sender: 'fixture@example.test', body: 'SYNTHETIC_BODY_MUST_NOT_BE_RETAINED_2417',
})
export const VERDICT = Object.freeze({
  routine: '{"verdict":"ignore","reason":"routine"}',
  important: '{"verdict":"wake","reason":"important"}',
  match: '{"verdict":"wake","reason":"rule_match"}',
  both: '{"verdict":"wake","reason":"both"}',
  ambiguous: '{"verdict":"uncertain","reason":"ambiguous"}',
})
export const PRIMARY = Object.freeze({ provider: 'fixture-custom', model: 'shared-name' })
export const OTHER_PROVIDER = Object.freeze({ ...PRIMARY, provider: 'fixture-stock' })
export const OTHER_MODEL = Object.freeze({ ...PRIMARY, model: 'custom-second' })
export const OWNER_DEFAULTS = Object.freeze({ digestTime: '09:00', quietHours: Object.freeze({ enabled: false, from: '22:00', to: '07:00' }) })

/** A schema-complete saved owner-settings record (what a successful owner Save persists). */
export const ownerSettings = (changes) => ({ revision: 1, mode: 'shadow', route: null, excerptConsent: false, wakeConsent: false,
  pollIntervalSeconds: INTERVAL.standard / SECOND_MS, digestTime: OWNER_DEFAULTS.digestTime, timeZone: ZONE.utc,
  digestEnabled: true, quietHours: OWNER_DEFAULTS.quietHours, alwaysWakeSenders: [], ...changes })

export const temps = new TempDirsHelper()

export function gate() {
  const { promise: entered, resolve: enter } = Promise.withResolvers()
  const { promise: blocked, resolve: release } = Promise.withResolvers()
  return { entered, release, async hold() { enter(); await blocked } }
}

export function codedError(code, fields = {}) {
  return Object.assign(new Error('PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC'), { code, ...fields })
}

export async function world(t, { start = INSTANT.start, config: overrides, oldUids = [], wake } = {}) {
  const directory = temps.make('mail-triage-state-')
  let current
  let config = { mode: 'shadow', timeZone: ZONE.utc, route: { provider: 'fake', model: 'fake' }, ...overrides }
  let clock = Date.parse(start)
  const now = () => clock
  const calls = { snapshot: [], headers: [], body: [], available: [], classify: [] }
  const mailbox = { uidValidity: MAIL.epoch, uidNext: 1, entries: new Map(), onSnapshot: null, onHeaders: null }
  const classifier = { available: true, defaultReply: VERDICT.routine, answers: new Map(), onClassify: null }
  // Like IMAP UIDPLUS, a request for any epoch but the mailbox's current one is refused, never answered.
  const sameEpoch = (uidValidity) => { if (uidValidity !== mailbox.uidValidity) throw codedError('epoch-changed') }
  const mail = {
    async snapshot(signal) {
      calls.snapshot.push({ at: now(), signal })
      await mailbox.onSnapshot?.()
      return { uidValidity: mailbox.uidValidity, uidNext: mailbox.uidNext }
    },
    async headers({ from, to, uidValidity, signal }) {
      calls.headers.push({ from, to, signal, epoch: uidValidity })
      sameEpoch(uidValidity)
      const matching = [...mailbox.entries.values()].map(({ header }) => ({ ...header }))
        .filter(({ uid }) => from <= uid && uid <= to)
      return mailbox.onHeaders ? mailbox.onHeaders({ from, to, matching }) : matching
    },
    async body({ uid, uidValidity, signal }) {
      calls.body.push({ uid, epoch: uidValidity, signal })
      sameEpoch(uidValidity)
      return mailbox.entries.get(uid)?.body ?? null
    },
  }
  const model = {
    async available(signal) {
      calls.available.push({ at: now(), signal })
      return classifier.available
    },
    async classify({ mail, rules, signal }) {
      calls.classify.push({ at: now(), mail: structuredClone(mail), rules: structuredClone(rules), signal })
      await classifier.onClassify?.({ mail, rules, signal })
      const answer = classifier.answers.get(mail.subject) ?? classifier.defaultReply
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  function add(uid, { sender = MAIL.sender, subject = 'fixture mail ' + uid, receivedAt = now(), body = { text: MAIL.body, truncated: false }, answer } = {}) {
    mailbox.uidNext = Math.max(mailbox.uidNext, uid + 1)
    mailbox.entries.set(uid, { header: { uid, sender, subject, receivedAt }, body })
    if (answer !== undefined) classifier.answers.set(subject, answer)
    return subject
  }
  function replaceEpoch(uidValidity = MAIL.replacementEpoch) {
    mailbox.uidValidity = uidValidity
    mailbox.uidNext = 1
    mailbox.entries.clear()
  }
  async function close() {
    const instance = current
    current = undefined
    if (instance) {
      try { await instance.shadow.close() } finally { await instance.store.close() }
    }
  }
  async function open(changes) {
    assert.equal(current, undefined, 'close before reopening')
    config = { ...config, ...changes }
    const normalized = normalizeConfig(config)
    const store = await openShadowStore(directory, MAIL.binding)
    try { current = { store, shadow: createShadow({ config: normalized, store, mail, model, now, wake }) } }
    catch (error) { await store.close(); throw error }
  }
  t.after(async () => {
    try { await close() } finally { temps.remove(directory) }
  })
  for (const uid of oldUids) add(uid)
  await open()
  return {
    add, calls, classifier, mailbox, now, directory, close, replaceEpoch,
    get shadow() { return current.shadow },
    get store() { return current.store },
    rows: () => current.store.read((state) => state.rows),
    tick: () => current.shadow.tick(),
    async after(ms = INTERVAL.standard) { clock += ms; return current.shadow.tick() },
    async at(iso) {
      const next = Date.parse(iso)
      assert.ok(next >= clock, 'fixture clock only moves forward')
      clock = next
      return current.shadow.tick()
    },
    /** An owner Save as the runtime delivers it: the commit, then the watcher's settings notification. */
    async save(settings) {
      await current.store.change((draft) => { draft.ownerSettings = settings })
      await current.shadow.settingsChanged()
    },
    async reopen(changes) { await close(); await open(changes) },
    async storedFiles() {
      const paths = await readdir(directory, { recursive: true, withFileTypes: true })
      return Promise.all(paths.filter((p) => p.isFile()).map((p) => readFile(join(p.parentPath, p.name))))
    },
  }
}

export const LIVE = Object.freeze({ pollSeconds: 15, sendGapMs: 60_000, maxBytes: 8_192 })
export const WAKE_REPLY = Object.freeze({
  admitted: { status: 'queued', delivery: 'admitted' },
  pending: { status: 'queued', delivery: 'pending' },
  duplicateAdmitted: { status: 'duplicate', delivery: 'admitted' },
})

/** A world whose watcher hands wakes to a recording manager sink; `select` is an owner Save of route consent. */
export async function liveWorld(t, { start, timeZone = ZONE.utc, digestTime, initialMode } = {}) {
  let revision = 0
  const sent = []
  const sink = { reply: WAKE_REPLY.admitted }
  const w = await world(t, {
    start,
    config: { timeZone, pollIntervalSeconds: LIVE.pollSeconds },
    wake: { async submit({ dedupeKey, text }) {
      sent.push({ at: w.now(), dedupeKey, text })
      return sink.reply
    } },
  })
  async function select(mode, wakeConsent, changes) {
    await w.save(ownerSettings({ revision: ++revision, mode, route: PRIMARY, excerptConsent: true, wakeConsent,
      pollIntervalSeconds: LIVE.pollSeconds, timeZone, ...(digestTime && { digestTime }), ...changes }))
  }
  if (initialMode) await select(initialMode, true)
  await w.tick()
  return { w, sent, sink, select }
}

/** A wake carries these headers, never the body or the excluded ones, within the manager's byte cap. */
export function includesMail({ text }, yes, no = []) {
  for (const subject of yes) assert.ok(text.includes(subject), 'expected wake header: ' + subject)
  for (const value of [MAIL.body, ...no]) assert.ok(!text.includes(value), 'must not send: ' + value)
  assert.ok(Buffer.byteLength(text, 'utf8') <= LIVE.maxBytes)
}
