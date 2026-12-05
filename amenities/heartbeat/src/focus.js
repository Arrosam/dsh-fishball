import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { FOCUS } from './constants.js'

/**
 * Whether a focus is within FOCUS.maxChars code points (a surrogate pair is one). The one limit for
 * both ways in: the tool's input and the stored file. Counting stops at the first excess, so an
 * oversized text is never spread into an array.
 */
export function withinFocusLimit(text) {
  let count = 0
  for (const _codePoint of text) if (++count > FOCUS.maxChars) return false
  return true
}

/**
 * One write queue per resolved focus file, for the whole process. A live settings change restarts
 * the row's child and a row replacement re-applies the row, each with a new store, while an older
 * store's write may still be in flight: the atomic rename keeps the file whole, not the order, so
 * the queue cannot belong to one store. An entry is dropped once its file has no write pending.
 * Keyed by path.resolve, not realpath: every store gets its home from the same profileContext, so
 * one home is never reached by two spellings within a process.
 */
const queues = new Map()

/**
 * The one durable value Fishball may change: the next heartbeat's focus, in
 * `<profile home>/fishball-heartbeat/focus.json`. A file of its own (not a session record) so it
 * outlives a new manager session and is read whole at each heartbeat.
 *
 * Writes go through dsh-atomic-write (core's guards use it too): a private temp sibling renamed
 * over the file, removed on failure, so a reader never sees half a file. It does not fsync; a
 * power loss can at worst lose the latest focus or leave the file unreadable, which the heartbeat
 * survives (it sends without a focus) and the next save replaces. Writes to one file land in call
 * order (`queues`); a failed one rejects to its caller only. A missing file is no focus. A file that
 * cannot be read or parsed, or holds a focus over the limit, rejects: the caller decides (the
 * heartbeat sends without a focus; the tool reports only its own write), so a broken file is never
 * silently read as empty, truncated or rewritten.
 *
 * @param {{home: string, writeFile?: typeof writeFileAtomic}} options - the profile home; writeFile
 *   is the atomic writer (injectable so a write can be held open).
 * @returns {{read(): Promise<string>, write(focus: string): Promise<void>}}
 */
export function createFocusStore({ home, writeFile = writeFileAtomic }) {
  const file = resolve(home, FOCUS.directory, FOCUS.file)

  async function read() {
    let text
    try { text = await readFile(file, FOCUS.encoding) } catch (error) {
      if (error?.code === FOCUS.missing) return ''
      throw error
    }
    const document = JSON.parse(text)
    if (document?.v !== FOCUS.version || typeof document.focus !== 'string' || !withinFocusLimit(document.focus)) throw new TypeError(FOCUS.file)
    return document.focus
  }

  function write(focus) {
    const run = (queues.get(file) ?? Promise.resolve())
      .then(() => writeFile(file, JSON.stringify({ v: FOCUS.version, focus }), { mode: FOCUS.fileMode, dirMode: FOCUS.directoryMode }))
    const tail = run.catch(() => {})
    queues.set(file, tail)
    void tail.then(() => { if (queues.get(file) === tail) queues.delete(file) })
    return run
  }

  return Object.freeze({ read, write })
}
