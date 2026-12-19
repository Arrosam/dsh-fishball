// TBUI accessible readers and interaction helpers (harness only). Queries use names, roles, states and the
// contract's labels/routes, so any accessible markup satisfying the requirements can pass.
import assert from 'node:assert/strict'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { HOME, V3 } from './constants.mjs'
import { TBUI } from './tbui-constants.mjs'

export const norm = (s) => String(s).replace(/[\s\u00a0]+/g, ' ').trim()
export const truthy = (v) => v === true || v === 'true'
export const attrOn = (v) => truthy(v) || v === ''
export const show = (v) => JSON.stringify(v)
export const clone = (value) => JSON.parse(JSON.stringify(value))

export function parentMap(tab) { return new Map(tab.walk().map(({ node, parent }) => [node, parent])) }

export function isHidden(tab, node, parents = parentMap(tab)) {
  for (let at = node; at; at = parents.get(at)) {
    if (typeof at === 'string') continue
    if (attrOn(at.props?.hidden)) return true
    const style = at.props?.style
    if (style && typeof style === 'object' && (style.display === 'none' || style.visibility === 'hidden')) return true
  }
  return false
}

export function visibleIn(tab, root = tab.tree()) {
  const parents = parentMap(tab)
  const nodes = Array.isArray(root) ? root : [root]
  return findAll(nodes, (n) => !isHidden(tab, n, parents))
}

export function visibleText(tab, root = tab.tree()) {
  const parents = parentMap(tab)
  const walk = (node) => {
    if (typeof node === 'string') return node
    if (isHidden(tab, node, parents)) return ''
    return (node.children ?? []).map(walk).join(' ')
  }
  const nodes = Array.isArray(root) ? root : [root]
  return norm(nodes.map(walk).join(' '))
}

function labelledByText(tab, node) {
  const props = node.props ?? {}
  const out = []
  if (typeof props['aria-label'] === 'string' && props['aria-label'].trim()) out.push(norm(props['aria-label']))
  if (typeof props['aria-labelledby'] === 'string') {
    for (const id of props['aria-labelledby'].split(/\s+/).filter(Boolean)) {
      const label = findAll(tab.tree(), (n) => String(n.props?.id ?? '') === id)[0]
      if (label) out.push(norm(textOf(label)))
    }
  }
  return out.filter(Boolean)
}

export function accessibleName(tab, node) {
  const labelled = labelledByText(tab, node)
  if (labelled.length) return labelled.join(' ')
  const text = norm(textOf(node))
  if (text) return text
  const props = node?.props ?? {}
  for (const key of ['title', 'placeholder', 'alt']) if (typeof props[key] === 'string' && props[key].trim()) return norm(props[key])
  return ''
}

export function namesOf(tab, node) {
  const props = node?.props ?? {}
  const out = [accessibleName(tab, node), norm(textOf(node))]
  for (const key of ['aria-label', 'title', 'placeholder', 'alt']) if (typeof props[key] === 'string' && props[key].trim()) out.push(norm(props[key]))
  return [...new Set(out.filter(Boolean))]
}

export function matchesAnyName(tab, node, patterns) {
  const names = namesOf(tab, node)
  return patterns.some((re) => names.some((value) => re.test(value)))
}

export function isDisabled(node) {
  const value = node?.props?.['aria-disabled']
  return truthy(node?.props?.disabled) || value === true || value === 'true'
}

/** Native buttons plus role button/menuitem controls, visible, in tree order. */
export function controlsIn(tab, root = tab.tree()) {
  return visibleIn(tab, root).filter((n) => n.tag === 'button' || n.props?.role === 'button' || n.props?.role === 'menuitem')
}
export function buttonsIn(tab, root = tab.tree()) { return visibleIn(tab, root).filter((n) => n.tag === 'button') }

