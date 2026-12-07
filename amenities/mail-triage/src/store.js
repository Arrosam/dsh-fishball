import { constants } from 'node:fs'
import { mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { LIMITS, boundedInteger as integer, codedError as error } from './config-values.js'
import { SETTING_KEYS, validSettingsFields } from './settings-fields.js'

const VERSION = 2
export const DELIVERY = Object.freeze({ sealed: 'sealed', accepted: 'accepted', admitted: 'admitted', dismissed: 'dismissed', unresolved: 'unresolved', expired: 'expired' })
/** A read projection for decisions that need only the owner settings, not the mail journal. */
export const ownerView = ({ ownerSettings }) => ({ ownerSettings })
export const outstanding = batch => batch.delivery === DELIVERY.sealed || batch.delivery === DELIVERY.accepted
export const unsettled = batch => outstanding(batch) || batch.delivery === DELIVERY.unresolved
const PRIVATE = Object.freeze({ mode: 0o600, dirMode: 0o700, waitMs: 20 })
// A rule-confirmation marker: today a sha256 hex digest; a raw marker of the previous release is also readable.
const MARKER_BYTES = 256
const active = new Set()
const initial = () => ({ version: VERSION, cursor: null, rows: [], batches: [], lastDigest: null, digestSchedule: null,
  ownerSettings: null, lastDispatchAt: null, expired: null,
  rules: { instruction: '', revision: 0 }, lastRuleConfirmation: null, health: { watch: 'idle', model: 'idle', failures: 0, nextPollAt: null, nextModelAt: null,
    lastScanAt: null, lastClassificationAt: null, epochChanged: false }, lastImportantAt: null, budget: { date: null, calls: 0, retryCalls: 0 } })

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const instant = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000
const moment = value => value === null || instant(value)
const text = (value, max) => typeof value === 'string' && Buffer.byteLength(value) <= max
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)
const id = value => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
const stateNames = new Set(['pending', 'held', 'eligible', 'routine', 'recorded'])
function validRow(row) {
  return record(row) && id(row.email_id) && integer(row.uid, 1, LIMITS.uid) && integer(row.uidValidity, 1, LIMITS.uid) &&
    text(row.sender, LIMITS.senderBytes) && text(row.subject, LIMITS.subjectChars * 4) && stateNames.has(row.state) &&
    (row.reason === null || text(row.reason, 64)) && instant(row.discoveredAt) &&
    // Billed classification requests of this row; absent before the retry cap (a row of an earlier build has none).
    (row.calls === undefined || integer(row.calls)) &&
    (row.state !== 'held' || instant(row.heldAt) && moment(row.retryAt)) &&
    (row.state !== 'eligible' || instant(row.eligibleAt)) &&
    (['recorded', 'routine'].includes(row.state) ? instant(row.settledAt) : row.settledAt === undefined)
}
function validBatch(batch) {
  return record(batch) && id(batch.id) && instant(batch.at) && text(batch.text, LIMITS.payloadBytes) &&
    (batch.kind === 'digest' ? date(batch.occurrence) : batch.kind === 'important' && batch.occurrence === null) &&
    Object.values(DELIVERY).includes(batch.delivery) &&
    (batch.attemptedAt === undefined || instant(batch.attemptedAt)) &&
    (batch.delivery === DELIVERY.expired ? instant(batch.expiredAt) : batch.expiredAt === undefined) &&
    // A digest may carry only the count of expired unconfirmed batches.
    (batch.expiredUnconfirmed === undefined || batch.kind === 'digest' && integer(batch.expiredUnconfirmed, 1)) &&
    Array.isArray(batch.entries) && integer(batch.entries.length, batch.expiredUnconfirmed ? 0 : 1, LIMITS.batch) && batch.entries.every(item =>
      record(item) && id(item.email_id) && typeof item.held === 'boolean' && text(item.sender, LIMITS.senderBytes) &&
      text(item.subject, LIMITS.subjectChars * 4) && text(item.reason, 256))
}
const validDigest = value => value === null || record(value) && date(value.date) && instant(value.at) && typeof value.skipped === 'boolean'
const validSchedule = value => value === null || record(value) && text(value.zone, 128) && text(value.time, 5) && instant(value.since)
// Nothing saved yet means Off. A migrated save may lack the timeout and (Phase 1) the digest flag; readers default both.
const OPTIONAL_SAVED = Object.freeze(['modelTimeoutSeconds', 'digestEnabled'])
const validOwnerSettings = saved => saved === null || record(saved) && integer(saved.revision, 1) &&
  SETTING_KEYS.every(key => OPTIONAL_SAVED.includes(key) || Object.hasOwn(saved, key)) && validSettingsFields({ digestEnabled: false, ...saved })
