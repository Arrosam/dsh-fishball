/**
 * Queries and interactions over a rendered host tree (`{tag, props, children}` nodes and strings, as
 * ./react-shim renders them). Independent of the renderer, so a page that builds its own tree can use them.
 */

/** The text a node shows (a string, or all text below a host node). */
export function textOf(node) {
  if (typeof node === 'string') return node
  return (node.children ?? []).map(textOf).join('')
}
/** Every host node below `nodes` (depth first), with its parent: `{node, parent}`. */
export function* walk(nodes, parent = null) {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    yield { node, parent }
    yield* walk(node.children, node)
  }
}
export const findAll = (nodes, predicate) => [...walk(nodes)].map((entry) => entry.node).filter(predicate)
/** Host nodes carrying prop `name` (any value, or `value` compared as text). */
export const byAttr = (nodes, name, value) => findAll(nodes, (n) => n.props[name] !== undefined && (value === undefined || String(n.props[name]) === String(value)))
/** The node itself and every element below it. */
export const subtree = (node) => [node, ...findAll(node.children, () => true)]
export const contains = (ancestor, node) => subtree(ancestor).includes(node)
export const buttons = (node) => subtree(node).filter((n) => n.tag === 'button')

/** The event object a click handler receives from `press`. */
const clickEvent = (node) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
/** Call a host node's onClick as a click would. Throws when there is no node. */
export function press(node) {
  if (!node) throw new Error('nothing to press')
  node.props.onClick?.(clickEvent(node))
}
/** Call an input's onChange with `value`, as typing it would. Throws when there is no node. */
export function edit(node, value) {
  if (!node) throw new Error('nothing to edit')
  node.props.onChange?.({ target: { value }, currentTarget: { value } })
}
