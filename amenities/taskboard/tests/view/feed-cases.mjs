/**
 * The tab's board feed across mounts (R3-P1-4; the independent review relayed by the lead, 2026-12-06; C §4: the tab on
 * the Fishball manager's conversation only, the page-stream frame {managerSessionId, board}, GET board answering the
 * current manager or 503 `board-unavailable`). A board drawn in one mount must not outlive it: after an unmount, a
 * remount with no frame of its own shows only what its own read says. Techniques: ST (mount → frame → unmount → remount
 * without frames), EP over the remount's read (another manager's board in the old manager's conversation, the same in the
 * new manager's, 503) and over the frame's source (a late frame on the left subscription). Test data below.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, HARNESS, HOOK, Q, R3 } from './constants.mjs'
import { board, boardTab, project, task } from './page.mjs'
import { show } from './board-readers.mjs'

const review = (n) => ({ id: 'r_fbtest_r3_feed' + n, whatToReview: 'fbtest r3 what ' + n, howToVerify: 'fbtest r3 how ' + n, createdAt: 1 })
/** One awaiting_review task in its own root folder: Home draws its row, its Approve and its tile. */
function boardOf(n, name) {
  const folder = project('p_fbtest_r3_' + name, 'fbtest R3 ' + name + ' folder')
  const only = task(n, { title: 'fbtest R3 ' + name + ' task', status: 'awaiting_review', review: review(n), project: folder })
  return { view: board([only], [folder]), words: [only.title, folder.name] }
}
const A = boardOf(1, 'alpha')
const B = boardOf(2, 'bravo')
/** The GET answer of the next manager's board (C §4: the board view names its manager). */
const nextManagerRead = () => ({ status: HARNESS.ok, json: { ...B.view, managerSessionId: R3.nextManager } })
const shows = (tab, { words }) => words.filter((w) => tab.text().includes(w))
const controls = (tab) => tab.byAttr(HOOK.action).map((n) => n.props[HOOK.action])

/** Conversation A's board drawn from a frame, then the tab unmounted with the GET answering `read`. */
async function leftAfterFrame(c, read) {
  const tab = await boardTab(c, { open: null })
  await tab.deliver(A.view)
  assert.deepEqual(shows(tab, A), A.words, 'precondition: A\'s board is drawn')
  await tab.unmount()
  tab.answer(Q.route.board, read)
  return tab
}
function assertNoBoard(tab, where) {
  assert.deepEqual(shows(tab, A), [], where + ': none of A\'s board contents: ' + tab.text().slice(0, 300))
  assert.deepEqual(controls(tab), [], where + ': no board control: ' + show(controls(tab)))
  assert.deepEqual(tab.byAttr(Q.hook.task).length + tab.byAttr(HOOK.summary).length, 0, where + ': no task card or summary')
}

export function registerFeedCases() {
  caseTest('R3-P1-4', 'next manager', 'after an unmount, a remount in the old manager\'s conversation whose read names another manager shows none of the old board and no control; remounted in the new manager\'s conversation it draws the read\'s board, never the old one', async (c) => {
    const tab = await leftAfterFrame(c, nextManagerRead)
    await tab.remount(FIXTURE.manager)
    assertNoBoard(tab, 'the old manager\'s conversation')
    await tab.unmount()
    await tab.remount(R3.nextManager)
    assert.deepEqual(shows(tab, A), [], 'the new manager\'s conversation: none of A\'s contents')
    assert.deepEqual(shows(tab, B), B.words, 'the new manager\'s conversation: its read\'s board')
  })
  caseTest('R3-P1-4', 'core unavailable', 'after an unmount, a remount whose read answers 503 board-unavailable shows none of the old board and no control', async (c) => {
    const tab = await leftAfterFrame(c, () => R3.unavailable)
    await tab.remount()
    assertNoBoard(tab, '503')
  })
  caseTest('R3-P1-4', 'late frame on the left subscription', 'a frame that arrives on the subscription the unmounted tab left does not count for the next mount: its read answers 503, so it shows none of that board and no control', async (c) => {
    const tab = await leftAfterFrame(c, () => R3.unavailable)
    await tab.lateFrame(A.view)
    await tab.remount()
    assertNoBoard(tab, 'a late frame, then 503')
  })
}
