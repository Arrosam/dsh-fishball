/**
 * Main's model, and any other role's unless set otherwise (`taskModel`, main/config.js), is the hosting DSH's default model (DESIGN §20, §41.1). DSH's
 * `agentDefaultModel` service is the one source: main keeps no model setting of its own,
 * and a stale `fishball-core.model` value is ignored. The row `agent-default-model` holds that
 * default in the DSH profile; the service reads it and the DSH settings form writes it.
 */
export const DEFAULT_MODEL = Object.freeze({ service: 'agentDefaultModel' })

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A complete selection from stored or reported data, or undefined. Extra properties are dropped. */
export function selectionOf(value) {
  if (!isRecord(value)) return undefined
  const { provider, model, reasoningEffort } = value
  if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return undefined
  return { provider, model, ...(typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {}) }
}

/** Whether two selections name the same provider, model and effort. */
export function sameSelection(a, b) {
  return a?.provider === b?.provider && a?.model === b?.model && a?.reasoningEffort === b?.reasoningEffort
}

/** The hosting DSH's current default selection, read live; undefined when no default is available. */
export function defaultModelOf(ctx) {
  return selectionOf(ctx.get(DEFAULT_MODEL.service)?.currentSelection?.())
}
