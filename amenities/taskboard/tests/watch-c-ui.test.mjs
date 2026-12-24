// Black-box UI tests for Slice C's scheduled Watch card, detail panels, owner actions, recent checks,
// legacy conversion, responsive CSS and unchanged work cards. Fed only page-stream board frames via tests/view/page.mjs.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { BOUND, FIXTURE, HARNESS, HOOK, Q, THEME, V3, V4 } from './view/constants.mjs'
import { inChromium, task } from './view/page.mjs'
import { hasClass, id, norm, onBoard, openCompleted, ownBy, rowOf, show, tr, truthy } from './view/board-readers.mjs'

const WH = Object.freeze({ panel: 'data-fishball-watch-panel', tone: 'data-fishball-watch-tone', status: V4.hook.chip, action: HOOK.action })
const WA = Object.freeze({ details: 'watch-details', pause: 'watch-pause', resume: 'watch-resume', edit: 'watch-edit', convert: 'watch-convert', drop: Q.action.drop, confirmDrop: Q.action.confirmDrop })
const WR = Object.freeze({ pause: '/api/fishball-taskboard/watch/pause', resume: '/api/fishball-taskboard/watch/resume', drop: Q.route.drop })
const WATCH_CHIPS = Object.freeze([
  ['active', 'Active'], ['paused', 'Paused'], ['stopped', 'Stopped'], ['starting', 'Starting'], ['error', 'Error'], ['legacy', 'Legacy'],
])
const TIME_ZONE = FIXTURE.timeZone
const WATCH_AT = Date.UTC(2026, 11, 19, 20, 5)
const CHECK_AT = Date.UTC(2026, 11, 19, 22, 15)
const LEGACY_DUE = Date.UTC(2026, 11, 20, 0, 30)
const LEGACY_FIRED = Date.UTC(2026, 11, 20, 1, 45)
/** R7: the kind of a script watch that had fired, and what no script watch says any more. */
const FIRED_SCRIPT = Object.freeze({ en: { kind: 'script watch (retired)', keeps: /keeps? (?:its|their) old trigger/i }, zh: { kind: '脚本监视（已停用）', keeps: /保留原触发器/ } })
/** R7: the words of a retired script watch, on its chip and line and at a dependency on it. */
const RETIRED_WORDS = Object.freeze({ en: 'Script watch retired — needs attention', zh: '脚本监视已停用，需处理' })

const cadence = (overrides = {}) => ({ label: 'Every hour', everyMinutes: 60, window: { start: '09:00', end: '21:00' }, timeZone: TIME_ZONE, nextCheckAt: WATCH_AT, ...overrides })

const BASE_INSTRUCTIONS = Object.freeze({
  waitFor: 'fbtest wait for Mia about the venue',
  lookIn: { sources: ['slack:fixture', 'slack:workspace'], guidance: 'fbtest look in both sources for venue topics' },
  replyCriteria: 'fbtest reply criteria from Mia about the venue',
  note: 'fbtest note keep the forwarded thread',
})
const BASE_SOURCES = Object.freeze([
  Object.freeze({ id: 'slack:fixture', kind: 'slack', label: 'Slack · fixture', health: 'available', selected: true }),
  Object.freeze({ id: 'slack:workspace', kind: 'slack', label: 'Slack · workspace', health: 'unavailable', selected: false }),
  Object.freeze({ id: 'calendar:primary', kind: 'calendar', label: 'Calendar · primary', health: 'missing', selected: false }),
  Object.freeze({ id: 'slack:mystery', kind: 'slack', label: 'Slack · mystery', health: 'unclassified', selected: false }),
])
const BASE_STOP_RULES = Object.freeze([
  Object.freeze({ kind: 'reply_received', detail: 'fbtest reply condition', met: false }),
  Object.freeze({ kind: 'task_closed', detail: 't_fbtest_related', met: false }),
  Object.freeze({ kind: 'date_reached', detail: '2026-12-31', met: false }),
])
const BASE_LAST_CHECK = Object.freeze({ at: CHECK_AT, outcome: 'none', state: 'succeeded', reason: null })

function watchDetail(overrides = {}) {
  const base = {
    model: 'scheduled', watchId: 'w_fbtest_watch', statusChip: 'active', statusReason: 'created',
    cadence: cadence(), lastCheck: BASE_LAST_CHECK,
    instructions: BASE_INSTRUCTIONS, stopRules: [...BASE_STOP_RULES], sources: [...BASE_SOURCES],
    recentChecks: [{ runId: 'wr_fbtest_1', occurrenceAt: new Date(CHECK_AT).toISOString(), checkedAt: CHECK_AT, state: 'succeeded', outcome: 'none', reason: null, reply: null }],
    legacy: null,
  }
  const cadenceValue = overrides.cadence === undefined ? base.cadence : overrides.cadence
  const guidance = overrides.instructions?.lookIn?.guidance ?? base.instructions.lookIn.guidance
  const lookSources = overrides.instructions?.lookIn?.sources ?? base.instructions.lookIn.sources
  const instructions = { ...base.instructions, ...(overrides.instructions ?? {}), lookIn: { ...base.instructions.lookIn, ...(overrides.instructions?.lookIn ?? {}), guidance, sources: lookSources } }
  return { ...base, ...overrides, cadence: cadenceValue, instructions }
}

function legacyWatch(overrides = {}) {
  return watchDetail({
    model: 'legacy', watchId: null, statusChip: 'legacy', statusReason: null, cadence: null, lastCheck: null,
    instructions: { waitFor: '', lookIn: { sources: [], guidance: '' }, replyCriteria: '', note: '' },
    stopRules: [], sources: [], recentChecks: [],
    legacy: { hookTitle: 'fbtest old dispatch hook', hookKind: 'timer', state: 'armed', dueAt: LEGACY_DUE, firedAt: null },
    ...overrides,
  })
}

