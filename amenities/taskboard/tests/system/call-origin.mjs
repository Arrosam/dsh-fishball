/**
 * Where a fake connector call comes from (a world booted with CALL_ORIGIN.env): from a tool call the case forced, and from
 * which tick of the board's own inventory poll. Kept in an AsyncLocalStorage, so everything a forced call causes later (a
 * timer, a queued write, a promise) still carries `forced`, and only what runs inside a poll tick carries `poll`.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import path from 'node:path'
import { promisify } from 'node:util'
import { FAKE_CORE, SUBJECT } from './constants.mjs'

export const CALL_ORIGIN = Object.freeze({ env: 'FBTEST_CALL_ORIGIN', key: '__fbtestCallOrigin' })
/** The row module that sets the poll. */
const POLL_FILE = path.join(SUBJECT.dir, 'index.js')
/** The stack line of a wrapper's caller: after the message and the wrapper itself. */
const CALLER = 2
// One store in the child, whichever module instance (the core row, the world's ops) asks.
const origins = (globalThis[CALL_ORIGIN.key] ??= new AsyncLocalStorage())

/** The running call's {forced?, poll?}, or undefined. */
export const callOrigin = () => origins.getStore()
export const asForced = (fn) => origins.run({ ...callOrigin(), forced: true }, fn)
/** Before DSH boots: numbers the ticks of each interval the board's row sets. One set by a forced call stays forced. */
export function tracePoll() {
  const native = globalThis.setInterval
  let ticks = 0
  globalThis.setInterval = Object.assign((fn, ms, ...args) => {
    if (!new Error().stack.split('\n')[CALLER]?.includes(POLL_FILE)) return native(fn, ms, ...args)
    return native((...given) => origins.run({ ...callOrigin(), poll: ++ticks }, () => fn(...given)), ms, ...args)
  }, { [promisify.custom]: native[promisify.custom] })
}
/**
 * The recorded calls without the poll's own: a tick lists each target once and does nothing else. A second listing in one
 * tick is work somebody left for the poll to do, so it is kept, as is every call with another origin.
 */
export function withoutPoll(calls) {
  const seen = new Set()
  return calls.filter(({ op, target, origin }) => {
    if (op !== FAKE_CORE.sessionsList || origin?.forced || origin?.poll === undefined) return true
    const listing = origin.poll + ' ' + target?.targetId
    if (seen.has(listing)) return true
    seen.add(listing)
    return false
  })
}
