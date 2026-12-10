# fishball-shared

The Fishball side's library. Its version and published modules are the manifest's `version` and
`exports` ([package.json](<package.json>)); this page does not restate them.

## What it does

It is not a DSH plugin: its manifest has no `dsh` field, so it has no bundle, row, client or service and
never appears on a Plugins page. It ships inside the tarball of every Fishball-side package that uses it,
as a bundled dependency, so an install fetches nothing from a registry. You never install it by hand.

It holds only modules that at least two Fishball-side packages use; a module with one user lives in that
user. It imports no other package. The DSH side has its own library, `dsh-connector-shared`; no module is
shared across the two sides.

| module | what | users |
|---|---|---|
| `ui-seam` | the frozen fishball-core / fishball-ui contract: status words, the `fishballInstance.ui` seam, `SEAM_TARGETS` and its routes, `SEAM_BRAND`, `SEAM_PAIRING`, the page's one live connection `SEAM_PAGE_STREAM` | fishball-core, fishball-ui |
| `instance-follower` | `FISHBALL_HOST` (the v2 `fishballInstance` host contract), `FOLLOWER_LOG`, `followCore` (bind and report in one call), `followInstance`, `reportCoreMissing` | the amenities (heartbeat, taskboard, consultant, mail-triage), fishball-ui's Node row and its view streams |
| `session-running` | `sessionRunning`, `sessionWaiting`, `SESSION_RUNNING`: whether a `sessions_list` summary runs (DSH's spinner) or waits on the owner (DSH's warning dot, which beats running) | fishball-core's session sidebar, fishball-taskboard's session state |
| `wall-clock` | calendar arithmetic over IANA zones: plain dates, local wall-clock instants (gap → none, overlap → earlier) | fishball-core's reminders, fishball-mail-triage's digests |
| `notify-transport` | best-effort sidebar notices over embed-UI: parent or connected targets, epoch-bound, no retry, clipped to 4000 code points | fishball-core's asks, fishball-taskboard's notices |
| `recommended` | Fishball's curated recommended plugins: `RECOMMENDED_PLUGINS`, `RECOMMENDED_CATEGORY`, `recommendedList()` | fishball-core's persona, fishball-ui's Recommended tab |
| `wake-notice` | the one shape of a repeating wake (`wakeNotice`: headline, Why now, Clears when, items, lettered options, quiet exit), `letteredOptions`, `ageText`, `WAKE_NOTICE` labels | fishball-core's undecided-request reminder, fishball-taskboard's wakes, fishball-heartbeat's text |
| `idle-wake` | the one trigger of every persistent wake (`createIdleWake`, `idleDueAt`, `IDLE_WAKE.gapMs`, 0): a requested wake fires as soon as Fishball is idle (no turn open since its latest turn end, and the caller's `isIdle()`, poked on the agent's idle edge); only a caller's own setting adds a gap (the heartbeat's interval) ([wake-unified](<../../../docs/design/wake-unified/README.md>), [wake-idle-trigger](<../../../docs/design/wake-idle-trigger/README.md>)) | fishball-core's undecided-request reminder, fishball-taskboard's stops, fishball-heartbeat |

### Binding an amenity to core

```js
import { FISHBALL_HOST, followCore } from 'fishball-shared/instance-follower'

const HOST = Object.freeze({ ...FISHBALL_HOST, profile: 'profileContext' }) // only if the row reads more services
followCore(ctx, (instance) => contribute(instance) /* returns its dispose */, () => logger.warn(LOG.coreMissing), HOST)
```

`attach` runs for each compatible instance and is bound only once it returns; one that throws leaves
the row unbound, and the next `internal/service` event for the instance retries it. At load the throw
fails the row's apply. On a service event it is contained: it goes to the row's `onError` (the optional
last argument of `followInstance` / `followCore`), by default one `ctx.logger('fishball-shared')` error
line (`FOLLOWER_LOG`), and never reaches the provider that emitted the event or the listeners after this
row. A row bound to another `apiVersion` passes its own host to `followInstance` / `reportCoreMissing`.

## Testing

```bash
npm test -w fishball-shared
node scripts/test.mjs fishball-shared --file=instance-follower
```

The suites, their case ids and sources: [tests/README.md](<tests/README.md>). Its users' tests observe it
too. [`integration-release`](<../integration-release/>) checks the "each module has at least two users"
rule across the packages. Rules and runner: [docs/testing/README.md](<../../docs/testing/README.md>).
