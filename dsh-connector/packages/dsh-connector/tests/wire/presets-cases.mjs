/**
 * SESSION-PRESETS system rows on a real DSH (worker.mjs + presets-extension.mjs), written from the
 * requirement (the user, 2026-11-30), not from src:
 * - presets_list answers one entry per preset of DSH's agentPresets.list(), in that order: {id, name?,
 *   description?, default: id === defaultId, usable: no broken diagnostic, plugins: the moduleName of
 *   every composition row whose enabled is not false, in row order, once each}; a diagnostic is never
 *   passed on;
 * - session_start's preset: a usable id → the session runs that preset (DSH's own record); omitted →
 *   DSH's default; an unknown or broken id → invalid-arguments "Invalid arguments: preset: expected one
 *   of [<usable ids>]" before anything is created (no session, the attachment's hostRef still usable);
 *   check order: message size, model/effort, preset, attachments, create;
 * - preset × model: an explicit model is applied exactly as without a preset;
 * - dshConnectorSessions.start takes args.preset with the same semantics and refusal.
 *
 * Oracles: DSH's own registry and session record, read by the extension. Techniques: Use Case,
 * Equivalence Partitioning (preset absent / default / non-default / unknown / broken), Decision Table
 * (preset × model; which check refuses first), State (a refusal creates nothing).
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { BUDGET, ENV, FIXTURE, K1, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { call, okCall, paired, refusedCall } from 'dsh-connector-test-helpers/connector-world/steps'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { FAKE } from 'dsh-connector-test-helpers/legacy'
import { PRESETS_SYS as S } from './presets-constants.mjs'

const { TOOL, REFUSAL } = K1
let counter = 0
const fresh = (base) => `${base}-${process.pid}-${++counter}`
const row = (sdk, part, title, fn) => test(caseName(sdk, S.id, part, title), { timeout: BUDGET.testMs }, fn)
const world = (sdk) => scenario(sdk, S.scenario, { env: { [ENV.extension]: S.extension } })
const startArgs = (folder, extra = {}) => ({ folder, title: S.title, message: S.message, attachments: [], ...extra })

/** presets_list's expected answer, derived from DSH's live roster by the requirement's mapping. */
function expectedPresets({ list, defaultId, inventory }) {
  return list.map((p) => {
    const rows = inventory.find((c) => c.id === p.id)?.rows ?? []
    return {
      id: p.id,
      ...(p.name === undefined ? {} : { name: p.name }),
      ...(p.description === undefined ? {} : { description: p.description }),
      default: p.id === defaultId,
      usable: p.broken === undefined,
      plugins: [...new Set(rows.filter((r) => r.enabled !== false).map((r) => r.moduleName))],
    }
  })
}
const usableIds = (roster) => roster.list.filter((p) => p.broken === undefined).map((p) => p.id)

/** The world, P paired, DSH's roster, and the fixture presets checked as declared (a harness guard). */
async function setup(t, sdk) {
  const w = await world(sdk)
  const p = await paired(t, w)
  const roster = await w.call('presetRoster')
  const byId = new Map(roster.list.map((x) => [x.id, x]))
  for (const id of Object.values(S.preset)) assert.ok(byId.has(id), 'harness: fixture preset ' + id + ' is not in DSH\'s roster')
  assert.equal(byId.get(S.preset.broken).broken !== undefined, true, 'harness: DSH does not report the broken fixture preset as broken')
  assert.equal(byId.get(S.preset.named).broken, undefined, 'harness: the named fixture preset is broken: ' + byId.get(S.preset.named).broken)
  return { w, p, roster }
}
const folder = (w) => w.call('folder', { name: fresh(S.folder) })
/** A one-chunk PNG attachment_put; answers its hostRef. */
async function hostRef(client) {
  const bytes = Buffer.from(FIXTURE.png, 'base64')
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  return (await okCall(client, TOOL.attachmentPut, { transferId: fresh('xfer'), total: bytes.length, sha256, mediaType: FIXTURE.pngType, chunks: [FIXTURE.png] })).hostRef
}
/** A refusal that leaves DSH unchanged: no new stored session, no new model request. */
async function refusedNothingCreated(w, client, args, code, message) {
  const before = await w.call('placementState')
  const r = await refusedCall(client, TOOL.sessionStart, args, code)
  if (message !== undefined) assert.equal(r.message, message)
  assert.deepEqual(await w.call('placementState'), before, 'a refused start created a session or sent a turn')
  return r
}

