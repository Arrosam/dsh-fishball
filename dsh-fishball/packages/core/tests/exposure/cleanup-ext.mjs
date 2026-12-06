/**
 * The cleanup rows' world extension (child side): core's own extension (../support/core-world-ext.mjs) plus a spy on
 * DSH's config editor, installed before DSH starts. FBTEST_EXPOSURE_EDITOR (CLEANUP.editor) picks the editor's
 * behaviour for this boot: ok (DSH's own edit, recorded), rejects (edit rejects with CLEANUP.refusal), no-entry
 * (entries() lists no fishball-core entry). missing is the parent's overlay isolating configEditor for core's row.
 * Every edit call records the entry id, the entry fiber's state at the call, and change(current)'s input and output.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import * as core from '../support/core-world-ext.mjs'
import { CLEANUP } from './constants.mjs'

const mode = process.env[CLEANUP.env] ?? CLEANUP.editor.ok
const calls = []
const { ConfigEditor } = await importRuntime('dsh-config-editor')
const { edit, entries } = ConfigEditor.prototype
const own = (entry) => entry?.options?.id === CLEANUP.coreRow

ConfigEditor.prototype.entries = function () {
  const all = entries.call(this)
  return mode === CLEANUP.editor.noEntry ? all.filter((entry) => !own(entry)) : all
}
ConfigEditor.prototype.edit = async function (entry, change) {
  const call = { id: entry?.options?.id ?? null, fiberState: entry?.fiber?.state ?? null, current: null, next: null }
  calls.push(call)
  if (mode === CLEANUP.editor.rejects) throw new Error(CLEANUP.refusal)
  return edit.call(this, entry, (current, inherited) => {
    call.current = structuredClone(current)
    const next = change(current, inherited)
    call.next = structuredClone(next)
    return next
  })
}

export const prepare = core.prepare
export const ready = core.ready
export function ops(args) {
  const { ctx } = args
  const coreEntry = () => [...ctx.loader.entries()].find(own)
  return {
    ...core.ops(args),
    /** Whether DSH's live editor service is the spied one (the harness's own precondition), or null without one. */
    /** Whether core's own context resolves a configEditor (missing: its row's isolate option hides DSH's one). */
    coreSeesEditor: () => { const e = coreEntry(); return e?.ctx === undefined ? null : e.ctx.get(CLEANUP.service) !== undefined },
    editorSpied: () => { const e = ctx.get(CLEANUP.service); return e === undefined ? null : e instanceof ConfigEditor },
    editorCalls: () => calls,
    /** Core's row: present, disabled, its fiber's state. */
    coreRow: () => { const e = coreEntry(); return { present: Boolean(e), disabled: Boolean(e?.disabled), fiberState: e?.fiber?.state ?? null } },
    /** Core's stored profile config as DSH's editor reads it from disk (its explicit profile layer). */
    storedConfig: () => ctx.get(CLEANUP.service)?.configuration().find(({ entry }) => own(entry))?.override ?? null,
  }
}
