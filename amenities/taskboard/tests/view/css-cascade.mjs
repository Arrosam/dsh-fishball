/**
 * The declared CSS a rendered element ends up with (harness only): the page's own style sheets cascaded over the drawn
 * host tree (react-shim nodes). test-support/fake-dom matches single compound selectors only (no combinator, no :has()),
 * so selectors are matched here, over the drawn tree, with combinators and :is() / :where() / :not() / :has().
 *
 * What it is not: a layout engine. It answers declared values (shorthands expanded, var() substituted, @container width
 * conditions decided by the board width a case gives), never a used size. DSH's own sheets (its Button's) are not read.
 * Anything it does not know that could decide a value throws instead of being skipped.
 */
import { findAll, walk } from 'fishball-test-helpers/react-shim'

// ------------------------------------------------------------------------------- parsing
/** The style rules of a sheet in order: {selector, decls (text), at (the enclosing at-rule preludes)}. */
export function cssRules(text, at = []) {
  const out = []
  let depth = 0; let start = 0; let prelude = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '{') { if (depth === 0) { prelude = text.slice(start, i).trim(); start = i + 1 } depth++ }
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        const body = text.slice(start, i)
        if (prelude.startsWith('@')) out.push(...cssRules(body, [...at, prelude]))
        else out.push({ selector: prelude, decls: body, at })
        start = i + 1
      }
    }
  }
  return out
}
/** Split a selector list / a selector / a value at top level (outside parentheses and brackets). */
export function splitTop(text, sep) {
  const parts = []; let depth = 0; let cur = ''
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    if (depth === 0 && sep.test(ch)) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  parts.push(cur)
  return parts.map((p) => p.trim()).filter(Boolean)
}
export const declsOf = (decls) => Object.fromEntries(splitTop(decls, /;/).map((d) => { const at = d.indexOf(':'); return [d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()] }))

