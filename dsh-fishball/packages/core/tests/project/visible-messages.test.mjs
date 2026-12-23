// visibleMessages (owner, 2026-12-24), written by the test subagent from the requirements only: of a session's log, what the
// owner's conversation page shows as bubbles. One log with one event per equivalence class; the events have DSH's stored shape.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

const { visibleMessages } = await importBound(resolve(import.meta.dirname, '../../src/manager/direct-reply.js'))
const text = (value) => ({ type: 'text', text: value })
const TURN = 1

function log() {
  const events = []
  const add = (type, data, extra = {}) => { const seq = events.length + 1; events.push({ type, seq, time: 1000 + seq, data, ...extra }); return seq }
  const append = { surfaceOp: 'append' }
  return {
    events, add,
    user: (source, words) => add('user/message', { id: 'fbtest-' + words, role: 'user', source, content: [text(words)] }, append),
    result: (words, meta) => add('tool/result', { turn: TURN, step: 1, message: { id: 'fbtest-' + words, role: 'tool', toolCallId: words, source: { callId: words }, isError: false, content: [text(words)] }, ...(meta === undefined ? {} : { meta: { fishballMessage: meta } }) }, append),
    assistant: (step, content) => add('assistant/message', { turn: TURN, step, stream: [], message: { id: 'fbtest-a' + step, role: 'assistant', content } }, append),
  }
}

test('VISIBLE-EP the owner\'s own messages, message_user bubbles and marked final replies, oldest first; no thinking, tool output, unmarked step, other caller or wake', () => {
  const l = log()
  l.add('turn/start', { turn: TURN })
  const owner = l.user({ kind: 'user', rpcId: 'fbtest-rpc' }, 'owner words')
  l.user({ kind: 'user', rpcId: 'fbtest-rpc', principal: { kind: 'fbtest-other' } }, 'other caller')
  l.user({ kind: 'fishball-wake', version: 1, items: [{ seq: 1, origin: 'board', class: 'waking', source: 'fishball-taskboard', key: 'k', legacy: false, blocks: [0, 1] }] }, 'board wake')
  l.user({ kind: 'fishball-project-message', projectId: 'p_fbtest', fromSessionId: 'session-fbtest' }, 'main words')
  l.assistant(1, [text('unmarked step')])
  l.result('tool output')
  const bubble = l.result('shown', 'native bubble')
  const nested = l.add('tool/ptc-dispatch', { turn: TURN, rootCallId: 'r', parentCallId: 'r', subCallId: 's', name: 'message_user', isError: false, content: [text('shown')], meta: { fishballMessage: 'program bubble' } })
  const reply = l.assistant(2, [{ type: 'thinking', thinking: 'private thought', text: 'private thought' }, text('final reply')])
  l.add('turn/end', { turn: TURN, reason: { kind: 'completed' } })
  l.add('plugin:fishball/direct-reply', { turn: TURN, assistantSeq: reply }, { ignorable: true })
  const at = (seq) => l.events[seq - 1].time
  assert.deepEqual(visibleMessages(l.events).map(({ seq, at: time, speaker, text: words }) => ({ seq, at: time, speaker, text: words })), [
    { seq: owner, at: at(owner), speaker: 'owner', text: 'owner words' },
    { seq: bubble, at: at(bubble), speaker: 'project', text: 'native bubble' },
    { seq: nested, at: at(nested), speaker: 'project', text: 'program bubble' },
    { seq: reply, at: at(reply), speaker: 'project', text: 'final reply' },
  ])
})
