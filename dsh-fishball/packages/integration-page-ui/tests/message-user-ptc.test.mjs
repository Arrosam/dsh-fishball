import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { runInNewContext } from 'node:vm'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { LEGACY, LegacyPageHost } from './support/legacy-host.mjs'

const id = 'MSG-PTC'
const UI = Object.freeze({
  tool: 'message_user',
  // The message Definition's kind: since fe73df66 the page also registers a hidden-input Definition.
  kind: 'fishball-message',
  direct: 'tool/call',
  nested: 'tool/ptc-dispatch-start',
  settled: 'tool/ptc-dispatch',
  parent: 'program-call',
  directId: 'direct-message',
  nestedId: 'program-call:ptc:1',
  directText: 'Native **message**',
  nestedText: 'PTC **message**',
  blank: '  \t  ',
  bubbleAttr: 'data-fishball-message',
})

const HOST = Object.freeze({
  conversation: 'dsh-client-ui-conversation',
  runCode: 'run_code', result: 'tool/result', retryStep: 2,
  rejectedId: 'rejected-direct-message', secondNestedId: 'program-call:ptc:2',
  rejection: Object.freeze({ name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' }),
  rejectionText: 'Error: unknown tool "message_user": only `run_code` is callable directly — call `message_user` from inside a `run_code` program instead',
  approvalRejection: Object.freeze({ name: 'ApprovalError', code: 'APPROVAL_REJECTED' }),
  approvalRejectionText: 'Error: the user rejected tool "message_user"',
  programDescription: 'Send the update to the user',
  shown: JSON.stringify({ shown: true }),
})
const conversationClient = join(dshPackageDir(HOST.conversation), 'lib', 'client.js')
const sdkTest = { skip: !existsSync(conversationClient) && 'Installed DSH has no conversation client' }

/** The projection variant: the legacy message Definition and the Markdown text its bubble draws. */
class ProjectionHost extends LegacyPageHost {
  get definition() { return [...this.definitions].find((entry) => entry.kind === UI.kind && typeof entry.match?.[UI.direct] === 'function') }
  async mount() {
    await super.mount()
    assert.ok(this.definition && this.slots.has(UI.kind), 'Fishball page must register the legacy message projection and renderer')
    return this
  }
  renderBubble(node) {
    const [bubble] = findAll(this.render(node), ({ props }) => Object.hasOwn(props, UI.bubbleAttr))
    assert.ok(bubble, 'the chat slot must render a Fishball message bubble')
    const [markdown] = findAll([bubble], ({ props }) => Object.hasOwn(props, LEGACY.markdownAttr))
    assert.ok(markdown, 'the reply must delegate to the Markdown renderer')
    return textOf(markdown)
  }
  /** One started bubble for `event` through the host's start-match contract, or null. */
  bubbleOf(event) {
    const node = this.startNode(this.definition, event)
    return node && { id: node.id, text: this.renderBubble(node) }
  }
}
const openPage = (t) => ProjectionHost.open(t)

function event(type, data) { return { type, seq: 1, data: { turn: LEGACY.turn, step: LEGACY.step, name: UI.tool, ...data } } }

function direct(id, message) {
  return event(UI.direct, { callId: id, arguments: JSON.stringify({ message }) })
}

function nested(type, id, message) {
  return event(type, { parentCallId: UI.parent, subCallId: id, arguments: { message } })
}

caseTest(id, 'projection', 'message_user projects one ordinary or nested dispatch bubble, with no duplicates or blanks', async (t) => {
  const page = await openPage(t)
  assert.deepEqual(page.bubbleOf(direct(UI.directId, UI.directText)), { id: UI.directId, text: UI.directText })
  assert.deepEqual(page.bubbleOf(nested(UI.nested, UI.nestedId, UI.nestedText)), { id: UI.nestedId, text: UI.nestedText })
  assert.equal(page.bubbleOf(nested(UI.settled, UI.nestedId, UI.nestedText)), null, 'settlement must not start a duplicate bubble')
  assert.equal(page.bubbleOf(direct(UI.directId, UI.blank)), null, 'blank direct call must have no bubble')
  assert.equal(page.bubbleOf(nested(UI.nested, UI.nestedId, UI.blank)), null, 'blank nested call must have no bubble')
})

// DSH owns matching, replay, and incremental updates. The view sink only exposes the visible
// slot output; keeping hidden nodes in the assembler is not the same as rendering a bubble.
async function openConversation(t) {
  const file = conversationClient
  const require = createRequire(file)
  const modules = {
    '@deepseek-ai/cordis': require('@deepseek-ai/cordis'),
    '@deepseek-ai/dsh-client-store': { notifySubscribers: (listeners) => listeners.forEach(listener => listener()) },
    react: { createContext: () => ({}), memo: (view) => view, forwardRef: (view) => view },
    zod: require('zod'),
  }
  let sdk
  runInNewContext(await readFile(file, LEGACY.encoding), {
    window: { __ModuleLoader__: { load: ({ factory }) => { sdk = factory((name) => modules[name] ?? {}) } } },
  })
  const page = await openPage(t)
  const events = new sdk.ConversationEventRegistry({ effect: (mount) => mount() })
  t.after(events.register(page.definition))
  const target = page.definition.target
  const nodes = new Map()
  const nodeSnapshot = () => {
    const collect = (items) => {
      for (const node of items) nodes.set(node.key, node)
      return [...nodes.values()]
    }
    return {
      empty: [],
      replace: ({ nodes: replacement }) => { nodes.clear(); return collect(replacement) },
      apply: ({ upserts }) => collect(upserts),
    }
  }
  const assembler = new sdk.ConversationNodeAssembler(events, { entries: () => [{ target, create: nodeSnapshot }] })
  assembler.activateTarget(target)
  return {
    replay: (entries) => { assembler.replaceWindow(entries, false); assembler.flush() },
    append: (entry) => { assembler.append(entry); assembler.flush() },
    bubbles: () => [...nodes.values()].filter(node => node.visibility !== 'hidden')
      .map(node => ({ id: node.id, text: page.renderBubble(node) })),
  }
}

function sessionWindow() {
  let seq = 0
  const entry = (type, data, surface = {}) => ({ type: 'event', event: { type, seq: seq++, time: seq, data, ...surface } })
  const start = () => entry('turn/start', { turn: LEGACY.turn })
  const call = (name, callId, args, step = LEGACY.step) => entry(UI.direct, {
    turn: LEGACY.turn, step, name, callId, arguments: JSON.stringify(args),
  })
  const result = (started, text, error) => {
    const { event: { seq, data: { callId, turn, step } } } = started
    return entry(HOST.result, {
      turn, step,
      message: { id: callId + '-result', role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId,
        content: [{ type: 'text', text }], isError: error !== undefined },
      ...(error ? { error } : {}),
    }, { surfaceOp: 'append', sourceEventSeqs: [seq] })
  }
  const program = (ids, message, step = LEGACY.step) => {
    const code = ids.map(() => 'await tools.' + UI.tool + '(' + JSON.stringify({ message }) + ')').join('; ')
    const started = call(HOST.runCode, UI.parent, { code, description: HOST.programDescription }, step)
    const dispatches = ids.flatMap((subCallId) => {
      const payload = { rootCallId: UI.parent, parentCallId: UI.parent, subCallId, name: UI.tool, arguments: { message } }
      return [entry(UI.nested, payload), entry(UI.settled, { ...payload, isError: false, content: [{ type: 'text', text: HOST.shown }] })]
    })
    return [started, ...dispatches, result(started, '')]
  }
  return { call, result, program, start }
}

function nativeTranscript({ call, result }, outcome, error) {
  const started = call(UI.tool, UI.directId, { message: UI.directText })
  return [started, result(started, outcome, error)]
}

const nativeBubble = [{ id: UI.directId, text: UI.directText }]
const settledCases = [
  ['one successful native call', (window) => nativeTranscript(window, HOST.shown), nativeBubble],
  ['a dispatched native call refused by approval',
    (window) => nativeTranscript(window, HOST.approvalRejectionText, HOST.approvalRejection), nativeBubble],
  ['one successful nested call', ({ program }) => program([UI.nestedId], UI.nestedText),
    [{ id: UI.nestedId, text: UI.nestedText }]],
  ['a PTC-rejected direct send followed by the same nested send', ({ call, result, program }) => {
    const rejected = call(UI.tool, HOST.rejectedId, { message: UI.nestedText })
    return [rejected, result(rejected, HOST.rejectionText, HOST.rejection), ...program([UI.nestedId], UI.nestedText, HOST.retryStep)]
  }, [{ id: UI.nestedId, text: UI.nestedText }]],
  ['two successful nested calls with identical text', ({ program }) => program([UI.nestedId, HOST.secondNestedId], UI.nestedText),
    [UI.nestedId, HOST.secondNestedId].map(id => ({ id, text: UI.nestedText }))],
]
for (const [scenario, transcript, expected] of settledCases) {
  caseTest(id, scenario, 'renders the right number of message bubbles for ' + scenario, sdkTest, async (t) => {
    const page = await openConversation(t)
    const window = sessionWindow()
    const entries = [window.start(), ...transcript(window)]
    for (const entry of entries) page.append(entry)
    assert.deepEqual(page.bubbles(), expected, 'live transcript')
    page.replay(entries)
    assert.deepEqual(page.bubbles(), expected, 'replayed transcript')
    // Cold replay (a fresh page, as after reload) must agree without any live state.
    const cold = await openConversation(t)
    cold.replay(entries)
    assert.deepEqual(cold.bubbles(), expected, 'cold-replayed transcript')
  })
}
