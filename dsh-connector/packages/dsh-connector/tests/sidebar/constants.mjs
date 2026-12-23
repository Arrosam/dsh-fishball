/**
 * The connector's sidebar requirements (settings redesign, IMPLEMENTATION.md "Connector"; single sidebar URL,
 * PLAN.md / ARCHITECTURE.md §2 "Connector", approved 2026-12-07), not inferred from the implementation:
 * - set_access_url({url: string|null}) is the one offer: any http(s) URL without user or password, query kept
 *   unchanged, null withdraws; anything else is invalid-arguments. It is a volatile offer per pairing; a
 *   revocation clears it. set_page_url and the Exposed URL are gone.
 * - GET settings/state per entry: hosted, sidebar {show, url, source, name}, agentUrl (no exposedUrl);
 *   quickAccessPublishedUrl equals agentUrl. Hosted: Override URL ▸ its offer, only while it is the current hosted
 *   entry (eligible: made by createHosted, enabled, paired, not succeeded; the connected one, else the one last
 *   connected since the connector started (2026-12-23, last-hosted-cases.mjs), else the first in settings order) ▸ local (url null); other agents: Override URL ▸ its offer ▸ none; show = sidebar !== false;
 * - the token item's optional sidebar (absent = shown) is accepted and kept; changing it never revokes;
 * - the UI snapshot: quickAccess rows exclude the hosted entry and entries saved with sidebar false; hosted
 *   {show, url, name} of the current hosted entry (name: its pair's name, null while unpaired or nameless; the
 *   user, 2026-12-09), or null without one.
 * Values below are fixture data (example / invalid hosts, PLAN.md C9's boundary values) or the requirement's words.
 */
import { K1, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'

export { K1, SURFACE }

export const SIDEBAR = Object.freeze({
  scenario: 'sidebar',
  instance: 'fbtest-sidebar-instance',
  label: Object.freeze({ hosted: 'Fishball (hosted)', agent: 'Sidebar agent', other: 'Other agent' }),
  /** The state route's entry fields the settings redesign adds, and the one single sidebar URL removed. */
  stateFields: Object.freeze(['agentUrl', 'hosted', 'sidebar']),
  removedFields: Object.freeze(['exposedUrl']),
  /** name: the owner, 2026-12-10 ("the Sidebar settings also show the target Fishball's current display name"). */
  sidebarFields: Object.freeze(['name', 'show', 'source', 'url']),
  source: Object.freeze({ override: 'override', agent: 'agent', local: 'local', none: 'none' }),
  quickAccessRoute: '/api/dsh-connector/settings/quick-access',
  refusal: Object.freeze({ invalid: 'invalid-arguments', nameInvalid: K1.REFUSAL.nameInvalid }),
})

/** The hosted Fishball's Identity "Name" (the requirement's example) and a rename (HOSTED-NAME, 2026-12-09). */
export const HOSTED = Object.freeze({
  name: '鱼丸', renamed: 'Navigator',
  /** R2c: names shown exactly as spelled, never capitalised. */
  cased: 'iFish', lower: 'fishball-dev',
  /** A name set_name refuses (blank, name-invalid). */
  blank: '   ',
})

/**
 * Display name (the owner's bug report, 2026-12-09): the token item's optional displayName names the agent's sidebar
 * button only (owner displayName ▸ the agent's own name; hosted: ▸ its chosen name ▸ null); trimmed, blank = none;
 * never the token's label; Hand over targets and marks keep the agent's own name. The owner (2026-12-10): the settings
 * state route's sidebar.name states that same name per entry: displayName ▸ the agent's own name (a non-hosted agent's
 * generated name too) ▸ null; null while unpaired and for a hosted entry's generated name. Fixture names below.
 */
export const DISPLAY = Object.freeze({
  field: 'displayName',
  name: 'Scout', other: 'Pilot', blank: '   ',
  padded: '  Pilot  ',
  /** The agent's own name (sent with pair) for a non-hosted agent. */
  agentName: 'Planner',
  suffix: ' (renamed)',
})

/** Fixture URLs, already in their normalised (href) form so an echo compares exactly. */
export const URLS = Object.freeze({
  offer: 'https://fishball.example/?token=fbtest-token',
  offerNewer: 'https://fishball-newer.example/board/',
  override: 'https://override.example/fishball/',
  agent: 'https://agent.example/task-board',
})

/** set_access_url's URL partitions for a hosted entry (PLAN.md C9: query kept, credentials refused). */
export const ACCESS_URL = Object.freeze({
  accepted: Object.freeze([
    ['http with a port, a path and a query', 'http://lan:8080/x?y'],
    ['https with a token query', 'https://h/?token=abc'],
  ]),
  refused: Object.freeze([
    ['a user and a password', 'https://user:pw@h/'],
    ['a user', 'https://user@h/'],
  ]),
})
