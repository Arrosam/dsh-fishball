/**
 * The sidebar area's world: one real DSH per SDK (dsh-connector-test-helpers' connector world), the stock MCP
 * client for agents, and the owner's routes. Every case starts from an empty token list, so "the first hosted
 * entry in settings order" is always one the case made itself.
 */
import assert from 'node:assert/strict'
import { call, connect, createToken, eventually, fresh, okCall, refusedCall, saveTokens, stateOf, tokensOf } from 'dsh-connector-test-helpers/connector-world/steps'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { BUDGET, HTTP } from 'dsh-connector-test-helpers/connector-world/constants'
import { K1, SIDEBAR, SURFACE } from './constants.mjs'

export { eventually, okCall, refusedCall }
const { TOOL } = K1

/** The scenario's DSH with an empty token list. */
export async function sidebarWorld(sdk) {
  const w = await scenario(sdk, SIDEBAR.scenario)
  assert.equal((await saveTokens(w, [])).ok, true, 'clearing the token list was refused')
  assert.ok(await eventually(async () => (await stateOf(w)).entries.length === 0), 'the token list did not clear')
  return w
}

/**
 * One agent: a hosted entry (the hosted service's createHosted) or a token made on the settings page, then the
 * stock client authenticated with it, paired (unless `pair: false`) and listening (`listen: true`, "connected").
 * `id` is the client id, a fresh one by default (one Fishball on two DSHs, or pairing again, keeps its id);
 * `instance` is the hosted entry's instance (a reinstall's entries share it).
 */
export async function agent(t, w, { hosted = false, pair = true, listen = false, label = SIDEBAR.label.agent, name, id = fresh(), instance = fresh(SIDEBAR.instance) } = {}) {
  const made = hosted ? (await w.service(SURFACE.service.tokens, 'createHosted', instance)).value : await createToken(w, label)
  assert.ok(made?.entryKey, 'no entry made: ' + JSON.stringify(made))
  const a = { entryKey: made.entryKey, id, value: made.value }
  if (!pair) return a
  a.client = await connect(t, w, { id: a.id, value: made.value })
  // `name`: the agent's own name sent with pair (the hosted Fishball's Identity "Name"); `a.name` is the name the pair got.
  const paired = await okCall(a.client, TOOL.pair, ...(name === undefined ? [] : [{ name }]))
  assert.equal(paired.id, a.id)
  a.name = paired.name
  // R2b (the user, 2026-12-09): only a name the agent chose shows on the hosted row; a generated placeholder does not.
  a.shownName = paired.nameAssigned === true ? paired.name : null
  // Project icon (2026-12-20, host-services/ui.d.ts): the snapshot's hosted.key is the paired principal's key, read where
  // the hand-over service states it (principals(): {key, id, ...}).
  a.key = (await w.service(SURFACE.service.handover, 'principals')).value.find((p) => p.id === a.id)?.key ?? null
  assert.ok(a.key, 'harness: the paired agent has no principal key')
  if (listen) await listenOn(t, w, a)
  return a
}

/** The agent opens its event stream ("connected") and the state route says so. */
export async function listenOn(t, w, a) {
  const sub = await a.client.listen({ resourceSubscriptions: [K1.RESOURCE.events.uri] }, { timeout: BUDGET.rpcMs })
  t.after(() => sub.close().catch(() => {}))
  assert.ok(await eventually(async () => (await entryOf(w, a.entryKey))?.connected === true), 'the agent did not connect')
}

/** The agent's process goes away ("disconnected"), and the state route says so. */
export async function leave(w, a) {
  await a.client.close()
  assert.ok(await eventually(async () => (await entryOf(w, a.entryKey))?.connected === false), 'the agent did not disconnect')
}
/** The same agent (its id and token) connects again. */
export async function comeBack(t, w, a) {
  a.client = await connect(t, w, a)
  await listenOn(t, w, a)
}

export const entryOf = async (w, key) => (await stateOf(w)).entries.find((entry) => entry.key === key)
/** The entry's sidebar view as the state route answers it: {hosted, show, url, source, agentUrl, publishedUrl}. */
export async function sidebarOf(w, key) {
  const e = await entryOf(w, key)
  assert.ok(e, 'no state entry ' + key)
  return { hosted: e.hosted, ...e.sidebar, agentUrl: e.agentUrl, publishedUrl: e.quickAccessPublishedUrl }
}
/** Waits until the entry's sidebar view has every field of `expected`; then asserts it (the oracle). */
export async function expectSidebar(w, key, expected, what) {
  const pick = (view) => Object.fromEntries(Object.keys(expected).map((k) => [k, view[k]]))
  await eventually(async () => JSON.stringify(pick(await sidebarOf(w, key))) === JSON.stringify(expected))
  assert.deepEqual(pick(await sidebarOf(w, key)), expected, what)
}

/** The owner's Override URL (the settings page's quick-access route); null clears it. */
export async function setOverride(w, entryKey, url) {
  const answer = await w.owner('POST', SIDEBAR.quickAccessRoute, { entryKey, url })
  assert.equal(answer.status, HTTP.ok, 'override: ' + answer.text)
}

/** One list write changing the item of `key` (the user's save through DSH's settings service). */
export async function changeItem(w, key, change) {
  const list = (await tokensOf(w)).map((item) => (item.key === key ? change({ ...item }) : item))
  assert.equal((await saveTokens(w, list)).ok, true, 'the list write was refused')
  return list
}
/** One list write putting `keys` first, in that order. */
export async function putFirst(w, keys) {
  const list = await tokensOf(w)
  const first = keys.map((key) => list.find((item) => item.key === key))
  assert.equal((await saveTokens(w, [...first, ...list.filter((item) => !keys.includes(item.key))])).ok, true, 'the reorder was refused')
}
export const setEnabled = (w, key, enabled) => changeItem(w, key, (item) => ({ ...item, enabled }))
export { tokensOf }

/** The owner's UI snapshot (the UI backend's state route). */
export async function snapshot(w) {
  const answer = await w.owner('GET', SURFACE.route.uiState)
  assert.equal(answer.status, HTTP.ok, answer.text)
  return answer.json.state
}
