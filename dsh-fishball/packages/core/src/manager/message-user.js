/**
 * Send a durable Markdown bubble on Fishball's page. DSH journals the accepted message as tool
 * result metadata for native and programmatic calls, so a replay needs no separate transcript
 * or prior call event. Core uses that same settlement to suppress the turn's final-reply bubble.
 *
 * Registered only into the scope the caller passes (the manager's own agent scope, through X2), never
 * globally, so no other agent gets it.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { ASK_TOOL } from '../asks/constants.js'
import { renderJson } from '../tool-output.js'
import { MESSAGE_TOOL } from './message-tools.js'

/**
 * The tool's argument, its model-facing words and its result values. The model reads the result,
 * so a message the page would not draw (blank after trimming; the page applies the same rule) is
 * reported back as not shown rather than silently dropped.
 */
const MESSAGE = Object.freeze({
  description: 'Send a persistent Markdown message bubble to the owner, in their language. Use this for anything they should see; the final reply does not add a bubble after a successful send. '
    + 'A bubble is only for one-off information: the owner may scroll it away quickly, so anything that needs their response goes in an '
    + `${ASK_TOOL.fileCard} question card, never in a message. `
    + 'Keep one thing per bubble: send several short conclusion-first bubbles instead of one long mixed one. When answering a specific sentence of the owner or replying after a delay, pass quote with their sentence and quoteMessageId when known. '
    + 'For a local image, use ![alt](<absolute path>). In a program, await this tool after checking the results you are reporting; printing them does not send a message.',
  argumentDescription: 'The whole message for the user, as Markdown. It must not be blank.',
  quoteArgumentDescription: `Optional verbatim sentence of the owner's that this bubble answers, shown as a quote bar above the bubble (at most ${MESSAGE_TOOL.quoteMaxLength} characters).`,
  quoteMessageIdArgumentDescription: `Optional id of the quoted message, so clicking the quote bar can jump to it (at most ${MESSAGE_TOOL.quoteMessageIdMaxLength} characters).`,
  emptyCode: 'message-empty',
  quoteTooLongCode: 'quote-too-long',
  quoteIdTooLongCode: 'quote-message-id-too-long',
})

const RESULT = Object.freeze({
  shown: Object.freeze({ shown: true }),
  empty: Object.freeze({ shown: false, code: MESSAGE.emptyCode }),
  quoteTooLong: Object.freeze({ shown: false, code: MESSAGE.quoteTooLongCode }),
  quoteIdTooLong: Object.freeze({ shown: false, code: MESSAGE.quoteIdTooLongCode }),
})

/** The tool's DSH definition (dsh-tools `defineTool`, as the reminder tools are defined). */
function messageToolDefinition() {
  const { send, argument, quoteArgument, quoteMessageIdArgument, quoteMaxLength, quoteMessageIdMaxLength, meta, quoteMeta } = MESSAGE_TOOL
  const shownMeta = (args) => {
    const metadata = { [meta]: args[argument] }
    const quote = args[quoteArgument]
    // DSH's parameter schema subset rejects `maxLength`; lengths are enforced here and in execute,
    // and the limits are stated in the parameter descriptions the model reads.
    if (typeof quote === 'string' && quote.trim() !== '' && quote.length <= quoteMaxLength) {
      const id = args[quoteMessageIdArgument]
      const quoteMessageId = typeof id === 'string' && id.trim() !== '' && id.length <= quoteMessageIdMaxLength ? id : undefined
      metadata[quoteMeta] = { quote, ...(quoteMessageId === undefined ? {} : { quoteMessageId }) }
    }
    return metadata
  }
  return defineTool({
    name: send,
    description: MESSAGE.description,
    parameters: {
      [argument]: { type: 'string', required: true, description: MESSAGE.argumentDescription },
      [quoteArgument]: { type: 'string', description: MESSAGE.quoteArgumentDescription },
      [quoteMessageIdArgument]: { type: 'string', description: MESSAGE.quoteMessageIdArgumentDescription },
    },
    output: {
      schema: { type: 'json' }, render: renderJson,
      presentationMeta: (args, value) => value.shown ? shownMeta(args) : {},
    },
    async execute(args) {
      if (args[argument].trim() === '') return RESULT.empty
      const quote = args[quoteArgument]
      const quoteMessageId = args[quoteMessageIdArgument]
      if (typeof quote === 'string' && quote.length > quoteMaxLength) return RESULT.quoteTooLong
      if (typeof quoteMessageId === 'string' && quoteMessageId.length > quoteMessageIdMaxLength) return RESULT.quoteIdTooLong
      return RESULT.shown
    },
  })
}

/**
 * Register the tool into one scope's DSH `tools` service (the manager's agent scope).
 * @param {{register(definition: object): () => void}} tools - the scope's tools service.
 * @returns {() => void} removes the tool; the X2 fiber also removes it when it is disposed.
 */
export function registerMessageTools(tools) {
  return tools.register(messageToolDefinition())
}
