// Exercise rendered client controls against the standalone DSH's real owner routes (the R3 owner stale / version
// refusals): the scripted page holds the rendered frame while Fishball changes the board; and a Drop whose worker stop
// is held while an edit commits.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CODE, FAKE_CORE, FIXTURE, OWNER, PLUGIN_ID, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { inputs, row, sessionOf, setWorker } from './system/cases.mjs'
import { closedTask, drop, dropAnswer, openTask, refusedRoute } from './system/owner.mjs'
import { sharedWorld } from './system/world.mjs'
import { AP, Q, TASKBOARD } from './view/constants.mjs'
import { boardTab } from './view/page.mjs'
import { openCompleted } from './view/board-readers.mjs'

const world = sharedWorld('tb-owner-stale')
const REVIEW = Object.freeze({
  slot: 'fishball.waiting.row',
  action: 'send-back', confirm: 'confirm-send-back', route: SEND_BACK.route,
  feedback: 'Please reconcile the omitted report line',
  replacement: Object.freeze({ whatToReview: 'Check the revised report', howToVerify: 'Match its rows to the new totals' }),
})
// V3 (the lead, 2026-12-04): both review decisions check the review id before Approve's expectedVersion, so a newer
// review is REVIEW_REPLACED for each.
const CASES = Object.freeze([
  { label: 'Approve', route: AP.route, action: AP.action, from: STATUS.awaitingReview, stale: [SEND_BACK.code.replaced] },
  { label: 'Send back', route: REVIEW.route, action: REVIEW.action, confirm: REVIEW.confirm, from: STATUS.awaitingReview, stale: [SEND_BACK.code.replaced] },
  { label: 'Drop', route: ROUTE.drop, action: Q.action.drop, confirm: Q.action.confirmDrop, from: STATUS.todo, stale: [CODE.stale] },
  { label: 'Reopen', route: ROUTE.reopen, action: Q.action.reopen, confirm: Q.action.confirmReopen, from: STATUS.done, stale: [CODE.stale] },
])
const taskOf = (board, id) => board.tasks.find((task) => task.id === id)

async function prepare(tb, { label, from }) {
  if (from === STATUS.done) return { id: await closedTask(tb, label, from) }
  if (from !== STATUS.awaitingReview) return { id: await openTask(tb, label, from) }
  const id = await openTask(tb, label, STATUS.inProgress)
  const [{ sessionId: session }] = (await tb.task(id)).sessions
  await tb.ok(TOOL.update, { id, status: from, review: AUTHORED.review })
  return { id, session }
}

async function renderAction(tab, tb, board, task, action) {
  await tab.deliver(board)
  const card = () => tab.byAttr(Q.hook.task, task.id)
  if (action.from === STATUS.done) await openCompleted(tab)
  if (action.route !== REVIEW.route) return card

  // Send back is in the published Waiting for you review slot, not on the sidebar card.
  const rows = await tb.call('coreWaitingRows', { source: PLUGIN_ID })
  const row = rows.find(({ taskId }) => taskId === task.id)
  assert.ok(row?.review?.id, 'the waiting row has a review identity')
  assert.equal(row.review.id, task.review?.id, 'the waiting row shows the review from the board snapshot')
  const { world: page } = tab
  const entry = page.entries(REVIEW.slot).find(({ options }) => options.id === TASKBOARD.moduleId)
  assert.ok(entry, 'registered waiting review slot')
  page.shim.mount(REVIEW.slot, () => page.renderEntry(entry, { row, expanded: true, stale: false }))
  await tab.settle()
  return () => page.shim.treeOf(REVIEW.slot)
}

async function prepareClick(tab, nodes, { action, confirm }) {
  const press = (name) => {
    const [button] = tab.action(name, nodes())
    assert.ok(button && !button.props.disabled, name + ' is actionable on the displayed snapshot')
    return tab.press(button, name)
  }
  if (!confirm) return () => press(action)
  await press(action)
  if (confirm === Q.action.confirmReopen) await tab.type(tab.byAttr(Q.hook.reopenInput, undefined, nodes())[0], Q.copy.instruction)
  if (confirm === REVIEW.confirm) await tab.type(findAll(nodes(), (node) => node.tag === 'textarea')[0], REVIEW.feedback)
  return () => press(confirm)
}

