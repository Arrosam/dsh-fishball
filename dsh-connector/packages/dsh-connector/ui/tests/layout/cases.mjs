/**
 * UI-FIX-D black-box layout rows (narrow-width fixes; requirements R1–R4 relayed 2026-11-18, with the
 * implementer's corrections of the same day: the hand-over control sits in DSH's
 * `conversation.session.header.utilities`). R2 follows the settings redesign (2026-12-06): the kit's rows (a
 * label left, its control right, stacked below 560 px), compact token rows with their actions in the ⋯ menu,
 * and one short phrase under an invalid field.
 *
 * Level: system. Real DSH processes (world.mjs) drawn by a real headless Chromium (browser.mjs), so
 * every box is real CSS layout; nothing of the implementation is read or stubbed.
 *
 * Techniques:
 * - BVA over the viewport width (320, 390, 768, 1440) and over the header title row's content-box
 *   width at the "Managed by" boundary (540 px: display:none; 541 px: shown; DSH's container query);
 * - EP over the session's control state (managed → Take back + Managed by; unmanaged with one target
 *   → Hand over to <name>; with several → Handover to…) and over the theme (light, dark);
 * - decision table of R2's row layout: wide enough (1440) → label and input side by side; not (390) →
 *   stacked (the input under its label); every width: a token row's label, state, switch and ⋯ apart;
 * - state transition: Managed –Take back (a real click at 390 / 1440)→ Unmanaged (Hand over back);
 *   Unmanaged –Hand over (a real click)→ the note dialog opens.
 *
 * What this suite does not check, and why: R1's "session row menu entries are unchanged" is behaviour
 * the draw suite's row-menu rows (UDRAW-DT-03, UDRAW-UC-02 A2, UDRAW-UC-03 A1) already pin; R4 (the
 * adapter's Plugins card) has no requirement change — its own suite is the regression check.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { withdrawnRow } from 'dsh-connector-test-helpers/withdrawn'
import { CHROME, FIXTURE, HEADER, NAV, PX, SETTINGS, WIDTH, WINDOW } from './constants.mjs'
import { measure, near, overlaps, sameLine, show } from './geometry.mjs'
import { at, connectorWorld, noBrowser, openConnectorPage, openSession, sessionIn } from './world.mjs'

/** Why the hosted rename row is not run here (its world needs fishball-core, which lives in dsh-fishball since the repo split). */
const RENAME_WITHDRAWN = 'moved out: needs a live fishball-core child (dsh-fishball repository); the connector half (the DSH name saved and the identity hint) runs in the connector suites (DSH-NAME, IX-MULTI)'
const ID = Object.freeze({ header: 'UIFD-HEADER', settings: 'UIFD-SETTINGS', window: 'UIFD-WINDOW' })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** One row: skipped (saying why) when no Chromium is installed, since only a browser has layout. */
function row(sdk, id, part, title, fn) {
  test(caseName(sdk, id, part, title), { timeout: CHROME.testMs }, async (t) => {
    const reason = await noBrowser()
    if (reason) { t.skip(reason); return }
    await fn(t)
  })
}

/** The two connector worlds: one paired target (with the long name and label), several targets. */
const oneTarget = (sdk) => connectorWorld(sdk, 'one', [FIXTURE.longName], [SETTINGS.longLabel])
const manyTargets = (sdk) => connectorWorld(sdk, 'many', [FIXTURE.oneName, FIXTURE.otherName])

// ============================================================================================ R1

