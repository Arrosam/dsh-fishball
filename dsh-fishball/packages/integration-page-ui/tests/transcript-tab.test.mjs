// The transcript driver's reload (no Chromium): replay is read only from the new document.
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { DRIVER, TranscriptTab } from './support/page.mjs'
import { PAGE } from './message-page/constants.mjs'

const CASE = Object.freeze({
  budgetMs: 1500, navigating: 'Execution context was destroyed', generation: 'generation', session: 'fake-session',
  /**
   * Reads after Page.reload: the outgoing document, one failed evaluation, the new one still loading, then
   * complete before fishball-page marked it, then ready. Each phase alone would fool one missing check.
   */
  outgoingReads: 3, loading: 'loading', complete: 'complete',
})

/** A document as the driver's page functions see it: its window, readiness and whether fishball-page marked it. */
const documentOf = (generation, readyState, marked) => ({ window: { [CASE.generation]: generation }, document: { readyState, documentElement: { hasAttribute: (name) => marked && name === PAGE.selectors.pageMark } } })
const READY = documentOf(1, CASE.complete, true)

/** A tab whose reload answers in the phases of CASE; `arrives` false: the new document never comes. */
function fakeTab({ arrives = true } = {}) {
  const outgoing = documentOf(0, CASE.complete, true)
  const phases = [...Array(CASE.outgoingReads).fill(outgoing), ...(arrives ? [null, documentOf(1, CASE.loading, true), documentOf(1, CASE.complete, false)] : [])]
  let current = outgoing
  let reloaded = false
  const devtools = { onEvent: () => () => {}, send: async (method) => { reloaded ||= method === 'Page.reload' } }
  const raw = {
    sessionId: CASE.session, close: async () => {},
    async call(fn, ...args) {
      if (reloaded) current = phases.length > 0 ? phases.shift() : (arrives ? READY : current)
      if (current === null) throw new Error(CASE.navigating)
      const { window, document } = current
      return runInNewContext('(' + fn + ')(' + args.map((a) => JSON.stringify(a)).join(',') + ')', { window, document })
    },
  }
  return { tab: new TranscriptTab(devtools, raw, {}, PAGE.selectors), current: () => current }
}

caseTest('TRANSCRIPT-TAB', 'reload', 'reloadForReplay returns only once a new, ready Fishball document answers', async () => {
  const { tab, current } = fakeTab()
  await tab.reloadForReplay(CASE.budgetMs)
  assert.equal(current(), READY, 'reloadForReplay returned before the new document was complete and marked by fishball-page')
})

caseTest('TRANSCRIPT-TAB', 'no new document', 'answers from the outgoing document alone never count as the replay', async () => {
  await assert.rejects(fakeTab({ arrives: false }).tab.reloadForReplay(CASE.budgetMs), new RegExp(DRIVER.noReload))
})
