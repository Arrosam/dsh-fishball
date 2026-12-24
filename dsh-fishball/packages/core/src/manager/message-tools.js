/**
 * The name of Fishball's message-to-user tool (src/manager/message-user.js; the user, 2026-11-21:
 * "sending a message to the user must require calling a dedicated tool"). In its own module, with
 * no import, so the persona (src/persona.js) reads it without
 * loading DSH's host packages, as reminder-tools.js does for the reminder tools.
 *
 * The classic Fishball page restates the tool and result metadata names in its MESSAGE constants.
 */
export const MESSAGE_TOOL = Object.freeze({
  send: 'message_user',
  argument: 'message',
  quoteArgument: 'quote',
  quoteMessageIdArgument: 'quoteMessageId',
  quoteMaxLength: 200,
  quoteMessageIdMaxLength: 100,
  meta: 'fishballMessage',
  quoteMeta: 'fishballMessageQuote',
  event: Object.freeze({ native: 'tool/result', program: 'tool/ptc-dispatch' }),
})
