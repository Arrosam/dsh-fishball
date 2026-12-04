'use strict'
// Standalone mockup: no host connection. Owner writes here are the ones the design proposes:
// procedure create/update/delete and Approve of a step review. Everything else is Fishball's.
let board = boardFixture()
const S = Facts.status, STEP = Facts.step
const copy = Object.freeze({
  board: 'Task board', home: 'Home', procedures: 'Procedures', global: 'Global', globalProcedures: 'Global procedures',
  newProcedure: 'New procedure', editProcedure: 'Edit procedure', name: 'Name', stepName: 'Step name', instruction: 'Instruction',
  ownerReview: 'Owner review', parallel: 'Parallel', addStage: 'Add stage', addStep: 'Add parallel step',
  up: 'Move up', down: 'Move down', removeStage: 'Remove stage', removeStep: 'Remove step', save: 'Save', cancel: 'Cancel',
  delete: 'Delete procedure', deleteProject: 'Delete project', back: 'Back', procedure: 'Procedure', noSession: 'No session',
  needsSession: 'Needs a session', approve: 'Approve', tasksUsing: 'Tasks using it', path: 'Project path', stepReview: 'Step review',
  stepState: { pending: 'Pending', open: 'Open', review: 'Owner review', done: 'Done', skipped: 'Skipped' },
  sessionState: { running: 'running', idle: 'idle', waiting: 'waiting for you', unknown: 'unknown' },
  running: n => n + (n === 1 ? ' session running' : ' sessions running'),
  stages: n => n + (n === 1 ? ' stage' : ' stages'),
  tasks: n => n + (n === 1 ? ' task' : ' tasks'),
  deleteTitle: name => 'Delete ' + name + '?', temporary: 'Temporary',
})
const ui = { screen: 'board', project: 'p_ui', scope: null, procId: null, taskId: null, draft: null }
const $ = id => document.getElementById(id)
const sticky = $('sticky'), content = $('content'), titlebar = $('titlebar'), dialog = $('delete-dialog'), port = $('port')
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (v === true) node.setAttribute(k, '')
    else if (v != null && v !== false) node.setAttribute(k, v)
  }
  node.append(...children.flat(Infinity).filter(x => x != null && x !== false)); return node
}
const box = (cls, ...c) => el('div', { class: cls }, ...c)
function icon(id, size = 16) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use')
  svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#' + id); svg.append(use); return svg
}
const btn = (cls, label, action, body = label, attrs = {}) => el('button', { type: 'button', class: cls, title: label, 'aria-label': label, onclick: action, ...attrs }, body)
const iconBtn = (glyph, label, action, attrs) => btn('icon-button', label, action, icon(glyph), attrs)
const go = patch => { Object.assign(ui, patch); render(); port.scrollTop = 0 }

// ---- data helpers ---------------------------------------------------------------------------
const project = id => board.projects.find(p => p.id === id)
const ancestry = id => { const out = []; for (let p = project(id); p; p = project(p.parent)) out.push(p); return out.reverse() }
const pathOf = id => ancestry(id).map(p => p.name).join(' / ')
const proc = id => board.procedures.find(p => p.id === id)
const using = id => board.tasks.filter(t => t.procedure?.source === id).length
const stepsOf = stages => stages.flatMap(s => s.steps)
const sessionsOf = t => stepsOf(t.procedure?.stages ?? []).flatMap(s => s.sessions)

// ---- frame ----------------------------------------------------------------------------------
function titleRow() {
  titlebar.replaceChildren(el('span', { class: 'heading-icon' }, icon('check')), el('h1', { class: 'fb-tb-heading grow' }, copy.board))
}
function crumbs() {
  const path = [{ id: Facts.home, name: copy.home }, ...ancestry(ui.project)]
  const nav = el('nav', { class: 'crumbs', 'aria-label': copy.path })
  path.forEach((p, i) => {
    if (i) nav.append(el('span', { class: 'separator', 'aria-hidden': 'true' }, '/'))
    nav.append(i === path.length - 1 ? el('span', { class: 'current' }, p.name) : btn('crumb', p.name, () => go({ project: p.id }), p.name))
  })
  const actions = box('crumb-actions',
    iconBtn('flow', copy.procedures, () => go({ screen: 'procedures', scope: ui.project }), { 'data-mock': 'procedures' }),
    ui.project && ui.project !== 'p_default' ? iconBtn('trash', copy.deleteProject, () => {}) : null)
  return box('crumb-row', nav, actions)
}
function summary(tasks) {
  const open = tasks.filter(t => ![S.done, S.dropped].includes(t.status))
  const stack = box('fb-tb-stack'), legend = box('fb-tb-counts')
  for (const s of Object.values(S).slice(0, 5)) {
    const n = open.filter(t => t.status === s).length
    if (!n) continue
    stack.append(el('span', { class: 'fb-tb-segment', 'data-status': s, style: 'flex:' + n }))
    legend.append(el('span', { class: 'fb-tb-count', 'data-status': s }, el('strong', {}, n), ' ', Facts.statusNames[s]))
  }
  return box('fb-tb-summary', box('scope', el('strong', {}, ui.project ? 'Project + subprojects' : 'All projects'),
    el('small', {}, copy.tasks(tasks.length) + ' · ' + open.length + ' unfinished')), open.length ? [stack, legend] : null)
}
function subtreeTasks(id) {
  const ids = new Set([id]); let grew = true
  while (grew) { grew = false; for (const p of board.projects) if (ids.has(p.parent) && !ids.has(p.id)) { ids.add(p.id); grew = true } }
  return board.tasks.filter(t => id === Facts.home || ids.has(t.project))
}

