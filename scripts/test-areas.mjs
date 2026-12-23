import fs from 'node:fs'
import path from 'node:path'
import { ALL, TEST_AREAS } from './test-area-map.mjs'
import { consumers, git } from './test-changes.mjs'
import { SUITE, TESTS, owner, suites, within } from './test-workspaces.mjs'

const MAP_FILE = 'scripts/test-area-map.mjs'
/** Documentation: it selects nothing, unless a row names it because a test reads it. */
const DOCS = /^docs\/|(?:^|\/)(?:LICENSE|README\.md|USE-CASES\.md)$/

const words = (list) => list.split(' ').filter(Boolean)
const matches = (pattern, name) => pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern.endsWith('/') ? name.startsWith(pattern) : name === pattern
const owns = (pkg, file) => within(pkg.abs, file) && !pkg.excludes.some((dir) => within(dir, file))
/** Relative to the package; another package's file is `/` and its path from the repository root. */
const nameIn = (pkg, file) => owns(pkg, file) ? path.relative(pkg.abs, file) : '/' + path.relative(pkg.root, file)
const testName = (pkg, file) => path.relative(path.join(pkg.abs, TESTS), file).slice(0, -SUITE.length)

const areasIn = (map) => Object.keys(map.tests)
const areasOf = (map, row) => row.areas === ALL ? areasIn(map) : words(row.areas)
const testRows = (map) => Object.entries(map.tests).flatMap(([area, list]) => words(list).map((pattern) => ({ pattern, area })))
const sourceRows = (map) => map.sources.flatMap(({ files, ...row }) => words(files).map((pattern) => ({ pattern, ...row })))
const fastRows = (map) => words(map.fast ?? '').map((pattern) => ({ pattern }))
/** The first matching row owns a name. */
const rowOf = (rows, name) => rows.find((row) => matches(row.pattern, name))
/** A folder or prefix row does not cover the documentation in it; only a row naming the document does. */
const sourceRowOf = (rows, name) => DOCS.test(name) ? rows.find((row) => row.pattern === name) : rowOf(rows, name)

export const hasAreas = (pkg) => Object.hasOwn(TEST_AREAS, pkg.name)
export const hasFast = (pkg) => Boolean(TEST_AREAS[pkg.name]?.fast)

/** What is wrong with one package's map, as messages that say what to change; empty when every file has its place. */
export function areaProblems(pkg, map = TEST_AREAS[pkg.name]) {
  const place = " of '" + pkg.name + "' in " + MAP_FILE
  const known = areasIn(map)
  const tests = suites(pkg)
  const others = git(pkg.root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)
    .map((file) => path.join(pkg.root, file)).filter((file) => !tests.includes(file) && fs.existsSync(file))
  const problems = []
  const check = (rows, names, list, unowned, find = rowOf) => {
    const used = new Set()
    for (const [name, file] of names) {
      const row = find(rows, name)
      if (row) used.add(row)
      else unowned?.(name, file)
    }
    for (const row of rows) if (!used.has(row)) problems.push(JSON.stringify(row.pattern) + ' in the ' + list + place + ' owns no file: nothing matches it, or an earlier row owns all it matches. Remove it, or move it above that row')
    return used
  }
  const testNames = tests.map((file) => [testName(pkg, file), file])
  const used = check(testRows(map), testNames, 'tests', (name, file) => problems.push(nameIn(pkg, file) + ' is in no area: add ' + JSON.stringify(name) + ' to one of ' + known.join(', ') + ' (or to a new area) in the tests' + place))
  for (const area of known) if (![...used].some((row) => row.area === area)) problems.push('area ' + area + ' has no test files: remove it from the tests' + place + ', or add its test names')
  const sources = sourceRows(map)
  check(sources, others.map((file) => [nameIn(pkg, file), file]), 'sources', (name, file) => {
    if (DOCS.test(name) || !owns(pkg, file)) return
    problems.push(name + ' selects no area: add it to a row of the sources' + place + ', with the areas whose tests exercise it, or ALL')
  }, sourceRowOf)
  for (const row of sources) {
    const unknown = areasOf(map, row).filter((area) => !known.includes(area))
    if (unknown.length || !areasOf(map, row).length) problems.push(JSON.stringify(row.pattern) + ' in the sources' + place + ' names ' + (unknown.length ? 'unknown area ' + unknown.join(', ') : 'no area') + ': use ' + known.join(', ') + ' or ALL')
  }
  check(fastRows(map), testNames, 'fast list')
  return problems
}

