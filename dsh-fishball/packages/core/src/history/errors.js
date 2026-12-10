/**
 * History trim's one error type (block B4). Every history module throws it for a failure the
 * coordinator records: `code` is one of HISTORY.logCode (journal `failure.code`), `reason` an
 * optional detail of the module that threw (durable.js DURABLE.read, journal.js JOURNAL). Never
 * message content.
 */
import { HISTORY } from './constants.js'

const ERROR_NAME = 'HistoryError'

export class HistoryError extends Error {
  constructor(code, reason, cause) {
    super(reason === undefined ? code : code + ' (' + reason + ')', cause === undefined ? undefined : { cause })
    this.name = ERROR_NAME
    this.code = code
    if (reason !== undefined) this.reason = reason
  }
}

/** A failure's journal code: its history code, else history-step-failed (a host error; never a message). */
export const codeOf = (error) => (Object.values(HISTORY.logCode).includes(error?.code) ? error.code : HISTORY.logCode.stepFailed)
