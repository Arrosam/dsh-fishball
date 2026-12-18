/**
 * P01 test world ops (child side of ../p01-role-instructions.test.mjs): the S04 task world
 * (../manager/task-brief-world.mjs: traced board create, stand-in task port, first turns, task role setup)
 * plus a complete capture of every conversation request as DSH hands it to the model adapter.
 *
 * The scripted model's digest (fake-llm) keeps tool names only; P01 compares the actual request text
 * (system prompt, dynamic contexts, tool descriptions and parameters) of main and task Sessions, so
 * this wrapper records the raw request options before answering them. Observation only: it changes
 * nothing the model sees.
 */
import { ops as s04Ops, prepare as s04Prepare } from '../manager/task-brief-world.mjs'
export { ready } from '../manager/task-brief-world.mjs'

const textOf = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return String(content ?? '')
  return content.map((block) => {
    if (block === null || block === undefined) return ''
    if (typeof block.text === 'string') return block.text
    if (block.content !== undefined) return textOf(block.content)
    return ''
  }).join('\n')
}

/** The request options captured per conversation request, in arrival order. */
export function ops(input) {
  const { model } = input
  const base = s04Ops(input)
  const captured = []
  let seq = 0
  const respond = model.respond
  model.respond = function (options) {
    if (!options?.purpose) {
      captured.push({
        seq: ++seq,
        sessionId: options.sessionId ?? null,
        system: String(options.system ?? ''),
        tools: (options.tools ?? []).map((tool) => ({
          name: tool.name,
          description: String(tool.description ?? ''),
          parameters: tool.parameters ?? null,
        })),
        messages: (options.messages ?? []).map((message) => ({
          role: message.role ?? null,
          source: message.source?.kind ?? null,
          text: textOf(message.content),
        })),
      })
    }
    return respond.call(this, options)
  }
  return {
    ...base,
    /** Every complete request of sessionId since global arrival index from (raw options, untruncated). */
    p01Requests: ({ sessionId, from = 0 }) => captured.filter((request) => request.sessionId === sessionId && request.seq > from),
    p01RequestCount: () => captured.length,
  }
}

export { s04Prepare as prepare }