export const PATTERN = Object.freeze({
  openSession: [/\bopen\b.*\bsession\b/i, /\bsession\b.*\bopen\b/i],
  // The Project-header avatar and each Home tile trigger name changing the Project icon.
  changeIcon: [/\bchange\s+project\s+icon\b/i, /更改项目图标/],
  // The separate outlined header text button that was removed (en and zh labels).
  removedChangeIcon: [/^change\s+icon$/i, /^更改图标$/],
  archive: [/\barchive project\b/i],
  unarchive: [/\bunarchive project\b/i],
  retryStart: [/\bretry start\b/i],
  startWithBrief: [/\bstart with brief\b/i],
  retry: [/^retry\b/i],
  delete: [/^delete\b/i, /\bdelete permanently\b/i, /\bdelete project\b/i],
  cancel: [/^cancel\b/i],
  saveName: [/^(save|rename|apply|confirm|ok|done)\b/i],
  renameTrigger: [/\brename\b/i, /\bedit\s+(project\s+)?name\b/i, /\bproject name\b/i],
})

export function findControls(tab, patterns, { root, includeMenus = true, enabledOnly = false } = {}) {
  const ps = Array.isArray(patterns) ? patterns : [patterns]
  return controlsIn(tab, root).filter((n) => matchesAnyName(tab, n, ps) && (includeMenus || n.tag === 'button' || n.props?.role === 'button') && (!enabledOnly || !isDisabled(n)))
}
export function findButton(tab, patterns, opts = {}) {
  return findControls(tab, patterns, opts).find((n) => n.tag === 'button' || opts.includeRole) ?? findControls(tab, patterns, opts)[0]
}

/** The native Project-header avatar button that opens the icon picker. */
export function headerIconTrigger(tab, root = tab.tree()) {
  return findControls(tab, PATTERN.changeIcon, { root }).find((n) => n.tag === 'button') ?? null
}
/** Separate text buttons labelled Change icon / 更改图标, which the Project header must not render. */
export function changeIconTextButtons(tab, root = tab.tree()) {
  return controlsIn(tab, root).filter((n) => matchesAnyName(tab, n, PATTERN.removedChangeIcon))
}
/** Empty generic containers in a header region: placeholders such as an actions wrapper with no actions. */
export function emptyHeaderPlaceholders(tab, root = tab.tree()) {
  return visibleIn(tab, root).filter((n) => {
    if (!['div', 'section', 'span'].includes(n.tag)) return false
    if ((n.children ?? []).some((child) => typeof child !== 'string')) return false
    if (norm(textOf(n)) !== '') return false
    const props = n.props ?? {}
    if (props.role || props['aria-label'] || props['aria-labelledby'] || props['aria-controls']) return false
    return true
  })
}

export function iconOptions(tab, root = tab.tree()) {
  const visible = visibleIn(tab, root)
  const pressed = visible.filter((n) => n.tag === 'button' && n.props?.['aria-pressed'] !== undefined && n.props?.['aria-pressed'] !== null)
  const withSvg = pressed.filter((n) => findAll([n], (m) => m.tag === 'svg').length > 0)
  if (withSvg.length === TBUI.icons.length) return withSvg
  const parents = parentMap(tab)
  const groups = new Map()
  for (const option of withSvg) {
    const parent = parents.get(option)
    if (!parent) continue
    if (!groups.has(parent)) groups.set(parent, [])
    groups.get(parent).push(option)
  }
  for (const group of groups.values()) if (group.length === TBUI.icons.length) return group
  const named = withSvg.filter((n) => matchesAnyName(tab, n, [/\b(folder|flag|rocket|book|wrench|flask|icon)\b/i]))
  if (named.length === TBUI.icons.length) return named
  return withSvg
}

export function optionForIcon(tab, iconId, root = tab.tree()) {
  const options = iconOptions(tab, root)
  const byName = options.filter((n) => matchesAnyName(tab, n, [new RegExp('(^|[^a-z])' + iconId + '([^a-z]|$)', 'i')]))
  if (byName.length === 1) return byName[0]
  if (options.length === TBUI.icons.length) return options[TBUI.icons.indexOf(iconId)]
  return byName[0]
}

export function pressedOptions(tab, root = tab.tree()) {
  return iconOptions(tab, root).filter((n) => truthy(n.props?.['aria-pressed']))
}

