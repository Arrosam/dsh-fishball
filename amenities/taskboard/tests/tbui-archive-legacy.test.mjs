// TBUI archive/unarchive/delete/start-failed/legacy UI: primary Archive + confirmation, overflow/archived Delete,
// read-only archived page, optional unarchive instruction, failure/retry lines, legacy Start with brief.
// Written from the TBUI requirements and design contract, not client internals.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, DIR, FIXTURE, HOOK, HOME, Q, V3 } from './view/constants.mjs'
import { boardTab, session, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, accessibleName, activate, activeElementIs, archiveDialog, assertFailureShown, briefFields, cancelIn, changeIconTextButtons, confirmArchiveIn, containsShape, descriptorsOf, dialogs, ensurePicker, failureRetry, findControls, formFields, headerIconTrigger, headerScope, iconOptions, iconShapesFromPicker, inputValue, isDisabled, norm, openBrief, optionForIcon, overflowControl, pressedOptions, projectStateChip, renameProject, show, statusLines, submitBrief, titleActions, truthy, unarchiveInput, visibleIn, visibleText, writeControls } from './view/tbui-readers.mjs'
import { openCompleted, reducedMotion } from './view/board-readers.mjs'

const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const beta = tbuiProject('p_beta', 'Beta bench', { parent: alpha, icon: 'flag', running: false })
const frameOf = (projects, tasks = [], revision = 1, extra = {}) => tbuiFrame(tasks, projects, { revision, ...extra })
const previewOf = (target) => ({ id: target.id, project_path: target.name, project_ids: [target.id], projects: 1, procedure_ids: [], procedures: 0, task_ids: [], tasks: 0, sessions: 0, project_session_ids: [], project_sessions: 0, destination: { id: TBUI.defaultId, project_path: TBUI.defaultName }, confirm_token: 'fbtest-token-' + target.id })
const archivedPreview = (target) => ({ status: TBUI.http.ok, json: { ok: true, revision: 1, preview: previewOf(target) } })

async function activePage(c, project = alpha, projects = [DEFAULT, alpha, beta], options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(frameOf(projects, []))
  await tab.openProject(project.id)
  return { tab, pageView }
}
async function archivedPage(c, { project, child, tasks = [], projects = [], extra = {}, options = {} } = {}) {
  const arch = project ?? tbuiProject('p_arch', 'Archived box', { icon: 'book', archived: true })
  const kid = child ?? tbuiProject('p_arch_child', 'Archived child', { parent: arch, icon: 'flag', archived: true })
  const all = [DEFAULT, alpha, arch, kid, ...projects]
  const tab = await boardTab(c, { open: null, ...options })
  const pageView = installPageView(tab)
  await tab.deliver(frameOf(all, tasks, 1, extra))
  await tab.openProject(arch.id)
  return { tab, pageView, arch, kid }
}
const controlsIn = (tab) => visibleIn(tab).filter((n) => n.tag === 'button' || n.props?.role === 'button' || n.props?.role === 'menuitem')
const taskRow = (tab, n) => tab.byAttr(Q.hook.task, FIXTURE.id(n))[0]

