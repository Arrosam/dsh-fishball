/**
 * Host-side capture of provider message identifiers from the Watch Session's recorded MCP tool
 * results. The model never sees or writes these session events; only the finish plugin reads them
 * from exec.agent.session.snapshotEvents() and forwards the captured records to the coordinator.
 * The fingerprint uses only a matched recorded provider id (or the frozen fallback when the
 * connector exposes none); free-form model evidence is never treated as a trusted identifier.
 */
import { WATCH_SOURCE_MANIFESTS } from './sources/index.js'
import { normalizeSender, normalizeText, receivedAtMinute } from './dedupe.js'

export const TRUSTED_ID = Object.freeze({
  maxRecords: 500,
  maxAliases: 16,
  maxDepth: 6,
  maxIdChars: 256,
  maxFieldChars: 512,
  idFields: Object.freeze({
    messageId: Object.freeze(['message_id', 'messageId', 'provider_message_id', 'providerMessageId']),
    threadId: Object.freeze(['thread_id', 'threadId', 'provider_thread_id', 'providerThreadId']),
    emailId: Object.freeze(['email_id', 'emailId']),
  }),
  // One provider message may expose message/email/thread ids together. The per-message id is the
  // preferred stable identity; thread_id is conversation-scoped, so it is only a fallback/alias.
  idPreference: Object.freeze(['messageId', 'emailId', 'threadId']),
  metaFields: Object.freeze(['subject', 'sender', 'from', 'date', 'received_at', 'receivedAt', 'conversation', 'channel']),
  // Only an explicitly keyed provider-id claim counts. Bare "<addr@example.com>" is an ordinary
  // email display/address string in prose (for example "Mia <mia@example.com>"), not a claim.
  keyedClaim: /(?:message[-_ ]?id|message_id|thread[-_ ]?id|thread_id|provider[-_ ]?id|email[-_ ]?id)\s*[:=]\s*<?([^\s>,;]+)>?/iu,
})

/** Canonical provider id: trimmed, unquoted, RFC angle brackets removed. */
export function normalizeProviderId(value) {
  if (typeof value !== 'string') return ''
  let text = value.trim()
  if (text.startsWith('<') && text.endsWith('>')) text = text.slice(1, -1).trim()
  return text
}

/** Extract the provider id claim from model-supplied evidence (used only to match/refuse, never trusted alone). */
export function claimedProviderId(evidence) {
  const text = normalizeText(evidence)
  if (!text) return ''
  const keyed = TRUSTED_ID.keyedClaim.exec(text)
  return keyed ? normalizeProviderId(keyed[1]) : ''
}

function clipped(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' ? undefined : [...text].slice(0, TRUSTED_ID.maxFieldChars).join('')
}

function metadataOf(value) {
  const subject = clipped(value.subject)
  const sender = clipped(value.sender ?? value.from)
  const date = clipped(value.date ?? value.received_at ?? value.receivedAt)
  const conversation = clipped(value.conversation ?? value.channel)
  return {
    ...(subject === undefined ? {} : { subject }),
    ...(sender === undefined ? {} : { sender }),
    ...(date === undefined ? {} : { date }),
    ...(conversation === undefined ? {} : { conversation }),
  }
}

/** Collect alias ids for one tool-result object in preference order, tagged with their role rank. */
function idsOf(value) {
  const ids = []
  let rank = 0
  for (const role of TRUSTED_ID.idPreference) {
    for (const field of TRUSTED_ID.idFields[role]) {
      if (typeof value[field] !== 'string') continue
      const id = normalizeProviderId(value[field])
      if (id === '' || id.length > TRUSTED_ID.maxIdChars) continue
      if (!ids.some((item) => item.id === id)) ids.push({ id, rank })
    }
    rank += 1
  }
  return ids
}

function collectFromValue(value, found, depth = 0) {
  if (depth > TRUSTED_ID.maxDepth || found.length >= TRUSTED_ID.maxRecords) return
  if (Array.isArray(value)) {
    for (const item of value) collectFromValue(item, found, depth + 1)
    return
  }
  if (value === null || typeof value !== 'object') return
  const ids = idsOf(value)
  if (ids.length > 0) {
    found.push({ ids, meta: metadataOf(value) })
  }
  for (const [key, child] of Object.entries(value)) {
    if (TRUSTED_ID.metaFields.includes(key)) continue
    if (child !== null && typeof child === 'object') collectFromValue(child, found, depth + 1)
  }
}

function textOfMessage(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  return content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n')
}

function parseToolResult(message) {
  const text = textOfMessage(message)
  if (text === '') return []
  let parsed
  try { parsed = JSON.parse(text) } catch { return [] }
  const found = []
  collectFromValue(parsed, found)
  return found
}

function mergeMeta(target, meta) {
  for (const [key, value] of Object.entries(meta)) {
    if (target[key] === undefined && value !== undefined) target[key] = value
  }
}