function validState(value) {
  if (!record(value) || value.version !== VERSION) return false
  const { cursor, rows, batches, health, budget, rules, lastRuleConfirmation, lastImportantAt, lastDigest, digestSchedule, resetWindow, evictedBatches } = value
  const { ownerSettings, lastDispatchAt, expired } = value
  if (!validOwnerSettings(ownerSettings) || !moment(lastDispatchAt) ||
      (expired !== null && (!record(expired) || !integer(expired.count, 1) || !instant(expired.at)))) return false
  if (!(cursor === null || record(cursor) && integer(cursor.uidValidity, 1, LIMITS.uid) && integer(cursor.uid, 0, LIMITS.uid)) ||
      (resetWindow !== undefined && resetWindow !== null && !integer(resetWindow, 1, LIMITS.uid)) ||
      (evictedBatches !== undefined && !integer(evictedBatches)) ||
      !Array.isArray(rows) || rows.length > LIMITS.rows || !rows.every(validRow) ||
      !Array.isArray(batches) || batches.length > LIMITS.evidence || !batches.every(validBatch)) return false
  return new Set(rows.map(row => row.email_id)).size === rows.length && new Set(rows.map(row => row.uidValidity + ':' + row.uid)).size === rows.length &&
    record(rules) && text(rules.instruction, LIMITS.ruleBytes) && integer(rules.revision) && (lastRuleConfirmation === null || text(lastRuleConfirmation, MARKER_BYTES)) &&
    moment(lastImportantAt) && validDigest(lastDigest) && validSchedule(digestSchedule) &&
    record(health) && text(health.watch, 64) && text(health.model, 64) && integer(health.failures) && typeof health.epochChanged === 'boolean' &&
    ['nextPollAt', 'nextModelAt', 'lastScanAt', 'lastClassificationAt'].every(field => moment(health[field])) &&
    // The daily caps are config, which may shrink after a day's count was stored, so only the shape is checked.
    // An earlier build's budget has no retry count.
    record(budget) && (budget.date === null || date(budget.date)) && integer(budget.calls) &&
    (budget.retryCalls === undefined || integer(budget.retryCalls))
}

export function stateFilename(binding) {
  const key = typeof binding === 'string' ? binding : JSON.stringify(Object.fromEntries(Object.entries(binding).sort()))
  return createHash('sha256').update(key).digest('hex') + '.json'
}

const V1 = Object.freeze({ version: 1, live: 'live', modes: Object.freeze(['off', 'shadow', 'live']), unsettled: Object.freeze(['pending', 'held', 'eligible']),
  // Codes of the deleted route attestation and consent re-check.
  modelCodes: Object.freeze(['privacy-denied', 'route-unverified']), idle: 'idle' })
/**
 * Store v1 → v2 (one switch), in memory; the next change writes v2. Only an owner really running Live (route and both
 * consents) stays on. Shadow evidence never wakes, so its unsettled rows, its batches and its clocks are dropped; the
 * Live clocks move to the top level. Anything else malformed is left for validState to refuse.
 */
function migrate(value) {
  if (value?.version !== V1.version) return value
  const { livePlan, ownerSettings: saved, rows, batches, health, ...kept } = value
  if (saved != null && (!V1.modes.includes(saved.mode) || typeof saved.excerptConsent !== 'boolean' || typeof saved.wakeConsent !== 'boolean')) return value
  const model = V1.modelCodes.includes(health?.model) ? { model: V1.idle, nextModelAt: null } : {}
  return {
    ...kept, version: VERSION, lastImportantAt: livePlan?.lastImportantAt ?? null, lastDispatchAt: livePlan?.lastDispatchAt ?? null,
    lastDigest: livePlan?.lastDigest ?? null, digestSchedule: livePlan?.digestSchedule ?? null, expired: livePlan?.expired ?? null,
    ownerSettings: saved == null ? null : {
      revision: saved.revision, enabled: saved.mode === V1.live && saved.route !== null && saved.excerptConsent && saved.wakeConsent,
      route: saved.route, digestTime: saved.digestTime, timeZone: saved.timeZone,
      ...(saved.digestEnabled === undefined ? {} : { digestEnabled: saved.digestEnabled }),
    },
    rows: rows?.filter(row => row?.live === true || !V1.unsettled.includes(row?.state)).map(({ live, ...row }) => row),
    batches: batches?.filter(batch => batch?.delivery !== undefined), health: { ...health, ...model },
  }
}

