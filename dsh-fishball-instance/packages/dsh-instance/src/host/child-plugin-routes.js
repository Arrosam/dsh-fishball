/**
 * The Fishball tab's routes (design §28): the child's plugins, managed from the main DSH. Owner-only
 * DSH Fetch routes on the same registry and helpers as the page's routes (fetch-routes.js), with the
 * model-sync routes' explicit same-origin check on top (provider-sync-routes.js sameOrigin), because
 * these run pnpm. JSON, no-store; every answer is HTTP 200 with `{ok: true, …}` or `{ok: false, code}`
 * (a refusal is a page result), except a malformed or oversized body (400 `invalid-request`) and a
 * request the fence refuses (403 `operation-failed`).
 * - GET  plugins           → `{ok, bundles}` (child-plugins.js list)
 * - POST plugins/inspect   `{spec}` → `{ok, inspection}` (DSH's PluginSpecInspection)
 * - POST plugins/install   `{spec, requestId, approvedBuilds?}` → `{ok, name, version}`
 * - POST plugins/cancel    `{requestId}` → `{ok, outcome}`
 * - POST plugins/toggle    `{name, enabled}` → `{ok, name, enabled, applied}`
 * - POST plugins/uninstall `{name}` → `{ok, name}`
 * - POST plugins/use       `{name}` → `{ok, name}`
 * - GET  plugins/updates   → the version checks, update job and staged updates (child-plugin-updates.js status)
 * - POST plugins/check     `{}` → starts a version check; answers the status at once
 * - POST plugins/update    `{names}` → starts one sequential update job over held checks; answers the status at once
 * Progress is not served here: DSH forwards its own `plugin-manager/install-state` and
 * `install-log` events to the browser (dsh-api-remotes API_REMOTE_FORWARDED_EVENTS), and the
 * dialog filters them by the request id it chose.
 */
import { REFUSAL } from '../native-runtime/constants.js'
import { JSON_ROUTE, registerGetRoute, registerPostRoutes, sameOriginJsonHandler, sameOriginJsonPost } from './fetch-routes.js'
import { sameOrigin } from './provider-sync-routes.js'

/** The routes' exact paths; keep them in step with client.fishball.js FISHBALL_API. */
export const CHILD_PLUGIN_ROUTE = Object.freeze({
  list: '/api/dsh-instance/plugins',
  inspect: '/api/dsh-instance/plugins/inspect',
  install: '/api/dsh-instance/plugins/install',
  cancel: '/api/dsh-instance/plugins/cancel',
  toggle: '/api/dsh-instance/plugins/toggle',
  uninstall: '/api/dsh-instance/plugins/uninstall',
  use: '/api/dsh-instance/plugins/use',
  updates: '/api/dsh-instance/plugins/updates',
  check: '/api/dsh-instance/plugins/check',
  update: '/api/dsh-instance/plugins/update',
  // A spec, a name or a request id is short; this bounds what a page can make the Host parse.
  maxBodyBytes: JSON_ROUTE.maxBodyBytes,
  headers: JSON_ROUTE.headers,
  http: JSON_ROUTE.http,
  label: 'dsh-instance: Fishball plugin routes',
})
const R = CHILD_PLUGIN_ROUTE

const isText = (value) => typeof value === 'string' && value.trim().length > 0

/** Body readers: the validated argument, or undefined for anything malformed. */
const BODY = Object.freeze({
  spec: (body) => (isText(body.spec) ? body.spec.trim() : undefined),
  install: (body) => (isText(body.spec) && isText(body.requestId)
    && (body.approvedBuilds === undefined || (Array.isArray(body.approvedBuilds) && body.approvedBuilds.every(isText)))
    ? { spec: body.spec.trim(), requestId: body.requestId, ...(body.approvedBuilds === undefined ? {} : { approvedBuilds: [...body.approvedBuilds] }) }
    : undefined),
  requestId: (body) => (isText(body.requestId) ? body.requestId : undefined),
  name: (body) => (isText(body.name) ? body.name.trim() : undefined),
  toggle: (body) => (Object.keys(body).length === 2 && isText(body.name) && typeof body.enabled === 'boolean'
    ? { name: body.name.trim(), enabled: body.enabled }
    : undefined),
  /** Nothing to read: a check takes no argument, so any field is malformed. */
  empty: (body) => (Object.keys(body).length === 0 ? {} : undefined),
  /**
   * Names only: the server holds versions and registries, so a page cannot choose a target. A name
   * is taken exactly as the list gave it: padding is malformed, not trimmed.
   */
  update: (body) => (Object.keys(body).length === 1 && Array.isArray(body.names) && body.names.length > 0
    && body.names.every((name) => isText(name) && name === name.trim())
    && new Set(body.names).size === body.names.length
    ? { names: [...body.names] }
    : undefined),
})

/** One POST: read the body with `read`, 400 when it does not take it, else `run(argument)`. */
const post = (connection, parse, run) => sameOriginJsonPost(connection, sameOrigin, {
  failCode: REFUSAL.failed,
  invalidCode: REFUSAL.invalid,
  maxBodyBytes: R.maxBodyBytes,
  parse,
  run,
})

/**
 * Register the Fishball tab's routes.
 * @param ctx - the dsh-instance row's context (`connection`).
 * @param plugins - createChildPlugins()'s operations.
 */
export function registerChildPluginRoutes(ctx, plugins) {
  const connection = ctx.connection
  const dropGet = registerGetRoute(ctx, { path: R.list, fetch: sameOriginJsonHandler(connection, sameOrigin, REFUSAL.failed, () => plugins.list()) })
  const dropUpdates = registerGetRoute(ctx, { path: R.updates, fetch: sameOriginJsonHandler(connection, sameOrigin, REFUSAL.failed, () => plugins.updates()) })
  const dropPost = registerPostRoutes(ctx, [
    { path: R.inspect, fetch: post(connection, BODY.spec, (spec) => plugins.inspect(spec)) },
    { path: R.install, fetch: post(connection, BODY.install, (input) => plugins.install(input)) },
    { path: R.cancel, fetch: post(connection, BODY.requestId, (requestId) => plugins.cancel(requestId)) },
    { path: R.toggle, fetch: post(connection, BODY.toggle, ({ name, enabled }) => plugins.setEnabled(name, enabled)) },
    { path: R.uninstall, fetch: post(connection, BODY.name, (name) => plugins.uninstall(name)) },
    { path: R.use, fetch: post(connection, BODY.name, (name) => plugins.use(name)) },
    { path: R.check, fetch: post(connection, BODY.empty, () => plugins.check()) },
    { path: R.update, fetch: post(connection, BODY.update, (input) => plugins.update(input)) },
  ], R.label)
  return () => { dropGet?.(); dropUpdates?.(); dropPost?.() }
}
