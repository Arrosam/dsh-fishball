/**
 * P01 assertion helpers for the core package tests (test data and text predicates only).
 */
import assert from 'node:assert/strict'

export const FORBIDDEN_GUIDANCE = Object.freeze([
  /\brun_code\b/i,
  /\bptc\b|programmatic tool call|await tools\./i,
  /\bheartbeat_focus\b|heartbeat focus/i,
  /\bschedule_(?:create|list|view|edit|update|delete)\b/,
  /\bset reminders\b|\breminders?\.json\b|\breminders? (?:are|is) local and unprefixed\b/i,
])

/** Every model-visible word of a captured request: system, dynamic contexts, tool declarations and history. */
export function requestText(request) {
  return [
    request.system,
    ...request.tools.map((tool) => [tool.name, tool.description, JSON.stringify(tool.parameters)].join('\n')),
    ...request.messages.map((message) => [message.role, message.source, message.text].join('\n')),
  ].join('\n')
}

/** The role/system instructions of a request (system prompt carried as options.system or a system message). */
export function systemText(request) {
  return [request.system, ...request.messages.filter((message) => message.role === 'system').map((message) => message.text)].filter(Boolean).join('\n')
}

export function toolsByName(request) {
  return Object.fromEntries(request.tools.map((tool) => [tool.name, tool]))
}

export function assertNoForbiddenGuidance(text, where) {
  for (const pattern of FORBIDDEN_GUIDANCE) {
    const match = pattern.exec(text)
    assert.equal(match, null, where + ': obsolete guidance ' + pattern + ' appears as ' + JSON.stringify(match?.[0]) + ': ' + text.slice(Math.max(0, (match?.index ?? 0) - 100), (match?.index ?? 0) + 200))
  }
}

/** Lines that look like an offered option ("A. ", "→", a status move with dropped). */
export function optionLines(text) {
  return String(text).split('\n').filter((line) => /^\s*(?:[A-Z]\. |\d+[.)] )/.test(line))
}

/** The text offers the reader an action to drop/abandon the card or approve it themselves. */
export function assertNoDropOrSelfApproveOffer(text, where) {
  const positiveDrop = /(?:^|\n)\s*(?:[A-Z]\. |\d+[.)] |[-*] )?[^\n]{0,120}(?:→|->)[^\n]{0,120}\bdropp?ed\b|\bstatus\s*[:=]?\s*["']?dropped\b|\bchoose\s+["']?dropped\b/i
  assert.equal(positiveDrop.test(text), false, where + ': offers dropping/discarding the task/card: ' + JSON.stringify(positiveDrop.exec(text)?.[0] ?? '') + ' in ' + text.slice(Math.max(0, positiveDrop.exec(text)?.index ?? 0), (positiveDrop.exec(text)?.index ?? 0) + 240))
  for (const line of optionLines(text)) {
    assert.equal(/\b(?:drop|dropped|abandon|give up|discard)\b/i.test(line), false, where + ': option offers dropping: ' + line)
    assert.equal(/\b(?:approve|accept)\b/i.test(line) && !/\b(?:only the owner|owner\b|cannot|never)\b/i.test(line), false, where + ': option offers self-approval: ' + line)
  }
}

/** A sentence (or line) carries a negation/owner-only guard around action. */
export function hasProtectedStatement(text, action) {
  return String(text).split(/(?<=[.!?])\s+|\n/).some((sentence) => action.test(sentence) && /(?:\bcannot\b|\bcan't\b|\bnever\b|\bmay not\b|\bmust not\b|\bnot allowed\b|\bnot permitted\b|\bonly (?:the )?owner\b|\bowner (?:approves|accepts|decides)\b|\bno (?:way|option) to\b)/i.test(sentence))
}

/** A word appears only in sentences that negate it. */
export function assertOnlyNegatedMention(text, word, where) {
  const pattern = new RegExp('\\b' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i')
  for (const sentence of String(text).split(/(?<=[.!?])\s+|\n/)) {
    if (!pattern.test(sentence)) continue
    assert.ok(/(?:\bno\b|\bnot\b|\bcannot\b|\bcan't\b|\bnever\b|\bwithout\b|\binstead of\b|\bonly\b)/i.test(sentence), where + ': positively mentions ' + word + ': ' + sentence)
  }
}

/** Main's managed-session wording does not contradict its separate task-role sessions. */
export function assertManagedSessionsWording(text, where) {
  const paragraphs = String(text).split(/\n\s*\n/)
  for (const paragraph of paragraphs.filter((p) => /manage only (?:the )?sessions you start/i.test(p))) {
    assert.ok(/task sessions? (?:are|is) not your managed sessions|each is its own Fishball role|tasks? sessions? (?:are|is) (?:separate|their own)/i.test(paragraph), where + ': claims main manages only sessions it starts without excluding task sessions: ' + paragraph)
  }
  assert.ok(/task sessions? (?:are|is) not your managed sessions|each is its own Fishball role/i.test(text), where + ': missing the statement that task sessions are not main\'s managed sessions')
  assert.equal(/task sessions? (?:are|is) your (?:managed )?sessions?/i.test(text), false, where + ': claims task sessions are main\'s managed sessions')
}

/** Every task-facing tool name named in text belongs to the task-callable set. */
export const TASK_CALLABLE = Object.freeze(new Set([
  'taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own',
  'taskboard_append_own', 'taskboard_report_own', 'taskboard_step',
  'taskboard_ask_project', 'taskboard_give_up_own',
  'session_start', 'session_message', 'session_redirect', 'session_read', 'session_stop', 'session_release', 'workspaces_list', 'models_list', 'presets_list',
  'approval_answer', 'question_answer', 'ask_user', 'ask_user_withdraw',
  'private_skill_list', 'private_skill_read', 'own_schedule_create', 'own_schedule_list', 'own_schedule_view', 'own_schedule_edit',
]))

export const MAIN_ONLY_TASKBOARD = Object.freeze([
  'taskboard_read', 'taskboard_add', 'taskboard_update', 'taskboard_project', 'taskboard_procedure',
  'taskboard_memo', 'taskboard_attach', 'taskboard_detach', 'taskboard_write_watch_hook', 'taskboard_append',
  'taskboard_task', 'taskboard_project_message',
])

export function assertNoMainOnlyTools(text, where) {
  for (const name of MAIN_ONLY_TASKBOARD) {
    const exact = new RegExp('\\b' + name + '\\b')
    assert.equal(exact.test(text), false, where + ': main-only tool ' + name + ' appears in task-facing text')
  }
}