// ------------------------------------------------------------------------------- selectors
const COMBINATOR = /[\s>+~]/
/** One compound's parts: tag, *, #id, .class, [attr], :pseudo, :pseudo(args), ::element. */
const PART = /^(?:([a-zA-Z][\w-]*)|(\*)|#([\w-]+)|\.([\w-]+)|\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*"?([^"\]]*)"?\s*)?\]|(::[\w-]+)|:([\w-]+))/
/** States a resting, unfocused page does not have. */
const AT_REST = new Set(['hover', 'focus', 'focus-visible', 'focus-within', 'active', 'target', 'checked', 'invalid', 'popover-open'])
const LIST_PSEUDO = new Set(['is', 'where', 'not', 'has'])
const SPEC = Object.freeze({ id: 1e6, cls: 1e3, tag: 1 })

function compoundOf(text) {
  const parts = []
  let rest = text
  while (rest) {
    const m = PART.exec(rest)
    if (!m) throw new Error('css-cascade: cannot read the selector ' + text)
    rest = rest.slice(m[0].length)
    const [, tag, any, id, cls, attr, op, value, element, pseudo] = m
    if (pseudo && rest.startsWith('(')) {
      let depth = 0; let end = 0
      for (; end < rest.length; end++) { if (rest[end] === '(') depth++; if (rest[end] === ')' && --depth === 0) break }
      parts.push({ pseudo, args: rest.slice(1, end) })
      rest = rest.slice(end + 1)
    } else parts.push(tag ? { tag } : any ? { any } : id ? { id } : cls ? { cls } : attr ? { attr, op, value } : element ? { element } : { pseudo })
  }
  return parts
}
/** A complex selector: compounds left to right, each with the combinator before it ('' for the first). */
function complexOf(selector) {
  const out = []
  let comb = ''; let cur = ''; let depth = 0
  const flush = () => { if (cur) { out.push({ comb, parts: compoundOf(cur) }); cur = ''; comb = ' ' } }
  for (const ch of selector.trim()) {
    if (depth === 0 && COMBINATOR.test(ch)) { flush(); if (ch.trim()) comb = ch; continue }
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    cur += ch
  }
  flush()
  return out
}
const listOf = (text) => splitTop(text, /,/)
function specificity(complex) {
  let n = 0
  for (const { parts } of complex) {
    for (const p of parts) {
      if (p.id) n += SPEC.id
      else if (p.cls || p.attr) n += SPEC.cls
      else if (p.tag || p.element) n += SPEC.tag
      else if (p.pseudo && LIST_PSEUDO.has(p.pseudo)) n += p.pseudo === 'where' ? 0 : Math.max(...listOf(p.args).map((s) => specificity(complexOf(s))))
      else if (p.pseudo) n += SPEC.cls
    }
  }
  return n
}
const ATTR_NAME = Object.freeze({ class: 'className', for: 'htmlFor', tabindex: 'tabIndex' })
/** An attribute as React writes it: aria-/data- booleans as text, another true as '', another false absent. */
function attrOf(node, name) {
  const value = node.props?.[ATTR_NAME[name] ?? name]
  if (value === undefined || value === null || typeof value === 'function' || typeof value === 'object') return undefined
  if (typeof value === 'boolean' && !/^(aria|data)-/.test(name)) return value ? '' : undefined
  return String(value)
}
const ATTR_TEST = Object.freeze({
  '=': (own, value) => own === value, '~=': (own, value) => own.split(/\s+/).includes(value), '^=': (own, value) => own.startsWith(value),
  '$=': (own, value) => own.endsWith(value), '*=': (own, value) => own.includes(value), '|=': (own, value) => own === value || own.startsWith(value + '-'),
})
const elementsIn = (nodes) => nodes.filter((n) => typeof n !== 'string')

/** Matches selectors over the drawn nodes roots. */
function matcher(roots) {
  const parents = new Map([...walk(roots)].map(({ node, parent }) => [node, parent]))
  const siblings = (node) => elementsIn(parents.get(node)?.children ?? roots)
  const before = (node) => { const all = siblings(node); return all.slice(0, all.indexOf(node)) }
  function part(node, p, scope) {
    if (p.any) return true
    if (p.tag) return node.tag === p.tag.toLowerCase()
    if (p.id) return attrOf(node, 'id') === p.id
    if (p.cls) return (attrOf(node, 'class') ?? '').split(/\s+/).includes(p.cls)
    if (p.attr) { const own = attrOf(node, p.attr); return own !== undefined && (!p.op || ATTR_TEST[p.op](own, p.value)) }
    if (p.element || AT_REST.has(p.pseudo)) return false
    if (p.pseudo === 'scope') return node === scope
    if (p.pseudo === 'disabled') return attrOf(node, 'disabled') !== undefined
    if (p.pseudo === 'first-child') return siblings(node)[0] === node
    if (p.pseudo === 'last-child') return siblings(node).at(-1) === node
    if (p.pseudo === 'only-child') return siblings(node).length === 1
    if (p.pseudo === 'is' || p.pseudo === 'where') return listOf(p.args).some((s) => complex(node, complexOf(s), scope))
    if (p.pseudo === 'not') return !listOf(p.args).some((s) => complex(node, complexOf(s), scope))
    if (p.pseudo === 'has') return listOf(p.args).some((s) => has(node, s))
    throw new Error('css-cascade: does not know :' + p.pseudo)
  }
  /** :has(): some element after or below node matches the argument read relative to node. */
  function has(node, argument) {
    const relative = [{ comb: '', parts: [{ pseudo: 'scope' }] }, ...complexOf(COMBINATOR.test(argument[0]) ? argument : ' ' + argument)]
    if (!relative[1].comb) relative[1].comb = ' '
    return findAll(siblings(node), (n) => n !== node).some((candidate) => complex(candidate, relative, node))
  }
  function complex(node, compounds, scope, at = compounds.length - 1) {
    if (!node || !compounds[at].parts.every((p) => part(node, p, scope))) return false
    if (at === 0) return true
    const rest = (n) => complex(n, compounds, scope, at - 1)
    const { comb } = compounds[at]
    if (comb === '>') return rest(parents.get(node))
    if (comb === '+') return rest(before(node).at(-1))
    if (comb === '~') return before(node).some(rest)
    for (let up = parents.get(node); up; up = parents.get(up)) if (rest(up)) return true
    return false
  }
  return { parents, matches: complex }
}

// ------------------------------------------------------------------------------- at-rules
const WIDTH = '(?:width|inline-size)'
const MIN_MAX = new RegExp('^\\(\\s*(min|max)-' + WIDTH + '\\s*:\\s*([\\d.]+)px\\s*\\)$')
const RANGE = new RegExp('^\\(\\s*' + WIDTH + '\\s*(<=|>=|<|>)\\s*([\\d.]+)px\\s*\\)$')
const COMPARE = Object.freeze({ '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '>': (a, b) => a > b, min: (a, b) => a >= b, max: (a, b) => a <= b })
function containerHolds(prelude, width) {
  const condition = prelude.replace(/^@container\s*/, '').replace(/^(?!not\b)[\w-]+\s+(?=\()/, '')
  return condition.split(/\s+and\s+/).every((term) => {
    const not = /^not\s+/.test(term)
    const [, op, px] = MIN_MAX.exec(term.replace(/^not\s+/, '')) ?? RANGE.exec(term.replace(/^not\s+/, '')) ?? []
    if (!op) throw new Error('css-cascade: does not know ' + prelude)
    return COMPARE[op](width, Number(px)) !== not
  })
}
/** Whether a rule under these at-rules applies with the board width px wide, motion not reduced. */
const applies = (at, width) => at.every((prelude) => {
  if (/^@container\b/.test(prelude)) return containerHolds(prelude, width)
  // Not a resting element's style: keyframes, the first frame of an entry, and reduced motion.
  if (/^@(-webkit-)?(keyframes|starting-style)\b/.test(prelude) || /^@media\b.*prefers-reduced-motion\s*:\s*reduce/.test(prelude)) return false
  if (/^@supports\b/.test(prelude)) return true
  throw new Error('css-cascade: does not know ' + prelude)
})

// ------------------------------------------------------------------------------- declarations
const SIDES = Object.freeze(['top', 'right', 'bottom', 'left'])
/** Logical names in a horizontal left-to-right page. */
const PHYSICAL = Object.freeze({
  'inline-size': 'width', 'min-inline-size': 'min-width', 'max-inline-size': 'max-width', 'block-size': 'height', 'min-block-size': 'min-height',
  ...Object.fromEntries(['margin', 'padding'].flatMap((box) => [['inline-start', 'left'], ['inline-end', 'right'], ['block-start', 'top'], ['block-end', 'bottom']].map(([logical, side]) => [box + '-' + logical, box + '-' + side]))),
})
const FLEX = Object.freeze({ none: ['0', '0', 'auto'], auto: ['1', '1', 'auto'], initial: ['0', '1', 'auto'] })
const NUMBER = /^[\d.]+$/
function flexOf(value) {
  if (FLEX[value]) return FLEX[value]
  const parts = splitTop(value, /\s/)
  const basis = parts.find((p) => !NUMBER.test(p)) ?? (parts.length === 3 ? parts[2] : '0%')
  const [grow = '1', shrink = '1'] = parts.filter((p) => NUMBER.test(p))
  return [grow, shrink, basis]
}
/** One declaration as longhands. */
function longhands(name, value) {
  const parts = splitTop(value, /\s/)
  if (name === 'flex') return ['flex-grow', 'flex-shrink', 'flex-basis'].map((n, i) => [n, flexOf(value)[i]])
  if (name === 'flex-flow') return parts.map((p) => [/wrap/.test(p) ? 'flex-wrap' : 'flex-direction', p])
  if (name === 'gap') return [['row-gap', parts[0]], ['column-gap', parts[1] ?? parts[0]]]
  if (name === 'overflow') return [['overflow-x', parts[0]], ['overflow-y', parts[1] ?? parts[0]]]
  if (name === 'margin' || name === 'padding') { const [t, r = t, b = t, l = r] = parts; return SIDES.map((side, i) => [name + '-' + side, [t, r, b, l][i]]) }
  const logical = /^(margin|padding)-(inline|block)$/.exec(name)
  if (logical) return (logical[2] === 'inline' ? ['left', 'right'] : ['top', 'bottom']).map((side, i) => [logical[1] + '-' + side, parts[i] ?? parts[0]])
  return [[PHYSICAL[name] ?? name, value]]
}
const kebab = (name) => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()))
/** Initial values of the properties cases read. */
const INITIAL = Object.freeze({
  'flex-grow': '0', 'flex-shrink': '1', 'flex-basis': 'auto', 'flex-wrap': 'nowrap', 'flex-direction': 'row', order: '0', 'align-self': 'auto', 'justify-content': 'normal',
  width: 'auto', height: 'auto', 'min-width': 'auto', 'max-width': 'none', 'row-gap': '0', 'column-gap': '0', 'white-space': 'normal', 'overflow-x': 'visible', 'overflow-y': 'visible', 'text-overflow': 'clip',
  ...Object.fromEntries(['margin', 'padding'].flatMap((box) => SIDES.map((side) => [box + '-' + side, '0']))),
})
/** Of those, the ones a child takes from its parent. */
const INHERITED = new Set(['white-space'])
const INLINE_RANK = Number.MAX_SAFE_INTEGER / 4
const IMPORTANT_RANK = Number.MAX_SAFE_INTEGER / 2

/**
 * The cascade over the tab's drawn tree with the board `width` px wide: (node, property) => its declared value, else the
 * property's initial one. Read it before the next render, which draws new nodes.
 */
export function cascadeOf(tab, width) {
  const { parents, matches } = matcher(tab.tree())
  const rules = tab.sheets().flatMap((sheet) => cssRules(sheet.replace(/\/\*[\s\S]*?\*\//g, '')))
    .filter((rule) => applies(rule.at, width)).flatMap((rule) => listOf(rule.selector).map((selector) => ({ complex: complexOf(selector), decls: declsOf(rule.decls) })))
  const drawn = new Map()
  function own(node) {
    if (drawn.has(node)) return drawn.get(node)
    const won = new Map()
    const put = (decls, rank) => {
      for (const [name, text] of Object.entries(decls)) {
        const value = String(text).replace(/\s*!important$/, '')
        const at = rank + (value === String(text) ? 0 : IMPORTANT_RANK)
        for (const [longhand, v] of longhands(name, value)) if (!(won.get(longhand)?.rank > at)) won.set(longhand, { rank: at, value: v })
      }
    }
    for (const { complex, decls } of rules) if (matches(node, complex)) put(decls, specificity(complex))
    put(Object.fromEntries(Object.entries(node.props?.style ?? {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [kebab(k), v])), INLINE_RANK)
    drawn.set(node, won)
    return won
  }
  const inherited = (node, name) => { for (let at = node; at; at = parents.get(at)) { const hit = own(at).get(name); if (hit) return hit.value } return undefined }
  const substituted = (node, value) => value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (all, name, fallback) => inherited(node, name) ?? fallback ?? all)
  return (node, name) => { const value = INHERITED.has(name) ? inherited(node, name) : own(node).get(name)?.value; return value === undefined ? INITIAL[name] : substituted(node, value) }
}
