/**
 * An in-process DSH host: a cordis Context of an installed DSH with DSH's real `dsh-credentials-local`
 * (its file under `root`, watched as DSH watches it) and `dsh-authorization`, plus any other DSH
 * plugins the caller names, in order. A logger exporter records every line. Observation stays public:
 * the credential store, the authorization seam, the files on disk and the log.
 *
 * Which DSH: the caller's `importPart(name)` imports one installed DSH package by its name without the
 * `@deepseek-ai/` scope (each side binds its own DSH; this package has no DSH discovery).
 */
import path from 'node:path'

export const DSH_HOST = Object.freeze({
  cordis: 'cordis', credentials: 'dsh-credentials', credentialsLocal: 'dsh-credentials-local',
  authorization: 'dsh-authorization', launchEnvironment: 'dsh-launch-environment',
  /** The launch environment's one layer: an empty process layer, so nothing of this process leaks in. */
  processLayer: 'process',
  /** cordis LoggerLevel.DEBUG: the exporter takes every level, so nothing logged is missed. */
  allLevels: 3,
  defaultExport: 'default',
})

/**
 * One extra DSH plugin to load: `{name, export?, config?}` (`name` a DSH package without its scope,
 * `export` its plugin export, the default export by default, `config` `{}` by default). DSH's
 * `dsh-system-prompt` is `{name: 'dsh-system-prompt', export: 'SystemPrompt'}`, its tool registry
 * `{name: 'dsh-tools'}`.
 * @typedef {{name: string, export?: string, config?: object}} HostPlugin
 */

/** One logger line as plain text. */
const lineOf = (m) => ({ name: m.name, type: m.type, text: m.args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.stack ?? a.message : JSON.stringify(a) ?? String(a))).join(' ') })

/**
 * Open one host over `root` (an existing folder).
 * @param {string} root - the folder holding `.credentials.yaml` (the credential provider's DSH home).
 * @param {{importPart: (name: string) => Promise<object>, plugins?: HostPlugin[], parts?: string[]}} options -
 *   the side's DSH importer; more DSH plugins, loaded after credentials and authorization, in order; more
 *   DSH packages to import into `parts` without loading them.
 * @returns {Promise<{ctx, logs, credentialsFile, parts, credentialKey, close}>} `parts` holds every
 *   imported DSH module by name; `close` disposes once. A plugin that fails to start closes the host and rejects.
 */
export async function openHost(root, { importPart, plugins = [], parts: more = [] }) {
  const base = [DSH_HOST.cordis, DSH_HOST.credentials, DSH_HOST.credentialsLocal, DSH_HOST.authorization, DSH_HOST.launchEnvironment]
  const names = [...new Set([...base, ...plugins.map((p) => p.name), ...more])]
  const parts = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await importPart(n)])))
  const ctx = new parts[DSH_HOST.cordis].Context()
  const logs = []
  ctx.logger.exporter({ levels: { default: DSH_HOST.allLevels }, export: (m) => logs.push(lineOf(m)) })
  const env = parts[DSH_HOST.launchEnvironment]
  ctx.provide(env.DSH_LAUNCH_ENVIRONMENT_KEY, env.createLaunchEnvironmentSnapshot([{ source: DSH_HOST.processLayer, values: {} }]))
  const local = parts[DSH_HOST.credentialsLocal]
  const credentialsFile = path.join(root, local.CREDENTIALS_FILENAME)
  let closed = false
  const close = async () => { if (!closed) { closed = true; await ctx.fiber.dispose() } }
  try {
    await ctx.plugin(local.LocalCredentialProvider, { path: credentialsFile, dshHome: root }).await()
    await ctx.plugin(parts[DSH_HOST.authorization].AuthorizationService).await()
    for (const p of plugins) await ctx.plugin(parts[p.name][p.export ?? DSH_HOST.defaultExport], p.config ?? {}).await()
  } catch (error) {
    await close()
    throw error
  }
  return { ctx, logs, credentialsFile, parts, credentialKey: parts[DSH_HOST.credentials].credentialKey, close }
}

/** The logger's lines as one text. */
export const logText = (logs) => logs.map((l) => `${l.type} ${l.name} ${l.text}`).join('\n')
