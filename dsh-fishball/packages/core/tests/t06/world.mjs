/**
 * T06 world ops (child side of ../t06-attachments.test.mjs): the S04 world (../manager/task-brief-world.mjs: the board's
 * taskSessions.create through a traced board row, the stand-in task port, first turns, request digests) plus what T06
 * needs to carry REAL attachments: DSH's own attachment store (`attachments`, dsh-attachment-local in the booted profile)
 * saves images and files and answers their durable content-addressed refs; a step-less tool call on any live Agent
 * (a task's or main's), the way DSH's batch runs a model's call; and the store's host path of an image. The scripted
 * model declares image input (DSH's read_image refuses on a text-only model).
 * Every fact is read from a public surface: DSH's `attachments` and `agents` services, the tools the Agent resolves.
 */
import { ops as s04Ops, prepare as s04Prepare } from '../manager/task-brief-world.mjs'
export { ready } from '../manager/task-brief-world.mjs'

export const T06_WORLD = Object.freeze({
  attachments: 'attachments', callType: 'tool-call', encoding: 'base64',
  kind: Object.freeze({ text: 'text', image: 'image', file: 'file' }),
  /** The scripted model takes images too, so DSH's read_image (which needs an image-capable model) can run. */
  modalities: Object.freeze(['text', 'image']),
  /** Harness bound: a direct tool call still running after this is reported unsettled. */
  settleMs: 15_000,
})
const W = T06_WORLD

/** Before DSH boots: an image-capable scripted model, then the S04 world's own preparation. */
export function prepare(input) {
  input.model.inputModalities = [...W.modalities]
  return s04Prepare(input)
}

const toolText = (result) => (result?.content ?? []).map((block) => block.text ?? '').join('\n')

export function ops(input) {
  const { ctx } = input
  const base = s04Ops(input)
  const store = () => ctx.get(W.attachments)
  /** One part description → its durable block: text as is, an image or a file saved through DSH's store. */
  async function blockOf(part) {
    if (part.type === W.kind.text) return { type: W.kind.text, text: part.text }
    const data = new Uint8Array(Buffer.from(part.data, W.encoding))
    const named = part.name === undefined ? {} : { name: part.name }
    if (part.type === W.kind.image) return { type: W.kind.image, attachment: await store().saveImage({ data, mediaType: part.mediaType, ...named }) }
    return { type: W.kind.file, attachment: await store().saveFile({ data, ...named }) }
  }
  return {
    ...base,
    /** Whether DSH's attachment store is mounted in this profile (a harness precondition). */
    t06Store: () => store() !== undefined,
    /** `parts` ({type: text, text} | {type: image, data, mediaType, name?} | {type: file, data, name?}; data base64) → blocks in order. */
    async t06Blocks({ parts }) {
      const blocks = []
      for (const part of parts) blocks.push(await blockOf(part))
      return blocks
    },
    /** The store's host path of an image ref (undefined: not host-file-backed). */
    t06ImagePath: ({ attachment }) => store().imageHostPath(attachment) ?? null,
    /** One step-less tools.execute of `tool` on the live Agent of `sessionId`; resolved: whether the Agent's scope resolves it. */
    async t06Direct({ sessionId, tool, args }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) throw new Error('no live Agent for ' + sessionId)
      const abort = new AbortController()
      const resolved = agent.ctx.tools.get(tool, agent) !== undefined
      const run = agent.ctx.tools.execute({ agent, signal: abort.signal, calls: [{ type: W.callType, id: 'fbtest-t06-' + crypto.randomUUID(), name: tool, arguments: JSON.stringify(args) }] })
      const late = Symbol('late')
      const value = await Promise.race([run, new Promise((resolve) => setTimeout(resolve, W.settleMs, late))])
      if (value === late) { abort.abort(); run.catch(() => {}); return { settled: false, resolved } }
      const [{ result }] = value.results
      return { settled: true, resolved, isError: Boolean(result.isError), text: toolText(result), types: (result.content ?? []).map((b) => b.type) }
    },
  }
}
