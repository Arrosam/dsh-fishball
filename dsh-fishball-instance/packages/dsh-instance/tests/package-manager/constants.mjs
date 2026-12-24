/**
 * Vocabulary of the package-manager area (dsh-fishball DESIGN §28, README "Plugins for Fishball"): the
 * pnpm invocation the main DSH uses, and how a start hands it to the child. Fixture values only; what
 * DSH itself answers (its default command, its environment scrub) is read from the installed SDK.
 */
export const FILE = Object.freeze({ name: 'package-manager.json', mode: 0o600 })
export const MODULE = Object.freeze({ installation: 'src/native-runtime/installation.js', overlayRow: 'fishball-native-child' })
export const DSH = Object.freeze({ manager: '@deepseek-ai/dsh-plugin-manager', subprocess: '@deepseek-ai/dsh-subprocess' })

/** The main process's environment during a case: user settings DSH's scrub keeps, and names it drops. */
export const MAIN_ENV = Object.freeze({
  kept: Object.freeze({
    HOME: '/home/fbtest-owner', npm_config_registry: 'http://127.0.0.1:9/fbtest/', npm_config_store_dir: '/home/fbtest-owner/store',
    HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost',
  }),
  /** One name for each scrubbed word, either letter case, and the DSH_ prefix. */
  dropped: Object.freeze({
    FBTEST_API_KEY: 'planted', FBTEST_PASSWORD: 'planted', fbtest_secret: 'planted', FBTEST_TOKEN: 'planted', DSH_FBTEST: 'planted',
  }),
})
/** A child environment: one name the main has, one it lacks, one only DSH's scrub takes from the main. */
export const CHILD_ENV = Object.freeze({ HOME: '/child/os-home', XDG_FBTEST_HOME: '/child/config', DSH_FBTEST: 'child' })
/** What a packaged DSH supplies; its env names: also in the main, null for the child, scrubbed by DSH, new. */
export const SUPPLIED = Object.freeze({
  command: '/packaged/node',
  args: Object.freeze(['/packaged/pnpm.cjs', '--fbtest']),
  env: Object.freeze({ npm_config_registry: 'http://127.0.0.1:9/supplied/', XDG_FBTEST_HOME: '/packaged/config', FBTEST_TOKEN: 'supplied', FBTEST_NEW: 'new' }),
})
/** How the driver child writes an undefined value, which JSON would drop. */
export const UNDEFINED = '<undefined>'
export const DRIVER = Object.freeze({
  file: 'child-driver.mjs', report: 'child-report.json', preload: '--import', patch: '--patch', tempPrefix: 'dshi-package-manager-',
  home: 'main', ps: '/bin/ps', runtime: Object.freeze(['fishball', 'runtime']), launches: 'launches', active: 'active.json',
  profile: Object.freeze(['profiles', 'fishball']), origin: 'http://127.0.0.1:43129', serviceName: 'nativeRuntime',
})
