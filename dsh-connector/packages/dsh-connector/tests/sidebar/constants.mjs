/**
 * The settings redesign's connector requirements (IMPLEMENTATION.md "Connector", approved 2026-12-06; the lead's
 * relay of 2026-12-06), not inferred from the implementation:
 * - set_page_url({url: string|null}) is accepted ({ok: true}) only from the current hosted entry: among the
 *   eligible entries (made by the hosted service's createHosted, enabled, paired, not succeeded) the one connected
 *   now, else the first in settings order; every other caller gets forbidden. The URL follows the Exposed URL rule (https, or http only on localhost / 127.0.0.1 /
 *   [::1]; no user or password; no ? or #) or is null; anything else is invalid-arguments. It is a volatile offer
 *   per pairing; a revocation clears it and the set_access_url offer;
 * - GET settings/state per entry: hosted, sidebar {show, url, source}, exposedUrl, agentUrl. Hosted: Override URL ▸
 *   Exposed URL ▸ local (url null); other agents: Override URL ▸ the agent's quick access URL ▸ none;
 *   show = the token item's sidebar !== false;
 * - the token item's optional sidebar (absent = shown) is accepted and kept; changing it never revokes;
 * - the UI snapshot: quickAccess rows exclude the hosted entry and entries saved with sidebar false; hosted
 *   {show, url} of the current hosted entry, or null without one.
 * Values below are fixture data (example / invalid hosts) or the requirement's words.
 */
import { K1, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'

export { K1, SURFACE }

export const SIDEBAR = Object.freeze({
  scenario: 'sidebar',
  instance: 'fbtest-sidebar-instance',
  label: Object.freeze({ hosted: 'Fishball (hosted)', agent: 'Sidebar agent', other: 'Other agent' }),
  /** The state route's entry fields this redesign adds. */
  stateFields: Object.freeze(['agentUrl', 'exposedUrl', 'hosted', 'sidebar']),
  sidebarFields: Object.freeze(['show', 'source', 'url']),
  source: Object.freeze({ override: 'override', exposed: 'exposed', agent: 'agent', local: 'local', none: 'none' }),
  quickAccessRoute: '/api/dsh-connector/settings/quick-access',
  refusal: Object.freeze({ forbidden: 'forbidden', invalid: 'invalid-arguments' }),
})

/** Fixture URLs, already in their normalised (href) form so an echo compares exactly. */
export const URLS = Object.freeze({
  exposed: 'https://fishball.example/',
  exposedNewer: 'https://fishball-newer.example/board/',
  override: 'https://override.example/fishball/',
  agent: 'https://agent.example/task-board',
})

/** set_page_url's URL partitions (EP; BVA on the loopback names and their neighbours). */
export const PAGE_URL = Object.freeze({
  accepted: Object.freeze([
    ['https', 'https://fishball.example/'],
    ['https with a port and a path', 'https://fishball.example:8443/board/'],
    ['http on localhost', 'http://localhost:47650/'],
    ['http on 127.0.0.1', 'http://127.0.0.1:47650/'],
    ['http on [::1]', 'http://[::1]:47650/'],
  ]),
  refused: Object.freeze([
    ['http off loopback', 'http://fishball.example/'],
    ['http on 127.0.0.2 (the neighbour of 127.0.0.1)', 'http://127.0.0.2:47650/'],
    ['a user', 'https://owner@fishball.example/'],
    ['a user and a password', 'https://owner:secret@fishball.example/'],
    ['a query', 'https://fishball.example/?team=a'],
    ['an empty query', 'https://fishball.example/?'],
    ['a fragment', 'https://fishball.example/#view'],
    ['a relative path', '/fishball/'],
    ['ftp', 'ftp://fishball.example/'],
    ['javascript', 'javascript:alert(1)'],
    ['empty', ''],
    ['not a URL', 'fishball example'],
  ]),
})
