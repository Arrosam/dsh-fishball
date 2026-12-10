/**
 * The contrast rows' scripted documents: fishball-ui's sidebar target list (../support/b-sidebar.mjs) in the
 * scripted DSH page, its rendered tree and the style sheets the page still holds written into a DSH document
 * (../support/contrast.mjs `themedDocument`: DSH's page styles, its theme, then Fishball's sheets) that a real
 * headless Chromium lays out and styles. The deck's rows measure the live deck page instead (cases.mjs).
 */
import assert from 'node:assert/strict'
import { sidebarPage } from '../support/b-sidebar.mjs'
import { SEAM_TARGETS, frameOf, targetView } from '../support/b-targets.mjs'
import { PROBE, dshSheetCount, measure, themedDocument } from '../support/contrast.mjs'
import { NOT_LITERAL } from './constants.mjs'

const json = (v) => JSON.stringify(v)

/**
 * MULTI-3: the sidebar target list on Fishball's page (requirement G: DSH tokens only, light and
 * dark), one target per public state, the first expanded: its tree and live sheets.
 */
export async function sidebarDocument(t, lang) {
  const p = await sidebarPage(t, { lang })
  const states = Object.values(SEAM_TARGETS.state)
  const frame = await frameOf(states.map((state, i) => targetView(i, { state })), lang)
  await p.deliver(frame)
  await p.toggle(frame.targets[0].name)
  assert.equal(p.rows().length, states.length, 'precondition: one row per state')
  return { tree: p.tree(), sheets: p.world.page.styleTexts() }
}

/** Write the document for `theme` and probe `arg` in Chromium. */
export async function probed(drawn, theme, arg) {
  const html = themedDocument({ ...drawn, theme })
  const result = await measure(html, PROBE, { ownSheetsFrom: dshSheetCount(), notLiteral: NOT_LITERAL, ...arg })
  assert.equal(result.missing, undefined, `no element ${json(result.missing)} in the drawn document`)
  return result
}
