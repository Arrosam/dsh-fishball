// W15 Home Project tile icon picker: every Home tile (open, Default, expanded Archived) offers the shared six-icon
// Project picker beside tile navigation and the session shortcut; immediate save, cancel/focus, deletion-claim
// refusal + Retry in every lifecycle state, live frame updates, en/zh copy following locale switch, reduced motion,
// and the existing Project strip picker. Written from the W15 requirements, not client internals.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { deferred } from 'fishball-test-helpers/wait'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { BOUND, MOTION, THEME, V3 } from './view/constants.mjs'
import { boardTab, inChromium } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, accessibleName, activate, activeElementIs, archivedDisclosure, assertFailureShown, buttonsIn, changeIconTextButtons, containsShape, controlsIn, ensurePicker, failureRetry, findControls, headerIconTrigger, headerScope, iconOptions, isDisabled, matchesAnyName, norm, optionForIcon, parentMap, pressEscape, pressedOptions, projectEntryNode, show, svgNodesIn, svgSignature, truthy, visibleIn, visibleText } from './view/tbui-readers.mjs'
import { reducedMotion, tilesOf, tr } from './view/board-readers.mjs'

const HAN = /\p{Script=Han}/u
const SAVE = /^(save|apply|confirm|ok|done)\b/i
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const active = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const starting = tbuiProject('p_starting', 'Starting bay', { icon: 'book', status: 'starting' })
const failed = tbuiProject('p_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const archived = tbuiProject('p_archived', 'Archived bay', { icon: 'flag', archived: true })
const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flask', legacy: true })
const frameOf = (projects, tasks = [], revision = 1) => tbuiFrame(tasks, projects, { revision })
const iconWord = (id) => new RegExp('(^|[^a-z])' + id + '([^a-z]|$)', 'i')
const hasClass = (node, name) => String(node?.props?.className ?? '').split(/\s+/).includes(name)
const isNativeButton = (node) => node?.tag === 'button'

async function homeTab(c, projects = [DEFAULT, active, starting, failed, archived, legacy], options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(frameOf(projects))
  return { tab, pageView }
}

function homeTile(tab, project) {
  return tilesOf(tab).find((n) => String(n.props?.[V3.hook.project]) === project.id) ?? null
}

/** The current drawn Home tile (open) or expanded Archived entry for a Project. */
async function homeContainer(tab, project) {
  if (!project.archived) {
    const tile = homeTile(tab, project)
    assert.ok(tile, 'Home tile for ' + project.name)
    return tile
  }
  let toggle = archivedDisclosure(tab, 1) ?? archivedDisclosure(tab)
  assert.ok(toggle, 'the Archived disclosure')
  if (!truthy(toggle.props?.['aria-expanded'])) await activate(tab, toggle, 'Archived disclosure')
  const entry = projectEntryNode(tab, project)
  assert.ok(entry, 'archived Home entry for ' + project.name)
  return entry
}

function containerNow(tab, project) {
  if (!project.archived) return homeTile(tab, project)
  return projectEntryNode(tab, project)
}

/** A native button on a tile/entry that conveys changing the Project icon (aria-controls/expanded or change-icon copy). */
function homeTrigger(tab, container, project) {
  if (!container) return null
  const buttons = controlsIn(tab, container).filter(isNativeButton)
  const semantic = buttons.filter((n) => typeof n.props?.['aria-controls'] === 'string' && n.props['aria-controls'].trim() !== '' && n.props?.['aria-expanded'] !== undefined && n.props?.['aria-expanded'] !== null)
  const changeNamed = buttons.filter((n) => matchesAnyName(tab, n, PATTERN.changeIcon))
  return changeNamed.find((n) => semantic.includes(n)) ?? semantic[0] ?? changeNamed[0] ?? null
}

function requireTrigger(tab, container, project) {
  const trigger = homeTrigger(tab, container, project)
  assert.ok(trigger, 'Home icon picker trigger for ' + project.name)
  return trigger
}

function visibleWithId(tab, id) {
  return visibleIn(tab).filter((n) => String(n.props?.id ?? '') === id)
}

function pickerGroup(tab, trigger, label) {
  assert.ok(trigger, label + ': trigger exists')
  const id = trigger.props?.['aria-controls']
  assert.equal(typeof id, 'string', label + ': trigger has aria-controls')
  assert.ok(id.trim().length > 0, label + ': aria-controls is non-empty')
  const matches = visibleWithId(tab, id)
  assert.equal(matches.length, 1, label + ': aria-controls names one visible picker group: ' + show(matches.length))
  return matches[0]
}

/** The picker group has an explicit accessible label (aria-label, aria-labelledby, legend or title). */
function groupLabel(tab, group, label) {
  const props = group.props ?? {}
  let text = ''
  if (typeof props['aria-label'] === 'string') text = norm(props['aria-label'])
  if (!text && typeof props['aria-labelledby'] === 'string') {
    text = norm(props['aria-labelledby'].split(/\s+/).filter(Boolean).map((id) => {
      const node = findAll(tab.tree(), (n) => String(n.props?.id ?? '') === id)[0]
      return node ? textOf(node) : ''
    }).join(' '))
  }
  if (!text) {
    const legend = findAll([group], (n) => n.tag === 'legend')[0]
    if (legend) text = norm(textOf(legend))
  }
  if (!text && typeof props.title === 'string') text = norm(props.title)
  assert.ok(text.length > 0, label + ': picker group has a non-empty label')
  const role = props.role
  const groupLike = group.tag === 'fieldset' || ['group', 'toolbar', 'region', 'radiogroup', 'listbox'].includes(role)
  assert.ok(groupLike, label + ': picker group carries group semantics (got tag ' + group.tag + ', role ' + show(role) + ')')
  return text
}

function optionButtonsIn(tab, root) {
  return visibleIn(tab, root).filter((n) => isNativeButton(n) && n.props?.['aria-pressed'] !== undefined && n.props?.['aria-pressed'] !== null)
}

function homeOptions(tab, group, label) {
  const options = optionButtonsIn(tab, group)
  assert.equal(options.length, TBUI.icons.length, label + ': six native pressed-state option buttons')
  return options
}

function optionAt(tab, group, iconId, label) {
  const options = homeOptions(tab, group, label)
  return options[TBUI.icons.indexOf(iconId)]
}

function shapeOf(tab, node, label) {
  const svg = svgNodesIn(node)[0]
  assert.ok(svg, label + ': draws an SVG')
  return svgSignature(svg)
}

function optionsShapes(tab, options, label) {
  const shapes = {}
  TBUI.icons.forEach((id, i) => { shapes[id] = shapeOf(tab, options[i], label + ' ' + id) })
  assert.equal(new Set(Object.values(shapes)).size, TBUI.icons.length, label + ': six distinct SVG glyphs: ' + show(shapes))
  return shapes
}

function ownShapes(tab, container, excluded) {
  const out = new Set()
  const visit = (node) => {
    if (typeof node === 'string' || node === excluded) return
    if (node !== container && node.tag === 'svg') { out.add(svgSignature(node)); return }
    for (const child of node.children ?? []) if (typeof child !== 'string') visit(child)
  }
  visit(container)
  return out
}

function assertOwnGlyph(tab, container, shape, label, shouldContain = true) {
  const excluded = visibleIn(tab).find((n) => n.props?.id && n.props.id === findPickerId(tab, container))
  const shapes = ownShapes(tab, container, excluded)
  const found = shapes.has(shape)
  assert.equal(found, shouldContain, label + ': tile own SVG ' + (shouldContain ? 'shows' : 'does not show') + ' the icon glyph')
}

function findPickerId(tab, container) {
  const trigger = homeTrigger(tab, container, { id: '', name: '' })
  return trigger?.props?.['aria-controls'] ?? null
}

function pressedOnly(tab, group, iconId, label) {
  const options = homeOptions(tab, group, label)
  TBUI.icons.forEach((id, i) => {
    const pressed = truthy(options[i].props?.['aria-pressed'])
    assert.equal(pressed, id === iconId, label + ': aria-pressed is true only for ' + iconId + ' (got ' + id + '=' + pressed + ')')
  })
  assert.deepEqual(pressedOptions(tab, group).length, 1, label + ': exactly one pressed option')
  assert.equal(pressedOptions(tab, group)[0], optionAt(tab, group, iconId, label), label + ': the pressed option is ' + iconId)
}

function iconLabelStems(tab, option, lang) {
  const name = accessibleName(tab, option)
  if (lang === 'en') return [name]
  return (name.match(/\p{Script=Han}+/gu) ?? []).flatMap((run) => [run, run.replace(/图标$/u, ''), run.replace(/^图标[:：]?/u, '')]).filter(Boolean)
}

function assertTriggerConveys(tab, trigger, iconId, lang, option, label) {
  const name = accessibleName(tab, trigger)
  assert.ok(name.length > 0, label + ': trigger has an accessible name')
  if (lang === 'en') {
    assert.match(name, /change\s+(project\s+)?icon/i, label + ': trigger names changing the Project icon: ' + show(name))
    assert.match(name, iconWord(iconId), label + ': trigger conveys the current icon ' + iconId + ': ' + show(name))
  } else {
    assert.match(name, HAN, label + ': trigger accessible copy is Chinese: ' + show(name))
    if (option) {
      const stems = iconLabelStems(tab, option, lang)
      assert.ok(stems.some((stem) => name.includes(stem)), label + ': zh trigger conveys the current icon label from ' + show(stems) + ': ' + show(name))
    }
  }
}

async function openPicker(tab, project, { lang = 'en', label = project.name } = {}) {
  let container = await homeContainer(tab, project)
  let trigger = requireTrigger(tab, container, project)
  if (!truthy(trigger.props?.['aria-expanded'])) await activate(tab, trigger, label + ' Home icon trigger')
  container = await homeContainer(tab, project)
  trigger = requireTrigger(tab, container, project)
  assert.equal(String(trigger.props?.['aria-expanded']), 'true', label + ': trigger aria-expanded is true after opening')
  const group = pickerGroup(tab, trigger, label)
  const options = homeOptions(tab, group, label)
  return { container, trigger, group, options, lang }
}

function assertClosed(tab, container, project, label) {
  const trigger = requireTrigger(tab, container, project)
  assert.equal(String(trigger.props?.['aria-expanded']), 'false', label + ': trigger aria-expanded is false when closed')
  const id = trigger.props?.['aria-controls']
  if (typeof id === 'string' && id.trim()) assert.equal(visibleWithId(tab, id).length, 0, label + ': controlled picker group is not visible while closed')
  assert.equal(optionButtonsIn(tab, container).length, 0, label + ': no visible picker options while closed')
}

/** Project page strip picker reference: accessible option names and SVG glyphs, in the given language. */
async function stripPickerReference(c, project, projects, lang = 'en', triggerIndex) {
  const tab = await boardTab(c, { open: null, lang })
  installPageView(tab)
  await tab.deliver(frameOf(projects))
  await tab.openProject(project.id)
  const trigger = headerIconTrigger(tab)
  assert.ok(trigger, lang + ': Project strip icon avatar trigger')
  assert.ok(accessibleName(tab, trigger).length > 0, lang + ': Project strip icon avatar trigger has an accessible name')
  const index = buttonsIn(tab).indexOf(trigger)
  assert.ok(index >= 0, lang + ': strip avatar trigger is a native button in the strip')
  if (triggerIndex !== undefined) assert.equal(index, triggerIndex, lang + ': strip avatar trigger at the en index ' + triggerIndex)
  assert.equal(changeIconTextButtons(tab, headerScope(tab, project.name) ?? tab.tree()).length, 0, lang + ': no separate Change icon text button in the Project header')
  await activate(tab, trigger, 'strip icon avatar ' + lang)
  const options = iconOptions(tab)
  assert.equal(options.length, TBUI.icons.length, lang + ': Project strip picker has six options')
  return {
    tab,
    triggerIndex: index,
    names: options.map((n) => accessibleName(tab, n)),
    shapes: optionsShapes(tab, options, lang + ' strip picker'),
  }
}

async function openHomePickerOnFreshTab(c, projects, project, options = {}) {
  const { tab, pageView } = await homeTab(c, projects, options)
  const picker = await openPicker(tab, project, { lang: options.lang ?? 'en' })
  return { tab, pageView, picker }
}

function refusalLine(tab, root, code) {
  // Prefer the full line (translated copy + code), not a nested code-only span.
  const lines = visibleIn(tab, root).map((n) => norm(textOf(n))).filter((t) => t.includes(code) && t.length > code.length)
  return lines.sort((a, b) => a.length - b.length)[0] ?? ''
}

export function registerTbuiHomePicker() {
  after(stopBrowser)

  caseTest('TBUI-HOME-PICKER-EP-01', 'every Home tile picker accessibility, six options, glyphs and strip parity', 'Every Home Project tile (open active/starting/start-failed/legacy, Default, and the archived entry in the Archived disclosure) has a native trigger named for changing the Project icon and its current icon, aria-expanded false closed and true open, aria-controls naming a labelled picker group with six native option buttons in folder/flag/rocket/book/wrench/flask order, distinct non-empty accessible names, distinct SVG glyphs and aria-pressed true only for the current icon, identical accessible names and SVG glyphs to the Project page strip picker; the existing tile session shortcut and navigation remain', async (c) => {
    const projects = [DEFAULT, active, starting, failed, archived, legacy]
    const { tab } = await homeTab(c, projects)
    const strip = await stripPickerReference(c, active, projects, 'en')
    for (const project of projects) {
      let container = await homeContainer(tab, project)
      const trigger = requireTrigger(tab, container, project)
      assert.ok(isNativeButton(trigger), project.name + ': trigger is a native button')
      assert.equal(String(trigger.props?.['aria-expanded']), 'false', project.name + ': picker starts closed')
      assert.equal(typeof trigger.props?.['aria-controls'], 'string', project.name + ': trigger has aria-controls')
      assert.ok(trigger.props['aria-controls'].trim().length > 0, project.name + ': aria-controls is non-empty')
      const option = { props: {} }
      assertTriggerConveys(tab, trigger, project.icon, 'en', option, project.name + ' closed trigger')
      if (project.id === active.id) {
        const shortcuts = findControls(tab, PATTERN.openSession, { root: container }).filter(isNativeButton)
        assert.ok(shortcuts.length >= 1, 'active Home tile keeps its Project session shortcut beside the picker')
      }
      const opened = await openPicker(tab, project)
      assert.equal(String(opened.trigger.props?.['aria-expanded']), 'true', project.name + ': trigger aria-expanded true when open')
      const group = opened.group
      groupLabel(tab, group, project.name)
      const options = opened.options
      assert.ok(options.every(isNativeButton), project.name + ': six native buttons')
      const names = options.map((n) => accessibleName(tab, n))
      assert.ok(names.every((name) => name.length > 0), project.name + ': every option has an accessible name: ' + show(names))
      assert.equal(new Set(names).size, TBUI.icons.length, project.name + ': distinct option names: ' + show(names))
      const shapes = optionsShapes(tab, options, project.name)
      assert.deepEqual(names, strip.names, project.name + ': same accessible option names as the Project strip picker')
      assert.deepEqual(shapes, strip.shapes, project.name + ': same SVG glyphs as the Project strip picker')
      TBUI.icons.forEach((id, i) => {
        assert.match(names[i], iconWord(id), project.name + ': option order ' + i + ' is ' + id + ': ' + show(names[i]))
        assert.equal(shapeOf(tab, options[i], project.name + ' ' + id), strip.shapes[id], project.name + ': glyph for ' + id + ' matches strip')
      })
      pressedOnly(tab, group, project.icon, project.name)
      assertTriggerConveys(tab, opened.trigger, project.icon, 'en', optionAt(tab, group, project.icon, project.name), project.name + ' open trigger')
      assert.ok(containsShape(tab, opened.container, shapes[project.icon]), project.name + ': tile/entry shows its current icon')
      assert.equal(findControls(tab, SAVE, { root: group }).filter(isNativeButton).length, 0, project.name + ': no separate Save button')
      // Opening the picker must not have navigated away from Home.
      assert.ok(homeTile(tab, project.archived ? active : project), project.name + ': still on Home while picker is open')
      // Close again for the next fixture.
      container = await homeContainer(tab, project)
      const current = requireTrigger(tab, container, project)
      await activate(tab, current, project.name + ' close picker')
      assertClosed(tab, await homeContainer(tab, project), project, project.name)
    }
  })

  caseTest('TBUI-HOME-PICKER-ICON-EP-01', 'Home icon selection saves once, disables options in flight and updates live', 'Selecting a Home icon immediately POSTs project-icon {projectId, icon} exactly once with the canonical id, with no Save button, no session restart and no other request; all six option buttons are disabled while the write is in flight; the live frame updates the Home tile glyph, the trigger name/pressed option when open, syncProjects(board.projects) and the Project page strip without reload', async (c) => {
    const { tab, pageView } = await homeTab(c, [DEFAULT, active, archived])
    const picker = await openPicker(tab, active)
    const shapes = optionsShapes(tab, picker.options, 'Home picker')
    assertOwnGlyph(tab, picker.container, shapes[active.icon], 'Home tile before change')
    assert.equal(findControls(tab, SAVE, { root: picker.group }).filter(isNativeButton).length, 0, 'no Save button in the picker')
    const gate = deferred()
    tab.answer(TBUI.route.icon, () => gate.promise.then(() => okJson({ project: { ...active, icon: 'flag' } })))
    const before = tab.fetches().length
    const flagOption = optionAt(tab, picker.group, 'flag', 'active Home')
    await activate(tab, flagOption, 'flag Home icon')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flag' } }], 'one immediate canonical project-icon POST')
    assert.deepEqual(tab.fetches().slice(before).map((call) => call.path), [TBUI.route.icon], 'no other request or session restart on selection')
    assert.equal(pageView.openCalls.length, 0, 'no Project session was opened or restarted')
    const containerDuring = await homeContainer(tab, active)
    const triggerDuring = requireTrigger(tab, containerDuring, active)
    assert.equal(String(triggerDuring.props?.['aria-expanded']), 'true', 'picker remains open while the write is in flight')
    const groupDuring = pickerGroup(tab, triggerDuring, 'Home picker in flight')
    const optionsDuring = homeOptions(tab, groupDuring, 'Home picker in flight')
    assert.ok(optionsDuring.every(isDisabled), 'all six options are disabled while the write is in flight: ' + show(optionsDuring.map(isDisabled)))
    gate.resolve()
    await tab.settle()
    const changed = patchedFrame(tab, active.id, { icon: 'flag' }, 2)
    await tab.deliver(changed)
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'syncProjects receives the live board.projects')
    const containerAfter = await homeContainer(tab, active)
    let triggerAfter = requireTrigger(tab, containerAfter, active)
    assertOwnGlyph(tab, containerAfter, shapes.flag, 'Home tile after change')
    assert.equal(ownShapes(tab, containerAfter, visibleWithId(tab, triggerAfter.props?.['aria-controls'] ?? '').find((n) => String(n.props?.id ?? '') === triggerAfter.props?.['aria-controls']) ?? null).has(shapes.rocket), false, 'old rocket glyph is gone from the tile')
    if (!truthy(triggerAfter.props?.['aria-expanded'])) await activate(tab, triggerAfter, 'reopen picker after icon change')
    const containerOpen = await homeContainer(tab, active)
    triggerAfter = requireTrigger(tab, containerOpen, active)
    const groupAfter = pickerGroup(tab, triggerAfter, 'Home picker after change')
    const optionsAfter = homeOptions(tab, groupAfter, 'Home picker after change')
    assert.ok(optionsAfter.every((n) => !isDisabled(n)), 'options are enabled again after the write settles')
    pressedOnly(tab, groupAfter, 'flag', 'Home picker after change')
    assertTriggerConveys(tab, triggerAfter, 'flag', 'en', optionAt(tab, groupAfter, 'flag', 'Home after change'), 'Home trigger after change')
    assert.equal(callsTo(tab, TBUI.route.icon, before).length, 1, 'selection sent exactly one POST')
    // The Project page reflects the live board frame with the same glyph and pressed option.
    await tab.openProject(active.id)
    const stripOptions = await ensurePicker(tab)
    assert.equal(stripOptions.length, TBUI.icons.length, 'Project page strip picker still has six options')
    assert.equal(truthy(stripOptions[TBUI.icons.indexOf('flag')].props?.['aria-pressed']), true, 'Project strip pressed option follows the frame')
    const stripScope = headerScope(tab, active.name)
    assert.ok(stripScope, 'Project header strip present')
    assert.ok(containsShape(tab, stripScope, shapes.flag), 'Project strip avatar shows the live flag glyph')
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'conversation metadata keeps the live board.projects')
  })

  caseTest('TBUI-HOME-PICKER-CANCEL-ST-01', 'toggle and Escape cancel without POST, keep the icon, return focus and never navigate', 'Closing an open Home picker by toggling its trigger closed or by pressing Escape sends no POST, keeps the Project icon and pressed state unchanged, returns focus to the native trigger (Escape from an option too), and Escape never navigates the tile', async (c) => {
    const { tab } = await homeTab(c, [DEFAULT, active, archived], { dom: true })
    let container = await homeContainer(tab, active)
    let trigger = requireTrigger(tab, container, active)
    const triggerEl = tab.elementOf(trigger)
    assert.ok(triggerEl, 'trigger has a page element')
    triggerEl.focus()
    await activate(tab, trigger, 'open Home picker for toggle cancel')
    container = await homeContainer(tab, active)
    trigger = requireTrigger(tab, container, active)
    let group = pickerGroup(tab, trigger, 'toggle cancel')
    let options = homeOptions(tab, group, 'toggle cancel')
    const shapes = optionsShapes(tab, options, 'toggle cancel picker')
    pressedOnly(tab, group, 'rocket', 'open before toggle cancel')
    const before = tab.fetches().length
    const triggerBefore = trigger
    tab.elementOf(trigger).focus()
    await activate(tab, triggerBefore, 'toggle Home picker closed')
    container = await homeContainer(tab, active)
    assertClosed(tab, container, active, 'toggle cancel')
    assert.equal(tab.fetches().slice(before).length, 0, 'toggling the picker closed sends no request')
    assertOwnGlyph(tab, container, shapes.rocket, 'after toggle cancel')
    assert.equal(ownShapes(tab, container, null).has(shapes.flag), false, 'icon unchanged after toggle cancel')
    assert.ok(activeElementIs(tab, [requireTrigger(tab, container, active)]), 'focus returns to the trigger after toggle cancel')
    assert.ok(homeTile(tab, active), 'toggle close stays on Home')
    // Escape while focus is on an option.
    trigger = requireTrigger(tab, container, active)
    await activate(tab, trigger, 'reopen Home picker for Escape cancel')
    container = await homeContainer(tab, active)
    trigger = requireTrigger(tab, container, active)
    group = pickerGroup(tab, trigger, 'Escape cancel')
    const wrench = optionAt(tab, group, 'wrench', 'Escape cancel')
    tab.elementOf(wrench).focus()
    assert.ok(tab.elementOf(wrench), 'option has a page element')
    const openNow = () => {
      const now = containerNow(tab, active)
      const t = now && homeTrigger(tab, now, active)
      return Boolean(t && truthy(t.props?.['aria-expanded']))
    }
    await pressEscape(tab, wrench, openNow)
    container = await homeContainer(tab, active)
    assertClosed(tab, container, active, 'Escape cancel')
    assert.equal(tab.fetches().slice(before).length, 0, 'Escape sends no request')
    assertOwnGlyph(tab, container, shapes.rocket, 'after Escape cancel')
    assert.equal(ownShapes(tab, container, null).has(shapes.wrench), false, 'icon unchanged after Escape cancel')
    const triggerAfter = requireTrigger(tab, container, active)
    assert.ok(activeElementIs(tab, [triggerAfter]), 'focus returns to the trigger after Escape: ' + show(accessibleName(tab, triggerAfter)))
    assert.ok(homeTile(tab, active), 'Escape does not navigate the tile')
    assert.ok(tilesOf(tab).length >= 2, 'Home tiles remain drawn after Escape')
  })

  caseTest('TBUI-HOME-PICKER-REFUSAL-ST-01', 'project-deleting refusal stays open, shows translated code, keeps icon, no sync and Retry succeeds', 'A 409 project-deleting refusal on a Home icon change keeps the picker open, shows a refusal line containing the lowercase canonical code besides translated copy, keeps the Project icon and pressed option unchanged, performs no metadata sync and sends no automatic second write; Retry re-sends the same body once and the next frame updates the tile and syncProjects', async (c) => {
    const { tab, pageView } = await homeTab(c, [DEFAULT, active], {})
    const picker = await openPicker(tab, active)
    const shapes = optionsShapes(tab, picker.options, 'refusal picker')
    pressedOnly(tab, picker.group, 'rocket', 'before refusal')
    const responses = [refused(TBUI.code.deleting), okJson({ project: { ...active, icon: 'flask' } })]
    tab.answer(TBUI.route.icon, () => responses.shift() ?? okJson({ project: { ...active, icon: 'flask' } }))
    const before = tab.fetches().length
    const syncBefore = pageView.syncCalls.length
    await activate(tab, optionAt(tab, picker.group, 'flask', 'refusal picker'), 'flask Home icon refused')
    assert.equal(callsTo(tab, TBUI.route.icon, before).length, 1, 'one failed POST')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flask' } }], 'canonical refusal request body')
    await tab.settle()
    assert.equal(callsTo(tab, TBUI.route.icon, before).length, 1, 'no second write is sent automatically after refusal')
    let container = await homeContainer(tab, active)
    let trigger = requireTrigger(tab, container, active)
    assert.equal(String(trigger.props?.['aria-expanded']), 'true', 'picker stays open after refusal')
    const group = pickerGroup(tab, trigger, 'refusal picker')
    assert.equal(homeOptions(tab, group, 'refusal picker').length, TBUI.icons.length, 'all six options remain visible')
    assertFailureShown(tab, { code: TBUI.code.deleting, label: 'Home icon refusal' })
    const line = refusalLine(tab, container, TBUI.code.deleting)
    assert.ok(line.length > TBUI.code.deleting.length, 'refusal line includes translated copy besides the code: ' + show(line))
    assert.ok(!visibleText(tab).includes(TBUI.code.deleting.toUpperCase()), 'canonical code is not uppercased')
    pressedOnly(tab, group, 'rocket', 'after refusal')
    assertOwnGlyph(tab, container, shapes.rocket, 'after refusal')
    assert.equal(ownShapes(tab, container, visibleWithId(tab, trigger.props?.['aria-controls'])[0] ?? null).has(shapes.flask), false, 'project icon is unchanged after refusal')
    assert.equal(pageView.syncCalls.length, syncBefore, 'no metadata sync occurs on refusal')
    const retry = findControls(tab, PATTERN.retry, { root: container }).find(isNativeButton) ?? failureRetry(tab)
    assert.ok(retry, 'Retry control available')
    assert.equal(isDisabled(retry), false, 'Retry is enabled')
    await activate(tab, retry, 'Retry Home icon change')
    const calls = callsTo(tab, TBUI.route.icon, before)
    assert.equal(calls.length, 2, 'Retry sends the request again exactly once')
    assert.deepEqual(calls.map(callShape), [
      { method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flask' } },
      { method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flask' } },
    ], 'Retry re-sends the same canonical body')
    const changed = patchedFrame(tab, active.id, { icon: 'flask' }, 2)
    await tab.deliver(changed)
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'syncProjects receives the live board.projects after Retry succeeds')
    container = await homeContainer(tab, active)
    trigger = requireTrigger(tab, container, active)
    assertOwnGlyph(tab, container, shapes.flask, 'after Retry succeeds')
    if (!truthy(trigger.props?.['aria-expanded'])) await activate(tab, trigger, 'reopen after Retry success')
    const groupAfter = pickerGroup(tab, requireTrigger(tab, await homeContainer(tab, active), active), 'after Retry success')
    pressedOnly(tab, groupAfter, 'flask', 'after Retry success')
    assertTriggerConveys(tab, requireTrigger(tab, await homeContainer(tab, active), active), 'flask', 'en', optionAt(tab, groupAfter, 'flask', 'after Retry success'), 'trigger after Retry success')
  })

  const STATES = Object.freeze([
    ['active', active, 'flag'],
    ['starting', starting, 'folder'],
    ['start-failed', failed, 'rocket'],
    ['archived', archived, 'book'],
    ['legacy', legacy, 'wrench'],
    ['Default', DEFAULT, 'flag'],
  ])

  caseTest('TBUI-HOME-PICKER-REFUSAL-DT-01', 'icon change works and project-deleting refusal holds in every lifecycle state including archived Home entries', 'In active, starting, start-failed, archived (expanded Home Archived entry), legacy and Default Projects the Home picker opens with six enabled options, a project-deleting refusal stays open with the lowercase code and unchanged icon and no sync, and Retry succeeds with the changed canonical icon updating the Home tile/entry, trigger, pressed option and syncProjects; only the deletion claim refuses', async (c) => {
    for (const [label, project, target] of STATES) {
      const projects = project.id === DEFAULT.id ? [DEFAULT, active] : [DEFAULT, project]
      const { tab, pageView } = await homeTab(c, projects)
      const picker = await openPicker(tab, project, { label })
      const shapes = optionsShapes(tab, picker.options, label + ' picker')
      pressedOnly(tab, picker.group, project.icon, label + ' before refusal')
      assertOwnGlyph(tab, picker.container, shapes[project.icon], label + ' before refusal')
      const responses = [refused(TBUI.code.deleting), okJson({ project: { ...project, icon: target } })]
      tab.answer(TBUI.route.icon, () => responses.shift() ?? okJson({ project: { ...project, icon: target } }))
      const before = tab.fetches().length
      const syncBefore = pageView.syncCalls.length
      await activate(tab, optionAt(tab, picker.group, target, label + ' picker'), label + ' refused icon ' + target)
      assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: project.id, icon: target } }], label + ': one canonical POST')
      await tab.settle()
      assert.equal(callsTo(tab, TBUI.route.icon, before).length, 1, label + ': no automatic second write')
      let container = await homeContainer(tab, project)
      let trigger = requireTrigger(tab, container, project)
      assert.equal(String(trigger.props?.['aria-expanded']), 'true', label + ': picker stays open after refusal')
      const group = pickerGroup(tab, trigger, label + ' after refusal')
      assert.equal(homeOptions(tab, group, label + ' after refusal').length, TBUI.icons.length, label + ': six options stay visible')
      assertFailureShown(tab, { code: TBUI.code.deleting, label: label + ' Home refusal' })
      assert.ok(visibleText(tab, container).includes(TBUI.code.deleting), label + ': lowercase code visible in the tile/entry')
      assert.ok(!visibleText(tab).includes(TBUI.code.deleting.toUpperCase()), label + ': code never uppercased')
      pressedOnly(tab, group, project.icon, label + ' after refusal')
      assertOwnGlyph(tab, container, shapes[project.icon], label + ' after refusal')
      assert.equal(ownShapes(tab, container, visibleWithId(tab, trigger.props?.['aria-controls'])[0] ?? null).has(shapes[target]), false, label + ': icon stays unchanged after refusal')
      assert.equal(pageView.syncCalls.length, syncBefore, label + ': no metadata sync on refusal')
      const retry = findControls(tab, PATTERN.retry, { root: container }).find(isNativeButton) ?? failureRetry(tab)
      assert.ok(retry, label + ': Retry control available')
      assert.equal(isDisabled(retry), false, label + ': Retry enabled')
      await activate(tab, retry, label + ' Retry Home icon')
      const calls = callsTo(tab, TBUI.route.icon, before)
      assert.equal(calls.length, 2, label + ': Retry sends exactly one more POST')
      assert.deepEqual(calls.map(callShape), [
        { method: 'POST', path: TBUI.route.icon, body: { projectId: project.id, icon: target } },
        { method: 'POST', path: TBUI.route.icon, body: { projectId: project.id, icon: target } },
      ], label + ': Retry uses the same canonical body')
      const changed = patchedFrame(tab, project.id, { icon: target }, 2)
      await tab.deliver(changed)
      assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, label + ': syncProjects receives the live board.projects')
      container = await homeContainer(tab, project)
      trigger = requireTrigger(tab, container, project)
      assertOwnGlyph(tab, container, shapes[target], label + ' after Retry success')
      assert.equal(ownShapes(tab, container, visibleWithId(tab, trigger.props?.['aria-controls'])[0] ?? null).has(shapes[project.icon]), false, label + ': old icon glyph is gone')
      if (!truthy(trigger.props?.['aria-expanded'])) await activate(tab, trigger, label + ' reopen after Retry success')
      container = await homeContainer(tab, project)
      trigger = requireTrigger(tab, container, project)
      const groupAfter = pickerGroup(tab, trigger, label + ' after Retry success')
      const optionsAfter = homeOptions(tab, groupAfter, label + ' after Retry success')
      assert.ok(optionsAfter.every((n) => !isDisabled(n)), label + ': options re-enabled after the write')
      pressedOnly(tab, groupAfter, target, label + ' after Retry success')
      assertTriggerConveys(tab, trigger, target, 'en', optionAt(tab, groupAfter, target, label + ' after Retry success'), label + ' trigger after success')
    }
  })

  caseTest('TBUI-HOME-PICKER-LIVE-EP-01', 'open Home picker follows a live frame icon change and stays consistent with the Project page', 'With a Home picker already open, a live board frame changing that Project icon updates its pressed option, trigger accessible name and tile glyph without any request, calls fishballPageView.syncProjects(board.projects), and the Project page strip/avatar shows the same live icon and pressed option', async (c) => {
    const { tab, pageView } = await homeTab(c, [DEFAULT, active])
    const picker = await openPicker(tab, active)
    const shapes = optionsShapes(tab, picker.options, 'live picker')
    pressedOnly(tab, picker.group, 'rocket', 'before live frame')
    assertOwnGlyph(tab, picker.container, shapes.rocket, 'before live frame')
    const before = tab.fetches().length
    const changed = patchedFrame(tab, active.id, { icon: 'wrench' }, 2)
    await tab.deliver(changed)
    assert.equal(tab.fetches().slice(before).length, 0, 'a live frame icon change sends no request')
    let container = await homeContainer(tab, active)
    let trigger = requireTrigger(tab, container, active)
    assert.equal(String(trigger.props?.['aria-expanded']), 'true', 'the open picker stays open across the live frame')
    const group = pickerGroup(tab, trigger, 'live frame picker')
    const options = homeOptions(tab, group, 'live frame picker')
    assert.ok(options.every((n) => !isDisabled(n)), 'options remain enabled after the live frame')
    pressedOnly(tab, group, 'wrench', 'after live frame')
    assertTriggerConveys(tab, trigger, 'wrench', 'en', optionAt(tab, group, 'wrench', 'live frame picker'), 'trigger after live frame')
    assertOwnGlyph(tab, container, shapes.wrench, 'after live frame')
    assert.equal(ownShapes(tab, container, visibleWithId(tab, trigger.props?.['aria-controls'])[0] ?? null).has(shapes.rocket), false, 'old rocket glyph is gone after the live frame')
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'syncProjects receives the live board.projects for conversation metadata')
    // The Project page shows the same live icon and pressed option.
    await tab.openProject(active.id)
    const stripOptions = await ensurePicker(tab)
    assert.equal(stripOptions.length, TBUI.icons.length, 'Project page strip picker has six options')
    assert.equal(truthy(stripOptions[TBUI.icons.indexOf('wrench')].props?.['aria-pressed']), true, 'Project strip pressed option is wrench')
    const stripScope = headerScope(tab, active.name)
    assert.ok(stripScope, 'Project page header strip present')
    assert.ok(containsShape(tab, stripScope, shapes.wrench), 'Project strip avatar shows the live wrench glyph')
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'conversation metadata remains the live board.projects')
  })

  caseTest('TBUI-HOME-PICKER-COPY-EP-01', 'Home picker copy in en and zh, follows locale switch, zh refusal translated', 'The Home picker trigger accessible name conveys changing the icon and the current icon, the picker group label, six option accessible names and refusal line/Retry copy exist in English and Chinese, match the Project strip picker translated labels in each language, differ from English with Han copy in Chinese, and an already-open picker follows a live en → zh → en locale switch; a zh project-deleting refusal keeps the lowercase code with Chinese copy and a Chinese Retry', async (c) => {
    const projects = [DEFAULT, active, archived]
    const stripEn = await stripPickerReference(c, active, projects, 'en')
    const stripZh = await stripPickerReference(c, active, projects, 'zh', stripEn.triggerIndex)
    assert.ok(stripZh.names.every((name) => name && HAN.test(name)), 'zh strip picker option names are Chinese: ' + show(stripZh.names))
    assert.equal(new Set(stripZh.names).size, TBUI.icons.length, 'zh strip picker option names distinct')
    assert.ok(stripZh.names.every((name, i) => name !== stripEn.names[i]), 'zh strip option names differ from en')
    assert.deepEqual(stripZh.shapes, stripEn.shapes, 'strip picker shares the same six glyphs in zh and en')
    const enTab = await homeTab(c, projects, { lang: 'en' })
    const zhTab = await homeTab(c, projects, { lang: 'zh' })
    for (const project of projects) {
      const enPicker = await openPicker(enTab.tab, project, { lang: 'en' })
      const zhPicker = await openPicker(zhTab.tab, project, { lang: 'zh', label: project.name + ' zh' })
      const enTriggerName = accessibleName(enTab.tab, enPicker.trigger)
      const zhTriggerName = accessibleName(zhTab.tab, zhPicker.trigger)
      assertTriggerConveys(enTab.tab, enPicker.trigger, project.icon, 'en', optionAt(enTab.tab, enPicker.group, project.icon, 'en copy'), project.name + ' en trigger')
      assertTriggerConveys(zhTab.tab, zhPicker.trigger, project.icon, 'zh', optionAt(zhTab.tab, zhPicker.group, project.icon, 'zh copy'), project.name + ' zh trigger')
      assert.notEqual(zhTriggerName, enTriggerName, project.name + ': zh trigger copy differs from en')
      assert.match(zhTriggerName, HAN, project.name + ': zh trigger copy is Chinese: ' + show(zhTriggerName))
      const enGroupLabel = groupLabel(enTab.tab, enPicker.group, project.name + ' en')
      const zhGroupLabel = groupLabel(zhTab.tab, zhPicker.group, project.name + ' zh')
      assert.notEqual(zhGroupLabel, enGroupLabel, project.name + ': zh picker group label differs from en')
      assert.match(zhGroupLabel, HAN, project.name + ': zh picker group label is Chinese: ' + show(zhGroupLabel))
      const enNames = enPicker.options.map((n) => accessibleName(enTab.tab, n))
      const zhNames = zhPicker.options.map((n) => accessibleName(zhTab.tab, n))
      assert.deepEqual(enNames, stripEn.names, project.name + ': en Home option names match the strip picker')
      assert.deepEqual(zhNames, stripZh.names, project.name + ': zh Home option names match the strip picker')
      assert.ok(zhNames.every((name) => name && HAN.test(name)), project.name + ': zh option names are Chinese: ' + show(zhNames))
      assert.equal(new Set(zhNames).size, TBUI.icons.length, project.name + ': zh option names distinct')
      assert.ok(zhNames.every((name, i) => name !== enNames[i]), project.name + ': zh option names differ from en')
      assert.deepEqual(optionsShapes(zhTab.tab, zhPicker.options, project.name + ' zh'), stripEn.shapes, project.name + ': zh Home picker uses the same six glyphs in order')
      pressedOnly(zhTab.tab, zhPicker.group, project.icon, project.name + ' zh pressed')
      for (const [tab, picker] of [[enTab.tab, enPicker], [zhTab.tab, zhPicker]]) {
        const container = await homeContainer(tab, project)
        const trigger = requireTrigger(tab, container, project)
        await activate(tab, trigger, 'close copy picker')
        assertClosed(tab, await homeContainer(tab, project), project, project.name + ' close')
      }
    }
    // Live locale switch with the picker open, en → zh → en.
    const { tab } = enTab
    let picker = await openPicker(tab, active, { lang: 'en' })
    const enTrigger = accessibleName(tab, picker.trigger)
    const enLabel = groupLabel(tab, picker.group, 'en live switch')
    const enNames = picker.options.map((n) => accessibleName(tab, n))
    tab.world.setLang('zh')
    await tab.settle()
    let container = await homeContainer(tab, active)
    let trigger = requireTrigger(tab, container, active)
    assert.equal(String(trigger.props?.['aria-expanded']), 'true', 'picker stays open across locale switch')
    let group = pickerGroup(tab, trigger, 'zh live switch')
    const zhTrigger = accessibleName(tab, trigger)
    const zhLabel = groupLabel(tab, group, 'zh live switch')
    const zhNames = homeOptions(tab, group, 'zh live switch').map((n) => accessibleName(tab, n))
    assertTriggerConveys(tab, trigger, active.icon, 'zh', optionAt(tab, group, active.icon, 'zh live switch'), 'zh switched trigger')
    assert.notEqual(zhTrigger, enTrigger, 'open trigger copy switches to zh')
    assert.match(zhTrigger, HAN, 'open trigger copy is Chinese after switch: ' + show(zhTrigger))
    assert.match(zhLabel, HAN, 'open picker group label is Chinese after switch: ' + show(zhLabel))
    assert.notEqual(zhLabel, enLabel, 'open picker group label differs after switch')
    assert.ok(zhNames.every((name) => HAN.test(name)), 'open picker option names are Chinese after switch: ' + show(zhNames))
    assert.deepEqual(zhNames, stripZh.names, 'open picker option names after switch match zh strip picker')
    pressedOnly(tab, group, active.icon, 'zh live switch')
    tab.world.setLang('en')
    await tab.settle()
    container = await homeContainer(tab, active)
    trigger = requireTrigger(tab, container, active)
    group = pickerGroup(tab, trigger, 'en after switch back')
    assert.equal(accessibleName(tab, trigger), enTrigger, 'trigger copy returns to en')
    assert.equal(groupLabel(tab, group, 'en after switch back'), enLabel, 'group label returns to en')
    assert.deepEqual(homeOptions(tab, group, 'en after switch back').map((n) => accessibleName(tab, n)), enNames, 'option names return to en')
    pressedOnly(tab, group, active.icon, 'en after switch back')
    // zh refusal line and Retry copy keep the canonical lowercase code.
    const zhFail = await openHomePickerOnFreshTab(c, [DEFAULT, active], active, { lang: 'zh' })
    zhFail.tab.answer(TBUI.route.icon, () => refused(TBUI.code.deleting))
    const syncBefore = zhFail.pageView.syncCalls.length
    const zhNamesBefore = controlsIn(zhFail.tab, zhFail.picker.container).filter(isNativeButton).map((n) => accessibleName(zhFail.tab, n))
    await activate(zhFail.tab, optionAt(zhFail.tab, zhFail.picker.group, 'flag', 'zh refusal'), 'zh refused icon')
    await zhFail.tab.settle()
    const zhContainer = await homeContainer(zhFail.tab, active)
    const zhFailTrigger = requireTrigger(zhFail.tab, zhContainer, active)
    assert.equal(String(zhFailTrigger.props?.['aria-expanded']), 'true', 'zh refusal keeps the picker open')
    assert.ok(visibleText(zhFail.tab, zhContainer).includes(TBUI.code.deleting), 'zh refusal line keeps the lowercase code')
    const zhLine = refusalLine(zhFail.tab, zhContainer, TBUI.code.deleting)
    assert.ok(zhLine.includes(TBUI.code.deleting), 'zh refusal line keeps the lowercase code')
    assert.match(zhLine, HAN, 'zh refusal line contains Chinese translated copy: ' + show(zhLine))
    assert.ok(!visibleText(zhFail.tab).includes(TBUI.code.deleting.toUpperCase()), 'zh refusal never uppercases the code')
    assert.equal(zhFail.pageView.syncCalls.length, syncBefore, 'zh refusal performs no sync')
    const zhGroup = pickerGroup(zhFail.tab, zhFailTrigger, 'zh refusal')
    const optionNamesAfter = new Set(optionButtonsIn(zhFail.tab, zhGroup).map((n) => accessibleName(zhFail.tab, n)))
    const zhRetry = controlsIn(zhFail.tab, zhContainer).filter(isNativeButton).find((n) => !zhNamesBefore.includes(accessibleName(zhFail.tab, n)) && !optionNamesAfter.has(accessibleName(zhFail.tab, n)) && !isDisabled(n))
    assert.ok(zhRetry, 'zh Retry control present')
    assert.match(accessibleName(zhFail.tab, zhRetry), HAN, 'zh Retry label is Chinese: ' + show(accessibleName(zhFail.tab, zhRetry)))
    pressedOnly(zhFail.tab, zhGroup, 'rocket', 'zh refusal unchanged')
  })

  caseTest('TBUI-HOME-PICKER-MOTION-01', 'Home picker uses the existing enter class and reduced-motion CSS stays off', 'Opening the Home picker wears the existing fb-tb-enter class and introduces no new motion pattern, and the board style sheet keeps its global prefers-reduced-motion: reduce rule turning animation and transition off', async (c) => {
    const { tab } = await homeTab(c, [DEFAULT, active])
    const css = tab.sheets().join('\n')
    assert.match(css, MOTION.reduce.pattern, 'a prefers-reduced-motion: reduce rule')
    assert.match(css, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)[\s\S]{0,300}\*[\s\S]{0,300}animation\s*:\s*none[\s\S]{0,200}transition\s*:\s*none/i, 'a global reduced-motion rule disables animation and transition on all elements')
    const picker = await openPicker(tab, active)
    const parents = parentMap(tab)
    const groupWears = [picker.group, ...visibleIn(tab, picker.group)].some((n) => hasClass(n, MOTION.cls.enter))
    let wrapperWears = false
    for (let at = parents.get(picker.group); at && at !== picker.container; at = parents.get(at)) {
      if (typeof at !== 'string' && hasClass(at, MOTION.cls.enter)) { wrapperWears = true; break }
    }
    assert.ok(groupWears || wrapperWears, 'the opened Home picker (group, panel or wrapper) wears ' + MOTION.cls.enter)
  })

  tr('TBUI-HOME-PICKER-MOTION-01b', 'rendered Home picker under reduced motion', 'Rendered with prefers-reduced-motion: reduce, opening a Home picker leaves no running animations', async (c) => {
    const { tab } = await homeTab(c, [DEFAULT, active], { media: reducedMotion })
    await openPicker(tab, active)
    const running = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, (page) => page.evaluate(() => document.getAnimations().map((a) => a.animationName ?? a.transitionProperty)))
    assert.deepEqual(running, [], 'no animation runs with the Home picker open under reduced motion')
  })

  caseTest('TBUI-HOME-PICKER-STRIP-REG-01', 'existing Project strip picker keeps working', 'The Project page strip picker trigger is a native named button; opening shows six native buttons with distinct non-empty accessible names, distinct SVG glyphs and aria-pressed true only for the current icon; choosing flag POSTs project-icon once, a project-deleting refusal keeps the old pressed icon and shows the lowercase code with Retry that re-sends the same body and recovers on the next frame, and syncProjects receives the live board.projects', async (c) => {
    const tab = await boardTab(c, { open: null })
    const pageView = installPageView(tab)
    await tab.deliver(frameOf([DEFAULT, active]))
    await tab.openProject(active.id)
    const trigger = headerIconTrigger(tab)
    assert.ok(trigger, 'native named header icon avatar trigger')
    assert.ok(accessibleName(tab, trigger).length > 0, 'header icon avatar trigger has an accessible name')
    assert.equal(String(trigger.props?.['aria-expanded']), 'false', 'header icon picker starts closed')
    assert.equal(changeIconTextButtons(tab, headerScope(tab, active.name) ?? tab.tree()).length, 0, 'no separate Change icon text button in the Project header')
    await activate(tab, trigger, 'open header icon picker')
    const openTrigger = headerIconTrigger(tab)
    assert.ok(openTrigger, 'header icon avatar trigger while open')
    assert.equal(String(openTrigger.props?.['aria-expanded']), 'true', 'header icon avatar trigger expanded after opening')
    const options = iconOptions(tab)
    assert.equal(options.length, TBUI.icons.length, 'six strip option buttons')
    assert.ok(options.every(isNativeButton), 'six native strip option buttons')
    const names = options.map((n) => accessibleName(tab, n))
    assert.ok(names.every((name) => name.length > 0) && new Set(names).size === TBUI.icons.length, 'six distinct strip option names: ' + show(names))
    const shapes = optionsShapes(tab, options, 'strip picker')
    assert.equal(pressedOptions(tab).length, 1, 'exactly one pressed strip option')
    assert.equal(pressedOptions(tab)[0], optionForIcon(tab, 'rocket'), 'rocket is the pressed strip option')
    assert.ok(containsShape(tab, headerScope(tab, active.name) ?? tab.tree().find(Boolean), shapes.rocket), 'strip avatar shows rocket')
    await activate(tab, openTrigger, 'close header icon picker')
    assert.equal(iconOptions(tab).length, 0, 'header icon avatar toggles the picker closed')
    const reopened = await ensurePicker(tab)
    assert.equal(reopened.length, TBUI.icons.length, 'header icon avatar reopens the six-option picker')
    assert.equal(pressedOptions(tab)[0], optionForIcon(tab, 'rocket'), 'rocket is pressed after reopening')
    const responses = [refused(TBUI.code.deleting), okJson({ project: { ...active, icon: 'flag' } })]
    tab.answer(TBUI.route.icon, () => responses.shift() ?? okJson({ project: { ...active, icon: 'flag' } }))
    const before = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'flag'), 'strip flag option')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flag' } }], 'strip selection POST')
    assertFailureShown(tab, { code: TBUI.code.deleting, label: 'strip icon refusal' })
    await tab.settle()
    assert.equal(callsTo(tab, TBUI.route.icon, before).length, 1, 'strip refusal sends no automatic second write')
    assert.ok(visibleText(tab).includes(TBUI.code.deleting), 'strip refusal shows the lowercase code')
    assert.equal(pressedOptions(tab)[0], optionForIcon(tab, 'rocket'), 'strip keeps rocket pressed after refusal')
    const retry = failureRetry(tab)
    assert.ok(retry, 'strip Retry control')
    await activate(tab, retry, 'strip Retry')
    assert.equal(callsTo(tab, TBUI.route.icon, before).length, 2, 'strip Retry sends one more POST')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [
      { method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flag' } },
      { method: 'POST', path: TBUI.route.icon, body: { projectId: active.id, icon: 'flag' } },
    ], 'strip Retry sends the same body')
    const changed = patchedFrame(tab, active.id, { icon: 'flag' }, 2)
    await tab.deliver(changed)
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'strip change syncs live board.projects')
    assert.equal(pressedOptions(tab)[0], optionForIcon(tab, 'flag'), 'strip pressed option follows the next frame')
    assert.ok(containsShape(tab, headerScope(tab, active.name) ?? tab.tree().find(Boolean), shapes.flag), 'strip avatar updates to flag')
  })
}

registerTbuiHomePicker()
