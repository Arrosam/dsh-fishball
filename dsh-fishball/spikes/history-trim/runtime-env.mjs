/**
 * Point fishball-test-helpers at the DSH this process runs. A test run sets FBTEST_DSH_* itself; a lab
 * child started by fb-env does not, so its runtime is read from its own launcher path
 * (`<sdk>/node_modules/@deepseek-ai/dsh/lib/bin.js`) and a `versions/<version>` link to that SDK is
 * made under the evidence folder, the layout test-helpers' sdk-location expects.
 */
import fs from 'node:fs'
import path from 'node:path'

const ENV = Object.freeze({ runtime: 'FBTEST_DSH_RUNTIME', versions: 'FBTEST_DSH_VERSIONS', version: 'FBTEST_DSH_VERSION' })
const LAUNCHER_DEPTH = Object.freeze(['..', '..', '..'])

export function bindLabRuntime(versionsDir) {
  if (process.env[ENV.runtime]) return process.env[ENV.runtime]
  const runtime = path.resolve(path.dirname(process.argv[1]), ...LAUNCHER_DEPTH)
  const { version } = JSON.parse(fs.readFileSync(path.join(runtime, '@deepseek-ai', 'dsh', 'package.json'), 'utf8'))
  fs.mkdirSync(versionsDir, { recursive: true })
  const link = path.join(versionsDir, version)
  if (!fs.existsSync(link)) fs.symlinkSync(path.dirname(runtime), link)
  Object.assign(process.env, { [ENV.runtime]: runtime, [ENV.versions]: versionsDir, [ENV.version]: version })
  return runtime
}
