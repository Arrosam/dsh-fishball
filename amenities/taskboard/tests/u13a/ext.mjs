/**
 * U13a world ops (test-side only): the L07 ops (fake core, reopen stand-in, task-session script and board port)
 * plus a direct storage edit used only to reproduce a pre-U13a board document that has no ownerReopens field.
 * Nothing of the subject is restated or faked here; the edit is a stored-data precondition.
 */
import { ops as l07Ops } from '../l07/ext.mjs'
import { STORE } from '../system/constants.mjs'
import { state as coreState } from '../system/fake-core.mjs'

const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))

export const ops = (input) => {
  const base = l07Ops(input)
  const domain = () => input.ctx.storage.domain.get(STORE.domain)
  return {
    ...base,
    /** Remove the optional ownerReopens receipt array from the stored board document (an older board). */
    async u13aStripOwnerReopens() {
      const store = domain()
      const doc = store.global.get()
      const had = Object.hasOwn(doc, 'ownerReopens')
      const { ownerReopens, ...rest } = doc
      const revision = (doc.revision ?? 0) + 1
      await store.global.set({ ...rest, revision })
      coreState.api.targetsChanged()
      return { had, revision, ownerReopens: clone(ownerReopens) }
    },
    /** The stored board document as the child sees it (clone). */
    u13aStoredDoc() { return clone(domain().global.get()) },
  }
}
