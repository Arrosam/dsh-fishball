/**
 * What is said while no watch source ships (watch/sources/index.js WATCH_SOURCE_MANIFESTS is empty): every new watching task
 * and every conversion is refused, so nothing may suggest one. Change these words together with that list.
 */
export const NO_WATCH_SOURCE = Object.freeze({
  /** What a unit that waits for something outside does instead. */
  instead: 'block the task that waits with a "time" hook and check it yourself then, or have a plugin that the owner installed and allowed in the "pluginWakes" setting report it to that task',
  /** Prompts and tool descriptions. */
  get rule() { return `This version ships no watch source, so every new watching task and every conversion to a scheduled Watch is refused watch-source-unavailable: do not create or suggest one. For an outside event, ${this.instead}.` },
  /** The refusal itself. */
  get hint() { return `This version ships no watch source, so no scheduled Watch can be created. Instead, ${this.instead}.` },
})
