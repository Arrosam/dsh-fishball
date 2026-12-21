import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordCheckpointDelta } from '../src/ledger-write.js'
import { buildRichSession, defaultSummary, FakeAgent, makeEngine, tempRuntime } from './support/fakes.js'

test('opt-in compaction ledger delta uses deterministic operationId and appends once', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishball-continuity-ledger-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const appendLedgerPath = path.join(dir, 'Decision', 'ledger.jsonl')
  const runtime = { ledgerMode: 'append', appendLedgerPath }
  const input = {
    sessionId: 'session-ledger', digest: 'a'.repeat(64), seqs: [2, 3, 4], shadowedTokens: 1234,
    briefRevisions: [{ path: '/isolated/Brief.md', revision: 3, digest: 'b'.repeat(64) }],
  }
  const first = recordCheckpointDelta(runtime, { ...input, now: new Date('2026-12-21T05:00:00.000Z') })
  assert.equal(first.appended, true)
  assert.equal(first.seq, 1)
  assert.match(first.operationId, /^compaction-v1:[0-9a-f]{64}$/)
  const second = recordCheckpointDelta(runtime, { ...input, now: new Date('2026-12-21T06:00:00.000Z') })
  assert.equal(second.appended, false)
  assert.equal(second.duplicate, true)
  assert.equal(second.seq, 1)
  assert.equal(second.operationId, first.operationId)
  const rows = fs.readFileSync(appendLedgerPath, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'compaction_checkpoint')
  assert.equal(rows[0].op_id, first.operationId)
  assert.equal(JSON.parse(rows[0].detail).evidenceDigest, input.digest)
  assert.equal(JSON.parse(rows[0].detail).briefRevisions[0].revision, 3)
  const third = recordCheckpointDelta(runtime, { ...input, digest: 'c'.repeat(64) })
  assert.equal(third.appended, true)
  assert.equal(third.seq, 2)
})

test('ledger remains read-only by default and append requires an explicit separate path', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishball-continuity-ledger-read-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const hinted = path.join(dir, 'decisions.jsonl')
  const untouched = recordCheckpointDelta({ ledgerMode: 'read', appendLedgerPath: hinted }, { sessionId: 's', digest: 'd', seqs: [1] })
  assert.deepEqual(untouched, { appended: false, skipped: true })
  assert.equal(fs.existsSync(hinted), false)
  assert.throws(() => recordCheckpointDelta({ ledgerMode: 'append', appendLedgerPath: null }, { sessionId: 's', digest: 'd', seqs: [1] }), error => error.code === 'INVALID_CONFIG')
})

test('isolated engine append happens inside the summarize hook before its replacement is authorized', async t => {
  const rt = tempRuntime(t)
  const appendLedgerPath = path.join(rt.home, 'isolated-compaction-ledger.jsonl')
  const session = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const { engine, llm } = makeEngine({ runtime: { ...rt, ledgerMode: 'append', appendLedgerPath }, contextWindow: 22_000, defaultMaxTokens: 1_000, responder: defaultSummary })
  const result = await engine.compactIfNeeded(new FakeAgent(session), 'pressure', new AbortController().signal)
  assert.notEqual(result, null)
  assert.equal(llm.calls.length, 1)
  const rows = fs.readFileSync(appendLedgerPath, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'compaction_checkpoint')
  assert.match(rows[0].op_id, /^compaction-v1:[0-9a-f]{64}$/)
  assert.ok(session.events.some(event => event.type === 'compaction/summary'))
  assert.ok(session.events.some(event => event.type === 'user/message' && event.data?.source?.kind === 'compact-checkpoint'))
})