/** Page-side: the session header's controls and DSH's own header buttons, measured. */
const HEADER_STATE = `(() => {
  const slot = document.querySelector(${JSON.stringify(NAV.headerSlot)})
  const header = slot?.closest('header')
  if (!header) return null
  const patterns = [${HEADER.dshButtons.map(String).join(', ')}]
  const dsh = [...header.querySelectorAll('button')].filter((b) => patterns.some((p) => p.test(b.getAttribute('aria-label') ?? ''))).filter(U.shown)
    .map((b) => ({ name: b.getAttribute('aria-label'), box: U.box(b), utility: Boolean(b.closest(${JSON.stringify(NAV.utilitiesSlot)})) }))
  const control = (attr) => { const el = header.querySelector('[' + attr + ']'); return el ? { ...U.info(el), slot: el.closest('[data-slot]')?.getAttribute('data-slot') ?? null } : null }
  return {
    viewport: document.documentElement.clientWidth,
    // A container query measures the container's content box (the title row minus its padding).
    titleRow: slot.firstElementChild ? U.contentBox(slot.firstElementChild).width : null,
    // DSH's own entries of the actions seat (its agent-preset label): direct children with no Fishball hook.
    dshActions: [...(header.querySelector(${JSON.stringify(NAV.actionsSlot)})?.children ?? [])].filter((c) => ![...c.attributes].some((a) => a.name.startsWith('data-fishball-'))).map((c) => ({ text: U.text(c), display: getComputedStyle(c).display })),
    dsh,
    takeBack: control(${JSON.stringify(HEADER.takeBack)}),
    managedBy: control(${JSON.stringify(HEADER.managedBy)}),
    handOver: control(${JSON.stringify(HEADER.handOver)}),
    many: control(${JSON.stringify(HEADER.handOverMany)}),
  }
})()`
const headerState = async (tab) => {
  const state = await measure(tab, HEADER_STATE)
  assert.ok(state, 'harness: no session header on the page')
  assert.ok(state.dsh.length > 0, 'harness: none of DSH\'s own header buttons was found (their names changed?)')
  return state
}

/** A control is in DSH's utilities seat, never overlapping DSH's header buttons, and left of DSH's own utilities on its line. */
function assertBeside(state, control, what) {
  assert.ok(control, what + ' is not in the header')
  assert.equal(control.slot, SLOT_UTILITIES, what + ' is not in ' + SLOT_UTILITIES)
  for (const b of state.dsh) assert.ok(!overlaps(control.painted, b.box), `${what} ${show(control.painted)} overlaps DSH's "${b.name}" ${show(b.box)} at ${state.viewport}px`)
  if (!control.painted) return
  for (const b of state.dsh.filter((d) => d.utility && sameLine(d.box, control.painted))) assert.ok(control.painted.right <= b.box.left + PX.epsilon, `${what} is not left of DSH's "${b.name}" at ${state.viewport}px`)
}
const SLOT_UTILITIES = 'conversation.session.header.utilities'
const SLOT_ACTIONS = 'conversation.session.header.actions'

/** Visible (non-zero size, inside the viewport horizontally) and on top at its centre. */
function assertReachable(state, control, what) {
  assert.ok(control?.shown, what + ' is not shown at ' + state.viewport + 'px')
  const v = control.painted
  assert.ok(v && v.width > 0 && v.height > 0, what + ' has no visible area')
  assert.ok(v.left >= -PX.epsilon && v.right <= state.viewport + PX.epsilon, `${what} ${show(v)} is outside the viewport (0..${state.viewport})`)
  assert.ok(control.hit, what + ' is covered at its centre (a click would not reach it)')
}

/**
 * "Managed by <principal>": its full text is its title; shown when the title row's content box is
 * wider than 540 px, display:none at 540 or narrower (DSH's container-query rule, the one its own
 * agent-preset label in that row follows: when DSH's label is there, both switch together); never
 * over DSH's buttons.
 */
function assertManagedBy(state, name) {
  const m = state.managedBy
  assert.ok(m, 'no Managed by in the header')
  assert.equal(m.slot, SLOT_ACTIONS, 'Managed by is not title-adjacent in ' + SLOT_ACTIONS)
  assert.equal(m.title, HEADER.managedByPrefix + name, 'Managed by\'s title is not its full text')
  if (state.titleRow > HEADER.titleRowPx) assert.ok(m.shown && m.painted, `Managed by is hidden with a ${state.titleRow}px title row content box (> ${HEADER.titleRowPx})`)
  else assert.equal(m.display, 'none', `Managed by is not display:none with a ${state.titleRow}px title row content box (<= ${HEADER.titleRowPx})`)
  if (state.dshActions.length === 1) {
    const [preset] = state.dshActions
    assert.equal(m.display === 'none', preset.display === 'none', `Managed by (${m.display}) and DSH's own "${preset.text}" (${preset.display}) did not switch together at a ${state.titleRow}px title row`)
  }
  for (const b of state.dsh) assert.ok(!overlaps(m.painted, b.box), `Managed by ${show(m.painted)} overlaps DSH's "${b.name}" ${show(b.box)} at ${state.viewport}px`)
  if (m.painted && state.takeBack?.painted) assert.ok(!overlaps(m.painted, state.takeBack.painted), 'Managed by overlaps Take back')
}

