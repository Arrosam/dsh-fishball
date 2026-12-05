/**
 * The owner's Approve on the Task board tab (TBA-V-*; tests/USE-CASES.md "View: the owner's Approve"), from C §4
 * Approve, the approved design docs/proposals/taskboard-approve/ (README.md, board.html; taskboard-approve-design
 * @5227ccf1) and the lead's requirements of 2026-11-30 alone. page.mjs says how the tab is drawn; board-readers.mjs
 * holds the shared readers. Techniques: EP (statuses and row kinds that show Approve; the refusal kinds), UC (one
 * click, one request, no quote), ST (idle → in flight (disabled) → success / failure lines), BVA (rendered order at
 * 360 / 320 px).
 * Test readings: "immediately left of Drop within the same container" = the children of one span.fb-tb-owners that
 * hold Approve and Drop are adjacent, Approve first, and, rendered, Approve's right edge is at or left of Drop's left
 * edge on the same line; "focus moves to the board's h2" = the page DOM element of the board's h2 (hostRefs) has had
 * focus() called; "touches the composer" = any inputActions call.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { matchesSelector } from 'fishball-test-helpers/fake-dom'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { AP, BOUND, FIXTURE, HARNESS, HOOK, Q, REVIEW_COPY, STALE_COPY, THEME } from './constants.mjs'
import { board, inChromium, session, task } from './page.mjs'
import { actionIn, completedCount, inputOf, norm, onBoard, openCompleted, quoteOf, rowOf, tr } from './board-readers.mjs'

const show = (v) => JSON.stringify(v)
const id = FIXTURE.id
const P = (n, status, more = {}) => task(n, { status, ...more })
const approveOf = (tab, n) => actionIn(rowOf(tab, n), AP.action)
const dropOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.drop)
const hasClass = (node, name) => String(node?.props?.className ?? '').split(/\s+/).includes(name)
const disabled = (node) => node?.props?.disabled === true || node?.props?.disabled === 'true'
/** The route's recorded calls; `answer(call)` answers each (a value or a promise of one). */
const approveRoute = (tab, answer) => { const calls = []; tab.answer(AP.route, (call) => { calls.push(call); return answer(call) }); return calls }
/**
 * AP, C §3.1: a 200 answer {ok, revision, task, sessions} for `t` approved (done at version + 1, no session left);
 * `outcomes` gives each of t's sessions its close outcome, in t's order (none: sessions []).
 */
const approvedAnswer = (t, outcomes = []) => () => ({ status: HARNESS.ok, json: { ok: true, revision: 2, task: { ...t, status: 'done', version: t.version + 1, sessions: [], wake: { state: 'done', reason: 'done' } }, sessions: outcomes.map((outcome, i) => ({ bindingId: 'b-' + t.sessions[i].sessionId, sessionId: t.sessions[i].sessionId, targetId: FIXTURE.targetId, outcome })) } })
const approves = (tab) => tab.fetches().filter((f) => f.path === AP.route)
/** The board line (role status, .fb-tb-notice) texts. */
const notices = (tab) => findAll(tab.tree(), (n) => n.props?.role === Q.role.status && hasClass(n, AP.notice)).map((n) => norm(textOf(n)))
const alerts = (tab) => tab.lines(Q.role.alert).map(norm)
/** The page DOM element of the board's h2, when the tab gave it a ref. */
const headingElement = (tab) => tab.world.dom.hosted().find((e) => e.localName === HOOK.heading)

/**
 * A click on `node` bubbling through its ancestors' onClick as in the DOM: target = the node, as an element with
 * getAttribute / matches / closest over the drawn tree, so a card's own click guard sees a click that came from
 * inside a button. `extra` adds event members (TIP: a click's detail, clientX, clientY); `rect` (TIP, test data) is what
 * every element's getBoundingClientRect answers (the activated control's box for a keyboard activation).
 */
