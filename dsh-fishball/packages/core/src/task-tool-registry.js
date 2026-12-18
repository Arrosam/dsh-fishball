/**
 * The task root (§41.2 Q1): Fishball's root with the task denials. A task
 * session's preset or Agent-local composition mounts this entry instead of
 * ./tool-registry.js, so DSH's native ask-user is neither declared nor executable
 * there, whichever layer registers it.
 */
export { inject, applyTask as apply } from './tool-registry.js'
export const name = 'fishball-task-tool-registry'
