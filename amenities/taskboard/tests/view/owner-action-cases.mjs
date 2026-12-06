/**
 * The owner's card controls (TBQ-EP-11, ST-04..05, DT-03, BVA-04; TBA-V-*; TBRI-*; R3-P3): Approve on awaiting_review
 * cards beside Drop, Drop on open cards, Reopen on closed rows (the lead's requirements of 2026-11-30 E/F; C §4 Approve;
 * docs/proposals/taskboard-approve/; the Reopen glyph, docs/proposals/reopen-icon/), their inline confirmations
 * (open → Escape / Cancel → confirm; Enter; a required instruction), the requests and the answers' lines. Rendered:
 * Approve left of Drop, the mirrored 16 px Reopen glyph, a confirmation's Cancel in its opener's box.
 * Test readings: "immediately left of Drop within the same container" = adjacent children of one span.fb-tb-owners,
 * Approve first; "mirrored" = the product of the horizontal scales from the glyph up to its button is negative.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { AP, BOUND, FIXTURE, GLYPH, HARNESS, HOOK, Q, R3, REVIEW_COPY, THEME } from './constants.mjs'
import { board, inChromium, session } from './page.mjs'
import { P, actionIn, browserValue, clickBubbling, completedCount, evidence, hasClass, id, inputOf, labelled, norm, onBoard, openCompleted, ownBy, ownText, parentsOf, quoteOf, rowOf, show, tr, truthy } from './board-readers.mjs'

const H = Q.hook
const O = AP.outcome
const W = Q.copy.waitingForOwner
const waitingWake = { state: W.state, reason: W.state }
const ACTIONS = Object.freeze([AP.action, Q.action.drop, Q.action.reopen])
const control = (tab, n, name) => actionIn(rowOf(tab, n), name)
/** The route's recorded calls; `answer(call)` answers each (a value or a promise of one). */
const route = (tab, path, answer) => { const calls = []; tab.answer(path, (call) => { calls.push(call); return answer(call) }); return calls }
/** C §3.1: a 200 close answer for `t` now `status`, each of t's sessions with its outcome in `outcomes` (t's order). */
const closed = (t, status, outcomes = []) => () => ({ status: HARNESS.ok, json: { ok: true, revision: 2, task: { ...t, status, version: t.version + 1, sessions: [], wake: { state: status, reason: status } }, sessions: outcomes.map((outcome, i) => ({ bindingId: 'b-' + t.sessions[i].sessionId, sessionId: t.sessions[i].sessionId, targetId: FIXTURE.targetId, outcome })) } })
const reopened = (t) => () => ({ status: HARNESS.ok, json: { ok: true, revision: 3, task: { ...t, status: 'todo', version: t.version + 1 } } })
const withSessions = (outcomes) => outcomes.map((_, i) => session(FIXTURE.sessionId(i + 1)))
/** The board line (role status, .fb-tb-notice) texts, and the alert lines. */
const notices = (tab) => findAll(tab.tree(), (n) => n.props?.role === Q.role.status && hasClass(n, AP.notice)).map((n) => norm(textOf(n)))
const alerts = (tab) => tab.lines(Q.role.alert).map(norm)
const statusHas = (tab, text) => tab.lines(Q.role.status).some((l) => l.includes(text))
const glyphsIn = (nodes) => findAll(nodes, (n) => n.tag === HOOK.svg && String(n.props[STAND_IN.primitive] ?? '').startsWith(GLYPH.prefix))
const glyphNames = (node) => glyphsIn([node]).map((n) => n.props[STAND_IN.primitive])
/** One owner action on card 1 from its control: Approve at once; Drop and Reopen through their confirmation. */
async function perform(tab, action) {
  if (action === Q.action.reopen) await openCompleted(tab)
  await tab.press(control(tab, 1, action)[0], action)
  if (action === Q.action.drop) await tab.press(control(tab, 1, Q.action.confirmDrop)[0], 'confirm drop')
  if (action !== Q.action.reopen) return
  await tab.type(inputOf(tab, 1), Q.copy.instruction)
  await tab.press(control(tab, 1, Q.action.confirmReopen)[0], 'confirm reopen')
}

