/**
 * DSH-WORKSPACE-CREATE (K1 amendment, owner spec 2026-12-10): core's contracts/constants.js MCP.tools
 * gains workspaceCreate: 'workspace_create' right after workspacesList. Written from the requirement,
 * not from core's code. The K3a drift case (k3a-cases.mjs) already compares the whole copy with the
 * vendored K1; these rows pin the new key's value and its place.
 * Techniques: EP (the new key vs its neighbours), BVA (the key's position: exactly one after
 * workspacesList, not before it and not two after).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { coreConstants } from './surface.mjs'

const WC = Object.freeze({ key: 'workspaceCreate', name: 'workspace_create', after: 'workspacesList', afterName: 'workspaces_list' })

export function registerWorkspaceCreateContractCases() {
  caseTest('K3a-WSCREATE-EP', 'MCP.tools value', `core's MCP.tools.${WC.key} is ${WC.name}; ${WC.after} is unchanged`, async () => {
    const { MCP } = await coreConstants()
    assert.equal(MCP.tools[WC.key], WC.name)
    assert.equal(MCP.tools[WC.after], WC.afterName)
    assert.equal(Object.values(MCP.tools).filter((n) => n === WC.name).length, 1, 'workspace_create is named more than once')
  })
  caseTest('K3a-WSCREATE-BVA', 'MCP.tools order', `${WC.key} is the key right after ${WC.after}`, async () => {
    const keys = Object.keys((await coreConstants()).MCP.tools)
    assert.equal(keys.indexOf(WC.key), keys.indexOf(WC.after) + 1, JSON.stringify(keys))
  })
}