/** One line; an overflowing label ends in an ellipsis (it is not cut or spilled); the title holds the full text. */
function assertOneLine(control, full, what) {
  assert.equal(control.title, full, what + '\'s title is not the full text')
  assert.ok(control.text.includes(full), what + ' lost words: ' + control.text)
  assert.equal(control.lines, 1, what + ' wraps onto ' + control.lines + ' lines')
  if (control.overflowing.length > 0) assert.ok(control.overflowing.some((o) => o.clips && o.textOverflow === 'ellipsis'), what + ' overflows without an ellipsis: ' + JSON.stringify(control.overflowing))
}

/**
 * Sizes the viewport until the header's title row content box is `target` px wide (±0.5 px; BVA).
 * DSH may change its sidebar at some widths, so the search re-measures each step.
 */
async function titleRowAt(tab, target) {
  const onTarget = (s) => s.titleRow > target - 1 + PX.epsilon && s.titleRow <= target + PX.epsilon
  let state = await headerState(tab)
  for (let i = 0; i < PX.search && !onTarget(state); i++) {
    await at(tab, Math.round(state.viewport + target - state.titleRow))
    state = await headerState(tab)
  }
  assert.ok(onTarget(state), `harness: could not size the title row content box to ${target}px (got ${state.titleRow}px at ${state.viewport}px)`)
  return state
}

