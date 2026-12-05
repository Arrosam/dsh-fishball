/**
 * K3a black-box cases: what core needs from the DSH side, frozen as core's own copy of the MCP
 * surface and as DSH state under published names (design `design/v3` 9a531192 §1.0b row 1 / decided
 * D1, §1.0c, §6.3a; requirements 1.38–1.41: R-ARCH-10, R-HOST-05 as amended by Q-G6 = A, R12 = B,
 * R-FB-14, Q-G1, Q-G2 = A; the user's decisions 2026-11-16).
 *
 * Case ids (this suite's own; each test names its row and partition):
 * - K3a-ARCH (R-ARCH-10): core contracts reference nothing of the DSH side. EP over specifiers.
 * - K3a-MCP (D1): core's copy equals the connector's published `tools/list` and values. EP per
 *   constant group (MIRRORS); BVA on the copied grammars (GRAMMARS: the copy's verdict equals the connector's).
 * - K3a-LINK: LINK equals the connector's TARGET_STATE / TARGET_CODE / LINK_REFUSAL / HOSTS / HTTP_STATUS.
 * - K3a-HOST (R-HOST-05, Q-G6 = A): the published reference, setting and record, checked against
 *   the current DSH's own credentials library and against core's guarded rows.
 * - K3a-CONNECT (§6.3a, R12 = B): states, setting, configuration codes, callbacks, begin outcomes,
 *   the OAuth client and the part fishball-ui sees.
 * - K3a-UI (R-FB-14, Q-G1, Q-G2): the `fishballInstance.ui` seam.
 * - K3a-DECL: each declared literal union equals its constants object (type and value do not drift).
 *
 * Level: unit. Core's constants are imported at runtime only; declarations are read with the K3
 * reader; the connector's published modules (vendored K1 / K2) and the current DSH's credentials
 * library are imported (no DSH is booted).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { assertParams, member, needDeclarations, serviceMembers } from './contracts.mjs'
import { CONNECT_EXPECTED, EXPORTS, GRAMMAR_SAMPLES, HOSTED, HOSTED_FIELDS as F, MCP_SHAPE, MOVED_EXPORT, NEUTRAL, OAUTH_CLIENT, SAMPLE, TYPE_TEXT, TYPES, UI } from './k3a-constants.mjs'
import { both, core, coreConstants, dshSideReferences, functionType, guardedRows, literalMember, literalUnion, membersOf, pathOf, pick, reachableNames, sameSet, sdkCase, sorted, uiSeam, unfrozen } from './surface.mjs'

/** The reachable names of fishballInstance.ui named like a token or secret, except the exact paths UI.secretExemptions names. */
const secretHits = (names) => names.filter((n) => (UI.secretField.test(n.name) || n.name === UI.tokenCarrier) && !UI.secretExemptions.includes(n.where))
const HOSTED_IMPORT_KEYS = Object.freeze([F.credentialRef, F.targetSetting, F.bindingRecord, F.savedRecord])

/**
 * Core's copies that must equal an independent value, one row per constant group:
 * [id, row, title, core side (c => value), expected side (pub => value)], compared whole.
 */
