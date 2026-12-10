/**
 * Shared data of the B5 rebind areas (HT-RBD; docs/design/history-trim/ARCHITECTURE.md §2.2 RebindParticipant,
 * §4, §5.1): the contract as the block's interface spec states it (never read from the implementation), the
 * change a rotation hands every participant, and the file observations the idempotence rows use.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { CORE, moduleOf } from './b2-fixtures.mjs'

export { CORE }
export const rebindModule = () => moduleOf('rebind')
/** constants.js: HISTORY.rebind is the same object rebind.js exports as REBIND (the owner, 2026-12-06). */
export const constantsModule = () => moduleOf('constants')

/** The contract as the requirements state it. */
export const REQ = Object.freeze({
  participant: Object.freeze({ notices: 'notices', mailWake: 'mail-wake', reminders: 'reminders', questions: 'questions' }),
  blocker: Object.freeze({
    noticePending: 'rebind-notice-pending', noticeHeld: 'rebind-notice-held', mailUnresolved: 'rebind-mail-unresolved',
    mailStopLocked: 'rebind-mail-stop-locked', mailHandoff: 'rebind-mail-handoff', reminderInFlight: 'rebind-reminder-in-flight',
    reminderStoreUnavailable: 'rebind-reminder-store-unavailable', cardOpen: 'rebind-card-open', cardOutbox: 'rebind-card-outbox',
    questionWaiting: 'rebind-question-waiting',
    participantFailed: 'rebind-participant-failed',
  }),
  error: Object.freeze({ unmapped: 'rebind-seq-unmapped' }),
  /** The mail amenity's plugin id: its notices are the mail-triage ones. */
  mailPluginId: 'fishball-mail-triage',
  /** The notify journal (<profile home>/notify-keys.jsonl) and the owner Stop record's kind in it. */
  notifyJournal: 'notify-keys.jsonl',
  ownerStopKind: 'mail-owner-stop',
})

/** Fixture data: not product values. */
export const ID = Object.freeze({ from: 'fbtest-rbd-old', to: 'fbtest-rbd-new', other: 'fbtest-rbd-other' })
export const CREATED_AT = 1765000000000

/** A SeqMap carrying source seqs `seqs` of `from` (successor seqs from `first` on) plus one foreign entry. */
export function seqMapOf(from, seqs = [3, 4, 8], first = 1) {
  return {
    seqs: [...seqs.map((seq, i) => ({ successorSeq: first + i, source: { sessionId: from, seq } })), { successorSeq: 90, source: { sessionId: ID.other, seq: 5 } }],
    turns: [{ sourceTurn: 2, successorTurn: 1 }],
  }
}
/** The change a rotation hands every participant. */
export const changeOf = (from = ID.from, to = ID.to, over = {}) => ({ from, to, createdAt: CREATED_AT, seqMap: seqMapOf(from), ...over })

/** A file's bytes and modification time (absent: null), for "no file write" oracles. */
export function fileState(file) {
  if (!fs.existsSync(file)) return null
  const stat = fs.statSync(file)
  return { bytes: fs.readFileSync(file), mtimeMs: stat.mtimeMs, ino: stat.ino }
}
/** The file was not written since `before`: same bytes, modification time and inode. */
export function assertNotWritten(file, before, what) {
  const after = fileState(file)
  if (before === null) return assert.equal(after, null, what + ': the file was created')
  assert.ok(after !== null, what + ': the file was removed')
  assert.ok(after.bytes.equals(before.bytes), what + ': the file content changed')
  assert.deepEqual([after.mtimeMs, after.ino], [before.mtimeMs, before.ino], what + ': the file was rewritten')
}
/** A one-shot hold: the first hold() resolves reached and waits until release(); later ones pass. */
export function holdOnce() {
  const reached = Promise.withResolvers()
  const gate = Promise.withResolvers()
  let held = false
  return { reached: reached.promise, release: () => gate.resolve(), hold: async () => { if (held) return; held = true; reached.resolve(); await gate.promise } }
}
/** Distinct codes, in their first-seen order. */
export const distinct = (codes) => [...new Set(codes)]