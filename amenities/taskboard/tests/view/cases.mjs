/**
 * The Task board tab's header corner (TBV-*; tests/USE-CASES.md "View: the header corner"), from the
 * user's requirements U1–U7 of 2026-11-29 and C §4 alone. page.mjs says how the tab is drawn and measured.
 * Techniques: UC (the gear, the detail's back), EP (forbidden controls, settings content), ST (board →
 * settings → board, board → detail → board, board → edit), BVA (tab widths 360 / 320 px), DT (pseudo
 * state × theme for U7).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { BROWSER, chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, textOf } from 'fishball-test-helpers/react-shim'
import { parseColour } from 'fishball-test-helpers/wcag'
import { BOUND, COPY, FIXTURE, HARNESS, HOOK, PSEUDO, THEME } from './constants.mjs'
import { board, boardTab, cornerProbe, inChromium, task } from './page.mjs'

const show = (v) => JSON.stringify(v)
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
/** A rendered row: skipped, saying so, where no Chromium exists. */
const tr = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return }
  await fn(c)
})

/** The tab with one board delivered on the page stream (two tasks; the first's title optionally long). */
async function onBoard(c, { title } = {}) {
  const tab = await boardTab(c)
  await tab.deliver(board([task(1, title ? { title } : {}), task(2)]))
  assert.ok(tab.byAttr(HOOK.summary).length === 1, 'precondition: the board screen is drawn: ' + tab.text().slice(0, 300))
  return tab
}
const gear = (tab) => tab.action(HOOK.settingsAction)
const back = (tab) => tab.action(HOOK.backAction)
const settingsScreen = (tab) => tab.byAttr(HOOK.settingsScreen)[0]
const openSettings = async (tab) => { await tab.press(gear(tab)[0], 'settings gear'); assert.ok(settingsScreen(tab), 'precondition: the settings screen opened') }
const openDetail = async (tab) => {
  await tab.press(tab.byAttr(HOOK.title)[0], '[' + HOOK.title + ']')
  assert.equal(tab.byAttr(HOOK.summary).length, 0, 'precondition: the detail replaced the board screen')
}

/** U1/U2: one icon-only button: aria-label `label`, svg content, no visible text; its tooltip on hover reads `label`. */
async function assertIconOnly(tab, nodes, label, what) {
  assert.equal(nodes.length, 1, what + ': exactly one, found ' + nodes.length)
  const [button] = nodes
  assert.equal(button.tag, HOOK.button, what + ' is a <button>')
  assert.equal(button.props[HOOK.ariaLabel], label, what + ' aria-label')
  assert.ok(tab.walk().some(({ node }) => node.tag === HOOK.svg && contains(button, node)), what + ' holds an svg icon')
  assert.equal(textOf(button).trim(), '', what + ' shows visible text: ' + show(textOf(button)))
  await tab.hover(button)
  const tips = tab.all().filter((n) => n.props.role === HOOK.tooltipRole)
  assert.ok(tips.some((n) => textOf(n).trim() === label), what + ': no tooltip "' + label + '" on hover: ' + show(tips.map(textOf)))
}
/** U2: the back controls of a screen: [data-fishball-action=back] and any button named or reading "back". */
const backControls = (tab) => tab.buttons().filter((b) => b.props[HOOK.action] === HOOK.backAction || COPY.backWord.test(String(b.props[HOOK.ariaLabel] ?? '')) || COPY.backWord.test(textOf(b)))
/** The header row: the nearest ancestor of `node` that also holds an h2 (the screen's heading). */
function headerOf(tab, node) {
  const parents = new Map(tab.walk().map(({ node: n, parent }) => [n, parent]))
  for (let at = parents.get(node); at; at = parents.get(at)) if (tab.walk().some(({ node: n }) => n.tag === HOOK.heading && contains(at, n))) return at
  return null
}
/** Back on the board: view mode, the summary and the gear drawn, no settings screen. */
function assertBoard(tab, why) {
  assert.equal(tab.mode(), HOOK.mode.view, why + ': mode')
  assert.equal(tab.byAttr(HOOK.summary).length, 1, why + ': the board summary is drawn')
  assert.equal(settingsScreen(tab), undefined, why + ': the settings screen is gone')
  assert.equal(gear(tab).length, 1, why + ': the gear is back')
}