// ---- board ----------------------------------------------------------------------------------
function folderRows(parent) {
  const rows = board.projects.filter(p => p.parent === parent)
  if (!rows.length) return null
  return el('ul', { class: 'folders' }, rows.map(p => {
    const tasks = subtreeTasks(p.id)
    return el('li', {}, btn('folder', p.name, () => go({ project: p.id }), [
      el('span', { class: 'folder-icon' }, icon('folder')),
      box('grow', el('strong', {}, p.name), el('small', { class: 'tally' }, copy.tasks(tasks.length))),
      el('span', { class: 'ahead' }, icon('chevron'))]))
  }))
}
function chip(status) { return el('span', { class: 'fb-tb-chip', 'data-status': status }, Facts.statusNames[status]) }
function sessionRow(s) {
  return el('li', { class: 'fb-tb-session', 'data-fishball-session-state': s.state },
    el('span', { class: 'fb-tb-short-id' }, s.id), s.name, el('span', { class: 'fb-tb-badge' }, copy.sessionState[s.state]))
}
function stepBadge(state) { return el('span', { class: 'step-badge', 'data-step': state }, state === STEP.done ? icon('check', 12) : null, copy.stepState[state]) }
// The current stage only: one row per step with its state and its own sessions. No counter, no bar.
function currentStage(t) {
  const p = t.procedure, stage = p.stages[p.stage]
  const head = box('card-proc', icon('flow', 14), el('span', { class: 'grow' }, p.name),
    btn('fb-tb-link', copy.procedure, () => go({ screen: 'flow', taskId: t.id }), copy.procedure, { 'data-mock': 'flow-' + t.id }))
  if (!stage) return head
  return [head, el('ul', { class: 'card-steps' }, stage.steps.map(s => el('li', { class: 'card-step', 'data-step': s.state },
    box('card-step-head', el('span', { class: 'grow step-name' }, s.name), s.review ? el('span', { class: 'loop', title: copy.ownerReview }, icon('loop', 13)) : null, stepBadge(s.state),
      s.state === STEP.review ? btn('outline approve', copy.approve + ' ' + s.name, () => approveStep(t, s), copy.approve) : null),
    el('ul', { class: 'fb-tb-sessions' }, s.sessions.length ? s.sessions.map(sessionRow) : el('li', { class: 'fb-tb-session no-session' }, copy.noSession)))))]
}
function wakeLine(t) {
  const running = sessionsOf(t).filter(s => s.state === 'running').length
  if (running) return el('span', { class: 'fb-tb-running' }, copy.running(running))
  if (t.reason === 'next_step') return el('span', { class: 'wake-line' }, copy.needsSession)
  return null
}
function card(t) {
  return el('li', { 'data-status': t.status }, box('fb-tb-card',
    box('fb-tb-head', el('button', { type: 'button', class: 'fb-tb-quote' }, el('span', { class: 'fb-tb-title' }, t.title), el('span', { class: 'fb-tb-quote-mark' }, icon('quote', 14))), chip(t.status)),
    t.procedure ? currentStage(t) : null,
    box('fb-tb-meta', wakeLine(t))))
}
function boardScreen() {
  titleRow()
  const tasks = subtreeTasks(ui.project)
  sticky.replaceChildren(crumbs(), summary(tasks))
  const direct = board.tasks.filter(t => t.project === ui.project)
  const sections = Object.values(S).map(s => {
    const list = direct.filter(t => t.status === s)
    return list.length ? box('fb-tb-group', el('h2', { class: 'fb-tb-group-toggle', 'data-status': s }, Facts.statusNames[s] + ' (' + list.length + ')'), el('ul', { class: 'fb-tb-list' }, list.map(card))) : null
  })
  content.replaceChildren(...[folderRows(ui.project), ...sections].filter(Boolean))
}
// Owner Approve of a step review: the step is done; a completed stage opens the next one with no
// session, so the task is held Blocked (next_step) until Fishball attaches one.
function approveStep(t, s) {
  s.state = STEP.done; s.sessions = []
  const p = t.procedure, stage = p.stages[p.stage]
  if (stage.steps.every(x => [STEP.done, STEP.skipped].includes(x.state))) {
    p.stage += 1
    for (const x of p.stages[p.stage]?.steps ?? []) x.state = STEP.open
  }
  const staffed = (p.stages[p.stage]?.steps ?? []).some(x => x.state === STEP.open && x.sessions.length)
  if (p.stages[p.stage] && !staffed) { t.status = S.blocked; t.reason = 'next_step' }
  $('announce').textContent = copy.stepState.done + ': ' + s.name
  render()
}

