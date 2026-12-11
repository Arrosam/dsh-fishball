/**
 * PHONE-ORIGIN and PHONE-CFG: where cloudflared forwards to and what it publishes (design §3.2;
 * task brief A.3, A.4).
 *
 * - originService: Equivalence Partitioning over wildcard binds, kept names, IPv6 and TLS.
 * - PHONE_PATHS: exactly the five phone paths of K1 PATHS.
 * - configText: the generated YAML read back with DSH's own YAML package; the published rule's
 *   path regex is compiled (cloudflared matches it unanchored, as JS RegExp.test does) and must
 *   match exactly the listed paths (Boundary Value Analysis: one character more, a prefix, an
 *   unescaped dot). Optional rows run cloudflared's own `ingress validate` / `ingress rule` when the
 *   program is on PATH (skipped otherwise).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { caseTest, caseName } from 'dsh-connector-test-helpers/cases'
import test from 'node:test'
import { CONFIG, FIXTURE, ORIGIN, PATHS, PHONE_PATH_LIST as EXPECTED_PATHS } from './constants.mjs'
import { planOf, ruleOf } from './fakes.mjs'
import { phoneModule, tunnelModule, yamlOf } from './subject.mjs'

const ID = Object.freeze({ origin: 'PHONE-ORIGIN-EP-01', paths: 'PHONE-PATHS-EP-01', cfg: 'PHONE-CFG-EP-01', cfgBva: 'PHONE-CFG-BVA-01', cloudflared: 'PHONE-CFG-CF-01', rules: 'PHONE-CFG-DT-01' })
/**
 * A second rule beside M3's, as the removed tunnel origin had one (plain HTTP on loopback, one path; fixture data now:
 * configText takes any rules) and its ingress path regex as the design spelled it.
 */
const TUNNEL_ORIGIN = Object.freeze({ path: '/v1/connect', pathRegex: '^(/v1/connect)$', service: (port) => 'http://127.0.0.1:' + port })
const ORIGIN_RULE = Object.freeze({ hostname: FIXTURE.otherHostname, paths: Object.freeze([TUNNEL_ORIGIN.path]), service: TUNNEL_ORIGIN.service(47901), tls: false })
const M3_TLS_RULE = Object.freeze({ hostname: FIXTURE.hostname, service: 'https://127.0.0.1:47999', tls: true })

/** Whether `program` runs from PATH. */
function onPath(program) {
  try { execFileSync(program, ['--version'], { stdio: 'ignore' }); return true } catch { return false }
}


/** The config read back: `{doc, rule, text}`. */
async function readBack(sdk, plan, id = FIXTURE.tunnelId) {
  const text = (await tunnelModule(sdk)).configText(plan, id)
  assert.equal(typeof text, 'string', 'configText is not a string')
  const doc = yamlOf(sdk).parse(text)
  return { doc, rule: doc?.[CONFIG.ingressKey]?.[0], text }
}