/** Row n's owner controls: each one native button outside the quote, with its name, glyph and (Approve) DSH variant. */
async function assertControls(tab, n, title, expected, lang = 'en') {
  const why = 'task ' + n + ' (' + rowOf(tab, n)?.props[H.status] + ')'
  assert.deepEqual(ACTIONS.filter((a) => control(tab, n, a).length > 0), expected, why + ': its owner controls')
  for (const action of expected) {
    const [b, more] = control(tab, n, action)
    assert.ok(b.tag === HOOK.button && !more && !contains(quoteOf(tab, n), b), why + ': one ' + action + ' button outside the quote button')
  }
  if (expected.includes(Q.action.drop)) {
    const [b] = control(tab, n, Q.action.drop)
    if (lang === 'en') assert.ok(labelled(b, Q.copy.dropLabel), why + ': "' + Q.copy.dropLabel + '"')
    assert.deepEqual(glyphNames(b), [GLYPH.drop], why + ': the Drop glyph')
  }
  if (expected.includes(AP.action)) {
    const [b] = control(tab, n, AP.action)
    assert.equal(norm(textOf(b)), AP.label[lang], why + ': Approve\'s visible label')
    if (lang === 'en') assert.equal(b.props[HOOK.ariaLabel], AP.aria(title), why + ': Approve\'s aria-label')
    assert.equal(b.props[STAND_IN.variant], AP.variant, why + ': DSH Button variant')
    const parents = parentsOf(tab)
    let owners = parents.get(b)
    while (owners && !hasClass(owners, AP.owners)) owners = parents.get(owners)
    const kids = (owners?.children ?? []).filter((x) => typeof x !== 'string')
    const branch = (x) => kids.findIndex((k) => k === x || contains(k, x))
    assert.ok(owners?.tag === 'span' && branch(control(tab, n, Q.action.drop)[0]) === branch(b) + 1, why + ': Approve immediately left of Drop in one span.' + AP.owners)
  }
  if (expected.includes(Q.action.reopen)) {
    const [b] = control(tab, n, Q.action.reopen)
    assert.equal(b.props[HOOK.ariaLabel], Q.copy.reopenLabel, why + ': Reopen\'s accessible name')
    assert.deepEqual(glyphNames(b), [GLYPH.reopen], why + ': the Reopen glyph')
    const parents = parentsOf(tab)
    let hidden = false
    for (let at = parents.get(glyphsIn([b])[0]); at && at !== b; at = parents.get(at)) hidden ||= truthy(at.props['aria-hidden'])
    assert.ok(hidden, why + ': the glyph sits inside an aria-hidden wrapper within the button')
  }
}
/** Board-wide: no Unarchive glyph, and every Refresh glyph sits in a reopen button. */
function assertBoardGlyphs(tab) {
  const all = glyphsIn(tab.tree()).map((n) => [n, n.props[STAND_IN.primitive]])
  assert.deepEqual(all.filter(([, name]) => name === GLYPH.retired).length, 0, 'no ' + GLYPH.retired + ' on the board')
  assert.deepEqual(all.filter(([n, name]) => name === GLYPH.reopen && !tab.action(Q.action.reopen).some((b) => contains(b, n))).length, 0, GLYPH.reopen + ' outside a reopen button')
}