// ---- procedure library ----------------------------------------------------------------------
// A Project sees its own procedures, then its ancestors', then the global ones.
function scopes(projectId) {
  const chain = ancestry(projectId).reverse().map(p => ({ id: p.id, label: pathOf(p.id) }))
  return [...chain, { id: null, label: copy.global }]
}
function screenHead(title, sub, back) {
  titleRow()
  sticky.replaceChildren(box('crumb-row', box('screen-title', el('h2', { class: 'fb-tb-subheading' }, title), sub ? el('small', { class: 'tally' }, sub) : null),
    iconBtn('close', copy.back, back, { 'data-mock': 'back' })))
}
function procRow(p) {
  return el('li', {}, btn('folder', p.name, () => openEditor(p.id), [
    el('span', { class: 'folder-icon' }, icon('flow')),
    box('grow', el('strong', {}, p.name), el('small', { class: 'tally' }, copy.stages(p.stages.length) + ' · ' + p.stages.map(s => s.steps.map(x => x.name).join(' ‖ ')).join(' → '))),
    el('span', { class: 'ahead' }, icon('chevron'))], { 'data-mock': 'proc-' + p.id }))
}
function proceduresScreen() {
  const own = ui.scope || null
  screenHead(own ? copy.procedures : copy.globalProcedures, own ? pathOf(own) : null, () => go({ screen: 'board' }))
  const groups = (own ? scopes(own) : [{ id: null, label: copy.global }]).map((s, i) => {
    const list = board.procedures.filter(p => p.project_id === s.id)
    if (i && !list.length) return null
    return box('proc-group', box('section-bar', el('h2', {}, i ? s.label : (own ? pathOf(own) : copy.global)),
      i ? null : btn('outline', copy.newProcedure, () => openEditor(null), [icon('plus', 12), copy.newProcedure], { 'data-mock': 'new' })),
    list.length ? el('ul', { class: 'folders' }, list.map(procRow)) : el('p', { class: 'fb-tb-empty' }, '—'))
  })
  content.replaceChildren(...groups.filter(Boolean))
}

