/**
 * TF-GONE: what token-first item 1 removes (R1.3, amended by the lead 2026-12-11; R1.5): the zero-config pairing
 * modules (one-time codes, the code exchange, the WebSocket tunnel origin, the phone link and its LAN listener, the
 * identity and certificate, the LAN addresses, mDNS, the shared listen step and the phone gate), their exports, and
 * the token registry's phone creator. Equivalence Partitioning: one row per removed file; the phone module's export
 * list pinned exactly (amended by item 5: the four exports the token-first flow keeps); the token module and registry
 * each without their phone creator. Item 5's own removals are in obsolete-cases.mjs.
 * Level: the source tree (file existence only, never read), the phone module and the token registry as loaded
 * (../tokens/world.mjs: the real registry over DSH storage).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PHONE_SURFACE } from './constants.mjs'
import { phoneModule } from './subject.mjs'
import { tokensModule } from '../tokens/subject.mjs'
import { worldFor } from '../tokens/world.mjs'

const ID = Object.freeze({ files: 'TF-GONE-EP-01', exports: 'TF-GONE-EP-02', tokens: 'TF-GONE-EP-03' })
/** Every own and inherited function-or-value name of an object (a registry may keep its members on a prototype). */
const namesOf = (object) => {
  const names = new Set()
  for (let o = object; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) if (n !== 'constructor') names.add(n)
  return names
}

/** Registers the removal rows through `counter` (../support/case-count.mjs). */
export function registerRemovalCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)
  for (const file of PHONE_SURFACE.removedFiles) {
    row(ID.files, file, `src/phone/${file} does not exist`, () => {
      assert.equal(fs.existsSync(path.join(PHONE_SURFACE.dir, file)), false, 'src/phone/' + file + ' still exists')
    })
  }
  // Amended by item 5 (R5.2): the list is the four the token-first flow keeps.
  row(ID.exports, 'exact list', `src/phone/index.js exports exactly ${PHONE_SURFACE.exports.join(', ')}`, async () => {
    assert.deepEqual(Object.keys(await phoneModule(sdk)).sort(), [...PHONE_SURFACE.exports].sort())
  })
  row(ID.exports, 'removed names', `src/phone/index.js exports none of ${PHONE_SURFACE.removedExports.join(', ')}`, async () => {
    const mod = await phoneModule(sdk)
    assert.deepEqual(PHONE_SURFACE.removedExports.filter((n) => Object.hasOwn(mod, n)), [])
  })
  row(ID.tokens, 'module', `src/tokens/index.js exports no ${PHONE_SURFACE.removedTokenExport}`, async () => {
    assert.equal(Object.hasOwn(await tokensModule(sdk), PHONE_SURFACE.removedTokenExport), false)
  })
  row(ID.tokens, 'registry', `the token registry has no ${PHONE_SURFACE.removedRegistryMember} (own or inherited)`, async (t) => {
    const world = await worldFor(t, sdk)
    assert.equal(namesOf(world.registry).has(PHONE_SURFACE.removedRegistryMember), false)
  })
}