const MIRRORS = Object.freeze([
  ['K3a-MCP', 'protocol', 'protocolVersion and clientCredentialsExtension equal PROTOCOL.version / .clientCredentialsExtension',
    (c) => [c.MCP.protocolVersion, c.MCP.clientCredentialsExtension], (p) => [p.PROTOCOL.version, p.PROTOCOL.clientCredentialsExtension]],
  ['K3a-MCP', 'paths', 'paths hold exactly mcp, issuer, token, the two well-known prefixes and authorize, each equal to PATHS',
    (c) => c.MCP.paths, (p) => pick(p.PATHS, MCP_SHAPE.paths)],
  ['K3a-MCP', 'events', 'events {name, uri, mimeType} equal RESOURCE.events', (c) => c.MCP.events, (p) => pick(p.RESOURCE.events, MCP_SHAPE.events)],
  ['K3a-MCP', 'identity', 'MCP.identity {name, uri, mimeType} equals K1 RESOURCE.identity', (c) => c.MCP.identity, (p) => pick(p.RESOURCE.identity, MCP_SHAPE.identity)],
  ['K3a-MCP', 'serverIdentity', 'MCP.serverIdentity {suffix, discoverMetaKey, updatedNotification} equals K1 SERVER_IDENTITY',
    (c) => c.MCP.serverIdentity, (p) => pick(p.SERVER_IDENTITY, MCP_SHAPE.serverIdentity)],
  ['K3a-MCP', 'scope', 'scope {full, pair} equals SCOPE', (c) => c.MCP.scope, (p) => pick(p.SCOPE, MCP_SHAPE.scope)],
  ['K3a-MCP', 'tools', 'tools have the same keys as K1 TOOL, each with TOOL\'s value, and hold every tool tools/list (and TOOL_NAMES) returns: no more, no fewer, no duplicate',
    (c) => { const names = Object.values(c.MCP.tools); return { tool: c.MCP.tools, list: sorted(names), names: sorted(names), distinct: new Set(names).size === names.length } },
    (p) => ({ tool: { ...p.TOOL }, list: sorted(p.TOOLS.map((t) => t.name)), names: sorted(p.TOOL_NAMES), distinct: true })],
  ['K3a-MCP', 'eventTypes', 'eventTypes have the same keys and values as K1 EVENT_TYPE; contributedTypePrefix equals CONTRIBUTED_TYPE_PREFIX',
    (c) => [c.MCP.eventTypes, c.MCP.contributedTypePrefix], (p) => [{ ...p.EVENT_TYPE }, p.CONTRIBUTED_TYPE_PREFIX]],
  ['K3a-MCP', 'refusal', 'refusal holds exactly the twelve relayed codes, each equal to REFUSAL (idInvalid: ID_REFUSAL)',
    (c) => c.MCP.refusal, (p) => Object.fromEntries(Object.entries(MCP_SHAPE.refusal).map(([k, [from, key]]) => [k, p[from][key]]))],
  ['K3a-MCP', 'oauth', `oauth.grant equals GRANT, .clientAuth {basic, none} CLIENT_AUTH, .responseType RESPONSE_TYPE.code, .pkceMethod PKCE.method, .error {invalidClient, invalidGrant, accessDenied} OAUTH_ERROR; .agentIdParameter is design §1.0c's ${NEUTRAL.agentIdParameter} and the connector's published AUTHORIZE_EXTENSION.agentIdParam`,
    (c) => { const o = c.MCP.oauth; return { grant: o.grant, clientAuth: o.clientAuth, responseType: o.responseType, pkceMethod: o.pkceMethod, error: o.error, agentId: [o.agentIdParameter, o.agentIdParameter] } },
    (p) => ({ grant: { ...p.GRANT }, clientAuth: pick(p.CLIENT_AUTH, MCP_SHAPE.clientAuth), responseType: p.RESPONSE_TYPE.code, pkceMethod: p.PKCE.method, error: pick(p.OAUTH_ERROR, MCP_SHAPE.oauthError), agentId: [NEUTRAL.agentIdParameter, p.AUTHORIZE_EXTENSION?.agentIdParam] })],
  ['K3a-MCP', 'name', 'name minChars, maxChars, space, normalForm and namelessPrefix equal NAME_RULES', (c) => pick(c.MCP.name, MCP_SHAPE.name), (p) => pick(p.NAME_RULES, MCP_SHAPE.name)],
  ['K3a-MCP', 'namespace', 'namespace separator, reserved (as a set), publicMaxChars, aliases and externalName equal NAMESPACE / NAME_GRAMMAR / EXTERNAL_NAME',
    (c) => { const ns = c.MCP.namespace; return { separator: ns.separator, reserved: sorted(ns.reserved), publicMaxChars: ns.publicMaxChars, aliases: ns.aliases, externalName: ns.externalName } },
    (p) => ({ separator: p.NAMESPACE.separator, reserved: sorted(p.NAMESPACE.reserved), publicMaxChars: p.NAME_GRAMMAR.publicMaxChars, aliases: { ...p.NAMESPACE.aliases }, externalName: { ...p.EXTERNAL_NAME } })],
  ['K3a-LINK', 'LINK', 'LINK.state, .code, .disconnected, .hosts (loopback names as a set, both schemes) and .httpStatus {unauthorized, forbidden, notFound} equal TARGET_STATE, TARGET_CODE, LINK_REFUSAL.disconnected, HOSTS and HTTP_STATUS',
    (c) => { const h = c.LINK.hosts; return { state: c.LINK.state, code: c.LINK.code, disconnected: c.LINK.disconnected, hosts: [sorted(h.loopbackNames), h.loopbackScheme, h.remoteScheme], httpStatus: c.LINK.httpStatus } },
    (p) => ({ state: { ...p.TARGET_STATE }, code: { ...p.TARGET_CODE }, disconnected: p.LINK_REFUSAL.disconnected, hosts: [sorted(p.HOSTS.loopbackNames), p.HOSTS.loopbackScheme, p.HOSTS.remoteScheme], httpStatus: pick(p.HTTP_STATUS, MCP_SHAPE.linkHttpStatus) })],
  ['K3a-HOST', 'names', 'HOSTED_IMPORT publishes the token reference, hosted child settings, parent binding record and saved grant',
    (c) => c.HOSTED_IMPORT, () => pick(HOSTED, HOSTED_IMPORT_KEYS)],
  ['K3a-CONNECT', 'states, setting, callback', 'CONNECT.state is needs-configuration, needs-authorization, authorizing, authorized, failed; the required setting is connect.clientMetadataUrl (R12 = B); the loopback callback path is /callback',
    (c) => [c.CONNECT.state, c.CONNECT.setting, c.CONNECT.callback.loopbackPath], () => [CONNECT_EXPECTED.states, CONNECT_EXPECTED.setting, CONNECT_EXPECTED.loopbackPath]],
])

