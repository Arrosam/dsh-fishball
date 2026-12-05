/**
 * What `npm pack --dry-run` would ship from a package folder: its JSON listing, scripts ignored (so the
 * checkout is never written), offline. The runner already gives npm a throwaway HOME, cache and no
 * user config (fishball-test-helpers/runner isolatedEnv).
 */
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

export const PACK = Object.freeze({
  command: 'npm',
  args: Object.freeze(['pack', '--dry-run', '--json', '--ignore-scripts']),
  env: Object.freeze({ npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' }),
  /** A lifecycle line could precede npm's JSON report; the report starts at the first "[". */
  jsonStart: /^\[/m,
  maxStdoutBytes: 64 * 1024 * 1024,
})

/** Every package-relative POSIX path the package at `dir` ships, sorted. */
export async function packedFiles(dir) {
  const { stdout } = await promisify(execFile)(PACK.command, [...PACK.args], { cwd: dir, env: { ...process.env, ...PACK.env }, maxBuffer: PACK.maxStdoutBytes })
  const [report] = JSON.parse(stdout.slice(stdout.search(PACK.jsonStart)))
  return report.files.map((f) => f.path.split(path.sep).join('/')).sort()
}
