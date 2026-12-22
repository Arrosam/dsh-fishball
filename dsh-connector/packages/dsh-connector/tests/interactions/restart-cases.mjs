/**
 * Connector restarts and settings (USE-CASES.md IX-UC-01…05 post-conditions) on a real DSH that is
 * stopped and started again on the same home. Gap-check (B) rows: DUR-06, RST-01…06, END-08; and the
 * settings the user changed (decision list items 8, 9; q5). Its own scenario per SDK: a restart must
 * not disturb the other files' worlds. Techniques: EP, ST.
 */
import assert from 'node:assert/strict'
import { DECISION_TEXT, EVENT_TYPE, FIXTURE, IX, REFUSAL, RELAYED, SURFACE, TOOL, WORLD } from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { PHONE_SETTINGS } from '../phone/constants.mjs'
import {
  A, answer, asked, assertCovered, decided, managed, ofType, okCall, pending, prefixGrant, principal, qAnswer, questioned, quiet, reconnect, tok, turn,
  world,
} from 'dsh-connector-test-helpers/connector-world/interactions'

const SET = RELAYED.setting
const REQUESTS = SURFACE.settings.requests
// NO-DIRECT-TO-USER part 2 and H1 / H2 (the user, 2026-11-30, final): every `requests` switch is removed, so the
// section is gone (IX-SET-02 checks each one's absence).
const REMOVED_REQUESTS = Object.freeze([SURFACE.settings.removedAutoEscalatePermissions, SURFACE.settings.removedAllowHighRisk, SURFACE.settings.removedAutoRejectIncompleteArguments])
const restartWorld = (sdk) => world(sdk, WORLD.scenario.restart)
/** The settings value DSH describes for the connector row. */
const value = async (w) => (await w.settings())?.value ?? {}

