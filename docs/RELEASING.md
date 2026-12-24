# Releasing to npm

Releases are published by GitHub Actions ([publish.yml](../.github/workflows/publish.yml)) with
npm **trusted publishing**: npm trusts that one workflow through GitHub's OIDC identity, so no npm
login or token is used on your machine or stored in GitHub. Each publish also gets a signed
provenance statement linking it to this public repository and its commit.

Packages, in publish order: `dsh-connector-shared`, `fishball-shared`, `dsh-connector-adapter`,
`dsh-agent-connector`, `fishball-heartbeat`, `fishball-taskboard`, `fishball-core`, `dsh-instance`,
`dsh-fishball-bundle`. `fishball-consultant` and `dsh-connector-watchdog` were removed (the owner,
2026-12-22, PS1-ADVISOR) and are no longer released; their published versions stay on npm.

`dsh-agent-connector` depends on and bundles the adapter, and `fishball-core` the
heartbeat and task board, so installing either brings its side's plugins
([packaging-bundle](design/packaging-bundle/README.md)). The former umbrellas
`dsh-connector-amenities` and `fishball-amenities` are no longer released; their published versions
stay on npm and are deprecated at the first release without them (step 6 below; the owner, 2026-12-06).

## One-time setup

### 1. GitHub environment `npm-publish`

On GitHub: **Arrosam/dsh-fishball → Settings → Environments → New environment**, name
`npm-publish` (exact spelling).

- **Required reviewers**: tick it and add yourself. Every release then waits for your one-click approval.
- Optional: **Deployment branches and tags → Selected branches and tags**, add the tag rule `v*`
  (and `staging` if you want manual runs from it).
- Add no secrets: the workflow needs none.

### 2. A trusted publisher on every package

A package must already exist on npm before it can get a trusted publisher. All 10 already
do.

A new trusted publisher must complete a successful publish **within 2 days**, or it expires and must
be deleted and recreated. So add them shortly before the first release that uses this workflow.

On npmjs.com, for each package: **package page → Settings → Trusted publishing → GitHub Actions**:

| Field | Value |
| --- | --- |
| Organization or user | `Arrosam` |
| Repository | `dsh-fishball` |
| Workflow filename | `publish.yml` (the filename only) |
| Environment name | `npm-publish` |
| Allowed actions | tick **Allow npm publish** (`npm stage publish` is always allowed) |

Every field is case-sensitive and npm does not check it when you save. A saved entry cannot be
edited; delete it and add a new one.

Instead of one form per package you can use the npm CLI (npm 11.15.0 or newer, account 2FA on, logged in with
`npm login`). The first command asks for 2FA; on the npm web page choose to skip 2FA for the next
5 minutes and the rest go through:

```bash
for p in dsh-connector-shared fishball-shared dsh-connector-adapter \
  dsh-agent-connector fishball-heartbeat fishball-taskboard fishball-core \
  dsh-instance dsh-fishball-bundle; do
  npm trust github "$p" --repo Arrosam/dsh-fishball --file publish.yml --env npm-publish --allow-publish --yes
  sleep 2
done
npm trust list fishball-core   # check one
```

### 3. Optional, after the first workflow release succeeds: disallow tokens

For each package: **Settings → Publishing access → "Require two-factor authentication and disallow
tokens" → Update Package Settings**. Trusted publishing keeps working; tokens (and with them any
leaked token) can no longer publish. Publishing from your terminal then needs your login and 2FA.

## A release

1. **Raise the version before every release.** The owner decides the number and the date. A version that is already out must
   not be used again: `dsh-instance` updates the Fishball in its child DSH only when the `fishball-core` there has
   another version than its own (`src/native-runtime/placement.js`, `installPackedSet`). With an unchanged version, users
   who have 1.3.1 keep the old Fishball after upgrading, and nothing tells them. A new child would get the published
   package of that number from npm, not the new build. (npm also refuses new content under a published version.)

   Raise all of these together, to the same version, and commit them onto the commit you release:
   - `version` in the 9 published manifests: `package.json` (`dsh-fishball-bundle`),
     `dsh-fishball-instance/packages/dsh-instance`, `dsh-fishball/packages/core`, `dsh-fishball/packages/shared`,
     `amenities/heartbeat`, `amenities/taskboard`, and `dsh-connector`, `dsh-connector-adapter` and
     `dsh-connector-shared` in `dsh-connector/packages/`;
   - `version` in the private manifests that carry the release version: `test-support`,
     `dsh-connector/integration/package-icons`, `dsh-connector/packages/dsh-connector-test-helpers`,
     `dsh-connector/packages/dsh-connector/ui`, `dsh-fishball/packages/core/ui` and its `fishball-page`,
     `fishball-child-plugins` and `fishball-recommend-plugins`, and `integration-core-ui`, `integration-page-stream`,
     `integration-page-ui`, `integration-release` and `test-helpers` in `dsh-fishball/packages/`;
   - every exact pin of one of these packages in any manifest's dependency fields, also in
     `dsh-fishball-instance/integration/release` and `dsh-fishball-instance/packages/test-helpers`, which have no such version
     themselves;
   - `VERSION` in `dsh-fishball/scripts/release/constants.mjs` and `dsh-fishball-instance/scripts/release/constants.mjs`,
     and in the tests' `dsh-fishball/packages/core/tests/support/members.mjs` and
     `dsh-fishball/packages/integration-release/tests/constants.mjs`;
   - `package-lock.json`, written again by npm;
   - the install commands and version notes in the READMEs, and `docs/releases/unreleased.md` moved to `<version>.md`.

   Then search for the old version: only history, release notes and tests about upgrading from it may still name it
   (`git grep -nF "<old version>" -- ':!docs/releases' ':!*/docs/history/*'`).
