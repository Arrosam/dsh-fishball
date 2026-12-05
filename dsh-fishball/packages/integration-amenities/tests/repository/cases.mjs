/**
 * The repository's layout (AM-EP-07; old test/v3/fishball-amenities/packages): the amenities split
 * (the user's decision, 2026-11-21) made each amenity its own package, and fishball-shared is their
 * library, so the install root's package.json (the repository root, WORKSPACE_ROOT: npm installs the
 * workspace there, docs/layout.md) lists each of their folders, and every folder it lists holds a
 * package.json. A repository fact, not a package's: no single package's tests own it.
 *
 * Technique: EP, one partition per member folder, the umbrella's and the library's; the second clause
 * of the library row covers every listed entry (globs expanded to folders, as npm does). The layout
 * reader's own rows run on a throwaway root (explicit, glob, respelled, unlisted, file, no manifest).
 * Observed: the root package.json, and each package's folder from fishball-test-helpers/packages (by name).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { WORKSPACE_ROOT } from 'fishball-test-helpers/packages'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { PKG, SUBJECTS, dirOf } from '../support/packages.mjs'
import { LAYOUT, WorkspaceLayout } from './layout.mjs'

/** The throwaway root of the reader's own rows: entries over folders, a glob-matched ordinary file and a manifest that is a folder. */
const FIXTURE = Object.freeze({
  prefix: 'fbtest-workspace-layout-',
  workspaces: Object.freeze(['pkgs/*', './lib/', 'gone']),
  manifests: Object.freeze(['pkgs/a', 'lib', 'other']),
  folders: Object.freeze(['pkgs/empty', 'pkgs/odd/' + LAYOUT.manifest]),
  file: 'pkgs/notes.txt',
  /** Listed: a by the glob, lib respelled; other is a real package no entry names. */
  members: Object.freeze(['pkgs/a', 'lib', 'other']),
  unlisted: Object.freeze(['other']),
  withoutManifest: Object.freeze(['pkgs/empty', 'pkgs/odd', 'gone']),
})

export function registerWorkspaceCases() {
  const temps = new TempDirsHelper()
  after(() => temps.removeAll())
  const layout = () => new WorkspaceLayout(WORKSPACE_ROOT)

  for (const pkg of [...SUBJECTS, PKG.consultant]) {
    caseTest('AM-EP-07', pkg.name, `the root workspaces list ${pkg.name}'s folder`, () => {
      assert.deepEqual(layout().unlisted([dirOf(pkg)]), [], 'root workspaces: ' + JSON.stringify(layout().folders))
    })
  }
  caseTest('AM-EP-07', 'library', `the root workspaces list ${PKG.shared.name}'s folder, and every listed workspace folder has a package.json`, () => {
    assert.deepEqual(layout().unlisted([dirOf(PKG.shared)]), [], 'root workspaces: ' + JSON.stringify(layout().folders))
    assert.deepEqual(layout().withoutManifest(), [])
  })
  caseTest('AM-EP-07', 'layout oracle', 'the reader lists folders by glob and respelling, refuses unlisted ones, ignores glob-matched files and flags folders with no regular package.json', () => {
    const root = temps.make(FIXTURE.prefix)
    const at = (rel) => path.join(root, rel)
    const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text) }
    write(LAYOUT.manifest, JSON.stringify({ [LAYOUT.field]: FIXTURE.workspaces }))
    for (const dir of FIXTURE.manifests) write(path.join(dir, LAYOUT.manifest), '{}')
    for (const dir of FIXTURE.folders) fs.mkdirSync(at(dir), { recursive: true })
    write(FIXTURE.file, '')
    const fixture = new WorkspaceLayout(root)
    assert.deepEqual(fixture.unlisted(FIXTURE.members.map(at)), FIXTURE.unlisted.map(at))
    assert.deepEqual(fixture.withoutManifest().sort(), [...FIXTURE.withoutManifest].sort())
  })
}
