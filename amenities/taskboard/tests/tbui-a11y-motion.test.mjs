// TBUI accessibility and reduced motion: native named buttons, text state chip, named pressed picker options,
// focus targets are covered with their flows; here every new control is a named native button and the global
// prefers-reduced-motion rule turns all animation/transition off (static CSS and optional Chromium).
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { BOUND, FIXTURE, HOME, HOOK, MOTION, THEME, V3 } from './view/constants.mjs'
import { boardTab, inChromium } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { installPageView, openTaskIn, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, accessibleName, activate, archivedDisclosure, buttonsIn, cancelIn, changeIconTextButtons, dialogs, ensurePicker, findControls, formFields, headerIconTrigger, headerScope, iconOptions, isDisabled, norm, openBrief, overflowControl, projectEntryNode, projectStateChip, show, truthy, visibleText } from './view/tbui-readers.mjs'
import { reducedMotion, tr } from './view/board-readers.mjs'

const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const archived = tbuiProject('p_archived', 'Archived bay', { icon: 'flag', archived: true })
const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flask', legacy: true })
const frame = (projects) => tbuiFrame([], projects)
const assertNamedNativeButtons = (tab, nodes, label) => {
  for (const node of nodes) {
    assert.ok(node, label + ': control exists')
    assert.equal(node.tag, 'button', label + ': native button')
    assert.ok(accessibleName(tab, node).length > 0, label + ': accessible name')
  }
}

async function openArched(c) {
  const tab = await boardTab(c, { open: null })
  const pv = installPageView(tab)
  await tab.deliver(frame([DEFAULT, alpha, archived]))
  const toggle = archivedDisclosure(tab, 1)
  await activate(tab, toggle, 'Archived')
  const entry = projectEntryNode(tab, archived)
  if (typeof entry?.props?.onClick === 'function') await tab.press(entry, archived.name)
  else await activate(tab, buttonsIn(tab, entry)[0] ?? entry, archived.name)
  return { tab, pv }
}

