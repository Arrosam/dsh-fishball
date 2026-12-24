/**
 * The board feed across mounts (R3-P1-4; C §4: the tab on the manager's conversation only, the page-stream frame, GET
 * board answering the current manager or 503 board-unavailable): a board drawn in one mount must not outlive it.
 * And across main's session changes (RBR-V, the restart board refusal of 2026-12-22, R4): the frames of one open tab name
 * no main, then main, or another main after a clear. Main's tab and header entry follow the frame; any other session keeps
 * the one refusal note. Blank ids that match each other are PTE-AU-09 (../taskboard-project-entry-audit.test.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { FIXTURE, HARNESS, HOOK, Q, R3, TASKBOARD } from './constants.mjs'
import { board, boardTab, mountHeader, project, task } from './page.mjs'
import { norm, show } from './board-readers.mjs'

const review = (n) => ({ id: 'r_fbtest_r3_feed' + n, whatToReview: 'fbtest r3 what ' + n, howToVerify: 'fbtest r3 how ' + n, createdAt: 1 })
/** One awaiting_review task in its own root folder: Home draws its row (with its Project's name) and its Approve. */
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

/** RBR-V state transitions: [row, the tab's session, the main id of each frame in turn and whether that session is main then]. */
const MAIN_CHANGES = Object.freeze([
  ['main, opened before core names it', FIXTURE.manager, [[null, false], [FIXTURE.manager, true]]],
  ['main, replaced by a clear', FIXTURE.manager, [[FIXTURE.manager, true], [null, false], [R3.nextManager, false]]],
  ['the session a clear makes main', R3.nextManager, [[FIXTURE.manager, false], [null, false], [R3.nextManager, true]]],
  ['another session', FIXTURE.otherSession, [[null, false], [FIXTURE.manager, false], [null, false], [R3.nextManager, false]]],
])

export function registerFeedCases() {
  for (const [label, sessionId, frames] of MAIN_CHANGES) {
    caseTest('RBR-V-ST-01', label, 'one tab and header entry, never remounted: a frame naming the session as main draws the board and one header button; any other frame leaves only the refusal note and no header entry', async (c) => {
      const tab = await boardTab(c, { sessionId, open: null })
      const header = mountHeader(tab, sessionId)
      for (const [at, [manager, isMain]] of frames.entries()) {
        const where = 'frame ' + (at + 1) + ' naming ' + manager
        await tab.deliver({ ...A.view, managerSessionId: manager }, { manager })
        assert.equal(findAll(header.nodes(), (n) => n.tag === HOOK.button).length, isMain ? 1 : 0, where + ': header entry')
        assert.equal(norm(tab.text()) === TASKBOARD.foreign, !isMain, where + ': only the refusal note: ' + norm(tab.text()).slice(0, 300))
        if (isMain) assert.deepEqual(shows(tab, A), A.words, where + ': the board is drawn')
        else assertNoBoard(tab, where)
      }
    })
  }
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
