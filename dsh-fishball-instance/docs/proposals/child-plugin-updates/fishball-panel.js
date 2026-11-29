/** Offline fixture controller for the official plugin manager's Fishball tab.
 *  The two templates below are source-rendered snapshots from before.html
 *  (client.fishball.js FishballTab / PluginCard); they use the host's original CSS.
 *  Only fixture data and event handlers change. No DSH, filesystem or registry calls.
 */
(() => {
  'use strict'
  const shellMarkup = `<div class="fb-instance-fb-tab" data-fishball-tab="true">
<div class="fb-instance-fb-head">
<p class="fb-instance-fb-intro">Plugins for the embedded Fishball. They are installed by this DSH into Fishball&#x27;s own profile; updates take effect after Fishball restarts.</p>
<div class="fb-instance-fb-toolbar">
<button type="button" class="_button_1ulci_2 _outline_1ulci_56 _sm_1ulci_28" aria-busy="false" data-fishball-instance-restart="true">Restart</button>
<button type="button" class="_button_1ulci_2 _primary_1ulci_36 _sm_1ulci_28" data-fishball-install-open="true">
<span class="_icon_1ulci_78">
<svg width="14" height="14" data-icon="dsw-icon-plus-outline-regular" aria-hidden="true">
<use href="#dsw-icon-plus-outline-regular">
</use>
</svg>
</span>Install for Fishball</button>
</div>
</div>
<section class="fb-instance-fb-group">
<div class="fb-instance-fb-group-head">
<h3 class="fb-instance-fb-group-title">Installed in Fishball</h3>
</div>
<ul class="fb-instance-fb-cards">
</ul>
</section>
</div>`
  const cardMarkup = `<li class="fb-instance-fb-card" data-fishball-plugin="@marshlight/field-journal">
<div class="fb-instance-fb-card-head">
<span class="fb-instance-fb-card-icon" aria-hidden="true">
<svg width="22" height="22" data-icon="dsw-icon-plugin-pinwheel-outline-regular" aria-hidden="true">
<use href="#dsw-icon-plugin-pinwheel-outline-regular">
</use>
</svg>
</span>
<div class="fb-instance-fb-card-main">
<div class="fb-instance-fb-title-row">
<span class="fb-instance-fb-card-title">@marshlight/field-journal</span>
<span class="_tag_brmue_4" data-tone="neutral">1.4.0</span>
</div>
<p class="fb-instance-fb-card-desc">Field Journal · Keep a searchable journal of field observations.</p>
</div>
<div class="fb-instance-fb-card-end">
<span class="fb-instance-fb-bundle-toggle" data-fishball-toggle-wrap="@marshlight/field-journal">
<button type="button" role="switch" aria-checked="true" aria-label="Enable @marshlight/field-journal in Fishball" class="_switch_1ik0f_5">
<span class="_thumb_1ik0f_33">
</span>
</button>
</span>
<button type="button" class="fb-instance-fb-delete-btn" aria-busy="false" aria-label="Uninstall" title="Uninstall" data-fishball-uninstall="@marshlight/field-journal">
<svg width="16" height="16" data-icon="dsw-icon-trash-outline-regular" aria-hidden="true">
<use href="#dsw-icon-trash-outline-regular">
</use>
</svg>
</button>
</div>
</div>
</li>`
  const fixtures = [
    {"id":"@marshlight/field-journal","version":"1.4.0","description":"Field Journal · Keep a searchable journal of field observations.","enabled":true,"source":"Registry","target":"1.5.0"},
    {"id":"@emberdesk/color-notes","version":"2.2.1","description":"Color Notes · Save palette notes alongside your work.","enabled":true,"source":"Registry","target":"2.2.3"},
    {"id":"@waypost/pocket-atlas","version":"0.9.2","description":"Pocket Atlas · Browse a compact reference atlas.","enabled":false,"source":"Registry","target":null},
    {"id":"workshop-labels","version":"0.7.3","description":"Workshop Labels · Organize projects with custom labels.","enabled":false,"source":"Local copy","target":null},
    {"id":"fishball-core","version":"1.0.0-alpha.1","description":"Live link · Managed by Fishball. Edit the checkout to change this plugin.","source":"Live link","protected":true,"enabled":true}
  ]
  // Fixed inspection results, not a spec parser: the preview never resolves arbitrary input.
  const catalog = [
    ['@papertrail/margin-notes', '1.3.0', 'Registry', 'Keep short notes beside a Fishball conversation.'],
    ['@tidepool/focus-timer', '2.1.0', 'Registry', 'Track focused work sessions in Fishball.'],
    ['workshop-tools', '0.4.1', 'Local copy', 'Local plugin copied into the child profile.', 'file:/sample/plugins/workshop-tools'],
    ['clipping-book', '1.1.0', 'GitHub', 'Install a bundle from a selected revision.', 'github:papertrail/clipping-book#v1.1.0'],
  ]
  const PHASE_MS = 1050
  const forPreview = new Map()
  const fb = part => 'fb-instance-fb-' + part
  const el = (tag, text, cls) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text) node.textContent = text
    return node
  }
  const template = markup => {
    const t = el('template'); t.innerHTML = markup; return t.content.firstElementChild
  }
  const panelTemplate = template(shellMarkup), cardTemplate = template(cardMarkup)
  const stock = (label, onClick, {primary = false, modal = false} = {}) => {
    const from = primary ? '[data-fishball-install-open]' : '[data-fishball-instance-restart]'
    const b = panelTemplate.querySelector(from).cloneNode(false)
    b.removeAttribute(from.slice(1,-1)); b.removeAttribute('aria-busy')
    if (modal) b.classList.replace('_sm_1ulci_28', '_md_1ulci_23')
    b.textContent = label; b.onclick = onClick
    return b
  }
  const tag = text => {
    const t = cardTemplate.querySelector('[data-tone]').cloneNode(false)
    t.textContent = text; return t
  }
  const query = new URLSearchParams(location.search)
  const off = query.get('instance') === 'off'
  const lifecycle = off ? 'Applies at the next Fishball start.' : 'Fishball restarts to apply this change.'

  function createPanel(state) {
    const panel = panelTemplate.cloneNode(true), get = part => panel.querySelector('.' + fb(part))
    const restart = panel.querySelector('[data-fishball-instance-restart]'), install = panel.querySelector('[data-fishball-install-open]')
    if (off) restart.remove() // A stopped, disabled instance cannot be started from its plugin tab.
    const heading = get('group-head'), headingGroup = el('header', '', fb('group'))
    heading.replaceWith(headingGroup); headingGroup.append(heading)
    const check = stock('Check for updates', refresh), all = stock('Update all', () => update(eligible()))
    const toolbar = el('div', '', fb('toolbar')); toolbar.append(check, all); heading.append(toolbar)
    const status = el('p', '', fb('empty')); status.setAttribute('role', 'status'); headingGroup.append(status)
    const rows = fixtures.filter(r => state !== 'local' || r.source !== 'Registry').map(r => ({...r}))
    const eligible = () => rows.filter(r => r.source === 'Registry' && !r.protected && r.target && r.version !== r.target && !r.failed)
    const staged = () => rows.filter(r => r.staged)
    const allowedChange = () => !job && (off || !staged().length)
    const stage = (r, target) => { r.version = target; r.staged = true }
    let notice = '', job = null, modal = null, failNext = query.get('outcome') === 'failed'
    const [journal, color] = rows
    const choices = rs => rs.map(row => ({row, from: row.version, to: row.target}))
    const snapshot = choices(eligible())
    if (state === 'current') snapshot.forEach(({row,to}) => row.version = to)
    if (['batch','restart','failed'].includes(state)) stage(journal, journal.target)
    if (state === 'restart') stage(color, color.target)
    if (state === 'failed') color.failed = true
    // URL fixtures freeze progress for review; only an explicit action advances a job.
    if (state === 'batch') job = {plan:snapshot, at:1}
    if (state === 'updating') job = {plan:snapshot.slice(0,1), at:0}

    function summary() {
      if (job?.plan) {
        const {row,from,to} = job.plan[job.at]
        return 'Updating ' + (job.at + 1) + ' of ' + job.plan.length + ': ' + row.id + ' · Checking result ' + from + ' → ' + to + (job.at ? '. Earlier updates are staged.' : '.')
      }
      if (job) return job.message
      const pending = staged(), failure = rows.find(r => r.failed)
      const apply = !pending.length ? '' : (off ? 'Applies at next start: ' : 'Restart needed: ') + pending.map(r => r.id + ' ' + r.version).join(', ') + ' staged.'
      if (failure) return 'Update failed: ' + failure.id + '. Restored and verified ' + failure.version + '. Check for updates before retrying. ' + apply
      if (apply) return apply + (off ? '' : ' Use Restart before installing, switching or removing plugins.')
      const count = eligible().length
      const result = count ? count + (count === 1 ? ' update available.' : ' updates available.') + (off ? ' Applies at next start.' : ' Restart Fishball once to apply updates.') :
        rows.some(r => r.source === 'Registry') ? 'Registry plugins are up to date.' : 'No registry plugins to update. Local copies and live links are excluded.'
      return [notice, result].filter(Boolean).join(' ')
    }
    function renderCard(r) {
      const card = cardTemplate.cloneNode(true), part = name => card.querySelector('.' + fb(name))
      card.dataset.fishballPlugin = r.id; part('card-title').textContent = r.id
      part('card-desc').textContent = r.description
      card.querySelector('[data-tone]').textContent = r.version
      const active = job?.plan?.[job.at]?.row === r
      const stateLabel = active ? 'Checking result' : r.failed ? 'Rolled back' : r.staged ? (off ? 'Next start' : 'Staged') : null
      if (r.source !== 'Registry') part('title-row').append(tag(r.source))
      if (stateLabel) part('title-row').append(tag(stateLabel))
      if (r.protected) { part('card-end').remove(); return card }
      if (eligible().includes(r)) {
        const button = stock('Update to ' + r.target, () => update([r]))
        button.disabled = Boolean(job); button.dataset.fishballUpdate = r.id
        part('card-end').prepend(button)
      }
      const toggle = card.querySelector('[role=switch]'), remove = card.querySelector('[data-fishball-uninstall]')
      part('bundle-toggle').dataset.fishballToggleWrap = r.id
      toggle.setAttribute('aria-checked', String(r.enabled)); toggle.setAttribute('aria-label', 'Enable ' + r.id + ' in Fishball')
      remove.dataset.fishballUninstall = r.id
      toggle.disabled = remove.disabled = !allowedChange()
      toggle.onclick = () => {
        if (!allowedChange()) return
        r.enabled = !r.enabled; r.note = (r.enabled ? 'Enabled. ' : 'Disabled. ') + lifecycle; draw()
        get('cards').querySelectorAll('[data-fishball-plugin]').forEach(c => { if (c.dataset.fishballPlugin === r.id) c.querySelector('[role=switch]').focus() })
      }
      remove.onclick = () => confirmChange('Uninstall ' + r.id + ' from Fishball?',
        'It is removed from Fishball only. This DSH keeps its own copy. ' + lifecycle, 'Uninstall', () => {
          if (!allowedChange()) return
          rows.splice(rows.indexOf(r),1); notice = 'Removed ' + r.id + '. ' + lifecycle; draw(); install.focus()
        })
      if (r.note) card.append(el('p', r.note, fb('card-note')))
      return card
    }
    function draw() {
      check.disabled = Boolean(job) || !rows.some(r => r.source === 'Registry')
      all.disabled = Boolean(job) || !eligible().length
      install.disabled = !allowedChange(); restart.disabled = Boolean(job)
      status.className = fb(rows.some(r => r.failed) ? 'error' : 'empty'); status.textContent = summary()
      get('cards').replaceChildren(...rows.map(renderCard))
    }
    function refresh() {
      if (check.disabled) return
      job = {message:'Checking registry plugins…'}; draw()
      setTimeout(() => { rows.forEach(r => { r.failed = false }); job = null; notice = 'Checked just now.'; draw() }, PHASE_MS)
    }
    function update(selected) {
      if (job || !selected.length || !selected.every(r => eligible().includes(r))) return
      job = {plan:choices(selected), at:0}; notice = ''; draw()
      const advance = () => {
        const {row,to} = job.plan[job.at]
        if (failNext && job.at === job.plan.length - 1) { row.failed = true; failNext = false; job = null }
        else { stage(row,to); if (++job.at === job.plan.length) job = null }
        draw(); if (job) setTimeout(advance, PHASE_MS)
      }
      setTimeout(advance, PHASE_MS)
    }
    // The host source-renders Modal and Input; this controller supplies only their slots.
    function openModal(title, description, opener = document.activeElement) {
      if (modal) modal.close()
      const overlay = document.querySelector('#dsh-modal').content.firstElementChild.cloneNode(true)
      const dialog = overlay.querySelector('[role=dialog]'), body = dialog.querySelector('[data-preview-body]'), footer = dialog.querySelector('[data-preview-footer]')
      dialog.setAttribute('aria-label', title); dialog.querySelector('h2').textContent = title
      const desc = dialog.querySelector('p'); if (description) desc.textContent = description; else desc.remove()
      const close = () => { overlay.remove(); modal = null; if (opener?.isConnected) opener.focus() }
      const action = (label, fn, primary = false) => stock(label, fn, {modal:true, primary})
      dialog.querySelector('[aria-label=Close]').onclick = close
      // Use the dispatch path: inspecting a spec replaces the clicked footer button.
      overlay.onclick = event => { if (!event.composedPath().includes(dialog)) close() }
      overlay.onkeydown = e => {
        if (e.key === 'Escape') { e.preventDefault(); close(); return }
        if (e.key !== 'Tab') return
        const items = [...dialog.querySelectorAll('button:enabled,input:enabled')]
        const end = items.at(-1), first = items[0]
        if (e.shiftKey && [first,dialog].includes(document.activeElement)) { e.preventDefault(); end.focus() }
        else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus() }
      }
      modal = {close,body,footer,action,dialog}; document.body.append(overlay); dialog.focus(); return modal
    }
    function confirmChange(title, description, label, apply) {
      const {close,body,footer,action} = openModal(title, description)
      body.remove(); footer.replaceChildren(action('Cancel',close), action(label,() => { close(); apply() },true))
    }
    restart.onclick = () => {
      if (off || job) return
      confirmChange('Restart Fishball?', 'Running work in Fishball stops and the Fishball window reloads.', 'Restart', () => {
        job = {message:'Restarting Fishball…'}; draw()
        setTimeout(() => { staged().forEach(r => { r.staged = false }); job = null; notice = 'Fishball is ready.'; draw() }, PHASE_MS)
      })
    }
    install.onclick = () => {
      if (!allowedChange()) return
      const {close,body,footer,action} = openModal('Install for Fishball')
      const fields = el('div', '', fb('dialog')); body.replaceChildren(fields)
      const hint = text => el('p', text, fb('empty'))
      const trust = () => hint("Only install plugins you trust: a plugin runs with Fishball's access.")
      const edit = (text = '') => {
        const label = el('label', 'Package'), wrap = document.querySelector('#dsh-input').content.firstElementChild.cloneNode(true), input = wrap.querySelector('input')
        input.id = label.htmlFor = 'fishball-preview-install-spec'; input.value = text
        input.placeholder = 'Package name, Git address, or absolute path'; input.setAttribute('data-modal-autofocus','true')
        const problem = el('p', '', fb('error')); problem.setAttribute('role','alert'); problem.hidden = true
        fields.replaceChildren(hint('Installs a plugin into the embedded Fishball only. This DSH is not changed.'), label, wrap, hint('Preview package: ' + catalog[0][0]), problem, trust())
        const inspect = action('Check', () => {
          const spec = input.value.trim()
          const found = catalog.find(([id,version,source,,exact]) => source === 'Registry' ? [id,id + '@' + version].includes(spec) : spec === exact)
          // Never present an unknown or already-managed spec as a verified package.
          const existing = rows.find(r => spec === r.id || spec.startsWith(r.id + '@'))
          if (!found || existing || rows.some(r => r.id === found[0])) {
            problem.textContent = existing?.protected ? 'This plugin is part of Fishball itself.' : existing || found ? 'Fishball already has this package.' : 'No inspection fixture for that spec. Try ' + catalog[0][0] + '.'
            problem.hidden = false; input.setAttribute('aria-invalid','true'); input.focus(); return
          }
          const [id,version,source,description,exact] = found
          const name = el('p'); name.append(el('strong',id,fb('name')), ' ', tag(version))
          fields.replaceChildren(name,el('p',description),hint('From ' + (exact || "pnpm's registry")),trust())
          footer.replaceChildren(action('Back', () => edit(spec)),action('Confirm install', () => {
            if (!allowedChange()) return
            rows.push({id,version,source,description,enabled:true}); close(); notice = 'Installed ' + id + ' ' + version + '. ' + lifecycle; draw()
          }, true)); footer.firstElementChild.focus()
        }, true)
        inspect.disabled = !input.value.trim()
        input.oninput = () => { inspect.disabled = !input.value.trim(); problem.hidden = true; input.removeAttribute('aria-invalid') }
        input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); inspect.click() } }
        footer.replaceChildren(action('Cancel', close),inspect); input.focus()
      }
      edit()
    }
    draw()
    return {panel, leave() { modal?.close(); panel.remove() }}
  }
  window.FishballPanel = {mount(root, {state = 'available'} = {}) {
    // Returning to the Fishball tab observes the same job; tab navigation isn't cancellation.
    if (!forPreview.has(state)) forPreview.set(state, createPanel(state))
    const view = forPreview.get(state); root.replaceChildren(view.panel); return view.leave
  }}
})()
