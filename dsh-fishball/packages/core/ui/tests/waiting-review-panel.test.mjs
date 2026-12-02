// Mount Fishball's real dock; the Task Board child renderer is a recording stand-in.
import assert from 'node:assert/strict'
import test from 'node:test'
import { FORM, freeAnswers, freeBatch } from 'fishball-test-helpers/manager-question-cards'
import { edit, textOf } from 'fishball-test-helpers/react-shim'
import { askCard } from './support/ask-card.mjs'
import { PAGE_STREAM } from './support/page-stream.mjs'
import { uiPage } from './support/ui-page.mjs'

const UI = Object.freeze({ manager: 'test-waiting-manager', unrelated: 'test-unrelated-session', title: 'Waiting for you',
  toggle: 'data-fishball-asks-toggle', child: 'fishball.waiting.row', confirm: 'Confirm', approve: 'Approve' })
const REVIEW = Object.freeze({ source: 'fishball-taskboard', id: 'test-review', title: 'Audit the shipment totals', taskId: 'test-task', version: 3,
  review: { id: 'test-review', whatToReview: 'Check the ledger', resultSummary: 'All shipments recorded' } })
const ASK = askCard({ sessionId: FORM.sessionId, questions: freeBatch })
const QUESTION = freeBatch[0].question
const visibleText = (node) => typeof node === 'string' ? node : node.props.hidden ? '' : node.children.map(visibleText).join(' ')

async function mount(t, { renderer = false } = {}) {
  const passed = []
  const decisions = []
  const questionPosts = []
  const p = await uiPage(t, { prepareWorld(world) {
    world.route(FORM.answer, (call) => { questionPosts.push(call.json()); return { json: { ok: true } } }, { method: 'POST' })
  } })
  const owner = (sessionId) => ({ sessionId, renderSlot(name, props, filter) {
    if (!renderer) return null
    passed.push({ name, row: structuredClone(props.row), filter: structuredClone(filter) })
    return props.expanded === false ? null : p.world.React.createElement('button', { onClick: () => decisions.push(props.row.id) }, UI.approve)
  } })
  await p.mountAll(UI.manager, FORM.slot, owner(FORM.sessionId))
  await p.mountAll(UI.unrelated, FORM.slot, owner(FORM.otherSessionId))
  const buttons = (label) => p.nodes().filter((node) => node.tag === 'button' && node.props[UI.toggle] === undefined && visibleText(node).includes(label))
  const button = (label) => buttons(label)[0]
  async function press(node) {
    assert.ok(node?.props.onClick && !node.props.disabled, 'visible button is actionable')
    const element = { ...node, focus() {}, blur() {} }
    node.props.onClick({ currentTarget: element, target: element, preventDefault() {}, stopPropagation() {} })
    await p.settle()
  }
  return { ...p, passed, decisions, questionPosts, button, buttons, press,
    frame: (cards, rows) => p.deliver(PAGE_STREAM.topic.asks, { managerSessionId: FORM.sessionId, cards, rows }),
    async unfold() {
      const [toggle] = p.byHook(UI.toggle)
      assert.ok(toggle, 'Waiting for you is rendered')
      if (String(toggle.props['aria-expanded']) === 'false') await press(toggle)
    },
    async openRow(title) {
      await this.unfold()
      const row = button(title)
      assert.ok(row, 'an independent Waiting for you row exists for ' + title)
      if (String(row.props['aria-expanded']) === 'false') await press(row)
    },
  }
}

test('Waiting review and ask_user share one panel but each can be decided while the other is pending', async (t) => {
  const p = await mount(t, { renderer: true })
  await p.frame([ASK], [REVIEW])
  assert.equal(p.byHook(UI.toggle).filter((node) => textOf(node).includes(UI.title)).length, 1, 'one shared panel, only in Fishball chat')
  await p.openRow(REVIEW.title)
  assert.ok(p.passed.some(({ name, row, filter }) => name === UI.child && row.id === REVIEW.id && filter?.only === REVIEW.source), 'dispatch to the correct owner renderer')
  const approve = p.button(UI.approve)
  assert.ok(approve, 'the independent review decision is available')
  await p.press(approve)
  assert.deepEqual(p.decisions, [REVIEW.id])
  assert.deepEqual(p.questionPosts, [], 'no question request is sent by the review decision')

  await p.openRow(QUESTION)
  const field = p.nodes().find(({ tag }) => tag === 'textarea')
  assert.ok(field, 'the independent question is still answerable')
  edit(field, FORM.text)
  await p.settle()
  await p.press(p.button(UI.confirm))
  assert.deepEqual(p.questionPosts, [{ cards: [{ cardId: ASK.cardId, answers: freeAnswers }] }], 'no review belongs in the question batch, nor may it block submission')
  assert.deepEqual(p.decisions, [REVIEW.id])
  await p.frame([], [REVIEW])
  await p.unfold()
  assert.ok(p.button(REVIEW.title), 'answering the question does not remove the review')
  await p.frame([], [])
  assert.equal(p.byHook(UI.toggle).length, 0, 'a committed empty feed removes the panel')
})

test('Waiting review title is shown on a fresh page even without a child renderer', async (t) => {
  const p = await mount(t)
  await p.frame([], [REVIEW])
  await p.unfold()
  assert.equal(p.buttons(REVIEW.title).length, 1)
  assert.equal(p.byHook(UI.toggle).length, 1)
  await p.frame([], [REVIEW])
  assert.equal(p.buttons(REVIEW.title).length, 1, 'unchanged frames do not append duplicates')
})