const SHAPE_ATTRS = ['d', 'points', 'href', 'xlinkHref', 'x', 'y', 'rx', 'ry', 'cx', 'cy', 'r', 'transform', 'id']
function shapeOf(node) {
  if (typeof node === 'string') return ''
  const props = node.props ?? {}
  const attrs = SHAPE_ATTRS.filter((k) => props[k] !== undefined && props[k] !== false && props[k] !== null).map((k) => k + '=' + String(props[k])).join(';')
  const kids = (node.children ?? []).map(shapeOf).filter(Boolean).join(',')
  return node.tag + (attrs ? '(' + attrs + ')' : '') + (kids ? '{' + kids + '}' : '')
}
export function svgNodesIn(node) { return findAll([node], (n) => n.tag === 'svg') }
export function svgSignature(svg) { return shapeOf(svg) }
export function iconShapesFromPicker(tab) {
  const map = {}
  for (const id of TBUI.icons) {
    const option = optionForIcon(tab, id)
    const svg = option ? svgNodesIn(option)[0] : undefined
    if (svg) map[id] = svgSignature(svg)
  }
  const options = iconOptions(tab)
  if (Object.keys(map).length !== TBUI.icons.length && options.length === TBUI.icons.length) {
    TBUI.icons.forEach((id, i) => { const svg = svgNodesIn(options[i])[0]; if (svg) map[id] = svgSignature(svg) })
  }
  return map
}
export function containsShape(tab, node, signature) {
  return Boolean(node) && svgNodesIn(node).some((svg) => svgSignature(svg) === signature)
}

export async function activate(tab, node, what = 'control') {
  if (!node) throw new Error('no ' + what)
  assert.ok(!isDisabled(node), what + ' is disabled')
  if (typeof node.props?.onClick === 'function') { await tab.press(node, what); return }
  const parents = parentMap(tab)
  for (let at = node; at; at = parents.get(at)) {
    if (typeof at === 'string') continue
    if (at.tag === 'form' && typeof at.props?.onSubmit === 'function') {
      at.props.onSubmit({ preventDefault() {}, stopPropagation() {}, currentTarget: at, target: at, nativeEvent: {} })
      await tab.settle()
      return
    }
  }
  if (typeof node.props?.onKeyDown === 'function') { await tab.keyBubbling(node, TBUI.key.enter); return }
  throw new Error(what + ' has no activation')
}

export async function pressEnter(tab, node) {
  if (!node) return
  await tab.keyBubbling(node, TBUI.key.enter)
}

export async function pressEscape(tab, node, stillOpen = () => true) {
  if (node) await tab.keyBubbling(node, TBUI.key.escape)
  if (stillOpen()) await tab.dispatchDocument('keydown', { key: TBUI.key.escape, code: TBUI.key.escape, target: tab.world.dom.body })
}

export async function ensurePicker(tab) {
  let options = iconOptions(tab)
  if (options.length > 0) return options
  const trigger = headerIconTrigger(tab) ?? controlsIn(tab).find((n) => matchesAnyName(tab, n, [/project icon|avatar|项目图标/i]))
  if (trigger) await activate(tab, trigger, 'Project icon avatar')
  options = iconOptions(tab)
  return options
}

/** The smallest drawn ancestor of the Project header actions that also shows the Project name. */
export function headerScope(tab, projectName) {
  const parents = parentMap(tab)
  const anchors = visibleIn(tab).filter((n) => n.tag === 'button' && matchesAnyName(tab, n, [...PATTERN.changeIcon, ...PATTERN.openSession, ...PATTERN.unarchive, ...PATTERN.startWithBrief]))
  let best = null
  for (const anchor of anchors) {
    for (let at = parents.get(anchor); at; at = parents.get(at)) {
      if (typeof at === 'string') continue
      if (!norm(textOf(at)).includes(projectName)) continue
      const size = visibleIn(tab, at).length
      if (!best || size < best.size) best = { node: at, size }
      break
    }
  }
  return best?.node ?? null
}

