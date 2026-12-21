import { createUserMessage } from '@deepseek-ai/dsh-llm'

/** Continuity policy: shares are integer percentages of one rebuild budget. */
export const SOFT_RATIO = 0.6
export const REBUILD_RATIO = 0.2
export const MAX_REBUILD_TOKENS = 25_000
export const REPLACEMENT_HARD_RATIO = 0.8
export const RECENT_RETAIN_RATIO = 0.22
export const SECTION_SHARES = Object.freeze({
  summary: 30,
  recentTurns: 22,
  userWords: 20,
  ledger: 10,
  spaces: 10,
  status: 8,
})
export const SECTION_KEYS = Object.freeze(Object.keys(SECTION_SHARES))

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const CODE_POINT_LIMIT = 16_000_000

function assertInteger(name, value, { positive = false } = {}) {
  if (!Number.isSafeInteger(value) || value < (positive ? 1 : 0)) {
    throw new TypeError(`${name} must be a ${positive ? 'positive' : 'non-negative'} safe integer`)
  }
}

/**
 * Exact effective-envelope arithmetic for one routed model.
 * E = W - min(O, floor(W/4)); S = floor(0.6E); B = min(floor(0.2S), 25000).
 */
export function computePressureBudget(contextWindow, requestedOutputTokens) {
  assertInteger('contextWindow', contextWindow, { positive: true })
  assertInteger('requestedOutputTokens', requestedOutputTokens)
  const outputReserve = Math.min(requestedOutputTokens, Math.floor(contextWindow / 4))
  const effectiveEnvelope = contextWindow - outputReserve
  const softThreshold = Math.floor(SOFT_RATIO * effectiveEnvelope)
  const rebuildBudget = Math.min(Math.floor(REBUILD_RATIO * softThreshold), MAX_REBUILD_TOKENS)
  return Object.freeze({
    contextWindow,
    requestedOutputTokens,
    outputReserve,
    effectiveEnvelope,
    softThreshold,
    rebuildBudget,
    replacementHardCap: Math.floor(REPLACEMENT_HARD_RATIO * softThreshold),
    retainTokens: Math.floor(RECENT_RETAIN_RATIO * effectiveEnvelope),
  })
}

/** Largest-remainder apportionment: integer shares always total B exactly. */
export function allocateShareBudgets(totalTokens) {
  assertInteger('totalTokens', totalTokens)
  const result = {}
  const remainders = []
  let used = 0
  for (const [index, key] of SECTION_KEYS.entries()) {
    const exact = totalTokens * SECTION_SHARES[key] / 100
    const base = Math.floor(exact)
    result[key] = base
    used += base
    remainders.push({ key, index, remainder: exact - base })
  }
  remainders.sort((a, b) => b.remainder - a.remainder || a.index - b.index)
  for (let i = 0; i < totalTokens - used; i += 1) result[remainders[i].key] += 1
  return Object.freeze(result)
}

export function codePointLength(text) {
  return Array.from(text).length
}

export function cjkCodePointCount(text) {
  let count = 0
  for (const point of text) if (CJK.test(point)) count += 1
  return count
}

/**
 * Price one section with DSH's own estimator, then floor CJK density at
 * 0.8 token/code point. The max avoids double charging mixed-language text.
 */
export function priceText(meter, text) {
  if (meter === undefined || typeof meter.estimateMessage !== 'function') {
    throw new TypeError('a token meter with estimateMessage is required')
  }
  if (typeof text !== 'string') throw new TypeError('text must be a string')
  const heuristic = meter.estimateMessage(createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }))
  const cjkFloor = Math.ceil(cjkCodePointCount(text) * 0.8)
  return Math.max(heuristic, cjkFloor)
}

export function sectionMarkers(key) {
  const open = `<fishball-continuity-section part="${key}" share="${SECTION_SHARES[key]}">`
  const close = '</fishball-continuity-section>'
  return { open, close }
}

export function wrapSection(key, body) {
  if (!(key in SECTION_SHARES)) throw new TypeError(`unknown continuity section: ${key}`)
  const { open, close } = sectionMarkers(key)
  return `${open}\n${body}\n${close}`
}

function prefixWithinBudget(text, budget, suffix, fits) {
  const points = Array.from(text)
  let low = 0
  let high = Math.min(points.length, CODE_POINT_LIMIT)
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = points.slice(0, mid).join('') + suffix
    if (fits(candidate)) low = mid
    else high = mid - 1
  }
  return points.slice(0, low).join('') + (low < points.length ? suffix : '')
}

/** Trim only at Unicode code-point boundaries; never split a surrogate pair. */
export function fitTextToBudget(meter, text, budget, suffix = '\n…（本段按预算截断）') {
  assertInteger('budget', budget)
  if (priceText(meter, text) <= budget) return text
  if (priceText(meter, suffix) > budget) return ''
  return prefixWithinBudget(text, budget, suffix, candidate => priceText(meter, candidate) <= budget)
}

/** A fixed marker, budget-checked body, and closing marker form one priced section. */
export function fitSection(meter, key, body, budget) {
  assertInteger('budget', budget)
  const suffix = '\n…（本段按预算截断；请按会话原文或 read 回读）'
  const wrapped = wrapSection(key, body)
  if (priceText(meter, wrapped) <= budget) return wrapped
  const empty = wrapSection(key, '')
  if (priceText(meter, empty) > budget) {
    throw new RangeError(`continuity section framing for ${key} exceeds its share (${budget} tokens)`)
  }
  const candidate = prefixWithinBudget(body, budget, suffix, prefix => priceText(meter, wrapSection(key, prefix)) <= budget)
  return wrapSection(key, candidate)
}
