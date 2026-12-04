'use strict'
// This board has no host connection. Reloading the standalone page restores BoardFacts.fixture().
const board = new BoardModel(), F = BoardFacts, status = F.status
const copy = Object.freeze({
  board: 'Task board', home: 'Home', projects: 'Projects', folderScope: 'Project + subprojects', all: 'All projects',
  path: 'Project path', middle: 'Earlier projects', average: 'Average progress of open tasks', open: 'Open tasks by status',
  clean: 'Well done, board clean', empty: 'Nothing yet.', progress: 'Progress', details: 'Show details',
  more: 'Show more', less: 'Show less', drop: 'Drop', reopen: 'Reopen', approve: 'Approve', cancel: 'Cancel',
  dropQuestion: 'Drop this task?', stopRelease: 'Sessions to stop and release', dropTasks: 'Tasks to drop', removeFolders: 'Projects to delete', dest: 'Task destination',
  delete: 'Delete project', reopenField: 'Why reopen / how to continue (required)', draft: 'Fishball chat draft',
  setting: 'Settings', back: 'Back to task board', model: 'Auto-update model', models: ['Off (no automatic updates)', 'DeepSeek / DeepSeek Chat'],
  total: (n, word) => n + ' ' + word + (n === 1 ? '' : 's'),
  toggleCompleted: (on, n) => (on ? 'Hide' : 'Show') + ' completed (' + n + ')',
  quote: title => 'Quote ' + title + ' in Fishball chat', unquote: title => 'Remove quote: ' + title,
  tally: tasks => copy.total(tasks.length, 'task') + ' · ' + tasks.filter(BoardModel.open).length + ' unfinished',
  counted: (label, n) => label + ' (' + n + ')', deleteTitle: name => 'Delete ' + name + '?',
})
const ui = { project: F.home, settings: false, showCompleted: false, menu: false, sections: new Map(),
  expanded: new Set(), pending: null, instruction: '', quotes: [], model: copy.models[0] }
