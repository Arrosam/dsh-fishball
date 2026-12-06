/**
 * The owner's inline Drop and Reopen controls on a card (TBQ-EP-11..15, ST-04..06, DT-03, BVA-04, R3-P3, TBRI-*; the
 * lead's requirements of 2026-11-30 E/F): the confirmations open → cancel → open → confirm, Escape and Enter, the
 * Reopen line's content, the answers' lines, the glyphs and the cancel's box (rendered).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { BOUND, FIXTURE, GLYPH, HOOK, Q, R3, STALE_COPY, THEME } from './constants.mjs'
import { board, inChromium, session, task } from './page.mjs'
import { H, P, actionIn, completedCount, id, inputOf, labelled, norm, onBoard, openCompleted, ownBy, ownText, quoteOf, rowOf, show, tr, truthy, browserValue } from './board-readers.mjs'

export function registerOwnerActionCases() {
  // ================================================================ E: Drop (UI)
  const dropRoute = (tab, answer) => { const bodies = []; tab.answer(Q.route.drop, (call) => { bodies.push(call); return answer(call) }); return bodies }
  const dropOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.drop)
  caseTest('TBQ-EP-11', 'drop buttons', 'each open card has one [data-fishball-action=drop] "Drop task" outside the quote button; closed rows have none', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo'), P(2, 'in_progress'), P(3, 'blocked'), P(4, 'awaiting_review'), P(5, 'done'), P(6, 'dropped')])
    await openCompleted(tab)
    for (const n of [1, 2, 3, 4]) {
      const [b, more] = dropOf(tab, n)
      assert.ok(b && !more && b.tag === HOOK.button, 'one drop button on ' + n)
      assert.ok(labelled(b, Q.copy.dropLabel), 'labelled "' + Q.copy.dropLabel + '": ' + show(b.props[HOOK.ariaLabel]))
      assert.ok(!contains(quoteOf(tab, n), b), 'not inside the quote button')
    }
    for (const n of [5, 6]) assert.deepEqual(dropOf(tab, n), [], 'no drop on closed ' + n)
  })
  caseTest('TBQ-ST-04', 'open → cancel → open → confirm', 'Drop shows [data-fishball-confirm=drop] with confirm-drop and a cancel in the drop button\'s place; Cancel restores it with no request; Drop again → Confirm POSTs {taskId, expectedVersion} once; the answer\'s board shows the card in Completed and "Task dropped" (status)', async (c) => {
    const t1 = P(1, 'blocked', { version: 7 })
    const tab = await onBoard(c, [t1, P(2, 'todo')])
    const bodies = dropRoute(tab, () => ({ status: 200, json: { ok: true, revision: 9, task: { ...t1, status: 'dropped', version: 8 }, sessions: [] } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    const row = () => rowOf(tab, 1)
    assert.equal(ownBy(row(), H.confirm, 'drop').length, 1, 'inline confirmation')
    assert.equal(actionIn(row(), Q.action.confirmDrop).length, 1, 'confirm-drop')
    assert.deepEqual([dropOf(tab, 1).length, actionIn(row(), Q.action.cancel).length], [0, 1], 'cancel replaces drop')
    await tab.press(actionIn(row(), Q.action.cancel)[0], 'cancel')
    assert.deepEqual([dropOf(tab, 1).length, ownBy(row(), H.confirm).length, bodies.length], [1, 0, 0], 'cancelled, no request')
    await tab.press(dropOf(tab, 1)[0], 'drop again')
    await tab.press(actionIn(row(), Q.action.confirmDrop)[0], 'confirm')
    assert.equal(bodies.length, 1, 'one POST')
    assert.deepEqual([bodies[0].method, bodies[0].json()], [Q.route.post, { taskId: id(1), expectedVersion: 7 }])
    await tab.deliver(board([{ ...t1, status: 'dropped', version: 8 }, P(2, 'todo')]))
    assert.ok(completedCount(tab) >= 1 && rowOf(tab, 1)?.props[H.status] !== 'blocked', 'the card moved into Completed')
    assert.ok(tab.lines(Q.role.status).some((l) => l.includes('Task dropped')), 'outcome line: ' + show([tab.lines(Q.role.status), tab.lines(Q.role.alert)]))
  })
  caseTest('TBQ-ST-04', 'Escape', 'Escape pressed in Drop\'s inline confirmation (on its confirm button, bubbling) cancels it: the drop button is back, no request (the lead\'s review, 2026-11-30)', async (c) => {
    const tab = await onBoard(c, [P(1, 'todo')])
    const bodies = dropRoute(tab, () => ({ status: 500, json: { ok: false } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    await tab.keyBubbling(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], Q.key.escape)
    assert.deepEqual([dropOf(tab, 1).length, ownBy(rowOf(tab, 1), H.confirm).length, bodies.length], [1, 0, 0])
  })
  caseTest('TBQ-EP-12', 'failed sessions', 'a drop answer with sessions that could not be stopped: an alert line naming each such session by S-<6>', async (c) => {
    const [a, b, ok] = [FIXTURE.sessionId(1), FIXTURE.sessionId(2), FIXTURE.sessionId(3)]
    const t1 = P(1, 'in_progress', { sessions: [session(a), session(b), session(ok)] })
    const tab = await onBoard(c, [t1])
    dropRoute(tab, () => ({ status: 200, json: { ok: true, revision: 2, task: { ...t1, status: 'dropped', sessions: [] }, sessions: [a, b, ok].map((s, i) => ({ bindingId: 'b-' + s, sessionId: s, targetId: FIXTURE.targetId, outcome: i < 2 ? 'failed' : 'released' })) } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], 'confirm')
    const alert = tab.lines(Q.role.alert).find((l) => l.includes(Q.copy.shortId(a)))
    assert.ok(alert && alert.includes(Q.copy.shortId(b)), 'alert naming both: ' + show(tab.lines(Q.role.alert)))
    assert.ok(!alert.includes(Q.copy.shortId(ok)), 'not the released one')
  })
  for (const [label, status, code] of [['stale', 409, 'stale'], ['not allowed', 409, 'STATUS_TRANSITION_NOT_ALLOWED'], ['unavailable', 503, 'board-unavailable']]) {
    caseTest('TBQ-EP-13', label, 'a drop refused ' + status + ' ' + code + ' shows a non-empty error line (role alert)' + (code === 'stale' ? ' with the stale copy' : ''), async (c) => {
      const tab = await onBoard(c, [P(1, 'todo')])
      dropRoute(tab, () => ({ status, json: { ok: false, code } }))
      await tab.press(dropOf(tab, 1)[0], 'drop')
      await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], 'confirm')
      const alerts = tab.lines(Q.role.alert)
      assert.ok(alerts.length >= 1, 'an error line')
      if (code === 'stale') assert.ok(alerts.map(norm).includes(STALE_COPY.task), show(alerts))
      assert.ok(!tab.lines(Q.role.status).some((l) => l.includes('Task dropped')), 'no success line')
    })
  }

  // ================================================================ R5: Drop while a session waits (UI)
  // The lead (2026-11-30; C §4 card): a task blocked because a session waits says "Waiting for you", beside any
  // running work, and still offers the owner's Drop (Drop is the owner's answer; the wait does not lock it).
  const W = Q.copy.waitingForOwner
  const waitingWake = { state: W.state, reason: W.state }
  for (const [label, others, count] of [['waiting only', [], 0], ['waiting + 1 running', ['running'], 1], ['waiting + idle', ['idle'], 0]]) {
    caseTest('TBQ-DT-03', label, 'a blocked card with wake.state ' + W.state + ' and sessions ' + show([W.session, ...others]) + ': "' + W.text + '"' + (count ? ' and "' + Q.copy.running(count) + '"' : ', no running count') + '; one "' + Q.copy.dropLabel + '" button', async (c) => {
      const sessions = [W.session, ...others].map((state, i) => session(FIXTURE.sessionId(i + 1), { state }))
      const tab = await onBoard(c, [P(1, 'blocked', { sessions, wake: waitingWake })])
      const row = rowOf(tab, 1)
      assert.ok(norm(ownText(row)).includes(W.text), 'shows "' + W.text + '": ' + norm(ownText(row)))
      const running = ownBy(row, H.running)
      if (count === 0) assert.deepEqual(running, [], 'no running count')
      else assert.deepEqual(running.map((n) => norm(textOf(n))), [Q.copy.running(count)], 'the running count beside the wait')
      const [b, more] = dropOf(tab, 1)
      assert.ok(b && !more && b.tag === HOOK.button && labelled(b, Q.copy.dropLabel), 'one drop button: ' + show(dropOf(tab, 1).map((x) => x.props[HOOK.ariaLabel])))
    })
  }
  caseTest('TBQ-ST-06', 'drop while waiting', 'R5/R2: on the "' + W.text + '" card Drop → Confirm POSTs {taskId, expectedVersion} once; the answer (released) shows "Task dropped" and no error line', async (c) => {
    const s = FIXTURE.sessionId(1)
    const t1 = P(1, 'blocked', { version: 5, sessions: [session(s, { state: W.session })], wake: waitingWake })
    const tab = await onBoard(c, [t1])
    const bodies = dropRoute(tab, () => ({ status: 200, json: { ok: true, revision: 6, task: { ...t1, status: 'dropped', version: 6, sessions: [], wake: { state: 'dropped', reason: 'dropped' } }, sessions: [{ bindingId: 'b-' + s, sessionId: s, targetId: FIXTURE.targetId, outcome: 'released' }] } }))
    await tab.press(dropOf(tab, 1)[0], 'drop')
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmDrop)[0], 'confirm')
    assert.deepEqual(bodies.map((b) => [b.method, b.json()]), [[Q.route.post, { taskId: id(1), expectedVersion: 5 }]], 'one POST')
    assert.ok(tab.lines(Q.role.status).some((l) => l.includes('Task dropped')), 'outcome line: ' + show([tab.lines(Q.role.status), tab.lines(Q.role.alert)]))
    assert.deepEqual(tab.lines(Q.role.alert), [], 'no error line')
  })

  // ================================================================ F: Reopen (UI)
  const reopenRoute = (tab, answer) => { const bodies = []; tab.answer(Q.route.reopen, (call) => { bodies.push(call); return answer(call) }); return bodies }
  const reopenOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.reopen)
  const reopened = (t) => () => ({ status: 200, json: { ok: true, revision: 3, task: { ...t, status: 'todo', version: t.version + 1 } } })
  caseTest('TBQ-EP-14', 'reopen buttons', 'each closed row in Completed has one [data-fishball-action=reopen] "Reopen task"; open cards have none', async (c) => {
    const tab = await onBoard(c, [P(1, 'done'), P(2, 'dropped'), P(3, 'todo'), P(4, 'blocked')])
    await openCompleted(tab)
    for (const n of [1, 2]) {
      const [b, more] = reopenOf(tab, n)
      assert.ok(b && !more && b.tag === HOOK.button && labelled(b, Q.copy.reopenLabel), 'reopen on ' + n + ': ' + show(b?.props[HOOK.ariaLabel]))
      assert.ok(!contains(quoteOf(tab, n), b), 'not inside the quote button')
    }
    for (const n of [3, 4]) assert.deepEqual(reopenOf(tab, n), [])
  })
  caseTest('TBQ-ST-05', 'open → cancel → open → confirm', 'Reopen shows the one-line input (a placeholder) and confirm-reopen, a cancel in its place; Cancel closes it with no request; again, type, Confirm POSTs {taskId, expectedVersion, instruction} once; "Task reopened" (status)', async (c) => {
    const t1 = P(1, 'done', { version: 4 })
    const tab = await onBoard(c, [t1])
    const bodies = reopenRoute(tab, reopened(t1))
    await openCompleted(tab)
    await tab.press(reopenOf(tab, 1)[0], 'reopen')
    const input = inputOf(tab, 1)
    assert.ok(input && input.tag === 'input', 'a one-line <input>: ' + show(input?.tag))
    assert.equal(input.props[H.placeholder], Q.copy.reopenPlaceholder, 'the placeholder')
    assert.deepEqual([actionIn(rowOf(tab, 1), Q.action.confirmReopen).length, reopenOf(tab, 1).length, actionIn(rowOf(tab, 1), Q.action.cancel).length], [1, 0, 1])
    await tab.press(actionIn(rowOf(tab, 1), Q.action.cancel)[0], 'cancel')
    assert.deepEqual([inputOf(tab, 1), reopenOf(tab, 1).length, bodies.length], [undefined, 1, 0])
    await tab.press(reopenOf(tab, 1)[0], 'reopen again')
    await tab.type(inputOf(tab, 1), Q.copy.instruction)
    await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmReopen)[0], 'confirm')
    assert.equal(bodies.length, 1)
    assert.deepEqual([bodies[0].method, bodies[0].json()], [Q.route.post, { taskId: id(1), expectedVersion: 4, instruction: Q.copy.instruction }])
    await tab.deliver(board([{ ...t1, status: 'todo', version: 5 }]))
    assert.ok(tab.lines(Q.role.status).some((l) => l.includes('Task reopened')), 'outcome line: ' + show([tab.lines(Q.role.status), tab.lines(Q.role.alert)]))
  })
  // B (the user, 2026-11-30): changed from "Enter in the empty input confirms": the instruction is required, so a
  // blank line disables confirm-reopen and Enter sends nothing; one character enables it and Enter confirms.
  const confirmReopenOf = (tab, n) => actionIn(rowOf(tab, n), Q.action.confirmReopen)[0]
  for (const [label, value] of Q.copy.blank) {
    caseTest('TBQ-ST-05', 'Enter, ' + label, 'with the line ' + label + ' confirm-reopen is disabled and Enter sends no request; typing an instruction enables it and Enter POSTs it once', async (c) => {
      const t1 = P(1, 'dropped')
      const tab = await onBoard(c, [t1])
      const bodies = reopenRoute(tab, reopened(t1))
      await openCompleted(tab)
      await tab.press(reopenOf(tab, 1)[0], 'reopen')
      if (value !== '') await tab.type(inputOf(tab, 1), value)
      assert.ok(truthy(confirmReopenOf(tab, 1)?.props.disabled), 'confirm disabled while blank: ' + show(confirmReopenOf(tab, 1)?.props.disabled))
      await tab.keyBubbling(inputOf(tab, 1), Q.key.enter)
      assert.equal(bodies.length, 0, 'Enter on a blank line sends nothing')
      await tab.type(inputOf(tab, 1), Q.copy.instruction)
      assert.ok(!truthy(confirmReopenOf(tab, 1)?.props.disabled), 'confirm enabled with an instruction')
      await tab.keyBubbling(inputOf(tab, 1), Q.key.enter)
      assert.equal(bodies.length, 1, 'Enter confirms')
      assert.deepEqual(bodies[0].json(), { taskId: id(1), expectedVersion: 1, instruction: Q.copy.instruction })
    })
  }
  // R3-P3 (the independent review, relayed by the lead 2026-12-06): the host's bound is 500 code points (C §3.1), so the
  // field must take any valid instruction intact, whatever its UTF-16 length. Past the bound the client counts in the
  // host's unit: it sends nothing, or exactly the first 500 symbols, never a shorter cut. A line break still never
  // reaches the host (the one-line field drops it, or nothing is sent). BVA 499 / 500 / 501 astral symbols; EP: line
  // breaks. `allowed`: the requests that may be sent (a list of instructions each).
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
      const bodies = reopenRoute(tab, reopened(t1))
      await openCompleted(tab)
      await tab.press(reopenOf(tab, 1)[0], 'reopen')
      await tab.type(inputOf(tab, 1), browserValue(inputOf(tab, 1), text))
      const confirm = confirmReopenOf(tab, 1)
      if (!truthy(confirm?.props.disabled)) await tab.press(confirm, 'confirm')
      const sent = bodies.map((b) => b.json().instruction)
      const codePointsOf = (list) => list.map((s) => [...s].length)
      assert.ok(allowed.some((a) => show(a) === show(sent)), 'sent instructions of ' + show(codePointsOf(sent)) + ' code points; allowed ' + show(allowed.map(codePointsOf)))
    })
  }
  caseTest('TBQ-ST-05', 'Escape', 'Escape in the input closes it without a request; the reopen button is back', async (c) => {
    const tab = await onBoard(c, [P(1, 'done')])
    const bodies = reopenRoute(tab, reopened(P(1, 'done')))
    await openCompleted(tab)
    await tab.press(reopenOf(tab, 1)[0], 'reopen')
    await tab.type(inputOf(tab, 1), 'fbtest never sent')
    await tab.keyBubbling(inputOf(tab, 1), Q.key.escape)
    assert.deepEqual([inputOf(tab, 1), reopenOf(tab, 1).length, bodies.length], [undefined, 1, 0])
  })
  // Updated, ST31: Reopen no longer refuses SESSIONS_STILL_RUNNING (a closed task has no sessions); the 409 row is
  // STATUS_TRANSITION_NOT_ALLOWED (an open task, C §3.1 Reopen).
  for (const [label, status, code] of [['stale', 409, 'stale'], ['not allowed', 409, 'STATUS_TRANSITION_NOT_ALLOWED'], ['bad instruction', 400, 'invalid-input']]) {
    caseTest('TBQ-EP-15', label, 'a reopen refused ' + status + ' ' + code + ' shows a non-empty error line (role alert)', async (c) => {
      const tab = await onBoard(c, [P(1, 'done')])
      reopenRoute(tab, () => ({ status, json: { ok: false, code, ...(status === 400 ? { field: 'instruction' } : {}) } }))
      await openCompleted(tab)
      await tab.press(reopenOf(tab, 1)[0], 'reopen')
      await tab.type(inputOf(tab, 1), Q.copy.instruction)
      await tab.press(actionIn(rowOf(tab, 1), Q.action.confirmReopen)[0], 'confirm')
      const alerts = tab.lines(Q.role.alert)
      assert.ok(alerts.length >= 1, 'an error line: ' + show(alerts))
      if (code === 'stale') assert.ok(alerts.map(norm).includes(STALE_COPY.task), show(alerts))
      assert.ok(!tab.lines(Q.role.status).some((l) => l.includes('Task reopened')), 'no success line')
    })
  }

  // ================================================================ R: the Reopen glyph (EP over the rows, ST, BVA)
  // GLYPH (the user, 2026-11-30, design B): Reopen draws the mirrored Refresh glyph inside an aria-hidden wrapper;
  // Drop keeps the Archive tray; Cancel keeps Close; the Unarchive tray is gone. Test reading: "mirrored" = the product
  // of the horizontal scales (transform, scale) from the glyph up to its button is negative, rendered.
  const glyphsIn = (nodes) => findAll(nodes, (n) => n.tag === HOOK.svg && String(n.props[STAND_IN.primitive] ?? '').startsWith(GLYPH.prefix))
  const glyphNames = (node) => glyphsIn([node]).map((n) => n.props[STAND_IN.primitive])
  /** Board-wide: no Unarchive glyph, and every Refresh glyph sits in a reopen button (never in Drop, Approve, Cancel…). */
  function assertBoardGlyphs(tab) {
    const all = glyphsIn(tab.tree())
    const name = (n) => n.props[STAND_IN.primitive]
    assert.deepEqual(all.filter((n) => name(n) === GLYPH.retired).length, 0, 'no ' + GLYPH.retired + ' on the board')
    const reopens = tab.action(Q.action.reopen)
    const stray = all.filter((n) => name(n) === GLYPH.reopen && !reopens.some((b) => contains(b, n)))
    assert.deepEqual(stray.length, 0, GLYPH.reopen + ' outside a reopen button')
  }
  /** Row `n`'s reopen button: one, aria-label and hover tooltip "Reopen task", exactly the Refresh glyph, inside an aria-hidden wrapper. */
  async function assertReopenGlyph(tab, n) {
    const [b, more] = reopenOf(tab, n)
    assert.ok(b && !more && b.tag === HOOK.button, 'one reopen button on ' + n)
    assert.equal(b.props[HOOK.ariaLabel], Q.copy.reopenLabel, 'accessible name')
    assert.deepEqual(glyphNames(b), [GLYPH.reopen], 'its glyph')
    const parents = new Map(tab.walk().map(({ node, parent }) => [node, parent]))
    let hidden = false
    for (let at = parents.get(glyphsIn([b])[0]); at && at !== b; at = parents.get(at)) hidden ||= truthy(at.props['aria-hidden'])
    assert.ok(hidden, 'the glyph sits inside an aria-hidden wrapper within the button')
    await tab.hover(b)
    const tips = tab.all().filter((x) => x.props.role === HOOK.tooltipRole).map((x) => norm(textOf(x)))
    assert.ok(tips.includes(Q.copy.reopenLabel), 'tooltip on hover: ' + show(tips))
  }
  /** [label, tasks, whether task 1 sits in Completed] — task 1 is closed and offers Reopen. */
  const REOPEN_GLYPH_ROWS = [
    ['done row', [P(1, 'done'), P(2, 'todo')], true],
    ['dropped row', [P(1, 'dropped'), P(2, 'in_progress')], true],
  ]
  for (const [label, tasks, grouped] of REOPEN_GLYPH_ROWS) {
    caseTest('TBRI-EP-01', label, 'the ' + label + '\'s Reopen ("' + Q.copy.reopenLabel + '", name and tooltip) draws only ' + GLYPH.reopen + ', inside an aria-hidden wrapper; no ' + GLYPH.retired + ' anywhere on the board', async (c) => {
      const tab = await onBoard(c, tasks)
      if (grouped) await openCompleted(tab)
      await assertReopenGlyph(tab, 1)
      assertBoardGlyphs(tab)
    })
  }
  for (const [label, status] of [['open card', 'in_progress'], ['awaiting-review card', 'awaiting_review']]) {
    caseTest('TBRI-EP-02', label, 'the ' + label + '\'s Drop ("' + Q.copy.dropLabel + '") keeps ' + GLYPH.drop + ' and no ' + GLYPH.reopen + '; no Refresh or Unarchive glyph elsewhere on the card', async (c) => {
      const tab = await onBoard(c, [P(1, status)])
      const [b] = dropOf(tab, 1)
      assert.ok(b && labelled(b, Q.copy.dropLabel), 'the drop button')
      assert.deepEqual(glyphNames(b), [GLYPH.drop], 'its glyph')
      assertBoardGlyphs(tab)
    })
  }
  caseTest('TBRI-ST-01', 'reopen → cancel → reopen', 'pressing Reopen turns the slot into Cancel drawing ' + GLYPH.cancel + ' (no Refresh glyph left in the row); Cancel brings back Reopen with ' + GLYPH.reopen, async (c) => {
    const tab = await onBoard(c, [P(1, 'done')])
    await openCompleted(tab)
    await tab.press(reopenOf(tab, 1)[0], 'reopen')
    const [cancel] = actionIn(rowOf(tab, 1), Q.action.cancel)
    assert.ok(cancel, 'cancel in the slot')
    assert.deepEqual(glyphNames(cancel), [GLYPH.cancel], 'cancel glyph')
    assert.deepEqual(glyphsIn([rowOf(tab, 1)]).filter((n) => n.props[STAND_IN.primitive] === GLYPH.reopen).length, 0, 'no Refresh glyph while open')
    await tab.press(cancel, 'cancel')
    assert.deepEqual(glyphNames(reopenOf(tab, 1)[0]), [GLYPH.reopen], 'Reopen is back with its glyph')
    assertBoardGlyphs(tab)
  })
  /** Page-side probe (plain source): the glyph's box in row `task`'s reopen button and the sign of its horizontal scale. */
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
  tr('TBRI-BVA-01', BOUND.tabPx + ' px', 'rendered (light, ' + BOUND.tabPx + ' px): the done row\'s Reopen glyph is ' + GLYPH.px + ' × ' + GLYPH.px + ' px (±' + BOUND.samePx + ') and mirrored horizontally', async (c) => {
    const tab = await onBoard(c, [P(1, 'done')])
    await openCompleted(tab)
    const svg = HOOK.svg + '[' + STAND_IN.primitive + '="' + GLYPH.reopen + '"]'
    const drawn = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(glyphProbe, { task: id(1), action: Q.action.reopen, svg }))
    assert.ok(drawn, 'the Refresh glyph is drawn in the reopen button')
    assert.ok(Math.abs(drawn.width - GLYPH.px) <= BOUND.samePx && Math.abs(drawn.height - GLYPH.px) <= BOUND.samePx, 'size: ' + show(drawn))
    assert.ok(drawn.mirrored, 'mirrored horizontally: ' + show(drawn))
  })

  // ================================================================ E/F: the way back sits where the control was (rendered)
  const boxProbe = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }
  const sameBox = (a, b) => ['left', 'top', 'width', 'height'].filter((k) => Math.abs(a[k] - b[k]) > BOUND.samePx).map((k) => k + ' ' + a[k] + ' vs ' + b[k])
  const sel = (action) => '[' + HOOK.action + '="' + action + '"]'
  for (const width of BOUND.widths) {
    for (const [label, tasks, opener, before, needsGroup] of [
      ['drop', [P(1, 'blocked')], Q.action.drop, Q.action.drop, false],
      ['reopen', [P(1, 'done')], Q.action.reopen, Q.action.reopen, true],
    ]) {
      // Updated, DISCLOSE: laid out with reduced motion, so a just-opened Done section (fb-tb-expand, from height 0) is
      // measured at rest, not mid-animation.
      tr('TBQ-BVA-04', label + ' ' + width + ' px', '(updated, DISCLOSE: measured at rest, reduced motion) at a ' + width + ' px tab the cancel button of the inline ' + label + ' confirmation has the ' + label + ' button\'s box (±' + BOUND.samePx + ' px)', async (c) => {
        const tab = await onBoard(c, tasks)
        if (needsGroup) await openCompleted(tab)
        const at = await inChromium(tab, { theme: THEME.light, width, reducedMotion: true }, (page) => page.evaluate(boxProbe, sel(before)))
        await tab.press(actionIn(rowOf(tab, 1), opener)[0], label)
        const cancel = await inChromium(tab, { theme: THEME.light, width, reducedMotion: true }, (page) => page.evaluate(boxProbe, sel(Q.action.cancel)))
        assert.ok(at && cancel, 'drawn: ' + show([at, cancel]))
        assert.deepEqual(sameBox(cancel, at), [], label + ' ' + show(at) + ' cancel ' + show(cancel))
      })
    }
  }
}
