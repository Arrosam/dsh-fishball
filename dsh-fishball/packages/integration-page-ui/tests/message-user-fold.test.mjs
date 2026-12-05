import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { setImmediate as settle } from 'node:timers/promises'
import { findAll } from 'fishball-test-helpers/react-shim'
import { LEGACY, LegacyPageHost } from './support/legacy-host.mjs'

const id = 'MSG-FOLD'
const HOST = {
  nextTurn: LEGACY.turn + 1, toolCall: 'tool/call', send: 'message_user', callSeq: 12,
  attr: {
    kind: 'data-chat-flow-kind', part: 'data-chat-group-part', turn: 'data-chat-turn',
    process: 'data-turn-process', open: 'data-open', expanded: 'aria-expanded', hidden: 'hidden',
    group: 'data-step-process', activity: 'data-process-activity', body: 'data-step-process-body',
    pending: 'data-pending-steering', echo: 'data-submission-echo', bubble: 'data-fishball-message',
  },
}
const COPY = {
  prompt: 'Please look up the build status.', followup: 'Only tell me if it passed.',
  work: 'Checking the current build.', summary: 'The build has passed.', bubble: 'Build passed.',
  reasoning: 'Check the latest run.', group: 'Called tools', lookup: 'get_build_status',
  blank: ' \n\t ', markdown: '**Build passed.**',
}
const { attr } = HOST
const bubbleSelector = '[' + attr.bubble + ']'

/** The fold variant: each started node's rendered row placed in the transcript DOM, beside DSH's seats. */
class FoldHost extends LegacyPageHost {
  get main() { return this.dom.main }
  element(tag, attrs, text) { return this.dom.element(tag, attrs, text) }
  seat(kind, turn = LEGACY.turn, attrs = {}, text) {
    return this.element('div', { [attr.kind]: kind, [attr.turn]: String(turn), ...attrs }, text)
  }
  fragment(node) {
    if (typeof node === 'string') return this.element('span', {}, node)
    const dom = this.element(node.tag, node.props)
    dom.append(...node.children.map((child) => this.fragment(child)))
    return dom
  }
  /** Every Definition starting a visible node for `call` draws its row: a turn-level one in main, else in the process body. */
  deliver(call, processBody) {
    for (const definition of this.definitions) {
      const node = this.startNode(definition, call, call.data.callId)
      if (node === null) continue
      const rendered = this.render(node)
      assert.ok(findAll(rendered, (n) => n.tag === 'p').length, 'Reply did not delegate to Markdown presentation')
      const row = this.seat(node.kind, node.location.turn.turn)
      row.append(...rendered.map((n) => this.fragment(n)))
      ;(node.groupTree === 'turn' ? this.main : processBody).append(row)
    }
  }
}
const openPage = (t) => FoldHost.open(t)

const call = (message, seq = HOST.callSeq) => ({ type: HOST.toolCall, seq,
  data: { turn: LEGACY.turn, step: LEGACY.step, name: HOST.send, callId: 'call-' + seq, arguments: JSON.stringify({ message }) } })
const shown = (node) => node !== null && !node.hasAttribute(attr.hidden) && (node.parentElement === null || shown(node.parentElement))

function turn(page, message = COPY.markdown) {
  const { main } = page
  const seat = (...args) => page.seat(...args)
  const element = (...args) => page.element(...args)
  const input = seat('user', LEGACY.turn, {}, COPY.prompt)
  const reply = (text) => seat('assistant-step', LEGACY.turn, { [attr.part]: 'response' }, text)
  const work = reply(COPY.work)
  const answer = reply(COPY.summary)
  const reasoning = seat('assistant-step', LEGACY.turn, { [attr.part]: 'reasoning' }, COPY.reasoning)
  const group = element('div', { [attr.group]: '', [attr.turn]: String(LEGACY.turn) })
  const process = element('button', { [attr.activity]: 'tool', [attr.expanded]: 'false' }, COPY.group)
  const body = element('div', { [attr.body]: '', [attr.hidden]: 'until-found' })
  const tool = (name) => seat('tool-call', LEGACY.turn, {}, name)
  group.append(process, body)
  body.append(reasoning, tool(COPY.lookup))
  const native = element('button', { [attr.process]: String(LEGACY.turn) })
  const setOuter = (open) => { native.toggleAttribute(attr.open, open); native.setAttribute(attr.expanded, String(open)) }
  const start = () => main.append(input, work, group)
  const dispatch = () => {
    if (message === null) return
    body.append(tool(HOST.send))
    page.deliver(call(message), body)
  }
  const steer = () => main.append(seat('steering', LEGACY.turn, {}, COPY.followup))
  const finish = ({ interleaved = false, open = false, disabled = false } = {}) => {
    // A committed steering row forces the native outer control open without an actual disclosure.
    setOuter(open || interleaved)
    if (interleaved || disabled) native.setAttribute('disabled', '')
    if (interleaved) native.removeAttribute(attr.expanded)
    main.insertBefore(seat('turn-process'), work).append(native)
    main.append(answer)
  }
  return { dispatch, start, steer, finish, setOuter, work, answer, process }
}