function headerRows(sdk) {
  row(sdk, ID.header, 'managed (EP, BVA width)', `a managed session at ${WIDTH.all.join(' / ')} px: Take back in header.utilities left of DSH's utilities, never over "Open in…", "More ways to open", "More actions" or the right-sidebar toggle; Managed by title-adjacent, its title the full text`, async (t) => {
    const { w, principals: [p] } = await oneTarget(sdk)
    const { tab } = await openSession(t, w, await sessionIn(w, p.key), `[${HEADER.takeBack}]`)
    for (const width of WIDTH.all) {
      await t.test(width + 'px', async () => {
        await at(tab, width)
        const state = await headerState(tab)
        assert.equal(state.takeBack.text, HEADER.takeBackWords)
        assertBeside(state, state.takeBack, 'Take back')
        assertManagedBy(state, p.name)
        if (WIDTH.clickable.includes(width)) assertReachable(state, state.takeBack, 'Take back')
      })
    }
  })

  row(sdk, ID.header, 'managed-by title row (BVA)', 'Managed by switches with DSH’s own agent-preset label on either side of the title row boundary', async (t) => {
    const { w, principals: [p] } = await oneTarget(sdk)
    const { tab } = await openSession(t, w, await sessionIn(w, p.key), `[${HEADER.takeBack}]`)
    for (const target of [HEADER.titleRowPx, HEADER.titleRowPx + 1]) {
      await t.test(target + 'px', async () => {
        const state = await titleRowAt(tab, target)
        assertManagedBy(state, p.name)
        assertBeside(state, state.takeBack, 'Take back')
      })
    }
  })

  for (const width of WIDTH.clickable) {
    row(sdk, ID.header, `take back click ${width} (ST)`, `${width}px: a real click on Take back → the session is unmanaged (the connector's managed() drops it) and Hand over comes back in header.utilities`, async (t) => {
      const { w, principals: [p] } = await oneTarget(sdk)
      const sessionId = await sessionIn(w, p.key)
      const { tab, b } = await openSession(t, w, sessionId, `[${HEADER.takeBack}]`)
      await at(tab, width)
      const before = await headerState(tab)
      assertReachable(before, before.takeBack, 'Take back')
      const { x, y } = await measure(tab, `U.centre(document.querySelector('[${HEADER.takeBack}]'))`)
      await tab.click(x, y)
      await b.waitFor(tab, `!!document.querySelector('${NAV.headerSlot} [${HEADER.handOver}]')`, CHROME.loadMs, 'Hand over after Take back')
      const managed = (await w.service(SURFACE.service.handover, 'managed')).value
      assert.equal(managed.some((m) => m.sessionId === sessionId), false, 'still managed after the click')
      const after = await headerState(tab)
      assert.equal(after.takeBack, null, 'Take back stayed')
      assertBeside(after, after.handOver, 'Hand over')
    })
  }

  row(sdk, ID.header, 'one target, long name (EP, BVA width)', `an unmanaged session with one target named with ${FIXTURE.longName.length} characters, at ${WIDTH.all.join(' / ')} px: "Hand over to <name>" in header.utilities on one line (an ellipsis if it overflows), its title the full text, never over DSH's buttons; reachable at ${WIDTH.clickable.join(' and ')}`, async (t) => {
    const { w, principals: [p] } = await oneTarget(sdk)
    const { tab } = await openSession(t, w, await sessionIn(w), `[${HEADER.handOver}]`)
    for (const width of WIDTH.all) {
      await t.test(width + 'px', async () => {
        await at(tab, width)
        const state = await headerState(tab)
        assertBeside(state, state.handOver, 'Hand over')
        assertOneLine(state.handOver, HEADER.handOverPrefix + p.name, 'Hand over')
        assert.equal(state.takeBack, null)
        assert.equal(state.many, null, 'Handover to… with one target')
        if (WIDTH.clickable.includes(width)) assertReachable(state, state.handOver, 'Hand over')
      })
    }
  })

  row(sdk, ID.header, `hand over click ${WIDTH.narrow} (ST)`, `${WIDTH.narrow}px: a real click on "Hand over to <long name>" opens the note dialog (role=dialog)`, async (t) => {
    const { w } = await oneTarget(sdk)
    const { tab, b } = await openSession(t, w, await sessionIn(w), `[${HEADER.handOver}]`)
    await at(tab, WIDTH.narrow)
    const state = await headerState(tab)
    assertReachable(state, state.handOver, 'Hand over')
    const { x, y } = await measure(tab, `U.centre(document.querySelector('${NAV.headerSlot} [${HEADER.handOver}]'))`)
    await tab.click(x, y)
    await b.waitFor(tab, `!!document.querySelector('[role=dialog]')`, CHROME.loadMs, 'the hand-over note dialog')
  })

  row(sdk, ID.header, 'several targets (EP, BVA width)', `an unmanaged session with two targets, at ${WIDTH.all.join(' / ')} px: "${HEADER.handOverManyWords}" in header.utilities, one line, never over DSH's buttons; reachable at ${WIDTH.clickable.join(' and ')}`, async (t) => {
    const { w } = await manyTargets(sdk)
    const { tab } = await openSession(t, w, await sessionIn(w), `[${HEADER.handOverMany}]`)
    for (const width of WIDTH.all) {
      await t.test(width + 'px', async () => {
        await at(tab, width)
        const state = await headerState(tab)
        assertBeside(state, state.many, HEADER.handOverManyWords)
        assert.ok(state.many.text.includes(HEADER.handOverManyWords), 'words: ' + state.many.text)
        assert.equal(state.many.lines, 1, HEADER.handOverManyWords + ' wraps')
        assert.equal(state.handOver, null, 'a single Hand over beside ' + HEADER.handOverManyWords)
        if (WIDTH.clickable.includes(width)) assertReachable(state, state.many, HEADER.handOverManyWords)
      })
    }
  })
}

// ============================================================================================ R2
// The redesigned settings page (docs/design/settings-redesign README §2: a row's label left and its control right,
// stacked below 560 px; list rows keep their actions in the ⋯ menu; one short phrase under a field).

/** Page-side: every labelled field of the card `k` (label → its input), measured. */
const CARD_ROWS = (k) => `(() => {
  const card = document.querySelector('[${SETTINGS.card}="' + ${JSON.stringify(k)} + '"]')
  if (!card) return null
  return [...card.querySelectorAll('label[for]')].map((label) => {
    const input = document.getElementById(label.getAttribute('for'))
    return { name: U.text(label), label: U.painted(label), input: input && U.shown(input) ? U.box(input) : null, alerts: [...card.querySelectorAll('[role=${SETTINGS.alert}]')].filter(U.shown).map((a) => ({ text: U.text(a), box: U.painted(a) })) }
  })
})()`

