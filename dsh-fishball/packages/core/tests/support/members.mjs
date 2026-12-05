/**
 * The packages fishball-core bundles, as one independent expected roster (owner decision 2026-12-05:
 * the fishball-amenities umbrella is deleted; core depends on and bundles fishball-heartbeat,
 * fishball-taskboard and fishball-consultant, and its own cordis.patch.yml inserts their rows with
 * unchanged ids). Each member and the library fishball-shared is found BY NAME as Node resolves its
 * published package.json from here (they are core's dependencies); core itself is this folder's package.
 *
 * The roster is written from the requirements, never read from a manifest or patch, so a wrong patch
 * cannot also become its own oracle. Every member passes the same contracts; the consultant differs
 * only in the rows its patch inserts (ConsultantContract.expectedRows). Shared by the members and the
 * icons areas.
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
export const MANIFEST_FILE = 'package.json'

/** The release version every Fishball package of the set carries; core pins its members at exactly it. */
export const VERSION = '1.1.0-alpha.1'

const OWN_DIR = path.resolve(import.meta.dirname, '..', '..')
const dirs = new Map()

/** One package. `browser`: it has browser code, so it carries dsh.client. `own`: this folder's package (core). */
export class PackageContract {
  constructor(name, { browser = false, own = false } = {}) {
    this.name = name
    this.browser = browser
    this.own = own
    Object.freeze(this)
  }

  /** Its folder (realpath): core's own, or a dependency's as Node resolves its manifest from here. */
  get dir() {
    if (!dirs.has(this.name)) dirs.set(this.name, fs.realpathSync(this.own ? OWN_DIR : path.dirname(require.resolve(this.name + '/' + MANIFEST_FILE))))
    return dirs.get(this.name)
  }

  manifest() { return JSON.parse(fs.readFileSync(this.file(MANIFEST_FILE), 'utf8')) }
  /** A file of the package, named by its package-relative path. */
  file(...parts) { return path.join(this.dir, ...parts) }
  /** The row a package inserts for itself: id and module both its package name, never a path. */
  ownRow() { return { id: this.name, name: this.name } }
}

/**
 * A row config holding no nested rows (DSH nests rows in a group's config list or a preset's
 * config.plugins): `shaped` keeps an array config whole and projects an object onto `plugins`, so
 * either kind of nesting fails the comparison.
 */
const NO_NESTED_ROWS = Object.freeze({ plugins: undefined })

/** A member: its own patch inserts exactly these rows, and core's patch carries them unchanged. */
export class MemberContract extends PackageContract {
  /** The shape of each inserted top-level row (compared by id, not order): only the keys named here are compared. */
  expectedRows() { return [{ ...this.ownRow(), config: NO_NESTED_ROWS }] }
}

/**
 * The consultant's patch also inserts its own agent preset (the lead's requirement, 2026-11-29):
 * consultant_ask selects it by config.id, and its only plugin is the advisor (no tool plugins).
 */
export class ConsultantContract extends MemberContract {
  static PRESET = Object.freeze({
    id: 'preset-fishball-consultant',
    name: '@deepseek-ai/dsh-agent-preset',
    config: Object.freeze({ id: 'fishball-consultant', plugins: Object.freeze([Object.freeze({ id: 'fishball-consultant-advisor', name: 'fishball-consultant/advisor' })]) }),
  })

  expectedRows() { return [...super.expectedRows(), ConsultantContract.PRESET] }
}

/** Every member has browser code now (fishball-heartbeat got its own settings client, 2026-12-05). */
export const MEMBERS = Object.freeze([
  new MemberContract('fishball-heartbeat', { browser: true }),
  new MemberContract('fishball-taskboard', { browser: true }),
  new ConsultantContract('fishball-consultant', { browser: true }),
])

/** The host: fishball-core (its own settings page is browser code). */
export const CORE = new PackageContract('fishball-core', { browser: true, own: true })
/** The members' and core's bundled library (no dsh field: not a plugin). */
export const LIBRARY = new PackageContract('fishball-shared')
/** Core's own MCP client, pinned and bundled beside the members (unchanged by the 2026-12-05 decision). */
export const MCP_CLIENT = Object.freeze({ name: '@modelcontextprotocol/client', version: '2.4.0' })
/** Stays private and is never one of core's packages (2026-12-05). */
export const NOT_CARRIED = Object.freeze(['fishball-mail-triage', 'fishball-amenities'])

/**
 * `actual` cut down to the keys `want` names, recursively (arrays item by item; extra items kept
 * whole), so deepEqual compares exactly the required fields and still reports extra rows.
 */
export function shaped(actual, want) {
  if (Array.isArray(want) && Array.isArray(actual)) return actual.map((item, i) => (i < want.length ? shaped(item, want[i]) : item))
  if (want !== null && typeof want === 'object' && actual !== null && typeof actual === 'object' && !Array.isArray(actual)) {
    return Object.fromEntries(Object.keys(want).map((key) => [key, shaped(actual[key], want[key])]))
  }
  return actual
}