export function registerTbuiArchiveLegacy() {
  caseTest('TBUI-ARCHIVE-ST-01', 'Archive primary, confirmation dialog, cancel/Escape, live archived page and focus', 'Active non-Default Project shows Archive project as a direct native primary action and keeps Delete out of the direct page; the dialog names the Project; Escape and Cancel close without a request (Cancel returns focus near the trigger); confirm POSTs project/archive {projectId} once; the archived frame shows Archived + Unarchive primary, removes Archive, puts Delete directly in the archived danger area, and returns focus to the Project title action', async (c) => {
    const { tab } = await activePage(c, alpha, [DEFAULT, alpha, beta], { dom: true })
    const headerScopeNode = headerScope(tab, alpha.name)
    assert.ok(headerScopeNode, 'active Project header scope')
    assert.equal(changeIconTextButtons(tab, headerScopeNode).length, 0, 'no separate Change icon text button in the active Project header')
    const iconTrigger = headerIconTrigger(tab)
    assert.ok(iconTrigger && iconTrigger.tag === 'button' && accessibleName(tab, iconTrigger).length > 0, 'active Project header icon avatar trigger is a named native button')
    const archiveButton = () => findControls(tab, PATTERN.archive).find((n) => n.tag === 'button' && !isDisabled(n))
    assert.ok(archiveButton(), 'direct native Archive project action')
    assert.equal(findControls(tab, PATTERN.delete).length, 0, 'Delete is not a direct primary action on an active Project')
    assert.equal(archiveButton().tag, 'button', 'Archive is a native button')
    const trigger = archiveButton()
    assert.ok(tab.elementOf(trigger), 'Archive trigger page element')
    tab.elementOf(trigger).focus()
    await activate(tab, trigger, 'Archive project')
    let dialog = archiveDialog(tab, alpha.name)
    assert.ok(dialog, 'archive confirmation dialog opens')
    assert.ok(norm(textOf(dialog)).includes(alpha.name), 'dialog names the Project: ' + show(norm(textOf(dialog))))
    assert.equal(findAll([dialog], (n) => n.tag === 'p').length, 0, 'no body paragraph')
    const callsBefore = callsTo(tab, TBUI.route.archive).length
    await activate(tab, cancelIn(tab, dialog), 'Cancel archive')
    assert.equal(archiveDialog(tab, alpha.name), undefined, 'Cancel closes the dialog')
    assert.equal(callsTo(tab, TBUI.route.archive).length, callsBefore, 'Cancel sends no request')
    // taskboard-project-entry: Alpha's page is its Project session's board root, whose title is a plain h2 (no directory).
    const titleHeading = visibleIn(tab).filter((n) => n.tag === 'h2' && norm(textOf(n)) === alpha.name)
    assert.ok(activeElementIs(tab, [archiveButton(), ...titleActions(tab, alpha.name), ...titleHeading].filter(Boolean)) || activeElementIs(tab, [headerScope(tab, alpha.name)].filter(Boolean)), 'focus returns near the trigger after Cancel')
    // Escape closes without a request (native <dialog> cancel, as a browser delivers Escape).
    const trigger2 = archiveButton()
    await activate(tab, trigger2, 'Archive project again')
    dialog = archiveDialog(tab, alpha.name)
    assert.ok(dialog, 'dialog reopened')
    const cancel = cancelIn(tab, dialog)
    if (cancel) tab.elementOf(cancel)?.focus?.()
    if (typeof dialog.props?.onCancel === 'function') {
      dialog.props.onCancel({ preventDefault() {}, stopPropagation() {}, currentTarget: dialog, target: dialog })
      await tab.settle()
    } else {
      await tab.keyBubbling(cancel ?? dialog, TBUI.key.escape)
      await tab.dispatchDocument('keydown', { key: TBUI.key.escape, code: TBUI.key.escape, target: tab.world.dom.body })
    }
    assert.equal(archiveDialog(tab, alpha.name), undefined, 'Escape closes the dialog')
    assert.equal(callsTo(tab, TBUI.route.archive).length, callsBefore, 'Escape sends no request')
    // Confirm posts once and updates from the frame.
    await activate(tab, archiveButton(), 'Archive project confirm flow')
    dialog = archiveDialog(tab, alpha.name)
    const confirm = confirmArchiveIn(tab, dialog)
    assert.ok(confirm && confirm.tag === 'button', 'confirm Archive project native button in the dialog')
    tab.elementOf(confirm).focus()
    let responses = [okJson({ projectId: alpha.id, sessions: ['session-fishball-project-p_alpha'] })]
    tab.answer(TBUI.route.archive, () => responses.shift() ?? okJson({ projectId: alpha.id, sessions: [] }))
    const from = tab.fetches().length
    await activate(tab, confirm, 'Confirm Archive project')
    assert.deepEqual(callsTo(tab, TBUI.route.archive, from).map(callShape), [{ method: 'POST', path: TBUI.route.archive, body: { projectId: alpha.id } }], 'one archive POST {projectId}')
    const archivedFrame = frameOf([DEFAULT, { ...alpha, archived: true }, { ...beta, archived: true }], [], 2)
    await tab.deliver(archivedFrame)
    assert.deepEqual(projectStateChip(tab, alpha.name).map((n) => norm(textOf(n))), [TBUI.state.archived], 'state becomes Archived')
    assert.ok(findControls(tab, PATTERN.unarchive).some((n) => n.tag === 'button'), 'Unarchive project primary control appears')
    assert.equal(findControls(tab, PATTERN.archive).filter((n) => n.tag === 'button').length, 0, 'Archive project action is gone')
    assert.ok(findControls(tab, PATTERN.delete).some((n) => n.tag === 'button' || n.props?.role === 'menuitem'), 'Delete danger action visible in the archived area')
    assert.ok(activeElementIs(tab, titleActions(tab, alpha.name)), 'focus returns to the Project title action after archive succeeds: ' + show(dialogs(tab).length))
  })

  caseTest('TBUI-ARCHIVE-EP-01', 'archive failure line, canonical lowercase code and Retry', 'A refused archive shows its lowercase canonical code and a Retry action without pretending the Project is archived; Retry re-sends the same archive request and the next frame recovers; a network failure also shows an error line and Retry that re-sends', async (c) => {
    const { tab } = await activePage(c)
    const answer = [refused(TBUI.code.deleting), okJson({ projectId: alpha.id, sessions: [] })]
    tab.answer(TBUI.route.archive, () => answer.shift() ?? okJson({ projectId: alpha.id, sessions: [] }))
    const openArchive = async () => {
      await activate(tab, findControls(tab, PATTERN.archive).find((n) => n.tag === 'button'), 'Archive project')
      const dialog = archiveDialog(tab, alpha.name)
      assert.ok(dialog, 'confirmation dialog')
      await activate(tab, confirmArchiveIn(tab, dialog), 'Confirm Archive')
    }
    const from = tab.fetches().length
    await openArchive()
    assert.equal(callsTo(tab, TBUI.route.archive, from).length, 1, 'one failed archive POST')
    assertFailureShown(tab, { code: TBUI.code.deleting, label: 'archive refusal' })
    assert.deepEqual(projectStateChip(tab, alpha.name).map((n) => norm(textOf(n))), [TBUI.state.running], 'Project still active after a failed archive')
    await activate(tab, failureRetry(tab), 'Retry archive')
    const calls = callsTo(tab, TBUI.route.archive, from)
    assert.equal(calls.length, 2, 'Retry re-sends archive')
    assert.deepEqual(calls.map(callShape), [{ method: 'POST', path: TBUI.route.archive, body: { projectId: alpha.id } }, { method: 'POST', path: TBUI.route.archive, body: { projectId: alpha.id } }], 'same archive body on Retry')
    await tab.deliver(frameOf([DEFAULT, { ...alpha, archived: true }, { ...beta, archived: true }], [], 2))
    assert.deepEqual(projectStateChip(tab, alpha.name).map((n) => norm(textOf(n))), [TBUI.state.archived], 'recovered on the next frame')
    // Network failure also shows an error line + Retry.
    const second = await activePage(c)
    let fail = true
    second.tab.answer(TBUI.route.archive, () => { if (fail) { fail = false; return 'reject' } return okJson({ projectId: alpha.id, sessions: [] }) })
    await activate(second.tab, findControls(second.tab, PATTERN.archive).find((n) => n.tag === 'button'), 'Archive project')
    const dialog = archiveDialog(second.tab, alpha.name)
    await activate(second.tab, confirmArchiveIn(second.tab, dialog), 'Confirm Archive')
    assert.ok(statusLines(second.tab).length > 0 || /not done|failed|error|try again|could not/i.test(visibleText(second.tab)), 'network error line shown')
    assert.ok(failureRetry(second.tab), 'Retry shown on network failure')
    const from2 = second.tab.fetches().length
    await activate(second.tab, failureRetry(second.tab), 'Retry archive after network failure')
    assert.equal(callsTo(second.tab, TBUI.route.archive, from2).filter((call) => call.method === 'POST').length, 1, 'Retry sends archive again')
  })

  caseTest('TBUI-DELETE-ST-01', 'Delete placement and preview/confirm, start-failed Retry start', 'Active Projects keep Delete only in the overflow menu and still call the existing preview then confirm delete routes; archived Projects put Delete directly in the archived danger area; start-failed Projects show Retry start (POST project/start {projectId} only) and Delete in the overflow, with failure line + Retry on a refused start', async (c) => {
    // Active Project: overflow Delete -> preview -> cancel, then preview -> confirm.
    const { tab } = await activePage(c)
    assert.equal(findControls(tab, PATTERN.delete).length, 0, 'no direct Delete on an active Project')
    const more = overflowControl(tab)
    assert.ok(more, 'active Project overflow trigger')
    await activate(tab, more, 'Project overflow')
    const deleteItems = findControls(tab, PATTERN.delete)
    assert.ok(deleteItems.length >= 1, 'Delete appears in the overflow menu')
    const previews = []
    tab.answer(TBUI.route.delete, (call) => {
      previews.push(call.json())
      return call.json()?.confirm_token ? { status: 200, json: { ok: true, revision: 2, deleted: { operation_id: 'fbtest-op', id: alpha.id, project_path: alpha.name, removed_project_ids: [alpha.id], task_ids: [], destination: previewOf(alpha).destination, sessions: [] } } } : archivedPreview(alpha)
    })
    await activate(tab, deleteItems[0], 'Delete from overflow')
    assert.deepEqual(previews, [{ id: alpha.id }], 'overflow Delete asks for the existing delete preview')
    const dialog = () => tab.byAttr(V3.hook.deleteDialog)[0]
    assert.ok(dialog(), 'existing delete dialog opens')
    assert.ok(norm(textOf(dialog())).includes(alpha.name), 'delete dialog names the Project')
    await activate(tab, cancelIn(tab, dialog()) ?? tab.action(V3.action.cancel, [dialog()])[0], 'Cancel delete')
    assert.equal(dialog(), undefined, 'delete dialog closes on cancel')
    assert.equal(previews.length, 1, 'Cancel sends no confirm')
    await activate(tab, overflowControl(tab), 'Project overflow again')
    await activate(tab, findControls(tab, PATTERN.delete).find((n) => n.tag === 'button' || n.props?.role === 'menuitem'), 'Delete from overflow again')
    const confirm = tab.action(V3.action.confirmDelete, [dialog()])[0]
    assert.ok(confirm, 'existing confirm Delete control')
    await activate(tab, confirm, 'Confirm delete')
    assert.deepEqual(previews.at(-1), { id: alpha.id, confirm_token: 'fbtest-token-' + alpha.id }, 'confirm posts the existing preview token')
    assert.deepEqual(previews.slice(0, 2), [{ id: alpha.id }, { id: alpha.id }], 'two previews (first cancelled, second confirmed)')
    assert.equal(previews.length, 3, 'two previews and one confirm')
    // Archived: Delete danger action directly in the archived area.
    const archivedRun = await archivedPage(c)
    const aTab = archivedRun.tab
    const aDelete = findControls(aTab, PATTERN.delete).filter((n) => n.tag === 'button' && !isDisabled(n))
    assert.ok(aDelete.length >= 1, 'archived Project shows Delete as a direct danger action')
    const calls = []
    aTab.answer(TBUI.route.delete, (call) => { calls.push(call.json()); return archivedPreview(archivedRun.arch) })
    await activate(aTab, aDelete[0], 'Archived Delete')
    assert.deepEqual(calls, [{ id: archivedRun.arch.id }], 'archived Delete uses the existing preview route')
    assert.ok(aTab.byAttr(V3.hook.deleteDialog)[0], 'archived Delete opens the existing preview dialog')
    assert.ok(findControls(aTab, PATTERN.unarchive, { root: aTab.tree() }).some((n) => n.tag === 'button'), 'Unarchive remains the archived primary action')
    // Start-failed: Retry start direct, Delete in overflow, Archive absent.
    const failed = tbuiProject('p_failed', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
    const runStartFailed = async (c2, startAnswer) => {
      const sTab = await boardTab(c2, { open: null })
      const pv = installPageView(sTab)
      await sTab.deliver(frameOf([DEFAULT, failed], []))
      await sTab.openProject(failed.id)
      sTab.answer(TBUI.route.start, startAnswer)
      return { sTab, pv }
    }
    const { sTab } = await runStartFailed(c, () => okJson({ project: { ...failed, projectSessionStatus: 'active' } }))
    assert.deepEqual(projectStateChip(sTab, failed.name).map((n) => norm(textOf(n))), [TBUI.state.startFailed], 'Start failed state chip')
    assert.equal(changeIconTextButtons(sTab, headerScope(sTab, failed.name) ?? sTab.tree()).length, 0, 'no separate Change icon text button in the start-failed Project header')
    const failedIconTrigger = headerIconTrigger(sTab)
    assert.ok(failedIconTrigger && accessibleName(sTab, failedIconTrigger).length > 0, 'start-failed Project header icon avatar trigger is named')
    const retryStart = findControls(sTab, PATTERN.retryStart).find((n) => n.tag === 'button')
    assert.ok(retryStart && !isDisabled(retryStart), 'Retry start native button')
    assert.equal(findControls(sTab, PATTERN.archive).filter((n) => n.tag === 'button').length, 0, 'no Archive action for start-failed')
    assert.equal(findControls(sTab, PATTERN.delete).length, 0, 'Delete not direct on start-failed')
    await activate(sTab, overflowControl(sTab), 'start-failed overflow')
    assert.ok(findControls(sTab, PATTERN.delete).some((n) => n.tag === 'button' || n.props?.role === 'menuitem'), 'Delete lives in the start-failed overflow')
    await activate(sTab, overflowControl(sTab), 'close overflow')
    const from = sTab.fetches().length
    await activate(sTab, findControls(sTab, PATTERN.retryStart)[0], 'Retry start')
    const startCalls = callsTo(sTab, TBUI.route.start, from)
    assert.deepEqual(startCalls.map(callShape), [{ method: 'POST', path: TBUI.route.start, body: { projectId: failed.id } }], 'Retry start POSTs only {projectId}')
    const recovered = frameOf([DEFAULT, failed], [], 2)
    await sTab.deliver({ ...recovered, projects: recovered.projects.map((p) => p.id === failed.id ? { ...p, projectSessionStatus: 'active', running: false } : p) })
    assert.deepEqual(projectStateChip(sTab, failed.name).map((n) => norm(textOf(n))), [TBUI.state.idle], 'retry start recovers to Idle on the next frame')
    assert.equal(findControls(sTab, PATTERN.retryStart).length, 0, 'Retry start disappears after recovery')
    // Refused Retry start -> lowercase code line + Retry that re-sends the same request.
    const responses = [refused(TBUI.code.deleting), okJson({ project: { ...failed, projectSessionStatus: 'active' } })]
    const second = await runStartFailed(c, () => responses.shift() ?? okJson({ project: { ...failed, projectSessionStatus: 'active' } }))
    const from2 = second.sTab.fetches().length
    await activate(second.sTab, findControls(second.sTab, PATTERN.retryStart).find((n) => n.tag === 'button'), 'Retry start refused')
    assertFailureShown(second.sTab, { code: TBUI.code.deleting, label: 'start refusal' })
    await activate(second.sTab, failureRetry(second.sTab), 'Retry start after refusal')
    const calls2 = callsTo(second.sTab, TBUI.route.start, from2)
    assert.equal(calls2.length, 2, 'Retry start re-sent')
    assert.deepEqual(calls2.map(callShape), [{ method: 'POST', path: TBUI.route.start, body: { projectId: failed.id } }, { method: 'POST', path: TBUI.route.start, body: { projectId: failed.id } }], 'same start body on Retry')
  })

  caseTest('TBUI-ARCHIVED-EP-01', 'archived read-only page, editable metadata', 'An archived Project page shows the read-only banner + Unarchive project primary and optional instruction input; tasks and summary stay visible, but no task Drop/Approve/Reopen owner write control and no procedure library edit is available; icon and name remain editable (project-icon and project/rename work while archived)', async (c) => {
    const review = { id: 'r_fbtest_arch', whatToReview: 'fbtest review', howToVerify: 'fbtest verify', createdAt: 1 }
    const tasks = [
      task(1, { project: tbuiProject('p_arch', 'Archived box', { icon: 'book', archived: true }), status: 'in_progress' }),
      task(2, { project: tbuiProject('p_arch', 'Archived box', { icon: 'book', archived: true }), status: 'awaiting_review', review }),
      task(3, { project: tbuiProject('p_arch', 'Archived box', { icon: 'book', archived: true }), status: 'done' }),
    ]
    const proc = { id: 'pr_fbtest_arch', project_id: 'p_arch', name: 'fbtest archived procedure', stages: [{ steps: [{ name: 'fbtest step', instruction: 'fbtest do', review: false }] }], version: 1, createdAt: 1, updatedAt: 1, scope: null, tasks_using: 1 }
    const run = await archivedPage(c, { tasks, extra: { procedures: [proc] }, options: { media: reducedMotion } })
    const { tab, arch } = run
    assert.deepEqual(projectStateChip(tab, arch.name).map((n) => norm(textOf(n))), [TBUI.state.archived], 'Archived chip')
    const visible = visibleText(tab)
    assert.ok(visible.split(/\s+/).length > 10 && /archiv/i.test(visible), 'read-only archived banner copy shown: ' + show(visible.slice(0, 400)))
    assert.ok(findControls(tab, PATTERN.unarchive).some((n) => n.tag === 'button' && !isDisabled(n)), 'Unarchive project primary native control')
    assert.ok(unarchiveInput(tab), 'optional unarchive instruction input')
    // Tasks and summary remain visible.
    await openCompleted(tab)
    for (const n of [1, 2, 3]) assert.ok(taskRow(tab, n), 'task ' + n + ' remains visible on the archived Project page')
    assert.ok(tab.byAttr(HOOK.summary)[0], 'summary remains visible')
    // No task owner write controls.
    assert.deepEqual(writeControls(tab).map((n) => [n.tag, norm(textOf(n))]), [], 'no Drop/Approve/Reopen owner write controls')
    // Icon and name remain editable while archived.
    assert.equal(changeIconTextButtons(tab, headerScope(tab, arch.name) ?? tab.tree()).length, 0, 'no separate Change icon text button in the archived Project header')
    const options = await ensurePicker(tab)
    assert.equal(options.length, TBUI.icons.length, 'picker available while archived')
    const archivedTrigger = headerIconTrigger(tab)
    assert.ok(archivedTrigger && accessibleName(tab, archivedTrigger).length > 0, 'archived Project header icon avatar trigger is named')
    await activate(tab, archivedTrigger, 'close archived header icon picker')
    assert.equal(iconOptions(tab).length, 0, 'archived header icon avatar toggles the picker closed')
    await ensurePicker(tab)
    const shapes = iconShapesFromPicker(tab)
    tab.answer(TBUI.route.icon, () => okJson({ project: { ...arch, icon: 'flag' } }))
    const beforeIcon = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'flag'), 'Archived icon flag')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, beforeIcon).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: arch.id, icon: 'flag' } }], 'archived icon change POSTs')
    await tab.deliver(patchedFrame(tab, arch.id, { icon: 'flag' }, 2))
    assert.deepEqual(pressedOptions(tab).map((n) => n === optionForIcon(tab, 'flag')), [true], 'archived icon updates from frame')
    assert.ok(containsShape(tab, headerScope(tab, arch.name), shapes.flag), 'archived header icon updates')
    const newName = 'fbtest archived renamed'
    tab.answer(TBUI.route.rename, () => okJson({ project: { ...arch, name: newName } }))
    const beforeRename = tab.fetches().length
    await renameProject(tab, arch, newName, () => callsTo(tab, TBUI.route.rename, beforeRename).length > 0)
    assert.deepEqual(callsTo(tab, TBUI.route.rename, beforeRename).map(callShape), [{ method: 'POST', path: TBUI.route.rename, body: { projectId: arch.id, name: newName } }], 'archived rename POSTs')
    const renamed = patchedFrame(tab, arch.id, { name: newName, project_path: newName }, 3)
    await tab.deliver(renamed)
    assert.ok(visibleText(tab).includes(newName), 'archived page shows the live renamed Project')
    assert.deepEqual(projectStateChip(tab, newName).map((n) => norm(textOf(n))), [TBUI.state.archived], 'still archived after rename')
    // No procedure library edits: the library/editor may be reachable read-only or absent, never editable.
    const procsAction = tab.action(DIR.action.procedures)[0] ?? findControls(tab, [/procedures/i]).find((n) => n.tag === 'button')
    if (procsAction) {
      await activate(tab, procsAction, 'Procedures')
      const row = tab.byAttr(DIR.procedure)[0]
      if (row) {
        await activate(tab, row, 'procedure row')
        const editableFields = formFields(tab).filter((f) => !isDisabled(f) && !truthy(f.props?.readOnly) && !truthy(f.props?.readonly))
        assert.deepEqual(editableFields.map((f) => [f.tag, norm(textOf(f))]), [], 'no editable procedure fields on an archived Project')
        const mutating = controlsIn(tab).filter((n) => !isDisabled(n) && [n.props?.['aria-label'], norm(textOf(n))].some((v) => typeof v === 'string' && /^(save|add|new|delete|remove|edit|create)\b/i.test(v)))
        assert.deepEqual(mutating.map((n) => norm(textOf(n))), [], 'no enabled procedure edit controls')
      }
    }
  })

  caseTest('TBUI-UNARCHIVE-ST-01', 'Unarchive instruction, omission, failure/retry and focus', 'Unarchive project POSTs project/unarchive with the optional nonblank instruction, omits instruction when empty/whitespace, keeps the instruction on failure with a lowercase code line and Retry that re-sends the same body, and after success the archived frame becomes active and focus returns to the Project title action', async (c) => {
    // With instruction: failure retains it, Retry re-sends, success returns focus to the title.
    const run = await archivedPage(c, { options: { dom: true } })
    const { tab, arch } = run
    const input = unarchiveInput(tab)
    assert.ok(input, 'instruction input')
    const instruction = 'fbtest continue the release checklist'
    await tab.type(input, instruction)
    const afterType = unarchiveInput(tab)
    assert.equal(inputValue(afterType), instruction, 'instruction typed')
    const responses = [refused(TBUI.code.deleting, TBUI.http.conflict), okJson({ projectId: arch.id, sessions: ['session-fishball-project-p_arch'] })]
    tab.answer(TBUI.route.unarchive, () => responses.shift() ?? okJson({ projectId: arch.id, sessions: [] }))
    const unarchiveButton = () => findControls(tab, PATTERN.unarchive).find((n) => n.tag === 'button')
    assert.ok(tab.elementOf(unarchiveButton()), 'unarchive trigger page element')
    tab.elementOf(unarchiveButton()).focus()
    const from = tab.fetches().length
    await activate(tab, unarchiveButton(), 'Unarchive project refused')
    assert.deepEqual(callsTo(tab, TBUI.route.unarchive, from).map(callShape), [{ method: 'POST', path: TBUI.route.unarchive, body: { projectId: arch.id, instruction } }], 'unarchive POST with instruction')
    assertFailureShown(tab, { code: TBUI.code.deleting, label: 'unarchive refusal' })
    const kept = unarchiveInput(tab)
    assert.ok(kept, 'instruction input stays after failure')
    assert.equal(inputValue(kept), instruction, 'instruction kept on failure')
    await activate(tab, failureRetry(tab), 'Retry unarchive')
    const calls = callsTo(tab, TBUI.route.unarchive, from)
    assert.equal(calls.length, 2, 'Retry re-sends unarchive')
    assert.deepEqual(calls.map(callShape), [{ method: 'POST', path: TBUI.route.unarchive, body: { projectId: arch.id, instruction } }, { method: 'POST', path: TBUI.route.unarchive, body: { projectId: arch.id, instruction } }], 'same unarchive body on Retry')
    const activeFrame = { ...tab.view, revision: 2, projects: tab.view.projects.map((p) => (p.id === arch.id || p.id === run.kid.id) ? { ...p, archived: false } : p) }
    await tab.deliver(activeFrame)
    assert.deepEqual(projectStateChip(tab, arch.name).map((n) => norm(textOf(n))), [TBUI.state.idle], 'active + not running -> Idle after unarchive')
    assert.equal(findControls(tab, PATTERN.unarchive).filter((n) => n.tag === 'button').length, 0, 'Unarchive primary gone')
    assert.ok(findControls(tab, PATTERN.archive).some((n) => n.tag === 'button'), 'Archive primary returns')
    assert.ok(activeElementIs(tab, titleActions(tab, arch.name)), 'focus returns to the Project title action after unarchive succeeds')
    // Empty and whitespace instructions are omitted.
    for (const blank of ['', '   ']) {
      const blankRun = await archivedPage(c)
      if (blank) {
        const blankInput = unarchiveInput(blankRun.tab)
        assert.ok(blankInput, 'instruction input for blank case')
        await blankRun.tab.type(blankInput, blank)
      }
      blankRun.tab.answer(TBUI.route.unarchive, () => okJson({ projectId: blankRun.arch.id, sessions: [] }))
      const fromBlank = blankRun.tab.fetches().length
      const button = findControls(blankRun.tab, PATTERN.unarchive).find((n) => n.tag === 'button')
      assert.ok(button, 'Unarchive button for blank instruction')
      await activate(blankRun.tab, button, 'Unarchive with blank instruction')
      const blankCalls = callsTo(blankRun.tab, TBUI.route.unarchive, fromBlank)
      assert.equal(blankCalls.length, 1, 'one unarchive POST for ' + JSON.stringify(blank))
      const body = blankCalls[0].json()
      assert.deepEqual(body, { projectId: blankRun.arch.id }, 'instruction omitted when blank: ' + show(body))
      assert.equal(Object.hasOwn(body, 'instruction'), false, 'no instruction key when blank')
    }
  })

  caseTest('TBUI-LEGACY-ST-01', 'legacy Project Unavailable and Start with brief', 'A non-Default legacy Project without a Project session shows state Unavailable and a Start with brief action with no explanatory filler text; it has no Open Project session or Archive project; its icon stays editable; Start with brief opens fields goal, criteria and background, refuses blank submit, POSTs project/start {projectId, goal, criteria, background}, shows lowercase code + Retry on failure, retry re-sends the same brief, and a starting frame replaces Unavailable with Starting', async (c) => {
    const legacy = tbuiProject('p_legacy', 'Legacy bay', { icon: 'flag', legacy: true })
    const tab = await boardTab(c, { open: null })
    installPageView(tab)
    await tab.deliver(frameOf([DEFAULT, legacy]))
    await tab.openProject(legacy.id)
    assert.deepEqual(projectStateChip(tab, legacy.name).map((n) => norm(textOf(n))), [TBUI.state.unavailable], 'Unavailable state chip')
    const startAction = findControls(tab, PATTERN.startWithBrief).find((n) => n.tag === 'button')
    assert.ok(startAction && !isDisabled(startAction), 'Start with brief native button')
    assert.equal(findControls(tab, PATTERN.openSession).length, 0, 'legacy has no Open Project session')
    assert.equal(findControls(tab, PATTERN.archive).length, 0, 'legacy has no Archive project')
    assert.equal(findControls(tab, PATTERN.unarchive).length, 0, 'legacy has no Unarchive project')
    // No explanatory filler text in the legacy header strip.
    const strip = headerScope(tab, legacy.name) ?? tab.tree()
    assert.equal(changeIconTextButtons(tab, strip).length, 0, 'no separate Change icon text button in the legacy Project header')
    const legacyIconTrigger = headerIconTrigger(tab)
    assert.ok(legacyIconTrigger && legacyIconTrigger.tag === 'button' && accessibleName(tab, legacyIconTrigger).length > 0, 'legacy Project header icon avatar trigger is a named native button')
    let rest = visibleText(tab, strip)
    for (const piece of [legacy.name, TBUI.state.unavailable, ...visibleIn(tab, strip).filter((n) => n.tag === 'button').map((n) => accessibleName(tab, n))]) if (piece) rest = rest.split(piece).join(' ')
    rest = norm(rest)
    assert.ok(!/legacy|no project session|does not have|unavailable because|explain|missing (a )?session/i.test(rest), 'no explanatory filler text: ' + show(rest))
    assert.ok(rest.length <= 30 || !/[.!?。！？]/.test(rest), 'no prose sentence in the legacy strip: ' + show(rest))
    // Icon remains editable.
    const options = await ensurePicker(tab)
    assert.equal(options.length, TBUI.icons.length, 'picker available on legacy')
    tab.answer(TBUI.route.icon, () => okJson({ project: { ...legacy, icon: 'book' } }))
    const beforeIcon = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'book'), 'legacy icon book')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, beforeIcon).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: legacy.id, icon: 'book' } }], 'legacy icon POST')
    await tab.deliver(patchedFrame(tab, legacy.id, { icon: 'book' }, 2))
    // Start with brief form.
    await openBrief(tab)
    let fields = briefFields(tab)
    for (const key of ['goal', 'criteria', 'background']) {
      assert.ok(fields[key], 'brief field ' + key + ' exists')
      assert.ok(descriptorsOf(tab, fields[key]).some((v) => new RegExp(key === 'criteria' ? 'criteria|acceptance' : key, 'i').test(v)), key + ' field is labelled')
    }
    const startBodies = []
    const startResponses = [refused(TBUI.code.invalidInput, TBUI.http.badRequest), okJson({ project: { ...legacy, projectSessionId: 'session-fishball-project-legacy-new', projectSessionStatus: 'starting' } })]
    tab.answer(TBUI.route.start, (call) => { startBodies.push(call.json()); return startResponses.shift() ?? okJson({ project: { ...legacy, projectSessionId: 'session-fishball-project-legacy-new', projectSessionStatus: 'starting' } }) })
    const fromBlank = tab.fetches().length
    await submitBrief(tab, () => callsTo(tab, TBUI.route.start, fromBlank).length > 0)
    assert.equal(callsTo(tab, TBUI.route.start, fromBlank).length, 0, 'all-blank brief sends nothing')
    const values = { goal: 'fbtest ship release', criteria: 'fbtest all checks pass', background: 'fbtest legacy context' }
    for (const key of ['goal', 'criteria']) {
      const current = briefFields(tab)[key]
      assert.ok(current, 'still has ' + key + ' field')
      await tab.type(current, values[key])
    }
    await submitBrief(tab, () => callsTo(tab, TBUI.route.start, fromBlank).length > 0)
    assert.equal(callsTo(tab, TBUI.route.start, fromBlank).length, 0, 'missing background sends nothing')
    fields = briefFields(tab)
    assert.ok(fields.background, 'background field still open')
    await tab.type(fields.background, values.background)
    assert.equal(briefFields(tab).background && inputValue(briefFields(tab).background), values.background, 'background typed')
    await submitBrief(tab, () => callsTo(tab, TBUI.route.start, fromBlank).length > 0)
    const startCalls = callsTo(tab, TBUI.route.start, fromBlank)
    assert.equal(startCalls.length, 1, 'valid brief sends one start POST')
    assert.deepEqual(startCalls.map(callShape), [{ method: 'POST', path: TBUI.route.start, body: { projectId: legacy.id, ...values } }], 'start POST carries projectId and the three brief fields')
    assert.deepEqual(Object.keys(startCalls[0].json()).sort(), ['background', 'criteria', 'goal', 'projectId'], 'exact brief body keys')
    assertFailureShown(tab, { code: TBUI.code.invalidInput, label: 'start with brief refusal' })
    await activate(tab, failureRetry(tab), 'Retry start brief')
    const retried = callsTo(tab, TBUI.route.start, fromBlank)
    assert.equal(retried.length, 2, 'Retry re-sends the start brief')
    assert.deepEqual(retried.map(callShape), [{ method: 'POST', path: TBUI.route.start, body: { projectId: legacy.id, ...values } }, { method: 'POST', path: TBUI.route.start, body: { projectId: legacy.id, ...values } }], 'Retry sends the same brief body')
    const startingFrame = { ...tab.view, revision: 3, projects: tab.view.projects.map((p) => p.id === legacy.id ? { ...p, projectSessionId: 'session-fishball-project-legacy-new', projectSessionStatus: 'starting', icon: 'book' } : p) }
    await tab.deliver(startingFrame)
    assert.deepEqual(projectStateChip(tab, legacy.name).map((n) => norm(textOf(n))), [TBUI.state.starting], 'a started legacy Project becomes Starting')
    assert.equal(findControls(tab, PATTERN.startWithBrief).length, 0, 'Start with brief action disappears after start')
  })

  caseTest('TBUI-ARCHIVED-PROCEDURE-01', 'archived procedure step review Approve hidden', 'An archived Project with a procedure task whose current step awaits review renders the read-only banner/Unarchive and keeps its task and summary visible, but shows no step Approve button (CardProcedure step review control); on a non-archived frame of the same Project the step Approve button is available again and enabled', async (c) => {
    const arch = tbuiProject('p_arch', 'Archived box', { icon: 'book', archived: true })
    const kid = tbuiProject('p_arch_child', 'Archived child', { parent: arch, icon: 'flag', archived: true })
    const step = {
      id: 'ps_fbtest_arch_step', name: 'fbtest archived step', instruction: 'fbtest check the release', review: true,
      status: 'awaiting_review', sessions: [],
      review_record: { id: 'r_fbtest_arch_step', kind: 'step', whatToReview: 'fbtest check it', howToVerify: 'fbtest compare', createdAt: 1 },
    }
    const flow = { source: null, name: 'fbtest archived flow', stage: 0, complete: false, stages: [{ steps: [step] }] }
    const tasks = [task(1, { project: arch, status: 'awaiting_review', procedure: flow })]
    const run = await archivedPage(c, { project: arch, child: kid, tasks, options: { media: reducedMotion } })
    const { tab, kid: archivedKid } = run
    const stepApprovesIn = (row) => findAll([row], (n) => n.tag === HOOK.button && [AP.action, HOME.action.approveStep].includes(n.props?.[HOOK.action]))
    const namedApprovesIn = (row) => findAll([row], (n) => n.tag === HOOK.button && /^approve\b/i.test(accessibleName(tab, n)))
    // Archived: the read-only step review control is not drawn; banner/Unarchive and task/summary remain.
    assert.deepEqual(projectStateChip(tab, arch.name).map((n) => norm(textOf(n))), [TBUI.state.archived], 'Archived chip')
    assert.ok(/archiv/i.test(visibleText(tab)) && visibleText(tab).split(/\s+/).length > 10, 'read-only archived banner shown')
    assert.ok(findControls(tab, PATTERN.unarchive).some((n) => n.tag === 'button' && !isDisabled(n)), 'Unarchive project remains')
    const archivedRow = taskRow(tab, 1)
    assert.ok(archivedRow, 'procedure task remains visible on the archived page')
    assert.ok(tab.byAttr(HOOK.summary)[0], 'summary remains visible')
    assert.deepEqual(stepApprovesIn(archivedRow).map((n) => accessibleName(tab, n)), [], 'no step Approve button on the archived page')
    assert.deepEqual(namedApprovesIn(archivedRow).map((n) => accessibleName(tab, n)), [], 'no button named Approve in the archived procedure task')
    assert.deepEqual(writeControls(tab).map((n) => [n.tag, accessibleName(tab, n)]), [], 'no owner write control at all')
    // Non-archived frame: approving is available again, enabled, and the read-only controls are gone.
    const openFrame = frameOf([DEFAULT, alpha, { ...arch, archived: false }, { ...archivedKid, archived: false }], tasks, 2)
    await tab.deliver(openFrame)
    assert.deepEqual(projectStateChip(tab, arch.name).map((n) => norm(textOf(n))), [TBUI.state.idle], 'not archived after the open frame')
    assert.equal(findControls(tab, PATTERN.unarchive).filter((n) => n.tag === 'button').length, 0, 'Unarchive gone on the open frame')
    const openRow = taskRow(tab, 1)
    assert.ok(openRow, 'procedure task visible on the open frame')
    const approves = stepApprovesIn(openRow)
    assert.equal(approves.length, 1, 'one step Approve button available on the open frame: ' + show(approves.map((n) => accessibleName(tab, n))))
    assert.equal(isDisabled(approves[0]), false, 'step Approve is enabled')
    assert.match(accessibleName(tab, approves[0]), /approve/i, 'step review control reads Approve')
    assert.ok(tab.byAttr(HOOK.summary)[0], 'summary remains on the open frame')
  })
}