2. Tag that commit `v<version>` and push the tag:

   ```bash
   git tag v1.3.1
   git push origin v1.3.1
   ```

3. **Actions → Publish to npm**: the `pack` job packs the 11 tarballs with the repository's packers
   (each `--check`ed) and refuses to continue unless every tarball's version equals the tag (without
   the `v`) and names this repository.
4. The `publish` job waits for you: **Review deployments → npm-publish → Approve and deploy**.
5. It publishes in the order above under a dist-tag taken from the version: `X.Y.Z` → `latest`,
   `X.Y.Z-alpha.N` → `alpha`, any other prerelease (`beta`, `rc`, …) → `next`. A package waits,
   reading the registry directly, until the release packages it depends on are live.
6. **First release without the umbrellas only** (the owner, 2026-12-06): once `dsh-agent-connector` and
   `fishball-core` of this version are live, deprecate both umbrellas from your terminal (the workflow
   does not; a deprecation needs your npm login and 2FA, and keeps every published version installable).
   Give the range every published version, so whichever one a user holds shows the message:

   ```bash
   npm deprecate dsh-connector-amenities@"*" "Included in dsh-agent-connector since <version>. Before upgrading: dsh plugin --profile <profile> remove dsh-connector-amenities, then dsh plugin --profile <profile> add dsh-agent-connector@<version>."
   npm deprecate fishball-amenities@"*" "Included in fishball-core since <version>. Before upgrading: dsh plugin --profile <profile> remove fishball-amenities, then dsh plugin --profile <profile> add fishball-core@<version>."
   npm view dsh-connector-amenities deprecated   # check
   ```

   Replace `<version>` with the release version. Upgrade steps for users, as the README's upgrade note
   gives them:
   - **Embedded** (`dsh-fishball-bundle`): nothing to do. The parent never had an umbrella, and
     `dsh-instance` removes `fishball-amenities` from the Fishball child at its next start.
   - **Standalone managed DSH**: quit DSH, run `dsh plugin --profile <profile> remove dsh-connector-amenities`,
     then upgrade `dsh-agent-connector`. The adapter keeps its saved settings (same row id). A separately
     added `dsh-connector-watchdog` (removed, PS1-ADVISOR) still loads but does nothing; remove it the same way.
   - **Standalone Fishball DSH**: quit DSH, run `dsh plugin --profile <profile> remove fishball-amenities`,
     then upgrade `fishball-core`. Heartbeat and task board keep their saved settings.
   - Skipping the removal leaves two bundles inserting the same rows, and DSH does not start; removing the
     umbrella then fixes it with nothing lost.

Re-running the workflow (or a manual **Run workflow**, which publishes the root `package.json`
version) is safe: a version already on npm with the same bytes is skipped; one with different bytes
stops the run. A pack is not byte-reproducible over time (bundled third-party code is resolved at
pack time), so finish a partly published release by re-running the **publish** job of the same run
(**Re-run failed jobs**), which reuses that run's tarballs.

If npm holds a version as *staged* instead of publishing it, the run ends as pending: approve it on
npmjs.com (**Account → Staged Packages**) or with `npm stage approve`, then re-run the publish job.

`scripts/publish-release.mjs verify --dir <folder> --version <v>` checks a folder of tarballs offline.

## Sources

- npm, [Trusted publishing for npm packages](https://docs.npmjs.com/trusted-publishers)
- npm, [npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)
- npm, [Generating provenance statements](https://docs.npmjs.com/generating-provenance-statements)
- GitHub, [Managing environments for deployment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
