// The transcript driver's reload (no Chromium): replay is read only from the new document.
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { caseTest } from 'fishball-test-helpers/cases'
import { DRIVER, TranscriptTab } from './support/page.mjs'
import { PAGE } from './message-page/constants.mjs'

const CASE = Object.freeze({ budgetMs: 1500, outgoingAnswers: 3, navigating: 'Execution context was destroyed', generation: 'generation' })

/** A document as the driver's page functions see it: its window, and a ready Fishball root. */
const documentOf = (generation) => ({ window: { [CASE.generation]: generation }, document: { readyState: 'complete', documentElement: { hasAttribute: (name) => name === PAGE.selectors.pageMark } } })

/**
 * A tab whose reload keeps answering from the outgoing document for a while, then fails one evaluation
 * (navigation), then answers from the new document; `arrives` false: the new document never comes.
 */
function fakeTab({ arrives = true } = {}) {
  let current = documentOf(0)
  let left = Infinity
  const devtools = { onEvent: () => () => {}, send: async (method) => { if (method === 'Page.reload') left = CASE.outgoingAnswers } }
  const raw = {
    sessionId: 'fake', close: async () => {},
    async call(fn, ...args) {
      if (left === 0 && arrives) { left = Infinity; current = documentOf(1); throw new Error(CASE.navigating) }
      left--
      const { window, document } = current
      return runInNewContext('(' + fn + ')(' + args.map((a) => JSON.stringify(a)).join(',') + ')', { window, document })
    },
  }
  return new TranscriptTab(devtools, raw, {}, PAGE.selectors)
}

const generation = (tab) => tab.call(String(function read(key) { return window[key] }), CASE.generation)

caseTest('TRANSCRIPT-TAB', 'reload', 'reloadForReplay returns only once a new document answers', async () => {
  const tab = fakeTab()
  await tab.reloadForReplay(CASE.budgetMs)
  assert.equal(await generation(tab), 1, 'the first read after the reload came from the outgoing document')
})

caseTest('TRANSCRIPT-TAB', 'no new document', 'answers from the outgoing document alone never count as the replay', async () => {
  await assert.rejects(fakeTab({ arrives: false }).reloadForReplay(CASE.budgetMs), new RegExp(DRIVER.noReload))
})
