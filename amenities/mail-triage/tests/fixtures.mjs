import assert from 'node:assert/strict'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { source } from './support/source.mjs'
const { normalizeConfig } = await source('src/config-values.js')
const { createShadow } = await source('src/shadow.js')
const { openShadowStore, stateFilename } = await source('src/store.js')

export const INSTANT = Object.freeze({ start: '2026-02-10T12:00:00.000Z' })
export const ZONE = Object.freeze({ utc: 'Etc/UTC', newYork: 'America/New_York' })
/** Time steps of the scripted clock (there is no polling interval: mail is read as it arrives). */
export const INTERVAL = Object.freeze({ standard: 30_000, custom: 65_000 })
export const SECOND_MS = 1_000
export const MAIL = Object.freeze({
  // The same account identity status.js derives from its command line.
  binding: Object.freeze({ host: 'fixture.example.test', port: 993, user: 'fixture@example.test', mailbox: 'INBOX' }),
  epoch: 101, replacementEpoch: 202,
  sender: 'fixture@example.test', body: 'SYNTHETIC_BODY_MUST_NOT_BE_RETAINED_2417',
})
export const VERDICT = Object.freeze({ routine: '{"verdict":"ignore","reason":"routine"}', important: '{"verdict":"wake","reason":"important"}',
  match: '{"verdict":"wake","reason":"rule_match"}', both: '{"verdict":"wake","reason":"both"}', ambiguous: '{"verdict":"uncertain","reason":"ambiguous"}' })
export const PRIMARY = Object.freeze({ provider: 'fixture-custom', model: 'shared-name' })
export const OTHER_PROVIDER = Object.freeze({ ...PRIMARY, provider: 'fixture-stock' })
export const OTHER_MODEL = Object.freeze({ ...PRIMARY, model: 'custom-second' })
export const OWNER_DEFAULTS = Object.freeze({ digestTime: '09:00' })
/** modelTimeoutSeconds: whole seconds, default 120, allowed 5–25535 (the owner's override of the design's 600). */
export const TIMEOUT = Object.freeze({ defaultSeconds: 120, minSeconds: 5, maxSeconds: 25_535 })
/** The settings keys, exactly, of GET and POST (store v2). */
export const SETTINGS_KEYS = Object.freeze(['revision', 'enabled', 'route', 'modelTimeoutSeconds', 'digestTime', 'timeZone', 'digestEnabled'])

/** A saved v2 owner record, ON with the primary model, no modelTimeoutSeconds unless given; it still carries the retired
 *  pollIntervalSeconds, as records saved before push do (such a record must not be refused). */
export const ownerSettings = (changes) => ({ revision: 1, enabled: true, route: PRIMARY, pollIntervalSeconds: INTERVAL.standard / SECOND_MS,
  digestTime: OWNER_DEFAULTS.digestTime, timeZone: ZONE.utc,
  digestEnabled: true, ...changes })

export const temps = new TempDirsHelper()
/** The account store file of MAIL.binding in a state directory. */
export const storeFile = (directory) => join(directory, stateFilename(MAIL.binding))

export function gate() {
  const { promise: entered, resolve: enter } = Promise.withResolvers()
  const { promise: blocked, resolve: release } = Promise.withResolvers()
  return { entered, release, async hold() { enter(); await blocked } }
}

export function codedError(code, fields = {}) {
  return Object.assign(new Error('PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC'), { code, ...fields })
}

export const HANDOFF = Object.freeze({ sendGapMs: 60_000, maxBytes: 8_192, keyPrefix: 'fishball-mail-triage:' })
export const WAKE_REPLY = Object.freeze({ admitted: { status: 'queued', delivery: 'admitted' }, pending: { status: 'queued', delivery: 'pending' },
  duplicateAdmitted: { status: 'duplicate', delivery: 'admitted' } })

/**
 * A mailbox watcher on a disk-backed store with scripted mailbox and model ports and a recording hand-off (`sent`, answered with
 * `sink.reply`). `owner`: changes to the ON settings saved first (null: none, OFF); `stored`: a record written before opening.
 * Push, as the transport delivers it: `add()` announces new mail (EXISTS → mailChanged()) unless the connection is down; `drop()`
 * cuts it (mailChanged(), then every snapshot fails until `mailbox.down` is cleared); `mailbox.push` false is a server without IDLE.
 */