/** Core's copied grammars against the connector's (BVA): [row, title, (c, pub) => [[copy, flags, published, samples], …]]. */
const GRAMMARS = Object.freeze([
  ['id', 'id.pattern equals ID_GRAMMAR.pattern (source, no flags) and gives its verdicts at lengths 0, 1, 64, 65',
    (c, p) => [[c.MCP.id.pattern, TYPE_TEXT.noFlags, p.ID_GRAMMAR.pattern, GRAMMAR_SAMPLES.id]]],
  ['name', 'name.whitespaceRun and name.control with patternFlags equal NAME_RULES.whitespaceRun / .control (source, flags, verdicts; Cc, Cf and a letter)',
    (c, p) => [[c.MCP.name.whitespaceRun, c.MCP.name.patternFlags, p.NAME_RULES.whitespaceRun, GRAMMAR_SAMPLES.whitespaceRun], [c.MCP.name.control, c.MCP.name.patternFlags, p.NAME_RULES.control, GRAMMAR_SAMPLES.control]]],
  ['namespace', 'namespace.outside and .identifying equal NAMESPACE.outside / .identifying (source, no flags, verdicts)',
    (c, p) => [[c.MCP.namespace.outside, TYPE_TEXT.noFlags, p.NAMESPACE.outside, GRAMMAR_SAMPLES.outside], [c.MCP.namespace.identifying, TYPE_TEXT.noFlags, p.NAMESPACE.identifying, GRAMMAR_SAMPLES.outside]]],
  ['namespace', 'namespace.localName equals NAME_GRAMMAR.local (source, no flags) at lengths 1, 48, 49 and the dot rules',
    (c, p) => [[c.MCP.namespace.localName, TYPE_TEXT.noFlags, p.NAME_GRAMMAR.local, GRAMMAR_SAMPLES.localName]]],
])

/** A regular expression of the connector agrees with core's copy (source and flags) and with its verdicts. */
function assertSameGrammar([copy, flags, published, samples]) {
  assert.equal(copy, published.source, 'pattern source')
  assert.equal(flags, published.flags, 'pattern flags')
  const mine = new RegExp(copy, flags)
  assert.deepEqual(samples.map(([label, s]) => [label, mine.test(s)]), samples.map(([label, s]) => [label, published.test(s)]), 'verdicts')
}

/** The members of whatever `fishballInstance.ui` is typed as. */
const ui = () => membersOf(core(), member(serviceMembers(core(), UI.instance), UI.member, { method: false }).type)

