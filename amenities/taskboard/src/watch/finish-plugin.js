/**
 * Preset-scoped watch_finish tool. Identity is derived only from the host schedule-sourced
 * user/message in this Session and the Host receipt verified by the fishballWatch port; model
 * arguments cannot supply watch/run/session ids. Result shape/source/coverage are validated by the
 * one shared contract validator; selected sources come from the read model through the Host port.
 * The tool has no side effects beyond calling the Host port, logs nothing, and returns clear
 * WatchRefusals for malformed input or unavailable services. The coordinator (not this plugin)
 * owns source-health fail-closed recording so an unavailable source still writes an error run.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { WATCH_HOST_PORT, WATCH_PLUGIN, WATCH_TOOL } from './constants.js'
import { WATCH_FINISH_REFUSAL } from './finish-contract.js'
import { WATCH_FINISH_RESULT_SCHEMA } from './schemas.js'
import { normalizeFinishResult, finishResultRefusal } from './finish-validation.js'
import { readScheduleMessage } from './schedule-message.js'
import { collectTrustedProviderRecords } from './trusted-provider-ids.js'
import { WatchContractError } from './errors.js'
import { isRecord } from '../input.js'
import { WATCH_HOST_REFUSAL, watchRefusalFromError } from './host-port.js'

export const name = WATCH_PLUGIN.finish
export const inject = ['tools']

const JSON_OUTPUT = Object.freeze({ schema: { type: 'json' } })
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]

const TEXT = Object.freeze({
  description: 'Finish this scheduled Watch check and report the outcome. Call exactly once. Identity (watch id, run, session, occurrence) comes from the host schedule message; spoofed identity arguments are ignored. found reports a reply from one selected source and coverage of every selected source; none requires complete coverage of every selected source; unavailable reports an error run, never silence.',
  status: 'Required: "found" with reply and coverage, "none" with coverage, or "unavailable" with unavailable sources and reason.',
  reply: 'For found: {source, conversation, sender, receivedAt?, excerpt (<=1000 chars), evidence}; source must be one of this Watch\'s selected sources.',
  coverage: 'Required for found and none: complete list of every selected source searched (for example ["slack:workspace"]); no omitted or unselected sources.',
  unavailableDescription: 'For unavailable: non-empty list of selected sources that could not be checked, plus reason.',
  reason: 'For unavailable: why the check could not complete (bounded text).',
  invalidResult: (field = 'result') => ({ ok: false, code: WATCH_FINISH_REFUSAL.invalid, field }),
  unavailableRefusal: () => ({ ok: false, code: WATCH_HOST_REFUSAL.unavailable, retryable: true }),
})

const STATUS_VALUES = Object.freeze(WATCH_FINISH_RESULT_SCHEMA.oneOf.map((branch) => branch.properties.status.const))
const PARAMETERS = Object.freeze({
  status: { type: 'string', enum: STATUS_VALUES, required: true, description: TEXT.status },
  reply: { type: 'object', additionalProperties: true, description: TEXT.reply },
  coverage: { type: 'array', items: { type: 'string' }, description: TEXT.coverage },
  unavailable: { type: 'array', items: { type: 'string' }, description: TEXT.unavailableDescription },
  reason: { type: 'string', description: TEXT.reason },
})

function portOf(ctx) {
  try {
    const viaGet = typeof ctx?.get === 'function' ? ctx.get(WATCH_HOST_PORT.service) : undefined
    return viaGet ?? ctx?.[WATCH_HOST_PORT.service]
  } catch { return undefined }
}

function normalizeRefusal(refusal) {
  if (!isRecord(refusal) || refusal.ok !== false || typeof refusal.code !== 'string') return TEXT.unavailableRefusal()
  return {
    ok: false,
    code: refusal.code,
    ...(typeof refusal.field === 'string' ? { field: refusal.field } : {}),
    ...(typeof refusal.retryable === 'boolean' ? { retryable: refusal.retryable } : {}),
    ...(typeof refusal.hint === 'string' ? { hint: refusal.hint } : {}),
  }
}

/** Selected source refs come from the Watch read model through the Host port's inspect. */
async function selectedSourcesOf(port, scheduleId) {
  if (typeof port.inspect !== 'function') return { refusal: TEXT.unavailableRefusal() }
  let inspected
  try { inspected = await port.inspect({ scheduleId }) } catch (error) { return { refusal: watchRefusalFromError(error) } }
  if (!isRecord(inspected) || typeof inspected.ok !== 'boolean') return { refusal: TEXT.unavailableRefusal() }
  if (inspected.ok === false) return { refusal: normalizeRefusal(inspected) }
  if (inspected.detail === null || inspected.detail === undefined) return { refusal: { ok: false, code: WATCH_FINISH_REFUSAL.unknownWatch } }
  if (!isRecord(inspected.detail) || !Array.isArray(inspected.detail.sources)) return { refusal: TEXT.unavailableRefusal() }
  const sources = inspected.detail.sources
    .filter((source) => isRecord(source) && source.selected !== false && typeof source.id === 'string')
    .map((source) => source.id)
  return { sources }
}

function resultOf(args, selectedSources) {
  if (!isRecord(args)) return TEXT.invalidResult('arguments')
  try {
    return { ok: true, value: normalizeFinishResult(args, { selectedSources }) }
  } catch (error) {
    const refused = finishResultRefusal(error)
    return { ok: false, code: refused.code, field: refused.field ?? 'result' }
  }
}

function watchFinishTool(ctx) {
  const defined = defineTool({
    name: WATCH_TOOL.finish,
    description: TEXT.description,
    parameters: PARAMETERS,
    output: { schema: JSON_OUTPUT.schema, render },
    async execute(args, exec) {
      let message
      let sessionId
      let providerRecords = []
      try {
        const session = exec?.agent?.session
        sessionId = session?.id
        if (typeof sessionId !== 'string' || sessionId.trim() === '') return TEXT.invalidResult('sessionId')
        const events = session.snapshotEvents()
        message = readScheduleMessage(events)
        providerRecords = collectTrustedProviderRecords(events)
      } catch (error) {
        if (error instanceof WatchContractError) return TEXT.invalidResult(error.code)
        return TEXT.invalidResult('schedule')
      }
      const port = portOf(ctx)
      if (!isRecord(port) || typeof port.finish !== 'function') return TEXT.unavailableRefusal()
      const selected = await selectedSourcesOf(port, message.scheduleId)
      if (selected.refusal !== undefined) return selected.refusal
      const parsed = resultOf(args, selected.sources)
      if (parsed.ok !== true) return parsed
      const request = {
        identity: message.identity,
        sessionId,
        messageId: message.messageId,
        result: parsed.value,
        providerRecords,
        ...(exec.signal === undefined ? {} : { signal: exec.signal }),
      }
      try {
        const result = await port.finish(request)
        return isRecord(result) && typeof result.ok === 'boolean' ? result : TEXT.unavailableRefusal()
      } catch (error) { return watchRefusalFromError(error) }
    },
  })
  // Schema-level argument failures (e.g. an unknown status) stay typed refusals instead of throws.
  return {
    ...defined,
    async execute(args, exec) {
      try { return await defined.execute(args, exec) } catch (error) {
        if (error?.code === 'INVALID_ARGS') return TEXT.invalidResult('result')
        throw error
      }
    },
  }
}

export function apply(ctx) {
  return ctx.tools.register(watchFinishTool(ctx))
}

export { TEXT as WATCH_FINISH_TEXT }
