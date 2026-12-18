import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { createReactShim, deferred, findAll, jsxRuntime, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'
import { realUserText } from './support/user-text-sdk.mjs'

const F = {
  target: 'chat', kind: 'fishball-message', bubble: 'data-fishball-message', legacyTool: 'message_user',
  start: 'turn/start', end: 'turn/end', assistant: 'assistant/message', call: 'tool/call',
  marker: 'plugin:fishball/direct-reply', dispatch: 'tool/ptc-dispatch-start',
  oldNative: 'Old native send.', oldPtc: 'Old nested send.', oldPrivate: 'Old private assistant text.',
  draft: 'New private draft.', stale: 'A current send without a settled result.',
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
  function replyNodes() {
    const snapshot = assembler.get(F.target)
    const nodes = nativeChat ? snapshot.order.map((key) => snapshot.nodes.get(key)) : [...visible.values()]
    return Array.from(nodes).filter(({ kind, visibility }) => kind === F.kind && visibility !== 'hidden')
  }
  return {
    replace(entries, hasMore = false) { assembler.replaceWindow(entries, hasMore); assembler.flush() },
    append(entries) { for (const entry of entries) { assembler.append(entry); assembler.flush() } },
    prepend(entries) { assembler.prepend(entries, false); assembler.flush() },
    replies(sessionId = NAV_PAGE.manager, nodes = replyNodes()) {
      return findAll(page.renderChatNodes(nodes, sessionId), ({ props }) => Object.hasOwn(props, F.bubble)).map(textOf)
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

function journalWriter() {
  let seq = 0
  return (type, data, surface) => ({ type: 'event', event: { type, seq: ++seq, time: seq, data, ...surface } })
}

function transcript() {
  const record = journalWriter()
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

const managerResponse = (boundary) => Response.json({ sessionId: NAV_PAGE.manager, directReply: boundary })

async function projection(t, boundary, nativeChat, pageOptions) {
  const page = await navPage(t, {
    session: () => managerResponse(boundary),
    primitives: { MarkdownText: ({ text }) => text },
    ...pageOptions,
  })
  assert.deepEqual(page.log.errors, [], 'must mount the real page before exercising its chat projection')
  return { ...chatFor(page, nativeChat), settle: page.settle }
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
  const record = journalWriter()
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
  // DSH still assembles its native history. Its nodes are not evidence of a visible
  // disclosure: the page presentation boundary is checked separately (U01).
  const flow = chat.flow()
  const kind = (node, value) => !Array.isArray(node) && node.kind === value
  const toolGroups = flow.filter(Array.isArray).flatMap((nodes) => nodes.filter((node) => node.kind === GROUPING.toolKind))
  assert.deepEqual(chat.replies(), turns.map(({ final }) => final), 'only complete final Markdown appears in bubbles')
  assert.equal(toolGroups.length, turns.reduce((count, { calls }) => count + calls.length, 0), 'actual tool rows remain in native activity groups')
  assert.ok(flow.filter((node) => kind(node, GROUPING.processKind)).length >= turns.length, 'the native group model still contains process nodes')
  assert.deepEqual(flow.filter((node) => kind(node, F.kind)).map((node) => node.location.turn.turn),
    turns.map(({ turn }) => turn), 'each bubble is a top-level reply of its own turn, not a member of a tool group')
  if (turns.length === GROUPING.turns.length) {
    const narration = flow.find((node) => kind(node, GROUPING.assistantKind)
      && node.data.blocks.some(({ text }) => text === GROUPING.narration))
    assert.ok(narration, 'between-call narration is still available as native process text, not a Fishball bubble')
    const { spec } = chat.processOf(narration.key)
    assert.ok(narration.anchorSeq < spec.answerAnchorSeq, 'native narration precedes the selected answer')
  }
}

test('chat tool grouping: short and long final Markdown are bubbles outside tool activity across turns', async (t) => {
  const boundary = { ...F.boundary, afterSeq: 0, lastLegacyTurn: 0 }
  const chat = await projection(t, boundary, true)
  const turns = coordinatorTurns()
  chat.replace([])
  for (const [index, turn] of turns.entries()) {
    chat.append(turn.opening)
    const previous = turns.slice(0, index).map(({ final }) => final)
    const [end, selection] = turn.closed
    for (const entry of [...turn.calls.flat(), ...turn.answer, end]) {
      chat.append([entry])
      assert.deepEqual(chat.replies(), previous, 'neither activity nor a completed turn alone publishes the last assistant text: ' + entry.event.type)
    }
    chat.append([selection])
    assertGrouping(chat, turns.slice(0, index + 1))
  }
  const reloaded = await projection(t, boundary, true)
  reloaded.replace(turns.flatMap(({ opening, calls, answer, closed }) => [...opening, ...calls.flat(), ...answer, ...closed]))
  assertGrouping(reloaded, turns)
})

const SEND = Object.freeze({
  turn: Object.freeze({ first: 1, next: 2, wake: 3, stopped: 4, fallback: 5 }),
  stop: Object.freeze({ kind: 'aborted', reason: { kind: 'user' } }),
  step: Object.freeze({ tool: 1, final: 2 }),
  nestedResult: 'tool/ptc-dispatch', program: 'run_code',
  first: '**Checking now.**',
  image: '![Build screenshot](</tmp/fbtest-artifacts/Build report (final).png>)',
  wake: '**Task board updated.**',
  duplicate: 'Same-turn final text is not a second reply.',
  fallback: '**An ordinary final reply.**',
  taskboard: Object.freeze({ kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-taskboard' }),
  owner: Object.freeze({ kind: 'user' }),
  userText: 'Check the build.', wakeText: 'Review the task board.',
  deliveryKey: 'fishballMessage',
  failed: 'Do not publish this rejected attempt.',
  blank: ' \t ',
  programArgs: '{}',
})

function messageTranscript() {
  const record = journalWriter()
  const append = { surfaceOp: 'append' }
  const text = (text) => ({ type: 'text', text })
  const stepEvent = (type, turn, step) => record(type, { turn, step })
  const assistant = (turn, step, content) => record(F.assistant, {
    turn, step, stream: [], message: { id: 'send-assistant-' + turn + '-' + step, role: 'assistant', source: GROUPING.modelSource, content },
  }, append)
  const opening = (turn, source = SEND.owner, input = SEND.userText) => [
    record(F.start, { turn }), record(GROUPING.user, { id: 'send-input-' + turn, role: 'user', source, content: [text(input)] }, append),
  ]
  const final = (turn, body, publish = false) => {
    const step = SEND.step.final
    const start = stepEvent(GROUPING.stepStart, turn, step)
    const terminal = assistant(turn, step, [text(body)])
    const closed = [start, terminal, stepEvent(GROUPING.stepEnd, turn, step), record(F.end, { turn, reason: { kind: 'completed' } })]
    if (publish) closed.push(record(F.marker, { turn, assistantSeq: terminal.event.seq }, { ignorable: true }))
    return closed
  }
  const call = (id, name, args) => ({ type: GROUPING.toolKind, id, name, arguments: args })
  const startTools = (turn, calls, prefix = []) => {
    const step = SEND.step.tool
    return [stepEvent(GROUPING.stepStart, turn, step), assistant(turn, step, [...prefix, ...calls]), ...calls.map(({ id, name, arguments: args }) =>
      record(F.call, { turn, step, callId: id, name, arguments: args }))]
  }
  const nativeResult = (turn, toolCallId, { body, shown, isError = false }) => record(GROUPING.result, {
    turn, step: SEND.step.tool,
    message: { id: 'send-result-' + toolCallId, role: 'tool', toolCallId, source: { callId: toolCallId }, isError,
      content: [text(JSON.stringify({ shown }))] },
    ...(body === undefined ? {} : { meta: { [SEND.deliveryKey]: body } }),
  }, append)
  const native = (turn, sends, options = {}) => {
    const open = opening(turn)
    const calls = sends.map(({ body }, index) => call('send-' + turn + '-' + index, F.legacyTool, JSON.stringify({ message: body })))
    const tools = startTools(turn, calls)
    const settlements = sends.map(({ body, shown = true, isError }, index) => nativeResult(turn, calls[index].id, {
      body: shown ? body : undefined, shown, isError,
    }))
    const close = [stepEvent(GROUPING.stepEnd, turn, SEND.step.tool), ...final(turn, options.final ?? SEND.duplicate, options.publish)]
    return { open, tools, settlements, close }
  }
  const { first, next, wake, stopped, fallback } = SEND.turn
  const firstTurn = native(first, [{ body: SEND.first }, { body: SEND.image }, { body: SEND.image }])
  const nextTurn = native(next, [{ body: SEND.image }])
  const wakeOpen = opening(wake, SEND.taskboard, SEND.wakeText)
  const program = call('send-program', SEND.program, SEND.programArgs)
  const programStart = startTools(wake, [program])
  const nested = { rootCallId: program.id, parentCallId: program.id, subCallId: program.id + ':ptc:1',
    name: F.legacyTool, arguments: { message: SEND.wake } }
  const nestedStart = record(F.dispatch, nested, { ignorable: true })
  const nestedResult = record(SEND.nestedResult, { ...nested, isError: false, content: [text(JSON.stringify({ shown: true }))],
    meta: { [SEND.deliveryKey]: SEND.wake } }, { ignorable: true })
  const wakeTurn = {
    open: wakeOpen, tools: [...programStart, nestedStart], settlements: [nestedResult],
    close: [nativeResult(wake, program.id, { shown: true }), stepEvent(GROUPING.stepEnd, wake, SEND.step.tool), ...final(wake, SEND.duplicate)],
  }
  const lookup = call('lookup-' + stopped, GROUPING.tool, SEND.programArgs)
  const stoppedTurn = {
    open: opening(stopped), tools: startTools(stopped, [lookup], [text(F.draft)]),
    settlements: [nativeResult(stopped, lookup.id, {})],
    close: [stepEvent(GROUPING.stepEnd, stopped, SEND.step.tool), record(F.end, { turn: stopped, reason: SEND.stop })],
  }
  const fallbackTurn = native(fallback, [{ body: SEND.failed, shown: false, isError: true }, { body: SEND.blank, shown: false }],
    { final: SEND.fallback, publish: true })
  return [firstTurn, nextTurn, wakeTurn, stoppedTurn, fallbackTurn]
}

const historyOf = (turns) => turns.flatMap(({ open, tools, settlements, close }) => [...open, ...tools, ...settlements, ...close])

test('message_user UI: every delivered Markdown bubble survives live appends, later turns and history refresh', async (t) => {
  const boundary = { ...F.boundary, afterSeq: 0, lastLegacyTurn: 0 }
  const chat = await projection(t, boundary, true)
  const turns = messageTranscript()
  const deliveries = [[SEND.first, SEND.image, SEND.image], [SEND.image], [SEND.wake], [null], [null, null]]
  const expected = [...deliveries.flat().filter((text) => text !== null), SEND.fallback]
  const visible = []
  chat.replace([])
  for (const [index, { open, tools, settlements, close }] of turns.entries()) {
    chat.append([...open, ...tools])
    assert.deepEqual(chat.replies(), visible, 'opening a later turn or starting a new call never changes existing bubbles')
    for (const [settlement, result] of settlements.entries()) {
      chat.append([result])
      const text = deliveries[index][settlement]
      if (text !== null) visible.push(text)
      assert.deepEqual(chat.replies(), visible, 'only a successful send adds a separate bubble, with exact Markdown')
    }
    for (const entry of close) {
      chat.append([entry])
      if (entry.event.type === F.marker) visible.push(SEND.fallback)
      assert.deepEqual(chat.replies(), visible, 'a send suppresses the same-turn final; only the selected fallback can appear')
    }
    if (close.at(-1).event.data.turn === SEND.turn.stopped) {
      const refreshed = await projection(t, boundary, true)
      refreshed.replace(historyOf(turns.slice(0, index + 1)))
      assert.deepEqual(refreshed.replies(), visible, 'refresh immediately after Stop preserves sent bubbles without fabricating an answer')
    }
  }
  assert.deepEqual(chat.replies(NAV_PAGE.other), [], 'another session cannot render the coordinator bubbles')
  const topLevel = chat.flow().filter((node) => !Array.isArray(node) && node.kind === F.kind && node.visibility !== 'hidden')
  assert.deepEqual(chat.replies(NAV_PAGE.manager, topLevel), expected, 'every rendered bubble is outside native tool activity')

  const reload = await projection(t, boundary, true)
  const entries = historyOf(turns)
  const firstResultIndex = entries.indexOf(turns[0].settlements[0])
  reload.replace(entries.slice(firstResultIndex), true)
  assert.deepEqual(reload.replies(), expected, 'settled Markdown remains available even when the call is on an earlier history page')
  reload.prepend(entries.slice(0, firstResultIndex))
  assert.deepEqual(reload.replies(), expected, 'loading the starts does not duplicate or reorder delivered bubbles')
})

test('message_user UI: already delivered bubbles remain visible while replacement history is checked', async (t) => {
  const boundary = { ...F.boundary, afterSeq: 0, lastLegacyTurn: 0 }
  const refresh = deferred()
  let checking = false
  let requests = 0
  const subscribers = new Set()
  const eventSource = {
    getSnapshot: () => ({ change: { kind: 'replace' } }),
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener) },
  }
  const chat = await projection(t, boundary, true, {
    prepare(_page, ctx) { ctx.sessions.binding = (id) => id === NAV_PAGE.manager ? { eventSource } : undefined },
    session() {
      if (!checking) return managerResponse(boundary)
      requests++
      return refresh.promise
    },
  })
  const entries = historyOf(messageTranscript())
  const published = [SEND.first, SEND.image, SEND.image, SEND.image, SEND.wake]
  const complete = [...published, SEND.fallback]
  chat.replace(entries)
  assert.deepEqual(chat.replies(), complete)

  checking = true
  chat.replace(entries)
  for (const notify of subscribers) notify()
  await chat.settle()
  assert.equal(requests, 1, 'replacing native history initiates a new cutoff lookup')
  // U06 D3 (2026-12-18): a replacement of the same Session's window on the same source keeps every reply
  // already shown, the selected direct fallback included, while the cutoff is rechecked.
  assert.deepEqual(chat.replies(), complete, 'the lookup hides neither settled sends nor the direct reply already shown')
  assert.deepEqual(chat.replies(NAV_PAGE.other), [], 'known settlements are still scoped to the manager')

  refresh.resolve(managerResponse(boundary))
  await chat.settle()
  assert.equal(requests, 1, 'the recheck is one lookup')
  assert.deepEqual(chat.replies(), complete, 'rechecking the cutoff keeps the transcript complete without re-sending messages')
})

test('message_user UI: a copied tool result from compaction is not a separate send', async (t) => {
  const chat = await projection(t, { ...F.boundary, afterSeq: 0, lastLegacyTurn: 0 })
  const [first] = messageTranscript()
  const entries = historyOf([first])
  const expected = [SEND.first, SEND.image, SEND.image]
  chat.replace(entries)
  assert.deepEqual(chat.replies(), expected)

  // Compaction can copy a tool result with its original presentation metadata.
  const original = first.settlements[0].event
  const seq = entries.at(-1).event.seq + 1
  const compacted = { type: 'event', event: { ...original, seq, time: seq,
    surfaceOp: { op: 'replace', startSeq: original.seq, endSeq: original.seq }, sourceEventSeqs: [original.seq] } }
  chat.append([compacted])
  assert.deepEqual(chat.replies(), expected)
  chat.replace([...entries, compacted])
  assert.deepEqual(chat.replies(), expected, 'history refresh must not re-deliver the compacted copy either')
})