export async function clickBubbling(tab, node, extra = {}, rect = { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }) {
  const parents = new Map(tab.walk().map(({ node: n, parent }) => [n, parent]))
  const attr = (n, k) => { const v = n.props?.[k === 'class' ? 'className' : k]; return v === undefined || v === false || v === null ? null : String(v) }
  const asElement = (n) => ({
    localName: n.tag, tagName: String(n.tag).toUpperCase(),
    getAttribute: (k) => attr(n, k), hasAttribute: (k) => attr(n, k) !== null,
    classList: { contains: (c) => hasClass(n, c) },
    matches: (sel) => matchesSelector(asElement(n), sel),
    closest(sel) { for (let at = n; at; at = parents.get(at)) if (typeof at !== 'string' && matchesSelector(asElement(at), sel)) return asElement(at); return null },
    getBoundingClientRect: () => ({ ...rect }),
  })
  let stopped = false
  const target = asElement(node)
  for (let at = node; at && !stopped; at = parents.get(at)) {
    at.props?.onClick?.({ button: 0, ...extra, target, currentTarget: asElement(at), nativeEvent: { target, ...extra }, preventDefault() {}, stopPropagation() { stopped = true } })
  }
  await tab.settle()
}

/** AP: the Approve button of an awaiting_review card: one native button, label, aria-label, DSH Button variant outline. */
function assertApproveButton(tab, n, title, lang = 'en') {
  const [b, more] = approveOf(tab, n)
  assert.ok(b && !more, 'one Approve on ' + n + ': ' + approveOf(tab, n).length)
  assert.equal(b.tag, HOOK.button, 'a native <button>')
  assert.equal(norm(textOf(b)), AP.label[lang], 'its visible label')
  if (lang === 'en') assert.equal(b.props[HOOK.ariaLabel], AP.aria(title), 'aria-label')
  assert.equal(b.props[STAND_IN.variant], AP.variant, 'DSH Button variant')
  assert.ok(!contains(quoteOf(tab, n), b), 'outside the title\'s quote button')
}
/** AP: the children of one span.fb-tb-owners that hold Approve and Drop are adjacent, Approve first. */
function assertBesideDrop(tab, n) {
  const [a] = approveOf(tab, n)
  const [d] = dropOf(tab, n)
  assert.ok(a && d, 'Approve and Drop on ' + n)
  const parents = new Map(tab.walk().map(({ node, parent }) => [node, parent]))
  let owners = parents.get(a)
  while (owners && !hasClass(owners, AP.owners)) owners = parents.get(owners)
  assert.ok(owners && owners.tag === 'span', 'Approve sits in a span.' + AP.owners + ': ' + show(owners?.tag))
  assert.ok(contains(owners, d), 'Drop sits in the same span.' + AP.owners)
  const kids = (owners.children ?? []).filter((x) => typeof x !== 'string')
  const branch = (x) => kids.findIndex((k) => k === x || contains(k, x))
  assert.equal(branch(d), branch(a) + 1, 'Approve immediately left of Drop: ' + show([branch(a), branch(d)]))
}

