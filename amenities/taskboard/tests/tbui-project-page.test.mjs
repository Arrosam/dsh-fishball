// TBUI Project page: header strip and states, Default exclusions, icon picker and live sync, rename, write
// failures/retry and focus. Written from the TBUI requirements and design contract, not client internals.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, HOOK, V3 } from './view/constants.mjs'
import { boardTab, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { TBUI_DEFAULT, callShape, callsTo, installPageView, okJson, openTaskIn, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, accessibleName, activate, activeElementIs, archiveDialog, archivedDisclosure, assertFailureShown, buttonsIn, cancelIn, changeIconTextButtons, confirmArchiveIn, containsShape, dialogs, emptyHeaderPlaceholders, ensurePicker, failureRetry, findControls, headerIconTrigger, headerScope, iconOptions, iconShapesFromPicker, isDisabled, norm, openOverflow, optionForIcon, overflowControl, parentMap, pressedOptions, projectEntryNode, projectStateChip, renameProject, show, stateChips, statusLines, titleActions, truthy, visibleIn, visibleText } from './view/tbui-readers.mjs'

const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const beta = tbuiProject('p_beta', 'Beta bench', { parent: alpha, icon: 'flag', running: false })
const gamma = tbuiProject('p_gamma', 'Gamma desk', { parent: alpha, icon: 'book', running: false })
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const PROJECTS = [DEFAULT, alpha, beta, gamma]
const frame = (projects = PROJECTS, tasks = [], revision = 1) => tbuiFrame(tasks, projects, { revision })
const patch = (tab, id, change, revision) => patchedFrame(tab, id, change, revision)
const withoutRunning = (view, id) => ({ ...view, projects: view.projects.map((p) => { if (p.id !== id) return p; const { running, ...rest } = p; return rest }) })

async function atPage(c, projectId, { frameValue = frame(), options = {} } = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(frameValue)
  await tab.openProject(projectId)
  return { tab, pageView }
}

async function openArchivedPage(tab, project, count = 1) {
  const home = tab.byAttr(V3.hook.crumb, V3.home)[0]
  if (home) await tab.press(home, 'Home')
  const toggle = archivedDisclosure(tab, count)
  assert.ok(toggle, 'the Archived disclosure')
  if (!truthy(toggle.props?.['aria-expanded'])) await activate(tab, toggle, 'Archived disclosure')
  const entry = projectEntryNode(tab, project)
  assert.ok(entry, 'archived entry for ' + project.name)
  if (typeof entry.props?.onClick === 'function') await tab.press(entry, project.name)
  else {
    const control = findControls(tab, [new RegExp(project.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')], { root: entry })[0] ?? controlsIn(entry)[0]
    assert.ok(control, 'a control to open ' + project.name)
    await activate(tab, control, project.name)
  }
}
const controlsIn = (root) => findAll([root], (n) => n.tag === 'button' || n.props?.role === 'button' || n.props?.role === 'menuitem')

export function registerTbuiProjectPage() {
  caseTest('TBUI-PAGE-DT-01', 'state chip decision table and strip', 'A non-Default Project strip shows its icon avatar trigger, live Project name, a text state chip and Open Project session; the header renders no separate Change icon text button and no empty actions placeholder; the avatar has an accessible name and toggles the icon picker open and closed; the chip derives: archived wins over everything, starting -> Starting, start-failed -> Start failed, active+running -> Running, active+not-running -> Idle, active with running missing may show Active; state changes follow live frames', async (c) => {
    // An open task in Alpha: main's board reaches Alpha's page through its row; Alpha's own Project-session board no
    // longer offers Open Project session for Alpha itself (taskboard-child-persistence B1).
    const { tab } = await atPage(c, alpha.id, { frameValue: frame(PROJECTS, [openTaskIn(1, alpha)]) })
    const strip = () => headerScope(tab, alpha.name)
    const chip = () => projectStateChip(tab, alpha.name).map((n) => norm(textOf(n)))
    assert.ok(strip(), 'the Project header strip')
    const text = visibleText(tab, strip())
    assert.ok(text.includes(alpha.name), 'live Project name in the strip: ' + show(text))
    assert.deepEqual(chip(), [TBUI.state.running], 'active + running')
    const open = findControls(tab, PATTERN.openSession, { enabledOnly: true }).filter((n) => n.tag === 'button')
    assert.equal(open.length, 1, 'one native Open Project session button')
    const trigger = headerIconTrigger(tab)
    assert.ok(trigger, 'a native header icon avatar trigger')
    assert.equal(headerIconTrigger(tab), trigger, 'one header icon avatar trigger')
    assert.ok(!isDisabled(trigger), 'header icon avatar trigger is enabled')
    assert.ok(accessibleName(tab, trigger).length > 0, 'header icon avatar trigger has an accessible name')
    assert.equal(changeIconTextButtons(tab, strip()).length, 0, 'no separate Change icon text button in the Project header')
    assert.deepEqual(emptyHeaderPlaceholders(tab, strip()), [], 'no empty actions placeholder in the Project header')
    const opened = await ensurePicker(tab)
    assert.equal(opened.length, TBUI.icons.length, 'header icon avatar opens the six-option picker')
    const openTrigger = headerIconTrigger(tab)
    assert.ok(openTrigger, 'header icon avatar trigger while the picker is open')
    await activate(tab, openTrigger, 'close header icon picker')
    assert.equal(iconOptions(tab).length, 0, 'header icon avatar toggles the picker closed')
    assert.equal(changeIconTextButtons(tab, strip()).length, 0, 'still no separate Change icon text button in the Project header')
    await ensurePicker(tab)
    const shapes = iconShapesFromPicker(tab)
    assert.ok(shapes.rocket && containsShape(tab, strip(), shapes.rocket), 'the strip avatar renders the Project icon')
    await tab.deliver(patch(tab, alpha.id, { running: false }, 2))
    assert.deepEqual(chip(), [TBUI.state.idle], 'active + not running')
    await tab.deliver(withoutRunning(patch(tab, alpha.id, { running: false }, 3), alpha.id))
    assert.ok([TBUI.state.active, TBUI.state.idle].includes(chip()[0]), 'active with running missing may show Active: ' + show(chip()))
    await tab.deliver(patch(tab, alpha.id, { projectSessionStatus: 'starting', running: true }, 4))
    assert.deepEqual(chip(), [TBUI.state.starting], 'starting')
    await tab.deliver(patch(tab, alpha.id, { projectSessionStatus: 'start-failed', running: true }, 5))
    assert.deepEqual(chip(), [TBUI.state.startFailed], 'start-failed')
    await tab.deliver(patch(tab, alpha.id, { projectSessionStatus: 'active', running: true, archived: true }, 6))
    assert.deepEqual(chip(), [TBUI.state.archived], 'archived wins over active+running')
    await tab.deliver(patch(tab, alpha.id, { projectSessionStatus: 'start-failed', running: false, archived: true }, 7))
    assert.deepEqual(chip(), [TBUI.state.archived], 'archived wins over start-failed')
    await tab.deliver(patch(tab, alpha.id, { projectSessionStatus: 'active', running: false, archived: false }, 8))
    assert.deepEqual(chip(), [TBUI.state.idle], 'back to Idle live')
  })

  caseTest('TBUI-PAGE-EP-DEFAULT', 'Default Project page', 'Default Project has no session strip/state chip, no Open Project session, no Archive/Unarchive/Delete, no Start with brief, no separate Change icon text button and no empty actions placeholder; its icon avatar trigger has an accessible name and toggles the picker; its icon picker saves project-icon for p_default and its name is editable, both updating live from frames and syncing fishballPageView.syncProjects(board.projects)', async (c) => {
    const { tab, pageView } = await atPage(c, DEFAULT.id, { frameValue: frame(PROJECTS, []) })
    assert.equal(findControls(tab, PATTERN.openSession).length, 0, 'no Open Project session')
    for (const group of [PATTERN.archive, PATTERN.unarchive, PATTERN.startWithBrief, PATTERN.retryStart]) assert.equal(findControls(tab, group).length, 0, 'no Default action ' + show(group))
    const scope = headerScope(tab, DEFAULT.name)
    assert.ok(scope, 'Default header meta scope')
    assert.deepEqual(stateChips(tab, scope).map((n) => norm(textOf(n))), [], 'no state chip on Default')
    assert.ok(!visibleText(tab).includes(TBUI.state.unavailable), 'Default is not Unavailable')
    assert.equal(findControls(tab, PATTERN.delete).length, 0, 'no Delete directly')
    assert.equal(changeIconTextButtons(tab, scope).length, 0, 'no separate Change icon text button in the Default header')
    assert.deepEqual(emptyHeaderPlaceholders(tab, scope), [], 'Default header leaves no empty actions placeholder')
    const trigger = headerIconTrigger(tab)
    assert.ok(trigger, 'Default header icon avatar trigger')
    assert.ok(accessibleName(tab, trigger).length > 0, 'Default header icon avatar trigger has an accessible name')
    assert.notEqual(accessibleName(tab, trigger), TBUI.label.removedChangeIcon, 'Default header icon avatar is not the removed text button')
    const more = overflowControl(tab)
    if (more) {
      await activate(tab, more, 'Default overflow')
      assert.equal(findControls(tab, PATTERN.delete).length, 0, 'no Delete in any Default menu')
    }
    const options = await ensurePicker(tab)
    assert.equal(options.length, TBUI.icons.length, 'six icon options on Default')
    await activate(tab, headerIconTrigger(tab), 'close Default icon picker')
    assert.equal(iconOptions(tab).length, 0, 'Default icon avatar toggles the picker closed')
    await ensurePicker(tab)
    tab.answer(TBUI.route.icon, (call) => okJson({ project: { ...DEFAULT, icon: call.json().icon } }))
    const before = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'flag'), 'flag icon')
    const iconCalls = callsTo(tab, TBUI.route.icon, before)
    assert.deepEqual(iconCalls.map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: TBUI.defaultId, icon: 'flag' } }], 'Default icon POST')
    const afterIcon = patch(tab, DEFAULT.id, { icon: 'flag' }, 2)
    const shapes = await (async () => { await ensurePicker(tab); return iconShapesFromPicker(tab) })()
    await tab.deliver(afterIcon)
    assert.deepEqual(pressedOptions(tab).map((n) => optionForIcon(tab, 'flag') === n), [true], 'flag becomes the pressed option')
    assert.ok(containsShape(tab, headerScope(tab, DEFAULT.name) ?? tab.tree().find((n) => n?.props), shapes.flag), 'Default header shows flag')
    assert.deepEqual(pageView.syncCalls.at(-1), afterIcon.projects, 'syncProjects receives the live board.projects after icon change')
    const newName = 'fbtest default renamed'
    const renameCallsBefore = callsTo(tab, TBUI.route.rename).length
    tab.answer(TBUI.route.rename, () => okJson({ project: { ...DEFAULT, name: newName, icon: 'flag' } }))
    await renameProject(tab, DEFAULT, newName, () => callsTo(tab, TBUI.route.rename).length > renameCallsBefore)
    const renameCalls = callsTo(tab, TBUI.route.rename, 0)
    assert.deepEqual(renameCalls.map(callShape), [{ method: 'POST', path: TBUI.route.rename, body: { projectId: TBUI.defaultId, name: newName } }], 'Default rename POST')
    const afterRename = patch(tab, DEFAULT.id, { name: newName, project_path: newName }, 3)
    await tab.deliver(afterRename)
    assert.ok(visibleText(tab).includes(newName), 'Default live name updates from the frame')
    assert.deepEqual(pageView.syncCalls.at(-1), afterRename.projects, 'syncProjects receives the renamed Default')
    assert.equal(findControls(tab, PATTERN.openSession).length, 0, 'still no Open session after rename')
  })

  caseTest('TBUI-PAGE-ICON-EP-01', 'picker accessibility and live icon change', 'The picker has six native button options with distinct non-empty accessible names and aria-pressed true only for the current icon, each drawing a distinct SVG; choosing flag immediately POSTs project-icon {projectId, icon} once with the canonical id, the frame updates picker avatar and Home tile live, syncProjects receives board.projects, and the Project folder rows show their own Project icon', async (c) => {
    const { tab, pageView } = await atPage(c, alpha.id, { frameValue: frame(PROJECTS, [], 1) })
    const headerTrigger = headerIconTrigger(tab)
    assert.ok(headerTrigger && accessibleName(tab, headerTrigger).length > 0, 'header icon avatar trigger has an accessible name')
    assert.equal(changeIconTextButtons(tab, headerScope(tab, alpha.name) ?? tab.tree()).length, 0, 'no separate Change icon text button in the Project header')
    const options = await ensurePicker(tab)
    assert.equal(options.length, TBUI.icons.length, 'six icon options')
    assert.ok(options.every((n) => n.tag === 'button'), 'options are native buttons')
    const names = options.map((n) => norm(textOf(n)) || n.props?.['aria-label'] || '')
    const access = options.map((n) => { const labelled = n.props?.['aria-label']; return norm(labelled || textOf(n)) })
    assert.ok(access.every((name) => name.length > 0), 'every option has an accessible name: ' + show(access))
    assert.equal(new Set(access).size, TBUI.icons.length, 'distinct option names: ' + show(access))
    const shapes = iconShapesFromPicker(tab)
    assert.equal(Object.keys(shapes).length, TBUI.icons.length, 'six rendered SVGs')
    assert.equal(new Set(Object.values(shapes)).size, TBUI.icons.length, 'six distinct SVG shapes: ' + show(shapes))
    assert.deepEqual(pressedOptions(tab).map((n) => n === optionForIcon(tab, 'rocket')), [true], 'only the current icon rocket is pressed')
    const folder = tab.folder(beta.id)
    const folder2 = tab.folder(gamma.id)
    assert.ok(folder && folder2, 'child folder rows')
    assert.ok(containsShape(tab, folder, shapes.flag), 'Beta folder row shows flag')
    assert.ok(containsShape(tab, folder2, shapes.book), 'Gamma folder row shows book')
    assert.ok(containsShape(tab, headerScope(tab, alpha.name), shapes.rocket), 'header avatar shows rocket')
    assert.equal(isDisabled(optionForIcon(tab, 'flag')), false, 'flag option enabled')
    tab.answer(TBUI.route.icon, () => okJson({ project: { ...alpha, icon: 'flag' } }))
    const before = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'flag'), 'flag icon')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: alpha.id, icon: 'flag' } }], 'one immediate project-icon POST')
    assert.deepEqual(tab.fetches().slice(before).map((call) => call.path), [TBUI.route.icon], 'no other request on icon selection')
    const changed = patch(tab, alpha.id, { icon: 'flag' }, 2)
    await tab.deliver(changed)
    assert.deepEqual(pressedOptions(tab).map((n) => n === optionForIcon(tab, 'flag')), [true], 'flag is pressed after the frame')
    assert.ok(containsShape(tab, headerScope(tab, alpha.name), shapes.flag), 'header avatar updates to flag from the frame')
    assert.deepEqual(pageView.syncCalls.at(-1), changed.projects, 'syncProjects gets the new board.projects')
    // taskboard-project-entry: Alpha's page is on its own Project session's board (rooted there, no Home); main shows the tile.
    await tab.goHome()
    const tile = projectEntryNode(tab, alpha)
    assert.ok(tile, 'Alpha Home tile')
    assert.ok(containsShape(tab, tile, shapes.flag), 'Home tile shows the live flag icon')
  })

  caseTest('TBUI-PAGE-ICON-ST-01', 'icon change in every lifecycle state and refusal', 'Every non-Default lifecycle state (active, starting, start-failed, archived, legacy) and Default keeps the six-option picker enabled and POSTs the selected icon; only a server project-deleting refusal fails, showing its lowercase canonical code and a Retry action that re-sends the same request and recovers on the next frame', async (c) => {
    const states = [
      tbuiProject('p_state_active', 'State active', { icon: 'folder', running: false }),
      tbuiProject('p_state_starting', 'State starting', { icon: 'flag', status: 'starting' }),
      tbuiProject('p_state_failed', 'State failed', { icon: 'rocket', status: 'start-failed' }),
      tbuiProject('p_state_archived', 'State archived', { icon: 'book', archived: true }),
      tbuiProject('p_state_legacy', 'State legacy', { icon: 'wrench', legacy: true }),
      tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'flask' }),
    ]
    for (const project of states) {
      const projects = [DEFAULT, project]
      const tab = await boardTab(c, { open: null })
      const pageView = installPageView(tab)
      // A legacy root's page opens on main only from a task row's Project path (taskboard-project-entry).
      await tab.deliver(frame(projects, project.id !== TBUI.defaultId && project.projectSessionId === null ? [openTaskIn(1, project)] : []))
      const archived = Boolean(project.archived)
      if (project.id === TBUI.defaultId) await tab.openProject(project.id)
      else if (archived) await openArchivedPage(tab, project, 1)
      else await tab.openProject(project.id)
      const headerTrigger = headerIconTrigger(tab)
      assert.ok(headerTrigger && accessibleName(tab, headerTrigger).length > 0, project.id + ': header icon avatar trigger has an accessible name')
      assert.equal(changeIconTextButtons(tab, headerScope(tab, project.name) ?? tab.tree()).length, 0, project.id + ': no separate Change icon text button in the Project header')
      const options = await ensurePicker(tab)
      assert.equal(options.length, TBUI.icons.length, project.id + ': six options in the picker')
      const target = project.icon === 'folder' ? 'rocket' : 'folder'
      const option = optionForIcon(tab, target)
      assert.ok(option, project.id + ': option ' + target)
      assert.equal(isDisabled(option), false, project.id + ': option enabled')
      tab.answer(TBUI.route.icon, () => okJson({ project: { ...project, icon: target } }))
      const before = tab.fetches().length
      await activate(tab, option, project.id + ' ' + target)
      assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: project.id, icon: target } }], project.id + ': icon POST')
      assert.ok(pageView, 'page service present')
    }
    // Server refusal project-deleting: line + Retry, same request re-sent, then recovery from frame.
    const { tab } = await atPage(c, alpha.id, { frameValue: frame(PROJECTS, []) })
    await ensurePicker(tab)
    const answer = [refused(TBUI.code.deleting), okJson({ project: { ...alpha, icon: 'flask' } })]
    tab.answer(TBUI.route.icon, () => answer.shift() ?? okJson({ project: { ...alpha, icon: 'flask' } }))
    const before = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'flask'), 'flask icon refused')
    assert.equal(callsTo(tab, TBUI.route.icon, before).length, 1, 'one failed POST')
    assertFailureShown(tab, { code: TBUI.code.deleting, label: 'icon refusal' })
    assert.deepEqual(pressedOptions(tab).map((n) => n === optionForIcon(tab, 'rocket')), [true], 'UI keeps the old pressed icon until the frame')
    const retry = failureRetry(tab)
    assert.ok(retry, 'Retry control')
    await activate(tab, retry, 'Retry icon')
    const calls = callsTo(tab, TBUI.route.icon, before)
    assert.equal(calls.length, 2, 'Retry re-sends the icon request')
    assert.deepEqual(calls.map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: alpha.id, icon: 'flask' } }, { method: 'POST', path: TBUI.route.icon, body: { projectId: alpha.id, icon: 'flask' } }], 'Retry sends the same body')
    const changed = patch(tab, alpha.id, { icon: 'flask' }, 2)
    await tab.deliver(changed)
    assert.deepEqual(pressedOptions(tab).map((n) => n === optionForIcon(tab, 'flask')), [true], 'recovered on the next frame')
  })

  caseTest('TBUI-PAGE-RENAME-ST-01', 'rename live and failure', 'Editing a Project name POSTs project/rename {projectId, name} with the canonical id, updates the page and Home tile live from the frame and calls fishballPageView.syncProjects(board.projects); a project-name-taken refusal shows its lowercase code and Retry re-sends the same body with no partial update', async (c) => {
    const { tab, pageView } = await atPage(c, alpha.id, { frameValue: frame(PROJECTS, [], 1) })
    const newName = 'fbtest alpha renamed'
    tab.answer(TBUI.route.rename, () => okJson({ project: { ...alpha, name: newName } }))
    const before = tab.fetches().length
    await renameProject(tab, alpha, newName, () => callsTo(tab, TBUI.route.rename, before).length > 0)
    assert.deepEqual(callsTo(tab, TBUI.route.rename, before).map(callShape), [{ method: 'POST', path: TBUI.route.rename, body: { projectId: alpha.id, name: newName } }], 'rename POST')
    const renamed = patch(tab, alpha.id, { name: newName, project_path: newName }, 2)
    await tab.deliver(renamed)
    assert.ok(visibleText(tab).includes(newName), 'page shows the live name')
    assert.ok(!visibleText(tab).includes(alpha.name), 'old name gone from the page')
    assert.deepEqual(pageView.syncCalls.at(-1), renamed.projects, 'syncProjects gets renamed board.projects for the conversation header')
    await tab.goHome()
    const tile = projectEntryNode(tab, { ...alpha, name: newName })
    assert.ok(tile && visibleText(tab, tile).includes(newName), 'Home tile shows the live renamed Project')
    assert.ok(!visibleText(tab, tile).includes(alpha.name), 'Home tile no longer shows the old name')
    // Failure and Retry on a fresh page.
    const second = await atPage(c, alpha.id, { frameValue: frame(PROJECTS, [], 1) })
    const rejected = 'fbtest taken name'
    const responses = [refused(TBUI.code.nameTaken), okJson({ project: { ...alpha, name: rejected } })]
    second.tab.answer(TBUI.route.rename, () => responses.shift() ?? okJson({ project: { ...alpha, name: rejected } }))
    const from = second.tab.fetches().length
    await renameProject(second.tab, alpha, rejected, () => callsTo(second.tab, TBUI.route.rename, from).length > 0)
    assertFailureShown(second.tab, { code: TBUI.code.nameTaken, label: 'rename refusal' })
    assert.ok(visibleText(second.tab).includes(alpha.name), 'name unchanged before a frame')
    const retry = failureRetry(second.tab)
    await activate(second.tab, retry, 'Retry rename')
    const calls = callsTo(second.tab, TBUI.route.rename, from)
    assert.equal(calls.length, 2, 'Retry re-sends rename')
    assert.deepEqual(calls.map(callShape), [{ method: 'POST', path: TBUI.route.rename, body: { projectId: alpha.id, name: rejected } }, { method: 'POST', path: TBUI.route.rename, body: { projectId: alpha.id, name: rejected } }], 'same rename body on retry')
    const renamed2 = patch(second.tab, alpha.id, { name: rejected, project_path: rejected }, 2)
    await second.tab.deliver(renamed2)
    assert.ok(visibleText(second.tab).includes(rejected), 'recovered rename from the next frame')
  })
}

registerTbuiProjectPage()