const watchTask = (n, watch, extra = {}) => task(n, { status: 'watching', kind: 'watching', watch, ...extra })
const chipNodes = (row) => ownBy(row, WH.status)
const badgesOf = (row) => findAll([row], (n) => hasClass(n, V4.badge.cls))
const iconsIn = (node) => findAll([node], (n) => n.tag === HOOK.svg).map((n) => n.props[STAND_IN.primitive])
const visibleText = (node) => {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  return (node?.children ?? []).map((child) => (typeof child === 'string' || typeof child === 'number' ? String(child) : ' ' + visibleText(child) + ' ')).join('')
}
const readable = (node) => norm(visibleText(node))
const actionsIn = (root, name) => findAll([root], (n) => typeof n.tag === 'string' && n.props?.[WH.action] === name)
const feedback = (tab) => [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
const captureRoute = (tab, path, answer) => {
  const calls = []
  tab.answer(path, (call) => { calls.push(call); return typeof answer === 'function' ? answer(call) : answer })
  return calls
}

function timeVariants(at, timeZone = TIME_ZONE) {
  const patterns = [
    { hour: '2-digit', minute: '2-digit' },
    { hour: 'numeric', minute: '2-digit' },
    { hour: '2-digit', minute: '2-digit', hour12: false },
    { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
    { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false },
    { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
  ]
  const out = new Set()
  for (const options of patterns) for (const locale of ['en', 'en-US', 'en-GB']) {
    try { out.add(norm(new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(at)).toLowerCase()) } catch { /* unsupported option in this runtime */ }
  }
  return [...out]
}
function assertShowsTime(text, at, label, timeZone = TIME_ZONE) {
  const haystack = norm(text).toLowerCase()
  const variants = timeVariants(at, timeZone)
  assert.ok(variants.some((variant) => haystack.includes(variant)), label + ': expected a displayed time ' + show(variants) + ' in ' + show(haystack.slice(0, 600)))
}

async function openPanel(tab, n) {
  const row = rowOf(tab, n)
  assert.ok(row, 'task ' + n + ' is drawn')
  const button = ownBy(row, WH.action, WA.details)[0]
  assert.ok(button, 'task ' + n + ' has a ' + WA.details + ' button: ' + readable(row))
  await tab.press(button, 'watch details')
  const panels = tab.byAttr(WH.panel)
  assert.equal(panels.length, 1, 'one watch panel opened: ' + panels.length)
  return panels[0]
}

function assertNoWatchEditor(panel, label) {
  const editors = findAll([panel], (n) => ['input', 'textarea', 'select', 'form'].includes(n.tag) || (n.props?.contentEditable !== undefined && n.props.contentEditable !== false))
  assert.deepEqual(editors, [], label + ': no input/textarea/select/form/contenteditable watch field editor')
}

function smallestWithText(root, pattern) {
  const matches = findAll([root], (n) => typeof n.tag === 'string' && pattern.test(readable(n)))
  matches.sort((a, b) => readable(a).length - readable(b).length)
  return matches[0]
}
function signature(node) {
  const attrs = Object.entries(node?.props ?? {})
    .filter(([key]) => key.startsWith('data-') || key.startsWith('aria-') || ['className', 'title', 'role'].includes(key))
    .map(([key, value]) => [key, typeof value === 'string' ? norm(value) : value])
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify({ tag: node?.tag, text: readable(node), attrs })
}

function parseCssRules(text, atRule = null) {
  const rules = []
  let pos = 0
  while (pos < text.length) {
    while (pos < text.length && /\s/.test(text[pos])) pos += 1
    if (pos >= text.length) break
    if (text[pos] === '}') { pos += 1; continue }
    const open = text.indexOf('{', pos)
    if (open < 0) break
    let depth = 1
    let i = open + 1
    while (i < text.length && depth > 0) {
      if (text[i] === '{') depth += 1
      else if (text[i] === '}') depth -= 1
      i += 1
    }
    if (depth !== 0) break
    const prelude = text.slice(pos, open).trim()
    const body = text.slice(open + 1, i - 1)
    if (prelude.startsWith('@')) {
      if (/^@(?:media|container|supports|layer|scope)\b/i.test(prelude)) rules.push(...parseCssRules(body, prelude))
    } else if (prelude) {
      rules.push({ selector: prelude, body, atRule })
    }
    pos = i
  }
  return rules
}
function isSingleColumnDeclaration(body) {
  const match = body.match(/grid-template-columns\s*:\s*([^;]+)/i)
  if (!match) return false
  const value = match[1].replace(/!important\s*$/i, '').trim()
  if (/^repeat\(\s*1\s*,/i.test(value)) return true
  const tracks = []
  let token = ''
  let depth = 0
  for (const ch of value) {
    if (ch === '(' || ch === '[') { depth += 1; token += ch }
    else if (ch === ')' || ch === ']') { depth -= 1; token += ch }
    else if (/\s/.test(ch) && depth === 0) { if (token) { tracks.push(token); token = '' } }
    else token += ch
  }
  if (token) tracks.push(token)
  return tracks.length === 1
}

export function registerWatchCSliceUiTests() {
  caseTest('WATCH-C-CARD-STATUS', 'card badge/chips/line/tone', 'scheduled watching cards keep the eye Watch badge and show data-fishball-status=statusChip with Active/Paused/Stopped/Starting/Error/Legacy labels; cadence/window/timezone and active next-check time show; paused/stopped share a muted watch tone and stay in Watching; legacy shows its old hook summary and explanation, never Active/Paused', async (c) => {
    const rows = [
      [1, 'active', watchDetail({ statusChip: 'active', cadence: cadence({ nextCheckAt: WATCH_AT }) })],
      [2, 'paused', watchDetail({ statusChip: 'paused', statusReason: 'owner', cadence: cadence({ nextCheckAt: null }) })],
      [3, 'stopped', watchDetail({ statusChip: 'stopped', statusReason: 'reply_received', cadence: cadence({ nextCheckAt: null }) })],
      [4, 'starting', watchDetail({ statusChip: 'starting', statusReason: 'created' })],
      [5, 'error', watchDetail({ statusChip: 'error', statusReason: 'schedule_create_failed', cadence: cadence({ nextCheckAt: null }) })],
      [6, 'legacy', legacyWatch()],
    ]
    const tab = await onBoard(c, rows.map(([n, , watch]) => watchTask(n, watch)))
    const watchingSection = tab.byAttr(V3.hook.section, 'watching')[0]
    assert.ok(watchingSection, 'the Watching section is drawn')
    for (const [index, [chip, label]] of WATCH_CHIPS.entries()) {
      const n = index + 1
      const row = rowOf(tab, n)
      assert.ok(row, 'task ' + n + ' is drawn')
      assert.equal(row.props[Q.hook.status], 'watching', 'task ' + n + ': still a watching task')
      assert.equal(tab.byAttr(Q.hook.task, id(n), [watchingSection]).length, 1, 'task ' + n + ': remains in the Watching section')
      const badges = badgesOf(row)
      assert.equal(badges.length, 1, 'task ' + n + ': one Watch eye badge: ' + readable(row))
      assert.deepEqual(iconsIn(badges[0]), [V4.badge.icon], 'task ' + n + ': eye icon in badge')
      assert.match(readable(badges[0]), /\bWatch\b/, 'task ' + n + ': badge label Watch')
      const chips = chipNodes(row).filter((node) => node.props[WH.status] === chip)
      assert.equal(chips.length, 1, 'task ' + n + ': one chip [' + WH.status + '=' + chip + ']: ' + show(chipNodes(row).map((node) => node.props[WH.status])))
      assert.equal(readable(chips[0]), label, 'task ' + n + ': chip label')
    }
    for (const n of [1, 2, 3]) {
      const text = readable(rowOf(tab, n))
      for (const part of ['Every hour', '09:00', '21:00', TIME_ZONE]) assert.ok(text.includes(part), 'task ' + n + ': card line shows ' + part + ': ' + text)
    }
    const activeText = readable(rowOf(tab, 1))
    assert.match(activeText, /\bnext\b/i, 'active card names the next check: ' + activeText)
    assertShowsTime(activeText, WATCH_AT, 'active card next check time')
    const toneOf = (n) => ownBy(rowOf(tab, n), WH.tone)[0]?.props[WH.tone]
    const [activeTone, pausedTone, stoppedTone] = [1, 2, 3].map(toneOf)
    assert.ok(pausedTone !== undefined && pausedTone !== null && pausedTone !== false && pausedTone !== '', 'paused card carries ' + WH.tone + ': ' + show(pausedTone))
    assert.ok(stoppedTone !== undefined && stoppedTone !== null && stoppedTone !== false && stoppedTone !== '', 'stopped card carries ' + WH.tone + ': ' + show(stoppedTone))
    assert.match(String(pausedTone), /muted|paused/i, 'paused card carries a muted/paused tone')
    assert.match(String(stoppedTone), /muted|stopped/i, 'stopped card carries a muted/stopped tone')
    assert.notEqual(pausedTone, activeTone, 'active card tone differs from paused tone')
    assert.notEqual(stoppedTone, activeTone, 'active card tone differs from stopped tone')
    const legacyText = readable(rowOf(tab, 6))
    assert.match(legacyText, /fbtest old dispatch hook/i, 'legacy card shows hookTitle')
    assert.match(legacyText, /timer/i, 'legacy card shows hook kind')
    assert.match(legacyText, /armed/i, 'legacy card shows hook state')
    assert.match(legacyText, /legacy/i, 'legacy card shows legacy explanation')
    assert.match(legacyText, /keep their old trigger/i, 'legacy explanation: the old trigger stays')
    assert.doesNotMatch(legacyText, /\b(?:Active|Paused)\b/, 'legacy card is not Active or Paused')
  })

  caseTest('WATCH-C-CARD-LASTCHECK', 'card last check', 'the card last-check line shows no reply / reply found / failed / duplicate for lastCheck outcomes none/found/error/duplicate (duplicate is neither reply found nor no reply)', async (c) => {
    const outcomes = Object.freeze([
      ['none', /\bno reply\b/i], ['found', /\breply found\b/i], ['error', /\bfailed\b/i], ['duplicate', /\bduplicate\b/i],
    ])
    const tab = await onBoard(c, outcomes.map(([outcome], i) => watchTask(10 + i, watchDetail({
      lastCheck: { at: CHECK_AT, outcome, state: outcome === 'error' ? 'error' : 'succeeded', reason: outcome === 'error' ? 'fbtest error reason' : null },
    }))))
    outcomes.forEach(([outcome, pattern], i) => {
      const text = readable(rowOf(tab, 10 + i))
      assert.match(text, /last check/i, outcome + ': names the last check: ' + text)
      assert.match(text, pattern, outcome + ': last-check result: ' + text)
      if (outcome === 'duplicate') assert.doesNotMatch(text, /\b(?:reply found|no reply)\b/i, 'duplicate is not shown as found or no reply')
    })
  })

  caseTest('WATCH-C-PANEL-FIELDS', 'active panel read-only fields', 'opening watch-details shows the read-only panel with Schedule (cadence/window/timezone/next check), Wait for, Where to look, What counts as a reply, Your note, Stop when tags (met vs unmet observable), Connected sources health and selected state, Recent checks and footer notes; no field editor', async (c) => {
    const stopRulesOn = [
      { kind: 'reply_received', detail: 'fbtest reply condition', met: true },
      { kind: 'task_closed', detail: 't_fbtest_related', met: false },
      { kind: 'date_reached', detail: '2026-12-31', met: false },
    ]
    const watch = watchDetail({ stopRules: stopRulesOn })
    const title = 'fbtest watch panel task'
    const tab = await onBoard(c, [watchTask(30, watch, { title })])
    const panel = await openPanel(tab, 30)
    const text = readable(panel)
    for (const label of ['Schedule', 'Wait for', 'Where to look', 'What counts as a reply', 'Stop when', 'Recent checks']) assert.ok(text.includes(label), 'panel label ' + label + ': ' + text.slice(0, 500))
    assert.match(text, /Your (?:task )?note/i, 'panel label Your note')
    for (const part of [watch.cadence.label, watch.cadence.window.start, watch.cadence.window.end, watch.cadence.timeZone]) assert.ok(text.includes(part), 'Schedule shows ' + part)
    assertShowsTime(text, WATCH_AT, 'panel active next check time')
    for (const value of [watch.instructions.waitFor, watch.instructions.lookIn.guidance, watch.instructions.replyCriteria, watch.instructions.note]) assert.ok(text.includes(value), 'panel shows instruction value ' + value)
    assert.ok(smallestWithText(panel, /a reply is found/i), 'reply_received stop tag')
    assert.ok(smallestWithText(panel, /related task closes/i), 'task_closed stop tag')
    assert.match(text, /(?:31 Dec 2026|2026-12-31)/i, 'date_reached stop tag detail')
    for (const source of watch.sources) {
      const healthWord = { available: 'available', unavailable: 'unavailable', missing: 'missing', unclassified: 'unclassified' }[source.health]
      const node = findAll([panel], (n) => { const t = readable(n); return t.includes(source.label) && new RegExp('\\b' + healthWord + '\\b', 'i').test(t) })[0]
      assert.ok(node, 'source ' + source.label + ' shown with health ' + healthWord + ': ' + text)
    }
    const labels = watch.sources.map((source) => source.label)
    const entryNodesFor = (label) => findAll([panel], (n) => {
      const t = readable(n)
      return t.includes(label) && !labels.some((other) => other !== label && t.includes(other))
    })
    const selectedMarked = (label) => entryNodesFor(label).some((node) => {
      const props = node.props ?? {}
      if (props['data-selected'] === true || props['data-selected'] === 'true') return true
      if (props['aria-selected'] === true || props['aria-selected'] === 'true') return true
      const marker = [props['aria-label'], props.className, readable(node)].filter((value) => typeof value === 'string').join(' ')
      return /(?:^|[^a-z])selected(?![a-z])/i.test(marker)
    })
    assert.ok(selectedMarked('Slack · fixture'), 'selected source shows its selected state')
    assert.ok(!selectedMarked('Slack · workspace'), 'unselected source does not show selected state')
    assert.ok(text.includes('Recent checks'), 'Recent checks heading')
    assert.match(text, /read-only display/i, 'footer read-only note')
    assert.match(text, /edited in chat/i, 'footer says fields are edited in chat')
    assert.match(text, /no reply post nothing|checks with no reply/i, 'footer says empty checks post nothing')
    assertNoWatchEditor(panel, 'active panel')
    const rulesOff = stopRulesOn.map((rule) => ({ ...rule, met: false }))
    const tabOff = await onBoard(c, [watchTask(31, watchDetail({ stopRules: rulesOff }), { title })])
    const panelOff = await openPanel(tabOff, 31)
    const tagSignatures = (root) => findAll([root], (n) => {
      const t = readable(n)
      return typeof n.tag === 'string' && /a reply is found/i.test(t) && t.length <= 64
    }).map(signature).sort()
    const metSignatures = tagSignatures(panel)
    const unmetSignatures = tagSignatures(panelOff)
    assert.ok(metSignatures.length > 0 && unmetSignatures.length > 0, 'reply stop tag found in both panels')
    assert.notDeepEqual(metSignatures, unmetSignatures, 'met and unmet stop tags differ observably (class/attributes/text)')
  })

  caseTest('WATCH-C-PANEL-PAUSED', 'paused schedule', 'a paused Watch panel shows Schedule with cadence, window, timezone and "after Resume" instead of a next check time', async (c) => {
    const watch = watchDetail({ statusChip: 'paused', statusReason: 'owner', cadence: cadence({ nextCheckAt: null }) })
    const tab = await onBoard(c, [watchTask(32, watch)])
    const panel = await openPanel(tab, 32)
    const text = readable(panel)
    assert.ok(text.includes('Schedule'), 'Schedule label')
    for (const part of [watch.cadence.label, watch.cadence.window.start, watch.cadence.window.end, watch.cadence.timeZone]) assert.ok(text.includes(part), 'paused Schedule shows ' + part)
    assert.match(text, /after resume/i, 'paused Schedule says next check after Resume')
    assertNoWatchEditor(panel, 'paused panel')
  })

  caseTest('WATCH-C-ACTION-PAUSE', 'pause action', 'the active scheduled panel has a watch-pause button and no watch-resume; clicking POSTs {taskId, expectedVersion} once to /api/fishball-taskboard/watch/pause and shows a paused success outcome without calling resume or raising an alert', async (c) => {
    const active = watchDetail({ statusChip: 'active', cadence: cadence({ nextCheckAt: WATCH_AT }) })
    const t = watchTask(40, active, { version: 5 })
    const tab = await onBoard(c, [t])
    const panel = await openPanel(tab, 40)
    const pauseButtons = actionsIn(panel, WA.pause)
    assert.equal(pauseButtons.length, 1, 'active panel has one Pause button')
    assert.equal(actionsIn(panel, WA.resume).length, 0, 'active panel has no Resume button')
    const pausedWatch = watchDetail({ statusChip: 'paused', statusReason: 'owner', cadence: cadence({ nextCheckAt: null }) })
    const calls = captureRoute(tab, WR.pause, () => ({ status: HARNESS.ok, json: { ok: true, revision: 2, task: { ...t, watch: pausedWatch, version: 6 } } }))
    const resumeCalls = captureRoute(tab, WR.resume, () => ({ status: HARNESS.ok, json: { ok: true, revision: 3, task: t } }))
    const before = feedback(tab)
    await tab.press(pauseButtons[0], 'pause')
    assert.deepEqual(calls.map((call) => [call.method, call.json()]), [['POST', { taskId: id(40), expectedVersion: 5 }]], 'pause request body')
    assert.equal(resumeCalls.length, 0, 'pause success never calls resume')
    const added = feedback(tab).filter((line) => !before.includes(line))
    assert.ok(added.some((line) => /paused/i.test(line)), 'success outcome line shows paused: ' + show(feedback(tab)))
    assert.equal(tab.lines(Q.role.alert).length, 0, 'no alert on pause success')
  })

  caseTest('WATCH-C-ACTION-RESUME', 'resume action', 'the paused panel has a watch-resume button and no watch-pause; clicking POSTs {taskId, expectedVersion} once to /api/fishball-taskboard/watch/resume and shows a resumed success outcome without calling pause', async (c) => {
    const paused = watchDetail({ statusChip: 'paused', statusReason: 'owner', cadence: cadence({ nextCheckAt: null }) })
    const t = watchTask(41, paused, { version: 7 })
    const tab = await onBoard(c, [t])
    const panel = await openPanel(tab, 41)
    const resumeButtons = actionsIn(panel, WA.resume)
    assert.equal(resumeButtons.length, 1, 'paused panel has one Resume button')
    assert.equal(actionsIn(panel, WA.pause).length, 0, 'paused panel has no Pause button')
    const activeWatch = watchDetail({ statusChip: 'active', cadence: cadence({ nextCheckAt: WATCH_AT }) })
    const calls = captureRoute(tab, WR.resume, () => ({ status: HARNESS.ok, json: { ok: true, revision: 3, task: { ...t, watch: activeWatch, version: 8 } } }))
    const pauseCalls = captureRoute(tab, WR.pause, () => ({ status: HARNESS.ok, json: { ok: true, revision: 4, task: t } }))
    const before = feedback(tab)
    await tab.press(resumeButtons[0], 'resume')
    assert.deepEqual(calls.map((call) => [call.method, call.json()]), [['POST', { taskId: id(41), expectedVersion: 7 }]], 'resume request body')
    assert.equal(pauseCalls.length, 0, 'resume success never calls pause')
    const added = feedback(tab).filter((line) => !before.includes(line))
    assert.ok(added.some((line) => /resum/i.test(line)), 'success outcome line shows resumed: ' + show(feedback(tab)))
    assert.equal(tab.lines(Q.role.alert).length, 0, 'no alert on resume success')
  })

  caseTest('WATCH-C-ACTION-STOPPED', 'stopped controls', 'a stopped Watch panel has no enabled Pause or Resume action (absent or disabled)', async (c) => {
    const stopped = watchDetail({ statusChip: 'stopped', statusReason: 'reply_received', cadence: cadence({ nextCheckAt: null }) })
    const tab = await onBoard(c, [watchTask(42, stopped)])
    const panel = await openPanel(tab, 42)
    const found = findAll([panel], (n) => [WA.pause, WA.resume].includes(n.props?.[WH.action]))
    for (const node of found) assert.ok(truthy(node.props.disabled) || truthy(node.props['aria-disabled']), 'stopped Pause/Resume is disabled: ' + show(node.props))
    const enabled = found.filter((node) => !truthy(node.props.disabled) && !truthy(node.props['aria-disabled']))
    assert.deepEqual(enabled, [], 'no enabled Pause or Resume on a stopped Watch')
  })

  caseTest('WATCH-C-ACTION-REFUSAL', 'refusal outcome', 'a refused watch pause response shows a refusal message and leaves the board and panel rendered without crashing', async (c) => {
    const active = watchDetail({ statusChip: 'active', cadence: cadence({ nextCheckAt: WATCH_AT }) })
    const tab = await onBoard(c, [watchTask(43, active, { version: 3 })])
    const panel = await openPanel(tab, 43)
    const calls = captureRoute(tab, WR.pause, () => ({ status: 409, json: { ok: false, code: 'stale', field: 'expectedVersion', hint: 'fbtest watch refusal hint' } }))
    const before = feedback(tab)
    await tab.press(actionsIn(panel, WA.pause)[0], 'pause')
    assert.deepEqual(calls.map((call) => [call.method, call.json()]), [['POST', { taskId: id(43), expectedVersion: 3 }]], 'refused pause request')
    const added = feedback(tab).filter((line) => !before.includes(line))
    const shown = [...added, norm(tab.text())].join(' ')
    assert.match(shown, /fbtest watch refusal hint|stale|not done|refus/i, 'refusal message shown: ' + show(feedback(tab)))
    assert.equal(tab.byAttr(WH.panel).length, 1, 'panel still drawn after refusal')
    assert.ok(rowOf(tab, 43), 'card still drawn after refusal')
  })

  caseTest('WATCH-C-ACTION-DROP', 'drop existing confirmation', 'the Watch panel Drop action asks for confirmation via confirm-drop and then POSTs {taskId, expectedVersion} once to the existing drop route, showing the existing dropped outcome', async (c) => {
    const active = watchDetail({ statusChip: 'active', cadence: cadence({ nextCheckAt: WATCH_AT }) })
    const t = watchTask(44, active, { version: 9 })
    const tab = await onBoard(c, [t])
    const panel = await openPanel(tab, 44)
    const dropButtons = actionsIn(panel, WA.drop)
    assert.equal(dropButtons.length, 1, 'panel has one Drop action')
    const calls = captureRoute(tab, WR.drop, () => ({ status: HARNESS.ok, json: { ok: true, revision: 2, task: { ...t, status: 'dropped', version: 10, sessions: [] } } }))
    const before = feedback(tab)
    await tab.press(dropButtons[0], 'drop')
    assert.equal(calls.length, 0, 'Drop requires confirmation before posting')
    const confirm = tab.byAttr(WH.action, WA.confirmDrop)
    assert.equal(confirm.length, 1, 'confirm-drop shown after Drop')
    await tab.press(confirm[0], 'confirm drop')
    assert.deepEqual(calls.map((call) => [call.method, call.json()]), [['POST', { taskId: id(44), expectedVersion: 9 }]], 'existing drop request body')
    const added = feedback(tab).filter((line) => !before.includes(line))
    assert.ok(added.some((line) => line.includes(Q.copy.dropped)), 'existing dropped outcome line: ' + show(feedback(tab)))
  })

  caseTest('WATCH-C-ACTION-EDIT', 'quote edit', 'watch-edit calls inputActions.insertQuote with JSON carrying the task id/title, sends no request and opens no inline editor', async (c) => {
    const active = watchDetail({ statusChip: 'active', cadence: cadence({ nextCheckAt: WATCH_AT }) })
    const title = 'fbtest edit "venue" reply'
    const tab = await onBoard(c, [watchTask(45, active, { title, version: 11 })])
    const panel = await openPanel(tab, 45)
    const editButtons = actionsIn(panel, WA.edit)
    assert.equal(editButtons.length, 1, 'panel has one Ask Fishball to edit action')
    const fieldsBefore = tab.all().filter((n) => ['input', 'textarea', 'select', 'form'].includes(n.tag)).length
    const fetchesBefore = tab.fetches().length
    assert.deepEqual(tab.quotes.calls, [], 'no quote before activating edit')
    await tab.press(editButtons[0], 'watch edit')
    assert.equal(tab.quotes.calls.length, 1, 'insertQuote called once')
    const quoted = JSON.parse(tab.quotes.calls[0].text)
    assert.equal(quoted.id, id(45), 'quote JSON task id')
    assert.equal(quoted.title, title, 'quote JSON task title')
    assert.equal(tab.all().filter((n) => ['input', 'textarea', 'select', 'form'].includes(n.tag)).length, fieldsBefore, 'no inline editor added')
    assertNoWatchEditor(panel, 'after watch-edit')
    assert.equal(tab.fetches().length, fetchesBefore, 'watch-edit sends no request')
  })

  caseTest('WATCH-C-LEGACY-PANEL', 'legacy panel', 'the legacy panel shows Legacy explanation, old trigger hook title/kind/state/due time, why it cannot be converted now (no watch source ships), what stays on conversion, watch-convert quote action and Drop confirmation, with no Pause/Resume and no inline editor', async (c) => {
    const legacy = legacyWatch({ legacy: { hookTitle: 'fbtest old dispatch hook', hookKind: 'timer', state: 'armed', dueAt: LEGACY_DUE, firedAt: null } })
    const title = 'fbtest dispatch notice'
    const t = watchTask(50, legacy, { title, version: 4 })
    const tab = await onBoard(c, [t])
    const panel = await openPanel(tab, 50)
    const text = readable(panel)
    assert.match(text, /legacy/i, 'legacy explanation present')
    assert.match(text, /old trigger|old hook/i, 'old trigger section present')
    assert.ok(text.includes('fbtest old dispatch hook'), 'hook title shown')
    assert.match(text, /timer/i, 'hook kind shown')
    assert.match(text, /armed/i, 'hook state shown')
    assertShowsTime(text, LEGACY_DUE, 'legacy due time')
    assert.match(text, /this version has none/i, 'why it cannot be converted now: no watch source')
    assert.match(text, /check again at a set time/i, 'what the owner can do instead')
    assert.match(text, /stay/i, 'what stays on conversion explained')
    assert.match(text, /project|note|title|dependenc/i, 'what stays names preserved task data')
    assert.equal(findAll([panel], (n) => [WA.pause, WA.resume].includes(n.props?.[WH.action])).length, 0, 'legacy panel has no Pause/Resume actions')
    assertNoWatchEditor(panel, 'legacy panel')
    const convert = actionsIn(panel, WA.convert)
    assert.equal(convert.length, 1, 'legacy panel has one Convert in chat action')
    assert.deepEqual(tab.quotes.calls, [], 'no quote before Convert')
    await tab.press(convert[0], 'convert in chat')
    assert.equal(tab.quotes.calls.length, 1, 'Convert calls insertQuote once')
    const quoted = JSON.parse(tab.quotes.calls[0].text)
    assert.equal(quoted.id, id(50), 'convert quote task id')
    assert.equal(quoted.title, title, 'convert quote task title')
    assertNoWatchEditor(panel, 'after legacy convert')
    const drop = actionsIn(panel, WA.drop)
    assert.equal(drop.length, 1, 'legacy panel has one Drop action')
    const calls = captureRoute(tab, WR.drop, () => ({ status: HARNESS.ok, json: { ok: true, revision: 2, task: { ...t, status: 'dropped', version: 5 } } }))
    const before = feedback(tab)
    await tab.press(drop[0], 'drop')
    assert.equal(calls.length, 0, 'legacy Drop requires confirmation')
    const confirm = tab.byAttr(WH.action, WA.confirmDrop)
    assert.equal(confirm.length, 1, 'confirm-drop shown for legacy Drop')
    await tab.press(confirm[0], 'confirm legacy drop')
    assert.deepEqual(calls.map((call) => [call.method, call.json()]), [['POST', { taskId: id(50), expectedVersion: 4 }]], 'legacy drop request body')
    const added = feedback(tab).filter((line) => !before.includes(line))
    assert.ok(added.some((line) => line.includes(Q.copy.dropped)), 'legacy drop existing outcome line: ' + show(feedback(tab)))
  })

  for (const [lang, { kind, keeps }] of Object.entries(FIRED_SCRIPT)) caseTest('WATCH-C-LEGACY-FIRED', 'legacy fired time ' + lang, '(' + lang + ') a script watch that fired before scripts were removed shows its kind as "' + kind + '" with its fired time, and no text that it keeps its old trigger until converted', async (c) => {
    const legacy = legacyWatch({ legacy: { hookTitle: 'fbtest fired dispatch hook', hookKind: 'poll', state: 'fired', dueAt: null, firedAt: LEGACY_FIRED } })
    const tab = await onBoard(c, [watchTask(51, legacy)], { lang })
    const panel = await openPanel(tab, 51)
    const text = readable(panel)
    for (const node of [rowOf(tab, 51), panel]) {
      assert.ok(readable(node).includes(kind), readable(node))
      assert.doesNotMatch(readable(node), /\bpoll\b/i)
      assert.doesNotMatch(readable(node), keeps)
    }
    assert.ok(text.includes('fbtest fired dispatch hook'), 'its title: ' + text)
    if (lang === 'en') assert.match(text, /fired/i, 'legacy fired state')
    if (lang === 'en') assertShowsTime(text, LEGACY_FIRED, 'legacy fired time')
    else assert.match(text, /已于 .*\d.* 触发/, 'legacy fired time')
  })

  // Script watches were removed (docs/design/remove-script-watch R7): one that had not fired is shown as retired.
  for (const [lang, words] of Object.entries(RETIRED_WORDS)) {
    caseTest('WATCH-C-RETIRED', 'retired ' + lang, '(' + lang + ') a retired script watch has the chip [' + WH.status + '=retired] and a line and panel reading "' + words + '", names no poll trigger and no next time; a task blocked on it reads the same words, one blocked on a timer watch does not', async (c) => {
      const retired = legacyWatch({ statusChip: 'retired', legacy: { hookTitle: 'fbtest release page', hookKind: 'poll', state: 'retired', dueAt: null, firedAt: null } })
      // The board says in the wake state that what a task waits on was retired; the page only words it.
      const blockedOn = (n, on, state) => task(n, { status: 'blocked', wake: { state, reason: state }, block: { id: 'block:fbtest-' + n, reason: 'fbtest after the watch', hook: { kind: 'dependency', taskId: id(on) }, createdAt: 1 } })
      const tab = await onBoard(c, [watchTask(60, retired), blockedOn(61, 60, 'watch-retired'), watchTask(62, legacyWatch()), blockedOn(63, 62, 'waiting')], { lang })
      const row = rowOf(tab, 60)
      assert.deepEqual(chipNodes(row).map((node) => [node.props[WH.status], readable(node)]), [['retired', words]])
      const line = ownBy(row, V4.hook.watch)[0]
      assert.ok(line && readable(line).includes(words), 'its line: ' + readable(row))
      const panel = await openPanel(tab, 60)
      assert.ok(readable(panel).includes(words), 'its panel: ' + readable(panel))
      for (const node of [row, panel]) for (const old of [/\bpoll\b/i, FIRED_SCRIPT[lang].keeps]) assert.doesNotMatch(readable(node), old)
      assert.deepEqual([61, 62, 63].map((n) => readable(rowOf(tab, n)).includes(words)), [true, false, false], readable(rowOf(tab, 61)))
    })
  }

  caseTest('WATCH-C-RECENT-CAP', 'recent checks order/cap', 'recentChecks fed with 25 out-of-order entries render newest first, capped to the latest 20', async (c) => {
    const N = 25
    const checks = Array.from({ length: N }, (_, i) => {
      const at = CHECK_AT - (N - 1 - i) * 3600000
      return {
        runId: 'wr_cap_' + i, occurrenceAt: new Date(at).toISOString(), checkedAt: at, state: 'succeeded', outcome: 'found', reason: null,
        reply: { source: 'slack:fixture', conversation: 'fbtest thread ' + i, sender: 'fbtest sender ' + i, receivedAt: new Date(at).toISOString(), excerpt: 'fbtest reply marker ' + String(i).padStart(2, '0'), evidence: 'message-id: fbtest-' + i },
      }
    })
    const order = Array.from({ length: N }, (_, i) => (i * 7 + 5) % N)
    const recentChecks = order.map((i) => checks[i])
    assert.notDeepEqual(recentChecks.map((x) => x.runId), [...checks].reverse().map((x) => x.runId), 'harness feed is out of order')
    const tab = await onBoard(c, [watchTask(60, watchDetail({ recentChecks }))])
    const panel = await openPanel(tab, 60)
    const text = readable(panel)
    const markers = [...text.matchAll(/fbtest reply marker (\d\d)/gi)].map((match) => Number(match[1]))
    assert.equal(markers.length, 20, 'recent checks capped at 20: ' + show(markers))
    assert.deepEqual(markers, Array.from({ length: 20 }, (_, i) => 24 - i), 'recent checks newest first')
    for (let i = 0; i < 5; i += 1) assert.ok(!text.includes('fbtest reply marker ' + String(i).padStart(2, '0')), 'older marker ' + i + ' omitted')
  })

  caseTest('WATCH-C-RECENT-NONE', 'recent none row', 'a none recent check is collapsed to its time plus No reply with no extra reason text', async (c) => {
    const check = { runId: 'wr_none', occurrenceAt: new Date(CHECK_AT).toISOString(), checkedAt: CHECK_AT, state: 'succeeded', outcome: 'none', reason: 'fbtest hidden none reason', reply: null }
    const tab = await onBoard(c, [watchTask(61, watchDetail({ recentChecks: [check] }))])
    const panel = await openPanel(tab, 61)
    const text = readable(panel)
    assert.match(text, /\bNo reply\b/, 'none row shows No reply')
    assertShowsTime(text, CHECK_AT, 'none row shows its check time')
    assert.ok(!text.includes('fbtest hidden none reason'), 'none row omits extra reason text')
    assert.doesNotMatch(text, /\bReply found\b/, 'none row is not shown as found')
  })

  caseTest('WATCH-C-RECENT-FOUND', 'recent found row', 'a found recent check shows Reply found, reply excerpt, source, conversation/sender, and links only http(s) evidence (never a javascript: href)', async (c) => {
    const at = CHECK_AT
    const iso = new Date(at).toISOString()
    const baseReply = { source: 'slack:fixture', conversation: 'Re: fbtest venue options', sender: 'fbtest Mia <mia@example.test>', receivedAt: iso, excerpt: 'fbtest harbour room excerpt', evidence: 'https://evidence.example.test/message/1' }
    const checks = [
      { runId: 'wr_found_1', occurrenceAt: iso, checkedAt: at, state: 'succeeded', outcome: 'found', reason: null, reply: baseReply },
      { runId: 'wr_found_2', occurrenceAt: iso, checkedAt: at, state: 'succeeded', outcome: 'found', reason: null, reply: { ...baseReply, conversation: 'fbtest http evidence conversation', excerpt: 'fbtest http evidence excerpt', evidence: 'http://evidence.example.test/message/2' } },
      { runId: 'wr_found_3', occurrenceAt: iso, checkedAt: at, state: 'succeeded', outcome: 'found', reason: null, reply: { ...baseReply, conversation: 'fbtest unsafe evidence conversation', excerpt: 'fbtest unsafe evidence excerpt', evidence: 'javascript:alert(1)' } },
    ]
    const tab = await onBoard(c, [watchTask(62, watchDetail({ recentChecks: checks }))])
    const panel = await openPanel(tab, 62)
    const text = readable(panel)
    assert.match(text, /\bReply found\b/, 'found row shows Reply found')
    assert.ok(text.includes('fbtest harbour room excerpt'), 'found row shows reply excerpt')
    assert.ok(text.includes('Re: fbtest venue options'), 'found row shows conversation')
    assert.ok(text.includes('fbtest Mia <mia@example.test>'), 'found row shows sender')
    assert.ok(text.includes('slack:fixture') || text.includes('Slack · fixture'), 'found row shows source')
    const anchors = findAll([panel], (n) => n.tag === 'a')
    const hrefs = anchors.map((node) => String(node.props?.href ?? ''))
    assert.ok(hrefs.includes('https://evidence.example.test/message/1'), 'https evidence is a link: ' + show(hrefs))
    assert.ok(hrefs.includes('http://evidence.example.test/message/2'), 'http evidence is a link: ' + show(hrefs))
    assert.ok(hrefs.every((href) => !/^\s*javascript:/i.test(href)), 'no javascript: href: ' + show(hrefs))
  })

  caseTest('WATCH-C-RECENT-ERROR', 'recent error row', 'an error recent check shows Failed with the reason rendered safely as single-line text: HTML markup is not executed and newlines are collapsed', async (c) => {
    const reason = 'fbtest-error <img src=x onerror=fbtestXss()> first line\nsecond line'
    const check = { runId: 'wr_error', occurrenceAt: new Date(CHECK_AT).toISOString(), checkedAt: CHECK_AT, state: 'error', outcome: 'error', reason, reply: null }
    const tab = await onBoard(c, [watchTask(63, watchDetail({ recentChecks: [check] }))])
    const panel = await openPanel(tab, 63)
    const raw = textOf(panel)
    const text = readable(panel)
    assert.match(text, /\bFailed\b/, 'error row shows Failed')
    assert.ok(text.includes('fbtest-error'), 'error reason shown')
    assert.ok(text.includes('first line') && text.includes('second line'), 'reason text shown on one line: ' + show(text))
    assert.ok(text.includes('<img'), 'HTML markup rendered as literal text: ' + show(text))
    assert.ok(text.includes('onerror=fbtestXss()'), 'HTML attributes rendered as literal text')
    assert.equal(findAll([panel], (n) => ['img', 'script', 'b'].includes(n.tag)).length, 0, 'reason HTML created no elements')
    assert.equal(findAll([panel], (n) => n.props?.dangerouslySetInnerHTML !== undefined || n.props?.onError !== undefined).length, 0, 'reason not injected as HTML or event handler')
    assert.ok(!raw.includes('\n'), 'reason rendered on a single line (no raw newline in panel text)')
  })

  caseTest('WATCH-C-RECENT-DUPLICATE', 'recent duplicate row', 'a duplicate recent check is labelled duplicate and is not shown as Reply found or No reply', async (c) => {
    const check = {
      runId: 'wr_duplicate', occurrenceAt: new Date(CHECK_AT).toISOString(), checkedAt: CHECK_AT, state: 'succeeded', outcome: 'duplicate', reason: 'fbtest duplicate reason',
      reply: { source: 'slack:fixture', conversation: 'fbtest duplicate conversation', sender: 'fbtest duplicate sender', receivedAt: new Date(CHECK_AT).toISOString(), excerpt: 'fbtest duplicate excerpt', evidence: 'message-id: fbtest-duplicate' },
    }
    const tab = await onBoard(c, [watchTask(64, watchDetail({ recentChecks: [check] }))])
    const panel = await openPanel(tab, 64)
    const text = readable(panel)
    assert.match(text, /\bduplicate\b/i, 'duplicate row labelled duplicate')
    assert.doesNotMatch(text, /\bReply found\b/, 'duplicate is not shown as Reply found')
    assert.doesNotMatch(text, /\bNo reply\b/, 'duplicate is not shown as No reply')
  })

  caseTest('WATCH-C-RECENT-EMPTY', 'empty recent checks', 'an empty recentChecks list still shows Recent checks with an empty-state message', async (c) => {
    const tab = await onBoard(c, [watchTask(65, watchDetail({ recentChecks: [] }))])
    const panel = await openPanel(tab, 65)
    const text = readable(panel)
    assert.ok(text.includes('Recent checks'), 'Recent checks heading present')
    const emptyMessage = /\bno\b[^.]*\b(?:checks?|runs?)\b|\bnothing\b[^.]*\byet\b|\bempty\b|\bnone yet\b/i
    const messages = findAll([panel], (n) => {
      const t = readable(n)
      return n !== panel && n.tag !== undefined && t.length > 0 && t.length < 80 && emptyMessage.test(t) && !/post nothing|read-only/i.test(t)
    })
    assert.ok(messages.length > 0, 'an empty-state message is drawn for no recent checks: ' + show(text.slice(Math.max(0, text.indexOf('Recent checks')), Math.max(0, text.indexOf('Recent checks')) + 240)))
  })

  caseTest('WATCH-C-AUDIT-PENDING-HELD', 'pending notification held', 'a Watch with a pending report notification shows explicit "Reply found — delivery held" on both the card and the opened panel, without claiming Stop pending', async (c) => {
    const watch = watchDetail({
      statusChip: 'active',
      lastCheck: { at: CHECK_AT, outcome: 'found', state: 'succeeded', reason: null },
      pending: { notifications: [{ reportId: 'wn_fbtest_1', at: CHECK_AT }], pause: null, deliveryHeld: true },
    })
    const tab = await onBoard(c, [watchTask(60, watch)])
    const cardText = readable(rowOf(tab, 60))
    assert.match(cardText, /reply found\s*[—–-]\s*delivery held/i, 'card shows explicit delivery held: ' + cardText)
    assert.doesNotMatch(cardText, /stop pending/i, 'card does not claim Stop pending while only delivery is held')
    const panel = await openPanel(tab, 60)
    const panelText = readable(panel)
    assert.match(panelText, /reply found\s*[—–-]\s*delivery held/i, 'panel shows explicit delivery held: ' + panelText.slice(0, 500))
    assert.doesNotMatch(panelText, /stop pending/i, 'panel does not claim Stop pending while only delivery is held')
    assertNoWatchEditor(panel, 'pending delivery held panel')
  })

  caseTest('WATCH-C-AUDIT-PENDING-STOP', 'pending stop state', 'a Watch with a pending Host pause shows explicit "Stop pending" on card and panel, alone and alongside held delivery, without leaking provider data', async (c) => {
    const stopPending = watchDetail({
      statusChip: 'active',
      pending: { notifications: [], pause: { reason: 'reply_received', at: CHECK_AT }, deliveryHeld: false },
    })
    const bothPending = watchDetail({
      statusChip: 'active',
      lastCheck: { at: CHECK_AT, outcome: 'found', state: 'succeeded', reason: null },
      pending: { notifications: [{ reportId: 'wn_fbtest_2', at: CHECK_AT }], pause: { reason: 'reply_received', at: CHECK_AT }, deliveryHeld: true },
    })
    const stopTab = await onBoard(c, [watchTask(61, stopPending)])
    const stopCard = readable(rowOf(stopTab, 61))
    assert.match(stopCard, /stop pending/i, 'card shows Stop pending: ' + stopCard)
    assert.doesNotMatch(stopCard, /delivery held/i, 'card does not claim delivery held for a pause-only pending state')
    const stopPanel = readable(await openPanel(stopTab, 61))
    assert.match(stopPanel, /stop pending/i, 'panel shows Stop pending: ' + stopPanel.slice(0, 500))
    assert.doesNotMatch(stopPanel, /delivery held/i)
    const bothTab = await onBoard(c, [watchTask(62, bothPending)])
    const bothCard = readable(rowOf(bothTab, 62))
    assert.match(bothCard, /stop pending/i, 'both-pending card shows Stop pending')
    assert.match(bothCard, /reply found\s*[—–-]\s*delivery held/i, 'both-pending card shows delivery held')
    const bothPanel = readable(await openPanel(bothTab, 62))
    assert.match(bothPanel, /stop pending/i, 'both-pending panel shows Stop pending')
    assert.match(bothPanel, /reply found\s*[—–-]\s*delivery held/i, 'both-pending panel shows delivery held')
  })

  caseTest('WATCH-C-CSS', 'responsive watch grid stylesheet', 'the published stylesheet defines watch panel/fields CSS grid rules and a narrow @container/@media rule that collapses the watch grid to a single column', async (c) => {
    const tab = await onBoard(c, [watchTask(70, watchDetail())])
    await openPanel(tab, 70)
    const css = tab.sheets().join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const isWatchSelector = (selector) => /watch/i.test(selector) || /data-fishball-watch-panel/i.test(selector)
    const rules = parseCssRules(css)
    const watchRules = rules.filter((rule) => isWatchSelector(rule.selector))
    assert.ok(watchRules.length > 0, 'stylesheet contains watch classes/selectors')
    assert.ok(/\.[a-z0-9_-]*watch[a-z0-9_-]*/i.test(css), 'stylesheet contains a watch class name')
    const gridRules = watchRules.filter((rule) => /display\s*:\s*(?:inline-)?grid\b/i.test(rule.body))
    assert.ok(gridRules.length > 0, 'watch panel/fields use display:grid: ' + show(watchRules.slice(0, 12).map((rule) => rule.selector + ' => ' + rule.body.slice(0, 120))))
    const narrowRules = rules.filter((rule) => {
      if (!rule.atRule || !/^@(?:media|container)\b/i.test(rule.atRule)) return false
      if (!/(?:max-(?:width|inline-size)|(?:width|inline-size)\s*[<:])/i.test(rule.atRule)) return false
      return isWatchSelector(rule.selector) && isSingleColumnDeclaration(rule.body)
    })
    assert.ok(narrowRules.length > 0, 'narrow @container/@media watch rule sets grid-template-columns to a single column: ' + show(rules.filter((rule) => rule.atRule && isWatchSelector(rule.selector)).map((rule) => rule.atRule + ' ' + rule.selector + ' => ' + rule.body.slice(0, 120))))
  })

  tr('WATCH-C-CSS-RENDER', 'watch grid rendered', 'rendered at ' + BOUND.tabPx + ' px: the opened watch panel draws at least one CSS grid element', async (c) => {
    const tab = await onBoard(c, [watchTask(71, watchDetail())])
    await openPanel(tab, 71)
    const drawn = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(() => {
      const panel = document.querySelector('[data-fishball-watch-panel]')
      if (!panel) return null
      const elements = [panel, ...panel.querySelectorAll('*')]
      const grids = elements.map((el) => { const style = getComputedStyle(el); return { display: style.display, columns: style.gridTemplateColumns, cls: String(el.className || '') } }).filter((entry) => entry.display.includes('grid'))
      return { found: true, grids }
    }))
    assert.ok(drawn?.found, 'watch panel is rendered')
    assert.ok(drawn.grids.length > 0, 'watch panel/fields render as CSS grid: ' + show(drawn))
  })

  caseTest('WATCH-C-WORK-UNCHANGED', 'work cards unchanged', 'work task rows keep their existing status chip, title and note, with no Watch badge, no watch-tone, no watch-details action and no watch panel', async (c) => {
    const rows = [
      [80, 'in_progress', { title: 'fbtest work progress', note: 'fbtest work note' }],
      [81, 'blocked', { title: 'fbtest work blocked', note: 'fbtest blocked note', block: { id: 'k_fbtest_work', reason: 'fbtest wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }],
      [82, 'awaiting_review', { title: 'fbtest work review', review: { id: 'r_fbtest_work', whatToReview: 'fbtest check', howToVerify: 'fbtest compare', createdAt: 1 } }],
      [83, 'done', { title: 'fbtest work done' }],
      [84, 'dropped', { title: 'fbtest work dropped' }],
    ]
    const tab = await onBoard(c, rows.map(([n, status, more]) => task(n, { status, ...more })))
    await openCompleted(tab)
    assert.equal(tab.byAttr(WH.panel).length, 0, 'no watch panel on an all-work board')
    for (const [n, status, more] of rows) {
      const row = rowOf(tab, n)
      assert.ok(row, 'work task ' + n + ' drawn')
      assert.equal(badgesOf(row).length, 0, 'work task ' + n + ': no Watch badge')
      assert.equal(ownBy(row, WH.tone).length, 0, 'work task ' + n + ': no watch tone attribute')
      assert.equal(ownBy(row, WH.action, WA.details).length, 0, 'work task ' + n + ': no watch-details action')
      assert.equal(ownBy(row, WH.panel).length, 0, 'work task ' + n + ': no watch panel inside the row')
      const chip = chipNodes(row).find((node) => node.props[WH.status] === status)
      assert.ok(chip, 'work task ' + n + ': keeps status chip ' + status)
      const labels = { in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', done: 'Done', dropped: 'Dropped' }
      assert.equal(readable(chip), labels[status], 'work task ' + n + ': existing chip label')
      const rowText = readable(row)
      assert.ok(rowText.includes(more.title), 'work task ' + n + ': title unchanged')
      if (more.note) assert.ok(rowText.includes(more.note), 'work task ' + n + ': note unchanged')
    }
  })
}

after(stopBrowser)
registerWatchCSliceUiTests()
