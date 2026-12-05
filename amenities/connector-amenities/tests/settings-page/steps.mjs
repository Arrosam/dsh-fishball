/**
 * The steps every settings-page area shares: case registration, opening one row's page, and the
 * user's edits and presses on the scripted page (page.mjs). Expected answers stay in each area's cases.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { PAGE } from './constants.mjs'
import { click, openUmbrellaPage, textOf, type } from './page.mjs'

export const row = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: PAGE.testMs }, fn)
export const show = (value) => JSON.stringify(value)

/** Renders one row's entry in slot `slot` (the Plugins row by default). */
export const openRow = (p, rowId, view, slot = PAGE.slot.row) => p.open(slot, slot === PAGE.slot.row ? PAGE.rowKey(rowId) : rowId, view)
/** Opens the page with `options` (page.mjs openUmbrellaPage) and one row's page view. */
export async function opened(t, sdk, rowId, options = {}) {
  const p = await openUmbrellaPage(t, { sdk, ...options })
  return { p, v: await openRow(p, rowId) }
}

/** The text input of one scalar setting. */
export const inputOf = (v, field) => v.inputs(v.setting(field))[0]
/** The form's Save (outside every list). */
export const formSave = (p, v) => v.button(p.text(PAGE.key.save))[0]
export const lastMutation = (p, rowId) => p.host(rowId).mutations.at(-1)
export const unsetOp = (field) => [{ op: PAGE.op.unset, path: [field] }]
export const setOp = (field, value) => [{ op: PAGE.op.set, path: [field], value }]
/** Types into a control and lets the page re-render. */
export async function edit(p, node, text) { type(node, text); await p.settle() }
export async function press(p, node) { click(node); await p.settle() }

/** The first <label> text inside a node. */
export function findLabel(node) {
  const stack = [node]
  while (stack.length) { const n = stack.shift(); if (typeof n === 'string') continue; if (n.tag === 'label') return textOf(n); stack.push(...(n.children ?? [])) }
  return undefined
}