/** Page-side: one token row's parts (its label, state line, enabled switch, ⋯ menu), measured. */
const TOKEN_PARTS = (entryKey, label) => `(() => {
  const row = document.querySelector('[${SETTINGS.row}="' + ${JSON.stringify(entryKey)} + '"]')
  if (!row) return null
  row.scrollIntoView({ block: 'center' })
  const part = (el) => (el ? U.info(el) : null)
  return {
    row: U.box(row), viewport: document.documentElement.clientWidth,
    parts: {
      label: part(U.byText(row, ${JSON.stringify(label)})),
      state: part(row.querySelector('[role=${SETTINGS.status}]')),
      switch: part(row.querySelector('[role=${SETTINGS.switchRole}]')),
      menu: part(row.querySelector('[aria-haspopup=${SETTINGS.menu}]')),
    },
  }
})()`

const selectTab = (tab, b, id) => b.waitFor(tab, `(() => { const t = document.querySelector('[${SETTINGS.tab}="${id}"]'); if (!t) return false; t.click(); return document.querySelector('[${SETTINGS.section}="${id}"]') !== null })()`, CHROME.loadMs, 'the ' + id + ' tab')

/** A card's rows: each label and its input apart and inside the viewport; stacked when narrow, side by side when wide. */
async function checkCardRows(tab, width, k) {
  const rows = await measure(tab, CARD_ROWS(k))
  assert.ok(rows?.length >= SETTINGS.minRows, k + ' rows: ' + JSON.stringify(rows))
  const viewport = await measure(tab, 'document.documentElement.clientWidth')
  for (const r of rows) {
    const where = r.name + ' at ' + width + 'px'
    assert.ok(r.input, where + ': no input')
    assert.ok(!overlaps(r.label, r.input), `${where}: the label ${show(r.label)} overlaps its input ${show(r.input)}`)
    assert.ok(r.input.left >= -PX.epsilon && r.input.right <= viewport + PX.epsilon, `${where}: the input ${show(r.input)} spills out of the viewport`)
    if (width === WIDTH.narrow) assert.ok(r.input.top >= r.label.bottom - PX.epsilon, `${where}: not stacked (label ${show(r.label)}, input ${show(r.input)})`)
    if (width === WIDTH.wide) assert.ok(sameLine(r.label, r.input) && r.input.left >= r.label.right - PX.epsilon, `${where}: not side by side (label ${show(r.label)}, input ${show(r.input)})`)
  }
}

/** A token row's parts: each shown, inside the row and the viewport, none over another; its switch and ⋯ reachable. */
async function checkTokenRow(tab, { entryKey, label }, width) {
  const r = await measure(tab, TOKEN_PARTS(entryKey, label))
  assert.ok(r, 'no token row for ' + label)
  const parts = Object.entries(r.parts)
  for (const [index, [name, info]] of parts.entries()) {
    assert.ok(info?.shown, name + ' is missing at ' + width + 'px')
    const box = info.painted ?? info.box
    assert.ok(box.left >= r.row.left - PX.edge && box.right <= r.row.right + PX.edge, `${name} ${show(box)} spills out of the row ${show(r.row)} at ${width}px`)
    assert.ok(box.left >= -PX.epsilon && box.right <= r.viewport + PX.epsilon, `${name} ${show(box)} spills out of the viewport at ${width}px`)
    for (const [other, sibling] of parts.slice(0, index)) assert.ok(!overlaps(box, sibling.painted ?? sibling.box), `${name} overlaps ${other} at ${width}px`)
  }
  assert.ok(r.parts.switch.hit && r.parts.menu.hit, 'the switch or ⋯ is covered at ' + width + 'px')
}

