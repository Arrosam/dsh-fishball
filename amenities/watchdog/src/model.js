/**
 * Watchdog's dedicated model selection: parsing the `model` setting, verifying it is still
 * routable in this DSH (never falling back to DSH's default model), and applying it to a side
 * session's Agent without ever writing DSH's profile default model.
 */
import { JUDGE_FAILURE, LOG, WATCHDOG } from './constants.js'
import { judgeFailure } from './verdict.js'

const MODEL_REASON = Object.freeze({
  unset: 'model-unset',
  llmMissing: 'llm-unavailable',
  providerMissing: 'provider-unavailable',
  modelMissing: 'model-unavailable',
  effortMissing: 'reasoning-effort-unavailable',
  routeMismatch: 'route-mismatch',
  resolveFailed: 'resolve-failed',
})

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')

/**
 * Normalizes a configured `model` value to `{provider, model, reasoningEffort?}`, or `undefined`
 * when unset or incomplete (which disables Watchdog).
 */
export function readModelSelection(value) {
  if (!isRecord(value)) return undefined
  const provider = trimmed(value.provider)
  const model = trimmed(value.model)
  if (provider === '' || model === '') return undefined
  const reasoningEffort = trimmed(value.reasoningEffort)
  return Object.freeze({ provider, model, ...(reasoningEffort === '' ? {} : { reasoningEffort }) })
}

function effortsOf(info) {
  const efforts = info?.reasoning?.efforts
  if (!Array.isArray(efforts)) return []
  return efforts.filter((effort) => typeof effort?.id === 'string' && effort.id !== '')
}

function failModel(logger, reason, cause) {
  logger?.warn(LOG.format, WATCHDOG.name, LOG.modelUnavailable, reason)
  throw judgeFailure(JUDGE_FAILURE.failed, cause ?? new Error(reason))
}

/**
 * Checks that `selection` is currently routable in this DSH without silent adapter substitution.
 * Throws `JUDGE_FAILURE.failed` when unavailable so Watchdog never falls back to DSH's default.
 */
export async function validateModelSelection(ctx, selection, logger) {
  const normalized = readModelSelection(selection)
  if (normalized === undefined) failModel(logger, MODEL_REASON.unset)
  const llm = ctx.get?.(WATCHDOG.service.llm)
  if (llm === undefined) failModel(logger, MODEL_REASON.llmMissing)
  try {
    const providers = llm.listProviders()
    if (!Array.isArray(providers) || !providers.some((route) => route?.id === normalized.provider)) {
      failModel(logger, MODEL_REASON.providerMissing)
    }
    const models = await llm.listModels(normalized.provider)
    if (!Array.isArray(models) || !models.some((entry) => entry?.id === normalized.model)) {
      failModel(logger, MODEL_REASON.modelMissing)
    }
    if (normalized.reasoningEffort !== undefined) {
      let info
      try { info = await llm.resolveModelInfo(normalized.provider, normalized.model) } catch { info = undefined }
      if (!effortsOf(info).some((effort) => effort.id === normalized.reasoningEffort)) {
        failModel(logger, MODEL_REASON.effortMissing)
      }
    }
    const prepared = await llm.resolveCallConfig({ ...normalized })
    if (prepared?.provider !== normalized.provider || prepared?.model !== normalized.model
      || (normalized.reasoningEffort !== undefined && prepared.reasoningEffort !== normalized.reasoningEffort)) {
      failModel(logger, MODEL_REASON.routeMismatch)
    }
  } catch (error) {
    if (error?.code === JUDGE_FAILURE.failed) throw error
    failModel(logger, MODEL_REASON.resolveFailed, error)
  }
}
