/**
 * Drift check for fishball-test-helpers' vendored connector contract. Fishball's tests may not import the
 * connector's source, so `dsh-fishball/packages/test-helpers/connector-contract/{mcp-schema,tools}` holds
 * copies. They must stay byte-equal to `dsh-connector/packages/dsh-connector/{mcp-schema,tools}`.
 * It lives in the root package because only the root may read both sides; scripts/test-changes.mjs selects
 * the root package when either folder changes. Techniques: EP over the two folders and file kinds (code vs
 * README), decision table on the file-set and content comparison, BVA on a single differing line.
 * README.md files are compared too, except lines that are relative markdown links: their targets differ
 * because the copy sits at another depth.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = join(ROOT, 'dsh-connector', 'packages', 'dsh-connector')
const COPY = join(ROOT, 'dsh-fishball', 'packages', 'test-helpers', 'connector-contract')
const MODULES = Object.freeze(['mcp-schema', 'tools'])
const README = 'README.md'
// A README line carrying a relative markdown link target `](<../…>)` or `](../…)`.
const LINK_LINE = /\]\(<?\.{1,2}\//

export const withoutLinkLines = (text) => text.split('\n').filter((line) => !LINK_LINE.test(line)).join('\n')

const list = (dir) => readdirSync(dir).sort()

for (const name of MODULES) {
  test(`CC-DRIFT-EP-01 ${name}: the copy holds exactly the source's files`, () => {
    assert.deepEqual(list(join(COPY, name)), list(join(SOURCE, name)))
  })

  test(`CC-DRIFT-EP-02 ${name}: every code file equals its source`, () => {
    for (const file of list(join(SOURCE, name)).filter((f) => f !== README)) {
      assert.equal(readFileSync(join(COPY, name, file), 'utf8'), readFileSync(join(SOURCE, name, file), 'utf8'),
        `${name}/${file} drifted: copy the connector's module again (see connector-contract/README.md)`)
    }
  })

  test(`CC-DRIFT-EP-03 ${name}: the README equals its source apart from relative link lines`, () => {
    assert.equal(withoutLinkLines(readFileSync(join(COPY, name, README), 'utf8')),
      withoutLinkLines(readFileSync(join(SOURCE, name, README), 'utf8')), `${name}/${README} drifted`)
  })
}

test('CC-DRIFT-BVA-01 the link-line exemption drops only lines with a relative link and nothing else', () => {
  assert.equal(withoutLinkLines('a\nsee [x](<../../y.md>) z\nb'), 'a\nb')
  assert.equal(withoutLinkLines('a\nsee [x](../y.md)\nb'), 'a\nb')
  assert.equal(withoutLinkLines('a\nsee [x](https://e.org/y)\nb'), 'a\nsee [x](https://e.org/y)\nb')
  assert.notEqual(withoutLinkLines('a\nb'), withoutLinkLines('a\nc'))
})