/** Round 5 (2026-12-23): why a start or the first turn failed is on the Project page, beside Retry start. */
const START_ERROR = 'data-fishball-project-start-error'
const REASON = Object.freeze({ en: (code) => 'Reason: ' + code, zh: (code) => '原因：' + code })
for (const lang of ['en', 'zh']) {
  caseTest('TBUI-START-ERROR', lang, '(' + lang + ') a start-failed Project page says "' + REASON[lang]('<code>') + '" beside Retry start; without a code, and on an active Project whatever it carries, it shows none', async (c) => {
    const pageOf = async (options) => {
      const project = tbuiProject('p_reason', 'Reason bay', { icon: 'wrench', ...options })
      const tab = await boardTab(c, { open: null, lang })
      installPageView(tab)
      await tab.deliver(frameOf([DEFAULT, project], []))
      await tab.openProject(project.id)
      return tab
    }
    const code = 'project-first-turn-failed'
    const tab = await pageOf({ status: 'start-failed', startError: code })
    const lines = tab.byAttr(START_ERROR)
    assert.deepEqual(lines.map((n) => n.props[START_ERROR]), [code])
    assert.ok(norm(textOf(lines[0])).startsWith(REASON[lang](code)), textOf(lines[0]))
    assert.equal(tab.byAttr('data-fishball-action').filter((n) => /retry-start|start/.test(n.props['data-fishball-action']) && !isDisabled(n)).length > 0, true, 'Retry start beside it')
    for (const options of [{ status: 'start-failed' }, { status: 'active', startError: code }]) assert.deepEqual((await pageOf(options)).byAttr(START_ERROR), [], show(options))
  })
}