export function registerCornerCases() {
  after(stopBrowser)

  // ------------------------------------------------------------------ U1: the gear
  caseTest('TBV-UC-01', 'gear', 'the board screen has one icon-only [data-fishball-action=settings] in its header: aria-label and tooltip "Task board settings", svg content, no visible text', async (c) => {
    const tab = await onBoard(c)
    const [button] = gear(tab)
    assert.ok(button, 'no settings gear on the board screen')
    const header = headerOf(tab, button)
    assert.ok(header, 'the gear sits in no header row with the screen heading')
    assert.ok(!contains(tab.byAttr(HOOK.summary)[0], button), 'the gear is inside the summary bar, not the header')
    await assertIconOnly(tab, gear(tab), COPY.settings, 'the settings gear')
  })
  for (const label of COPY.forbiddenButtons) {
    caseTest('TBV-EP-01', label, `no text button labelled "${label}" anywhere on the board screen`, async (c) => {
      const tab = await onBoard(c)
      const found = tab.buttons().filter((b) => textOf(b).trim() === label || b.props[HOOK.ariaLabel] === label)
      assert.deepEqual(found.map((b) => textOf(b).trim() || b.props[HOOK.ariaLabel]), [], 'a "' + label + '" button on the board screen')
    })
  }
  caseTest('TBV-EP-02', 'summary → list', 'nothing (no button, no empty element) between the summary bar and the task list: the summary\'s next element is the list holding the task rows', async (c) => {
    const tab = await onBoard(c)
    const summary = tab.byAttr(HOOK.summary)[0]
    const parent = tab.walk().find(({ node }) => node === summary).parent
    const siblings = (parent?.children ?? []).filter((n) => typeof n !== 'string')
    const next = siblings[siblings.indexOf(summary) + 1]
    assert.ok(next, 'nothing follows the summary bar')
    const rows = tab.byAttr(HOOK.task, undefined, [next])
    assert.ok(rows.length === 2 && (next.tag === 'ul' || next.tag === 'ol'), 'the element after the summary is not the task list: <' + next.tag + '> ' + show(Object.keys(next.props)) + ' "' + textOf(next).slice(0, 80) + '"')
  })

  // ------------------------------------------------------------------ U2, U6: settings and its way back
  caseTest('TBV-ST-01', 'board → settings → board', 'pressing the gear opens [data-fishball-settings]; its one back control is icon-only [data-fishball-action=back] "Back to task board"; pressing it returns to the board', async (c) => {
    const tab = await onBoard(c)
    await openSettings(tab)
    await assertIconOnly(tab, back(tab), COPY.back, 'the settings back button')
    assert.deepEqual(backControls(tab).map((b) => b.props[HOOK.ariaLabel] ?? textOf(b)), [COPY.back], 'the settings screen has more than one back control')
    await tab.press(back(tab)[0], 'back button')
    assertBoard(tab, 'after Back')
  })
  caseTest('TBV-EP-03', 'settings content', 'settings holds the auto-update model picker [data-fishball-updater-model] and no review or judge control (no [data-fishball-review], no text "Turn-end judge")', async (c) => {
    const tab = await onBoard(c)
    await openSettings(tab)
    const screen = [settingsScreen(tab)]
    assert.equal(tab.byAttr(HOOK.updaterModel, undefined, screen).length, 1, 'no auto-update model picker in settings')
    assert.equal(tab.byAttr(HOOK.review).length, 0, 'a [' + HOOK.review + '] control in settings')
    assert.ok(!tab.text().includes(COPY.judge), 'settings mentions "' + COPY.judge + '"')
  })

  // ------------------------------------------------------------------ U4: a task's detail
  caseTest('TBV-UC-02', 'detail back', 'pressing a task title opens its detail, whose one back control is the icon-only "Back to task board"; pressing it returns to the board', async (c) => {
    const tab = await onBoard(c)
    await openDetail(tab)
    await assertIconOnly(tab, back(tab), COPY.back, 'the detail back button')
    assert.deepEqual(backControls(tab).map((b) => b.props[HOOK.ariaLabel] ?? textOf(b)), [COPY.back], 'the detail has more than one back control')
    await tab.press(back(tab)[0], 'back button')
    assertBoard(tab, 'after Back')
  })

  // ------------------------------------------------------------------ U5: editing
  caseTest('TBV-ST-02', 'board → edit', 'after pressing [data-fishball-action=edit] the tab is in edit mode and offers no gear', async (c) => {
    const tab = await onBoard(c)
    await tab.press(tab.action(HOOK.editAction)[0], 'Edit')
    assert.equal(tab.mode(), HOOK.mode.edit, 'mode after Edit')
    assert.equal(gear(tab).length, 0, 'the gear is offered while editing')
    assert.equal(tab.buttons().filter((b) => b.props[HOOK.ariaLabel] === COPY.settings).length, 0, 'a "' + COPY.settings + '" control while editing')
  })

  // ------------------------------------------------------------------ U3, U4: the same spot (rendered)
  /** U3's corner clauses for one probe; the list of those broken. */
  function cornerViolations(p, what) {
    const out = []
    if (!near(p.control.right, p.root.right, BOUND.cornerPx)) out.push(`${what} right ${p.control.right}, screen content right ${p.root.right} (±${BOUND.cornerPx})`)
    if (!p.header) out.push(what + ' has no header row')
    else if (!near(p.control.top, p.header.top, BOUND.cornerPx)) out.push(`${what} top ${p.control.top}, header row top ${p.header.top} (±${BOUND.cornerPx})`)
    if (p.heading && p.control.top > p.heading.bottom) out.push(`${what} top ${p.control.top} is below the heading's bottom ${p.heading.bottom}`)
    if (!(p.control.width > 0 && p.control.height > 0)) out.push(what + ' has no size: ' + show(p.control))
    return out
  }
  const sameBox = (a, b) => ['left', 'top', 'width', 'height'].filter((k) => !near(a[k], b[k], BOUND.samePx)).map((k) => `${k} ${a[k]} vs ${b[k]}`)
  const probe = (tab, width, action, shot) => inChromium(tab, { theme: THEME.light, width }, async (page) => {
    const p = await page.evaluate(cornerProbe, { action })
    if (shot) await page.screenshot(shot)
    return p
  })
  const evidence = (name) => (process.env[HARNESS.evidenceEnv] ? path.join(process.env[HARNESS.evidenceEnv], name) : null)
  for (const width of BOUND.widths) {
    tr('TBV-BVA-01', width + ' px', `at a ${width} px tab the settings back button's box equals the gear's (x, y, width, height ±${BOUND.samePx} px), both in the header's top-right corner (right edge ±${BOUND.cornerPx} px of the screen's content edge, top at the header row)`, async (c) => {
      const tab = await onBoard(c)
      const shoot = width === BOUND.tabPx
      const g = await probe(tab, width, HOOK.settingsAction, shoot && evidence(HARNESS.evidence.board))
      await openSettings(tab)
      const b = await probe(tab, width, HOOK.backAction, shoot && evidence(HARNESS.evidence.settings))
      assert.ok(!g.missing && !b.missing, 'not drawn: ' + show([g, b]))
      assert.deepEqual([...cornerViolations(g, 'gear'), ...cornerViolations(b, 'settings back'), ...sameBox(b.control, g.control)], [], 'gear ' + show(g.control) + ' back ' + show(b.control))
    })
    tr('TBV-BVA-02', width + ' px', `at a ${width} px tab a task detail's back button (a long title) has the gear's box (±${BOUND.samePx} px) in the same corner`, async (c) => {
      const tab = await onBoard(c, { title: FIXTURE.longTitle })
      const g = await probe(tab, width, HOOK.settingsAction)
      await openDetail(tab)
      const b = await probe(tab, width, HOOK.backAction)
      assert.ok(!g.missing && !b.missing, 'not drawn: ' + show([g, b]))
      assert.deepEqual([...cornerViolations(b, 'detail back'), ...sameBox(b.control, g.control)], [], 'gear ' + show(g.control) + ' back ' + show(b.control))
    })
  }

  // ------------------------------------------------------------------ U7: quiet until hovered (rendered)
  for (const theme of [THEME.light, THEME.dark]) {
    for (const state of PSEUDO) {
      tr('TBV-DT-01', theme.id + ' :' + state, `${theme.id}: the gear's computed colour or background at rest differs from its :${state} one (forced with CSS.forcePseudoState)`, async (c) => {
        const tab = await onBoard(c)
        const selector = '[' + HOOK.action + '="' + HOOK.settingsAction + '"]'
        const [rest, forced] = await inChromium(tab, { theme, width: BOUND.tabPx }, async (page) => {
          const a = await page.evaluate(cornerProbe, { action: HOOK.settingsAction })
          await page.forcePseudo(selector, [state])
          return [a, await page.evaluate(cornerProbe, { action: HOOK.settingsAction })]
        })
        const same = (x, y) => { const a = parseColour(x); const b = parseColour(y); return ['r', 'g', 'b', 'a'].every((k) => near(a[k], b[k], BOUND.channel)) }
        assert.ok(!(same(rest.color, forced.color) && same(rest.bg, forced.bg)), `the gear looks the same at rest and :${state}: colour ${rest.color}, background ${rest.bg}`)
      })
    }
  }
}