export async function world(t, { start = INSTANT.start, config: overrides, oldUids = [], owner = {}, stored } = {}) {
  const directory = temps.make('mail-triage-state-')
  let current
  let config = { ...overrides }
  let clock = Date.parse(start)
  const now = () => clock
  const calls = { snapshot: [], headers: [], body: [], available: [], classify: [] }
  const mailbox = { uidValidity: MAIL.epoch, uidNext: 1, entries: new Map(), onSnapshot: null, onHeaders: null, push: true, down: false, disconnects: 0 }
  const classifier = { available: true, defaultReply: VERDICT.routine, answers: new Map(), onClassify: null }
  const sent = []
  const sink = { reply: WAKE_REPLY.admitted }
  const wake = { stopped: () => sink.stopped === true, async submit({ dedupeKey, text }) { sent.push({ at: now(), dedupeKey, text }); return sink.reply } }
  // Like IMAP UIDPLUS, a request for any epoch but the mailbox's current one is refused, never answered.
  const sameEpoch = (uidValidity) => { if (uidValidity !== mailbox.uidValidity) throw codedError('epoch-changed') }
  const mail = {
    async snapshot(signal) {
      calls.snapshot.push({ at: now(), signal })
      await mailbox.onSnapshot?.()
      if (mailbox.down) throw codedError('transient')
      return { uidValidity: mailbox.uidValidity, uidNext: mailbox.uidNext, push: mailbox.push }
    },
    disconnect() { mailbox.disconnects++ },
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
    async available(signal) { calls.available.push({ at: now(), signal }); return classifier.available },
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
    if (!mailbox.down) current?.shadow.mailChanged?.()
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
    if (instance) try { await instance.shadow.close() } finally { await instance.store.close() }
  }
  async function open(changes) {
    assert.equal(current, undefined, 'close before reopening')
    config = { ...config, ...changes }
    const normalized = normalizeConfig(config)
    const store = await openShadowStore(directory, MAIL.binding)
    try { current = { store, shadow: createShadow({ config: normalized, store, mail, model, now, wake }) } }
    catch (error) { await store.close(); throw error }
  }
  /** An owner Save as the runtime delivers it: the commit, then the watcher's settings notification. */
  async function save(settings) {
    await current.store.change((draft) => { draft.ownerSettings = settings })
    await current.shadow.settingsChanged()
  }
  // status().batches is a summary (id, kind, at, delivery, count); these tests read whole batches, so the harness returns the stored ones.
  const status = async (pending) => ({ ...(await pending), batches: current.store.read((state) => state.batches) })
  t.after(async () => { try { await close() } finally { temps.remove(directory) } })
  if (stored !== undefined) await writeFile(storeFile(directory), JSON.stringify(stored))
  for (const uid of oldUids) add(uid)
  await open()
  if (owner !== null) await save(ownerSettings(owner))
  return {
    add, calls, classifier, mailbox, now, directory, close, replaceEpoch, save, sent, sink,
    get shadow() { return current.shadow },
    get store() { return current.store },
    rows: () => current.store.read((state) => state.rows),
    tick: () => status(current.shadow.tick()),
    drop() { mailbox.down = true; current.shadow.mailChanged?.() },
    /** Moves the clock without a tick (time spent inside a port call). */
    elapse(ms) { clock += ms },
    async after(ms = INTERVAL.standard) { clock += ms; return status(current.shadow.tick()) },
    async at(iso) {
      assert.ok(Date.parse(iso) >= clock, 'fixture clock only moves forward')
      clock = Date.parse(iso)
      return status(current.shadow.tick())
    },
    /** The owner saves `changes` over the saved settings (or the ON defaults) at the next revision. */
    async set(changes) {
      const saved = current.store.read((state) => state.ownerSettings)
      await save({ ...(saved ?? ownerSettings()), ...changes, revision: (saved?.revision ?? 0) + 1 })
    },
    async reopen(changes) { await close(); await open(changes) },
    async storedFiles() {
      const paths = await readdir(directory, { recursive: true, withFileTypes: true })
      return Promise.all(paths.filter((p) => p.isFile()).map((p) => readFile(join(p.parentPath, p.name))))
    },
  }
}

/** A world already attached to its mailbox: the first tick recorded the UID frontier. */
export async function attachedWorld(t, options) {
  const w = await world(t, options)
  await w.tick()
  return w
}

/** A hand-off carries these headers, never the body or the excluded ones, within the manager's byte cap. */
export function includesMail({ text }, yes, no = []) {
  for (const subject of yes) assert.ok(text.includes(subject), 'expected hand-off header: ' + subject)
  for (const value of [MAIL.body, ...no]) assert.ok(!text.includes(value), 'must not send: ' + value)
  assert.ok(Buffer.byteLength(text, 'utf8') <= HANDOFF.maxBytes)
}