export function stateChips(tab, root = tab.tree()) {
  const words = new Set(TBUI.stateWords)
  const hits = findAll(Array.isArray(root) ? root : [root], (n) => words.has(norm(textOf(n))))
  return hits.filter((h) => !hits.some((other) => other !== h && contains(h, other)))
}
export function projectStateChip(tab, projectName) {
  const scope = headerScope(tab, projectName) ?? tab.tree()
  const chips = stateChips(tab, scope)
  if (chips.length === 0 && scope !== tab.tree()) return stateChips(tab, tab.tree())
  return chips
}

export function titleActions(tab, projectName) {
  const parents = parentMap(tab)
  const excluded = (node) => {
    for (let at = node; at; at = parents.get(at)) {
      if (typeof at === 'string') continue
      if (at.props?.[V3.hook.project] !== undefined || at.props?.[V3.hook.crumb] !== undefined) return true
      if (at.props?.[HOME.hook.zone] !== undefined) return true
    }
    return false
  }
  return controlsIn(tab).filter((n) => !excluded(n) && matchesAnyName(tab, n, [/rename|edit\s+(project\s+)?name|project name/i]) || (!excluded(n) && namesOf(tab, n).some((v) => v === projectName || v.includes(projectName))))
}

export function activeElementIs(tab, nodes) {
  const active = tab.activeElement()
  if (!active || active === tab.world.dom.body || active === tab.world.document?.body) return false
  return nodes.some((node) => {
    const element = tab.elementOf(node)
    if (!element) return false
    return element === active || Boolean(element.contains?.(active)) || Boolean(active.contains?.(element))
  })
}

export function dialogs(tab) {
  const hits = visibleIn(tab).filter((n) => n.tag === 'dialog' || n.props?.role === 'dialog' || n.props?.['aria-modal'] === true || n.props?.['aria-modal'] === 'true')
  return hits.filter((n) => !hits.some((other) => other !== n && contains(other, n)))
}
export function archiveDialog(tab, projectName) {
  return dialogs(tab).find((d) => norm(textOf(d)).includes(projectName)) ?? dialogs(tab)[0]
}
export function cancelIn(tab, root) { return findControls(tab, PATTERN.cancel, { root })[0] }
export function confirmArchiveIn(tab, root) {
  return findControls(tab, [/\barchive project\b/i, /^archive$/i, /^confirm\b/i], { root }).find((n) => !matchesAnyName(tab, n, PATTERN.cancel))
}

export function statusLines(tab) {
  const hits = visibleIn(tab).filter((n) => (n.props?.role === 'status' || n.props?.role === 'alert') && norm(textOf(n)) !== '')
  return hits.filter((h) => !hits.some((other) => other !== h && contains(h, other))).map((h) => norm(textOf(h)))
}
export function failureRetry(tab) {
  const all = findControls(tab, PATTERN.retry)
  return all.find((n) => !matchesAnyName(tab, n, PATTERN.retryStart)) ?? all[0]
}
export function overflowControl(tab) {
  const controls = controlsIn(tab)
  const popup = controls.find((n) => n.props?.['aria-haspopup'] === 'menu' || n.props?.['aria-haspopup'] === 'true')
  if (popup) return popup
  return controls.find((n) => matchesAnyName(tab, n, [/^more\b/i, /\bmore project actions\b/i, /\bproject actions\b/i, /^overflow$/i]) || namesOf(tab, n).some((v) => ['▾', '…', '⋯'].includes(v))) ?? null
}
export async function openOverflow(tab) {
  const trigger = overflowControl(tab)
  if (!trigger) throw new Error('no overflow control')
  await activate(tab, trigger, 'overflow')
  return trigger
}

