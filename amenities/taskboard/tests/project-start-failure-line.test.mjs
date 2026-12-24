// Project start failure line: POST project/start may answer 200 {ok:true, ..., handoff:{ok:false, code}} when the Project
// was committed but its Project session could not start (dsh-fishball/docs/plugins/fishball-taskboard.md, Project start
// route). Written from the requirements R1-R8 alone, black-box over the rendered Task board tab: such an answer is a
// failure on the Project header (Retry start, Start with brief). N2: a failed Project write's line follows a language
// switch. EP/BVA/DT/ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred } from 'fishball-test-helpers/wait'
import { SUG } from './suggestions/names.mjs'
import { boardTab } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, activate, activeElementIs, archiveDialog, confirmArchiveIn, ensurePicker, findControls, formFields, inputValue, isDisabled, norm, optionForIcon, pressEscape, renameProject, show } from './view/tbui-readers.mjs'

/** The requirements' contract (hooks, copy, codes); test data, not read from the client. */
const PSF = Object.freeze({
  hook: Object.freeze({ line: 'data-fishball-project-line' }),
  action: Object.freeze({ retryStart: 'retry-start', retry: 'retry-project', openBrief: 'start-with-brief', submitBrief: 'confirm-start-brief', title: 'rename-project', icon: 'change-icon', more: 'more-project' }),
  cls: Object.freeze({ error: 'fb-tb-error', header: 'fb-tb-project-header' }),
  role: Object.freeze({ alert: 'alert' }),
  status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
  copy: Object.freeze({
    en: Object.freeze({
      failed: (code) => 'Not done: the Project session could not start (' + code + '). Try again.',
      refused: (code, hint) => 'Refused (' + code + '). ' + hint, retry: 'Retry', retryStart: 'Retry start',
      stale: 'Not done: this project changed meanwhile. Check it and try again.',
      boardUnavailable: 'The task board is unavailable: Fishball is not running here.',
      network: 'Not done: the board could not be written. Try again.',
    }),
    zh: Object.freeze({
      failed: (code) => '未完成：项目会话无法启动（' + code + '），请重试。',
      refused: (code, hint) => '被拒绝（' + code + '）。' + hint, retry: '重试', retryStart: '重试启动',
      stale: '未完成：此项目已发生变化。请核对后重试。',
      boardUnavailable: '任务板不可用：此处没有运行 Fishball。',
      network: '未完成：无法写入任务板，请重试。',
    }),
  }),
  code: Object.freeze({ os: 'EACCES', osShown: 'eacces', fallback: 'handoff-failed', other: 'project-session-unavailable', stale: 'stale', boardUnavailable: 'board-unavailable' }),
  /** docs, Projects: names are 1-200 code points without '/'. */
  nameMax: 200,
  /** One line cut with an ellipsis, on an element that is not inline (overflow does nothing to an inline box). */
  truncated: Object.freeze({ overflow: 'hidden', 'white-space': 'nowrap', 'text-overflow': 'ellipsis' }),
  boxed: /^(block|inline-block|flex|inline-flex|grid|inline-grid|flow-root)$/,
  flexed: /^(inline-)?(flex|grid)$/,
  blockTags: Object.freeze(['div', 'p']),
  tokenMax: 64,
  hint: 'fbtest refusal hint.',
  /** Texts an answer may carry that the page must never show. */
  secret: Object.freeze({ path: '/Users/fbtest/.dsh/credentials.json', message: 'fbtest EACCES: permission denied, open', token: 'fbtest-secret-token', hint: 'fbtest unexpected hint' }),
  brief: Object.freeze({ goal: 'fbtest ship release', criteria: 'fbtest all checks pass', background: 'fbtest legacy context' }),
})
const LANGS = Object.freeze(['en', 'zh'])
/**
 * How many requests the page sent, but for its reads of the next steps: with no open task Home reads those again on every
 * board frame and language change (suggestions-view TBNS-V), whatever the failure line does.
 */
const requestCount = (tab) => tab.fetches().filter((call) => call.path !== SUG.route).length

// ------------------------------------------------------------------------------- the fixture (test data)
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true })
const alpha = tbuiProject('p_psf_alpha', 'Alpha start', { icon: 'rocket' })
const other = tbuiProject('p_psf_other', 'Other start', { icon: 'book', status: PSF.status.startFailed })
const failed = tbuiProject('p_psf_failed', 'Failed start', { icon: 'wrench', status: PSF.status.startFailed })
const legacy = tbuiProject('p_psf_legacy', 'Legacy start', { icon: 'flask', legacy: true })
const archived = tbuiProject('p_psf_archived', 'Archived start', { icon: 'flag', archived: true })
/** The session id the board reserves for `p` (a legacy Project gets one with its brief). */
const reservedId = (p) => p.projectSessionId ?? 'session-fishball-project-' + p.id
const startedFrame = (tab, p, status) => patchedFrame(tab, p.id, { projectSessionId: reservedId(p), projectSessionStatus: status })

