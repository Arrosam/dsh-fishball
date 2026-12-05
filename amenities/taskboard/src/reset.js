/**
 * The destructive alpha cutover (docs/design/taskboard-v3 "Destructive alpha cutover"): the first
 * start of a v3 board deletes the board-owned domains of earlier boards (STORE.retired) and imports
 * nothing: no tasks, memos, bindings, reviews or notices. It runs before any tool, observer or route
 * can use the board, and outside the v3 reader. The deleted files are identified by name, never by a
 * wildcard; the shared per-session `taskboard_sessions` table is not opened. A failure leaves the
 * board unavailable (fail closed); the reset stamp makes a restart of an initialized board no wipe.
 */
import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { HOST } from './constants/host.js'
import { STORE } from './constants/persistence.js'
import { CODE } from './constants/transitions.js'
import { refusal } from './input.js'

export async function resetRetiredBoards(ctx, store, now) {
  if (store.read().reset !== null) return
  const home = ctx.get(HOST.profileContext)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw refusal(CODE.unavailable)
  // The JSON backend's root must exist (the v3 store just opened there); otherwise the units live
  // elsewhere and nothing could be positively removed. `force` ignores only a missing file; a
  // directory or any other failure stops the cutover, and the stamp is not written.
  const root = path.join(home, STORE.directory)
  if (!(await stat(root)).isDirectory()) throw refusal(CODE.unavailable)
  for (const name of STORE.retired) await rm(path.join(root, name + STORE.extension), { force: true })
  await store.change((doc) => ({ doc: { ...doc, reset: { at: now() } } }))
}
