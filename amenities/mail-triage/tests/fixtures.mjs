import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeConfig } from '../src/config-values.js'
import { createShadow } from '../src/shadow.js'
import { openShadowStore } from '../src/store.js'

export const INSTANT = Object.freeze({ start: '2026-02-10T12:00:00.000Z' })
export const ZONE = Object.freeze({ utc: 'Etc/UTC', newYork: 'America/New_York' })
export const INTERVAL = Object.freeze({ standard: 30_000, custom: 65_000 })
export const MAIL = Object.freeze({
  binding: 'fixture-account/INBOX', epoch: 101, replacementEpoch: 202,
  sender: 'fixture@example.test', body: 'SYNTHETIC_BODY_MUST_NOT_BE_RETAINED_2417',
})
export const VERDICT = Object.freeze({
  routine: '{"verdict":"ignore","reason":"routine"}',
  important: '{"verdict":"wake","reason":"important"}',
  match: '{"verdict":"wake","reason":"rule_match"}',
  both: '{"verdict":"wake","reason":"both"}',
  ambiguous: '{"verdict":"uncertain","reason":"ambiguous"}',
})

export function gate() {
  const { promise: entered, resolve: enter } = Promise.withResolvers()
  const { promise: blocked, resolve: release } = Promise.withResolvers()
  return { entered, release, async hold() { enter(); await blocked } }
}

export async function world(t, { start = INSTANT.start, config: overrides, oldUids = [], wake } = {}) {
  // The test process homes are separate; every store also gets a unique absolute /tmp directory.
  const directory = await mkdtemp(join(await realpath('/tmp'), 'mail-triage-state-'))
  let current
  let config = { mode: 'shadow', timeZone: ZONE.utc, route: { provider: 'fake', model: 'fake' }, ...overrides }
  let clock = Date.parse(start)
  const now = () => clock
  const calls = { snapshot: [], headers: [], body: [], available: [], classify: [] }
  const mailbox = { uidValidity: MAIL.epoch, uidNext: 1, entries: new Map(), onSnapshot: null, onHeaders: null }
  const classifier = { available: true, defaultReply: VERDICT.routine, answers: new Map(), onClassify: null }
  const mail = {
    async snapshot(signal) {
      calls.snapshot.push({ at: now(), signal })
      await mailbox.onSnapshot?.()
      return { uidValidity: mailbox.uidValidity, uidNext: mailbox.uidNext }
    },
    async headers({ from, to, signal }) {
      calls.headers.push({ from, to, signal, epoch: mailbox.uidValidity })
      const matching = [...mailbox.entries.values()].map(({ header }) => ({ ...header }))
        .filter(({ uid }) => from <= uid && uid <= to)
      return mailbox.onHeaders ? mailbox.onHeaders({ from, to, matching }) : matching
    },
    async body({ uid, signal }) {
      calls.body.push({ uid, epoch: mailbox.uidValidity, signal })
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
    try { await close() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  for (const uid of oldUids) add(uid)
  await open()
  return {
    add, calls, classifier, mailbox, now, directory, close, replaceEpoch,
    get shadow() { return current.shadow },
    get store() { return current.store },
    tick: () => current.shadow.tick(),
    async after(ms = INTERVAL.standard) { clock += ms; return current.shadow.tick() },
    async at(iso) {
      const next = Date.parse(iso)
      assert.ok(next >= clock, 'fixture clock only moves forward')
      clock = next
      return current.shadow.tick()
    },
    async reopen(changes) { await close(); await open(changes) },
    async storedFiles() {
      const paths = await readdir(directory, { recursive: true, withFileTypes: true })
      return Promise.all(paths.filter((p) => p.isFile()).map((p) => readFile(join(p.parentPath, p.name))))
    },
  }
}

export function codedError(code, fields = {}) {
  return Object.assign(new Error('PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC'), { code, ...fields })
}
