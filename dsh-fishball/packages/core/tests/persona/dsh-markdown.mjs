import { settledParser } from 'fishball-test-helpers/dsh-primitives'
import { MDAST } from './constants.mjs'

export async function loadRenderer() {
  return { parse: settledParser() }
}

/**
 * What the chat would show for one parse: the text inside `strong` nodes, and the text outside them
 * (where a literal `**` means the bold text was not closed and the asterisks are visible).
 */
export function boldSummary(tree) {
  const out = { strong: [], plain: '' }
  const walk = (node, inStrong) => {
    if (node.type === MDAST.text) {
      if (inStrong) out.strong.push(node.value)
      else out.plain += node.value
    }
    for (const child of node.children ?? []) walk(child, inStrong || node.type === MDAST.strong)
  }
  walk(tree, false)
  return out
}
