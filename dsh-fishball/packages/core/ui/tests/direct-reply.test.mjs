import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'
import { realUserText } from './support/user-text-sdk.mjs'

const F = {
  target: 'chat', bubble: 'data-fishball-message', legacyTool: 'message_user',
  start: 'turn/start', end: 'turn/end', assistant: 'assistant/message', call: 'tool/call',
  marker: 'plugin:fishball/direct-reply', dispatch: 'tool/ptc-dispatch-start',
  oldNative: 'Old native send.', oldPtc: 'Old nested send.', oldPrivate: 'Old private assistant text.',
  draft: 'New private draft.', stale: 'New attempt to use the retired tool.',
  final: ['**Build passed.**', '\nNo warnings.'],
  boundary: { version: 1, sessionId: NAV_PAGE.manager, afterSeq: 7, lastLegacyTurn: 2 },
}

// Replay the page's registered Definitions through DSH's assembler, not a second event parser.
function chatFor(page) {
  const { sdk: DSH } = realUserText()
  const registry = new DSH.ConversationEventRegistry({ effect: (mount) => mount() })
  for (const { definition, disposed } of page.log.conversationDefinitions) if (!disposed) registry.register(definition)
  const visible = new Map()
  const collect = (nodes) => { for (const node of nodes) visible.set(node.key, node); return [...visible.values()] }
  const create = () => ({
    empty: [], replace: ({ nodes }) => { visible.clear(); return collect(nodes) },
    apply: ({ upserts }) => collect(upserts),
  })
  const assembler = new DSH.ConversationNodeAssembler(registry, { entries: () => [{ target: F.target, create }] })
  assembler.activateTarget(F.target)
  return {
    replace(entries, hasMore = false) { assembler.replaceWindow(entries, hasMore); assembler.flush() },
    append(entries) { for (const entry of entries) { assembler.append(entry); assembler.flush() } },
    prepend(entries) { assembler.prepend(entries, false); assembler.flush() },
    replies(sessionId = NAV_PAGE.manager) {
      return [...visible.values()].filter(({ visibility }) => visibility !== 'hidden').flatMap((node) =>
        findAll(page.renderChatNode(node, sessionId), (view) => Object.hasOwn(view.props, F.bubble)).map(textOf))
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

async function projection(t, boundary) {
  const page = await navPage(t, {
    session: () => Response.json({ sessionId: NAV_PAGE.manager, directReply: boundary }),
    primitives: { MarkdownText: ({ text }) => text },
  })
  assert.deepEqual(page.log.errors, [], 'must mount the real page before exercising its chat projection')
  return chatFor(page)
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
