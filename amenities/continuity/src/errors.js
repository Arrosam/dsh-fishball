export class ContinuityError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.name = 'ContinuityError'
    this.code = code
  }
}

export class ContinuityValidationError extends ContinuityError {
  constructor(code, message, options) {
    super(code, message, options)
    this.name = 'ContinuityValidationError'
  }
}

export class ContinuityConfigError extends ContinuityError {
  constructor(message) {
    super('INVALID_CONFIG', message)
    this.name = 'ContinuityConfigError'
  }
}

/** Internal marker for the official manual-compaction error classification. */
export class SurfaceChangedError extends ContinuityError {
  constructor(message, options) {
    super('SURFACE_CHANGED', message, options)
    this.name = 'SurfaceChangedError'
  }
}
