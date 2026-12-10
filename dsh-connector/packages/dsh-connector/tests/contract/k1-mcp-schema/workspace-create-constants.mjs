/**
 * DSH-WORKSPACE-CREATE (K1 amendment, owner spec 2026-12-10), not inferred from the implementation:
 * a full-scope core tool workspace_create (TOOL.workspaceCreate) listed right after workspaces_list,
 * with the closed input {path: string} (required) and a oneOf output of
 * {ok: true, workspace: <workspaces_list's summary>, created: boolean} and the refusal envelope.
 */
import { CORE_TOOLS } from './constants.mjs'

export const WORKSPACE_CREATE = Object.freeze({
  key: 'workspaceCreate',
  name: 'workspace_create',
  after: 'workspaces_list',
  before: 'models_list',
  all: CORE_TOOLS,
  argument: 'path',
})

const workspace = Object.freeze({ workspaceId: 'ws-1', title: 'proj', path: '/abs/Documents/deepseek-harness/proj', available: true })
const success = (rest) => ({ ok: true, workspace, created: true, ...rest })

export const WORKSPACE_CREATE_FIXTURE = Object.freeze({
  input: Object.freeze({
    accepted: Object.freeze([
      ['an absolute path', { path: '/abs/Documents/deepseek-harness/proj' }],
      // The schema checks the type only; absoluteness is the tool's decision table (forbidden).
      ['a relative path (refused by the tool, not the schema)', { path: 'proj' }],
      ['the empty string (refused by the tool, not the schema)', { path: '' }],
    ]),
    refused: Object.freeze([
      ['no arguments', {}],
      ['path not a string (number)', { path: 5 }],
      ['path null', { path: null }],
      ['path a list', { path: ['/abs'] }],
      ['path an object', { path: { p: '/abs' } }],
      ['an extra argument beside path', { path: '/abs/x', title: 'T' }],
      ['only another argument', { folder: '/abs/x' }],
      ['workspaceId instead of path', { workspaceId: 'ws-1' }],
    ]),
  }),
  output: Object.freeze({
    accepted: Object.freeze([
      ['created true', success()],
      ['created false (already a workspace)', success({ created: false })],
      ['available false', success({ workspace: { ...workspace, available: false } })],
      ['refusal forbidden with message', { ok: false, code: 'forbidden', message: 'only inside /abs/Documents/deepseek-harness' }],
      ['refusal feature-off', { ok: false, code: 'feature-off' }],
      ['refusal conflict', { ok: false, code: 'conflict' }],
      ['refusal operation-failed', { ok: false, code: 'operation-failed' }],
    ]),
    refused: Object.freeze([
      ['created missing', { ok: true, workspace }],
      ['created not a boolean', success({ created: 'yes' })],
      ['workspace missing', { ok: true, created: true }],
      ['an extra root field', success({ extra: true })],
      ['an extra workspace field', success({ workspace: { ...workspace, sessionIds: [] } })],
      ['workspaceId missing', success({ workspace: { title: 'proj', path: '/abs/x', available: true } })],
      ['available missing', success({ workspace: { workspaceId: 'ws-1', title: 'proj', path: '/abs/x' } })],
      ['available not a boolean', success({ workspace: { ...workspace, available: 'yes' } })],
      ['ok false without code', { ok: false }],
    ]),
  }),
})