function assertVisibleReply(page, { work, answer }, phase, { final = true } = {}) {
  const bubbles = page.main.querySelectorAll(bubbleSelector)
  assert.deepEqual(bubbles.filter(shown).map(row => row.querySelector('strong')?.textContent), [COPY.bubble],
    phase + ': the nonblank dispatched message is the one visible Markdown bubble')
  const replies = final ? [work, answer] : [work]
  assert.deepEqual(replies.filter(shown).map(row => row.textContent), [],
    phase + ': ordinary assistant Markdown must stay hidden when process was not expanded by the user')
}

for (const [placement, interleaved] of [['queued', false], ['steered', true]]) {
  for (const phase of ['model', 'tool']) {
    caseTest(id, placement + ' during ' + phase, 'message_user is the only visible reply with a ' + placement + ' follow-up during ' + phase, async (t) => {
      const page = await openPage(t)
      const fixture = turn(page)
      fixture.start()
      // During tool work the call is already dispatched; during model streaming it arrives later.
      if (phase === 'tool') fixture.dispatch()
      await settle()
      assert.equal(shown(fixture.work), false, 'streaming assistant text should start hidden')
      if (interleaved) {
        const echo = page.element('div', { [attr.pending]: 'true', [attr.echo]: 'true' }, COPY.followup)
        page.main.append(echo)
        await settle()
        assert.equal(shown(fixture.work), false, 'pending steering must not reveal streaming text')
        echo.remove()
        fixture.steer()
      }
      // DSH does not render a queued transcript echo; a new Turn claims it after this one closes.
      if (phase === 'model') fixture.dispatch()
      await settle()
      assertVisibleReply(page, fixture, 'running', { final: false })
      fixture.finish({ interleaved })
      if (!interleaved) page.main.append(page.seat('user', HOST.nextTurn, {}, COPY.followup))
      await settle()
      assert.equal(fixture.process.getAttribute(attr.expanded), 'false', 'Called tools remains collapsed')
      assertVisibleReply(page, fixture, 'settled')
    })
  }
  caseTest(id, placement + ' replay', 'message_user is the only visible reply when history reloads after a ' + placement + ' follow-up', async (t) => {
    const page = await openPage(t)
    const fixture = turn(page)
    fixture.start()
    fixture.dispatch()
    if (interleaved) fixture.steer()
    fixture.finish({ interleaved })
    if (!interleaved) page.main.append(page.seat('user', HOST.nextTurn, {}, COPY.followup))
    await settle()
    assertVisibleReply(page, fixture, 'replayed transcript')
  })
}

caseTest(id, '', 'explicitly expanding and collapsing the native process reveals and refolds assistant Markdown', async (t) => {
  const page = await openPage(t)
  const fixture = turn(page)
  fixture.start(); fixture.dispatch(); fixture.finish()
  await settle()
  assertVisibleReply(page, fixture, 'collapsed')
  fixture.setOuter(true)
  await settle()
  assert.ok([fixture.work, fixture.answer].every(shown), 'expanded process reveals both assistant replies')
  assert.equal(page.main.querySelectorAll(bubbleSelector).filter(shown).length, 1)
  fixture.setOuter(false)
  await settle()
  assertVisibleReply(page, fixture, 'recollapsed')
})

caseTest(id, '', 'updates reply visibility when the existing native control changes only aria-expanded', async (t) => {
  const page = await openPage(t)
  const fixture = turn(page)
  fixture.start(); fixture.dispatch(); fixture.steer(); fixture.finish({ interleaved: true })
  await settle()
  assertVisibleReply(page, fixture, 'forced open without a disclosure')

  // DSH may update whether a native control has expandable content without replacing it.
  const control = page.main.querySelector('button[' + attr.process + ']')
  control.setAttribute(attr.expanded, 'true')
  await settle()
  assert.ok([fixture.work, fixture.answer].every(shown), 'existing open control with expandable content reveals both replies')
  control.removeAttribute(attr.expanded)
  await settle()
  assertVisibleReply(page, fixture, 'disclosure absent again')
})

for (const [description, message] of [['no message_user call', null], ['only blank message_user', COPY.blank]]) {
  caseTest(id, description, 'keeps the native text fallback after steering with ' + description, async (t) => {
    const page = await openPage(t)
    const fixture = turn(page, message)
    fixture.start(); fixture.dispatch(); fixture.steer(); fixture.finish({ interleaved: true })
    await settle()
    assert.equal(page.main.querySelectorAll(bubbleSelector).length, 0, 'no visible message bubble was dispatched')
    assert.equal(shown(fixture.answer), true, 'native fallback reply remains visible')
  })
}

caseTest(id, '', 'preserves the native reveal on an ordinary stopped turn', async (t) => {
  const page = await openPage(t)
  const fixture = turn(page)
  fixture.start(); fixture.dispatch(); fixture.finish({ open: true, disabled: true })
  await settle()
  assert.ok([fixture.work, fixture.answer].every(shown), 'stopped process leaves its assistant replies visible')
  assert.equal(page.main.querySelectorAll(bubbleSelector).filter(shown).length, 1)
})
