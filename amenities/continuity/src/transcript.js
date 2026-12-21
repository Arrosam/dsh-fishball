import { priceText, wrapSection } from './budget.js'

function textBlocks(content) {
  return (Array.isArray(content) ? content : [])
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
}

function visibleMessage(message, { humanOnly = false } = {}) {
  if (message === null || message === undefined) return ''
  const sourceKind = message.source?.kind
  if (message.role === 'system' || message.role === 'developer') return ''
  if (sourceKind === 'compact-checkpoint') return ''
  if (message.role === 'assistant') {
    return (message.content ?? [])
      .map(block => block.type === 'text' ? block.text : block.type === 'tool-call' ? `[tool-call ${block.name ?? 'unknown'}]` : '')
      .filter(Boolean).join('\n').trim()
  }
  if (message.role === 'user') {
    if (sourceKind !== undefined && sourceKind !== 'user') return ''
    return textBlocks(message.content).map(block => block.text).join('\n').trim()
  }
  if (humanOnly) return ''
  if (message.role === 'tool' || sourceKind === 'tool') {
    const size = textBlocks(message.content).reduce((sum, block) => sum + block.text.length, 0)
    return `[tool-result callId=${message.toolCallId ?? message.source?.callId ?? 'unknown'} chars=${size}]`
  }
  return textBlocks(message.content).map(block => block.text).join('\n').trim()
}

function messageForEvent(session, event) {
  try {
    const derived = session.deriveEventMessage?.(event)
    if (derived !== null && derived !== undefined) return derived
  } catch { /* fall back to the persisted envelope */ }
  if (event.type === 'assistant/message' || event.type === 'tool/result' || event.type === 'developer/message') return event.data?.message ?? null
  if (event.type === 'user/message' || event.type === 'system/message') return event.data ?? null
  return null
}

/**
 * Group current surface nodes by durable turn boundaries. Checkpoints written
 * at idle are singleton groups; injected non-human messages never start one.
 */
export function surfaceTurnGroups(session) {
  const nodes = session.surface.nodes
  const events = session.snapshotEvents()
  const keyBySeq = new Map()
  let current = null
  for (const event of events) {
    if (event.type === 'turn/start') {
      current = `turn:${event.data?.turn ?? event.seq}@${event.seq}`
      keyBySeq.set(event.seq, current)
      continue
    }
    if (event.type === 'turn/end') {
      if (current !== null) keyBySeq.set(event.seq, current)
      current = null
      continue
    }
    if (event.type === 'user/message' && event.data?.source?.kind === 'compact-checkpoint' && current === null) {
      keyBySeq.set(event.seq, `checkpoint:${event.seq}`)
      continue
    }
    if (current === null && event.type === 'user/message' && event.data?.source?.kind === 'user') {
      current = `user:${event.seq}`
    }
    if (current !== null) keyBySeq.set(event.seq, current)
  }
  const groups = []
  for (const seq of nodes) {
    const event = session.eventAt(seq)
    if (event?.type === 'system/message') continue
    const key = keyBySeq.get(seq) ?? `node:${seq}`
    const previous = groups.at(-1)
    const message = messageForEvent(session, event)
    if (previous?.key === key) {
      previous.seqs.push(seq)
      if (message !== null && message !== undefined) previous.messages.push(message)
    } else {
      groups.push({ key, seqs: [seq], messages: message === null || message === undefined ? [] : [message] })
    }
  }
  return groups
}