const byId = id => document.getElementById(id)
const port = byId('port'), sticky = byId('sticky'), content = byId('content'), dialog = byId('delete-dialog')
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value)
    else if (value != null) node.setAttribute(name, value)
  }
  node.append(...children.flat(Infinity).filter(x => x != null)); return node
}
const box = (name, ...children) => el('div', {class:name}, ...children)
const span = (name, ...children) => el('span', {class:name}, ...children)
const fb = name => 'fb-tb-' + name
const percent = n => n + '%'
function icon(id, size = 16) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use')
  svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#' + id); svg.append(use); return svg
}
const button = (cls, label, action, body = label, attrs = {}) => el('button', {type:'button', class:cls, title:label, 'aria-label':label, onclick:action, ...attrs}, body)
const iconBtn = (glyph, label, action, attrs) => button('icon-button', label, action, icon(glyph), attrs)
const focus = node => node?.focus({preventScroll:true})
const keyNode = key => key ? document.querySelector('[data-key="' + CSS.escape(key) + '"]') : null
const keyAttr = key => ({ 'data-key':key })
const announce = text => { byId('announce').textContent = text }
const sum = tasks => tasks.reduce((n,t) => n + t.progress, 0)
const groupKey = s => ui.project + ':' + s
const isExpanded = s => ui.sections.get(groupKey(s)) ?? F.open.includes(s)
function toggleSection(s) { ui.sections.set(groupKey(s), !isExpanded(s)); render() }
function flip(key) { if (!ui.expanded.delete(key)) ui.expanded.add(key); render() }
function navigate(id) {
  ui.project = id; ui.pending = null; ui.menu = false; render(); port.scrollTop = 0; focus(keyNode('current'))
}
function meter(n, label) {
  return el('span', {class:fb('meter'),role:'meter','aria-label':label,'aria-valuenow':n,'aria-valuemin':0,'aria-valuemax':F.percent},
    el('span',{class:fb('fill'),style:'width:'+percent(n)}))
}
function summary(tasks, direct) {
  const open = tasks.filter(BoardModel.open)
  const scope = box('scope', el('strong', {}, ui.project ? copy.folderScope : copy.all), el('small',{},copy.tally(tasks)))
  if (!open.length) return box(fb('summary'),scope,ui.project ? null : box(fb('clean'),span(fb('fish'),icon('fish',44)),copy.clean))
  const stack = el('div',{class:fb('stack'),role:'group','aria-label':copy.open}), legend = box(fb('counts'))
  for (const s of F.open) {
    const n = open.filter(t => t.status === s).length
    if (!n) continue
    const name = F.statusNames[s], label = copy.counted(name,n)
    // A subtree-only count is data, not a control for an empty direct section.
    const piece = (kind, children, attrs = {}) => direct.some(t => t.status === s)
      ? button(fb(kind), label, () => toggleSection(s), children, {'data-status':s,'aria-expanded':isExpanded(s),'aria-controls':'section-'+s,...keyAttr(kind+s),...attrs})
      : el('span',{class:fb(kind),'data-status':s,title:label,...attrs},children)
    stack.append(piece('segment',[],{style:'width:'+percent(n/open.length*F.percent)}))
    legend.append(piece('count',[el('strong',{},n),name]))
  }
  const average = Math.round(sum(open)/open.length)
  return box(fb('summary'),scope,stack,legend,box(fb('overall'),copy.average,meter(average,copy.average),span(fb('percent'),percent(average))))
}
function breadcrumbs() {
  const nav = el('nav',{class:'crumbs','aria-label':copy.path})
  const path = [{id:F.home,name:copy.home},...board.path(ui.project)]
  const separator = () => el('span',{class:'separator','aria-hidden':true},'/')
  const jump = (p,cls) => button(cls,p.name,() => navigate(p.id),p.name)
  const middle = path.length > F.shortPath ? path.slice(1,-2) : []
  for (const [index,p] of path.entries()) {
    if (middle.includes(p)) {
      if (p !== middle[0]) continue
      const toggle = button('crumb',copy.middle,() => { ui.menu = !ui.menu; render(); if(ui.menu) focus(document.querySelector('.ancestor')) },'…',
        {...keyAttr('menu'),'aria-expanded':ui.menu,'aria-controls':'ancestor-list'})
      const items = el('div',{class:'ancestors',id:'ancestor-list',hidden:ui.menu?null:''},middle.map(a => jump(a,'ancestor')))
      nav.append(separator(),span('more', toggle, items)); continue
    }
    if (index) nav.append(separator())
    nav.append(p.id === ui.project ? el('span',{class:'current',tabindex:-1,'aria-current':'page',title:p.name,...keyAttr('current')},p.name) : jump(p,'crumb'))
  }
  return box('crumb-row',nav,ui.project && ui.project !== F.defaultId ? iconBtn('trash',copy.delete,deletePrompt,keyAttr('delete')) : null)
}
function folderSection() {
  const children = board.children(ui.project).map(p => ({p,tasks:board.scope(p.id)}))
  if (!children.length) return null
  const hidden = ui.project ? 0 : children.filter(({tasks}) => BoardModel.completed(tasks)).length
  const header = box('section-bar',el('h2',{},copy.projects), hidden ? button('reveal',copy.toggleCompleted(ui.showCompleted,hidden),() => {ui.showCompleted=!ui.showCompleted;render()},undefined,
    {...keyAttr('completed'),'aria-pressed':ui.showCompleted}) : null)
  const visible = children.filter(({tasks}) => ui.project || ui.showCompleted || !BoardModel.completed(tasks))
  return box('folders',header,el('ul',{class:'folder-list'},visible.map(({p,tasks}) => el('li',{},button('folder',p.name,() => navigate(p.id),[
    span('folder-icon',icon('folder',19)),span('grow',el('strong',{},p.name),span('tally',copy.tally(tasks))),span('ahead',icon('chevron',14))
  ],{'aria-label':p.name + ', ' + copy.tally(tasks)})))))
}
function note(t) {
  if (!t.note) return null
  const key = 'note:'+t.id, long = t.note.length > F.longNote, expanded = ui.expanded.has(key), label = expanded ? copy.less : copy.more
  return box(fb('note-box'),el('p',{class:fb('note') + (long && !expanded ? ' '+fb('clamp') : '')},t.note),
    long ? button(fb('link'),label,()=>flip(key),label,{'aria-expanded':expanded,...keyAttr(key)}) : null)
}
function sessions(t) {
  if (!t.sessions.length) return null
  return el('ul',{class:fb('sessions')},t.sessions.map(s => el('li',{class:fb('session'),'data-fishball-session-state':s.state},span(fb('short-id'),s.id),s.name,span(fb('badge'),s.state))))
}
function startAction(t) {
  ui.pending = ui.pending === t.id ? null : t.id; ui.instruction='';render();focus(keyNode(ui.pending && !BoardModel.open(t) ? 'instruction' : 'slot:'+t.id))
}
function controls(t) {
  const open = BoardModel.open(t), pending = ui.pending === t.id
  const label = pending ? copy.cancel : (open ? copy.drop : copy.reopen) + ' task'
  const slot = span(fb('slot'),iconBtn(pending ? 'close' : open ? 'archive' : 'reopen',label,()=>startAction(t),keyAttr('slot:'+t.id)))
  return span(fb('owners'),t.status === status.review ? button('outline '+fb('approve'),copy.approve+' '+t.title,()=>change(t,status.done),copy.approve,keyAttr('approve:'+t.id)) : null,slot)
}
function confirmAction(t) {
  if (ui.pending !== t.id) return null
  if (BoardModel.open(t)) return box(fb('confirm'),el('strong',{},copy.dropQuestion),span('tally',copy.stopRelease+': '+t.sessions.length),
    button('outline',copy.drop,()=>change(t,status.dropped)))
  const length = () => Array.from(ui.instruction.trim()).length
  const valid = () => length() > 0 && length() <= F.instructionLimit
  const submit = () => {if(valid()) change(t,status.todo)}
  const btn = button('primary',copy.reopen,submit)
  const field = el('input',{class:fb('input'),type:'text',placeholder:copy.reopenField,'aria-label':copy.reopenField,...keyAttr('instruction'),
    oninput:e=>{ui.instruction=e.target.value;btn.disabled=!valid()},onkeydown:e=>{if(e.key==='Enter') submit()}})
  field.value=ui.instruction;btn.disabled=!valid();return box(fb('confirm'),field,btn)
}
function taskRow(t) {
  const open = BoardModel.open(t), name = F.statusNames[t.status], key = 'details:'+t.id, expanded = ui.expanded.has(key)
  const title = button(fb('quote'),copy.quote(t.title),()=>quote(t),[span(fb('title'),t.title),span(fb('quote-mark'),icon('quote',14))])
  const chip = span(fb('chip'),name), n = t.sessions.filter(s => s.state === F.running).length
  const click = e => {if(ui.pending !== t.id && !e.target.closest('button,input,.'+fb('confirm')) && !window.getSelection()?.toString()) quote(t)}
  const top = open ? el('div',{class:fb('card'),onclick:click},box(fb('head'),title),box(fb('meta'),chip,meter(t.progress,copy.progress),span(fb('percent'),percent(t.progress)),controls(t)),
    confirmAction(t), n ? span(fb('running'),copy.total(n,'session')+' running') : null,sessions(t),note(t))
    : el('div',{class:fb('line'),onclick:click},span(fb('mark'),icon(t.status,14)),title,chip,t.note ? button(fb('toggle'),copy.details,()=>flip(key),span(fb('chevron'),icon('chevron',14)),{'aria-expanded':expanded,...keyAttr(key)}) : null,controls(t))
  return el('li',{'data-status':t.status,'data-row':t.id,class:open?null:fb('condensed')},top,
    !open && (expanded || ui.pending===t.id) ? box(fb('details'),confirmAction(t),expanded?note(t):null) : null)
}
function sections(tasks) {
  return Object.entries(F.statusNames).flatMap(([s,name]) => {
    const rows = tasks.filter(t=>t.status===s)
    if (!rows.length) return []
    const label = copy.counted(name,rows.length), expanded = isExpanded(s)
    return el('section',{class:fb('group')},el('h3',{},button(fb('group-toggle'),label,()=>toggleSection(s),[span(fb('chevron'),icon('chevron',14)),label],
      {'aria-expanded':expanded,'aria-controls':'section-'+s,...keyAttr(groupKey(s))})),
      el('ul',{class:fb('list'),id:'section-'+s,hidden:expanded?null:''},expanded?rows.map(taskRow):[]))
  })
}
const motion = Object.freeze({duration:160, easing:'ease-out', reduce:'(prefers-reduced-motion: reduce)'})
function taskNode(id) { return content.querySelector('[data-row="' + CSS.escape(id) + '"]') }
function change(t, next) {
  // Preserve a surviving visible neighbour, not the clicked card: its destination may be folded.
  const old = t.status, offset = port.scrollTop, top = sticky.getBoundingClientRect().bottom, bottom = port.getBoundingClientRect().bottom
  const visible = rect => rect.bottom > top && rect.top < bottom
  const anchor = [...content.querySelectorAll('[data-row]')].filter(row => row.dataset.row !== t.id)
    .map(row => ({id:row.dataset.row, rect:row.getBoundingClientRect()})).find(a => visible(a.rect))
  const source = taskNode(t.id), before = source.getBoundingClientRect()
  const animate = !matchMedia(motion.reduce).matches && visible(before)
  const exit = animate ? source.cloneNode(true) : null
  if (next === status.todo) board.reopen(t,ui.instruction.trim()); else board.close(t,next)
  ui.pending = null; ui.instruction = ''; render(); port.scrollTop = offset
  if (anchor) {
    const row = taskNode(anchor.id); if(row) port.scrollTop += row.getBoundingClientRect().top - anchor.rect.top
  }
  const moved = taskNode(t.id), options = {duration:motion.duration, easing:motion.easing}
  if (animate && moved && visible(moved.getBoundingClientRect())) {
    const delta = before.top - moved.getBoundingClientRect().top
    moved.animate([{transform:'translateY('+delta+'px)'},{transform:'none'}],options)
  } else if (exit) {
    // Inert snapshot only. The original action must disappear immediately, even during its exit.
    const layer = box('exit-layer',exit); layer.inert = true; layer.setAttribute('aria-hidden','true')
    const height = bottom - top
    Object.assign(layer.style,{left:before.left+'px',top:top+'px',width:before.width+'px',height:height+'px'})
    exit.style.transform = 'translateY('+(before.top-top)+'px)'; document.querySelector('.pane').append(layer)
    exit.animate([{opacity:1},{opacity:0}],options).finished.finally(()=>layer.remove())
  }
  focus(keyNode(groupKey(old)) ?? keyNode('current')); announce(t.title + ': ' + F.statusNames[next])
}
function deletePrompt() {
  const p = board.project(ui.project), rows = board.scope(p.id)
  const counts = [[copy.removeFolders,board.subtree(p.id).size],[copy.dropTasks,rows.length],[copy.stopRelease,BoardModel.sessions(rows)],[copy.dest,board.project(F.defaultId).name]]
  const cancel = button('outline',copy.cancel,()=>dialog.close())
  dialog.replaceChildren(box('dialog-head',icon('trash'),el('h2',{class:fb('heading'),id:'delete-title'},copy.deleteTitle(board.path(p.id).map(level => level.name).join(' / ')))),
    el('dl',{},counts.map(([label,value]) => [el('dt',{},label),el('dd',{},value)])),
    box('dialog-actions',cancel,button('danger',copy.delete,()=>{ dialog.close();board.deleteProject(p.id);navigate(p.parent) })))
  dialog.showModal();focus(cancel)
}
function quote(t) {
  ui.quotes.push({title:t.title,text:JSON.stringify({id:t.id,title:t.title})});drawDraft();announce(copy.draft+': '+t.title)
}
function drawDraft() {
  const draft=byId('draft'); draft.hidden=!ui.quotes.length || ui.settings
  draft.replaceChildren(el('h2',{},copy.draft),box('draft-row',ui.quotes.map((q,i)=>el('div',{class:'draft-token',title:q.text},icon('quote',12),span('',q.title),
    iconBtn('close',copy.unquote(q.title),()=>{ui.quotes.splice(i,1);drawDraft();focus(draft.querySelector('button') ?? keyNode('current'))})))))
}
function settings() {
  const select = el('select',{class:fb('select'),id:'model',onchange:e=>{ui.model=e.target.value}},copy.models.map(name=>el('option',{},name)))
  select.value=ui.model
  return box(fb('section'),el('label',{for:'model',class:fb('subheading')},copy.model),select)
}
function render() {
  const active = document.activeElement?.dataset.key, offset = port.scrollTop
  const switchScreen = () => { ui.settings=!ui.settings;ui.pending=null;ui.menu=false;render();port.scrollTop=0;focus(keyNode('settings')) }
  byId('titlebar').replaceChildren(span('heading-icon',icon('fish',18)),el('h1',{class:fb('heading')},ui.settings?copy.setting:copy.board),
    iconBtn(ui.settings?'close':'settings',ui.settings?copy.back:copy.setting,switchScreen,keyAttr('settings')))
  if(ui.settings){sticky.replaceChildren();content.replaceChildren(settings())}
  else {
    const direct = ui.project ? board.direct(ui.project) : []
    sticky.replaceChildren(breadcrumbs(),summary(board.scope(ui.project),direct))
    const folders=folderSection(), groups=sections(direct)
    content.replaceChildren(...[folders,...groups].filter(Boolean)); if(!folders && !groups.length) content.append(el('p',{class:fb('empty')},copy.empty))
  }
  drawDraft();port.scrollTop=offset;focus(keyNode(active))
}
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape' || dialog.open) return
  if(ui.menu){ui.menu=false;render();focus(keyNode('menu'))}
  else if(ui.pending){const id=ui.pending;ui.pending=null;render();focus(keyNode('slot:'+id))}
})
document.addEventListener('pointerdown',e=>{
  if(ui.menu && !e.target.closest('.more')) {ui.menu=false;byId('ancestor-list').hidden=true;keyNode('menu').setAttribute('aria-expanded','false')}
})
render()
