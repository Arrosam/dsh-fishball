/**
 * T06 world ops (child side of ../t06-attachments.test.mjs): the S04 world (../manager/task-brief-world.mjs: the board's
 * taskSessions.create through a traced board row, the stand-in task port, first turns, request digests) plus what T06
 * needs to carry REAL attachments: DSH's own attachment store (`attachments`, dsh-attachment-local in the booted profile)
 * saves images and files and answers their durable content-addressed refs (./data.mjs storedBlocks); a step-less tool
 * call on any live Agent (a task's or main's), the way DSH's batch runs a model's call; the store's host path of an
 * image; and, per conversation request, the image blocks the scripted model itself was handed (the fake-llm digest keeps
 * text only). The scripted model declares image input (DSH's read_image refuses on a text-only model, and DSH sends an
 * image natively only to an image-capable model).
 * Every fact is read from a public surface: DSH's `attachments` and `agents` services, the tools the Agent resolves, the
 * request DSH hands the model adapter.
 */
import { createHash } from 'node:crypto'
import { ops as s04Ops, prepare as s04Prepare } from '../manager/task-brief-world.mjs'
import { T06, storedBlocks } from './data.mjs'
export { ready } from '../manager/task-brief-world.mjs'

export const T06_WORLD = Object.freeze({
  attachments: 'attachments', callType: 'tool-call',
  /** The scripted model takes images too. */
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
/** The bytes an image block carries inline, whatever field DSH put them in (base64 text or bytes); null: none. */
function inlineBytes(block) {
  const data = block.data ?? block.source?.data ?? block.image?.data
  if (typeof data === 'string') return Buffer.from(data, T06.encoding)
  if (data instanceof Uint8Array) return Buffer.from(data)
  return null
}
/** What one image block the model was handed carries: its keys, its ref id and media type, the sha256 of inline bytes. */
function imageFacts(block) {
  const bytes = inlineBytes(block)
  return {
    keys: Object.keys(block).sort(), attachmentId: block.attachment?.attachmentId ?? null,
    mediaType: block.mediaType ?? block.attachment?.mediaType ?? block.source?.mediaType ?? null,
    dataSha256: bytes ? 'sha256:' + createHash('sha256').update(bytes).digest('hex') : null, dataBytes: bytes?.length ?? null,
  }
}

export function ops(input) {
  const { ctx, model } = input
  const base = s04Ops(input)
  const store = () => ctx.get(W.attachments)
  /** Per conversation request (in order): its session and the image blocks of its messages, message by message. */
  const seen = []
  const respond = model.respond
  model.respond = function (options) {
    seen.push({
      sessionId: options.sessionId ?? null,
      images: (options.messages ?? []).flatMap((m, index) => (Array.isArray(m.content) ? m.content : [])
        .filter((b) => b?.type === T06.kind.image).map((b) => ({ index, role: m.role, ...imageFacts(b) }))),
    })
    return respond.call(this, options)
  }
  return {
    ...base,
    /** Whether DSH's attachment store is mounted in this profile (a harness precondition). */
    t06Store: () => store() !== undefined,
    /** `parts` (./data.mjs part descriptions) → their durable blocks, saved through DSH's store. */
    t06Blocks: ({ parts }) => storedBlocks(store(), parts),
    /** The store's host path of an image ref (undefined: not host-file-backed). */
    t06ImagePath: ({ attachment }) => store().imageHostPath(attachment) ?? null,
    /** The image blocks of each conversation request of `sessionId` the model was handed, in request order. */
    t06ModelImages: ({ sessionId }) => seen.filter((r) => r.sessionId === sessionId).map((r) => r.images),
    /** The sha256 of an image ref's stored bytes (DSH's store host path), so inline bytes can be matched to it. */
    async t06StoredSha256({ attachment }) {
      const { readFile } = await import('node:fs/promises')
      return 'sha256:' + createHash('sha256').update(await readFile(store().imageHostPath(attachment))).digest('hex')
    },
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