const META_KEYS = Object.freeze(['subject', 'sender', 'date', 'conversation'])
function sameMeta(a, b) {
  let compared = 0
  for (const key of META_KEYS) {
    if (a[key] === undefined || b[key] === undefined) continue
    compared += 1
    if (key === 'sender') {
      if (normalizeSender(a[key]) !== normalizeSender(b[key])) return false
    } else if (key === 'date') {
      const am = receivedAtMinute(a[key])
      const bm = receivedAtMinute(b[key])
      if (am !== '' && bm !== '' ? am !== bm : normalizeText(a[key]) !== normalizeText(b[key])) return false
    } else if (normalizeText(a[key]) !== normalizeText(b[key])) return false
  }
  return compared > 0
}
const bestRank = (group) => Math.min(...group.ids.map((item) => item.rank))

function mergeGroups(target, source, preferTargetMeta = true) {
  const ranks = new Map(target.ids.map((item) => [item.id, item.rank]))
  for (const item of source.ids) {
    const prior = ranks.get(item.id)
    if (prior === undefined || item.rank < prior) ranks.set(item.id, item.rank)
  }
  const ordered = [...ranks.entries()]
    .map(([id, rank], index) => ({ id, rank, index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, TRUSTED_ID.maxAliases)
  target.ids = ordered.map((item) => ({ id: item.id, rank: item.rank }))
  if (preferTargetMeta) mergeMeta(target.meta, source.meta)
  else mergeMeta(source.meta, target.meta)
}

/** Merge candidates whose ids overlap (explicit aliases of one provider message) into one record. */
function mergeCandidates(candidates) {
  const groups = []
  for (const candidate of candidates) {
    const candidateIds = new Set(candidate.ids.map((item) => item.id))
    const matches = groups.filter((group) => group.ids.some((item) => candidateIds.has(item.id)))
    if (matches.length === 0) {
      const meta = {}
      mergeMeta(meta, candidate.meta)
      groups.push({ ids: candidate.ids.map((item) => ({ ...item })), meta })
      continue
    }
    const merged = matches[0]
    for (const extra of matches.slice(1)) groups.splice(groups.indexOf(extra), 1)
    mergeGroups(merged, { ids: candidate.ids, meta: candidate.meta })
  }
  // Across separate tool results, a lower-precedence alias record (thread/email id) with the same
  // metadata as a higher-precedence per-message record is folded into that canonical record.
  let mergedAny = true
  while (mergedAny) {
    mergedAny = false
    for (let i = 0; i < groups.length && !mergedAny; i += 1) {
      for (let j = i + 1; j < groups.length; j += 1) {
        if (bestRank(groups[i]) === bestRank(groups[j])) continue
        if (!sameMeta(groups[i].meta, groups[j].meta)) continue
        const keep = bestRank(groups[i]) < bestRank(groups[j]) ? i : j
        const drop = keep === i ? j : i
        mergeGroups(groups[keep], groups[drop], keep === i)
        groups.splice(drop, 1)
        mergedAny = true
        break
      }
    }
  }
  return groups
}

/**
 * Read tool/call names and tool/result messages from the fresh Watch Session events and capture
 * provider ids for vetted source tools only. Returns flat records [{source, id, aliases?, ...meta}]
 * where aliases of one provider message are canonicalized to the preferred stable id.
 */
export function collectTrustedProviderRecords(events, manifests = WATCH_SOURCE_MANIFESTS) {
  if (!Array.isArray(events)) return []
  const sourceByTool = new Map()
  for (const manifest of manifests) {
    for (const tool of manifest?.tools ?? []) {
      if (typeof tool?.publicName === 'string') sourceByTool.set(tool.publicName, manifest.id)
    }
  }
  const calls = new Map()
  for (const event of events) {
    if (event?.type === 'tool/call' && typeof event.data?.callId === 'string' && typeof event.data?.name === 'string') {
      calls.set(event.data.callId, event.data.name)
    }
  }
  const bySource = new Map()
  for (const event of events) {
    if (event?.type !== 'tool/result') continue
    const message = event.data?.message ?? event.data
    const callId = message?.toolCallId ?? message?.source?.callId
    const toolName = typeof callId === 'string' ? calls.get(callId) : undefined
    const source = typeof toolName === 'string' ? sourceByTool.get(toolName) : undefined
    if (source === undefined) continue
    if (!bySource.has(source)) bySource.set(source, [])
    const list = bySource.get(source)
    if (list.length >= TRUSTED_ID.maxRecords) break
    for (const candidate of parseToolResult(message)) {
      if (list.length >= TRUSTED_ID.maxRecords) break
      list.push(candidate)
    }
  }
  const records = []
  for (const [source, candidates] of bySource) {
    for (const group of mergeCandidates(candidates)) {
      if (records.length >= TRUSTED_ID.maxRecords) break
      const [id, ...aliases] = group.ids.map((item) => item.id)
      if (id === undefined) continue
      records.push(Object.freeze({
        source, id,
        ...(aliases.length === 0 ? {} : { aliases: Object.freeze(aliases) }),
        ...group.meta,
      }))
    }
  }
  return Object.freeze(records)
}

function normalizeRecord(record, source) {
  if (record === null || typeof record !== 'object' || record.source !== source || typeof record.id !== 'string') return undefined
  const id = normalizeProviderId(record.id)
  if (id === '' || id.length > TRUSTED_ID.maxIdChars) return undefined
  const aliases = Array.isArray(record.aliases)
    ? [...new Set(record.aliases
        .filter((value) => typeof value === 'string')
        .map(normalizeProviderId)
        .filter((value) => value !== '' && value !== id && value.length <= TRUSTED_ID.maxIdChars))]
      .slice(0, TRUSTED_ID.maxAliases)
    : []
  return {
    id, aliases,
    subject: clipped(record.subject),
    sender: clipped(record.sender),
    date: clipped(record.date),
    conversation: clipped(record.conversation),
  }
}

const recordHasId = (record, id) => record.id === id || record.aliases.includes(id)

/** Compare one recorded provider message's metadata with the fields the model reported for its reply. */
function metadataMatch(record, reply) {
  let compared = 0
  const replySender = normalizeSender(reply?.sender)
  const recordSender = normalizeText(record.sender)
  if (replySender !== '' && recordSender !== '') {
    compared += 1
    if (normalizeSender(record.sender) !== replySender) return { matched: false, compared }
  }
  const replyConversation = normalizeText(reply?.conversation)
  if (replyConversation !== '') {
    const labels = [record.subject, record.conversation]
      .filter((value) => typeof value === 'string')
      .map(normalizeText)
      .filter((value) => value !== '')
    if (labels.length > 0) {
      compared += 1
      if (!labels.includes(replyConversation)) return { matched: false, compared }
    }
  }
  const recordDate = normalizeText(record.date)
  const replyDate = normalizeText(reply?.receivedAt)
  if (recordDate !== '' && replyDate !== '') {
    compared += 1
    const recordMinute = receivedAtMinute(record.date)
    const replyMinute = receivedAtMinute(reply.receivedAt)
    if (recordMinute !== '' && replyMinute !== '') {
      if (recordMinute !== replyMinute) return { matched: false, compared }
    } else if (recordDate !== replyDate) return { matched: false, compared }
  }
  return { matched: true, compared }
}

/**
 * Resolve the provider id for one reported reply from host-captured records. Returns
 * { id } (trusted identity), { id: '' } (connector exposed no id -> frozen fallback), or
 * { reject: true } when model evidence claims an id not recorded for that source or the
 * claimed record's metadata does not corroborate the reported reply fields.
 */
export function resolveProviderId(reply, providerRecords) {
  const source = typeof reply?.source === 'string' ? reply.source : ''
  const records = Array.isArray(providerRecords)
    ? providerRecords
        .filter((record) => record?.source === source)
        .map((record) => normalizeRecord(record, source))
        .filter((record) => record !== undefined)
    : []
  if (records.length === 0) {
    // No recorded provider id for this source; the fallback tuple is safe because it ignores evidence.
    return { id: '' }
  }
  const allIds = [...new Set(records.map((record) => record.id))]
  const claimed = claimedProviderId(reply?.evidence)
  if (claimed !== '') {
    const matches = records
      .filter((record) => recordHasId(record, claimed))
      .map((record) => ({ record, ...metadataMatch(record, reply) }))
    if (matches.length === 0) return { reject: true }
    if (matches.some((item) => !item.matched)) return { reject: true }
    const corroborated = matches.filter((item) => item.compared > 0)
    if (corroborated.length > 0) {
      const ids = [...new Set(corroborated.map((item) => item.record.id))]
      return ids.length === 1 ? { id: ids[0] } : { reject: true }
    }
    // No comparable metadata exists to correlate the claim. Safe only when the session recorded a
    // single provider message, so there is no other recorded message to rotate the claim onto.
    return allIds.length === 1 ? { id: allIds[0] } : { reject: true }
  }
  const matched = records
    .map((record) => ({ record, ...metadataMatch(record, reply) }))
    .filter((item) => item.matched && item.compared > 0)
  const matchedIds = [...new Set(matched.map((item) => item.record.id))]
  if (matchedIds.length === 1) return { id: matchedIds[0] }
  // A single recorded id needs no metadata disambiguation (frozen existing behavior); multiple
  // distinct records require a unique metadata match so the model cannot pick among them.
  if (allIds.length === 1) return { id: allIds[0] }
  return { reject: true }
}
