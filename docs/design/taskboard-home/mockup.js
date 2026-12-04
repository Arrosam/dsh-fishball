'use strict'
// Standalone mockup: no host connection. Home (left) and a Project page (right) side by side; a
// project tile on Home opens that Project on the right, the Home crumb on the right points back.
const board = boardFixture()
const S = Facts.status, R = Facts.reason
const copy = Object.freeze({
  board: 'Task board', home: 'Home', projects: 'Projects', procedures: 'Procedures', globalProcedures: 'Global procedures',
  needsYou: 'Needs you', running: 'Running', blocked: 'Blocked', memos: 'Memos', settings: 'Settings', deleteProject: 'Delete project',
  approve: 'Approve', projectScope: 'Project + subprojects', path: 'Project path', back: 'Back',
  showCompleted: (n) => 'Show completed (' + n + ')', hideCompleted: (n) => 'Hide completed (' + n + ')',
  tally: (n, open) => n + (n === 1 ? ' task' : ' tasks') + ' · ' + open + ' unfinished',
  sessionsRunning: (n) => n + (n === 1 ? ' session running' : ' sessions running'),
  reason: Object.freeze({ step_review: 'Step review', waiting_for_owner: 'Waiting for you', user_feedback: 'Question', next_step: 'Needs a session' }),
  sessionState: Object.freeze({ running: 'running', idle: 'idle', waiting: 'waiting for you', unknown: 'unknown' }),
})
const $ = (id) => document.getElementById(id)
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (v === true) node.setAttribute(k, '')
    else if (v != null && v !== false) node.setAttribute(k, v)
  }
  node.append(...children.flat(Infinity).filter((x) => x != null && x !== false)); return node
}
const box = (cls, ...c) => el('div', { class: cls }, ...c)
function icon(id, size = 16) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use')
  svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#' + id); svg.append(use); return svg
}
const btn = (cls, label, action, body = label, attrs = {}) => el('button', { type: 'button', class: cls, title: label, 'aria-label': label, onclick: action, ...attrs }, body)
const iconBtn = (glyph, label, action, attrs) => btn('icon-button', label, action, icon(glyph), attrs)
const say = (text) => { $('announce').textContent = text }

// ---- data -----------------------------------------------------------------------------------
const project = (id) => board.projects.find((p) => p.id === id)
const children = (id) => board.projects.filter((p) => p.parent === id)
const ancestry = (id) => { const out = []; for (let p = project(id); p; p = project(p.parent)) out.unshift(p); return out }
const pathOf = (id) => ancestry(id).map((p) => p.name).join(' / ')
function subtree(id) {
  const ids = new Set([id])
  for (let grew = true; grew;) { grew = false; for (const p of board.projects) if (ids.has(p.parent) && !ids.has(p.id)) { ids.add(p.id); grew = true } }
  return board.tasks.filter((t) => ids.has(t.project))
}
const isOpen = (t) => Facts.open.includes(t.status)
const countOf = (tasks, status) => tasks.filter((t) => t.status === status).length
const runningOf = (t) => t.sessions.filter((s) => s.state === 'running').length
/** What only the owner can move: a review, a step review, a session's question, a feedback hook. */
const needsYou = (t) => t.status === S.review || (t.status === S.blocked && [R.stepReview, R.waiting, R.question].includes(t.reason))
const sessionRow = (s) => el('li', { class: 'fb-tb-session', 'data-fishball-session-state': s.state },
  el('span', { class: 'fb-tb-short-id' }, s.id), s.name, el('span', { class: 'fb-tb-badge' }, copy.sessionState[s.state]))
const chip = (status) => el('span', { class: 'fb-tb-chip', 'data-status': status }, Facts.statusNames[status])
const counts = (tasks, cls = 'fb-tb-counts') => box(cls, Facts.open.map((status) => {
  const n = countOf(tasks, status)
  return n ? el('span', { class: 'fb-tb-count', 'data-status': status, title: Facts.statusNames[status] }, el('strong', {}, n), ' ', Facts.statusNames[status]) : null
}))

// ---- Home: the cockpit --------------------------------------------------------------------------
const home = { screen: 'home', filter: null, showCompleted: false }
const goHome = (patch) => { Object.assign(home, patch); renderHome() }

function cockpit(open) {
  const pulse = el('div', { class: 'pulse', role: 'group', 'aria-label': 'Open tasks' }, Facts.open.map((status) => {
    const n = countOf(open, status)
    return el('button', {
      type: 'button', class: 'pulse-tile', 'data-status': status, 'aria-pressed': String(home.filter === status), disabled: !n || null,
      onclick: () => goHome({ filter: home.filter === status ? null : status }),
    }, el('strong', {}, n), el('span', {}, Facts.statusNames[status]))
  }))
  return el('header', { class: 'cockpit' },
    box('cockpit-top',
      el('span', { class: 'cockpit-mark' }, icon('fish', 18)),
      el('h1', { class: 'grow' }, copy.board),
      iconBtn('flow', copy.procedures, () => goHome({ screen: 'procedures' }), { 'data-mock': 'home-procedures' }),
      iconBtn('settings', copy.settings, () => say(copy.settings))),
    pulse)
}

