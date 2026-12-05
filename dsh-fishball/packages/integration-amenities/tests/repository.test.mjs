/**
 * The repository's layout (AM-EP-07; old test/v3/fishball-amenities/packages): the amenities split
 * (the user's decision, 2026-11-21) made each amenity its own package, and fishball-shared is their
 * library, so the install root's package.json (the repository root, WORKSPACE_ROOT: npm installs the
 * workspace there, docs/layout.md) lists each of their folders, and every folder it lists holds a
 * package.json. A repository fact, not a package's: no single package's tests own it. (The component
 * manifest's list feeds fishball-test-helpers' catalogue, so a member missing there fails on import.)
 *
 * Technique: EP over the member folders (one membership row, every missing name in one diagnostic) and
 * over every listed entry (globs expanded to folders, as npm does). The layout reader's own row runs on
 * a throwaway root: explicit, glob, respelled, unlisted, excluded by a ! entry, a glob-matched file,
 * no manifest, a folder named package.json, and no workspaces field.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { WORKSPACE_ROOT } from 'fishball-test-helpers/packages'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { LAYOUT, WorkspaceLayout } from './repository/layout.mjs'
import { PKG, SUBJECTS } from './support/packages.mjs'

const MEMBERS = Object.freeze([...SUBJECTS, PKG.consultant, PKG.shared])
/** The throwaway root of the reader's own row: entries over folders, a glob-matched ordinary file and a manifest that is a folder. */
const FIXTURE = Object.freeze({
  prefix: 'fbtest-workspace-layout-',
  workspaces: Object.freeze(['pkgs/*', './lib/', 'gone', '!pkgs/x*']),
  manifests: Object.freeze(['pkgs/a', 'lib', 'other', 'pkgs/xa']),
  folders: Object.freeze(['pkgs/empty', 'pkgs/odd/' + LAYOUT.manifest]),
  file: 'pkgs/notes.txt',
  /** Listed: a by the glob, lib respelled; other is a real package no entry names, xa one a ! entry excludes. */
  members: Object.freeze(['pkgs/a', 'lib', 'other', 'pkgs/xa']),
  unlisted: Object.freeze(['other', 'pkgs/xa']),
  withoutManifest: Object.freeze(['gone', 'pkgs/empty', 'pkgs/odd']),
})

const temps = new TempDirsHelper()
after(() => temps.removeAll())
const layout = new WorkspaceLayout(WORKSPACE_ROOT)

caseTest(LAYOUT.id, 'members', `the root workspaces list the folders of ${MEMBERS.map((p) => p.name).join(', ')}`, () => {
  const unlisted = new Set(layout.unlisted(MEMBERS.map((p) => p.dir)))
  assert.deepEqual(MEMBERS.filter((p) => unlisted.has(p.dir)).map((p) => p.name), [], 'root workspaces: ' + JSON.stringify(layout.folders))
})
caseTest(LAYOUT.id, 'manifests', 'every folder the root workspaces list (globs expanded) has a regular package.json', () => {
  assert.deepEqual(layout.withoutManifest(), [])
})
caseTest(LAYOUT.id, 'layout oracle', 'the reader lists folders by glob and respelling, refuses unlisted ones, ignores glob-matched files and flags folders with no regular package.json', () => {
  const root = temps.make(FIXTURE.prefix)
  const at = (rel) => path.join(root, rel)
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text) }
  write(LAYOUT.manifest, JSON.stringify({ [LAYOUT.field]: FIXTURE.workspaces }))
  for (const dir of FIXTURE.manifests) write(path.join(dir, LAYOUT.manifest), '{}')
  for (const dir of FIXTURE.folders) fs.mkdirSync(at(dir), { recursive: true })
  write(FIXTURE.file, '')
  const fixture = new WorkspaceLayout(root)
  assert.deepEqual(fixture.unlisted(FIXTURE.members.map(at)), FIXTURE.unlisted.map(at))
  assert.deepEqual(fixture.withoutManifest().sort(), FIXTURE.withoutManifest)
  write(LAYOUT.manifest, '{}')
  assert.deepEqual(new WorkspaceLayout(root).folders, [], 'a root with no workspaces field lists nothing')
})
