/**
 * MAIN-ICON-OFFER rows: core offers main's self-drawn icon to every connected target through embed-UI's
 * contributed `embed-ui.identity.set({icon: {drawnIcon, iconColor, revision} | null})` (revision = iconRevision),
 * like the `set_access_url` offer (amenities/taskboard/docs/project-icon.md "Main identity to core and the
 * connector"; core contracts README "Main identity"):
 * - sent on link connect, on each tools list and when mainIcon changes;
 * - never called on a connector that does not list the tool;
 * - not sent again for a value the connector already accepted on the same connection; sent again after a
 *   reconnect; a refused value is not accepted, so the next occasion sends it again;
 * - withheld from the model's tool offer and from the operation-scoped bridge;
 * - set_access_url keeps its {url} argument (regression).
 *
 * Techniques: ST (connect → tools list → change → same → none → reconnect), EP (listed / not listed; accepted /
 * refused; model offer / bridge / core's own offer), DT (occasion × value changed? × accepted? → sent?).
 * System level: a real Fishball DSH with core and fake target DSHs (world.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { SEAM_TARGETS, toolNameOf } from '../support/targets-oracle.mjs'
import { FIXTURE, HARNESS, ICON, TOOL, clearAt, offered } from './constants.mjs'
import { iconWorld, quiet, target, untilCount } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.connectMs * 8 }
const show = (v) => JSON.stringify(v)
const sourceOf = ({ targetId, endpointEpoch, serverName, name }) => ({ targetId, endpointEpoch, serverName, name })

/** Waits until `t` has `count` identity.set calls and checks the last one's arguments exactly. */
async function sent(t, count, value, why) {
  const seen = await untilCount(t.identityArgs, count, why + ': identity.set calls')
  await quiet()
  const all = t.identityArgs()
  assert.equal(all.length, count, why + ': identity.set sent more than expected: ' + show(all))
  assert.deepEqual(all.at(-1), { [TOOL.identityArgument]: offered(value) }, why + ': the arguments')
  return seen
}
/** After a quiet interval, `t` still has exactly `count` identity.set calls. */
async function notSent(t, count, why) {
  await quiet()
  assert.equal(t.identityArgs().length, count, why + ': identity.set was sent: ' + show(t.identityArgs()))
}
/** The connector announces a changed tool list; waits until core has listed the tools again. */
async function relisted(t) {
  const before = t.lists()
  assert.ok(t.listChanged() > 0, 'no open listen stream to announce tools/list_changed on')
  assert.ok(await until(() => t.lists() > before, HARNESS.connectMs, HARNESS.pollMs), 'core did not list the tools again after tools/list_changed')
}
/** The link loses its connection (tokens and streams dropped) and connects again. */
async function reconnected(w, t, targetId) {
  const listsBefore = t.lists()
  t.fake.dropAccess()
  await w.until(targetId, (v) => v.state === SEAM_TARGETS.state.connected && t.lists() > listsBefore, 'connected again (a new tools list)')
}

