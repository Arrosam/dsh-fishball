/**
 * The child's own process in the race cases: a second writer of the child profile that holds DSH's
 * real lock on its package.json while it writes, as DSH's PluginManager in the child does. Forked by
 * otherSide() (world.mjs) with the installation's dsh-atomic-write entry and the profile folder.
 *
 * Messages in: {op: 'change', steps} (one whole operation: lock, the [op, facts] steps, release; answers
 * 'asked' once it found the lock taken or got it, then 'changed'); or step by step {op: 'lock'} (answers
 * 'locked'), the changes of CHANGE (answered 'done') and {op: 'release'} (answers 'released') or
 * {op: 'die'} (exits without releasing, so the lock names a process that is gone).
 *
 * While the lock is taken it tries again at once, not after DSH's pause of 20 to 200 ms, so it gets the
 * lock at the first moment the main side lets go of it: the worst order a real child can meet.
 */
import fs from 'node:fs'
import path from 'node:path'
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { FILE, profileFiles, writeText } from './profile-files.mjs'

/** withFileLock's answer when the lock is taken. */
const TAKEN = 'FILE_LOCK_TIMEOUT'
const [entry, dir] = process.argv.slice(2)
const { withFileLock } = await import(pathToFileURL(entry).href)
const p = profileFiles(dir)
const manifestFile = p.at(FILE.manifest)
let release
let saved

const CHANGE = {
  install({ name, version }) { p.installed(name, version); p.select(name, true) },
  uninstall({ name }) { p.removed(name); p.select(name, false) },
  update({ name, version }) { p.installed(name, version) },
  switchOff({ name }) { p.select(name, false) },
  /** An install whose files are named but not in node_modules yet. */
  declare({ name, version }) { p.declare(name, version); p.select(name, true) },
  /** pnpm links a local folder before package.json names it. */
  link({ name, folder }) {
    const link = p.at(FILE.modules, name)
    fs.symlinkSync(path.relative(path.dirname(link), folder), link)
  },
  declareLink({ name, folder }) {
    p.editManifest((manifest) => { manifest.dependencies[name] = 'link:' + folder })
    p.select(name, true)
  },
  /** A run that takes this long. */
  pause: ({ ms }) => delay(ms),
  /** An installation that stops halfway: written, then `restore` puts the files back. */
  save() { saved = [FILE.manifest, FILE.lock].map((file) => [p.at(file), fs.readFileSync(p.at(file), 'utf8')]) },
  restore({ name }) {
    for (const [file, text] of saved) writeText(file, text)
    fs.rmSync(p.at(FILE.modules, name), { recursive: true, force: true })
  },
}

/** Run `operation` under the lock; `asked` is called once, at the first answer of the lock. */
async function locked(operation, asked = () => {}) {
  for (let first = true; ; first = false) {
    try {
      return await withFileLock(manifestFile, async () => { if (first) asked(); return operation() }, { waitMs: 0 })
    } catch (error) {
      if (error.code !== TAKEN) throw error
      if (first) asked()
      await turn()
    }
  }
}

process.on('message', async ({ op, ...facts }) => {
  if (op === 'die') process.kill(process.pid, 'SIGKILL')
  else if (op === 'release') release()
  else if (op === 'lock') {
    await locked(() => new Promise((resolve) => { release = resolve; process.send('locked') }))
    process.send('released')
  } else if (op === 'change') {
    await locked(async () => { for (const [name, given] of facts.steps) await CHANGE[name](given) }, () => process.send('asked'))
    process.send('changed')
  } else {
    await CHANGE[op](facts)
    process.send('done')
  }
})
process.on('disconnect', () => process.exit(0))
process.send('up')
