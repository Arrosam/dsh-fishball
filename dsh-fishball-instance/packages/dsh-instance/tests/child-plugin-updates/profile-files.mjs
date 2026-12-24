/**
 * What a package run leaves in a child profile, for the processes of the update cases that write one:
 * the pnpm stand-in (fake-pnpm.mjs) and the other side (other-side.mjs). Files are replaced in one
 * step, as pnpm and DSH do, so a reader without the lock never sees half a file.
 * A lockfile is `pnpm-lock.yaml` holding one `# fbtest-lock <json>` line: name → resolved version.
 */
import fs from 'node:fs'
import path from 'node:path'

export const FILE = Object.freeze({ manifest: 'package.json', lock: 'pnpm-lock.yaml', patch: 'cordis.patch.yml', modules: 'node_modules' })
const MARK = '# fbtest-lock '

export const lockText = (map) => "lockfileVersion: '9.0'\n" + MARK + JSON.stringify(map) + '\n'
export function lockMap(text) {
  const line = text.split('\n').find((l) => l.startsWith(MARK))
  return line ? JSON.parse(line.slice(MARK.length)) : {}
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const next = file + '.' + process.pid + '.fbtest'
  fs.writeFileSync(next, text)
  fs.renameSync(next, file)
}

/** The writer of the profile at `dir`. */
export function profileFiles(dir) {
  const at = (...parts) => path.join(dir, ...parts)
  const p = {
    at,
    manifest: () => readJson(at(FILE.manifest)),
    editManifest(edit) { const value = p.manifest(); edit(value); writeText(at(FILE.manifest), JSON.stringify(value, null, 2)) },
    lock: () => (fs.existsSync(at(FILE.lock)) ? lockMap(fs.readFileSync(at(FILE.lock), 'utf8')) : undefined),
    writeLock: (map) => writeText(at(FILE.lock), lockText(map)),
    placeModule(name, version) {
      const file = at(FILE.modules, name, FILE.manifest)
      const previous = fs.existsSync(file) ? readJson(file) : {}
      writeText(file, JSON.stringify({ ...previous, name, version, dsh: { bundle: { patch: './' + FILE.patch } } }, null, 2))
      writeText(at(FILE.modules, name, FILE.patch), '[]\n')
    },
    /** package.json and pnpm-lock.yaml name `name` at `version`; node_modules is left alone. */
    declare(name, version) {
      p.editManifest((manifest) => { manifest.dependencies = { ...manifest.dependencies, [name]: version } })
      p.writeLock({ ...(p.lock() ?? {}), [name]: version })
    },
    installed(name, version) { p.declare(name, version); p.placeModule(name, version) },
    removed(name) {
      p.editManifest((manifest) => { delete manifest.dependencies?.[name] })
      fs.rmSync(at(FILE.modules, name), { recursive: true, force: true })
      const lock = p.lock()
      if (lock) { delete lock[name]; p.writeLock(lock) }
    },
    /** The bundle list with `name` selected or not. */
    select(name, enabled) {
      p.editManifest((manifest) => {
        const others = manifest.dsh.profile.bundles.filter((bundle) => bundle !== name)
        manifest.dsh.profile.bundles = enabled ? [...others, name] : others
      })
    },
  }
  return p
}