export async function readShadowFile(file) {
  let fd
  try { fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW) }
  catch (cause) { if (cause.code === 'ENOENT') return null; throw error('store-unreadable') }
  try {
    const stat = await fd.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > LIMITS.storeBytes) throw error('store-corrupt')
    const value = migrate(JSON.parse(await fd.readFile('utf8')))
    if (!validState(value)) throw error('store-corrupt')
    return value
  } catch { throw error('store-corrupt') } finally { await fd.close() }
}

async function sync(file) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try { await fd.sync() } finally { await fd.close() }
}

/** One process-local and one cross-process lease per account. Hold it across network calls, not only writes. */
export async function openShadowStore(directory, binding) {
  if (!path.isAbsolute(directory)) throw error('store-path')
  await mkdir(directory, { recursive: true, mode: PRIVATE.dirMode })
  directory = await realpath(directory)
  const file = path.join(directory, stateFilename(binding))
  if (active.has(file)) throw error('store-busy')
  active.add(file)
  const acquired = Promise.withResolvers()
  const release = Promise.withResolvers()
  const lease = withFileLock(file, async () => {
    acquired.resolve()
    await release.promise
  }, { waitMs: PRIVATE.waitMs }).catch(() => { acquired.reject(error('store-busy')) }).finally(() => active.delete(file))
  let state, committed
  try { await acquired.promise; state = (await readShadowFile(file)) ?? initial() }
  catch (cause) { release.resolve(); await lease; throw cause }
  // The serialized form of `state`, so a change stringifies only its draft to tell whether anything changed.
  committed = JSON.stringify(state)
  let closed = false, uncertain = false
  const privacy = new AbortController()
  const settingsListeners = new Set()
  let tail = Promise.resolve()
  return Object.freeze({
    signal: privacy.signal,
    onSettingsChange(fn) { settingsListeners.add(fn); return () => settingsListeners.delete(fn) },
    // A caller passes a projection, so only what it selects is copied, never the whole journal on a hot path. The
    // projection sees the live state: it must only read it.
    read(select = whole => whole) {
      if (uncertain) throw error('store-reconcile-required')
      return structuredClone(select(state))
    },
    change(fn) {
      if (closed) return Promise.reject(error('store-closed'))
      const job = tail.then(async () => {
        if (uncertain) throw error('store-reconcile-required')
        const draft = structuredClone(state)
        const result = fn(draft)
        const text = JSON.stringify(draft)
        if (text === committed) return result
        if (Buffer.byteLength(text) > LIMITS.storeBytes) throw error('store-full')
        // The reader rejects the whole journal for one bad field, so never make durable what it would refuse.
        // Measured on a full journal (10,000 rows, 200 batches, 3.3 MB): ~9 ms of a ~47 ms change.
        if (!validState(draft)) throw error('store-invalid')
        // The temp inode is durable before rename; an uncertain directory sync fences further writes.
        const temp = file + '.' + randomUUID() + '.tmp'
        try {
          const handle = await open(temp, 'wx', PRIVATE.mode)
          try { await handle.writeFile(text); await handle.sync() } finally { await handle.close() }
          await rename(temp, file)
          try { await sync(directory) } catch {
            // The disk may already contain a revocation. Never authorize off the
            // old in-memory state or leave an in-flight classifier running.
            uncertain = true
            privacy.abort()
            throw error('store-reconcile-required')
          }
          const settingsChanged = state.ownerSettings?.revision !== draft.ownerSettings?.revision
          state = draft
          committed = text
          // A revoked snapshot and its invalidation publish in the same synchronous
          // section; an awaiting DSH turn cannot admit against the old policy.
          if (settingsChanged) for (const listener of settingsListeners) {
            try { listener() } catch { /* A notification cannot uncommit a durable Save. */ }
          }
        } finally { await unlink(temp).catch(() => {}) }
        return result
      })
      tail = job.catch(() => {})
      return job
    },
    async close() { closed = true; await tail; release.resolve(); await lease },
  })
}