/** The start route's 200 answer (docs, Project start route) for `p` with this handoff. */
const startAnswer = (p, status, handoff, extra = {}) => okJson({
  project: { id: p.id, name: p.name, projectSessionId: reservedId(p), projectSessionStatus: status },
  session: { sessionId: reservedId(p), status }, handoff, ...extra,
})
const handoffFailed = (p, code = PSF.code.os) => startAnswer(p, PSF.status.startFailed, { ok: false, code })
const handoffOk = (p) => startAnswer(p, PSF.status.active, { ok: true, sessionId: reservedId(p) })
const refusal = (code = TBUI.code.deleting, status = TBUI.http.conflict) => refused(code, status, { hint: PSF.hint })
/** The ways any Project write fails: [label, its answer, its sentence in a language]. */
const WRITE_FAILURES = Object.freeze([
  ['refusal with a hint', () => refusal(), (lang) => PSF.copy[lang].refused(TBUI.code.deleting, PSF.hint)],
  ['stale', () => refused(PSF.code.stale), (lang) => PSF.copy[lang].stale],
  ['board unavailable', () => refused(PSF.code.boardUnavailable, TBUI.http.unavailable), (lang) => PSF.copy[lang].boardUnavailable],
  ['network failure', () => 'reject', (lang) => PSF.copy[lang].network],
])

// ------------------------------------------------------------------------------- readers and steps
const hasClass = (n, name) => String(n?.props?.className ?? '').split(/\s+/).includes(name)
const linesOf = (tab, root = tab.tree()) => tab.byAttr(PSF.hook.line, undefined, root)
const alertsOf = (tab) => tab.lines(PSF.role.alert).map(norm)
const starts = (tab) => callsTo(tab, TBUI.route.start).map(callShape)
const startBody = (body) => ({ method: 'POST', path: TBUI.route.start, body })
const retryStartButtons = (tab) => tab.action(PSF.action.retryStart)
/** Every rendered text and string prop, so a leak in a title or aria-label counts as well. */
const rendered = (tab) => norm(tab.all().flatMap((n) => [textOf(n), ...Object.values(n.props ?? {}).filter((v) => typeof v === 'string')]).join(' '))
/** Press as a browser would: a disabled button does nothing. */
async function pressAsUser(tab, node, what) {
  assert.ok(node, what + ' is shown')
  if (!isDisabled(node)) await tab.press(node, what)
}
function assertNoLine(tab, label) {
  assert.deepEqual([linesOf(tab).map((n) => norm(textOf(n))), alertsOf(tab)], [[], []], label + ': no failure line')
}
async function mounted(c, projects, { lang = 'en', tasks = [], dom = false } = {}) {
  const tab = await boardTab(c, { open: null, lang, dom })
  installPageView(tab)
  await tab.deliver(tbuiFrame(tasks, projects))
  return tab
}

/**
 * The two places a Project start is sent from. open() answers a tab ready to send; send() sends it; where() is the
 * part of the page its failure line belongs in; retry is that line's button; body is the request.
 */
const headerPart = (tab) => findAll(tab.tree(), (n) => hasClass(n, PSF.cls.header))
const HEADER = Object.freeze({
  name: 'header Retry start', project: failed, body: Object.freeze({ projectId: failed.id }),
  retry: Object.freeze({ action: PSF.action.retry, label: 'retry' }), where: headerPart,
  async open(c, options) {
    const tab = await mounted(c, [DEFAULT, alpha, other, failed], options)
    await tab.openProject(failed.id)
    assert.equal(retryStartButtons(tab).length, 1, 'the header offers Retry start')
    return tab
  },
  send: (tab) => pressAsUser(tab, retryStartButtons(tab)[0], 'Retry start'),
})
const BRIEF = Object.freeze({
  name: 'Start with brief', project: legacy, body: Object.freeze({ projectId: legacy.id, ...PSF.brief }),
  retry: Object.freeze({ action: PSF.action.retry, label: 'retry' }), where: headerPart,
  async open(c, options) {
    const tab = await mounted(c, [DEFAULT, alpha, other, legacy], options)
    await tab.openProject(legacy.id)
    await tab.press(tab.action(PSF.action.openBrief)[0], 'Start with brief')
    const values = Object.values(PSF.brief)
    assert.equal(formFields(tab).length, values.length, 'goal, criteria and background fields')
    for (const [i, value] of values.entries()) await tab.type(formFields(tab)[i], value)
    return tab
  },
  send: (tab) => pressAsUser(tab, tab.action(PSF.action.submitBrief)[0], 'Start'),
})
const PLACES = Object.freeze([HEADER, BRIEF])