export function registerTbuiA11yMotion() {
  after(stopBrowser)
  caseTest('TBUI-A11Y-EP-01', 'native named controls and text state chip', 'All new Project controls are native buttons with accessible names: Open Project session, the icon avatar trigger, Archive project, overflow, the archive dialog Cancel/Archive project, archived Unarchive project and Delete, legacy Start with brief, Home Archived (N) disclosure and (updated, taskboard-project-entry) each Home Project tile, itself one native button; the header renders no separate Change icon text button; picker options are native buttons with names and aria-pressed; the state chip is text', async (c) => {
    const tab = await boardTab(c, { open: null })
    installPageView(tab)
    // An open task in Alpha: main's board reaches Alpha's page through its row; Alpha's own Project-session board no
    // longer offers Open Project session for Alpha itself (taskboard-child-persistence B1).
    await tab.deliver(tbuiFrame([openTaskIn(1, alpha)], [DEFAULT, alpha, archived, legacy]))
    // Active Project page controls.
    await tab.openProject(alpha.id)
    assertNamedNativeButtons(tab, [findControls(tab, PATTERN.openSession).find((n) => n.tag === 'button')], 'Open Project session')
    const headerScopeNode = headerScope(tab, alpha.name)
    assert.ok(headerScopeNode, 'Project header scope')
    assertNamedNativeButtons(tab, [headerIconTrigger(tab)], 'Project icon avatar trigger')
    assert.equal(changeIconTextButtons(tab, headerScopeNode).length, 0, 'no separate Change icon text button in the Project header')
    assertNamedNativeButtons(tab, [findControls(tab, PATTERN.archive).find((n) => n.tag === 'button')], 'Archive project')
    assertNamedNativeButtons(tab, [overflowControl(tab)], 'Project overflow')
    const chip = projectStateChip(tab, alpha.name)
    assert.equal(chip.length, 1, 'one state chip')
    assert.equal(norm(textOf(chip[0])), TBUI.state.running, 'state chip text is the state, not colour alone')
    const options = await ensurePicker(tab)
    assertNamedNativeButtons(tab, options, 'icon option')
    assert.ok(options.every((n) => n.props?.['aria-pressed'] !== undefined && n.props?.['aria-pressed'] !== null), 'every option has aria-pressed')
    assert.equal(options.filter((n) => truthy(n.props?.['aria-pressed'])).length, 1, 'one pressed option')
    assert.equal(options.filter((n) => isDisabled(n)).length, 0, 'options enabled')
    // Archive dialog controls.
    await activate(tab, findControls(tab, PATTERN.archive).find((n) => n.tag === 'button'), 'Archive project')
    const dialog = dialogs(tab)[0]
    assert.ok(dialog, 'dialog role/element present')
    const dialogButtons = buttonsIn(tab, dialog)
    assert.ok(dialogButtons.length >= 2, 'dialog Cancel and confirm')
    assertNamedNativeButtons(tab, dialogButtons, 'archive dialog button')
    await activate(tab, cancelIn(tab, dialog), 'Cancel')
    // Archived page controls.
    const arch = await openArched(c)
    assertNamedNativeButtons(arch.tab, [findControls(arch.tab, PATTERN.unarchive).find((n) => n.tag === 'button')], 'Unarchive project')
    assertNamedNativeButtons(arch.tab, [findControls(arch.tab, PATTERN.delete).find((n) => n.tag === 'button')], 'archived Delete')
    assert.equal(norm(textOf(projectStateChip(arch.tab, archived.name)[0])), TBUI.state.archived, 'Archived chip is text')
    // Legacy page controls and brief fields.
    const legacyTab = await boardTab(c, { open: null })
    installPageView(legacyTab)
    // taskboard-project-entry: the legacy tile is a named native button that enters nothing; its page opens on main from a
    // task row's Project path.
    await legacyTab.deliver(tbuiFrame([openTaskIn(1, legacy)], [DEFAULT, legacy]))
    assertNamedNativeButtons(legacyTab, [projectEntryNode(legacyTab, legacy)], 'Home Project tile')
    await legacyTab.openProject(legacy.id)
    assertNamedNativeButtons(legacyTab, [findControls(legacyTab, PATTERN.startWithBrief).find((n) => n.tag === 'button')], 'Start with brief')
    assert.equal(norm(textOf(projectStateChip(legacyTab, legacy.name)[0])), TBUI.state.unavailable, 'Unavailable chip is text')
    await openBrief(legacyTab)
    for (const field of formFields(legacyTab)) assert.ok(accessibleName(legacyTab, field).length > 0 || field.props?.placeholder || field.props?.['aria-label'], 'brief field has an accessible descriptor')
  })

  caseTest('TBUI-A11Y-MOTION-01', 'reduced-motion rule disables new animations', 'The tab style sheet carries a global prefers-reduced-motion: reduce rule that turns animation and transition off for every element inside the board, and under reduced motion the rendered board runs no animations', async (c) => {
    const tab = await boardTab(c, { open: null })
    await tab.deliver(frame([DEFAULT, alpha]))
    const css = tab.sheets().join('\n')
    assert.match(css, MOTION.reduce.pattern, 'a prefers-reduced-motion: reduce rule')
    assert.match(css, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)[\s\S]{0,300}\*[\s\S]{0,300}animation\s*:\s*none[\s\S]{0,200}transition\s*:\s*none/i, 'a global reduced-motion rule disables animation and transition on all elements: ' + show(css.slice(css.search(MOTION.reduce.pattern), css.search(MOTION.reduce.pattern) + 180)))
  })
  tr('TBUI-A11Y-MOTION-01b', 'rendered reduced motion', 'rendered with prefers-reduced-motion: reduce the board has no running animations', async (c) => {
    const reducedTab = await boardTab(c, { open: null, media: reducedMotion })
    await reducedTab.deliver(frame([DEFAULT, alpha]))
    await reducedTab.openProject(alpha.id)
    const running = await inChromium(reducedTab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, (page) => page.evaluate(() => document.getAnimations().length))
    assert.equal(running, 0, 'no animation runs under reduced motion')
  })
}

registerTbuiA11yMotion()
