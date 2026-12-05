// Exercise rendered client controls against the standalone DSH's real owner routes.
// The scripted page holds the rendered frame while Fishball changes the board.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CODE, FAKE_CORE, FIXTURE, OWNER, PLUGIN_ID, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { row, sessionOf, setWorker, worker } from './system/cases.mjs'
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
  { label: 'Approve', route: AP.route, action: AP.action, from: STATUS.awaitingReview, to: STATUS.done, stale: [SEND_BACK.code.replaced] },
  { label: 'Send back', route: REVIEW.route, action: REVIEW.action, confirm: REVIEW.confirm, from: STATUS.awaitingReview, to: STATUS.todo, stale: [SEND_BACK.code.replaced] },
  { label: 'Drop', route: ROUTE.drop, action: Q.action.drop, confirm: Q.action.confirmDrop, from: STATUS.todo, to: STATUS.dropped, stale: [CODE.stale] },
  { label: 'Reopen', route: ROUTE.reopen, action: Q.action.reopen, confirm: Q.action.confirmReopen, from: STATUS.done, to: STATUS.todo, stale: [CODE.stale] },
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

const CHANGES = Object.freeze(['unrelated task edit', 'target task edit'])
for (const action of CASES) {
  for (const change of CHANGES) {
    const unrelated = change === CHANGES[0]
    caseTest('TBOWNER-STALE-DT', action.label + ' / ' + change, unrelated ? 'accepts the rendered action' : 'refuses without changing the latest task', { timeout: WAIT.testMs }, async (t) => {
      const tb = await world()
      try {
        const target = await prepare(tb, action)
        const otherId = await tb.addOne(FIXTURE.title('unrelated to ' + action.label))
        const rendered = await tb.board()
        const shown = taskOf(rendered, target.id)
        assert.equal(shown.status, action.from)

        const tab = await boardTab(t)
        const writes = []
        tab.answer(action.route, (call) => {
          const body = call.json()
          const reply = tb.post(call.path, body)
          writes.push({ method: call.method, body, reply })
          return reply
        })
        const click = await prepareClick(tab, await renderAction(tab, tb, rendered, shown, action), action)

        const editedId = unrelated ? otherId : target.id
        const newTitle = FIXTURE.title(change)
        if (!unrelated && action.from === STATUS.awaitingReview) await replaceReview(tb, target)
        else await tb.ok(TOOL.update, { id: editedId, title: newTitle })
        const latest = await tb.board()
        const current = taskOf(latest, target.id)
        assert.ok(latest.revision > rendered.revision, 'the board advanced without delivering a new frame')
        assert.equal(current.status, shown.status, 'the action is still eligible by status alone')
        if (unrelated) assert.deepEqual(current, shown, 'only the other task changed')
        else assert.ok(current.version > shown.version, 'the target version advanced')
        if (!unrelated && action.from === STATUS.awaitingReview) {
          assert.ok(shown.review?.id && current.review?.id, 'both submissions have review identities')
          assert.notEqual(current.review.id, shown.review.id, 'the new review supersedes the displayed one')
          assert.equal(current.review.whatToReview, REVIEW.replacement.whatToReview)
          assert.equal(current.review.howToVerify, REVIEW.replacement.howToVerify)
        } else assert.equal(taskOf(latest, editedId).title, newTitle)

        assert.equal(writes.length, 0, 'rendering and entering text do not submit the action')
        await click()
        assert.equal(writes.length, 1, 'the rendered action reaches the owner route')
        const [{ method, body, reply }] = writes
        const answer = await reply
        assert.equal(method, ROUTE.post)
        // Send back needs no expectedVersion (V3); the client may still send it, so it is not compared there.
        const { expectedVersion: _ignored, ...sendBackBody } = body
        assert.deepEqual(action.route === REVIEW.route ? sendBackBody : body, {
          taskId: shown.id, ...(action.route === REVIEW.route ? {} : { expectedVersion: shown.version }),
          ...(action.from === STATUS.awaitingReview ? { reviewId: shown.review.id } : {}),
          ...(action.route === REVIEW.route ? { feedback: REVIEW.feedback } : {}),
          ...(action.route === ROUTE.reopen ? { instruction: Q.copy.instruction } : {}),
        }, 'owner action sends the task and freshness values from the displayed snapshot')
        const after = await tb.board()
        if (unrelated) {
          assert.deepEqual([answer.status, answer.json?.ok], [ROUTE.status.ok, true], answer.text)
          assert.equal(taskOf(after, target.id).status, action.to)
          assert.deepEqual(taskOf(after, otherId), taskOf(latest, otherId), 'the unrelated edit survives the owner action')
        } else {
          assert.deepEqual([answer.status, answer.json?.ok], [ROUTE.status.conflict, false], answer.text)
          assert.ok(action.stale.includes(answer.json?.code), 'refused with ' + action.stale.join(' or ') + ': ' + answer.text)
          assert.deepEqual(taskOf(after, target.id), current, 'the latest task and its review remain intact')
        }
      } finally { await tb.retire() }
    })
  }
}

for (const change of CHANGES) {
  const unrelated = change === CHANGES[0]
  const outcome = unrelated ? 'Drop succeeds without undoing the unrelated edit' : 'Drop is stale without undoing the target edit'
  row(world, 'TBOWNER-STALE-ST', change + ' during Drop', outcome + ' when the edit commits during the worker stop', async (tb) => {
    const id = await openTask(tb, 'drop while task is edited', STATUS.inProgress)
    const editedId = unrelated ? await tb.addOne(FIXTURE.title('unrelated to held Drop')) : id
    const before = await tb.board()
    const target = taskOf(before, id)
    const [{ bindingId, sessionId, targetId }] = target.sessions
    const body = { taskId: id, expectedVersion: target.version }
    const title = FIXTURE.title('latest title during Drop')
    await tb.call('coreSessionOps', { sessionId, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
    const pending = drop(tb, body)
    try {
      assert.ok(await until(() => tb.call('coreSessionOpsHeld'), WAIT.untilMs, WAIT.pollMs), 'the Drop reached its held session stop')
      await tb.ok(TOOL.update, { id: editedId, title })
      const during = await tb.board()
      const current = taskOf(during, id)
      assert.ok(during.revision > before.revision, 'the edit committed before the stop returned')
      assert.equal(taskOf(during, editedId).title, title)
      assert.equal(current.status, target.status, 'Drop remains eligible by status alone')
      if (unrelated) assert.deepEqual(current, target, 'the Drop target is unchanged')
      else assert.ok(current.version > body.expectedVersion, 'the Drop’s version is now stale')
    } finally {
      await tb.call('coreSessionOpsRelease')
      await pending
    }
    const answer = await pending
    if (unrelated) dropAnswer(answer, id)
    else {
      refusedRoute(answer, ROUTE.status.conflict, CODE.stale)
      assert.equal(answer.json?.field, OWNER.field.expectedVersion, answer.text)
      assert.deepEqual(answer.json?.sessions, [{ bindingId, sessionId, targetId, outcome: OWNER.outcome.released }],
        'the stale Drop reports the worker it stopped and released')
    }
    const after = await tb.board()
    assert.equal(taskOf(after, editedId).title, title, 'the committed edit survives the Drop')
    // Handling the worker can still stand; a stale Drop must not apply the obsolete status change.
    assert.equal(taskOf(after, id).status, unrelated ? STATUS.dropped : target.status)
  })
}