function renderTurn(group, index) {
  const lines = []
  for (const message of group.messages) {
    const text = visibleMessage(message)
    if (text === '') continue
    const role = message.role === 'assistant' ? 'assistant' : message.role === 'tool' ? 'tool' : 'user'
    lines.push(`${role}: ${text}`)
  }
  if (lines.length === 0) return ''
  return `[完整 turn ${index} | seq=${group.seqs[0]}..${group.seqs.at(-1)}]\n${lines.join('\n')}`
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
 * 22% recent-turns share: newest whole turns are packed verbatim. If even the
 * newest turn is too large, retain its head/tail (600 code points each when
 * the share allows) plus an exact sessionId/seq pointer.
 */
export function buildRecentTurnsSection(session, meter, budget) {
  const fits = body => priceText(meter, wrapSection('recentTurns', body)) <= budget
  const rawGroups = surfaceTurnGroups(session)
  const turns = rawGroups.map((group, index) => ({ ...group, text: renderTurn(group, index + 1) })).filter(turn => turn.text !== '')
  const lastSeq = session.surface.nodes.at(-1) ?? session.seq
  if (turns.length === 0) return wrapSection('recentTurns', `无可摘录的对话 turn；sessionId=${session.id} seq=${lastSeq}。`)
  const selected = []
  let startIndex = turns.length
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const trial = [turns[index].text, ...selected].join('\n\n')
    if (fits(trial)) {
      selected.unshift(turns[index].text)
      startIndex = index
    } else {
      break
    }
  }
  if (selected.length > 0) {
    let body = selected.join('\n\n')
    if (startIndex > 0) {
      const more = `\n…另有 ${startIndex} 个更早 turn 未纳入本段；按 sessionId=${session.id} 与 seq 回读原文。`
      if (fits(body + more)) body += more
    }
    return wrapSection('recentTurns', body)
  }
  // The newest complete turn alone exceeds the share: degrade explicitly.
  const newest = turns.at(-1)
  const points = Array.from(newest.text)
  const pointer = `\n[sessionId=${session.id} | seq=${newest.seqs[0]}..${newest.seqs.at(-1)} | 最后完整 turn 超过 22% 预算]`
  const compose = (headLimit, tailLimit) => {
    const headChars = Math.min(headLimit, points.length)
    const tailChars = Math.min(tailLimit, Math.max(0, points.length - headChars))
    const head = points.slice(0, headChars).join('')
    const tail = tailChars > 0 ? points.slice(-tailChars).join('') : ''
    return `${head}${tailChars > 0 ? '\n…（中间按 seq 回读）…\n' : ''}${tail}${pointer}`
  }
  if (!fits(compose(600, 600))) {
    let low = 0
    let high = 600
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (fits(compose(mid, mid))) low = mid
      else high = mid - 1
    }
    if (low > 0 || fits(compose(0, 0))) return wrapSection('recentTurns', compose(low, low))
    // Tiny model windows may not fit the pointer with any excerpt; keep the pointer itself.
    const minimal = `sessionId=${session.id} seq=${newest.seqs[0]}..${newest.seqs.at(-1)}`
    return wrapSection('recentTurns', longestPrefix(minimal, body => fits(body)) || 'seq pointer unavailable')
  }
  return wrapSection('recentTurns', compose(600, 600))
}

/** Newest-first verbatim human messages, excluding text already carried by recentTurns. */
export function collectHumanUserTexts(session, recentBody = '') {
  const norm = text => text.replace(/\s+/g, ' ').trim()
  const recentNorm = norm(recentBody)
  const rows = []
  for (const event of session.snapshotEvents()) {
    if (event.type !== 'user/message' || event.data?.source?.kind !== 'user') continue
    const text = textBlocks(event.data.content).map(block => block.text).join('')
    if (text.trim() === '') continue
    if (recentNorm.includes(norm(text))) continue
    rows.push({ seq: event.seq, text, at: event.time })
  }
  return rows.reverse()
}

export function buildUserWordsSection(session, meter, budget, recentBody = '') {
  const fits = body => priceText(meter, wrapSection('userWords', body)) <= budget
  const rows = collectHumanUserTexts(session, recentBody)
  if (rows.length === 0) return wrapSection('userWords', '（较早真实用户原话为空，或已逐字包含在 recentTurns 中；未用系统通知冒充原话。）')
  const selected = []
  let skipped = 0
  for (const row of rows) {
    const text = row.text.replace(/\r\n?/g, '\n')
    const stamp = typeof row.at === 'string' ? ` @ ${row.at}` : ''
    const block = `[user seq=${row.seq}${stamp}]\n${text}`
    const trial = [...selected, block].join('\n\n')
    if (fits(trial)) selected.push(block)
    else skipped += 1
  }
  if (selected.length === 0) {
    const pointers = rows.slice(0, 8).map(row => `seq=${row.seq} len=${Array.from(row.text).length}`).join(', ')
    return wrapSection('userWords', `较早原话单条超过本段预算；逐字原文请按指针回读：${pointers}`)
  }
  let body = selected.join('\n\n')
  if (skipped > 0) {
    const note = `\n…另有 ${skipped} 条真实用户原话未纳入本段（超预算）；按 sessionId=${session.id} + seq 回读。`
    if (fits(body + note)) body += note
  }
  return wrapSection('userWords', body)
}
