import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { TranscriptTab } from '../support/page.mjs'
import { pageWorld } from '../support/world.mjs'
import { BUDGET, PAGE, READ_ONLY_TOOL, SESSION_ROUTE, SKIP_NO_CHROME } from './constants.mjs'

export const draftStep = (text) => [{ text }, READ_ONLY_TOOL]
// DSH 0.2.2-rc.3 appends the send time to an owner row's text, so the owner's words only start it.
export const turnOf = (snap, owner) => snap.rows.find((row) => row.text.startsWith(owner))?.turn
export const markedRows = (snap, marker) => snap.rows.filter((row) => row.inConversation && row.text.startsWith(marker))
export const visibleRows = (snap, marker) => markedRows(snap, marker).filter((row) => row.visible)
export const visibleTexts = (snap, marker) => visibleRows(snap, marker).map((row) => row.text)
export const controlOf = (snap, turn) => snap.controls.find((control) => control.turn === turn)

export async function waitForPage(tab, condition, message, budgetMs) {
  const snap = await tab.until((s) => s.page && condition(s), budgetMs)
  assert.ok(snap?.page && condition(snap), message)
  return snap
}

/** The manager session through the same public route the Fishball page uses. */
async function managerSession(h) {
  const id = (await h.request(SESSION_ROUTE, { method: 'POST', body: {} })).json?.sessionId
  assert.equal(typeof id, 'string', 'no manager session')
  return id
}

export async function withPage(h, run, Tab = TranscriptTab) {
  const tab = await Tab.openIn(h, PAGE.root, PAGE.selectors)
  try {
    await waitForPage(tab, () => true, 'Fishball page did not open')
    return await run(tab)
  } finally {
    await tab.close()
  }
}

// One isolated world per entry point. Each case reports the first failing scenario step rather
// than passing on absent observations. Registration does not boot a world.
export function releaseCases(home, run) {
  const browser = Boolean(chromeBinary())
  after(stopBrowser)
  const facts = scenario(home, [async (boot, f) => {
    const h = await boot()
    await run(h, await managerSession(h), f)
  }], pageWorld())
  return (id, title, check) => caseTest(id, '', title, browser ? { timeout: BUDGET.caseMs } : { skip: SKIP_NO_CHROME }, async () => {
    const f = await facts()
    if (f.error) throw f.error
    await check(f)
  })
}