/** The owner, 2026-12-24: Archive and Unarchive are icon buttons, named for a screen reader and by their tooltip. */
const ICON_ONLY = Object.freeze({ en: Object.freeze({ archive: 'Archive project', unarchive: 'Unarchive project' }), zh: Object.freeze({ archive: '归档项目', unarchive: '取消归档项目' }) })
for (const [lang, names] of Object.entries(ICON_ONLY)) {
  caseTest('TBUI-ARCHIVE-ICON-01', lang, '(' + lang + ') "' + names.archive + '" on a Project\'s page and "' + names.unarchive + '" on an archived one are icon-only buttons with that accessible name; the first opens the confirmation, the second posts project/unarchive', async (c) => {
    const iconButton = (tab, name) => {
      const button = tab.action(name + '-project')[0]
      assert.deepEqual([button?.tag, button?.props['aria-label'], norm(textOf(button)), findAll([button], (n) => n.tag === 'svg').length], ['button', names[name], '', 1], name)
      return button
    }
    const { tab } = await activePage(c, alpha, [DEFAULT, alpha], { lang })
    await tab.press(iconButton(tab, 'archive'), names.archive)
    assert.equal(dialogs(tab).length, 1, 'the confirmation')
    const archived = await archivedPage(c, { options: { lang } })
    archived.tab.answer(TBUI.route.unarchive, () => okJson({ projectId: archived.arch.id, sessions: [] }))
    await archived.tab.press(iconButton(archived.tab, 'unarchive'), names.unarchive)
    assert.deepEqual(callsTo(archived.tab, TBUI.route.unarchive).map((call) => call.json()), [{ projectId: archived.arch.id }])
  })
}