export function registerOfferCases() {
  caseTest('MAIN-ICON-OFFER-ST-01', 'connect, tools list, change, reconnect', 'icon A set before connect → identity.set({icon: A as {drawnIcon, iconColor, revision}}) once on connect; a tools/list_changed re-list and an equal set send nothing more; B → sent once; null → {icon: null} once; a malformed value → nothing; A → sent; the link reconnects → A sent again; set_access_url still carries {url} (regression)', T, async () => {
    const w = await iconWorld({ quickAccessUrl: FIXTURE.quickAccessUrl })
    await w.set(ICON.a)
    const office = await target(FIXTURE.name.office)
    const view = await w.connect(office)
    await sent(office, 1, ICON.a, 'on connect')
    assert.ok(await until(() => office.accessArgs().length > 0, HARNESS.connectMs, HARNESS.pollMs), 'set_access_url was not sent')
    assert.deepEqual(office.accessArgs().at(-1), { [TOOL.accessArgument]: FIXTURE.quickAccessUrl }, 'set_access_url argument')
    await relisted(office)
    await notSent(office, 1, 'a tools list with the accepted value unchanged')
    await w.set(structuredClone(ICON.a))
    await notSent(office, 1, 'an equal value set again')
    await w.set(ICON.b)
    await sent(office, 2, ICON.b, 'changed to B')
    await w.set(null)
    await sent(office, 3, null, 'changed to none')
    await w.set({ ...ICON.a, iconRevision: 0 })
    await notSent(office, 3, 'a malformed value')
    await w.set(ICON.a)
    await sent(office, 4, ICON.a, 'changed to A')
    await reconnected(w, office, view.targetId)
    await sent(office, 5, ICON.a, 'after a reconnect')
    assert.deepEqual(office.accessArgs().at(-1), { [TOOL.accessArgument]: FIXTURE.quickAccessUrl }, 'set_access_url argument after the reconnect')
  })

  caseTest('MAIN-ICON-OFFER-ST-03', 'versioned clear', 'icon A on connect → set({drawnIcon: null, iconColor: blue, iconRevision: 5}) → identity.set({icon: {drawnIcon: null, iconColor: null, revision: 5}}) once; an equal clear sends nothing; B → sent; null → {icon: null}', T, async () => {
    const w = await iconWorld()
    await w.set(ICON.a)
    const office = await target(FIXTURE.name.office)
    await w.connect(office)
    await sent(office, 1, ICON.a, 'on connect')
    await w.set({ drawnIcon: null, iconColor: 'blue', iconRevision: 5 })
    await sent(office, 2, clearAt(5), 'the versioned clear')
    assert.deepEqual(office.identityArgs().at(-1), { [TOOL.identityArgument]: { drawnIcon: null, iconColor: null, revision: 5 } }, 'the clear offer, literally')
    await w.set({ iconRevision: 5 })
    await notSent(office, 2, 'an equal clear')
    await w.set({ ...ICON.b, iconRevision: 6 })
    await sent(office, 3, { ...ICON.b, iconRevision: 6 }, 'a drawing after the clear')
    await w.set(null)
    await sent(office, 4, null, 'none')
  })

  caseTest('MAIN-ICON-OFFER-ST-02', 'none on connect, then set', 'no icon ever set → identity.set({icon: null}) on connect (the current value, none); setting C then reaches every connected target (two targets) once each', T, async () => {
    const w = await iconWorld()
    const office = await target(FIXTURE.name.office)
    const lab = await target(FIXTURE.name.lab)
    await w.connect(office)
    await w.connect(lab)
    for (const t of [office, lab]) await sent(t, 1, null, 'on connect, no icon')
    await w.set(ICON.c)
    for (const t of [office, lab]) await sent(t, 2, ICON.c, 'changed to C')
  })

  caseTest('MAIN-ICON-OFFER-EP-01', 'tool not listed', 'a connector that does not list embed-ui.identity.set is never called: not on connect, a tools list, a change, or none; a second connector that lists it gets every change (control)', T, async () => {
    const w = await iconWorld()
    await w.set(ICON.a)
    const bare = await target(FIXTURE.name.office, { identity: false })
    const lab = await target(FIXTURE.name.lab)
    await w.connect(bare)
    await w.connect(lab)
    await sent(lab, 1, ICON.a, 'control: the listing target on connect')
    await relisted(bare)
    await w.set(ICON.b)
    await sent(lab, 2, ICON.b, 'control: the listing target on change')
    await w.set(null)
    await sent(lab, 3, null, 'control: the listing target on none')
    assert.deepEqual(bare.identityArgs(), [], 'the non-listing connector was called')
  })

  caseTest('MAIN-ICON-OFFER-DT-01', 'refused then re-listed', 'a connector that refuses identity.set has not accepted the value: the next tools list sends the same value again; once accepted, a further tools list sends nothing', T, async () => {
    const w = await iconWorld()
    await w.set(ICON.a)
    const office = await target(FIXTURE.name.office)
    office.refuse()
    await w.connect(office)
    await sent(office, 1, ICON.a, 'on connect (refused)')
    office.accept()
    await relisted(office)
    await sent(office, 2, ICON.a, 'the refused value on the next tools list')
    await relisted(office)
    await notSent(office, 2, 'a tools list after the value was accepted')
  })

  caseTest('MAIN-ICON-OFFER-EP-02', 'withheld from model and bridge', 'the manager model\'s tools never include the target\'s identity.set (embed-UI\'s notify, listed beside it, is offered: control); the operation-scoped bridge naming it reports supports false and its call never reaches the connector', T, async () => {
    const w = await iconWorld()
    await w.set(ICON.a)
    const office = await target(FIXTURE.name.office)
    const view = await w.connect(office)
    await sent(office, 1, ICON.a, 'core\'s own offer')
    const names = (await w.tools()).map((t) => t.name)
    const source = sourceOf(view)
    assert.ok(names.includes(toolNameOf(source, TOOL.notify)), 'control: embed-UI notify is not offered: ' + show(names))
    assert.equal(names.includes(toolNameOf(source, TOOL.identity)), false, 'identity.set is offered to the model')
    assert.deepEqual(names.filter((n) => /identity[_.]*set/i.test(n)), [], 'a tool named like identity.set is offered: ' + show(names))
    const call = await w.bridgeCall({ pluginId: FIXTURE.bridgePlugin, names: [TOOL.identity], target: { targetId: view.targetId }, name: TOOL.identity, args: { [TOOL.identityArgument]: null } })
    assert.equal(call.supports, false, 'the bridge supports identity.set: ' + show(call))
    await notSent(office, 1, 'the bridge call reached the connector')
  })
}