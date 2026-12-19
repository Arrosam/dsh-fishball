/**
 * Preset-scoped watch_finish tool. Identity is derived only from the host schedule-sourced
 * user/message in this Session and the Host receipt verified by the fishballWatch port; model
 * arguments cannot supply watch/run/session ids. The tool has no side effects beyond calling the
 * Host port, logs nothing, and returns clear WatchRefusals for malformed input or unavailable
 * sources/services.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { WATCH_HOST_PORT, WATCH_PLUGIN, WATCH_TOOL } from './constants.js'
import { WATCH_FINISH_CONTRACT, WATCH_FINISH_REFUSAL } from './finish-contract.js'
import { WATCH_FINISH_RESULT_SCHEMA } from './schemas.js'
import { readScheduleMessage } from './schedule-message.js'
import { canonicalOccurrenceAt } from './identity.js'
import { WatchContractError } from './errors.js'
import { isRecord } from '../input.js'
import { WATCH_HOST_REFUSAL, watchRefusalFromError } from './host-port.js'
import { validateFinishResultSources } from './sources/index.js'

export const name = WATCH_PLUGIN.finish
export const inject = ['tools']

const JSON_OUTPUT = Object.freeze({ schema: { type: 'json' } })
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
const ignoredArguments = new Set(WATCH_FINISH_CONTRACT.ignoredArgumentKeys)

const TEXT = Object.freeze({
  description: 'Finish this scheduled Watch check and report the outcome. Call exactly once. Identity (watch id, run, session, occurrence) comes from the host schedule message; spoofed identity arguments are ignored. found reports a reply from one selected source; none requires complete coverage of every selected source; unavailable reports an error run, never silence.',
  status: 'Required: "found" with reply, "none" with coverage, or "unavailable" with unavailable sources and reason.',
  reply: 'For found: {source, conversation, sender, receivedAt?, excerpt (<=1000 chars), evidence}; source must be one of this Watch\'s selected sources.',
  coverage: 'For none: complete list of every selected source searched (for example ["gmail:personal"]); no omitted or unselected sources.',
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

const SCHEMA = Object.freeze({
  supportedKeys: new Set(['$schema', 'title', 'description', 'default', 'examples', 'type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems', 'uniqueItems']),
  dateTime: 'date-time',
  types: Object.freeze({
    object: (value) => isRecord(value),
    array: (value) => Array.isArray(value),
    string: (value) => typeof value === 'string',
    integer: (value) => typeof value === 'number' && Number.isInteger(value),
    number: (value) => typeof value === 'number' && Number.isFinite(value),
    boolean: (value) => typeof value === 'boolean',
    null: (value) => value === null,
  }),
})

function matchesSchema(schema, value) {
  if (!isRecord(schema)) return false
  if (Object.keys(schema).some((key) => !SCHEMA.supportedKeys.has(key))) return false
  if (schema.oneOf !== undefined) {
    if (!Array.isArray(schema.oneOf)) return false
    let matches = 0
    for (const branch of schema.oneOf) if (matchesSchema(branch, value)) matches += 1
    return matches === 1
  }
  if (schema.const !== undefined && value !== schema.const) return false
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.includes(value))) return false
  if (schema.type !== undefined) {
    const matches = SCHEMA.types[schema.type]
    if (typeof matches !== 'function' || !matches(value)) return false
  }
  if (typeof value === 'string') {
    const length = [...value].length
    if (schema.minLength !== undefined && length < schema.minLength) return false
    if (schema.maxLength !== undefined && length > schema.maxLength) return false
    if (schema.pattern !== undefined) {
      let pattern
      try { pattern = new RegExp(schema.pattern) } catch { return false }
      if (!pattern.test(value)) return false
    }
    if (schema.format !== undefined) {
      if (schema.format !== SCHEMA.dateTime) return false
      try { canonicalOccurrenceAt(value) } catch { return false }
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return false
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false
    if (schema.uniqueItems === true) {
      const seen = new Set()
      for (const item of value) {
        const key = typeof item === 'string' ? item : JSON.stringify(item)
        if (seen.has(key)) return false
        seen.add(key)
      }
    }
    if (schema.items !== undefined && !value.every((item) => matchesSchema(schema.items, item))) return false
  }
  if (isRecord(value)) {
    if (Array.isArray(schema.required) && schema.required.some((key) => !Object.hasOwn(value, key))) return false
    const properties = isRecord(schema.properties) ? schema.properties : {}
    if (schema.additionalProperties === false) {
      if (Object.keys(value).some((key) => !Object.hasOwn(properties, key))) return false
    }
    for (const [key, property] of Object.entries(properties)) {
      if (Object.hasOwn(value, key) && !matchesSchema(property, value[key])) return false
    }
  }
  return true
}

function resultOf(args) {
  if (!isRecord(args)) return TEXT.invalidResult('arguments')
  const clean = {}
  for (const [key, value] of Object.entries(args)) {
    if (!ignoredArguments.has(key)) clean[key] = value
  }
  return matchesSchema(WATCH_FINISH_RESULT_SCHEMA, clean) ? { ok: true, value: clean } : TEXT.invalidResult('result')
}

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
  }
}

/** Selected sources and health come from the Watch read model through the Host port's inspect. */
async function validateSelectedSources(port, scheduleId, value) {
  if (typeof port.inspect !== 'function') return TEXT.unavailableRefusal()
  let inspected
  try { inspected = await port.inspect({ scheduleId }) } catch (error) { return watchRefusalFromError(error) }
  if (!isRecord(inspected) || typeof inspected.ok !== 'boolean') return TEXT.unavailableRefusal()
  if (inspected.ok === false) return normalizeRefusal(inspected)
  if (inspected.detail === null || inspected.detail === undefined) return { ok: false, code: WATCH_FINISH_REFUSAL.unknownWatch }
  if (!isRecord(inspected.detail) || !Array.isArray(inspected.detail.sources)) return TEXT.unavailableRefusal()
  const validation = validateFinishResultSources(value, inspected.detail.sources)
  return validation.ok === true ? undefined : normalizeRefusal(validation)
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
      try {
        const session = exec?.agent?.session
        sessionId = session?.id
        if (typeof sessionId !== 'string' || sessionId.trim() === '') return TEXT.invalidResult('sessionId')
        message = readScheduleMessage(session.snapshotEvents())
      } catch (error) {
        if (error instanceof WatchContractError) return TEXT.invalidResult(error.code)
        return TEXT.invalidResult('schedule')
      }
      const parsed = resultOf(args)
      if (parsed.ok !== true) return parsed
      const port = portOf(ctx)
      if (!isRecord(port) || typeof port.finish !== 'function') return TEXT.unavailableRefusal()
      const sourceRefusal = await validateSelectedSources(port, message.scheduleId, parsed.value)
      if (sourceRefusal !== undefined) return sourceRefusal
      const request = {
        identity: message.identity,
        sessionId,
        messageId: message.messageId,
        result: parsed.value,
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
