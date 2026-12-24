/**
 * A pnpm stand-in for the update cases, run by DSH's own runner in the child profile. It plays only
 * the pnpm behaviour DSH's plugin manager relies on (`config get registry`, `view`, `add`,
 * `install`, `remove`) over a scripted registry in the JSON file FBTEST_CPU_STATE names, and
 * appends every run's arguments to FBTEST_CPU_LOG (one JSON line each, before it acts).
 *
 * State: { registry, packages: {name: {versions: {v: {bundle, deprecated?, engines?}}, tags}},
 *   down: {listing: [key], all: [key]}  key 'own' = no --registry flag, else the registry URL;
 *   addMode: {name: 'clean' | 'dirty' | 'wrong' | 'other' | 'blocked'}, other: name, repairFails, hold: {key: file} }.
 * The files it writes are profile-files.mjs's; `install` materializes node_modules from the lockfile,
 * as a frozen-lockfile install does.
 */
import fs from 'node:fs'
import { profileFiles } from './profile-files.mjs'

const argv = process.argv.slice(2)
const state = JSON.parse(fs.readFileSync(process.env.FBTEST_CPU_STATE, 'utf8'))
fs.appendFileSync(process.env.FBTEST_CPU_LOG, JSON.stringify({ argv }) + '\n')
const profile = profileFiles(process.cwd())
const PATCH = 'cordis.patch.yml'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function hold(key) {
  const file = state.hold?.[key]
  if (!file) return
  while (!fs.existsSync(file)) await sleep(20)
}
function fail(text) { process.stderr.write(text + '\n'); process.exit(1) }
const registryOf = () => argv.find((a) => a.startsWith('--registry='))?.slice('--registry='.length) ?? 'own'
const positional = () => argv.filter((a) => !a.startsWith('-'))
function split(spec) {
  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0)
  return at < 0 ? { name: spec } : { name: spec.slice(0, at), version: spec.slice(at + 1) }
}

const [command] = positional()
if (command === 'config') {
  process.stdout.write((state.registry ?? 'https://registry.npmjs.org/') + '\n')
} else if (command === 'view') {
  const spec = positional()[1]
  const { name, version } = split(spec)
  const key = registryOf()
  await hold((version ? 'view:' : 'list:') + name)
  if ((state.down?.all ?? []).includes(key) || (!version && (state.down?.listing ?? []).includes(key))) fail('request to ' + key + ' failed, reason: getaddrinfo ENOTFOUND fbtest.invalid')
  const pkg = state.packages?.[name]
  if (!pkg) fail('ERR_PNPM_FETCH_404  GET ' + key + name + ': Not Found - 404')
  if (!version) {
    const versions = Object.keys(pkg.versions)
    process.stdout.write(JSON.stringify({ versions, time: Object.fromEntries(versions.map((v, i) => [v, new Date(Date.UTC(2026, 0, 1 + i)).toISOString()])), 'dist-tags': pkg.tags ?? {} }))
  } else {
    const facts = pkg.versions[version]
    if (!facts) fail('ERR_PNPM_NO_MATCHING_VERSION  No matching version found for ' + spec)
    process.stdout.write(JSON.stringify({
      name, version,
      ...(facts.engines ? { engines: facts.engines } : {}),
      ...(facts.deprecated ? { deprecated: facts.deprecated } : {}),
      ...(facts.bundle === false ? {} : { dsh: { bundle: { patch: './' + PATCH } } }),
    }))
  }
} else if (command === 'add') {
  const { name, version } = split(positional()[1])
  await hold('add:' + name)
  const mode = state.addMode?.[name]
  if (mode === 'clean') fail('fbtest: the scripted installation failed')
  if (mode === 'blocked') fail('ERR_PNPM_IGNORED_BUILDS  Ignored build scripts: fbtest-native-dep')
  if (mode === 'dirty') { profile.installed(name, version); fail('fbtest: the scripted installation failed after writing') }
  if (mode === 'wrong') profile.installed(name, state.wrongVersion ?? version)
  else profile.installed(name, version)
  if (mode === 'other') profile.installed(state.other, state.otherVersion)
} else if (command === 'install') {
  await hold('install')
  if (state.repairFails) fail('fbtest: the scripted repair failed')
  for (const [name, version] of Object.entries(profile.lock() ?? {})) profile.placeModule(name, version)
} else if (command === 'remove') {
  const name = positional()[1]
  await hold('remove:' + name)
  profile.removed(name)
}
process.exit(0)