// ---- flow (shared by the editor and the task's read-only snapshot) ----------------------------
function flow(stages, { edit, task }) {
  const list = el('ol', { class: edit ? 'flow' : 'flow view' })
  stages.forEach((stage, si) => {
    if (edit) list.append(connector(si))
    else if (si) list.append(el('li', { class: 'connector', 'aria-hidden': 'true' }, icon('down', 14)))
    const current = task && si === task.procedure.stage
    const steps = stage.steps.map((s, i) => edit ? editStep(si, i, s) : viewStep(s))
    list.append(el('li', { class: 'stage', 'data-current': current || null, 'data-parallel': stage.steps.length > 1 || null },
      stage.steps.length > 1 ? el('span', { class: 'parallel' }, copy.parallel) : null,
      box('stage-steps', steps),
      edit ? box('stage-tools',
        btn('outline', copy.addStep, () => change(d => d.stages[si].steps.push(blankStep())), [icon('plus', 12), copy.addStep], { disabled: stage.steps.length >= Facts.limits.steps || null }),
        iconBtn('up', copy.up, () => change(d => d.stages.splice(si - 1, 0, ...d.stages.splice(si, 1))), { disabled: !si || null }),
        iconBtn('down', copy.down, () => change(d => d.stages.splice(si + 1, 0, ...d.stages.splice(si, 1))), { disabled: si === stages.length - 1 || null }),
        iconBtn('trash', copy.removeStage, () => change(d => d.stages.splice(si, 1)), { disabled: stages.length === 1 || null })) : null))
  })
  if (edit) list.append(connector(stages.length))
  else list.append(el('li', { class: 'connector', 'aria-hidden': 'true' }, icon('down', 14)))
  list.append(el('li', { class: 'end-node' }, chip(S.review)))
  return list
}
const blankStep = () => ({ name: '', instruction: '', review: false })
function connector(at) {
  return el('li', { class: 'connector edit' }, iconBtn('plus', copy.addStage, () => change(d => d.stages.splice(at, 0, { steps: [blankStep()] })), { 'data-mock': 'add-stage-' + at }))
}
function viewStep(s) {
  return el('div', { class: 'step-node', 'data-step': s.state },
    box('step-top', el('strong', { class: 'grow' }, s.name), s.review ? el('span', { class: 'loop', title: copy.ownerReview }, icon('loop', 13)) : null),
    stepBadge(s.state),
    s.sessions.length ? el('ul', { class: 'fb-tb-sessions' }, s.sessions.map(sessionRow)) : null)
}
function editStep(si, i, s) {
  const stage = ui.draft.stages[si]
  return el('div', { class: 'step-node edit' },
    box('step-top', el('input', { class: 'fb-tb-input', 'aria-label': copy.stepName, placeholder: copy.stepName, value: s.name, oninput: e => { s.name = e.target.value } }),
      stage.steps.length > 1 ? iconBtn('close', copy.removeStep, () => change(d => d.stages[si].steps.splice(i, 1))) : null),
    el('label', { class: 'toggle' }, el('input', { type: 'checkbox', checked: s.review || null, onchange: e => { s.review = e.target.checked; render() } }), icon('loop', 13), copy.ownerReview),
    el('details', { open: s.instruction ? true : null }, el('summary', {}, copy.instruction),
      el('textarea', { class: 'fb-tb-input area', 'aria-label': copy.instruction, oninput: e => { s.instruction = e.target.value } }, s.instruction)))
}
const change = fn => { fn(ui.draft); render() }
function openEditor(id) {
  const p = id ? proc(id) : { id: null, name: '', project_id: ui.scope || null, version: 0, stages: [{ steps: [blankStep()] }] }
  go({ screen: 'editor', procId: id, draft: structuredClone(p) })
}
function editorScreen() {
  const d = ui.draft
  screenHead(d.id ? copy.editProcedure : copy.newProcedure, d.project_id ? pathOf(d.project_id) : copy.global, () => go({ screen: 'procedures' }))
  content.replaceChildren(
    el('label', { class: 'field' }, el('span', {}, copy.name), el('input', { class: 'fb-tb-input', value: d.name, oninput: e => { d.name = e.target.value } })),
    flow(d.stages, { edit: true }),
    box('dialog-actions editor-actions',
      d.id ? btn('outline danger-text', copy.delete, () => openDelete(d.id), copy.delete, { 'data-mock': 'delete' }) : null,
      el('span', { class: 'grow' }),
      btn('outline', copy.cancel, () => go({ screen: 'procedures' })),
      btn('primary', copy.save, saveDraft)))
}
function saveDraft() {
  const d = ui.draft
  if (d.id) Object.assign(proc(d.id), { ...d, version: d.version + 1 })
  else board.procedures.push({ ...d, id: 'pr_' + Date.now().toString(16), version: 1 })
  go({ screen: 'procedures', draft: null })
}
function openDelete(id) {
  const p = proc(id)
  dialog.replaceChildren(
    box('dialog-head', icon('trash'), el('h2', { id: 'delete-title' }, copy.deleteTitle(p.name))),
    el('dl', {}, el('dt', {}, copy.tasksUsing), el('dd', {}, String(using(id)))),
    box('dialog-actions', btn('outline', copy.cancel, () => dialog.close()), btn('danger', copy.delete, () => {
      board.procedures = board.procedures.filter(x => x.id !== id); dialog.close(); go({ screen: 'procedures', draft: null })
    })))
  dialog.showModal()
}

// ---- task procedure (read-only snapshot) ----------------------------------------------------
function flowScreen() {
  const t = board.tasks.find(x => x.id === ui.taskId)
  screenHead(t.title, t.procedure.name, () => go({ screen: 'board' }))
  content.replaceChildren(box('flow-task', chip(t.status)), flow(t.procedure.stages, { task: t }))
}

function render() {
  ({ board: boardScreen, procedures: proceduresScreen, editor: editorScreen, flow: flowScreen })[ui.screen]()
}
render()
