/**
 * The attachments an answer carries into Fishball's conversation (the owner, 2026-12-11: answering a card
 * from DSH's composer is the native composer experience, images included, so they reach Fishball exactly
 * as a normal message would carry them). The parts arrive in DSH's composer wire shape (constants.js
 * ANSWER_ATTACHMENT) and are admitted with DSH's own services, the steps DSH's session controller takes for
 * a prompt (dsh-api-session-controller commands.ts `prompt`): a staged upload's receipt resolves only for the
 * agent whose composer uploaded it (`fileUploads.resolve`; one deck answers other conversations' cards, so that is
 * not always the receiving agent: questions.js `answer` decides which one a send may name), an image is refused while the model reads no images, and
 * `attachments.admitPromptContent` stores the images and returns the durable blocks a user message holds.
 * Core cannot import DSH's controller, so those three steps are restated over the public services.
 * Receipts are not bound to the message (`fileUploads.bindPrompt` keys them by a browser prompt's request id,
 * which core's message has none of): they stay staged until the session ends, as an unsent upload does.
 */
import { MCP } from '../../contracts/constants.js'
import { isRecord, refusal } from './question-shape.js'
import { ANSWER_ATTACHMENT, QUESTION_CARD } from './constants.js'

const { refusal: REFUSAL } = MCP
const TYPE = ANSWER_ATTACHMENT.type
const optionalString = (value) => value === undefined || typeof value === 'string'
const keysWithin = (part, allowed) => Object.keys(part).every((key) => allowed.includes(key))
/** Each accepted part shape: only its own fields, each of its type. */
const SHAPES = Object.freeze({
  [TYPE.image]: (part) => keysWithin(part, ANSWER_ATTACHMENT.fields.image) && typeof part.mediaType === 'string' && typeof part.data === 'string' && optionalString(part.name),
  [TYPE.file]: (part) => keysWithin(part, ANSWER_ATTACHMENT.fields.file) && typeof part.receiptId === 'string',
})

/**
 * The send's attachment parts: `[]` when the body has none, the parts in order, or undefined when the value
 * is not a list of the accepted shapes (the whole send is then refused).
 */
export function attachmentPartsOf(value) {
  if (value === undefined) return []
  if (!Array.isArray(value)) return undefined
  return value.every((part) => isRecord(part) && Object.hasOwn(SHAPES, part.type) && SHAPES[part.type](part)) ? value : undefined
}

/** Whether any of a send's parts is a staged upload, resolved in the Session that uploaded it. */
export const hasUploads = (parts) => parts.some(({ type }) => type === TYPE.file)

/**
 * @param {object} options
 * @param {() => object | undefined} options.attachments DSH's attachment store (`admitPromptContent`, `isAttachmentError`), read on use
 * @param {() => object | undefined} options.fileUploads DSH's upload service (`resolve(agent, receiptId)`), read on use
 * @param {(target: {agent: object}) => Promise<boolean>} options.imagesSupported whether the receiving agent's current model reads images
 * @returns {{admit: (agent: object, parts: object[]) => Promise<{ok: true, content: object[]} | {ok: false, code: string}>}}
 *   `admit`: the durable content blocks of `parts`, in order, for `agent`'s session, or the refusal of the send;
 *   its optional third argument `uploader` is the agent whose Session holds the parts' receipts (`agent` by default)
 */
export function createAnswerAttachments({ attachments, fileUploads, imagesSupported }) {
  async function admit(agent, parts, uploader = agent) {
    if (parts.length === 0) return { ok: true, content: [] }
    const store = attachments()
    const uploads = fileUploads()
    if (store === undefined || (uploads === undefined && hasUploads(parts))) return refusal(REFUSAL.operationFailed)
    // A file part becomes what its staged receipt names (a file, or an image DSH stored at upload).
    const resolved = parts.map((part) => (part.type === TYPE.file ? uploads.resolve(uploader, part.receiptId) : part))
    if (resolved.some((part) => part === undefined)) return refusal(REFUSAL.invalidArguments, QUESTION_CARD.sendRefusal.fileUnavailable)
    if (resolved.some(({ type }) => type === TYPE.image) && !(await imagesSupported({ agent }))) return refusal(REFUSAL.imagesUnsupported)
    try { return { ok: true, content: await store.admitPromptContent(resolved) } } catch (error) {
      if (store.isAttachmentError?.(error)) return refusal(REFUSAL.invalidArguments)
      throw error
    }
  }
  return Object.freeze({ admit })
}