export function registerK3aCases() {
  caseTest('K3a-ARCH', 1, 'core contracts (every .d.ts and constants.js) import or reference no DSH-side package, by name or by relative path', () => {
    assert.deepEqual(dshSideReferences(), [])
  })
  for (const name of EXPORTS) {
    caseTest('K3a-MCP', 'frozen', `${name} is exported and deeply frozen, with no function anywhere`, async () => {
      const c = await coreConstants()
      assert.ok(Object.hasOwn(c, name), `constants.js does not export ${name}; it exports ${Object.keys(c).join(', ')}`)
      assert.deepEqual(unfrozen(c[name], name), [])
    })
  }
  for (const [id, row, title, mine, expected] of MIRRORS) {
    caseTest(id, row, title, async () => {
      const { c, pub } = await both()
      assert.deepEqual(mine(c), expected(pub))
    })
  }
  for (const [row, title, grammars] of GRAMMARS) {
    caseTest('K3a-MCP', row, title, async () => {
      const { c, pub } = await both()
      for (const grammar of grammars(c, pub)) assertSameGrammar(grammar)
    })
  }

  // ================================================================ K3a-DECL: declared literal unions equal the constants
  for (const [type, read] of [
    [TYPES.linkCode, (c) => c.LINK.code],
    [TYPES.connectState, (c) => c.CONNECT.state],
    [TYPES.connectConfigurationCode, (c) => c.CONNECT.configuration],
  ]) {
    caseTest('K3a-DECL', type, `the declared ${type} union equals the constants object's values`, async () => {
      needDeclarations(core())
      sameSet(literalUnion(core(), type), Object.values(read(await coreConstants())), type)
    })
  }
  caseTest('K3a-DECL', TYPES.hostedImportNames, `${TYPES.hostedImportNames} is typed with HOSTED_IMPORT's literal values`, async () => {
    const c = core()
    needDeclarations(c)
    const { HOSTED_IMPORT } = await coreConstants()
    const names = c.m.members(TYPES.hostedImportNames)
    const setting = c.m.members(member(names, F.targetSetting, { method: false }).type)
    const record = c.m.members(member(names, F.savedRecord, { method: false }).type)
    assert.deepEqual({
      [F.credentialRef]: literalMember(c, names, F.credentialRef),
      [F.targetSetting]: {
        [F.row]: literalMember(c, setting, F.row),
        [F.field]: literalMember(c, setting, F.field),
        [F.hostedEntry]: literalMember(c, setting, F.hostedEntry),
      },
      [F.bindingRecord]: literalMember(c, names, F.bindingRecord),
      [F.savedRecord]: { [F.key]: literalMember(c, record, F.key), [F.kind]: literalMember(c, record, F.kind) },
    }, HOSTED_IMPORT)
  })

  // ================================================================ R-HOST-05 (Q-G6 = A): hosted import names against DSH's credentials grammar
  sdkCase('K3a-HOST', 'record key', 'the saved record key round-trips through parseCredentialKey; its scope segment is fishball-core', async (lib) => {
    const { HOSTED_IMPORT } = await coreConstants()
    const key = lib.parseCredentialKey(HOSTED_IMPORT.savedRecord.key)
    assert.equal(String(key), HOSTED_IMPORT.savedRecord.key, 'round trip')
    assert.equal(lib.credentialKeyScope(key), HOSTED.recordScope, 'scope')
    assert.equal(String(lib.credentialKey(lib.credentialKeyScope(key), lib.credentialKeyId(key))), HOSTED_IMPORT.savedRecord.key, 'rebuilt from its segments')
  })
  sdkCase('K3a-HOST', 'grant scope', 'CONNECT.grantRecordScope is fishball-core and a valid SDK key segment', async (lib) => {
    const { CONNECT } = await coreConstants()
    assert.equal(CONNECT.grantRecordScope, HOSTED.recordScope)
    assert.equal(lib.isCredentialKeySegment(CONNECT.grantRecordScope), true)
  })
  caseTest('K3a-HOST', 'setting row', 'the target setting row is not one of core\'s guarded rows (cordis.patch.yml bare rows)', async () => {
    const { HOSTED_IMPORT } = await coreConstants()
    const patch = guardedRows()
    assert.ok(patch.length > 0, 'no bare guard row read from cordis.patch.yml')
    assert.deepEqual(patch.filter((row) => row === HOSTED_IMPORT.targetSetting.row), [])
  })

  // ================================================================ §6.3a Connect
  caseTest('K3a-CONNECT', 'configuration', 'needs-configuration codes: one per failing rule (missing, not https, root path), not-a-connector, insecure web callback; distinct, kebab-case', async () => {
    const { configuration } = (await coreConstants()).CONNECT
    sameSet(Object.keys(configuration), CONNECT_EXPECTED.configurationKeys, 'configuration keys')
    const values = Object.values(configuration)
    assert.equal(new Set(values).size, values.length, 'two rules share a code')
    assert.deepEqual(values.filter((v) => !CONNECT_EXPECTED.codeShape.test(v)), [], 'codes not kebab-case')
  })
  caseTest('K3a-CONNECT', 'callback', 'the web callback is a path: starts with "/", not "//", no scheme or host', async () => {
    const { webPath } = (await coreConstants()).CONNECT.callback
    assert.equal(typeof webPath, typeof CONNECT_EXPECTED.pathStart)
    assert.ok(webPath.startsWith(CONNECT_EXPECTED.pathStart) && !webPath.startsWith(CONNECT_EXPECTED.protocolRelative), 'webPath ' + JSON.stringify(webPath))
    assert.equal(pathOf(SAMPLE.origin + webPath), webPath, 'not a plain path')
  })
  caseTest('K3a-CONNECT', 'begin', `${TYPES.connectBegin} has exactly the three outcomes`, () => {
    const c = core()
    needDeclarations(c)
    const outcomes = c.m.leaves(TYPES.connectBegin).map((l) => literalMember(c, c.m.members(l.other ?? ''), CONNECT_EXPECTED.outcomeField))
    sameSet(outcomes, CONNECT_EXPECTED.outcomes, 'outcomes')
  })
  caseTest('K3a-CONNECT', 'client', `${TYPES.oauthClient} has authProvider and status(), onChange(fn), begin(), cancel(), forget(); begin is asynchronous`, () => {
    const c = core()
    needDeclarations(c)
    const members = c.m.members(TYPES.oauthClient)
    member(members, OAUTH_CLIENT.provider, { method: false })
    for (const [name, arity] of Object.entries(OAUTH_CLIENT.methods)) assertParams(member(members, name), arity)
    for (const name of OAUTH_CLIENT.asynchronous) assert.match(members.get(name).returns, TYPE_TEXT.promise, name + ' returns ' + members.get(name).returns)
    assert.ok(functionType(c, members.get(UI.onChange).returns), 'onChange returns no dispose function')
  })
  caseTest('K3a-CONNECT', 'ui part', `${TYPES.fishballConnect} is status, onChange, begin, cancel of the client: no forget, no authProvider`, () => {
    const c = core()
    needDeclarations(c)
    sameSet([...membersOf(c, TYPES.fishballConnect).keys()], UI.fishballConnect, TYPES.fishballConnect)
  })

  // ================================================================ R-FB-14, Q-G1, Q-G2 = A: the fishball-ui seam
  // F-UI moved UI_SEAM unchanged from core's constants into fishball-shared/ui-seam (core's own
  // contract comment said so); the values and the member they name are unchanged.
  caseTest('K3a-UI', 'names', 'UI_SEAM (fishball-shared/ui-seam) is {member: ui, coreMissing: fishball-core-missing}, deeply frozen', async () => {
    const { UI_SEAM } = await uiSeam()
    assert.deepEqual(UI_SEAM, { member: UI.member, coreMissing: UI.coreMissing })
    assert.deepEqual(unfrozen(UI_SEAM, MOVED_EXPORT), [])
  })
  caseTest('K3a-UI', 'member', `fishballInstance has a non-method member named UI_SEAM.member typed ${TYPES.fishballUi}`, async () => {
    const found = member(serviceMembers(core(), UI.instance), (await uiSeam()).UI_SEAM.member, { method: false })
    assert.equal(found.type.trim(), TYPES.fishballUi)
  })
  caseTest('K3a-UI', 'managerSessionId', 'managerSessionId() takes nothing', () => {
    for (const [name, arity] of Object.entries(UI.top)) assertParams(member(ui(), name), arity)
  })
  for (const [group, methods] of Object.entries(UI.groups)) {
    caseTest('K3a-UI', group, `ui.${group} has exactly ${Object.keys(methods).join(', ')} with the relayed arities; its onChange takes one listener (a function) and returns a disposer`, () => {
      const c = core()
      const members = membersOf(c, member(ui(), group, { method: false }).type)
      sameSet([...members.keys()], Object.keys(methods), 'ui.' + group)
      for (const [name, arity] of Object.entries(methods)) assertParams(member(members, name), arity)
      const onChange = member(members, UI.onChange)
      const [listener] = onChange.params
      assert.ok(functionType(c, listener.type), 'the listener is typed ' + listener.type)
      assert.ok(functionType(c, onChange.returns), 'returns ' + onChange.returns + ', not a dispose function')
    })
  }
  // MULTI-0 re-baseline: the scalar link / connect / pairing rows became the `targets` rows above.
  caseTest('K3a-UI', 'withdrawn', `FishballUi has no ${UI.withdrawn.join(', ')} member any more (MULTI-0: one ${UI.targetsGroup} list)`, () => {
    assert.deepEqual(UI.withdrawn.filter((n) => ui().has(n)), [])
  })
  caseTest('K3a-UI', 'no secret', 'no member, parameter or field reachable from fishballInstance.ui is named like a token or secret', () => {
    assert.deepEqual(secretHits(reachableNames(core(), TYPES.fishballUi)).map((n) => n.where), [])
  })
}