export function registerApproveCases() {
  // ================================================================ where Approve appears (EP)
  caseTest('TBA-V-EP-01', 'statuses', 'only full awaiting_review cards show one Approve; todo / in_progress / blocked / blocked waiting-for-owner cards and the condensed done / dropped rows show none', async (c) => {
    const W = Q.copy.waitingForOwner
    const tab = await onBoard(c, [
      P(1, 'todo'), P(2, 'in_progress'), P(3, 'blocked'), P(4, 'awaiting_review'),
      P(5, 'blocked', { sessions: [session(FIXTURE.sessionId(5), { state: W.session })], wake: { state: W.state, reason: W.state } }),
      P(6, 'done'), P(7, 'dropped'), P(8, 'done'), P(9, 'awaiting_review'),
    ])
    await openCompleted(tab)
    for (const n of [4, 9]) assertApproveButton(tab, n, FIXTURE.title(n))
    for (const n of [1, 2, 3, 5, 6, 7, 8]) assert.deepEqual(approveOf(tab, n), [], 'no Approve on ' + n + ' (' + rowOf(tab, n)?.props[Q.hook.status] + ')')
    assert.equal(tab.action(AP.action).length, 2, 'two Approve buttons on the whole board')
  })
  caseTest('TBA-V-EP-02', 'beside Drop', 'on an awaiting_review card (with or without a session) Approve and Drop are adjacent in one span.' + AP.owners + ', Approve first', async (c) => {
    const tab = await onBoard(c, [P(1, 'awaiting_review'), P(2, 'awaiting_review', { sessions: [session(FIXTURE.sessionId(2))] })])
    for (const n of [1, 2]) assertBesideDrop(tab, n)
  })
  caseTest('TBA-V-EP-03', 'zh', 'with DSH in Chinese the button reads "' + AP.label.zh + '"', async (c) => {
    const tab = await onBoard(c, [P(1, 'awaiting_review')], { lang: 'zh' })
    assertApproveButton(tab, 1, FIXTURE.title(1), 'zh')
  })
  caseTest('TBA-V-EP-04', 'no bulk, no undo', 'no "Approve all" and no Undo control anywhere on the board, with two awaiting_review cards, before and after an approve', async (c) => {
    const t1 = P(1, 'awaiting_review', { version: 3 })
    const tab = await onBoard(c, [t1, P(2, 'awaiting_review')])
    approveRoute(tab, approvedAnswer(t1))
    const offending = () => tab.buttons().map((b) => norm(textOf(b)) + ' ' + String(b.props[HOOK.ariaLabel] ?? '')).filter((t) => AP.forbidden.test(t))
    assert.deepEqual(offending(), [], 'before')
    await tab.press(approveOf(tab, 1)[0], 'approve')
    assert.deepEqual(offending(), [], 'after')
  })

  // ================================================================ one click (UC)
  caseTest('TBA-V-UC-01', 'one click', 'one click POSTs exactly one {taskId, expectedVersion: task.version} to the approve route, with no confirmation and no note field; insertQuote is never called', async (c) => {
    const t1 = P(1, 'awaiting_review', { version: 7 })
    const tab = await onBoard(c, [t1, P(2, 'in_progress')])
    const calls = approveRoute(tab, approvedAnswer(t1))
    const fields = () => tab.all().filter((n) => ['input', 'textarea'].includes(n.tag)).length
    const before = fields()
    await tab.press(approveOf(tab, 1)[0], 'approve')
    assert.deepEqual(calls.map((x) => [x.method, x.json()]), [[Q.route.post, { taskId: id(1), expectedVersion: 7 }]], 'one POST: ' + show(tab.fetches().map((f) => f.method + ' ' + f.path)))
    assert.equal(tab.byAttr(Q.hook.confirm).length, 0, 'no confirmation')
    assert.equal(fields(), before, 'no note field')
    assert.deepEqual(tab.quotes.calls, [], 'no quote, the composer untouched')
  })
  caseTest('TBA-V-UC-02', 'card click guard', 'a click on Approve bubbling through its card (target the Approve button) adds no quote and sends one approve request', async (c) => {
    const t1 = P(1, 'awaiting_review', { version: 2 })
    const tab = await onBoard(c, [t1])
    const calls = approveRoute(tab, approvedAnswer(t1))
    await clickBubbling(tab, approveOf(tab, 1)[0])
    assert.deepEqual(tab.quotes.calls, [], 'no quote: ' + show(tab.quotes.calls))
    assert.equal(calls.length, 1, 'one approve request')
  })

  // ================================================================ in flight, success, failure (ST)
  caseTest('TBA-V-ST-01', 'busy', 'while the approve request is in flight the Approve button is disabled (a browser delivers no click to it), one request sent; after the answer the success line shows', async (c) => {
    const t1 = P(1, 'awaiting_review')
    const tab = await onBoard(c, [t1, P(2, 'awaiting_review')])
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const calls = approveRoute(tab, () => gate.then(approvedAnswer(t1)))
    await tab.press(approveOf(tab, 1)[0], 'approve')
    assert.ok(disabled(approveOf(tab, 1)[0]), 'disabled while in flight: ' + show(approveOf(tab, 1)[0]?.props.disabled))
    // The scripted page calls onClick even on a disabled button, which a browser never does, so no second press.
    assert.equal(calls.length, 1, 'one request in flight')
    release()
    await tab.settle()
    assert.deepEqual(notices(tab), [AP.approved.en(FIXTURE.title(1))], 'the success line after the answer')
  })
  for (const lang of ['en', 'zh']) {
    caseTest('TBA-V-ST-02', 'success ' + lang, 'a 200 answer: the board line (role status, .' + AP.notice + ') reads "' + AP.approved[lang]('<title>') + '", no alert, focus does not jump to the board\'s h2; (en) the new board shows the task in Done without Approve', async (c) => {
      const t1 = P(1, 'awaiting_review', { version: 4 })
      const tab = await onBoard(c, [t1, P(2, 'in_progress')], { lang, hostRefs: true })
      approveRoute(tab, approvedAnswer(t1))
      await tab.press(approveOf(tab, 1)[0], 'approve')
      assert.deepEqual(notices(tab), [AP.approved[lang](FIXTURE.title(1))], 'the success line: ' + show(tab.lines(Q.role.status)))
      assert.deepEqual(alerts(tab), [], 'no error line')
      const h2 = headingElement(tab)
      assert.ok(h2, 'the board\'s h2 has a page element (a ref) to take focus')
      assert.equal(h2.focused, false, 'success does not jump focus to the heading')
      await tab.deliver(board([{ ...t1, status: 'done', version: 5 }, P(2, 'in_progress')]))
      assert.ok(completedCount(tab) >= 1, 'in Completed')
      await openCompleted(tab)
      assert.equal(rowOf(tab, 1)?.props[Q.hook.status], 'done')
      assert.deepEqual(approveOf(tab, 1), [], 'no Approve on the done row')
    })
  }
  const HINT = 'fbtest hint: check the task on the board.'
  /** Test data: a session id with a leading kind word, shown as S-428cd4. */
  const REVIEWED_SESSION = 'session-428cd497-fbtest-view'
  for (const [label, answer, line] of [
    ['stale task', { status: 409, json: { ok: false, code: 'stale', field: 'expectedVersion' } }, STALE_COPY.task],
    ['task left review', { status: 409, json: { ok: false, code: 'REVIEW_STATUS_CHANGED', status: 'todo' } }, REVIEW_COPY.statusChanged(Q.label.todo)],
    ['newer review', { status: 409, json: { ok: false, code: 'REVIEW_REPLACED' } }, REVIEW_COPY.replaced],
    ['session running', { status: 409, json: { ok: false, code: 'REVIEW_SESSION_BUSY', sessionId: REVIEWED_SESSION, targetId: FIXTURE.targetId, state: 'running' } }, REVIEW_COPY.running(Q.copy.shortId(REVIEWED_SESSION))],
    ['session waiting', { status: 409, json: { ok: false, code: 'REVIEW_SESSION_BUSY', sessionId: REVIEWED_SESSION, targetId: FIXTURE.targetId, state: 'waiting' } }, REVIEW_COPY.waiting(Q.copy.shortId(REVIEWED_SESSION))],
    ['session unreachable', { status: 409, json: { ok: false, code: 'REVIEW_UNAVAILABLE', sessionId: REVIEWED_SESSION, targetId: FIXTURE.targetId } }, REVIEW_COPY.unavailable(Q.copy.shortId(REVIEWED_SESSION))],
    ['not allowed', { status: 409, json: { ok: false, code: 'STATUS_TRANSITION_NOT_ALLOWED', taskId: id(1), from: 'in_progress', to: 'done', allowed: [], hint: HINT } }, AP.refused('STATUS_TRANSITION_NOT_ALLOWED', HINT)],
    ['sessions waiting', { status: 409, json: { ok: false, code: 'SESSIONS_WAITING_FOR_OWNER', taskId: id(1), from: 'awaiting_review', to: 'done', allowed: [], hint: HINT, sessions: [] } }, AP.refused('SESSIONS_WAITING_FOR_OWNER', HINT)],
    ['network', 'reject', AP.network],
  ]) {
    caseTest('TBA-V-ST-03', label, 'an approve that fails (' + label + '): the error line (role alert) reads "' + line + '"; no success line; no quote', async (c) => {
      const tab = await onBoard(c, [P(1, 'awaiting_review'), P(2, 'todo')])
      approveRoute(tab, () => answer)
      await tab.press(approveOf(tab, 1)[0], 'approve')
      assert.ok(alerts(tab).includes(norm(line)), 'the error line: ' + show(alerts(tab)))
      assert.deepEqual(notices(tab).filter((l) => l.startsWith(AP.approved.en(''))), [], 'no success line')
      assert.deepEqual(tab.quotes.calls, [], 'no quote')
    })
  }

  // ================================================================ Drop and Reopen unchanged (ST)
  caseTest('TBA-V-ST-04', 'Drop beside Approve', 'on an awaiting_review card Drop still opens its confirmation and Confirm POSTs one drop {taskId, expectedVersion}; no approve request, no quote', async (c) => {
    const t1 = P(1, 'awaiting_review', { version: 6 })
    const tab = await onBoard(c, [t1])
    const drops = []
    tab.answer(Q.route.drop, (call) => { drops.push(call); return { status: HARNESS.ok, json: { ok: true, revision: 7, task: { ...t1, status: 'dropped', version: 7 }, sessions: [] } } })
    await tab.press(dropOf(tab, 1)[0], 'drop')
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], 'confirm')
    assert.deepEqual(drops.map((x) => x.json()), [{ taskId: id(1), expectedVersion: 6 }])
    assert.deepEqual([approves(tab).length, tab.quotes.calls.length], [0, 0])
    assert.ok(tab.lines(Q.role.status).some((l) => l.includes('Task dropped')), show(tab.lines(Q.role.status)))
  })
  // B (the user, 2026-11-30): the instruction is required (confirm disabled while blank), so the row types one first.
  caseTest('TBA-V-ST-04', 'Reopen after Approve', 'after an approve the done row in Done offers Reopen; Reopen, an instruction typed, Confirm POSTs one reopen {taskId, expectedVersion, instruction}', async (c) => {
    const t1 = P(1, 'awaiting_review', { version: 2 })
    const tab = await onBoard(c, [t1])
    approveRoute(tab, approvedAnswer(t1))
    await tab.press(approveOf(tab, 1)[0], 'approve')
    const done = { ...t1, status: 'done', version: 3 }
    await tab.deliver(board([done]))
    const reopens = []
    tab.answer(Q.route.reopen, (call) => { reopens.push(call); return { status: HARNESS.ok, json: { ok: true, revision: 4, task: { ...done, status: 'todo', version: 4 } } } })
    await openCompleted(tab)
    await tab.press(actionIn(rowOf(tab, 1), Q.action.reopen)[0], 'reopen')
    await tab.type(inputOf(tab, 1), Q.copy.instruction)
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmReopen)[0], 'confirm')
    assert.equal(reopens.length, 1)
    assert.deepEqual(reopens[0].json(), { taskId: id(1), expectedVersion: 3, instruction: Q.copy.instruction })
  })

  // ================================================================ sessions that could not be stopped (EP over the outcomes, DT)
  // C §4 Approve (the lead, 2026-11-30): when the answer lists a session with outcome failed, the outcome line (role
  // alert) says so for the approval, naming only the failed sessions by short id in the answer's order; Drop's own
  // wording ("Task dropped. …") is not used. Without a failed entry (released / stopped / detached) it is the plain
  // success line.
  const O = AP.outcome
  const unstoppedRows = [
    ['one failed, en', [O.failed], 'en'],
    ['one failed, zh', [O.failed], 'zh'],
    ['failed among all four outcomes', [O.failed, O.released, O.stopped, O.detached, O.failed], 'en'],
  ]
  for (const [label, outcomes, lang] of unstoppedRows) {
    caseTest('TBA-V-ST-05', label, 'an approve answer whose sessions have outcomes ' + show(outcomes) + ': the alert line reads "' + AP.approvedUnstopped[lang]('<title>', ['<ids>']) + '" with the failed sessions\' S-<6> ids only, in order; never "' + AP.droppedPrefix + '"', async (c) => {
      const t1 = P(1, 'awaiting_review', { sessions: outcomes.map((_, i) => session(FIXTURE.sessionId(i + 1))) })
      const tab = await onBoard(c, [t1], { lang })
      approveRoute(tab, approvedAnswer(t1, outcomes))
      await tab.press(approveOf(tab, 1)[0], 'approve')
      const ids = t1.sessions.filter((_, i) => outcomes[i] === O.failed).map((s) => Q.copy.shortId(s.sessionId))
      assert.ok(alerts(tab).includes(norm(AP.approvedUnstopped[lang](FIXTURE.title(1), ids))), 'the outcome line: ' + show([alerts(tab), notices(tab)]))
      assert.ok(![...alerts(tab), ...tab.lines(Q.role.status)].some((l) => l.includes(AP.droppedPrefix)), 'not Drop\'s wording')
    })
  }
  caseTest('TBA-V-ST-05', 'no failed outcome', 'an approve answer with sessions released / stopped / detached (none failed): the plain success line "' + AP.approved.en('<title>') + '", no alert line', async (c) => {
    const outcomes = [O.released, O.stopped, O.detached]
    const t1 = P(1, 'awaiting_review', { sessions: outcomes.map((_, i) => session(FIXTURE.sessionId(i + 1))) })
    const tab = await onBoard(c, [t1])
    approveRoute(tab, approvedAnswer(t1, outcomes))
    await tab.press(approveOf(tab, 1)[0], 'approve')
    assert.deepEqual(notices(tab), [AP.approved.en(FIXTURE.title(1))], 'the success line: ' + show(tab.lines(Q.role.status)))
    assert.deepEqual(alerts(tab), [], 'no alert line')
  })

  // ================================================================ rendered (BVA over the tab width)
  /** Page-side probe (plain source): Approve's and Drop's boxes in the task's row, and whether one .owners holds both. */
  const boxes = (arg) => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
    const row = document.querySelector('[data-fishball-task="' + arg.task + '"]')
    const a = row?.querySelector('[data-fishball-action="' + arg.approve + '"]')
    const d = row?.querySelector('[data-fishball-action="' + arg.drop + '"]')
    if (!a || !d) return null
    const owners = a.closest('.' + arg.owners)
    return { a: box(a), d: box(d), same: owners !== null && owners === d.closest('.' + arg.owners) }
  }
  const evidence = (name) => (process.env[HARNESS.evidenceEnv] ? path.join(process.env[HARNESS.evidenceEnv], name) : null)
  /** The design's example (board.html; test data): two awaiting-review cards and one in progress. */
  const MOCK = () => [
    P(1, 'awaiting_review', { title: 'Release notes', version: 3 }),
    P(2, 'awaiting_review', { title: 'Quick-start guide' }),
    P(3, 'in_progress', { title: 'Check documentation links', sessions: [session(FIXTURE.sessionId(3), { state: 'running' })] }),
  ]
  for (const width of BOUND.widths) {
    tr('TBA-V-BVA-01', width + ' px', 'at a ' + width + ' px tab (rendered, light) Approve is drawn on the line of Drop, its right edge at or left of Drop\'s left edge, both inside one .' + AP.owners + ', each with a size; at 360 px with FBTEST_EVIDENCE_DIR set the before / after PNGs are written', async (c) => {
      const tasks = MOCK()
      const tab = await onBoard(c, tasks)
      const shoot = width === BOUND.tabPx ? evidence(AP.evidence.before) : null
      const drawn = await inChromium(tab, { theme: THEME.light, width }, async (page) => {
        const out = await page.evaluate(boxes, { task: id(1), owners: AP.owners, approve: AP.action, drop: Q.action.drop })
        if (shoot) await page.screenshot(shoot)
        return out
      })
      assert.ok(drawn, 'Approve and Drop drawn on card 1')
      const { a, d, same } = drawn
      assert.ok(same, 'one .' + AP.owners + ' holds both')
      assert.ok(a.width > 0 && a.height > 0 && d.width > 0 && d.height > 0, 'sizes: ' + show(drawn))
      assert.ok(a.right <= d.left + BOUND.samePx, 'Approve left of Drop: ' + show(drawn))
      assert.ok(a.top < d.bottom && d.top < a.bottom, 'on one line: ' + show(drawn))
      if (!shoot) return
      // Evidence only (no oracle): the board after approving the first card, Completed expanded.
      approveRoute(tab, approvedAnswer(tasks[0]))
      await tab.press(approveOf(tab, 1)[0], 'approve')
      await tab.deliver(board([{ ...tasks[0], status: 'done', version: 4 }, tasks[1], tasks[2]]))
      await openCompleted(tab)
      await inChromium(tab, { theme: THEME.light, width }, (page) => page.screenshot(evidence(AP.evidence.after)))
    })
  }
}