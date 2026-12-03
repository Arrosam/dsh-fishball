import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { createReactShim, findAll, jsxRuntime, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'
import { realUserText } from './support/user-text-sdk.mjs'

const F = {
  target: 'chat', kind: 'fishball-message', bubble: 'data-fishball-message', legacyTool: 'message_user',
  start: 'turn/start', end: 'turn/end', assistant: 'assistant/message', call: 'tool/call',
  marker: 'plugin:fishball/direct-reply', dispatch: 'tool/ptc-dispatch-start',
  oldNative: 'Old native send.', oldPtc: 'Old nested send.', oldPrivate: 'Old private assistant text.',
  draft: 'New private draft.', stale: 'New attempt to use the retired tool.',
  final: ['**Build passed.**', '\nNo warnings.'],
  boundary: { version: 1, sessionId: NAV_PAGE.manager, afterSeq: 7, lastLegacyTurn: 2 },
}

// Replay the page's registered Definitions through DSH's assembler, not a second event parser.
function chatFor(page, nativeChat = false) {
  const { sdk: DSH } = realUserText()
  const registry = new DSH.ConversationEventRegistry({ effect: (mount) => mount() })
  for (const { definition, disposed } of page.log.conversationDefinitions) if (!disposed) registry.register(definition)
  const visible = new Map()
  const collect = (nodes) => { for (const node of nodes) visible.set(node.key, node); return [...visible.values()] }
  const create = () => ({
    empty: [], replace: ({ nodes }) => { visible.clear(); return collect(nodes) },
    apply: ({ upserts }) => collect(upserts),
  })
  const [views, groups] = nativeChat ? nativeDefinitions(registry) : [{ entries: () => [{ target: F.target, create }] }]
  const assembler = new DSH.ConversationNodeAssembler(registry, views, groups)
  assembler.activateTarget(F.target)
  return {
    replace(entries, hasMore = false) { assembler.replaceWindow(entries, hasMore); assembler.flush() },
    append(entries) { for (const entry of entries) { assembler.append(entry); assembler.flush() } },
    prepend(entries) { assembler.prepend(entries, false); assembler.flush() },
    replies(sessionId = NAV_PAGE.manager) {
      const snapshot = assembler.get(F.target)
      const nodes = nativeChat ? snapshot.order.map((key) => snapshot.nodes.get(key)) : [...visible.values()]
      return Array.from(nodes).filter(({ kind, visibility }) => kind === F.kind && visibility !== 'hidden').flatMap((node) =>
        findAll(page.renderChatNode(node, sessionId), (view) => Object.hasOwn(view.props, F.bubble)).map(textOf))
    },
    processOf(key) { return assembler.get(F.target).nodes.processSource(key).getSnapshot() },
    flow() {
      const snapshot = assembler.get(F.target)
      const grouped = assembler.grouped(F.target)
      const describe = ({ key }) => snapshot.nodes.get(key)
      return Array.from(grouped.entries, (entry) => entry.kind === 'node' ? describe(entry)
        : Array.from(grouped.groupSource(entry.key).getSnapshot().members, describe))
    },
  }
}

function transcript() {
  let seq = 0
  const record = (type, data, surface) => ({ type: 'event', event: { type, seq: ++seq, time: seq, data, ...surface } })
  const start = (turn) => record(F.start, { turn })
  const end = (turn) => record(F.end, { turn, reason: { kind: 'completed' } })
  const assistant = (turn, step, ...parts) => record(F.assistant, {
    turn, step, stream: [], message: { id: 'assistant-' + turn + '-' + step, role: 'assistant', content: parts.map((text) => ({ type: 'text', text })) },
  }, { surfaceOp: 'append' })
  const directCall = (turn, text) => record(F.call, { turn, step: 1, name: F.legacyTool, callId: 'call-' + turn, arguments: JSON.stringify({ message: text }) })
  const legacy = [start(1), directCall(1, F.oldNative), record(F.dispatch, {
    rootCallId: 'program', parentCallId: 'program', subCallId: 'program:1', name: F.legacyTool, arguments: { message: F.oldPtc },
  }), end(1), start(2), assistant(2, 1, F.oldPrivate), end(2)]
  const current = [start(3), assistant(3, 1, F.draft), directCall(3, F.stale), assistant(3, 2, ...F.final)]
  const settlement = [end(3), record(F.marker, { turn: 3, assistantSeq: current.at(-1).event.seq })]
  return { legacy, current, settlement }
}

async function projection(t, boundary, nativeChat) {
  const page = await navPage(t, {
    session: () => Response.json({ sessionId: NAV_PAGE.manager, directReply: boundary }),
    primitives: { MarkdownText: ({ text }) => text },
  })
  assert.deepEqual(page.log.errors, [], 'must mount the real page before exercising its chat projection')
  return chatFor(page, nativeChat)
}

test('direct reply UI: legacy sends and one selected final survive live updates, reload and paging', async (t) => {
  const chat = await projection(t, F.boundary)
  const { legacy, current, settlement } = transcript()
  const old = [F.oldNative, F.oldPtc]
  chat.replace(legacy)
  assert.deepEqual(chat.replies(), old, 'historical tool sends show, historical private text does not')
  chat.append(current)
  assert.deepEqual(chat.replies(), old, 'neither drafts nor stale tool calls can flash before completion')
  chat.append(settlement)
  const reply = chat.replies().at(-1)
  assert.match(reply, /\*\*Build passed\.\*\*[\s\S]*No warnings\./, 'both final blocks reach the Markdown renderer in order')
  assert.deepEqual(chat.replies(), [...old, reply], 'the final appears once')
  assert.deepEqual(chat.replies(NAV_PAGE.other), [], 'the same event shapes cannot add Fishball bubbles in another session')

  const reloaded = await projection(t, F.boundary)
  reloaded.replace(settlement, true)
  assert.deepEqual(reloaded.replies(), [], 'an unresolved selection cannot show a bubble from a partial page')
  reloaded.prepend([...legacy, ...current])
  assert.deepEqual(reloaded.replies(), [...old, reply], 'loading the relevant history restores the same transcript')
})

test('direct reply UI: an unverified cutover cannot expose ambiguous history', async (t) => {
  const chat = await projection(t, null)
  const { legacy, current, settlement } = transcript()
  chat.replace([...legacy, ...current, ...settlement])
  assert.deepEqual(chat.replies(), [])
})

const GROUPING = Object.freeze({
  host: '@deepseek-ai/dsh-client-ui-chat', bundle: 'lib/client.js', store: '@deepseek-ai/dsh-client-store',
  turns: Object.freeze([1, 2]), stepStart: 'step/start', stepEnd: 'step/end', result: 'tool/result',
  user: 'user/message', tool: 'private_skill_list', toolKind: 'tool-call', assistantKind: 'assistant-step',
  processKind: 'turn-process', modelSource: { provider: 'fbtest', model: 'coordinator' }, narration: 'I found the local skills. Next I will verify the schedule.',
  short: '**Ready.**',
  long: ['## Coordinator report',
    'I checked the workspace, reviewed the build output, and compared the current schedule with the previous run. No follow-up jobs were left queued.',
    '- **Workspace:** unchanged.\n- **Build:** passed, including the tests that had previously timed out.\n- **Schedule:** next run remains as configured.',
    '```text\nworkspace: clean\nbuild: passed\nschedule: unchanged\n```',
    'The report is complete. **No outstanding issues.**',
  ].join('\n\n'),
})

// Mount the SDK's own definitions and group tree. Stop before the browser-only slots mount;
// only the plugin's store notification and React bindings are shimmed.
function nativeDefinitions(events) {
  const page = createBrowserSandbox({ lang: 'en', baseURI: NAV_PAGE.baseURI })
  const bundle = path.join(DSH_RUNTIME, GROUPING.host, GROUPING.bundle)
  page.run(fs.readFileSync(bundle, 'utf8'), bundle)
  const { React } = createReactShim()
  const modules = {
    react: React, 'react/jsx-runtime': jsxRuntime(React),
    [GROUPING.store]: {
      createSnapshotStore: (value) => ({ getSnapshot: () => value }),
      notifySubscribers: (listeners) => { for (const listener of listeners) listener() },
    },
  }
  const load = Object.assign((id) => modules[id] ?? {}, { asset: (id) => id })
  const chat = page.registrations.find(({ id }) => id === GROUPING.host).factory(load)
  const views = []
  const groups = []
  const ready = new Error('fbtest: chat registries installed')
  try {
    chat.apply({
      effect() {},
      uiConversation: { events, views: { register: (def) => views.push(def) }, groups: { register: (def) => groups.push(def) } },
      uiSession: { provide() { throw ready } },
    })
  } catch (error) { if (error !== ready) throw error }
  assert.ok(views.some(({ target }) => target === F.target) && groups.some(({ target }) => target === F.target))
  return [{ entries: () => views }, { entries: () => groups, forTarget: (target) => groups.find((def) => def.target === target) }]
}

function coordinatorTurns() {
  let seq = 0
  const record = (type, data, surface = {}) => ({ type: 'event', event: { type, seq: ++seq, time: seq, data, ...surface } })
  const append = { surfaceOp: 'append' }
  const text = (text) => ({ type: 'text', text })
  const modelStep = (turn, step, content) => record(F.assistant, {
    turn, step, stream: [], message: { id: 'assistant-' + turn + '-' + step, role: 'assistant', source: GROUPING.modelSource, content },
  }, append)
  function callStep(turn, step, prose) {
    const call = { id: 'call-' + turn + '-' + step, name: GROUPING.tool, arguments: '{}' }
    return [record(GROUPING.stepStart, { turn, step }),
      modelStep(turn, step, [...(prose ? [text(prose)] : []), { type: GROUPING.toolKind, ...call }]),
      record(F.call, { turn, step, callId: call.id, name: call.name, arguments: call.arguments }),
      record(GROUPING.result, { turn, step, message: { id: 'result-' + call.id, role: 'tool', source: { callId: call.id }, content: [] } }, append),
      record(GROUPING.stepEnd, { turn, step })]
  }
  return GROUPING.turns.map((turn, index) => {
    const opening = [record(F.start, { turn }), record(GROUPING.user, {
      id: 'owner-' + turn, role: 'user', source: { kind: 'user' }, content: [text('Check the workspace.')],
    }, append)]
    const calls = [callStep(turn, 1), ...(index === 0 ? [] : [callStep(turn, 2, GROUPING.narration)])]
    const step = calls.length + 1
    const final = index === 0 ? GROUPING.short : GROUPING.long
    const terminalStart = record(GROUPING.stepStart, { turn, step })
    const terminal = modelStep(turn, step, [text(final)])
    const answer = [terminalStart, terminal, record(GROUPING.stepEnd, { turn, step })]
    const closed = [record(F.end, { turn, reason: { kind: 'completed' } }),
      record(F.marker, { turn, assistantSeq: terminal.event.seq }, { ignorable: true })]
    return { turn, opening, calls, answer, closed, final }
  })
}

function assertGrouping(chat, turns) {
  const flow = chat.flow()
  const kind = (node, value) => !Array.isArray(node) && node.kind === value
  const toolGroups = flow.filter(Array.isArray).flatMap((nodes) => nodes.filter((node) => node.kind === GROUPING.toolKind))
  assert.deepEqual(chat.replies(), turns.map(({ final }) => final), 'only complete final Markdown appears in bubbles')
  assert.equal(toolGroups.length, turns.reduce((count, { calls }) => count + calls.length, 0), 'actual tool rows remain in native activity groups')
  assert.ok(flow.filter((node) => kind(node, GROUPING.processKind)).length >= turns.length, 'the native process disclosure is retained')
  assert.deepEqual(flow.filter((node) => kind(node, F.kind)).map((node) => node.location.turn.turn),
    turns.map(({ turn }) => turn), 'each bubble is a top-level reply of its own turn, not a member of a tool group')
  if (turns.length === GROUPING.turns.length) {
    const narration = flow.find((node) => kind(node, GROUPING.assistantKind)
      && node.data.blocks.some(({ text }) => text === GROUPING.narration))
    assert.ok(narration, 'between-call narration is still available as native process text, not a Fishball bubble')
    const { spec } = chat.processOf(narration.key)
    assert.ok(narration.anchorSeq < spec.answerAnchorSeq, 'between-call narration remains before the folded process boundary')
  }
}

test('chat tool grouping: short and long final Markdown are bubbles outside tool activity across turns', async (t) => {
  const boundary = { ...F.boundary, afterSeq: 0, lastLegacyTurn: 0 }
  const chat = await projection(t, boundary, true)
  const turns = coordinatorTurns()
  chat.replace([])
  for (const [index, turn] of turns.entries()) {
    chat.append(turn.opening)
    for (const call of turn.calls) {
      chat.append(call)
      assert.deepEqual(chat.replies(), turns.slice(0, index).map(({ final }) => final), 'a later tool call does not demote an earlier turn or publish interim text')
    }
    chat.append(turn.answer)
    assert.deepEqual(chat.replies(), turns.slice(0, index).map(({ final }) => final), 'a settled step is not yet a completed reply')
    chat.append(turn.closed)
    assertGrouping(chat, turns.slice(0, index + 1))
  }
  const reloaded = await projection(t, boundary, true)
  reloaded.replace(turns.flatMap(({ opening, calls, answer, closed }) => [...opening, ...calls.flat(), ...answer, ...closed]))
  assertGrouping(reloaded, turns)
})