export function registerConfigCases(sdk) {
  // ---- originService ----
  for (const [scheme, secure] of [[ORIGIN.scheme.plain, false], [ORIGIN.scheme.tls, true]]) {
    for (const [part, host] of ORIGIN.wildcards) {
      caseTest(sdk, ID.origin, `wildcard ${part}${secure ? ', TLS' : ''}`, `bind ${JSON.stringify(host)} → ${ORIGIN.service(scheme, ORIGIN.wildcardAuthority, ORIGIN.port)}`, async () => {
        assert.equal((await phoneModule(sdk)).originService({ host, port: ORIGIN.port, secure }), ORIGIN.service(scheme, ORIGIN.wildcardAuthority, ORIGIN.port))
      })
    }
    for (const [part, host, authority] of ORIGIN.kept) {
      caseTest(sdk, ID.origin, `${part}${secure ? ', TLS' : ''}`, `bind ${host} → ${ORIGIN.service(scheme, authority, ORIGIN.port)}`, async () => {
        assert.equal((await phoneModule(sdk)).originService({ host, port: ORIGIN.port, secure }), ORIGIN.service(scheme, authority, ORIGIN.port))
      })
    }
  }

  // ---- PHONE_PATHS ----
  caseTest(sdk, ID.paths, 'exactly', 'PHONE_PATHS is exactly [mcp, token, RFC 9728 metadata, RFC 8414 metadata] of K1 PATHS (no ticket path: the QR v1 route is gone)', async () => {
    assert.deepEqual([...(await phoneModule(sdk)).PHONE_PATHS], [...EXPECTED_PATHS])
  })

  // ---- configText ----
  caseTest(sdk, ID.cfg, 'layout (plain)', 'tunnel id, credentials-file, one published rule {hostname, path, service} and the final http_status:404; no noTLSVerify without TLS', async () => {
    const { doc, rule, text } = await readBack(sdk, planOf())
    assert.equal(doc[CONFIG.tunnelKey], FIXTURE.tunnelId)
    assert.equal(doc[CONFIG.credentialsKey], FIXTURE.credentialsFile)
    const ingress = doc[CONFIG.ingressKey]
    assert.equal(ingress.length, 2, 'ingress rules: ' + JSON.stringify(ingress))
    assert.deepEqual(Object.keys(rule).sort(), [...CONFIG.ruleKeys].sort())
    assert.equal(rule.hostname, FIXTURE.hostname)
    assert.equal(rule.service, FIXTURE.service)
    assert.deepEqual(ingress[1], { service: CONFIG.catchAll })
    assert.ok(!text.includes(CONFIG.noTlsVerifyKey), 'noTLSVerify without TLS')
  })
  caseTest(sdk, ID.cfg, 'layout (TLS)', 'with tls: originRequest.noTLSVerify: true is present (the loopback hop only)', async () => {
    const { doc, rule } = await readBack(sdk, planOf({ tls: true }))
    const found = [doc[CONFIG.originRequestKey], rule[CONFIG.originRequestKey]].filter((o) => o !== undefined)
    assert.ok(found.some((o) => o[CONFIG.noTlsVerifyKey] === true), 'no originRequest.noTLSVerify: true: ' + JSON.stringify(doc))
  })
  caseTest(sdk, ID.cfg, 'quoting', 'a credentials path with ": " and " #" and the tunnel id survive YAML exactly', async () => {
    const { doc } = await readBack(sdk, planOf({ credentialsFile: FIXTURE.awkwardCredentialsFile }), FIXTURE.otherTunnelId)
    assert.equal(doc[CONFIG.credentialsKey], FIXTURE.awkwardCredentialsFile)
    assert.equal(doc[CONFIG.tunnelKey], FIXTURE.otherTunnelId)
  })
  caseTest(sdk, ID.cfgBva, 'published paths', 'the rule\'s path regex matches each phone path', async () => {
    const { rule } = await readBack(sdk, planOf())
    const re = new RegExp(rule.path)
    for (const p of EXPECTED_PATHS) assert.ok(re.test(p), p + ' is not published')
  })
  caseTest(sdk, ID.cfgBva, 'nothing else', 'the rule\'s path regex matches no other path (longer, prefixed, trailing slash, unescaped dot, other API)', async () => {
    const { rule } = await readBack(sdk, planOf())
    const re = new RegExp(rule.path)
    assert.deepEqual(CONFIG.notPublished.filter((p) => re.test(p)), [], 'published beyond the phone paths')
  })
  caseTest(sdk, ID.cfgBva, 'one path', 'a plan with only the MCP path publishes it and not the token path', async () => {
    const { rule } = await readBack(sdk, planOf({ paths: [PATHS.mcp] }))
    const re = new RegExp(rule.path)
    assert.equal(re.test(PATHS.mcp), true)
    assert.equal(re.test(PATHS.token), false)
  })

  // ---- several rules (configText takes any list: a second rule as fixture, then M3's) ----
  const both = () => planOf({ rules: [ruleOf(ORIGIN_RULE), ruleOf(M3_TLS_RULE)] })
  caseTest(sdk, ID.rules, 'origin then M3', 'two rules → ingress [origin rule, M3 rule, http_status:404] in that order, each {hostname, path, service}; noTLSVerify only on the TLS rule, none at the top', async () => {
    const { doc } = await readBack(sdk, both())
    const ingress = doc[CONFIG.ingressKey]
    assert.equal(ingress.length, 3, JSON.stringify(ingress))
    assert.deepEqual(ingress[0], { hostname: ORIGIN_RULE.hostname, path: TUNNEL_ORIGIN.pathRegex, service: ORIGIN_RULE.service })
    assert.deepEqual([ingress[1].hostname, ingress[1].service, ingress[1][CONFIG.originRequestKey]?.[CONFIG.noTlsVerifyKey]], [M3_TLS_RULE.hostname, M3_TLS_RULE.service, true])
    assert.deepEqual(ingress[2], { service: CONFIG.catchAll })
    assert.equal(doc[CONFIG.originRequestKey], undefined, 'a top-level originRequest applies to every rule')
    const m3 = new RegExp(ingress[1].path)
    for (const p of EXPECTED_PATHS) assert.ok(m3.test(p), p + ' is not published on the M3 rule')
    assert.equal(m3.test(TUNNEL_ORIGIN.path), false)
  })
  caseTest(sdk, ID.rules, 'order kept', 'the rules reversed → ingress in the reversed order', async () => {
    const { doc } = await readBack(sdk, planOf({ rules: [ruleOf(M3_TLS_RULE), ruleOf(ORIGIN_RULE)] }))
    assert.deepEqual(doc[CONFIG.ingressKey].map((r) => r.hostname ?? r.service), [M3_TLS_RULE.hostname, ORIGIN_RULE.hostname, CONFIG.catchAll])
  })
  caseTest(sdk, ID.rules, 'origin path exact', 'the origin rule\'s regex matches /v1/connect and nothing longer, shorter or prefixed', async () => {
    const { doc } = await readBack(sdk, both())
    const re = new RegExp(doc[CONFIG.ingressKey][0].path)
    assert.equal(re.test(TUNNEL_ORIGIN.path), true)
    for (const p of [TUNNEL_ORIGIN.path + 'x', TUNNEL_ORIGIN.path + '/', '/v1/connec', '/x' + TUNNEL_ORIGIN.path, '/v1', '/', PATHS.mcp]) assert.equal(re.test(p), false, p + ' is published')
  })

  // ---- cloudflared's own checker (optional) ----
  const skip = onPath(CONFIG.cloudflared) ? undefined : CONFIG.cloudflared + ' is not on PATH'
  const withConfig = async (fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), CONFIG.tempPrefix))
    try {
      const file = path.join(dir, CONFIG.configFile)
      fs.writeFileSync(file, (await readBack(sdk, planOf())).text)
      return fn(file)
    } finally {
      assert.ok(path.basename(dir).startsWith(CONFIG.tempPrefix), 'refusing to remove ' + dir)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  const run = (args) => execFileSync(CONFIG.cloudflared, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  test(caseName(sdk, ID.cloudflared, 'validate', 'cloudflared accepts the generated ingress (ingress validate)'), { skip }, async () => {
    await withConfig((file) => run(CONFIG.validateArgs(file)))
  })
  test(caseName(sdk, ID.cloudflared, 'rule', 'cloudflared routes each phone path to rule 0 and other paths to the catch-all'), { skip }, async () => {
    await withConfig((file) => {
      const url = (p) => CONFIG.probeScheme + FIXTURE.hostname + p
      for (const p of EXPECTED_PATHS) assert.match(run(CONFIG.ruleArgs(file, url(p))), CONFIG.matchedRule(CONFIG.publishedRule), p)
      for (const p of CONFIG.notPublished.filter((x) => x.startsWith('/'))) assert.match(run(CONFIG.ruleArgs(file, url(p))), CONFIG.matchedRule(CONFIG.catchAllRule), p)
      assert.match(run(CONFIG.ruleArgs(file, CONFIG.probeScheme + FIXTURE.otherHostname + PATHS.mcp)), CONFIG.matchedRule(CONFIG.catchAllRule), 'another host')
    })
  })
}
