import fs from 'node:fs'
import path from 'node:path'
import { sha256Hex } from './verify.js'
import { ContinuityConfigError } from './errors.js'

/**
 * OPT-IN, isolated-ledger experiment. Default runtime mode is read-only and
 * this module is never called. The draft record kind is experimental: point
 * appendLedgerPath only at an explicit, isolated destination until its schema
 * has been reviewed for the target ledger. This is a single-writer intent log,
 * not a transaction with the later session commit or a concurrent-writer lock.
 */
export function recordCheckpointDelta(runtime, { sessionId, digest, seqs, shadowedTokens, briefRevisions = [], now = new Date() }) {
  if (runtime.ledgerMode !== 'append') return { appended: false, skipped: true }
  if (typeof runtime.appendLedgerPath !== 'string' || runtime.appendLedgerPath.length === 0) {
    throw new ContinuityConfigError('ledgerMode=append requires appendLedgerPath (DSH_FISHBALL_CONTINUITY_APPEND_LEDGER); default ledger files are never guessed for writes')
  }
  const ledgerPath = path.resolve(runtime.appendLedgerPath)
  const operationId = `compaction-v1:${sha256Hex(`${sessionId}\u0000${digest}`)}`
  let existing = ''
  try { existing = fs.readFileSync(ledgerPath, 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  let maxSeq = 0
  for (const line of existing.split(/\r?\n/)) {
    if (line.trim() === '') continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (row.op_id === operationId) return { appended: false, duplicate: true, seq: row.seq ?? null, operationId, path: ledgerPath }
    if (Number.isInteger(row.seq)) maxSeq = Math.max(maxSeq, row.seq)
  }
  const record = {
    seq: maxSeq + 1,
    op_id: operationId,
    recorded_at: now.toISOString(),
    scope: 'global',
    kind: 'compaction_checkpoint',
    status: 'active',
    summary: `Fishball continuity checkpoint ${operationId.slice(-12)}`,
    detail: JSON.stringify({
      schema: 'dsh-fishball-continuity/draft-1',
      sessionId,
      coveredSeqs: seqs,
      evidenceDigest: digest,
      shadowedRouteTokens: shadowedTokens,
      briefRevisions: briefRevisions.map(item => ({ path: item.path, revision: item.revision, digest: item.digest })),
    }),
    source: 'dsh-fishball-continuity',
  }
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true })
  fs.appendFileSync(ledgerPath, JSON.stringify(record) + '\n', { encoding: 'utf8', flag: 'a' })
  return { appended: true, duplicate: false, seq: record.seq, operationId, path: ledgerPath }
}
