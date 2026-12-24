/**
 * What makes a Fishball hosted (run by dsh-instance): one of its launch's `--patch` files is the
 * instance's own launch file, <DSH home>/fishball/runtime/launches/<instance id>/launch.patch.yml, the
 * id a lower-case UUID and the home any absolute path. The file's contents do not matter.
 *
 * `LAUNCHES` is that rule's input table (EP over homes and other files, BVA near misses of every path
 * segment, the absent field and the absent service), for every row that depends on the mode.
 */
import path from 'node:path'
import { DshPatchHelper } from './dsh-patch.mjs'

export const INSTANCE_LAUNCH = Object.freeze({
  id: '0f8fad5b-d9cb-4a9f-b165-70867728950e',
  folders: Object.freeze(['fishball', 'runtime', 'launches']),
  file: 'launch.patch.yml',
})
const { id: ID, folders: [FISHBALL, RUNTIME, LAUNCHES_DIR], file: FILE } = INSTANCE_LAUNCH
const HOME = '/home/owner/.dsh'

/** The launch file dsh-instance passes to its child's DSH, for a DSH home. */
export const launchFileOf = (home, id = ID) => path.join(home, ...INSTANCE_LAUNCH.folders, id, FILE)

const HOMES = Object.freeze({
  'a plain home': HOME,
  'the root folder': '/',
  spaces: '/Users/an owner/Application Support/dsh',
  quotes: '/tmp/o\'brien "dsh" `home`',
  'non-ASCII': '/Users/用户/Fischbällchen 🐟',
  '# and %': '/tmp/a#b%20c%',
  brackets: '/tmp/[dsh] (1) {x}',
  '$ and \\': '/tmp/$HOME\\d+$&',
  'a line break': '/tmp/a\nb',
  'a home inside another runtime': path.dirname(launchFileOf(HOME)),
})
const IDS = Object.freeze({ 'the lowest id': '00000000-0000-4000-8000-000000000000', 'the highest id': 'ffffffff-ffff-4fff-bfff-ffffffffffff' })
const at = (...segments) => path.join(HOME, ...segments)
const swap = (index, name) => at(...[...INSTANCE_LAUNCH.folders, ID, FILE].map((segment, i) => (i === index ? name : segment)))
/** Other names for one segment: [what, its place, the names]. */
const NEAR_SEGMENTS = [
  ['fishball', 0, ['Fishball', 'fishball-x', 'xfishball', 'fishbal']],
  ['runtime', 1, ['Runtime', 'runtime.retired', 'xruntime', 'runtim']],
  ['launches', 2, ['Launches', 'launches-x', 'xlaunches', 'launche']],
  ['the instance id', 3, [ID.toUpperCase(), ID.slice(1), ID + '0', ID.replace('f', 'g'), ID.replaceAll('-', ''), ID + '.retired', 'x' + ID]],
  ['the file', 4, ['Launch.patch.yml', 'launch.patch.yaml', 'launch.patch.yml.bak', 'launch.patch.ym', 'xlaunch.patch.yml', 'launchxpatch.yml', 'launch.patchxyml', 'launch.patch.yml\n']],
]
const NEAR_PATHS = Object.freeze({
  'no fishball folder': at(RUNTIME, LAUNCHES_DIR, ID, FILE),
  'no runtime folder': at(FISHBALL, LAUNCHES_DIR, ID, FILE),
  'no launches folder': at(FISHBALL, RUNTIME, ID, FILE),
  'no instance folder': at(FISHBALL, RUNTIME, LAUNCHES_DIR, FILE),
  'a folder between': at(FISHBALL, RUNTIME, LAUNCHES_DIR, ID, 'x', FILE),
  'the instance folder itself': path.dirname(launchFileOf(HOME)),
  'a path below the file': path.join(launchFileOf(HOME), 'x.yml'),
  'the launch file\'s name again below it': path.join(launchFileOf(HOME), FILE),
  'another file beside it': at(...INSTANCE_LAUNCH.folders, ID, 'pid.json'),
})
const OTHER = '/home/owner/own.patch.yml'

const row = (label, hosted, launch) => Object.freeze({ label, hosted, ...launch })
const passing = (label, hosted, ...overlayPaths) => row(label, hosted, { overlayPaths: Object.freeze(overlayPaths) })
/** {label, hosted, overlayPaths, or absent: 'field' (no overlayPaths) / 'context' (no profileContext)}. */
export const LAUNCHES = Object.freeze([
  ...Object.entries(HOMES).map(([label, home]) => passing('hosted, home: ' + label, true, launchFileOf(home))),
  ...Object.entries(IDS).map(([label, id]) => passing('hosted, ' + label, true, launchFileOf(HOME, id))),
  passing('hosted, launch file first of two', true, launchFileOf(HOME), OTHER),
  passing('hosted, launch file last of two', true, OTHER, launchFileOf(HOME)),
  passing('no patch file', false),
  passing('other patch files', false, OTHER, '/tmp/launch.patch.yml'),
  row('no overlayPaths field', false, { absent: 'field' }),
  row('no profileContext', false, { absent: 'context' }),
  ...NEAR_SEGMENTS.flatMap(([what, index, names]) => names.map((name) => passing(what + ' as ' + JSON.stringify(name), false, swap(index, name)))),
  ...Object.entries(NEAR_PATHS).map(([label, file]) => passing(label, false, file)),
])

const helper = new DshPatchHelper()
/** The `profileContext` a launch provides, or null for none. */
export function launchContext({ absent, overlayPaths }, startedBundles = []) {
  if (absent === 'context') return null
  const { overlayPaths: paths, ...rest } = helper.profileContextOf(startedBundles, overlayPaths)
  return absent === 'field' ? rest : { ...rest, overlayPaths: paths }
}

/** `{label: await read(profileContext)}` for every launch, and the same map expected from `hosted` / `standalone`. */
export async function overLaunches(read, { hosted, standalone, startedBundles }) {
  const actual = {}
  const expected = {}
  for (const launch of LAUNCHES) {
    actual[launch.label] = await read(launchContext(launch, startedBundles))
    expected[launch.label] = launch.hosted ? hosted : standalone
  }
  return { actual, expected }
}
