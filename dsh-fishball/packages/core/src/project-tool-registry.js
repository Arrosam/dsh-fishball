/**
 * The Project root (PS1, design §3.1): Fishball's root with the task denials plus
 * LOCAL_EFFECTS. A Project session's preset or Agent-local composition mounts this entry
 * instead of ./tool-registry.js, so native ask_user_question and every local write/command
 * tool are neither declared nor executable there, whichever layer registers them.
 */
export { inject, applyProject as apply } from './tool-registry.js'
export const name = 'fishball-project-tool-registry'