/** The owner, 2026-12-24: any Project can be archived; its dialog says what that does to unfinished tasks. */
const UNFINISHED = Object.freeze({ en: 'Unfinished tasks stop now and go on when you restore the Project.', zh: '没做完的任务会停下，恢复后接着做。' })
for (const [lang, line] of Object.entries(UNFINISHED)) {
  caseTest('TBUI-ARCHIVE-OPEN-DT', lang, '(' + lang + ') the archive dialog has the one line "' + line + '" while the Project or a sub-Project that is not archived has an open task; none for closed tasks, another Project\'s or those of an archived sub-Project', async (c) => {
    const deep = tbuiProject('p_deep', 'Deep drawer', { parent: beta })
    const { tab } = await activePage(c, alpha, [DEFAULT, alpha, beta, deep], { lang })
    await tab.press(tab.action('archive-project')[0], 'Archive')
    const lines = () => findAll([dialogs(tab)[0]], (n) => n.tag === 'p').map((n) => norm(textOf(n)))
    assert.deepEqual(lines(), [], 'no task')
    let revision = 1
    for (const [label, tasks, projects, shown] of [
      ['its own', [task(1, { project: alpha, status: 'blocked' })], [beta, deep], true],
      ['closed, and another Project\'s', [task(1, { project: alpha, status: 'done' }), task(2, { project: DEFAULT })], [beta, deep], false],
      ['a sub-Project\'s', [task(1, { project: deep })], [beta, deep], true],
      ['an archived sub-Project\'s', [task(1, { project: beta })], [{ ...beta, archived: true }, { ...deep, archived: true }], false],
    ]) {
      await tab.deliver(frameOf([DEFAULT, alpha, ...projects], tasks, revision += 1))
      assert.deepEqual(lines(), shown ? [line] : [], label)
    }
  })
}

registerTbuiArchiveLegacy()