/** The files of the named areas (all areas when none is named), only the fast ones with `fast`. */
export function pickAreas(pkg, files, { area = [], fast }, map = TEST_AREAS[pkg.name]) {
  if (!map) throw new Error('No test areas for ' + pkg.name + ': run the whole package, or select files with --file')
  const problems = areaProblems(pkg, map)
  if (problems.length) throw new Error(problems.join('\n'))
  for (const name of area) if (!areasIn(map).includes(name)) throw new Error('Unknown area ' + JSON.stringify(name) + ' of ' + pkg.name + ': use ' + areasIn(map).join(', '))
  const picked = files.filter((file) => {
    const name = testName(pkg, file)
    return (!area.length || area.includes(rowOf(testRows(map), name).area)) && (!fast || rowOf(fastRows(map), name))
  })
  if (!picked.length) throw new Error('No test file of ' + pkg.name + ' matches all of the given filters')
  return picked
}

/** Which areas each changed path (repo-relative, possibly deleted) selects, and why: one entry per path and package. */
export function changedAreas(catalog, files, maps = TEST_AREAS) {
  return files.flatMap((file) => {
    const abs = path.join(catalog[0].root, file)
    const home = owner(catalog, abs)
    const inHome = nameIn(home, abs)
    const users = home.integration || inHome.startsWith(TESTS + '/') || DOCS.test(inHome) ? [] : consumers(catalog, home)
    return catalog.filter((pkg) => maps[pkg.name] && !pkg.integration).flatMap((pkg) => {
      const map = maps[pkg.name]
      const name = nameIn(pkg, abs)
      const isTest = name.startsWith(TESTS + '/') && name.endsWith(SUITE)
      const row = isTest ? rowOf(testRows(map), testName(pkg, abs)) : sourceRowOf(sourceRows(map), name)
      const entry = (areas, why) => [{ file, pkg, areas, why }]
      if (row && isTest) return entry([row.area], 'its own area')
      if (row) return entry(areasOf(map, row), (row.areas === ALL ? 'shared by every area, ' : '') + 'map row ' + row.pattern)
      if (pkg === home && !DOCS.test(name)) return entry(areasIn(map), 'not in the map (new, moved or deleted), so every area')
      return users.includes(pkg.name) ? entry(areasIn(map), 'uses ' + home.name + ', so every area') : []
    })
  })
}

/** What is wrong with the maps of these packages, reported. Returns the exit status. */
export function checkAreas(pkgs, report = console.error) {
  const problems = pkgs.flatMap((pkg) => areaProblems(pkg))
  if (problems.length) report(problems.join('\n'))
  return problems.length ? 1 : 0
}

/** The areas that test:changed runs of each mapped package (package -> area names), reported with the reasons. */
export function selectAreas(catalog, files, report = console.error) {
  const selected = new Map()
  const count = (pkg, areas) => {
    const rows = testRows(TEST_AREAS[pkg.name])
    const all = suites(pkg)
    return all.filter((file) => areas.includes(rowOf(rows, testName(pkg, file))?.area)).length + ' of ' + all.length + ' test files'
  }
  for (const { file, pkg, areas, why } of changedAreas(catalog, files)) {
    report(file + ' -> ' + pkg.name + ': ' + areas.join(', ') + ' (' + why + '; ' + count(pkg, areas) + ')')
    selected.set(pkg, [...new Set([...selected.get(pkg) ?? [], ...areas])])
  }
  for (const [pkg, areas] of selected) {
    const every = areas.length === areasIn(TEST_AREAS[pkg.name]).length
    report('Selected ' + count(pkg, areas) + ': node scripts/test.mjs ' + pkg.name + (every ? '' : areas.map((area) => ' --area=' + area).join('')))
  }
  return selected
}
