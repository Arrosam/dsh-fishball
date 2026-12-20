// W15 Project icon picker, after taskboard-project-entry (t_a1713665): a Home Project tile is one native button that
// enters its Project, so no tile (open, Default or archived) carries an icon trigger or picker any more; the icon is
// changed from the Project page avatar in every lifecycle state, and a changed icon still shows live on its Home tile.
// Written from the requirements, not client internals.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { V3 } from './view/constants.mjs'
import { boardTab } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, openTaskIn, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, accessibleName, activate, archivedDisclosure, assertFailureShown, changeIconTextButtons, containsShape, ensurePicker, failureRetry, findControls, headerIconTrigger, headerScope, iconOptions, iconShapesFromPicker, matchesAnyName, optionForIcon, pressedOptions, projectEntryNode, show, svgNodesIn, svgSignature, truthy, visibleText } from './view/tbui-readers.mjs'
import { tilesOf } from './view/board-readers.mjs'

const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const active = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const starting = tbuiProject('p_starting', 'Starting bay', { icon: 'book', status: 'starting' })
const failed = tbuiProject('p_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const archived = tbuiProject('p_archived', 'Archived bay', { icon: 'flag', archived: true })
const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flask', legacy: true })
const ALL = [DEFAULT, active, starting, failed, archived, legacy]
// The legacy root's page opens on main only from a task row's Project path, so the fixture gives it one open task.
const frameOf = (projects, revision = 1) => tbuiFrame(projects.includes(legacy) ? [openTaskIn(1, legacy)] : [], projects, { revision })
const isNativeButton = (node) => node?.tag === 'button'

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
/** The drawn Home tile of `project`: an open tile, or its entry in the expanded Archived (N) disclosure. */
async function homeEntry(tab, project) {
  if (project.archived) {
    const toggle = archivedDisclosure(tab, 1)
    assert.ok(toggle, 'the Archived disclosure')
    if (!truthy(toggle.props?.['aria-expanded'])) await activate(tab, toggle, 'Archived disclosure')
    return projectEntryNode(tab, project)
  }
  return tilesOf(tab).find((n) => String(n.props?.[V3.hook.project]) === project.id) ?? null
}
/** Open `project`'s page: the archived one from its Archived tile (read-only browsing), any other through openProject. */
async function openPage(tab, project) {
  if (!project.archived) return tab.openProject(project.id)
  await tab.goHome()
  await activate(tab, await homeEntry(tab, project), project.name)
  return undefined
}

export function registerTbuiHomePicker() {
  caseTest('TBUI-HOME-PICKER-GONE-EP-01', 'no Home tile offers an icon picker; the Project page avatar changes the icon in every state', '(rewritten, taskboard-project-entry: was the Home tile picker) EP over lifecycle states (Default, active, starting, start-failed, legacy, archived): the Home tile or Archived entry is one native button with no change-icon trigger, no aria-controls/aria-expanded picker trigger and no option buttons inside it, and pressing the tile never opens a picker; the Project page avatar trigger opens the six-option picker there and a choice POSTs project-icon {projectId, icon} once', async (c) => {
    for (const project of ALL) {
      const tab = await boardTab(c, { open: null })
      installPageView(tab)
      await tab.deliver(frameOf(ALL))
      const entry = await homeEntry(tab, project)
      assert.ok(entry && isNativeButton(entry), project.id + ': the Home tile is a native button: ' + show(entry?.tag))
      const inside = findAll([entry], (n) => n !== entry && (n.tag === 'button' || n.props?.role === 'button'))
      assert.deepEqual(inside.map((n) => n.tag), [], project.id + ': no control nested in the tile')
      assert.ok(!matchesAnyName(tab, entry, PATTERN.changeIcon), project.id + ': the tile is not named for changing the icon: ' + show(accessibleName(tab, entry)))
      assert.equal(entry.props?.['aria-controls'], undefined, project.id + ': the tile controls no picker')
      assert.equal(findControls(tab, PATTERN.changeIcon).length, 0, project.id + ': no change-icon trigger anywhere on Home')
      assert.equal(iconOptions(tab).length, 0, project.id + ': no icon option on Home')
      await openPage(tab, project)
      const trigger = headerIconTrigger(tab)
      assert.ok(trigger && isNativeButton(trigger) && accessibleName(tab, trigger).length > 0, project.id + ': the Project page avatar is a named native picker trigger')
      const options = await ensurePicker(tab)
      assert.equal(options.length, TBUI.icons.length, project.id + ': six options under the avatar')
      const target = project.icon === 'folder' ? 'rocket' : 'folder'
      tab.answer(TBUI.route.icon, () => okJson({ project: { ...project, icon: target } }))
      const before = tab.fetches().length
      await activate(tab, optionForIcon(tab, target), project.id + ' ' + target)
      assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: project.id, icon: target } }], project.id + ': one icon POST')
    }
  })

  caseTest('TBUI-HOME-PICKER-GONE-ST-01', 'an icon changed on the Project page shows live on the Home tile', '(rewritten, taskboard-project-entry) ST: the avatar picker on Alpha\'s page POSTs flag; the next frame updates the avatar, syncProjects(board.projects) and, back on main\'s Home, Alpha\'s tile glyph, with no request from Home', async (c) => {
    const tab = await boardTab(c, { open: null })
    const pageView = installPageView(tab)
    await tab.deliver(frameOf([DEFAULT, active]))
    await tab.openProject(active.id)
    await ensurePicker(tab)
    const shapes = iconShapesFromPicker(tab)
    tab.answer(TBUI.route.icon, () => okJson({ project: { ...active, icon: 'flag' } }))
    await activate(tab, optionForIcon(tab, 'flag'), 'flag')
    const changed = patchedFrame(tab, active.id, { icon: 'flag' }, 2)
    await tab.deliver(changed)
    assert.ok(containsShape(tab, headerScope(tab, active.name), shapes.flag), 'the avatar shows flag')
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'syncProjects gets the live board.projects')
    await tab.goHome()
    const from = tab.fetches().length
    const tile = await homeEntry(tab, active)
    assert.ok(containsShape(tab, tile, shapes.flag) && !containsShape(tab, tile, shapes.rocket), 'the Home tile shows flag, not rocket')
    assert.equal(tab.fetches().length, from, 'Home sends no request')
    assert.ok(visibleText(tab, tile).includes(active.name), 'the tile keeps its name')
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
