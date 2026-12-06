/**
 * Second-process half of G0-6: try DSH's own kernel primitive (node-addon-system's flock, the one
 * dsh-session-persistence-jsonl's SessionWriteLease takes on `session.lock`) on the lock file.
 * Usage: node lease-probe.mjs <runtime node_modules> <lock path>. Prints {locked, code?}.
 */
import path from 'node:path'
import { open } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const [runtime, lockPath] = process.argv.slice(2)
const { tryLockExclusive } = await import(pathToFileURL(path.join(runtime, '@deepseek-ai', 'node-addon-system', 'lib', 'flock.js')).href)
// Read-only: flock needs a descriptor, not write access, and the probe must not truncate DSH's file.
const handle = await open(lockPath, 'r')
try {
  await tryLockExclusive(handle.fd)
  console.log(JSON.stringify({ locked: true }))
} catch (error) {
  console.log(JSON.stringify({ locked: false, code: error?.code ?? String(error) }))
} finally {
  await handle.close()
}
