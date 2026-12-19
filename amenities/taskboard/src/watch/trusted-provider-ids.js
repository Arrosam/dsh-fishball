/**
 * Host-side capture of provider message identifiers from the Watch Session's recorded MCP tool
 * results. The model never sees or writes these session events; only the finish plugin reads them
 * from exec.agent.session.snapshotEvents() and forwards the captured records to the coordinator.
 * The fingerprint uses only a matched recorded provider id (or the frozen fallback when the
 * connector exposes none); free-form model evidence is never treated as a trusted identifier.
 */
import { WATCH_SOURCE_MANIFESTS } from './sources/index.js'
import { normalizeSender, normalizeText } from './dedupe.js'

export const TRUSTED_ID = Object.freeze({
  maxRecords: 500,
  maxIdChars: 256,
  maxFieldChars: 512,
  idFields: Object.freeze({
    messageId: Object.freeze(['message_id', 'messageId', 'provider_message_id', 'providerMessageId']),
    threadId: Object.freeze(['thread_id', 'threadId', 'provider_thread_id', 'providerThreadId']),
    emailId: Object.freeze(['email_id', 'emailId']),
  }),
  metaFields: Object.freeze(['subject', 'sender', 'from', 'date', 'received_at', 'receivedAt']),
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
  const keyed = /(?:message[-_ ]?id|message_id|thread[-_ ]?id|thread_id|provider[-_ ]?id|email[-_ ]?id)\s*[:=]\s*<?([^\s>,;]+)>?/iu.exec(text)
  if (keyed) return normalizeProviderId(keyed[1])
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/u.exec(text)
  return bracketed ? normalizeProviderId(bracketed[1]) : ''
}

function clipped(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' ? undefined : [...text].slice(0, TRUSTED_ID.maxFieldChars).join('')
}

function collectFromValue(value, found, depth = 0) {
  if (depth > 6 || found.length >= TRUSTED_ID.maxRecords) return
  if (Array.isArray(value)) {
    for (const item of value) collectFromValue(item, found, depth + 1)
    return
  }
  if (value === null || typeof value !== 'object') return
  const ids = []
  for (const field of [...TRUSTED_ID.idFields.messageId, ...TRUSTED_ID.idFields.threadId, ...TRUSTED_ID.idFields.emailId]) {
    if (typeof value[field] === 'string') {
      const id = normalizeProviderId(value[field])
      if (id !== '' && id.length <= TRUSTED_ID.maxIdChars) ids.push(id)
    }
  }
  if (ids.length > 0) {
    const subject = clipped(value.subject)
    const sender = clipped(value.sender ?? value.from)
    const date = clipped(value.date ?? value.received_at ?? value.receivedAt)
    for (const id of new Set(ids)) {
      found.push(Object.freeze({
        id,
        ...(subject === undefined ? {} : { subject }),
        ...(sender === undefined ? {} : { sender }),
        ...(date === undefined ? {} : { date }),
      }))
    }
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

/**
 * Read tool/call names and tool/result messages from the fresh Watch Session events and capture
 * provider ids for vetted source tools only. Returns flat records [{source, id, ...meta}].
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
    for (const record of parseToolResult(message)) {
      if (!bySource.has(source)) bySource.set(source, [])
      const list = bySource.get(source)
      if (list.length >= TRUSTED_ID.maxRecords) break
      if (!list.some((item) => item.id === record.id)) list.push(Object.freeze({ source, ...record }))
    }
  }
  return Object.freeze([...bySource.values()].flat())
}

/**
 * Resolve the provider id for one reported reply from host-captured records. Returns
 * { id } (trusted identity), { id: '' } (connector exposed no id -> frozen fallback), or
 * { reject: true } when model evidence claims an id not recorded for that source.
 */
export function resolveProviderId(reply, providerRecords) {
  const source = typeof reply?.source === 'string' ? reply.source : ''
  const records = Array.isArray(providerRecords)
    ? providerRecords.filter((record) => record?.source === source && typeof record.id === 'string' && record.id !== '')
    : []
  const claimed = claimedProviderId(reply?.evidence)
  if (records.length === 0) {
    // No recorded provider id for this source; the fallback tuple is safe because it ignores evidence.
    return { id: '' }
  }
  if (claimed !== '') {
    const matched = records.find((record) => record.id === claimed)
    return matched === undefined ? { reject: true } : { id: matched.id }
  }
  const unique = [...new Set(records.map((record) => record.id))]
  if (unique.length === 1) return { id: unique[0] }
  const sender = normalizeSender(reply?.sender)
  const conversation = normalizeText(reply?.conversation)
  const bySender = unique.filter((id) => {
    const record = records.find((item) => item.id === id)
    if (sender === '' || record?.sender === undefined) return false
    if (normalizeSender(record.sender) === sender) return true
    return conversation !== '' && record?.subject !== undefined && normalizeText(record.subject) === conversation
  })
  if (bySender.length === 1) return { id: bySender[0] }
  return { reject: true }
}
