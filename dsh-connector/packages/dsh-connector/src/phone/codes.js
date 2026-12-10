/**
 * One-time pairing codes (docs/design/connector-mcp-qr/zero-config-pairing.md §5), in memory only:
 * a code the QR carries is worth nothing after PAIR_CODE.ttlMs or its first use, and a restart
 * forgets every code (the owner just presses Pair phone again).
 *
 * `createPairingCodes({now, timers, onChange})` →
 * - `issue()` → `{id, code, expiresAt}`: a new waiting code; only its digest is kept;
 * - `take(code)` → the code's id, or undefined (unknown, used or expired). Constant time over the
 *   waiting codes; a taken code is used up at once, before the caller awaits anything, and from
 *   then on is in flight: its expiry no longer removes it (an exchange at 4:59 still ends paired)
 *   and it still counts as pending (the listener stays open until the exchange settles);
 * - `paired(id, entryKey)`: the taken code made this entry; listed as paired for PAIR_CODE.pairedVisibleMs;
 * - `restore(id)`: puts a taken code back as waiting (its exchange was refused before it
 *   used anything, e.g. `id-taken`), with its own expiry;
 * - `drop(id)`: forgets a code (its QR was never shown, or its exchange failed);
 * - `list()` → `[{id, state, entryKey, expiresAt}]` for the settings page (PAIRING_STATE);
 * - `pending()`: whether a code can still be used or is being exchanged (the phone listener stays open for it);
 * - `close()`.
 * `onChange()` runs when a code leaves by its timer, so the caller can close the listener.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { PAIR_CODE, PAIRING_STATE } from './constants.js'

const digestOf = (code) => createHash(PAIR_CODE.digest).update(code).digest()

export function createPairingCodes({ now = Date.now, timers = globalThis, onChange = () => {} } = {}) {
  /** id → `{id, digest, used, inFlight (taken, not yet settled), expiresAt, entryKey, timer}`. */
  const codes = new Map()

  function remove(id) {
    const record = codes.get(id)
    if (record === undefined) return
    timers.clearTimeout(record.timer)
    codes.delete(id)
  }
  function removeLater(record, atMs) {
    timers.clearTimeout(record.timer)
    record.timer = timers.setTimeout(() => { remove(record.id); onChange() }, Math.max(0, atMs - now()))
    record.timer?.unref?.()
  }
  const usable = (record, at) => !record.used && at < record.expiresAt
  const listedUntil = (record) => Math.max(record.expiresAt, now() + PAIR_CODE.pairedVisibleMs)

  return Object.freeze({
    issue() {
      const code = randomBytes(PAIR_CODE.bytes).toString(PAIR_CODE.encoding)
      const record = { id: randomUUID(), digest: digestOf(code), used: false, inFlight: false, expiresAt: now() + PAIR_CODE.ttlMs, entryKey: null, timer: undefined }
      codes.set(record.id, record)
      removeLater(record, record.expiresAt)
      return Object.freeze({ id: record.id, code, expiresAt: record.expiresAt })
    },
    take(code) {
      if (typeof code !== 'string') return undefined
      const presented = digestOf(code)
      const at = now()
      let found
      // Every waiting code is compared, with no early exit: the time says nothing about which matched.
      for (const record of codes.values()) {
        if (record.used) continue
        const equal = timingSafeEqual(record.digest, presented)
        if (equal && usable(record, at)) found = record
      }
      if (found === undefined) return undefined
      found.used = true
      found.inFlight = true
      removeLater(found, listedUntil(found))
      return found.id
    },
    paired(id, entryKey) {
      const record = codes.get(id)
      if (record === undefined) return
      record.entryKey = entryKey
      record.inFlight = false
      removeLater(record, listedUntil(record))
    },
    restore(id) {
      const record = codes.get(id)
      if (record === undefined) return
      record.used = false
      record.inFlight = false
      removeLater(record, record.expiresAt)
    },
    drop: remove,
    list: () => Object.freeze([...codes.values()].map((record) => Object.freeze({
      id: record.id,
      state: record.entryKey === null ? PAIRING_STATE.waiting : PAIRING_STATE.paired,
      entryKey: record.entryKey,
      expiresAt: record.expiresAt,
    }))),
    pending() {
      const at = now()
      return [...codes.values()].some((record) => record.inFlight || usable(record, at))
    },
    close() { for (const id of [...codes.keys()]) remove(id) },
  })
}
