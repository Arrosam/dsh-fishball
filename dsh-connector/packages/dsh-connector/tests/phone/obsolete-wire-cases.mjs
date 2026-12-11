/**
 * TF-OBSOLETE-WIRE: a wired DSH (connector-world) whose profile still stores the four phone keys item 5 removed, all
 * "valid" by the old rules (a trusted Public MCP URL, an existing credentials file, Connection internet, a tunnel
 * hostname), with phone.cloudflared naming a fake program and one phone entry (token-first item 5, R5.1, R5.3):
 *
 * - the connector starts and keeps phone.cloudflared; the served settings schema's phone group declares only it;
 * - amended by item 3 (the lead's R8): cloudflared runs, but as a quick tunnel: the fake program records every start in
 *   a marker file, and every recorded start has '--url' and no 'run', no '--credentials-file' and no value of a
 *   removed key;
 * - GET /api/dsh-connector/settings/state has a phone block (item 3) and no removed key's value; entries keep their
 *   phone boolean (true for the phone entry, false for a page-made one).
 * The phone entry is made as a connector of an earlier build left it: a page-made token whose stored record carries
 * phone: true, edited by hand while DSH is down (the token store's per-record JSON layout, ../tokens/constants.mjs
 * STORE), then DSH started again. Use Case (one flow), observed by Equivalence Partitioning on its outcomes.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after } from 'node:test'
import { until } from 'dsh-connector-test-helpers/wait'
import { BUDGET, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { STORE } from '../tokens/constants.mjs'
import { HTTP, LEGACY_PHONE, PHONE_SETTINGS } from './constants.mjs'

const ID = 'TF-OBSOLETE-UC-01'
/** A quick tunnel's argument, and what only a named tunnel would pass (item 3, R8). */
const QUICK = Object.freeze({ url: '--url', never: Object.freeze(['run', '--credentials-file']) })
const T = { timeout: BUDGET.testMs }
const CLOUDFLARED = 'cloudflared'
/** Fixture files of the fake cloudflared (a shell script that records each start, then exits). */
const FAKE = Object.freeze({
  prefix: 'fbtest-obsolete-',
  program: 'cloudflared',
  marker: 'started.log',
  credentials: 'tunnel.json',
  credentialsText: JSON.stringify({ AccountTag: 'fbtest-account', TunnelSecret: 'fbtest-secret', TunnelID: 'fbtest-tunnel-0001' }),
  mode: 0o755,
  script: (marker) => '#!/bin/sh\necho "$@" >> "' + marker + '"\nsleep 5\n',
})

/** Every file under `dir` (recursively). */
const filesUnder = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile())

/** Sets phone: true on the stored record of `entryKey` (DSH stopped). Answers how many records it changed. */
function markPhone(home, entryKey) {
  let changed = 0
  for (const file of filesUnder(home).filter((f) => f.includes(STORE.domain))) {
    const text = fs.readFileSync(file, 'utf8')
    if (!text.includes(entryKey)) continue
    const doc = JSON.parse(text)
    const visit = (node) => {
      if (node === null || typeof node !== 'object') return
      if (node.entryKey === entryKey && typeof node[STORE.digestField] === 'string') { node[PHONE_SETTINGS.entryKey] = true; changed += 1; return }
      for (const v of Object.values(node)) visit(v)
    }
    visit(doc)
    fs.writeFileSync(file, JSON.stringify(doc))
  }
  return changed
}