export function registerPresetsWireCases(sdk) {
  row(sdk, 'presets_list (UC/BVA)', 'lists DSH\'s live roster by the requirement\'s mapping: named with name and description, bare without, broken usable false with no diagnostic; a disabled row is not a plugin; exactly one default', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    const s = await okCall(p.client, TOOL.presetsList, {})
    assert.deepEqual(s, { ok: true, presets: expectedPresets(roster) })
    const byId = new Map(s.presets.map((x) => [x.id, x]))
    assert.deepEqual(byId.get(S.preset.named), { id: S.preset.named, name: S.named.name, description: S.named.description, default: false, usable: true, plugins: [S.dsh.timePackage] })
    assert.deepEqual(byId.get(S.preset.bare), { id: S.preset.bare, default: false, usable: true, plugins: [S.dsh.timePackage] })
    assert.equal(byId.get(S.preset.broken).usable, false)
    assert.equal(s.presets.filter((x) => x.default).length, 1, 'not exactly one default')
    assert.equal(s.presets.find((x) => x.default).id, roster.defaultId)
    for (const b of roster.list.filter((x) => x.broken !== undefined)) assert.ok(!JSON.stringify(s).includes(b.broken), 'a broken diagnostic was passed on')
  })

  row(sdk, 'session_start preset (EP)', 'a usable non-default id and the default id each start a session DSH records on that preset; omitted → DSH\'s default; the first message runs a turn', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    for (const [label, preset, expected] of [['non-default', S.preset.named, S.preset.named], ['default id', roster.defaultId, roster.defaultId], ['omitted', undefined, roster.defaultId]]) {
      const s = await okCall(p.client, TOOL.sessionStart, startArgs(await folder(w), preset === undefined ? {} : { preset }))
      await w.call('waitIdle', { sessionId: s.sessionId })
      const recorded = await w.call('sessionPreset', { sessionId: s.sessionId })
      assert.equal(recorded ?? roster.defaultId, expected, label)
      assert.ok((await w.call('requests', { sessionId: s.sessionId })).length > 0, label + ': the first message started no turn')
    }
  })

  row(sdk, 'session_start refusal (EP/ST)', 'an unknown id and a broken id → invalid-arguments "Invalid arguments: preset: expected one of [<usable ids in roster order>]"; an empty preset names the field; nothing is created and the attachment\'s hostRef stays usable', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    const message = S.refusal(usableIds(roster))
    const f = await folder(w)
    const ref = await hostRef(p.client)
    for (const preset of [S.unknown, S.preset.broken]) await refusedNothingCreated(w, p.client, startArgs(f, { preset, attachments: [ref] }), REFUSAL.invalidArguments, message)
    const empty = await refusedNothingCreated(w, p.client, startArgs(f, { preset: '', attachments: [ref] }), REFUSAL.invalidArguments)
    assert.ok(empty.message?.includes('preset: expected a non-empty string'), JSON.stringify(empty))
    // The hostRef was not consumed by the refused starts: a valid start still takes it.
    const s = await okCall(p.client, TOOL.sessionStart, startArgs(f, { preset: S.preset.bare, attachments: [ref] }))
    await w.call('waitIdle', { sessionId: s.sessionId })
  })

  // DT: which check refuses first (message size → model/effort → preset → attachments → create).
  row(sdk, 'check order (DT)', 'an oversized message with an unknown preset → limit-exceeded; an unknown model with an unknown preset → invalid-decision; a known model with an unknown preset → the preset refusal; an unknown preset with a used-up hostRef → the preset refusal; a usable preset with that hostRef → expired; nothing created by any', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    const message = S.refusal(usableIds(roster))
    const f = await folder(w)
    // The live bound: the owner's setting, else its default (an unset field reads as the default).
    const maxBytes = (await w.settings())?.value?.[SURFACE.settings.maxMessageBytes] ?? SURFACE.settings.limits.maxMessageBytes
    await refusedNothingCreated(w, p.client, startArgs(f, { preset: S.unknown, message: 'x'.repeat(maxBytes + 1) }), REFUSAL.limitExceeded)
    await refusedNothingCreated(w, p.client, startArgs(f, { preset: S.unknown, model: S.unknownModel }), REFUSAL.invalidDecision)
    await refusedNothingCreated(w, p.client, startArgs(f, { preset: S.unknown, model: S.model }), REFUSAL.invalidArguments, message)
    const used = await hostRef(p.client)
    const first = await okCall(p.client, TOOL.sessionStart, startArgs(await folder(w), { attachments: [used] }))
    await w.call('waitIdle', { sessionId: first.sessionId })
    await refusedNothingCreated(w, p.client, startArgs(f, { preset: S.unknown, attachments: [used] }), REFUSAL.invalidArguments, message)
    await refusedNothingCreated(w, p.client, startArgs(f, { preset: S.preset.named, attachments: [used] }), REFUSAL.expired)
  })

  // DT preset × model: the explicit model is applied exactly as without a preset.
  row(sdk, 'preset × model (DT)', 'preset only → DSH\'s default model; model only → that model; preset and model → that preset and that model', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    for (const [label, extra, preset, model] of [
      ['preset only', { preset: S.preset.named }, S.preset.named, FAKE.model],
      ['model only', { model: S.model }, roster.defaultId, S.modelId],
      ['preset and model', { preset: S.preset.named, model: S.model }, S.preset.named, S.modelId],
    ]) {
      const s = await okCall(p.client, TOOL.sessionStart, startArgs(await folder(w), extra))
      await w.call('waitIdle', { sessionId: s.sessionId })
      assert.equal((await w.call('sessionPreset', { sessionId: s.sessionId })) ?? roster.defaultId, preset, label + ': preset')
      const requests = await w.call('requests', { sessionId: s.sessionId })
      assert.ok(requests.length > 0, label + ': no turn')
      assert.deepEqual([...new Set(requests.map((r) => r.model))], [model], label + ': model')
    }
  })

  row(sdk, 'dshConnectorSessions.start (EP)', 'start({principalKey, args: {preset}}) with a usable id → ok, the session is on that preset and managed by the principal; an unknown id → {ok: false, code: invalid-arguments, message: the preset refusal}, nothing created', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    const ok = await w.call('presetServiceStart', { principalKey: p.principalKey, args: startArgs(await folder(w), { preset: S.preset.named }) })
    assert.equal(ok.value?.ok, true, JSON.stringify(ok))
    await w.call('waitIdle', { sessionId: ok.value.sessionId })
    assert.equal(await w.call('sessionPreset', { sessionId: ok.value.sessionId }), S.preset.named)
    const listed = (await okCall(p.client, TOOL.sessionsList, { limit: S.listLimit })).sessions.map((x) => x.sessionId)
    assert.ok(listed.includes(ok.value.sessionId), 'the principal does not manage the started session')
    const before = await w.call('placementState')
    const refused = await w.call('presetServiceStart', { principalKey: p.principalKey, args: startArgs(await folder(w), { preset: S.unknown }) })
    assert.deepEqual(refused.value, { ok: false, code: REFUSAL.invalidArguments, message: S.refusal(usableIds(roster)) })
    assert.deepEqual(await w.call('placementState'), before)
  })

  row(sdk, 'presets_list → session_start (UC)', 'every usable id presets_list lists starts a session; every unusable one is refused with the preset refusal', async (t) => {
    const { w, p, roster } = await setup(t, sdk)
    const listed = (await okCall(p.client, TOOL.presetsList, {})).presets
    for (const x of listed.filter((y) => Object.values(S.preset).includes(y.id) || y.default)) {
      if (x.usable) {
        const s = await okCall(p.client, TOOL.sessionStart, startArgs(await folder(w), { preset: x.id }))
        await w.call('waitIdle', { sessionId: s.sessionId })
      } else {
        const r = await call(p.client, TOOL.sessionStart, startArgs(await folder(w), { preset: x.id }))
        assert.deepEqual([r.ok, r.code, r.message], [false, REFUSAL.invalidArguments, S.refusal(usableIds(roster))], x.id)
      }
    }
  })
}
