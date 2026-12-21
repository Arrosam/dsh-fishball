import { createHash } from 'node:crypto'
import {
  SECTION_KEYS,
  priceText,
  wrapSection,
} from './budget.js'
import { ContinuityValidationError } from './errors.js'

export const SUMMARY_HEADINGS = Object.freeze([
  '目标与原话指针',
  '已完成与证据',
  '进行中与写集合',
  '等待与未验',
  '下一步与检索词',
])

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonical(value[key])
    }
    return out
  }
  return value
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * Digest the complete durable content addressed by sessionId + the exact
 * surface seq list, not merely the range's endpoints.
 */
export function hashCompactionSpan(session, seqs) {
  if (!Array.isArray(seqs) || seqs.length === 0) {
    throw new ContinuityValidationError('EMPTY_COMPACTION_SPAN', 'compaction span has no seqs to digest')
  }
  const events = seqs.map((seq) => {
    const event = session.eventAt(seq)
    if (event === undefined || event === null) {
      throw new ContinuityValidationError('MISSING_SNAPSHOT_EVENT', `snapshot event seq ${seq} is no longer readable`)
    }
    return { seq, event }
  })
  const material = JSON.stringify(canonical({ sessionId: session.id, events }))
  return sha256Hex(Buffer.from(material, 'utf8'))
}

export function verifySnapshotUnchanged(session, seqs, expectedDigest) {
  const actualDigest = hashCompactionSpan(session, seqs)
  if (actualDigest !== expectedDigest) {
    throw new ContinuityValidationError(
      'SNAPSHOT_CHANGED',
      `covered session events changed during summary generation (expected ${expectedDigest}, got ${actualDigest})`,
    )
  }
  return actualDigest
}

/**
 * Re-read every referenced brief through a caller supplied reader. A changed
 * revision or changed bytes both mean the rendered snapshot is stale.
 */
export function verifyBriefSnapshots(snapshots, readSnapshot) {
  for (const before of snapshots) {
    let after
    try {
      after = readSnapshot(before.path)
    } catch (error) {
      throw new ContinuityValidationError(
        'BRIEF_REVISION_STALE',
        `project brief became unreadable during summary generation: ${before.path}`,
        { cause: error },
      )
    }
    if (after.revision !== before.revision || after.digest !== before.digest) {
      throw new ContinuityValidationError(
        'BRIEF_REVISION_STALE',
        `project brief changed during summary generation: ${before.path} `
        + `(revision ${String(before.revision)} → ${String(after.revision)})`,
      )
    }
  }
}

export function verifyReplacementSize({ meter, softThreshold, replacementTokens, shadowedTokens }) {
  const hardCap = Math.floor(0.8 * softThreshold)
  if (!Number.isFinite(replacementTokens) || replacementTokens > hardCap) {
    throw new ContinuityValidationError(
      'REPLACEMENT_OVER_HARD_CAP',
      `framed replacement is ${replacementTokens} tokens, above floor(0.8S)=${hardCap}`,
    )
  }
  if (!Number.isFinite(shadowedTokens) || replacementTokens >= shadowedTokens) {
    throw new ContinuityValidationError(
      'SUMMARY_NOT_SMALLER',
      `framed replacement is not smaller than the covered span (${replacementTokens} >= ${shadowedTokens} tokens)`,
    )
  }
  return { hardCap, replacementTokens, shadowedTokens }
}

/** Check the six fixed markers, order, non-empty bodies, individual shares and total B. */
export function verifySectionCompleteness(text, budgets, meter) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new ContinuityValidationError('EMPTY_REBUILD', 'six-part rebuild is empty')
  }
  let cursor = 0
  let total = 0
  const parts = []
  for (const key of SECTION_KEYS) {
    const open = `<fishball-continuity-section part="${key}" share="`
    const start = text.indexOf(open, cursor)
    if (start < 0 || text.slice(cursor, start).trim() !== '') {
      throw new ContinuityValidationError('MISSING_SECTION', `missing or out-of-order six-part marker for ${key}`)
    }
    const openEnd = text.indexOf('>', start)
    const close = '</fishball-continuity-section>'
    const end = openEnd < 0 ? -1 : text.indexOf(close, openEnd + 1)
    if (openEnd < 0 || end < 0) {
      throw new ContinuityValidationError('UNCLOSED_SECTION', `unclosed six-part marker for ${key}`)
    }
    if (text.indexOf(open, start + 1) !== -1 && text.indexOf(open, start + 1) < end) {
      throw new ContinuityValidationError('NESTED_SECTION', `nested section marker inside ${key}`)
    }
    const body = text.slice(openEnd + 1, end).trim()
    if (body.length === 0) {
      throw new ContinuityValidationError('EMPTY_SECTION', `six-part section ${key} has no content`)
    }
    const part = text.slice(start, end + close.length)
    const tokens = priceText(meter, part)
    if (!Number.isInteger(budgets[key]) || budgets[key] < 0 || tokens > budgets[key]) {
      throw new ContinuityValidationError(
        'SECTION_OVER_BUDGET',
        `six-part section ${key} costs ${tokens} tokens, over its share ${budgets[key]}`,
      )
    }
    total += tokens
    parts.push({ key, body, text: part, tokens })
    cursor = end + close.length
  }
  if (text.slice(cursor).trim() !== '') {
    throw new ContinuityValidationError('TRAILING_SECTION', 'unexpected content after the sixth section')
  }
  const aggregate = priceText(meter, text)
  const budget = Object.values(budgets).reduce((sum, value) => sum + value, 0)
  if (total > budget || aggregate > budget) {
    throw new ContinuityValidationError(
      'REBUILD_OVER_BUDGET',
      `six-part rebuild costs ${Math.max(total, aggregate)} tokens, over B=${budget}`,
    )
  }
  return { parts, totalTokens: total, aggregateTokens: aggregate, budgetTokens: budget }
}