export function formFields(tab, root = tab.tree()) {
  const blocked = new Set(['hidden', 'checkbox', 'radio', 'submit', 'button', 'file', 'range', 'color'])
  return visibleIn(tab, root).filter((n) => {
    if (n.tag === 'textarea') return true
    if (n.tag !== 'input') return false
    const type = String(n.props?.type ?? 'text').toLowerCase()
    return !blocked.has(type)
  })
}
export function descriptorsOf(tab, field) {
  const parents = parentMap(tab)
  const props = field.props ?? {}
  const out = [...namesOf(tab, field)]
  for (const key of ['name', 'id']) if (typeof props[key] === 'string' && props[key].trim()) out.push(props[key])
  if (props.id) {
    for (const label of findAll(tab.tree(), (n) => n.tag === 'label' && String(n.props?.for ?? n.props?.htmlFor ?? '') === String(props.id))) out.push(norm(textOf(label)))
  }
  for (let at = parents.get(field); at; at = parents.get(at)) if (typeof at !== 'string' && at.tag === 'label') { out.push(norm(textOf(at))); break }
  return [...new Set(out.filter(Boolean))]
}
export function inputValue(field) {
  const props = field?.props ?? {}
  if (props.value !== undefined && props.value !== null) return String(props.value)
  if (props.defaultValue !== undefined && props.defaultValue !== null) return String(props.defaultValue)
  if (field?.tag === 'textarea') return textOf(field)
  return ''
}
export function fieldFor(tab, pattern, root = tab.tree()) {
  return formFields(tab, root).find((f) => descriptorsOf(tab, f).some((v) => pattern.test(v)))
}

export async function renameInput(tab, project, root = tab.tree()) {
  const fields = formFields(tab, root)
  return fields.find((f) => inputValue(f) === project.name) ?? fields.find((f) => descriptorsOf(tab, f).some((v) => /\b(name|rename|title|project)\b/i.test(v))) ?? null
}
async function finishFieldEdit(tab, field, newValue, sent) {
  if (sent()) return
  const candidates = (await renameInput(tab, { name: newValue })) ? [await renameInput(tab, { name: newValue })] : [field]
  const current = candidates[0] ?? field
  const save = findControls(tab, [/^(save|rename|apply|confirm|ok|done)\b/i]).find((n) => !isDisabled(n) && !matchesAnyName(tab, n, [/cancel|retry/i]))
  if (save) await activate(tab, save, 'save')
  if (sent()) return
  await pressEnter(tab, current)
  if (sent()) return
  const parents = parentMap(tab)
  for (let at = current; at; at = parents.get(at)) {
    if (typeof at !== 'string' && at.tag === 'form' && typeof at.props?.onSubmit === 'function') {
      at.props.onSubmit({ preventDefault() {}, stopPropagation() {}, currentTarget: at, target: at, nativeEvent: {} })
      await tab.settle()
      break
    }
  }
  if (sent()) return
  current.props?.onBlur?.({ target: { value: newValue }, currentTarget: { value: newValue } })
  await tab.settle()
}

export async function renameProject(tab, project, newName, sent = () => false) {
  let input = await renameInput(tab, project)
  if (!input) {
    const triggers = controlsIn(tab).filter((n) => matchesAnyName(tab, n, PATTERN.renameTrigger) || namesOf(tab, n).some((v) => v === project.name || v.includes(project.name)))
    for (const trigger of triggers) {
      await activate(tab, trigger, 'rename')
      input = await renameInput(tab, project)
      if (input) break
    }
  }
  assert.ok(input, 'a Project name editor for ' + project.name)
  await tab.type(input, newName)
  await finishFieldEdit(tab, input, newName, sent)
}

export async function openBrief(tab) {
  if (briefFields(tab).goal) return
  const trigger = findControls(tab, PATTERN.startWithBrief).find((n) => n.tag === 'button') ?? findControls(tab, PATTERN.startWithBrief)[0]
  assert.ok(trigger, 'a Start with brief action')
  await activate(tab, trigger, 'Start with brief')
}
export function briefFields(tab, root = tab.tree()) {
  return {
    goal: fieldFor(tab, /\bgoal\b/i, root),
    criteria: fieldFor(tab, /\bcriteri(a|on)\b|\bacceptance\b/i, root),
    background: fieldFor(tab, /\bbackground\b/i, root),
  }
}

