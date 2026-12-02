import path from 'node:path'
import { LIMITS } from './src/config-values.js'
import { readShadowFile, stateFilename } from './src/store.js'

// An OS-user-only read; never starts a DSH profile, watcher, or model. No default profile path.
const [directory, host, port, user, mailbox, id, extra] = process.argv.slice(2)
try {
  if (!directory || !path.isAbsolute(directory) || !host || !port || !user || !mailbox || extra) throw new Error('usage')
  const state = await readShadowFile(path.join(directory, stateFilename({ host, port: Number(port), user, mailbox })))
  if (!state) { console.log(JSON.stringify({ status: 'not-initialized' })); process.exitCode = 1 }
  else if (id) {
    const row = state.rows.find(item => item.email_id === id)
    console.log(JSON.stringify(row ? { id, uid: row.uid, uidValidity: row.uidValidity, sender: row.sender, subject: row.subject, state: row.state, reason: row.reason } : { status: 'not-found' }))
  } else {
    const counts = {}
    for (const { state: kind } of state.rows) counts[kind] = (counts[kind] ?? 0) + 1
    const heldTimes = state.rows.filter(row => row.state === 'held').map(row => row.heldAt)
    console.log(JSON.stringify({ counts, health: state.health, oldestHeldAt: heldTimes.length ? Math.min(...heldTimes) : null,
      digest: state.livePlan?.lastDigest ?? state.lastDigest, retainedBatches: state.batches.length, evictedBatches: state.evictedBatches ?? 0,
      recent: state.batches.slice(-LIMITS.batch).map(batch => ({ id: batch.id, kind: batch.kind, delivery: batch.delivery ?? 'shadow', at: batch.at, ids: batch.entries.map(entry => entry.email_id) })) }, null, 2))
  }
} catch (error) {
  console.error(error.message === 'usage' ? 'Usage: node status.js ABSOLUTE_STATE_DIR IMAP_HOST IMAP_PORT LOGIN INBOX [EMAIL_ID]' : 'Mail triage state is unavailable or corrupt.')
  process.exitCode = 1
}