/**
 * A task on Home: two lines, never a card. The title (quotes it, as a card does), then its Project
 * (opens it) and what it waits on; only the owner's own action sits at the end.
 */
function homeRow(t, state, action) {
  return el('li', { class: 'home-row', 'data-status': t.status },
    el('span', { class: 'row-dot', 'aria-hidden': 'true' }),
    box('grow', el('button', { type: 'button', class: 'row-title', onclick: () => say('Quoted task: ' + t.title) }, t.title),
      box('row-meta', el('button', { type: 'button', class: 'row-path', onclick: () => openProject(t.project) }, icon('folder', 12), pathOf(t.project)),
        state ? el('span', { class: 'row-reason' }, state) : null)),
    action)
}
const runningText = (t) => (runningOf(t) ? copy.sessionsRunning(runningOf(t)) : null)
function needsRow(t) {
  const label = t.status === S.review ? Facts.statusNames[S.review] : copy.reason[t.reason]
  const reviewable = t.status === S.review || t.reason === R.stepReview
  return homeRow(t, t.step ? label + ': ' + t.step : label,
    reviewable ? btn('outline approve', copy.approve + ' ' + (t.step ?? t.title), () => { say(copy.approve + ': ' + t.title) }, copy.approve) : null)
}
const zone = (key, title, rows, extra) => (rows.length ? el('section', { class: 'zone', 'data-zone': key, 'aria-label': title },
  el('h2', { class: 'zone-head' }, el('span', {}, title), el('span', { class: 'zone-count' }, rows.length), extra), el('ul', { class: 'home-list' }, rows)) : null)

function tile(p) {
  const tasks = subtree(p.id), open = tasks.filter(isOpen), need = open.filter(needsYou).length
  return el('li', {}, el('button', { type: 'button', class: 'tile', 'data-completed': (tasks.length && !open.length) || null, onclick: () => openProject(p.id), 'data-mock': 'tile-' + p.id },
    box('tile-head', el('span', { class: 'folder-icon' }, icon('folder', 17)), el('strong', { class: 'grow' }, p.name),
      need ? el('span', { class: 'need-badge', title: copy.needsYou }, need) : null),
    open.length ? counts(open, 'tile-counts') : el('span', { class: 'tally' }, copy.tally(tasks.length, 0)),
    children(p.id).length ? el('span', { class: 'tile-sub' }, children(p.id).map((c) => c.name).join(' · ')) : null))
}

function homeScreen() {
  const open = board.tasks.filter(isOpen)
  const pane = $('home-pane')
  const content = box('content home-content')
  if (home.filter) {
    const list = open.filter((t) => t.status === home.filter)
    content.append(zone('filter', Facts.statusNames[home.filter], list.map((t) => homeRow(t, runningText(t) ?? copy.reason[t.reason])),
      btn('zone-clear', copy.back, () => goHome({ filter: null }), icon('close', 12))))
    // A pulse tile narrows Home to that status across every Project; the zones return when it is cleared.
    pane.replaceChildren(cockpit(open), el('div', { class: 'port' }, content))
    return
  }
  const need = open.filter(needsYou)
  content.append(...[
    zone('needs', copy.needsYou, need.map(needsRow)),
    zone('running', copy.running, open.filter((t) => runningOf(t)).map((t) => homeRow(t, runningText(t)))),
    zone('blocked', copy.blocked, open.filter((t) => t.status === S.blocked && !needsYou(t)).map((t) => homeRow(t, copy.reason[t.reason]))),
  ].filter(Boolean))
  const roots = children(null)
  const completed = roots.filter((p) => { const ts = subtree(p.id); return ts.length && !ts.some(isOpen) })
  const shown = roots.filter((p) => home.showCompleted || !completed.includes(p))
  content.append(el('section', { class: 'zone', 'data-zone': 'projects', 'aria-label': copy.projects },
    el('h2', { class: 'zone-head' }, el('span', {}, copy.projects),
      completed.length ? btn('reveal', copy.showCompleted(completed.length), () => goHome({ showCompleted: !home.showCompleted }), home.showCompleted ? copy.hideCompleted(completed.length) : copy.showCompleted(completed.length), { 'aria-pressed': String(home.showCompleted) }) : null),
    el('ul', { class: 'tiles' }, shown.map(tile),
      el('li', {}, el('button', { type: 'button', class: 'tile procedures-tile', onclick: () => goHome({ screen: 'procedures' }), 'data-mock': 'procedures-tile' },
        box('tile-head', el('span', { class: 'folder-icon' }, icon('flow', 17)), el('strong', { class: 'grow' }, copy.globalProcedures), el('span', { class: 'tile-num' }, board.procedures.length)),
        el('span', { class: 'tile-sub' }, board.procedures.map((p) => p.name).join(' · ')))))))
  content.append(el('section', { class: 'zone', 'data-zone': 'memos' }, el('h2', { class: 'zone-head' }, el('span', {}, copy.memos)),
    el('ul', { class: 'home-list' }, board.memos.map((m) => el('li', { class: 'memo' }, m)))))
  pane.replaceChildren(cockpit(open), el('div', { class: 'port' }, content))
}