function commonContainer(tab, nodes) {
  const parents = parentMap(tab)
  const chains = nodes.map((node) => { const chain = []; for (let at = node; at; at = parents.get(at)) chain.push(at); return chain })
  if (chains.length === 0) return null
  const first = chains[0]
  for (const at of first) if (chains.every((chain) => chain.includes(at))) return at
  return null
}
export async function submitBrief(tab, sent = () => false) {
  if (sent()) return
  const fields = briefFields(tab)
  const present = Object.values(fields).filter(Boolean)
  const root = commonContainer(tab, present) ?? tab.tree()
  const submit = findControls(tab, [/^(start\b|submit\b|begin\b|create\b|confirm\b|save\b)/i], { root }).filter((n) => !isDisabled(n) && !matchesAnyName(tab, n, [/cancel|close|retry|with brief/i]))
  for (const button of submit) { await activate(tab, button, 'Start'); if (sent()) return }
  const last = fields.background ?? fields.criteria ?? fields.goal
  if (last) await pressEnter(tab, last)
  if (sent()) return
  const parents = parentMap(tab)
  for (let at = last; at; at = parents.get(at)) {
    if (typeof at !== 'string' && at.tag === 'form' && typeof at.props?.onSubmit === 'function') {
      at.props.onSubmit({ preventDefault() {}, stopPropagation() {}, currentTarget: at, target: at, nativeEvent: {} })
      await tab.settle()
      break
    }
  }
}

export function unarchiveInput(tab) {
  const fields = formFields(tab)
  return fields.find((f) => descriptorsOf(tab, f).some((v) => /\binstruction\b|\bunarchive\b|\boptional\b/i.test(v))) ?? (fields.length === 1 ? fields[0] : null)
}

export function projectEntryNode(tab, project, root = tab.tree()) {
  const byHook = visibleIn(tab, root).filter((n) => n.props?.[V3.hook.project] !== undefined && String(n.props[V3.hook.project]) === project.id)
  if (byHook.length) return byHook[0]
  return visibleIn(tab, root).find((n) => (n.tag === 'button' || typeof n.props?.onClick === 'function') && (norm(textOf(n)) === project.name || norm(textOf(n)).startsWith(project.name))) ?? null
}

export function archivedDisclosure(tab, count) {
  const buttons = controlsIn(tab).filter((n) => n.props?.['aria-expanded'] !== undefined && n.props?.['aria-expanded'] !== null)
  const named = buttons.filter((n) => matchesAnyName(tab, n, [/\barchived\s*[\(（]\s*\d+\s*[\)）]/i]))
  if (named.length) return named[0]
  const numbered = buttons.filter((n) => { const t = norm(textOf(n)); return /[\(（]\s*\d+\s*[\)）]/.test(t) && !/completed|show|hide/i.test(t) })
  if (count !== undefined) {
    const withCount = numbered.filter((n) => new RegExp('[\\(（]\\s*' + count + '\\s*[\\)）]').test(norm(textOf(n))))
    if (withCount.length === 1) return withCount[0]
  }
  return numbered[0]
}

export function writeControls(tab) {
  const actions = new Set(['drop', 'confirm-drop', 'reopen', 'confirm-reopen', 'approve', 'approve-step'])
  const byHook = visibleIn(tab).filter((n) => actions.has(String(n.props?.['data-fishball-action'] ?? '')))
  const byName = controlsIn(tab).filter((n) => matchesAnyName(tab, n, [/^(drop( task)?|reopen( task)?|approve|accept|send back)\b/i]))
  return [...new Set([...byHook, ...byName])]
}

export function assertFailureShown(tab, { code, status, label }) {
  const text = visibleText(tab)
  const lines = statusLines(tab)
  if (code) {
    assert.ok(text.includes(code), label + ': the failure line shows the canonical code ' + show(code) + ': ' + show({ lines, text: text.slice(0, 800) }))
    assert.ok(!text.includes(code.toUpperCase()), label + ': the code is not uppercased: ' + show(code))
  } else {
    assert.ok(lines.length > 0 || /not done|failed|error|could not|try again/i.test(text), label + ': an error line is shown: ' + show({ lines, text: text.slice(0, 800) }))
  }
  assert.ok(failureRetry(tab), label + ': a Retry action is shown')
}
