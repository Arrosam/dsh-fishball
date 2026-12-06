/**
 * Run one spike phase in an in-process DSH Web profile on a throwaway home (the same rows as the lab
 * run, without Fishball), for iterating on the gates before the dev-2 run. Usage, under the isolated
 * test environment (HOME, DSH_HOME, TMPDIR, XDG_*, FBTEST_DSH_* set to a fresh temp folder):
 *   node local.mjs <stage|cold> <out> [home]
 * The second call with the same home is the cold restart. DSH's launcher stops on stdin EOF, so stdin
 * is held open by the caller (`sleep 600 | node local.mjs …`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { RUNTIME } from '../../packages/test-helpers/runtime.mjs'
import { SPIKE } from './constants.mjs'
import { spikeRows } from './rows.mjs'

const LOCAL = Object.freeze({ profile: 'spike', template: 'web', args: ['--no-open', '--port', '0'], pollMs: 250, deadlineMs: 240000 })
const [phase, out, homeArg] = process.argv.slice(2)
const home = homeArg ?? process.env.DSH_HOME
fs.mkdirSync(out, { recursive: true })
process.env.DSH_HOME = home
const { runProfile, initializeProfileFromDefault } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai', 'dsh', 'lib', 'profile-boot.js')).href)
const { loadLayeredEnv } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js')).href)
if (!fs.existsSync(path.join(home, 'profiles', LOCAL.profile))) initializeProfileFromDefault(LOCAL.profile, LOCAL.template, home)
const patch = path.join(home, 'spike.patch.json')
fs.writeFileSync(patch, JSON.stringify(spikeRows({ phase, out }), null, 2))
await runProfile({ environment: loadLayeredEnv('dsh'), profile: LOCAL.profile, patchFiles: [patch], args: LOCAL.args })
const target = path.join(out, SPIKE.files[phase])
const end = Date.now() + LOCAL.deadlineMs
while (!fs.existsSync(target) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, LOCAL.pollMs))
console.log(fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : 'no result before the deadline')
process.exit(0)