/** The one failure line's alert: its place, error style and exact sentence. Answers the line. */
function assertNotice(tab, place, copy, { label = place.name } = {}) {
  const lines = linesOf(tab)
  assert.equal(lines.length, 1, label + ': one failure line is shown, expected ' + show(copy))
  assert.equal(linesOf(tab, place.where(tab)).length, 1, label + ': in its usual place')
  const notices = findAll(lines, (n) => n.props?.role === PSF.role.alert)
  assert.equal(notices.length, 1, label + ': one alert')
  assert.ok(hasClass(notices[0], PSF.cls.error), label + ': the error style')
  assert.equal(norm(textOf(notices[0])), copy, label + ': the exact sentence')
  return lines
}
/** The failure line with its enabled native retry button, which it answers. */
function assertLine(tab, place, copy, options = {}) {
  const { lang = 'en', label = place.name } = options
  const lines = assertNotice(tab, place, copy, options)
  const buttons = tab.buttons(lines)
  assert.deepEqual(buttons.map((n) => [n.tag, norm(textOf(n)), n.props['data-fishball-action'], isDisabled(n)]), [['button', PSF.copy[lang][place.retry.label], place.retry.action, false]], label + ': its one enabled retry button')
  return buttons[0]
}
const assertStartFailure = (tab, place, code = PSF.code.osShown, options = {}) => assertLine(tab, place, PSF.copy[options.lang ?? 'en'].failed(code), options)
/** Open `place`, send its start and get `answer`. */
async function sent(c, place, answer, options) {
  const tab = await place.open(c, options)
  tab.answer(TBUI.route.start, () => answer)
  await place.send(tab)
  assert.deepEqual(starts(tab), [startBody(place.body)], 'one start request')
  return tab
}
/** Send with the answer held: answers the deferred to resolve. */
async function sendHeld(tab, send) {
  const pending = deferred()
  tab.answer(TBUI.route.start, () => pending.promise)
  await send(tab)
  return { async answer(value) { pending.resolve(value); await tab.settle() } }
}