function proceduresScreen() {
  const pane = $('home-pane')
  pane.replaceChildren(el('header', { class: 'cockpit compact' }, box('cockpit-top',
    el('span', { class: 'cockpit-mark' }, icon('flow', 16)), el('h1', { class: 'grow' }, copy.globalProcedures),
    iconBtn('close', copy.back, () => goHome({ screen: 'home' }), { 'data-mock': 'procedures-back' }))),
  el('div', { class: 'port' }, box('content', el('ul', { class: 'folder-list' }, board.procedures.map((p) => el('li', {},
    btn('folder', p.name, () => say(p.name), [el('span', { class: 'folder-icon' }, icon('flow')), box('grow', el('strong', {}, p.name)), el('span', { class: 'ahead' }, icon('chevron'))])))))))
}
const renderHome = () => (home.screen === 'procedures' ? proceduresScreen() : homeScreen())

// ---- Project page: a folder of its own tasks (v3, unchanged but for the removed bar) ---------------
let current = 'p_ui'
function openProject(id) {
  current = id; renderProject()
  const pane = $('project-pane'); pane.classList.remove('flash'); void pane.offsetWidth; pane.classList.add('flash')
}
function card(t) {
  const n = runningOf(t)
  const wake = n ? el('span', { class: 'fb-tb-running' }, copy.sessionsRunning(n)) : t.reason ? el('span', {}, copy.reason[t.reason]) : null
  return el('li', { 'data-status': t.status }, box('fb-tb-card',
    box('fb-tb-head', el('button', { type: 'button', class: 'fb-tb-quote' }, el('span', { class: 'fb-tb-title' }, t.title), el('span', { class: 'fb-tb-quote-mark' }, icon('quote', 14)))),
    box('fb-tb-meta', chip(t.status), el('span', { class: 'fb-tb-slot' }, iconBtn('archive', 'Drop task', () => {}))),
    wake ? box('fb-tb-meta', wake) : null,
    t.sessions.length ? el('ul', { class: 'fb-tb-sessions' }, t.sessions.map(sessionRow)) : null))
}
function renderProject() {
  const pane = $('project-pane')
  const tasks = subtree(current), open = tasks.filter(isOpen), direct = board.tasks.filter((t) => t.project === current)
  const crumbs = el('nav', { class: 'crumbs', 'aria-label': copy.path },
    btn('crumb home-crumb', copy.home, () => { const h = $('home-pane'); h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash') }, [icon('fish', 13), copy.home], { 'data-mock': 'crumb-home' }),
    ancestry(current).map((p, i, all) => [el('span', { class: 'separator', 'aria-hidden': 'true' }, '/'),
      i === all.length - 1 ? el('span', { class: 'current' }, p.name) : btn('crumb', p.name, () => openProject(p.id))]))
  const sticky = box('sticky', box('crumb-row', crumbs, box('crumb-actions', iconBtn('flow', copy.procedures, () => {}), current === 'p_default' ? null : iconBtn('trash', copy.deleteProject, () => {}))),
    box('fb-tb-summary', box('scope', el('strong', {}, copy.projectScope), el('small', {}, copy.tally(tasks.length, open.length))), open.length ? counts(open) : null))
  const folders = children(current).length ? box('folders', box('section-bar', el('h2', {}, copy.projects)), el('ul', { class: 'folder-list' }, children(current).map((p) => {
    const ts = subtree(p.id)
    return el('li', {}, btn('folder', p.name, () => openProject(p.id), [el('span', { class: 'folder-icon' }, icon('folder')),
      box('grow', el('strong', {}, p.name), el('small', { class: 'tally' }, copy.tally(ts.length, ts.filter(isOpen).length))), el('span', { class: 'ahead' }, icon('chevron'))]))
  }))) : null
  const sections = Object.values(S).map((status) => {
    const list = direct.filter((t) => t.status === status)
    return list.length ? box('fb-tb-group', el('h2', { class: 'fb-tb-group-toggle', 'data-status': status }, icon('chevron', 14), Facts.statusNames[status] + ' (' + list.length + ')'), el('ul', { class: 'fb-tb-list' }, list.map(card))) : null
  })
  pane.replaceChildren(
    el('header', { class: 'titlebar' }, el('span', { class: 'heading-icon' }, icon('fish', 16)), el('h1', { class: 'fb-tb-heading grow' }, copy.board), iconBtn('settings', copy.settings, () => {})),
    el('div', { class: 'port' }, sticky, box('content', folders, ...sections)))
}

/** Mockup chrome only: force a theme for the side-by-side screenshots (?theme=light|dark). */
const theme = new URLSearchParams(location.search).get('theme')
if (theme) document.documentElement.dataset.theme = theme
renderHome()
renderProject()
