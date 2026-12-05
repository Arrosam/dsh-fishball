// The quote fixture's IPC waits are bounded (no Chromium, no DSH): a silent or exiting child fails the wait.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { QUOTE_HOST, QuoteHostHelper } from './support/quote-host.mjs'

const SILENT = new URL('./fixtures/silent-child.mjs', import.meta.url)
const EXITED = QUOTE_HOST.exited.replace('(', '\\(')
const CASE = Object.freeze({ budgetMs: 200, backstopMs: 10000, ask: 'requests' })

caseTest('QUOTE-HOST', 'silent', 'a connected child that never answers rejects within the budget', { timeout: CASE.backstopMs }, async (t) => {
  const host = new QuoteHostHelper(t, SILENT, process.env)
  await assert.rejects(host.request(CASE.ask, CASE.budgetMs), new RegExp(QUOTE_HOST.silent))
  assert.equal(host.child.listenerCount('message'), 0, 'the reply listener outlived the wait')
  await assert.rejects(host.until((remainingMs) => host.request(CASE.ask, remainingMs), CASE.ask, CASE.budgetMs), new RegExp(QUOTE_HOST.silent))
})

caseTest('QUOTE-HOST', 'exited', 'a child that exits during or before the wait rejects at once with its exit', { timeout: CASE.backstopMs }, async (t) => {
  const host = new QuoteHostHelper(t, SILENT, process.env)
  const pending = host.request(undefined, CASE.backstopMs)
  host.child.disconnect()
  await assert.rejects(pending, new RegExp(EXITED))
  // A later request to the gone child fails at once, without an uncaught send error.
  await host.exited
  await assert.rejects(host.request(CASE.ask, CASE.backstopMs), new RegExp(EXITED))
})