const setups = new Map()
/** The fake program's folders, removed after the file (only folders this file made under the OS temp dir). */
const made = []
after(() => {
  for (const dir of made) if (path.dirname(dir) === fs.realpathSync(os.tmpdir()) || path.dirname(dir) === os.tmpdir()) {
    if (path.basename(dir).startsWith(FAKE.prefix)) fs.rmSync(dir, { recursive: true, force: true })
  }
})
/** The flow, once per SDK: boot with the legacy keys, make the phone entry, restart, wait. */
function setup(sdk) {
  if (!setups.has(sdk)) {
    setups.set(sdk, (async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), FAKE.prefix))
      made.push(dir)
      const marker = path.join(dir, FAKE.marker)
      const program = path.join(dir, FAKE.program)
      fs.writeFileSync(program, FAKE.script(marker), { mode: FAKE.mode })
      const credentials = path.join(dir, FAKE.credentials)
      fs.writeFileSync(credentials, FAKE.credentialsText)
      const w = await scenario(sdk, 'token-first-obsolete', {
        rowConfig: () => ({ approval: { port: 0 }, [PHONE_SETTINGS.section]: { ...LEGACY_PHONE, tunnelCredentialsFile: credentials, [CLOUDFLARED]: program } }),
      })
      const phone = await w.owner(HTTP.post, SURFACE.route.create, { label: 'fbtest phone' })
      assert.equal(phone.json?.ok, true, 'harness: no token was created: ' + phone.text)
      await w.dsh.stop()
      assert.ok(markPhone(w.home, phone.json.entryKey) > 0, 'harness: the token record was not found under ' + w.home)
      await w.restart()
      const page = await w.owner(HTTP.post, SURFACE.route.create, { label: 'fbtest page' })
      assert.equal(page.json?.ok, true, 'harness: no second token was created: ' + page.text)
      await new Promise((resolve) => setTimeout(resolve, BUDGET.quietMs * 2))
      return { w, dir, marker, program, phoneKey: phone.json.entryKey, pageKey: page.json.entryKey, legacyValues: [...Object.values(LEGACY_PHONE), credentials] }
    })())
  }
  return setups.get(sdk)
}

/** Registers the item 5 wire rows through `counter` (../support/case-count.mjs). */
export function registerObsoleteWireCases(sdk, counter) {
  const row = (part, title, fn) => counter.test(sdk, ID, part, title, T, async () => fn(await setup(sdk)))
  row('loads', 'the profile with the four removed keys stored loads: the connector row is active and phone.cloudflared is kept', async ({ w, program }) => {
    const r = await w.call('row')
    assert.deepEqual([r.present, r.active], [true, true], JSON.stringify(r))
    assert.equal((await w.settings()).value[PHONE_SETTINGS.section]?.[CLOUDFLARED], program)
  })
  row('schema', 'the served settings schema\'s phone group declares exactly cloudflared', async ({ w }) => {
    const { schema } = await w.settings()
    const group = schema.refs[schema.refs[schema.uid].dict[PHONE_SETTINGS.section]]
    assert.ok(group?.dict, 'harness: no phone group in the served schema')
    assert.deepEqual(Object.keys(group.dict), [CLOUDFLARED])
  })
  row('quick tunnel only', 'with an enabled phone entry and every removed key set, cloudflared is started as a quick tunnel: each start has --url and none has run, --credentials-file or a removed key\'s value', async ({ marker, legacyValues }) => {
    assert.ok(await until(() => fs.existsSync(marker), BUDGET.readyMs, BUDGET.pollMs), 'cloudflared was never started')
    const starts = fs.readFileSync(marker, 'utf8').trim().split('\n').map((line) => line.split(' '))
    for (const args of starts) {
      assert.ok(args.includes(QUICK.url), 'a start without --url: ' + args.join(' '))
      assert.deepEqual(args.filter((a) => QUICK.never.includes(a) || legacyValues.includes(a)), [], 'a named-tunnel start: ' + args.join(' '))
    }
  })
  row('state', 'GET state has a phone block {tunnel, cloudflaredSet: true} and no removed key\'s value; the phone entry reads phone: true, the page-made one phone: false', async ({ w, phoneKey, pageKey, legacyValues }) => {
    const state = (await w.owner(HTTP.get, SURFACE.route.state)).json
    const block = state[PHONE_SETTINGS.stateKey]
    assert.deepEqual([Object.keys(block ?? {}).sort(), Object.keys(block?.tunnel ?? {}).sort(), block?.cloudflaredSet], [['cloudflaredSet', 'tunnel'], ['hostname', 'reason', 'restarts', 'since', 'state'], true], 'the phone block: ' + JSON.stringify(block))
    assert.deepEqual(legacyValues.filter((v) => JSON.stringify(block).includes(v)), [])
    const phoneOf = (key) => state.entries.find((e) => e.key === key)?.[PHONE_SETTINGS.entryKey]
    assert.deepEqual([phoneOf(phoneKey), phoneOf(pageKey)], [true, false])
  })
}