export function registerOwnerActionCases() {
  // ================================================================ which controls (EP over the statuses)
  caseTest('TBQ-EP-11', 'controls by status', 'Approve and Drop on awaiting_review cards (with or without a session), Drop alone on todo / in_progress / blocked / blocked waiting-for-owner cards, Reopen alone on done / dropped rows (its tooltip "' + Q.copy.reopenLabel + '"); each a native button with its name and glyph; no ' + GLYPH.retired + ' anywhere', async (c) => {
    const waiting = { sessions: [session(FIXTURE.sessionId(5), { state: W.session })], wake: waitingWake }
    const ROWS = [
      [1, 'todo', {}, [Q.action.drop]], [2, 'in_progress', {}, [Q.action.drop]], [3, 'blocked', {}, [Q.action.drop]],
      [4, 'blocked', waiting, [Q.action.drop]], [5, 'awaiting_review', {}, [AP.action, Q.action.drop]],
      [6, 'awaiting_review', { sessions: [session(FIXTURE.sessionId(6))] }, [AP.action, Q.action.drop]],
      [7, 'done', {}, [Q.action.reopen]], [8, 'dropped', {}, [Q.action.reopen]],
    ]
    const tab = await onBoard(c, ROWS.map(([n, status, more]) => P(n, status, more)))
    await openCompleted(tab)
    for (const [n, , , expected] of ROWS) await assertControls(tab, n, FIXTURE.title(n), expected)
    assertBoardGlyphs(tab)
    await tab.hover(control(tab, 7, Q.action.reopen)[0])
    const tips = tab.all().filter((x) => x.props.role === HOOK.tooltipRole).map((x) => norm(textOf(x)))
    assert.ok(tips.includes(Q.copy.reopenLabel), 'Reopen\'s tooltip on hover: ' + show(tips))
  })

  // ================================================================ Drop (ST)
  caseTest('TBQ-ST-04', 'drop: Escape, Cancel, Confirm', 'Drop shows [data-fishball-confirm=drop] with confirm-drop and a cancel in the drop button\'s place; Escape (bubbling from confirm) and Cancel each restore it with no request; Confirm POSTs {taskId, expectedVersion} once; the answer\'s board shows the card in Completed and "' + Q.copy.dropped + '" (status)', async (c) => {
    const t1 = P(1, 'blocked', { version: 7 })
    const tab = await onBoard(c, [t1, P(2, 'todo')])
    const calls = route(tab, Q.route.drop, closed(t1, 'dropped'))
    const state = () => [control(tab, 1, Q.action.drop).length, ownBy(rowOf(tab, 1), H.confirm, 'drop').length, control(tab, 1, Q.action.confirmDrop).length, control(tab, 1, Q.action.cancel).length, calls.length]
    await tab.press(control(tab, 1, Q.action.drop)[0], 'drop')
    assert.deepEqual(state(), [0, 1, 1, 1, 0], 'the inline confirmation, cancel in drop\'s place')
    await tab.keyBubbling(control(tab, 1, Q.action.confirmDrop)[0], Q.key.escape)
    assert.deepEqual(state(), [1, 0, 0, 0, 0], 'Escape cancels, no request')
    await tab.press(control(tab, 1, Q.action.drop)[0], 'drop again')
    await tab.press(control(tab, 1, Q.action.cancel)[0], 'cancel')
    assert.deepEqual(state(), [1, 0, 0, 0, 0], 'Cancel cancels, no request')
    await perform(tab, Q.action.drop)
    assert.deepEqual(calls.map((x) => [x.method, x.json()]), [[Q.route.post, { taskId: id(1), expectedVersion: 7 }]], 'one POST')
    await tab.deliver(board([{ ...t1, status: 'dropped', version: 8 }, P(2, 'todo')]))
    assert.ok(completedCount(tab) >= 1 && rowOf(tab, 1)?.props[H.status] !== 'blocked', 'the card moved into Completed')
    assert.ok(statusHas(tab, Q.copy.dropped), 'outcome line: ' + show([tab.lines(Q.role.status), alerts(tab)]))
  })
  // R5 (the lead, 2026-11-30; C §4 card): a task blocked because a session waits says so beside any running work, and
  // still offers the owner's Drop (the wait does not lock it).
  caseTest('TBQ-DT-03', 'drop while waiting', 'a blocked card with wake.state ' + W.state + ' and sessions [waiting, running]: "' + W.text + '" and "' + Q.copy.running(1) + '"; Drop → Confirm POSTs {taskId, expectedVersion} once; the released answer shows "' + Q.copy.dropped + '", no error line', async (c) => {
    const t1 = P(1, 'blocked', { version: 5, sessions: [W.session, 'running'].map((state, i) => session(FIXTURE.sessionId(i + 1), { state })), wake: waitingWake })
    const tab = await onBoard(c, [t1])
    assert.ok(norm(ownText(rowOf(tab, 1))).includes(W.text), 'shows "' + W.text + '": ' + norm(ownText(rowOf(tab, 1))))
    assert.deepEqual(ownBy(rowOf(tab, 1), H.running).map((n) => norm(textOf(n))), [Q.copy.running(1)], 'the running count beside the wait')
    const calls = route(tab, Q.route.drop, closed(t1, 'dropped', [O.released, O.released]))
    await perform(tab, Q.action.drop)
    assert.deepEqual(calls.map((b) => b.json()), [{ taskId: id(1), expectedVersion: 5 }], 'one POST')
    assert.ok(statusHas(tab, Q.copy.dropped) && alerts(tab).length === 0, 'outcome line: ' + show([tab.lines(Q.role.status), alerts(tab)]))
  })
  caseTest('TBQ-EP-12', 'failed sessions', 'a drop answer with sessions that could not be stopped: an alert line naming each such session by S-<6>, not the released one', async (c) => {
    const outcomes = [O.failed, O.failed, O.released]
    const t1 = P(1, 'in_progress', { sessions: withSessions(outcomes) })
    const tab = await onBoard(c, [t1])
    route(tab, Q.route.drop, closed(t1, 'dropped', outcomes))
    await perform(tab, Q.action.drop)
    const [a, b, ok] = t1.sessions.map((s) => Q.copy.shortId(s.sessionId))
    const alert = alerts(tab).find((l) => l.includes(a))
    assert.ok(alert && alert.includes(b) && !alert.includes(ok), 'alert naming both failed: ' + show(alerts(tab)))
  })

  // ================================================================ Reopen (ST, BVA)
  // B (the user, 2026-11-30): the instruction is required, so a blank line disables confirm-reopen and Enter sends nothing.
  caseTest('TBQ-ST-05', 'reopen: Escape, Cancel, blank, Enter', 'Reopen shows the one-line input (placeholder) and confirm-reopen, a Cancel drawing ' + GLYPH.cancel + ' in its place (no Refresh glyph left); Escape and Cancel close it with no request; a blank line disables confirm and Enter sends nothing; an instruction enables it, Enter POSTs {taskId, expectedVersion, instruction} once; "' + Q.copy.reopened + '" (status)', async (c) => {
    const t1 = P(1, 'done', { version: 4 })
    const tab = await onBoard(c, [t1])
    const calls = route(tab, Q.route.reopen, reopened(t1))
    await openCompleted(tab)
    const open = () => tab.press(control(tab, 1, Q.action.reopen)[0], 'reopen')
    const closedState = (why) => {
      assert.deepEqual([inputOf(tab, 1), calls.length], [undefined, 0], why + ': closed, no request')
      assert.deepEqual(glyphNames(control(tab, 1, Q.action.reopen)[0]), [GLYPH.reopen], why + ': Reopen is back with its glyph')
    }
    await open()
    const input = inputOf(tab, 1)
    assert.deepEqual([input?.tag, input?.props[H.placeholder]], ['input', Q.copy.reopenPlaceholder], 'a one-line <input> with the placeholder')
    assert.deepEqual([control(tab, 1, Q.action.confirmReopen).length, control(tab, 1, Q.action.reopen).length], [1, 0], 'confirm, no reopen')
    assert.deepEqual(glyphNames(control(tab, 1, Q.action.cancel)[0]), [GLYPH.cancel], 'the cancel glyph')
    assert.deepEqual(glyphsIn([rowOf(tab, 1)]).filter((n) => n.props[STAND_IN.primitive] === GLYPH.reopen).length, 0, 'no Refresh glyph while open')
    await tab.type(inputOf(tab, 1), 'fbtest never sent')
    await tab.keyBubbling(inputOf(tab, 1), Q.key.escape)
    closedState('Escape')
    await open()
    await tab.press(control(tab, 1, Q.action.cancel)[0], 'cancel')
    closedState('Cancel')
    assertBoardGlyphs(tab)
    await open()
    for (const blank of Q.copy.blank) {
      await tab.type(inputOf(tab, 1), blank)
      assert.ok(truthy(control(tab, 1, Q.action.confirmReopen)[0]?.props.disabled), 'confirm disabled while ' + show(blank))
      await tab.keyBubbling(inputOf(tab, 1), Q.key.enter)
      assert.equal(calls.length, 0, 'Enter on ' + show(blank) + ' sends nothing')
    }
    await tab.type(inputOf(tab, 1), Q.copy.instruction)
    assert.ok(!truthy(control(tab, 1, Q.action.confirmReopen)[0]?.props.disabled), 'confirm enabled with an instruction')
    await tab.keyBubbling(inputOf(tab, 1), Q.key.enter)
    assert.deepEqual(calls.map((b) => [b.method, b.json()]), [[Q.route.post, { taskId: id(1), expectedVersion: 4, instruction: Q.copy.instruction }]], 'Enter confirms once')
    await tab.deliver(board([{ ...t1, status: 'todo', version: 5 }]))
    assert.ok(statusHas(tab, Q.copy.reopened), 'outcome line: ' + show([tab.lines(Q.role.status), alerts(tab)]))
  })
  // R3-P3 (the independent review, 2026-12-06): the host's bound is 500 code points (C §3.1), so the field must take any
  // valid instruction intact, whatever its UTF-16 length. Past the bound the client counts in the host's unit: it sends
  // nothing, or exactly the first 500 symbols, never a shorter cut; a line break never reaches the host. BVA 499 / 500 /
  // 501 astral symbols; EP: line breaks. `allowed`: the request lists that may be sent.
  const symbols = (n) => R3.astral.repeat(n)
  const twoLines = ['fbtest first line', 'fbtest second line']
  const RESTRICTED = [
    ['499 astral symbols', symbols(R3.instructionMax - 1), [[symbols(R3.instructionMax - 1)]]],
    ['500 astral symbols', symbols(R3.instructionMax), [[symbols(R3.instructionMax)]]],
    ['501 astral symbols', symbols(R3.instructionMax + 1), [[], [symbols(R3.instructionMax)]]],
    ['a line break', twoLines.join('\n'), [[], [twoLines.join('')]]],
  ]
  for (const [label, text, allowed] of RESTRICTED) {
    caseTest('R3-P3', label, 'pasting ' + label + ' into the Reopen line, then Confirm (when enabled): the instructions sent are one of ' + allowed.map((a) => '[' + a.map((s) => [...s].length + ' code points').join() + ']').join(' or '), async (c) => {
      const t1 = P(1, 'done')
      const tab = await onBoard(c, [t1])
      const calls = route(tab, Q.route.reopen, reopened(t1))
      await openCompleted(tab)
      await tab.press(control(tab, 1, Q.action.reopen)[0], 'reopen')
      await tab.type(inputOf(tab, 1), browserValue(inputOf(tab, 1), text))
      const confirm = control(tab, 1, Q.action.confirmReopen)[0]
      if (!truthy(confirm?.props.disabled)) await tab.press(confirm, 'confirm')
      const sent = calls.map((b) => b.json().instruction)
      const codePointsOf = (list) => list.map((s) => [...s].length)
      assert.ok(allowed.some((a) => show(a) === show(sent)), 'sent instructions of ' + show(codePointsOf(sent)) + ' code points; allowed ' + show(allowed.map(codePointsOf)))
    })
  }

  // ================================================================ Approve (UC, ST)
  caseTest('TBA-V-UC-01', 'one click', 'one click on Approve (bubbling through its card) POSTs exactly one {taskId, expectedVersion: task.version}, with no confirmation, note field or quote; the button is disabled while in flight; the answer shows "' + AP.approved.en('<title>') + '" (role status, .' + AP.notice + '), no alert, focus stays off the board\'s h2; the next board shows the task in Done without Approve', async (c) => {
    const t1 = P(1, 'awaiting_review', { version: 7 })
    const tab = await onBoard(c, [t1, P(2, 'in_progress')])
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const calls = route(tab, AP.route, () => gate.then(closed(t1, 'done')))
    const fields = () => tab.all().filter((n) => ['input', 'textarea'].includes(n.tag)).length
    const before = fields()
    await clickBubbling(tab, control(tab, 1, AP.action)[0])
    assert.deepEqual(calls.map((x) => [x.method, x.json()]), [[Q.route.post, { taskId: id(1), expectedVersion: 7 }]], 'one POST')
    // The scripted page calls onClick even on a disabled button, which a browser never does, so no second press.
    assert.ok(truthy(control(tab, 1, AP.action)[0]?.props.disabled), 'disabled while in flight')
    assert.deepEqual([tab.byAttr(H.confirm).length, fields() - before, tab.quotes.calls.length], [0, 0, 0], 'no confirmation, no note field, no quote')
    release()
    await tab.settle()
    assert.deepEqual([notices(tab), alerts(tab)], [[AP.approved.en(FIXTURE.title(1))], []], 'the success line, no alert')
    const h2 = tab.world.dom.hosted().find((e) => e.localName === HOOK.heading)
    assert.equal(h2?.focused, false, 'the board\'s h2 (a ref\'d element) does not take focus')
    await tab.deliver(board([{ ...t1, status: 'done', version: 8 }, P(2, 'in_progress')]))
    await openCompleted(tab)
    assert.deepEqual([rowOf(tab, 1)?.props[H.status], control(tab, 1, AP.action).length], ['done', 0], 'done, no Approve')
  })
  caseTest('TBA-V-EP-03', 'zh', 'with DSH in Chinese the button reads "' + AP.label.zh + '" and the success line "' + AP.approved.zh('<title>') + '"', async (c) => {
    const t1 = P(1, 'awaiting_review')
    const tab = await onBoard(c, [t1], { lang: 'zh' })
    await assertControls(tab, 1, FIXTURE.title(1), [AP.action, Q.action.drop], 'zh')
    route(tab, AP.route, closed(t1, 'done'))
    await perform(tab, AP.action)
    assert.deepEqual(notices(tab), [AP.approved.zh(FIXTURE.title(1))])
  })
  // C §4 Approve (the lead, 2026-11-30): when the answer lists a session with outcome failed, the line (role alert) says
  // so, naming only the failed sessions by short id in answer order, never with Drop's wording; otherwise the plain line.
  const UNSTOPPED = [
    ['failed among all four outcomes', [O.failed, O.released, O.stopped, O.detached, O.failed], 'en'],
    ['one failed, zh', [O.failed], 'zh'],
    ['none failed', [O.released, O.stopped, O.detached], 'en'],
  ]
  for (const [label, outcomes, lang] of UNSTOPPED) {
    caseTest('TBA-V-ST-05', label, 'an approve answer whose sessions have outcomes ' + show(outcomes) + ': ' + (outcomes.includes(O.failed) ? 'the alert line "' + AP.approvedUnstopped[lang]('<title>', ['<ids>']) + '" with the failed sessions\' S-<6> ids only, in order, never "' + Q.copy.dropped + '"' : 'the plain success line, no alert'), async (c) => {
      const t1 = P(1, 'awaiting_review', { sessions: withSessions(outcomes) })
      const tab = await onBoard(c, [t1], { lang })
      route(tab, AP.route, closed(t1, 'done', outcomes))
      await perform(tab, AP.action)
      const ids = t1.sessions.filter((_, i) => outcomes[i] === O.failed).map((s) => Q.copy.shortId(s.sessionId))
      if (!ids.length) { assert.deepEqual([notices(tab), alerts(tab)], [[AP.approved[lang](FIXTURE.title(1))], []]); return }
      assert.ok(alerts(tab).includes(norm(AP.approvedUnstopped[lang](FIXTURE.title(1), ids))), 'the outcome line: ' + show([alerts(tab), notices(tab)]))
      assert.ok(![...alerts(tab), ...tab.lines(Q.role.status)].some((l) => l.includes(Q.copy.dropped)), 'not Drop\'s wording')
    })
  }

  // ================================================================ refusals (EP over the actions and codes)
  const HINT = 'fbtest hint: check the task on the board.'
  /** Test data: a session id with a leading kind word, shown as S-428cd4. */
  const REVIEWED = 'session-428cd497-fbtest-view'
  const busy = (code, state) => ({ status: 409, json: { ok: false, code, sessionId: REVIEWED, targetId: FIXTURE.targetId, ...(state ? { state } : {}) } })
  const refusedBy = (code, more = {}) => ({ status: 409, json: { ok: false, code, taskId: id(1), allowed: [], hint: HINT, ...more } })
  /** [label, action, answer ('reject': no answer), the alert line (null: any non-empty line), success text never shown] */
  const REFUSALS = [
    ['approve, stale task', AP.action, { status: 409, json: { ok: false, code: 'stale', field: 'expectedVersion' } }, Q.copy.stale],
    ['approve, task left review', AP.action, { status: 409, json: { ok: false, code: 'REVIEW_STATUS_CHANGED', status: 'todo' } }, REVIEW_COPY.statusChanged(Q.label.todo)],
    ['approve, newer review', AP.action, { status: 409, json: { ok: false, code: 'REVIEW_REPLACED' } }, REVIEW_COPY.replaced],
    ['approve, session running', AP.action, busy('REVIEW_SESSION_BUSY', 'running'), REVIEW_COPY.running(Q.copy.shortId(REVIEWED))],
    ['approve, session waiting', AP.action, busy('REVIEW_SESSION_BUSY', 'waiting'), REVIEW_COPY.waiting(Q.copy.shortId(REVIEWED))],
    ['approve, session unreachable', AP.action, busy('REVIEW_UNAVAILABLE'), REVIEW_COPY.unavailable(Q.copy.shortId(REVIEWED))],
    ['approve, not allowed', AP.action, refusedBy('STATUS_TRANSITION_NOT_ALLOWED', { from: 'in_progress', to: 'done' }), AP.refused('STATUS_TRANSITION_NOT_ALLOWED', HINT)],
    ['approve, sessions waiting', AP.action, refusedBy('SESSIONS_WAITING_FOR_OWNER', { from: 'awaiting_review', to: 'done', sessions: [] }), AP.refused('SESSIONS_WAITING_FOR_OWNER', HINT)],
    ['approve, network', AP.action, 'reject', AP.network],
    ['drop, stale', Q.action.drop, { status: 409, json: { ok: false, code: 'stale' } }, Q.copy.stale],
    ['drop, unavailable', Q.action.drop, R3.unavailable, null],
    ['reopen, bad instruction', Q.action.reopen, { status: 400, json: { ok: false, code: 'invalid-input', field: 'instruction' } }, null],
  ]
  const SUCCESS = Object.freeze({ [AP.action]: AP.approved.en(FIXTURE.title(1)), [Q.action.drop]: Q.copy.dropped, [Q.action.reopen]: Q.copy.reopened })
  for (const [label, action, answer, line] of REFUSALS) {
    caseTest('TBQ-EP-13', label, 'a refused ' + label + ': the error line (role alert) reads ' + (line ? '"' + line + '"' : 'something') + '; no success line, no quote', async (c) => {
      const tab = await onBoard(c, [P(1, action === Q.action.reopen ? 'done' : action === AP.action ? 'awaiting_review' : 'todo'), P(2, 'todo')])
      route(tab, action === AP.action ? AP.route : Q.route[action], () => answer)
      await perform(tab, action)
      assert.ok(line ? alerts(tab).includes(norm(line)) : alerts(tab).length > 0, 'the error line: ' + show(alerts(tab)))
      assert.ok(![...notices(tab), ...tab.lines(Q.role.status)].some((l) => l.includes(SUCCESS[action])), 'no success line')
      assert.deepEqual(tab.quotes.calls, [], 'no quote')
    })
  }

  // ================================================================ rendered (BVA over the tab width)
  /** Page-side probes (plain source): Approve's and Drop's boxes in a row; the Reopen glyph's box and mirroring; a box. */
  const boxes = (arg) => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
    const row = document.querySelector('[data-fishball-task="' + arg.task + '"]')
    const a = row?.querySelector('[data-fishball-action="' + arg.approve + '"]')
    const d = row?.querySelector('[data-fishball-action="' + arg.drop + '"]')
    if (!a || !d) return null
    const owners = a.closest('.' + arg.owners)
    return { a: box(a), d: box(d), same: owners !== null && owners === d.closest('.' + arg.owners) }
  }
  const glyphProbe = (arg) => {
    const b = document.querySelector('[data-fishball-task="' + arg.task + '"] [data-fishball-action="' + arg.action + '"]')
    const svg = b?.querySelector(arg.svg)
    if (!svg) return null
    let sign = 1
    for (let el = svg; el && el !== b.parentElement; el = el.parentElement) {
      const s = getComputedStyle(el)
      if (s.transform && s.transform !== 'none') sign *= Math.sign(new DOMMatrixReadOnly(s.transform).a)
      if (s.scale && s.scale !== 'none') sign *= Math.sign(parseFloat(s.scale))
    }
    const r = svg.getBoundingClientRect()
    return { width: r.width, height: r.height, mirrored: sign < 0 }
  }
  const boxProbe = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }
  const light = (tab, width, probe, arg) => inChromium(tab, { theme: THEME.light, width }, (page) => page.evaluate(probe, arg))
  for (const width of BOUND.widths) {
    tr('TBA-V-BVA-01', width + ' px', 'at a ' + width + ' px tab (rendered, light) Approve is drawn on the line of Drop, its right edge at or left of Drop\'s left edge, both inside one .' + AP.owners + ', each with a size', async (c) => {
      // The design's example (board.html; test data): two awaiting-review cards and one in progress.
      const tab = await onBoard(c, [
        P(1, 'awaiting_review', { title: 'Release notes', version: 3 }), P(2, 'awaiting_review', { title: 'Quick-start guide' }),
        P(3, 'in_progress', { title: 'Check documentation links', sessions: [session(FIXTURE.sessionId(3), { state: 'running' })] }),
      ])
      const shot = width === BOUND.tabPx ? evidence(HARNESS.evidence.approve) : null
      const drawn = await inChromium(tab, { theme: THEME.light, width }, async (page) => {
        const out = await page.evaluate(boxes, { task: id(1), owners: AP.owners, approve: AP.action, drop: Q.action.drop })
        if (shot) await page.screenshot(shot)
        return out
      })
      assert.ok(drawn?.same, 'Approve and Drop drawn on card 1 in one .' + AP.owners + ': ' + show(drawn))
      const { a, d } = drawn
      assert.ok(a.width > 0 && a.height > 0 && d.width > 0 && d.height > 0, 'sizes: ' + show(drawn))
      assert.ok(a.right <= d.left + BOUND.samePx && a.top < d.bottom && d.top < a.bottom, 'Approve left of Drop on one line: ' + show(drawn))
    })
    for (const [label, status, opener] of [['drop', 'blocked', Q.action.drop], ['reopen', 'done', Q.action.reopen]]) {
      tr('TBQ-BVA-04', label + ' ' + width + ' px', 'at a ' + width + ' px tab the cancel button of the inline ' + label + ' confirmation has the ' + label + ' button\'s box (±' + BOUND.samePx + ' px)', async (c) => {
        const tab = await onBoard(c, [P(1, status)])
        await openCompleted(tab)
        const sel = (action) => '[' + HOOK.action + '="' + action + '"]'
        const at = await light(tab, width, boxProbe, sel(opener))
        await tab.press(control(tab, 1, opener)[0], label)
        const cancel = await light(tab, width, boxProbe, sel(Q.action.cancel))
        assert.ok(at && cancel, 'drawn: ' + show([at, cancel]))
        assert.deepEqual(['left', 'top', 'width', 'height'].filter((k) => Math.abs(at[k] - cancel[k]) > BOUND.samePx), [], label + ' ' + show(at) + ' cancel ' + show(cancel))
      })
    }
  }
  tr('TBRI-BVA-01', BOUND.tabPx + ' px', 'rendered (light, ' + BOUND.tabPx + ' px): the done row\'s Reopen glyph is ' + GLYPH.px + ' × ' + GLYPH.px + ' px (±' + BOUND.samePx + ') and mirrored horizontally', async (c) => {
    const tab = await onBoard(c, [P(1, 'done')])
    await openCompleted(tab)
    const drawn = await light(tab, BOUND.tabPx, glyphProbe, { task: id(1), action: Q.action.reopen, svg: HOOK.svg + '[' + STAND_IN.primitive + '="' + GLYPH.reopen + '"]' })
    assert.ok(drawn, 'the Refresh glyph is drawn in the reopen button')
    assert.ok(Math.abs(drawn.width - GLYPH.px) <= BOUND.samePx && Math.abs(drawn.height - GLYPH.px) <= BOUND.samePx && drawn.mirrored, 'a mirrored ' + GLYPH.px + ' px glyph: ' + show(drawn))
  })
}
