/**
 * One authoritative watch_finish result validator shared by the preset finish tool and the
 * coordinator. It ignores model-supplied identity keys (top level and inside reply), validates
 * the contract shape, and enforces selected-source membership/complete coverage. Source health is
 * a separate runtime concern (coordinator records the fail-closed error run).
 */
import { WATCH_LIMITS, WATCH_SOURCE_REF_PATTERN } from './constants.js'
import { WATCH_FINISH_CONTRACT } from './finish-contract.js'
import { canonicalOccurrenceAt } from './identity.js'
import { CODE } from '../constants/transitions.js'
import { codePoints, extraKey, isRecord, refusal } from '../input.js'

const SOURCE_REF = new RegExp(WATCH_SOURCE_REF_PATTERN)
const ignoreKeys = new Set(WATCH_FINISH_CONTRACT.ignoredArgumentKeys)

const invalidResult = (field, hint, code = CODE.invalid) => refusal(code, field, undefined, hint === undefined ? undefined : { hint })

function stripIgnored(value) {
  if (!isRecord(value)) return value
  const copy = { ...value }
  for (const key of ignoreKeys) delete copy[key]
  return copy
}

function boundedText(value, field, max) {
  if (typeof value !== 'string') throw invalidResult(field)
  const text = value.trim()
  if (text === '' || codePoints(text) > max) throw invalidResult(field)
  return text
}

function sourceRefList(value, field, { nonempty = true } = {}) {
  if (!Array.isArray(value) || (nonempty && value.length === 0)) throw invalidResult(field)
  const refs = value.map((ref, index) => {
    if (typeof ref !== 'string' || !SOURCE_REF.test(ref)) throw invalidResult(`${field}[${index}]`)
    return ref
  })
  if (new Set(refs).size !== refs.length) throw invalidResult(field)
  return refs
}

function checkCoverage(coverage, selectedSources, field = 'result.coverage') {
  if (!Array.isArray(selectedSources)) return
  if (selectedSources.some((source) => !coverage.includes(source))) {
    throw invalidResult(field, 'Report every selected source as covered; if one could not be searched use unavailable.', CODE.coverageIncomplete)
  }
  if (coverage.some((source) => !selectedSources.includes(source))) {
    throw invalidResult(field, 'Coverage may only name the selected sources.', CODE.sourceNotSelected)
  }
}

/** Validate/normalize raw watch_finish arguments against optional selected sources. Throws a refusal. */
export function normalizeFinishResult(rawResult, { selectedSources } = {}) {
  const result = stripIgnored(rawResult)
  if (!isRecord(result) || typeof result.status !== 'string') throw invalidResult('result')
  if (result.status === 'found') {
    if (extraKey(result, ['status', 'reply', 'coverage']) !== undefined || !isRecord(result.reply)) throw invalidResult('result')
    const reply = stripIgnored(result.reply)
    const extra = extraKey(reply, ['source', 'conversation', 'sender', 'receivedAt', 'excerpt', 'evidence'])
    if (extra !== undefined) throw invalidResult(`result.reply.${extra}`)
    if (typeof reply.source !== 'string' || !SOURCE_REF.test(reply.source)) throw invalidResult('result.reply.source')
    const conversation = boundedText(reply.conversation, 'result.reply.conversation', WATCH_LIMITS.instructionChars)
    const sender = boundedText(reply.sender, 'result.reply.sender', WATCH_LIMITS.instructionChars)
    const excerpt = boundedText(reply.excerpt, 'result.reply.excerpt', WATCH_LIMITS.excerptChars)
    const evidence = boundedText(reply.evidence, 'result.reply.evidence', WATCH_LIMITS.instructionChars)
    let receivedAt
    if (reply.receivedAt !== undefined) {
      if (typeof reply.receivedAt !== 'string' || reply.receivedAt.trim() === '') throw invalidResult('result.reply.receivedAt')
      try { canonicalOccurrenceAt(reply.receivedAt.trim()) } catch { throw invalidResult('result.reply.receivedAt') }
      receivedAt = reply.receivedAt.trim()
    }
    if (selectedSources !== undefined && !selectedSources.includes(reply.source)) {
      throw invalidResult('result.reply.source', 'The reply source must be one of the selected sources.', CODE.sourceNotSelected)
    }
    if (!Object.hasOwn(result, 'coverage')) {
      throw invalidResult('result.coverage', 'found requires coverage of every selected source.', CODE.coverageIncomplete)
    }
    const coverage = sourceRefList(result.coverage, 'result.coverage')
    if (selectedSources !== undefined) checkCoverage(coverage, selectedSources)
    return { status: 'found', reply: { source: reply.source, conversation, sender, ...(receivedAt === undefined ? {} : { receivedAt }), excerpt, evidence }, coverage }
  }
  if (result.status === 'none') {
    if (extraKey(result, ['status', 'coverage']) !== undefined) throw invalidResult('result')
    const coverage = sourceRefList(result.coverage, 'result.coverage')
    checkCoverage(coverage, selectedSources)
    return { status: 'none', coverage }
  }
  if (result.status === 'unavailable') {
    if (extraKey(result, ['status', 'unavailable', 'reason']) !== undefined) throw invalidResult('result')
    const unavailable = sourceRefList(result.unavailable, 'result.unavailable')
    if (selectedSources !== undefined && unavailable.some((source) => !selectedSources.includes(source))) {
      throw invalidResult('result.unavailable', 'unavailable may only name selected sources.', CODE.sourceNotSelected)
    }
    const reason = boundedText(result.reason, 'result.reason', WATCH_LIMITS.instructionChars)
    return { status: 'unavailable', unavailable, reason }
  }
  throw invalidResult('result.status')
}

/** Map a refusal/error thrown by normalizeFinishResult to a watch_finish refusal shape. */
export function finishResultRefusal(error) {
  const code = error?.code === CODE.sourceNotSelected ? 'source-not-selected'
    : error?.code === CODE.coverageIncomplete ? 'coverage-incomplete' : 'invalid'
  return { ok: false, code, ...(typeof error?.field === 'string' ? { field: error.field } : {}) }
}