export function registerRestartCases(sdk) {
  // One flow per SDK: a managed session with a grant and an open question, then a restart.
  row(sdk, 'DUR-06 / RST-01…06 / END-08', 'ST (Managed, a grant with uses, a question open → connector restart)', 'after the restart: the session still has message_agent and its request is offered; the old question id is expired and nothing is re-offered; the grant keeps its uses and still covers', async (t) => {
    const w = await restartWorld(sdk)
    const p = await principal(t, w)
    const sid = await managed(w, p)
    const base = tok('rst')
    const r = await asked(w, p, sid, { tool: 'bash', text: base + ' a' })
    const granted = await answer(p, r, A.grant(prefixGrant(base, FIXTURE.yearMs)))
    assert.equal(granted.ok, true, JSON.stringify(granted))
    await decided(w, base + ' a', sid)
    await assertCovered(w, p, sid, 'bash', base + ' b')
    const qsid = await managed(w, p, IX.preset.ask)
    const q = await questioned(w, p, qsid)

    await w.restart()
    const again = await reconnect(t, w, p)
    await w.call('resume', { sessionId: sid })
    // The grant: still listed with its uses, still covers.
    const g = (await okCall(again.client, TOOL.grantsList, {})).grants.find((x) => x.grantId === granted.grantId)
    assert.ok(g, 'the grant was lost in the restart')
    assert.equal(g.uses, 1)
    await assertCovered(w, again, sid, 'bash', base + ' c')
    // The managed tools and offers.
    await turn(w, sid, [[{ text: tok('after') }]])
    const tools = (await w.call('requestTools', { sessionId: sid })).at(-1).map((x) => x.name)
    assert.ok(tools.includes(RELAYED.messageTool), 'no message_agent after the restart')
    const r2 = await asked(w, again, sid)
    assert.equal(r2.event.type, EVENT_TYPE.permission)
    // The question: its old id is expired, and it is not offered again.
    const late = await qAnswer(again, q, { answers: FIXTURE.answer.blue })
    assert.deepEqual([late.ok, late.code], [false, REFUSAL.expired])
    await quiet()
    const reoffered = ofType(await pending(again.client), EVENT_TYPE.question).filter((e) => e.payload.approvalId === q.d.approvalId && e.eventId !== q.event.eventId)
    assert.deepEqual(reoffered, [], 'the question was offered again after the restart')
  })

  // ------------------------------------------------------------------------- settings (the user's decisions)
  // disabledOverrides went with the v1 tool overrides (docs/design/override-name-shadowing ARCH §6.2).
  // Amended by M3 (docs/design/connector-mcp-qr §3.3): the optional phone section, every field unset by default
  // (token-first item 5: cloudflared alone).
  row(sdk, 'IX-SET-01', 'EP (settings schema and defaults)', `the settings hold exactly tokens, approval, ${PHONE_SETTINGS.section}, ${Object.keys(RELAYED.kept).join(', ')} (no ${SURFACE.settings.removedDisabledOverrides}); limits retain their defaults, ${PHONE_SETTINGS.fields.join(' / ')} unset; no ${REQUESTS} section`, async () => {
    const w = await world(sdk)
    const { value: v } = await w.settings()
    // approvalPendingPerClient (security review 2026-12-08 F1) joins the kept limits, default 16.
    const kept = { ...RELAYED.kept, approvalPendingPerClient: 16 }
    assert.deepEqual(Object.keys(v).sort(), [SET.tokens, SET.approval, PHONE_SETTINGS.section, ...Object.keys(kept)].sort())
    for (const [k, d] of Object.entries(kept)) assert.equal(v[k], d, k)
    for (const field of PHONE_SETTINGS.fields) assert.equal(v[PHONE_SETTINGS.section]?.[field], undefined, PHONE_SETTINGS.section + '.' + field)
  })
  row(sdk, 'IX-SET-02', 'EP (removed fields)', `none of ${RELAYED.removed.join(', ')} is a setting; no routing.agentToken (${DECISION_TEXT.q5}); no requests.${REMOVED_REQUESTS.join(' / ')} in the value or the schema (NO-DIRECT-TO-USER part 2, H1, H2)`, async () => {
    const w = await world(sdk)
    const v = await value(w)
    for (const k of RELAYED.removed) assert.equal(Object.hasOwn(v, k), false, k + ' is still a setting')
    assert.equal(Object.hasOwn(v, SURFACE.settings.routing), false, 'routing is still a setting')
    const { schema } = await w.settings()
    const group = schema.refs[schema.refs[schema.uid].dict[REQUESTS]]
    for (const field of REMOVED_REQUESTS) {
      assert.equal(Object.hasOwn(v[REQUESTS] ?? {}, field), false, 'requests.' + field + ' is still in the value')
      assert.equal(Object.hasOwn(group?.dict ?? {}, field), false, 'requests.' + field + ' is still a setting')
    }
  })
  row(sdk, 'IX-SET-03', 'ST (approval.dshName unset → set → cleared, live)', 'dshName is optional (unset = undefined by default), accepts a string and is cleared again, with no remount', async () => {
    const w = await world(sdk)
    assert.equal((await value(w))[SET.approval]?.[SET.dshName], undefined, 'dshName has a default')
    const fiber = (await w.call('row')).fiber
    const port = (await value(w))[SET.approval][SURFACE.settings.port]
    assert.equal((await w.call('settingsUpdate', { patch: { [SET.approval]: { [SURFACE.settings.port]: port, [SET.dshName]: FIXTURE.name.a } } })).ok, true)
    assert.equal((await value(w))[SET.approval][SET.dshName], FIXTURE.name.a)
    assert.equal((await w.call('settingsMutate', { ops: [{ op: 'unset', path: [SET.approval, SET.dshName] }] })).ok, true)
    assert.equal((await value(w))[SET.approval][SET.dshName], undefined)
    assert.equal((await w.call('row')).fiber, fiber, 'a dshName edit remounted the row')
  })
  // MULTI-2 user naming decision (2026-11-18): approval reuses the bare resolved base;
  // only MCP discovery/resource identity appends -DSH. URL/origin is no longer a fallback.
  // `overrides`, the override table's owner view, went with the tool overrides (the owner, 2026-12-22).
  // M3 (task brief D) added the state answer's phone block; token-first item 5 (R5.3) removed it; item 3 (R7) brings it back.
  row(sdk, 'IX-SET-05', 'EP (the state route)', 'GET state answers {ok, entries, approval, phone}: no designated field (q5), no overrides, the phone block (item 3)', async () => {
    const w = await world(sdk)
    const r = await w.owner('GET', SURFACE.route.state)
    assert.deepEqual(Object.keys(r.json).sort(), [...SURFACE.stateKeys, PHONE_SETTINGS.stateKey].sort())
    assert.deepEqual(Object.keys(r.json.approval).sort(), [...SURFACE.approvalKeys])
  })
  row(sdk, 'IX-SET-07', 'EP (no plugin extension services)', `${SURFACE.service.removedExtensions.join(' and ')} are gone (the owner, 2026-12-22); the contributed-tools service stays`, async () => {
    const w = await world(sdk)
    const got = await w.call('services', { names: [...SURFACE.service.removedExtensions, SURFACE.service.tools] })
    for (const name of SURFACE.service.removedExtensions) assert.equal(got[name].present, false, name)
    assert.equal(got[SURFACE.service.tools].present, true)
  })
  row(sdk, 'IX-SET-06', 'EP (no V2 service)', 'the dshConnector and fishballSessionState services are gone', async () => {
    const w = await world(sdk)
    const got = await w.call('services', { names: [SURFACE.service.v2, IX.v2.sessionState] })
    assert.equal(got[SURFACE.service.v2].present, false)
    assert.equal(got[IX.v2.sessionState].present, false)
  })
  row(sdk, 'IX-SET-07', 'EP (no V2 route)', 'no /api/fishball/* route answers the owner with JSON', async () => {
    const w = await world(sdk)
    for (const route of IX.v2.routes) {
      const r = await w.owner('GET', route)
      assert.ok(r.status >= IX.v2.badRequest || r.json === undefined, `${route} still answers: ${r.status} ${r.text.slice(0, 200)}`)
    }
  })
}
