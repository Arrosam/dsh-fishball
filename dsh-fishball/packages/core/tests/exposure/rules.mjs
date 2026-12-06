/**
 * Requirement A: the setting exposure.url (core's row fishball-core, volatile; exposure.port is not part of the
 * schema any more, owner 2026-12-06: a stored one is ignored) and the Exposed
 * URL rule, core's exported pure function (src/exposure/url.js: checkExposedUrl(value) answers {ok: true, url}
 * with url null for blank, or {ok: false, code: 'invalid-url'}; exposedUrlOf(value) is the URL in force, null
 * for blank or refused). Accepted: https; http only on localhost / 127.0.0.1 / [::1]. Refused: a user or a
 * password, any ? or #, other schemes, non-URLs. The value is trimmed and gets a trailing slash.
 *
 * Techniques: EP (scheme × host classes, credentials, query / fragment, non-URLs, blank; a stored exposure.port
 * valid or not), BVA ('?' and '#' alone; whitespace only), DT (exposedUrlOf: accepted / refused / blank).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { checkExposedUrl, exposedUrlOf } from '../../src/exposure/url.js'
import { FIXTURE, ROUTE, SETTING } from './constants.mjs'

const CONFIG = path.join(import.meta.dirname, '..', '..', 'src', 'main', 'config.js')
const show = (v) => JSON.stringify(v)

const ACCEPTED = Object.freeze([
  ['https host', 'https://fb.example', 'https://fb.example/'],
  ['https with a path', 'https://fb.example/fishball', 'https://fb.example/fishball/'],
  ['https with a slash already', 'https://fb.example/fishball/', 'https://fb.example/fishball/'],
  ['https with a port', 'https://fb.example:8443/', 'https://fb.example:8443/'],
  ['padded', '  https://fb.example/ \n', 'https://fb.example/'],
  ['http on localhost', 'http://localhost:8080', 'http://localhost:8080/'],
  ['http on 127.0.0.1', 'http://127.0.0.1:47650/', 'http://127.0.0.1:47650/'],
  ['http on [::1]', 'http://[::1]:47650', 'http://[::1]:47650/'],
])
const REFUSED = Object.freeze([
  ['http on a public host', 'http://fb.example/'],
  ['http on another loopback address', 'http://127.0.0.2/'],
  ['http on a host named like localhost', 'http://localhost.fb.example/'],
  ['a user', 'https://user@fb.example/'],
  ['a user and password', 'https://user:secret@fb.example/'],
  ['a password only', 'https://:secret@fb.example/'],
  ['a query', 'https://fb.example/?a=1'],
  ['an empty query', 'https://fb.example/?'],
  ['a fragment', 'https://fb.example/#top'],
  ['an empty fragment', 'https://fb.example/#'],
  ['ftp', 'ftp://fb.example/'],
  ['ws', 'wss://fb.example/'],
  ['file', 'file:///tmp/fishball/'],
  ['javascript', 'javascript:alert(1)'],
  ['no scheme', 'fb.example/fishball'],
  ['words', 'not a url'],
  ['a number', 47650],
  ['an object', { url: 'https://fb.example/' }],
])
const BLANK = Object.freeze([['empty', ''], ['spaces', '   '], ['absent', undefined], ['null', null]])
const REFUSAL = Object.freeze({ ok: false, code: ROUTE.invalidUrl })

export function registerRuleCases() {
  for (const [part, value, url] of ACCEPTED) {
    caseTest('EXPOSE-URL-EP-01', part, 'checkExposedUrl(' + show(value) + ') accepts it as ' + show(url) + '; exposedUrlOf gives the same', () => {
      assert.deepEqual({ ...checkExposedUrl(value) }, { ok: true, url })
      assert.equal(exposedUrlOf(value), url)
    })
  }
  for (const [part, value] of REFUSED) {
    caseTest('EXPOSE-URL-EP-02', part, 'checkExposedUrl(' + show(value) + ') refuses it (invalid-url); exposedUrlOf reads it as no URL (null)', () => {
      assert.deepEqual({ ...checkExposedUrl(value) }, REFUSAL)
      assert.equal(exposedUrlOf(value), null)
    })
  }
  for (const [part, value] of BLANK) {
    caseTest('EXPOSE-URL-EP-03', part, 'a blank or absent value (' + part + ') is no URL: {ok: true, url: null}', () => {
      assert.deepEqual({ ...checkExposedUrl(value) }, { ok: true, url: null })
      assert.equal(exposedUrlOf(value), null)
    })
  }

  const config = () => importBound(CONFIG)
  caseTest('EXPOSE-CFG-01', 'volatile', 'core\'s Config has exposure.url, volatile (a save applies without restarting core), and no exposure.port', async () => {
    const group = (await config()).Config.dict?.[SETTING.url[0]]
    assert.ok(group, 'no exposure group')
    const node = group.dict?.[SETTING.url[1]]
    assert.ok(node, 'no exposure.url')
    assert.ok(node.meta?.volatile === true || group.meta?.volatile === true, 'exposure.url is not volatile')
    assert.equal(group.dict?.[SETTING.legacyPort[1]], undefined, 'exposure.port is still in the schema')
  })
  for (const [part, port] of [['a port that was valid', 47650], ['a malformed port', '47650']]) {
    caseTest('EXPOSE-CFG-02', part, 'a stored exposure.port ' + show(port) + ' is ignored: core still parses its config (not refused) and the URL reads as stored', async () => {
      const mod = await config()
      let parsed
      try { parsed = mod.Config({ [SETTING.url[0]]: { [SETTING.url[1]]: FIXTURE.urlNormalised, [SETTING.legacyPort[1]]: port } }) } catch (error) { assert.fail('Config refused the stored port: ' + error.message) }
      assert.equal(mod.valueAt(parsed, [...SETTING.url]), FIXTURE.urlNormalised)
    })
  }
}
