import path from 'node:path'
import { MAIL_WORLD } from './mail-wake-fixture.mjs'

/** Both loader rows are needed on every boot: the root world has no producer identity. */
export function noticeProducers(...names) {
  const ids = names.length ? names : [MAIL_WORLD.legacyId, MAIL_WORLD.pluginId]
  return {
    packages: ids.map((id) => ({ dir: path.join(import.meta.dirname, id), selected: false })),
    overlay: [{ insert: ids.map((id) => ({ id, name: id })) }],
  }
}
