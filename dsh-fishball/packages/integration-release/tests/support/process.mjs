/**
 * Isolated child processes and their throwaway folders: every child gets an environment built from
 * scratch (no user npm config, a scratch HOME and cache, a dead or counting proxy) and runs to its own
 * exit, or the call rejects.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { BUDGET, ISOLATION } from '../constants.mjs'
import { tail } from './report.mjs'

/** This process's throwaway folders (one guarded delete, fishball-test-helpers/temp-dirs). */
export const scratchDirs = new TempDirsHelper()
/** `fn(dir)` with a fresh scratch folder, removed afterwards even when `fn` throws. */
export const withScratch = (fn) => scratchDirs.within(ISOLATION.tempPrefix, fn)

/**
 * Run a program; resolves { code, stdout, output } when it exited by itself (code: its numeric exit
 * status, non-zero included). Rejects when it could not run to its own exit (not launched, killed by
 * the timeout or a signal, output over budget): a "must fail" row may never count such an
 * infrastructure failure as the program's rejection.
 */
export function runTool(file, args, { env, cwd, timeoutMs = BUDGET.toolMs }) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { env, cwd, timeout: timeoutMs, maxBuffer: BUDGET.maxOutputBytes }, (error, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`
      if (!error) resolve({ code: 0, stdout, output })
      else if (typeof error.code === 'number' && !error.killed && error.signal === null) resolve({ code: error.code, stdout, output })
      else reject(new Error(`${file} did not run to its own exit (${error.signal ?? error.code}): ${error.message}\n${tail(output)}`))
    })
  })
}

/** A child environment built from scratch under `scratch`, every proxy variable on `proxy`. */
export function isolatedEnv(scratch, extra = {}, proxy = ISOLATION.deadProxy) {
  const home = path.join(scratch, ISOLATION.homeDir)
  const cache = path.join(scratch, ISOLATION.npmCacheDir)
  const globalconfig = path.join(scratch, ISOLATION.globalconfigFile)
  for (const d of [home, cache]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(globalconfig, '')
  const env = { PATH: ISOLATION.path, HOME: home, TMPDIR: os.tmpdir(), npm_config_userconfig: ISOLATION.userconfig, npm_config_globalconfig: globalconfig, npm_config_cache: cache, ...extra }
  for (const v of ISOLATION.proxyVars) env[v] = proxy
  return env
}

/** `fn(proxyUrl, hits)` with a loopback proxy that records every connection and answers none. */
export async function withCountingProxy(fn) {
  const hits = []
  const server = net.createServer((socket) => { hits.push(socket.remoteAddress); socket.destroy() })
  await new Promise((resolve) => server.listen(0, ISOLATION.proxyHost, resolve))
  try { return await fn(ISOLATION.proxyScheme + ISOLATION.proxyHost + ':' + server.address().port, hits) } finally { await new Promise((resolve) => server.close(resolve)) }
}
