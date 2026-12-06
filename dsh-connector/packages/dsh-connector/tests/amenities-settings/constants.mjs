/**
 * Packaging facts of the members' settings part (PG-MF-*, packaging.test.mjs): the connector depends on and bundles
 * dsh-connector-adapter and dsh-connector-watchdog (owner decision 2026-12-05) and ships client.amenities.js, which
 * draws their cards on the connector's page and on their own Configure pages (the cards' cases: the *-card and
 * configure-pages tests beside this file).
 */
import { MONOREPO } from 'dsh-connector-test-helpers/repo'
import { PRODUCT } from 'dsh-connector-test-helpers/static/constants'

/** Freezes a test table and everything in it, so no case can change another's oracle. */
const frozen = (value) => {
  if (value !== null && typeof value === 'object') for (const child of Object.values(value)) frozen(child)
  return Object.freeze(value)
}

const CHUNK = 'client.amenities.js'

/** The page's home: the connector's chunk, its dependencies, bundles and patch rows. */
export const PACKAGING = frozen({
  name: PRODUCT.connector.name,
  dir: PRODUCT.connector.dir,
  clientInject: '@deepseek-ai/dsh-client-ui-settings',
  /** Internal packages pinned to the connector's own version. */
  internal: [PRODUCT.adapter.name, PRODUCT.watchdog.name, PRODUCT.shared.name],
  /** Third-party packages with their exact pins (the client is the adapter's own pin). */
  external: { '@modelcontextprotocol/client': '2.4.0', '@modelcontextprotocol/node': '2.1.2', '@modelcontextprotocol/server': '2.4.0' },
  /** Third-party packages depended on at a range. */
  ranged: ['hono'],
  bundled: [PRODUCT.adapter.name, PRODUCT.shared.name, PRODUCT.watchdog.name],
  shippedFile: CHUNK,
  /** The library the members and the connector depend on and bundle. */
  library: PRODUCT.shared.name,
  libraryUsers: [PRODUCT.connector.dir, PRODUCT.adapter.dir, PRODUCT.watchdog.dir],
  /** The connector patch's rows in order: its own two, then each member's own patch rows. */
  ownRows: [
    { id: 'dsh-connector', name: PRODUCT.connector.name },
    { id: 'dsh-connector-ui', name: './ui/index.js' },
  ],
  members: [PRODUCT.adapter.dir, PRODUCT.watchdog.dir],
  memberRowIds: ['dsh-connector-adapter', 'preset-watchdog', 'dsh-connector-watchdog'],
  /** The all-in-one bundle at the repository root, whose patch inserts the same member rows. */
  rootBundle: MONOREPO,
})
