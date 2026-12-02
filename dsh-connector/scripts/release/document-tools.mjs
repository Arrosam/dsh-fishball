import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function releaseDocuments({ COMMAND, LAYOUT, OFFLINE, PROFILE }) {
  const fence = (lines) => ['```bash', ...lines, '```'].join('\n')
  const dsh = (...args) => ['dsh plugin --profile', PROFILE, ...args].join(' ')
  const add = (specs, ...flags) => dsh('add', ...specs, ...flags)
  const here = (name) => '"$PWD/' + name + '"'

  function offlineAdd(tarballs) {
    const store = OFFLINE.storeVariable + '="$(node ' + here(LAYOUT.offlineStore) + ' ' + here(LAYOUT.store) + ' "$(' + dsh(OFFLINE.modulesQuery) + ')" "$(' + dsh(OFFLINE.storeQuery) + ')")" &&'
    return [store, add(tarballs.map(here), COMMAND.offline, '--store-dir="$' + OFFLINE.storeVariable + '"', '--cache-dir=' + here(LAYOUT.cache), COMMAND.registry)]
  }

  function write(out, install, publish) {
    fs.writeFileSync(path.join(out, LAYOUT.install), install())
    fs.writeFileSync(path.join(out, LAYOUT.publish), publish())
    // The emitted helper is run outside the checkout; copy the standalone source, not a wrapper.
    fs.copyFileSync(fileURLToPath(new URL('./offline-store.mjs', import.meta.url)), path.join(out, LAYOUT.offlineStore))
  }

  return { fence, add, offlineAdd, write }
}
