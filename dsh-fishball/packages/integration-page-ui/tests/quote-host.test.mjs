// The quote fixture's IPC waits are bounded (no Chromium, no DSH): a silent or exiting child fails the wait.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { QUOTE_HOST, QuoteHostHelper } from './support/quote-host.mjs'

const SILENT = new URL('./fixtures/silent-child.mjs', import.meta.url)
const CASE = Object.freeze({ budgetMs: 200, backstopMs: 10000, ask: 'requests' })

caseTest('QUOTE-HOST', 'silent', 'a connected child that never answers rejects within the budget', { timeout: CASE.backstopMs }, async (t) => {
  const host = new QuoteHostHelper(t, SILENT, process.env)
  const started = Date.now()
  await assert.rejects(host.request(CASE.ask, CASE.budgetMs), new RegExp(QUOTE_HOST.silent))
  assert.ok(Date.now() - started < CASE.backstopMs / 2, 'the wait was not bounded by its budget')
  assert.equal(host.child.listenerCount('message'), 0, 'the reply listener outlived the wait')
  await assert.rejects(host.until((remainingMs) => host.request(CASE.ask, remainingMs), CASE.ask, CASE.budgetMs), /Timed out|did not answer/)
})

caseTest('QUOTE-HOST', 'exited', 'a child that exits during the wait rejects at once with its exit', { timeout: CASE.backstopMs }, async (t) => {
  const host = new QuoteHostHelper(t, SILENT, process.env)
  const pending = host.request(undefined, CASE.backstopMs)
  host.child.disconnect()
  await assert.rejects(pending, new RegExp(QUOTE_HOST.exited.replace('(', '\\(')))
})
