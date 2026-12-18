/**
 * The direct-reply oracle shared by black-box suites (docs/design/direct-reply.md): which completed
 * manager turns the log marks as a selected direct reply, and how a scripted input is admitted into
 * one model turn. Reads only the persisted session events a booted core-world exposes.
 */
import assert from 'node:assert/strict'

export const DIRECT_REPLY_ORACLE = Object.freeze({
  marker: 'plugin:fishball/direct-reply',
  turnStart: 'turn/start',
  turnEnd: 'turn/end',
  assistant: 'assistant/message',
  completed: 'completed',
  textBlock: 'text',
})
const O = DIRECT_REPLY_ORACLE

/** One scripted model step per text. */
export const step = (...texts) => texts.map((text) => ({ text }))
export const eventsOf = (journal, type) => journal.filter((event) => event.type === type)

/** The text blocks of every selected reply, in turn order; each marker must follow its turn's completion and name its terminal step. */
export function selectedReplies(journal) {
  return eventsOf(journal, O.marker).map(({ seq, data: { turn, assistantSeq } }) => {
    const ended = eventsOf(journal, O.turnEnd).find((event) => event.data.turn === turn)
    assert.equal(ended?.data.reason.kind, O.completed, 'only completed turns have a selection')
    const terminal = eventsOf(journal, O.assistant).filter((event) => event.data.turn === turn).at(-1)
    assert.ok(assistantSeq === terminal?.seq && assistantSeq < ended.seq && ended.seq < seq, 'selection follows completion and refers to its terminal step')
    return terminal.data.message.content.filter(({ type }) => type === O.textBlock).map(({ text }) => text)
  })
}

/**
 * Queues `scripts`, lets `steer()` admit one input, waits for idle and returns the model requests it caused.
 * @param h - a core-world handle; @param steer - `() => Promise` that admits the input.
 */
export async function admitScripted(h, sessionId, scripts, steer) {
  const before = (await h.call('requests', { sessionId })).length
  await h.call('queue', { sessionId, scripts })
  await steer()
  await h.call('idle', { sessionId })
  const requests = await h.call('requests', { sessionId, from: before })
  assert.ok(requests.length, 'the scripted input must reach a model turn')
  return requests
}
