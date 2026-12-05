// The shim and the disposers moved to dsh-test-support (shared with the connector and instance
// helpers); kept here for existing imports.
export * from 'dsh-test-support/react-shim'
export { deferred } from 'dsh-test-support/wait'
export { effectDisposer, idempotent } from 'dsh-test-support/dispose'