export function registerProjectStartFailureLine() {
  // ================================================================ R1 + R2: the line, its place and its copy
  // English is PSF-ST-11's first step.
  const lang = 'zh'
  for (const place of PLACES) {
    caseTest('PSF-DT-01', place.name + ' ' + lang, 'R1/R2 DT (' + place.name + ', ' + lang + '): a 200 answer with handoff {ok:false, code:' + PSF.code.os + '} shows one error line reading "' + PSF.copy[lang].failed(PSF.code.osShown) + '" with its retry button, in the usual place', async (c) => {
      const tab = await sent(c, place, handoffFailed(place.project), { lang })
      assertStartFailure(tab, place, PSF.code.osShown, { lang })
    })
  }

  // ================================================================ R1: frames around the answer
  for (const place of PLACES) {
    caseTest('PSF-ST-01', place.name + ', frames first', 'R1 ST (' + place.name + '): the board publishes starting then start-failed while the request is in flight, then the failed handoff is answered: the line shows', async (c) => {
      const tab = await place.open(c)
      const held = await sendHeld(tab, place.send)
      for (const status of [PSF.status.starting, PSF.status.startFailed]) await tab.deliver(startedFrame(tab, place.project, status))
      await held.answer(handoffFailed(place.project))
      assertStartFailure(tab, place)
    })
  }

  // ================================================================ R3: which codes are shown
  const max = 'A' + 'b'.repeat(PSF.tokenMax - 1)
  const SHOWN = [
    ['already lowercase', PSF.code.fallback], ['one letter (min)', 'E'], ['letters, digits, _ and -', 'Task_Brief-2'],
    ['max - 1 (63 characters)', max.slice(0, -1)], ['max (64 characters)', max],
  ]
  for (const [label, code] of SHOWN) {
    caseTest('PSF-BVA-01', label, 'R2/R3 BVA (' + label + '): a plain code token is shown in lowercase', async (c) => {
      assertStartFailure(await sent(c, HEADER, handoffFailed(failed, code)), HEADER, code.toLowerCase())
    })
  }
  const HIDDEN = [
    ['max + 1 (65 characters)', max + 'c'], ['starts with a digit', '1eacces'], ['starts with -', '-eacces'], ['starts with _', '_eacces'],
    ['a path', PSF.secret.path], ['a path after a code', PSF.code.os + ': ' + PSF.secret.path], ['a dot', 'eacces.json'], ['an inner space', 'eacces denied'],
    ['a leading space', ' eacces'], ['a trailing newline', 'eacces\n'], ['a key=value', 'token=' + PSF.secret.token], ['empty', ''], ['blank', ' '],
    ['null', null], ['a number', 13], ['true', true], ['an array of one code', ['EACCES']], ['an object', { code: 'EACCES' }],
  ]
  const assertFallback = async (c, handoff) => {
    const tab = await sent(c, HEADER, startAnswer(failed, PSF.status.startFailed, handoff))
    assertStartFailure(tab, HEADER, PSF.code.fallback)
    for (const secret of [PSF.secret.path, PSF.secret.token]) assert.ok(!rendered(tab).includes(secret), 'never on the page: ' + secret)
  }
  for (const [label, code] of HIDDEN) {
    caseTest('PSF-EP-01', label, 'R3 EP/BVA (' + label + '): a code that is not a plain token is replaced by handoff-failed and is not on the page', (c) => assertFallback(c, { ok: false, code }))
  }
  caseTest('PSF-EP-01', 'no code', 'R3 EP: a failed handoff without a code shows handoff-failed', (c) => assertFallback(c, { ok: false }))
  for (const place of PLACES) {
    caseTest('PSF-EP-02', place.name, 'R3 EP (' + place.name + '): the answer\'s other texts (message, hint, path, at the top level or in handoff) are nowhere on the page', async (c) => {
      const texts = { message: PSF.secret.message + ' ' + PSF.secret.path, hint: PSF.secret.hint, path: PSF.secret.path, token: PSF.secret.token }
      const tab = await sent(c, place, startAnswer(place.project, PSF.status.startFailed, { ok: false, code: PSF.code.os, ...texts }, texts))
      assertStartFailure(tab, place)
      for (const secret of Object.values(PSF.secret)) assert.ok(!rendered(tab).includes(secret), 'never on the page: ' + secret)
    })
  }

  // ================================================================ R4: retrying
  const pressLineRetry = (place) => (tab) => pressAsUser(tab, tab.action(place.retry.action, linesOf(tab))[0], 'the line\'s retry button')
  for (const [label, send] of [['Retry start', HEADER.send], ['the line\'s Retry', pressLineRetry(HEADER)]]) {
    caseTest('PSF-ST-03', label, 'R4 ST (header, ' + label + '): while the retry is in flight the old line is gone, Retry start is disabled and a second press sends nothing; the retry fails again: the new code\'s line, Retry start enabled', async (c) => {
      const tab = await sent(c, HEADER, handoffFailed(failed))
      assertStartFailure(tab, HEADER)
      const held = await sendHeld(tab, send)
      assertNoLine(tab, 'in flight')
      assert.deepEqual(retryStartButtons(tab).map(isDisabled), [true], 'Retry start is disabled in flight')
      await HEADER.send(tab)
      assert.deepEqual(starts(tab), Array(2).fill(startBody(HEADER.body)), 'one request for the retry')
      await held.answer(handoffFailed(failed, PSF.code.other))
      assertStartFailure(tab, HEADER, PSF.code.other)
      assert.deepEqual(retryStartButtons(tab).map(isDisabled), [false], 'Retry start is enabled again')
    })
  }
  for (const place of PLACES) {
    caseTest('PSF-ST-05', place.name, 'R4 ST (' + place.name + '): four failures in a row (same code twice, then new ones), each retried from the line: the line is shown after every one and each retry sends the same request', async (c) => {
      const codes = [PSF.code.os, PSF.code.os, PSF.code.other, PSF.code.fallback]
      const tab = await place.open(c)
      for (const [i, code] of codes.entries()) {
        tab.answer(TBUI.route.start, () => handoffFailed(place.project, code))
        await (i === 0 ? place.send : pressLineRetry(place))(tab)
        assertStartFailure(tab, place, code.toLowerCase(), { label: 'failure ' + (i + 1) })
      }
      assert.deepEqual(starts(tab), codes.map(() => startBody(place.body)), 'the same request each time')
    })
  }
  caseTest('PSF-ST-06', 'refusal and failed handoff replace each other', 'R4/R8 ST (header): failed handoff → HTTP 409 refusal → failed handoff: one line each time, with its own copy', async (c) => {
    const tab = await sent(c, HEADER, handoffFailed(failed))
    assertStartFailure(tab, HEADER)
    tab.answer(TBUI.route.start, () => refusal())
    await HEADER.send(tab)
    assertLine(tab, HEADER, PSF.copy.en.refused(TBUI.code.deleting, PSF.hint))
    tab.answer(TBUI.route.start, () => handoffFailed(failed))
    await HEADER.send(tab)
    assertStartFailure(tab, HEADER)
  })

  // ================================================================ R5: a retry that succeeds
  for (const place of PLACES) {
    for (const frameFirst of [false, true]) {
      const order = frameFirst ? 'active frame before the answer' : 'active frame after the answer'
      caseTest('PSF-ST-07', place.name + ', ' + order, 'R5 ST (' + place.name + ', ' + order + '): a failed handoff, then a retry with handoff.ok true: no line is left, and Retry start is gone once the Project is active', async (c) => {
        const tab = await sent(c, place, handoffFailed(place.project))
        assertStartFailure(tab, place)
        const held = await sendHeld(tab, pressLineRetry(place))
        if (frameFirst) await tab.deliver(startedFrame(tab, place.project, PSF.status.active))
        await held.answer(handoffOk(place.project))
        assertNoLine(tab, 'after the successful retry')
        if (!frameFirst) await tab.deliver(startedFrame(tab, place.project, PSF.status.active))
        assertNoLine(tab, 'once active')
        assert.equal(retryStartButtons(tab).length, 0, 'no Retry start once active')
        assert.equal(starts(tab).length, 2, 'one start and one retry')
      })
    }
  }

  // ================================================================ R6: active through a live frame
  for (const place of PLACES) {
    for (const running of [false, true]) {
      caseTest('PSF-ST-08', place.name + (running ? ', running' : ', idle'), 'R6 ST (' + place.name + '): the start failure line is shown and a live frame shows the started Project active (' + (running ? 'running' : 'idle') + '): the line goes away without a request', async (c) => {
        const tab = await sent(c, place, handoffFailed(place.project))
        await tab.deliver(startedFrame(tab, place.project, PSF.status.startFailed))
        assertStartFailure(tab, place)
        const active = startedFrame(tab, place.project, PSF.status.active)
        await tab.deliver({ ...active, projects: active.projects.map((p) => (p.id === place.project.id ? { ...p, running } : p)) })
        assertNoLine(tab, 'active frame')
        assert.equal(retryStartButtons(tab).length, 0, 'no Retry start')
        assert.equal(starts(tab).length, 1, 'no further request')
      })
    }
  }
  caseTest('PSF-ST-09', 'another Project\'s frame', 'R6 ST: a live frame changing only another Project keeps the start failure line', async (c) => {
    const tab = await sent(c, HEADER, handoffFailed(failed))
    await tab.deliver(patchedFrame(tab, alpha.id, { running: true }))
    assertStartFailure(tab, HEADER)
  })

  for (const place of PLACES) {
    caseTest('PSF-ST-11', place.name, 'R6 ST (' + place.name + '): line shown → active frame → start-failed frame: the old line does not come back; only a new failed answer shows a line', async (c) => {
      const tab = await sent(c, place, handoffFailed(place.project))
      assertStartFailure(tab, place)
      await tab.deliver(startedFrame(tab, place.project, PSF.status.active))
      assertNoLine(tab, 'active')
      await tab.deliver(startedFrame(tab, place.project, PSF.status.startFailed))
      assertNoLine(tab, 'start-failed again by a frame')
      tab.answer(TBUI.route.start, () => handoffFailed(place.project, PSF.code.other))
      await HEADER.send(tab)
      assertStartFailure(tab, place, PSF.code.other, { label: 'a new failed answer' })
    })
    caseTest('PSF-ST-12', place.name, 'R6 ST (' + place.name + '): another start-failed Project becoming active keeps the line; the started Project becoming active then clears it', async (c) => {
      const tab = await sent(c, place, handoffFailed(place.project))
      await tab.deliver(startedFrame(tab, other, PSF.status.active))
      assertStartFailure(tab, place)
      await tab.deliver(startedFrame(tab, place.project, PSF.status.active))
      assertNoLine(tab, 'the started Project is active')
    })
  }
  // ================================================================ R7: Start with brief
  caseTest('PSF-ST-10', 'brief handoff failure', 'R7 ST: Start with brief whose handoff fails, then the start-failed frame: the line shows and the form does not; its Retry sends the same request with the same brief', async (c) => {
    const tab = await sent(c, BRIEF, handoffFailed(legacy))
    await tab.deliver(startedFrame(tab, legacy, PSF.status.startFailed))
    assertStartFailure(tab, BRIEF)
    assert.deepEqual([formFields(tab).length, tab.action(PSF.action.submitBrief).length, tab.action(PSF.action.openBrief).length], [0, 0, 0], 'no brief form')
    await pressLineRetry(BRIEF)(tab)
    assert.deepEqual(starts(tab), Array(2).fill(startBody(BRIEF.body)), 'the same project/start request twice')
  })
  /** Focus a control, then press it, as a click does. */
  const click = async (tab, action) => {
    const node = tab.action(action)[0]
    assert.ok(node, action + ' is shown')
    tab.elementOf(node).focus()
    await tab.press(node, action)
  }
  const briefFormParts = (tab) => [formFields(tab).length, tab.action(PSF.action.submitBrief).length]
  const onTitle = (tab) => activeElementIs(tab, tab.action(PSF.action.title))
  // When the start-failed frame arrives, relative to the failed answer.
  const FRAME_ORDERS = ['before', 'after', 'never']
  /** After a failed brief handoff: its line, no form, focus on the title button. */
  function assertBriefClosed(tab, code) {
    assertStartFailure(tab, BRIEF, code)
    assert.deepEqual(briefFormParts(tab), [0, 0], 'the brief form is closed once the answer failed')
    assert.ok(onTitle(tab), 'focus is on the Project title button')
  }
  /** Open `action`'s popup, then press Escape once where the focus is: it closes. */
  async function assertOneEscapeCloses(tab, label, action) {
    const expanded = () => String(tab.action(action)[0]?.props?.['aria-expanded']) === 'true'
    await click(tab, action)
    assert.ok(expanded(), label + ' is open')
    await pressEscape(tab, tab.all().find((n) => tab.elementOf(n) === tab.activeElement()), expanded)
    assert.equal(expanded(), false, 'one Escape closed ' + label)
  }
  async function briefFailed(c, order) {
    const tab = await BRIEF.open(c, { dom: true })
    const frame = () => tab.deliver(startedFrame(tab, legacy, PSF.status.startFailed))
    const held = await sendHeld(tab, () => click(tab, PSF.action.submitBrief))
    if (order === 'before') await frame()
    await held.answer(handoffFailed(legacy))
    assertBriefClosed(tab)
    if (order === 'after') await frame()
    return tab
  }
  for (const order of FRAME_ORDERS) {
    caseTest('PSF-ST-14', 'frame ' + order, 'R7 ST (start-failed frame ' + (order === 'never' ? 'not yet sent' : order + ' the answer') + '): a failed brief handoff closes the form, puts keyboard focus on the Project title button and keeps both so', async (c) => {
      const tab = await briefFailed(c, order)
      assertBriefClosed(tab)
    })
    for (const [label, action] of [['the icon picker', PSF.action.icon], ['the More menu', PSF.action.more]]) {
      caseTest('PSF-ST-15', label + ', frame ' + order, 'R7 ST (start-failed frame ' + (order === 'never' ? 'not yet sent' : order + ' the answer') + '): after a failed brief handoff, ' + label + ' is opened and ONE Escape closes it', async (c) => {
        await assertOneEscapeCloses(await briefFailed(c, order), label, action)
      })
    }
  }
  for (const [label, first] of [['HTTP 503', () => refusal(PSF.code.other, TBUI.http.unavailable)], ['network failure', () => 'reject']]) {
    caseTest('PSF-ST-17', label, 'R7 ST (first ' + label + ', then a failed handoff): the first failure keeps the form and the typed brief; the line\'s Retry answered with a failed handoff shows the new line, closes the form without a frame, puts focus on the new Retry (review leftovers R7; was: the Project title button), and ONE Escape closes the icon picker opened next', async (c) => {
      const tab = await BRIEF.open(c, { dom: true })
      tab.answer(TBUI.route.start, first)
      await click(tab, PSF.action.submitBrief)
      assert.equal(linesOf(tab).length, 1, 'the first failure shows a line')
      assert.deepEqual(formFields(tab).map(inputValue), Object.values(PSF.brief), 'the first failure keeps the form and the typed brief')
      tab.answer(TBUI.route.start, () => handoffFailed(legacy))
      await click(tab, PSF.action.retry)
      assert.deepEqual(starts(tab), Array(2).fill(startBody(BRIEF.body)), 'Retry sends the same brief')
      assertStartFailure(tab, BRIEF)
      assert.deepEqual(briefFormParts(tab), [0, 0], 'the brief form is closed')
      assert.ok(activeElementIs(tab, tab.action(PSF.action.retry)), 'focus is on the new Retry')
      await assertOneEscapeCloses(tab, 'the icon picker', PSF.action.icon)
      assertStartFailure(tab, BRIEF)
    })
  }
  for (const [label, action] of [['Retry start', PSF.action.retryStart], ['the line\'s Retry', PSF.action.retry]]) {
    caseTest('PSF-ST-16', label, 'R4 ST (header, ' + label + '): a failed start does not move focus to the Project title', async (c) => {
      const tab = await sent(c, HEADER, handoffFailed(failed), { dom: true })
      assert.equal(onTitle(tab), false, 'not after the first failure')
      await click(tab, action)
      assertStartFailure(tab, HEADER)
      assert.equal(starts(tab).length, 2, 'the retry was sent')
      assert.equal(onTitle(tab), false, 'not after the retry failed')
    })
  }
  for (const lang of LANGS) {
    caseTest('PSF-CHAR-01', 'brief refusal ' + lang, 'R7 characterisation (' + lang + '): a 400 {ok:false, code, hint} on Start with brief keeps the refusal line and the typed brief', async (c) => {
      const tab = await sent(c, BRIEF, refusal(TBUI.code.invalidInput, TBUI.http.badRequest), { lang })
      assertLine(tab, BRIEF, PSF.copy[lang].refused(TBUI.code.invalidInput, PSF.hint), { lang })
      assert.deepEqual(formFields(tab).map(inputValue), Object.values(PSF.brief), 'the typed brief is kept')
    })
  }

  // ================================================================ R8: unchanged
  for (const lang of LANGS) {
    caseTest('PSF-CHAR-02', HEADER.name + ' ' + lang, 'R8 characterisation (' + HEADER.name + ', ' + lang + '): a 409 refusal of Retry start keeps its refusal copy and retry button', async (c) => {
      const tab = await sent(c, HEADER, refusal(), { lang })
      assertLine(tab, HEADER, PSF.copy[lang].refused(TBUI.code.deleting, PSF.hint), { lang })
    })
  }
  for (const place of PLACES) {
    for (const [label, answer] of [['no handoff field', (p) => okJson({ project: { id: p.id } })], ['handoff.ok true', handoffOk]]) {
      caseTest('PSF-CHAR-03', place.name + ', ' + label, 'R5/R8 characterisation (' + place.name + '): a 200 answer with ' + label + ' is a success: no line', async (c) => {
        assertNoLine(await sent(c, place, answer(place.project)), label)
      })
    }
  }
  /** Fail `write` on `project`'s page with `answer`. */
  async function failedWrite(c, [, route, project, write], answer, options) {
    const tab = await mounted(c, [DEFAULT, alpha, archived], options)
    await tab.openProject(project.id)
    tab.answer(route, answer)
    await write(tab)
    return tab
  }
  const button = (tab, pattern) => findControls(tab, pattern).find((n) => n.tag === 'button')
  const WRITES = [
    ['icon', TBUI.route.icon, alpha, async (tab) => { await ensurePicker(tab); await activate(tab, optionForIcon(tab, 'flag'), 'flag icon') }],
    ['rename', TBUI.route.rename, alpha, (tab) => renameProject(tab, alpha, 'Alpha renamed', () => callsTo(tab, TBUI.route.rename).length > 0)],
    ['archive', TBUI.route.archive, alpha, async (tab) => {
      await activate(tab, button(tab, PATTERN.archive), 'Archive project')
      await activate(tab, confirmArchiveIn(tab, archiveDialog(tab, alpha.name)), 'confirm Archive')
    }],
    ['unarchive', TBUI.route.unarchive, archived, (tab) => activate(tab, button(tab, PATTERN.unarchive), 'Unarchive project')],
  ]
  for (const row of WRITES) {
    const [name, route, project] = row
    caseTest('PSF-CHAR-04', name, 'R8 characterisation (' + name + '): a 409 refusal shows "' + PSF.copy.en.refused(TBUI.code.deleting, PSF.hint) + '" with Retry; its Retry answered with success leaves no line', async (c) => {
      const tab = await failedWrite(c, row, () => refusal())
      const retry = assertLine(tab, HEADER, PSF.copy.en.refused(TBUI.code.deleting, PSF.hint), { label: name })
      tab.answer(route, () => okJson({ project: { id: project.id }, projectId: project.id, sessions: [] }))
      await tab.press(retry, 'Retry')
      const calls = callsTo(tab, route).map(callShape)
      assert.equal(calls.length, 2, 'the write and its retry')
      assert.deepEqual(calls[1], calls[0], 'Retry sends the same request')
      assertNoLine(tab, name + ' succeeded')
    })
  }

  // ================================================================ N2: the line follows a language switch
  const LANG_PATH = Object.freeze({ en: Object.freeze(['zh', 'en', 'zh']), zh: Object.freeze(['en', 'zh', 'en']) })
  /**
   * With `place`'s failure line shown in `lang` and its retry button focused, switch the language there, back and there:
   * at once the same failure's sentence and button in that language, no request, focus unmoved. Then Retry (which fails
   * the same way) re-sends the same request and shows the line in the language now used.
   */
  async function assertFollowsLanguage(tab, place, route, copyOf, lang = 'en') {
    const sentCalls = () => callsTo(tab, route).map(callShape)
    tab.elementOf(assertLine(tab, place, copyOf(lang), { lang })).focus()
    const [focused, requests] = [tab.activeElement(), requestCount(tab)]
    for (const next of LANG_PATH[lang]) {
      tab.world.setLang(next)
      await tab.settle()
      const label = place.name + ', switched to ' + next
      const button = assertLine(tab, place, copyOf(next), { lang: next, label })
      assert.ok(tab.activeElement() === focused && tab.elementOf(button) === focused, label + ': focus stays on the retry button')
      assert.equal(requestCount(tab), requests, label + ': no request')
    }
    const now = LANG_PATH[lang].at(-1)
    const [first] = sentCalls()
    await pressLineRetry(place)(tab)
    assert.deepEqual(sentCalls(), [first, first], 'Retry sends the same request')
    assertLine(tab, place, copyOf(now), { lang: now, label: 'after Retry' })
  }
  for (const place of PLACES) {
    for (const lang of LANGS) {
      caseTest('PSF-LANG-ST-01', place.name + ' from ' + lang, 'N2 ST (' + place.name + ', failed handoff, starting in ' + lang + '): switching the language there, back and there re-renders the sentence (same code) and its button at once, without a request or a focus move; Retry then re-sends the same request; the Project active still clears the line', async (c) => {
        const tab = await sent(c, place, handoffFailed(place.project), { lang, dom: true })
        await assertFollowsLanguage(tab, place, TBUI.route.start, (next) => PSF.copy[next].failed(PSF.code.osShown), lang)
        await tab.deliver(startedFrame(tab, place.project, PSF.status.active))
        assertNoLine(tab, 'active')
      })
    }
    for (const [label, answer, copyOf] of WRITE_FAILURES) {
      caseTest('PSF-LANG-ST-02', place.name + ', ' + label, 'N2 ST (' + place.name + ', ' + label + '): the line follows the language there, back and there; Retry re-sends the same request' + (place === BRIEF ? '; the typed brief stays' : ''), async (c) => {
        const tab = await sent(c, place, answer(), { dom: true })
        await assertFollowsLanguage(tab, place, TBUI.route.start, copyOf)
        if (place === BRIEF) assert.deepEqual(formFields(tab).map(inputValue), Object.values(PSF.brief), 'the typed brief is kept')
      })
    }
  }
  for (const row of WRITES) {
    const [name, route, project] = row
    for (const [label, answer, copyOf] of WRITE_FAILURES) {
      caseTest('PSF-LANG-ST-03', name + ', ' + label, 'N2 ST (' + name + ', ' + label + '): the header\'s line follows the language there, back and there; Retry re-sends the same request', async (c) => {
        const tab = await failedWrite(c, row, answer, { dom: true })
        await assertFollowsLanguage(tab, { ...HEADER, name, project }, route, copyOf)
      })
    }
  }
  caseTest('PSF-LANG-ST-04', HEADER.name, 'N2 ST (' + HEADER.name + '): the language is switched while Retry start is in flight, then the handoff fails: the line is in the new language', async (c) => {
    const tab = await HEADER.open(c)
    const held = await sendHeld(tab, HEADER.send)
    tab.world.setLang('zh')
    await tab.settle()
    await held.answer(handoffFailed(failed))
    assertStartFailure(tab, HEADER, PSF.code.osShown, { lang: 'zh' })
  })
}

registerProjectStartFailureLine()
