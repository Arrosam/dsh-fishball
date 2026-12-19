/** Typed, stable errors for the Watch contract boundary (parser/identity helpers). */
export class WatchContractError extends Error {
  constructor(code, field) {
    super(code)
    this.name = 'WatchContractError'
    this.code = code
    if (field !== undefined) this.field = field
  }
}

export const WATCH_ERROR = Object.freeze({
  scheduleMessageMissing: 'schedule-message-missing',
  scheduleMessageAmbiguous: 'schedule-message-ambiguous',
  scheduleMessageInvalidFormat: 'schedule-message-invalid-format',
  scheduleMessageInvalidSource: 'schedule-message-invalid-source',
  scheduleMessageInvalidIdentity: 'schedule-message-invalid-identity',
  watchInvalidId: 'watch-invalid-id',
})