function normalizedHeading(line) {
  const trimmed = line.trim()
  let match = /^#{1,4}\s+(.+?)\s*#*\s*$/.exec(trimmed)
  if (match === null) match = /^\*\*(.+?)\*\*\s*$/.exec(trimmed)
  if (match === null) return undefined
  return match[1].replace(/^\d+[.、):：\s]+/u, '').replace(/[:：]\s*$/u, '').trim()
}

/** Parse the five mandated handoff headings. Missing/duplicate headings fail closed. */
export function parseSummarySections(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  const lines = text.split('\n')
  const found = []
  for (const [lineIndex, line] of lines.entries()) {
    const heading = normalizedHeading(line)
    if (heading === undefined) continue
    const sectionIndex = SUMMARY_HEADINGS.indexOf(heading)
    if (sectionIndex >= 0) found.push({ lineIndex, sectionIndex })
  }
  const seen = new Set()
  for (const item of found) {
    if (seen.has(item.sectionIndex)) {
      throw new ContinuityValidationError('SUMMARY_SUBSECTION_DUPLICATE', `duplicate handoff heading: ${SUMMARY_HEADINGS[item.sectionIndex]}`)
    }
    seen.add(item.sectionIndex)
  }
  const missing = SUMMARY_HEADINGS.filter((_, index) => !seen.has(index))
  if (missing.length > 0) {
    throw new ContinuityValidationError('SUMMARY_SUBSECTIONS_MISSING', `handoff summary is missing: ${missing.join('、')}`)
  }
  found.sort((a, b) => a.lineIndex - b.lineIndex)
  const bodies = SUMMARY_HEADINGS.map(() => '')
  for (let i = 0; i < found.length; i += 1) {
    const current = found[i]
    const next = found[i + 1]
    bodies[current.sectionIndex] = lines.slice(current.lineIndex + 1, next?.lineIndex ?? lines.length).join('\n').trim()
  }
  return bodies
}

export function composeSummarySections(bodies) {
  return SUMMARY_HEADINGS.map((heading, index) => `### ${heading}\n${bodies[index] ?? ''}`.trimEnd()).join('\n\n')
}

function longestPrefix(text, fits) {
  const points = Array.from(text)
  let low = 0
  let high = points.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (fits(points.slice(0, mid).join(''))) low = mid
    else high = mid - 1
  }
  return points.slice(0, low).join('')
}

/**
 * Enforce the summary share. When over budget the final retrieval-keyword
 * subsection is filled first; the other four headings remain present and only
 * their remaining prose is trimmed. The wrapper cost is included in pricing.
 */
export function fitSummaryToBudget(meter, raw, budget) {
  const bodies = parseSummarySections(raw)
  const wrap = candidateBodies => wrapSection('summary', composeSummarySections(candidateBodies))
  const fits = candidate => priceText(meter, wrap(candidate)) <= budget
  if (fits(bodies)) return { text: wrap(bodies), trimmed: false }
  const skeleton = SUMMARY_HEADINGS.map(() => '')
  if (!fits(skeleton)) {
    throw new ContinuityValidationError('SUMMARY_BUDGET_TOO_SMALL', `summary heading framing exceeds its ${budget}-token share`)
  }
  const suffix = '\n…（本段按摘要预算截断）'
  const lastIndex = bodies.length - 1
  let output = skeleton.slice()
  if (fits(bodies.map((body, index) => index === lastIndex ? body : ''))) {
    output[lastIndex] = bodies[lastIndex]
  } else {
    const prefix = longestPrefix(bodies[lastIndex], body => fits(skeleton.map((empty, index) => index === lastIndex ? body + (body.length < bodies[lastIndex].length ? suffix : '') : empty)))
    output[lastIndex] = prefix + suffix
    return { text: wrap(output), trimmed: true }
  }
  for (let index = lastIndex - 1; index >= 0; index -= 1) {
    const full = bodies[index]
    const withFull = output.slice()
    withFull[index] = full
    if (fits(withFull)) {
      output = withFull
      continue
    }
    const prefix = longestPrefix(full, body => {
      const candidate = output.slice()
      candidate[index] = body + (body.length < full.length ? suffix : '')
      return fits(candidate)
    })
    if (prefix.length > 0) output[index] = prefix + suffix
  }
  return { text: wrap(output), trimmed: true }
}