function settingsRows(sdk) {
  for (const theme of SETTINGS.themes) {
    const widths = SETTINGS.widthsByTheme[theme]
    row(sdk, ID.settings, `token row and card rows (${theme}; DT, BVA width)`, `${theme}: at ${widths.join(' / ')} px a token row's label, state, switch and ⋯ fit without overlap; the approval card's rows stack when narrow and sit side by side when wide`, async (t) => {
      const { w, principals: [principal] } = await oneTarget(sdk)
      const { tab, b } = await openConnectorPage(t, w, theme)
      for (const width of widths) {
        await at(tab, width)
        await selectTab(tab, b, SETTINGS.tabs.tokens)
        await t.test(width + 'px: token row', () => checkTokenRow(tab, { entryKey: principal.entryKey, label: SETTINGS.longLabel }, width))
        await selectTab(tab, b, SETTINGS.tabs.advanced)
        await t.test(width + 'px: card rows', () => checkCardRows(tab, width, SETTINGS.approvalCard))
      }
    })
  }

  for (const width of WIDTH.clickable) {
    row(sdk, ID.settings, `error line ${width} (EP invalid)`, `${width}px: "${SETTINGS.invalidValue}" typed into ${SETTINGS.limitPath} → "${SETTINGS.errorText}" under its input, over nothing`, async (t) => {
      const { w } = await oneTarget(sdk)
      const { tab, b } = await openConnectorPage(t, w)
      await at(tab, width)
      await selectTab(tab, b, SETTINGS.tabs.advanced)
      const field = `document.querySelector('[${SETTINGS.limit}="${SETTINGS.limitPath}"]')`
      await tab.evaluate(`(() => { const i = ${field}; i.scrollIntoView({ block: 'center' }); i.focus(); i.select(); return true })()`)
      await tab.type(SETTINGS.invalidValue)
      await tab.evaluate(`${field}.blur()`)
      await b.waitFor(tab, `[...document.querySelectorAll('[${SETTINGS.card}="${SETTINGS.limitsCard}"] [role=${SETTINGS.alert}]')].some((a) => a.textContent.includes(${JSON.stringify(SETTINGS.errorText)}))`, CHROME.loadMs, 'the error line')
      await sleep(CHROME.settleMs)
      const input = await measure(tab, `U.box(${field})`)
      const rows = await measure(tab, CARD_ROWS(SETTINGS.limitsCard))
      const alert = rows[0].alerts.find((a) => a.text.includes(SETTINGS.errorText))
      assert.ok(alert?.box, 'the error line is not shown')
      assert.ok(alert.box.top >= input.bottom - PX.epsilon, `the error line ${show(alert.box)} is not under the input ${show(input)}`)
      for (const r of rows) assert.ok(!overlaps(r.label, alert.box) && !overlaps(r.input, alert.box), `the error line ${show(alert.box)} overlaps ${r.name}`)
    })
  }
}

// ============================================================================================ R3


/** Why the failed-child window row is not run here: its host DSH must run the dsh-instance package (another repository). */
const WINDOW_WITHDRAWN = 'moved out: needs the dsh-instance package (dsh-fishball-instance repository) as the host that reports failed / INVALID_MAIN_HOME; the window header drawing of a failed child runs in-process in the draw suite (WIN-DRAW, UIPD-DRAW-NOTREADY (failed))'

function windowRows(sdk) {
  withdrawnRow(sdk, ID.window, 'failed child code (BVA width)', `child failed / ${WINDOW.code}, at ${WIDTH.all.join(' / ')} px: the header's code is one line, its title the full code, never over Refresh or "Fishball"; ${WIDTH.narrow}px may end in an ellipsis; ${WIDTH.wide}px shows it whole; the body still reads "${WINDOW.stateLine}" and "${WINDOW.codeLine}"`, WINDOW_WITHDRAWN)
}

export function registerLayoutCases(sdk) {
  headerRows(sdk)
  settingsRows(sdk)
  // RFC-DSHNAME R1B hosted needs a running fishball-core (the dsh-fishball repository) as the hosted
  // child that reads the DSH name: it is a cross-repository row and cannot run in this repository.
  withdrawnRow(sdk, 'RFC-DSHNAME', 'R1B hosted', 'empty → Enter then move focus → cleared on blur; persisted settings and live identity agree, duplicate resolved only in Fishball', RENAME_WITHDRAWN)
  windowRows(sdk)
}