async function replaceReview(tb, { id, session }) {
  // Rework retires the old review. Submit new evidence once the same worker is idle again.
  await setWorker(tb, session, { running: true })
  await tb.taskWhen(id, (task) => task.status === STATUS.inProgress, 'worker resumes work')
  await setWorker(tb, session, { running: false })
  await tb.taskWhen(id, (task) => sessionOf(task, session)?.state === SESSION_STATE.idle, 'worker is idle again')
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview, review: REVIEW.replacement })
}

// The rendered body itself (the displayed task version and review id) is the view tests' (view/owner-action-cases.mjs,
// view/approve-cases.mjs); here the real owner route refuses that displayed snapshot once the target task moved on.
for (const action of CASES) {
  caseTest('TBOWNER-STALE-DT', action.label + ' / target task edit', 'refuses without changing the latest task', { timeout: WAIT.testMs }, async (t) => {
    const tb = await world()
    try {
      const target = await prepare(tb, action)
      const rendered = await tb.board()
      const shown = taskOf(rendered, target.id)
      assert.equal(shown.status, action.from)
      const tab = await boardTab(t)
      const writes = []
      tab.answer(action.route, (call) => {
        const reply = tb.post(call.path, call.json())
        writes.push(reply)
        return reply
      })
      const click = await prepareClick(tab, await renderAction(tab, tb, rendered, shown, action), action)
      if (action.from === STATUS.awaitingReview) await replaceReview(tb, target)
      else await tb.ok(TOOL.update, { id: target.id, title: FIXTURE.title('target task edit') })
      const current = taskOf(await tb.board(), target.id)
      assert.equal(current.status, shown.status, 'the action is still eligible by status alone')
      assert.ok(current.version > shown.version, 'the target version advanced')
      if (action.from === STATUS.awaitingReview) assert.notEqual(current.review?.id, shown.review.id, 'the new review supersedes the displayed one')
      assert.equal(writes.length, 0, 'rendering and entering text do not submit the action')
      await click()
      assert.equal(writes.length, 1, 'the rendered action reaches the owner route')
      const answer = await writes[0]
      assert.deepEqual([answer.status, answer.json?.ok], [ROUTE.status.conflict, false], answer.text)
      assert.ok(action.stale.includes(answer.json?.code), 'refused with ' + action.stale.join(' or ') + ': ' + answer.text)
      assert.deepEqual(taskOf(await tb.board(), target.id), current, 'the latest task and its review remain intact')
    } finally { await tb.retire() }
  })
}

row(world, 'TBOWNER-STALE-ST', 'edit during Drop', 'an edit that commits while the Drop\'s worker stop is held: of another task, the Drop succeeds without undoing it; of the target task, the Drop is 409 stale field expectedVersion, reports the worker it stopped and released, and leaves the task\'s status and the edit as they are', async (tb) => {
  await inputs([['unrelated task edit', true], ['target task edit', false]], async (label, unrelated) => {
    const id = await openTask(tb, 'drop while task is edited', STATUS.inProgress)
    const editedId = unrelated ? await tb.addOne(FIXTURE.title('unrelated to held Drop')) : id
    const target = await tb.task(id)
    const [{ bindingId, sessionId, targetId }] = target.sessions
    const title = FIXTURE.title('latest title during Drop')
    await tb.call('coreSessionOps', { sessionId, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
    const pending = drop(tb, { taskId: id, expectedVersion: target.version })
    try {
      assert.ok(await until(() => tb.call('coreSessionOpsHeld'), WAIT.untilMs, WAIT.pollMs), 'the Drop reached its held session stop')
      await tb.ok(TOOL.update, { id: editedId, title })
      assert.equal((await tb.task(id)).status, target.status, 'Drop remains eligible by status alone')
    } finally { await tb.call('coreSessionOpsRelease') }
    const answer = await pending
    if (unrelated) dropAnswer(answer, id)
    else {
      refusedRoute(answer, ROUTE.status.conflict, CODE.stale)
      assert.equal(answer.json?.field, OWNER.field.expectedVersion, answer.text)
      assert.deepEqual(answer.json?.sessions, [{ bindingId, sessionId, targetId, outcome: OWNER.outcome.released }], 'the stale Drop reports the worker it stopped and released')
    }
    assert.equal((await tb.task(editedId)).title, title, 'the committed edit survives the Drop')
    // Handling the worker can still stand; a stale Drop must not apply the obsolete status change.
    assert.equal((await tb.task(id)).status, unrelated ? STATUS.dropped : target.status)
  })
})
