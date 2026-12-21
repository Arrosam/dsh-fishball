# Install, configure and roll back

This guide is for a disposable Fishball profile on the **DSH 0.3.0 line**
(Fishball `1.3.1`). The package is experimental and is not part of the shipped
Fishball bundle. Do not try it first on a profile you cannot restore. The
contribution does not require or perform any edit to `fishball-core`,
`fishball-taskboard`, `fishball-heartbeat` or installed packages.

## 1. What is enabled, and when

| Surface | Enabled by | Effect |
| --- | --- | --- |
| Host prompt plugin (`src/index.js`) | The package's `cordis.patch.yml` when installed as a bundle, or the insert row in the example overlay | Registers the three manager-scoped `systemPrompt.context` providers. Inert without a compatible Fishball instance |
| Compaction engine (`dsh-fishball-continuity/engine`) | Explicit replacement of `compaction-basic` inside the Fishball preset's isolated `compaction` group | Uses the six-part rebuild, five compaction paths and commit checks |
| Optional JSONL append | `ledgerMode: 'append'` plus an explicit separate `appendLedgerPath` | Writes a draft `compaction_checkpoint` before replacement. Off in read mode |

The package's own patch inserts only the host row. Installing it does **not**
silently replace DSH's compactor. This is deliberate: the engine adapter relies
on exact DSH `0.3.0-rc.2` behavior and an explicit preset override makes that
choice visible.

## 2. Validate without a live profile

From the package directory, with Node 24 and the supported host packages
available:

```sh
npm test
npm run rehearse
DSH_BIN=/path/to/dsh npm run rehearse:profile
```

The first two commands use only in-memory objects and a fresh OS temporary
directory. The loader probe creates a new temporary `DSH_HOME`, a minimal
environment and symlinks this checkout into that disposable profile only. It
expects the headless run to stop for a missing model credential after the
probe confirms `SegmentCompactionEngine` and `fishballContinuity` were built.
Review the JSON output and its `probeOk` value. No real Fishball profile is
loaded by these commands.

## 3. Try it in an isolated Fishball profile

Use a disposable copy or supported development instance of the Fishball child
profile. The host prompt plugin belongs in that child, beside `fishball-core`.
Back up before editing:

```sh
PROFILE=/absolute/path/to/disposable/fishball/profile
BACKUP=/absolute/path/to/private/backup
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "$BACKUP"
cp -p "$PROFILE/package.json" "$BACKUP/package.json.$STAMP"
cp -p "$PROFILE/cordis.patch.yml" "$BACKUP/cordis.patch.yml.$STAMP"
```

Never copy credentials into the backup or print them in logs. This package
needs no new credential file; the optional summarization route uses a provider
already available to the DSH process.

For a manual development mount, link the checkout into the **disposable**
profile and keep the dependency resolution used by that host:

```sh
PLUGIN_DIR=/absolute/path/to/checkout/amenities/continuity
mkdir -p "$PROFILE/node_modules"
ln -sfn "$PLUGIN_DIR" "$PROFILE/node_modules/dsh-fishball-continuity"
```

A published or tarball install uses the normal DSH plugin installation path for
the Fishball child instead of this symlink. Do not install the companion into
both the parent and the hosted child, and do not add a second copy beside an
already active bundle patch.

Open [`profile-patch.example.yml`](profile-patch.example.yml). It reproduces the
Fishball preset for this release line and replaces only its compaction row.
DSH patch `config` values replace the whole row config; they are not a deep
merge. Before using the example:

1. Compare it with the `preset-fishball` and `compaction` rows in the exact
   `fishball-core` version installed in the disposable profile.
2. Preserve every tool/preset row your profile currently has. The example keeps
   the read-only filesystem tools, question-card tool, compaction group and
   `/compact` from the Fishball `1.3.1` line. Do not overwrite unrelated model
   or provider settings.
3. Decide which model summarizes. If both `summarizationProvider` and
   `summarizationModel` are omitted, the current conversation route is used.
   If a dedicated route is desired, set both together to a provider/model
   already configured in that DSH.
4. Merge the preset override into the disposable profile's `cordis.patch.yml`.
   Add the final `insert` block only for the manual symlink mount; skip it when
   the package was installed as a bundle and its own patch is already applied.

Restart only the disposable Fishball child through the supported instance
lifecycle. Do not restart unrelated DSH work as part of this check.

### Acceptance checks for that disposable profile

- Loader logs show no error for `dsh-fishball-continuity` or `compaction-basic`.
- Fishball still has its read-only `read` / `read_image` tools and question-card
  behavior. A missing preserved tool row is a patch-merge error, not a plugin
  feature.
- A manual `/compact` in an idle disposable session produces a paired
  `compaction/start`, `compaction/summary`, replacement checkpoint and error-free
  `compaction/end`. The summary contains all six section markers.
- Recent complete turns remain on the surface; earlier user wording appears only
  in `userWords`, while tool results stay compact markers.
- The next request contains `dsh-fishball-continuity:full-state` once and
  `dsh-fishball-continuity:space-index`; a later request does not repeat the
  full-state snapshot.
- Restarting after compaction but before the next model attempt restores full
  state once. Restarting after a settled attempt does not repeat it.
- If optional briefs are present, bumping a brief's `revision` and compacting
  again injects the new text within the four-brief / 2,500-code-point limits.

The deterministic suites cover these mechanisms with fakes. The real-model and
UI checks remain operator acceptance work for your deployment.

## 4. Runtime data configuration

The engine and host plugin read the same runtime environment. Set overrides in
the environment of the **Fishball child** process, not in a committed profile.

| Variable | Default / meaning |
| --- | --- |
| `DSH_FISHBALL_CONTINUITY_HOME` | Fishball runtime data home; otherwise the host profile home when available, then `~/.dsh/fishball/runtime/dsh-home` |
| `DSH_FISHBALL_CONTINUITY_TASKBOARD` | `<home>/storages/fishball_task_scopes_v4.json` |
| `DSH_FISHBALL_CONTINUITY_OPS` | Optional brief/ledger root; `<home>/continuity` by default |
| `DSH_FISHBALL_CONTINUITY_LEDGER_MODE` | `read` by default; `append` is an experimental opt-in |
| `DSH_FISHBALL_CONTINUITY_APPEND_LEDGER` | Separate JSONL file required when mode is `append` |

The optional brief/ledger root is ordinary user data, not a credential
directory. Keep it outside this checkout and outside the published package.
Do not set `DSH_FISHBALL_CONTINUITY_OPS` to a directory you do not intend the
read-only prompt providers to read. The plugin reads only the task-board file,
Markdown briefs in the configured `Briefs/` and `Brief/` directories, and the
configured ledger paths. An anchor's `brief` / `brief_path` must be a relative
path under the optional data directory. Absolute paths and `..` traversal are
rejected. Brief files are canonicalized before reading; a symlink that resolves
outside the configured brief roots is rejected too.

## 5. Roll back

1. In the disposable profile's `cordis.patch.yml`, restore the official engine
   row inside the `compaction` group:

   ```yaml
   - id: compaction-basic
     name: '@deepseek-ai/dsh-compaction-basic'
   ```

   Remove the continuity override fields or restore the pre-change preset from
   backup if nothing else changed it. Keep any unrelated later edits.
2. Uninstall the bundle, or for a manual mount remove the insert row and the
   symlink:

   ```sh
   rm -f "$PROFILE/node_modules/dsh-fishball-continuity"
   ```

3. Restart only the Fishball child through its supported lifecycle.

Default mode never writes a ledger. Rollback therefore needs no data-file
cleanup and keeps existing session history. The replacement checkpoint uses a
standard user message with `source.kind: 'compact-checkpoint'` plus standard
compaction metadata, so the official engine can replay it. Verify that behavior
on your disposable profile before treating it as production rollback evidence.

## 6. Experimental isolated ledger append

`ledgerMode: 'append'` is for testing the checkpoint schema on a separate
destination only. It is not required for six-part compaction, state recovery or
brief injection. It is an intent log, not a transaction with the session:
recording happens during summarization before the base engine has authorized
replacement, so a later commit or flush failure can leave a record for a
checkpoint that never became live. The unlocked read/deduplicate/append
sequence also assumes one writer per file; use external serialization if
multiple compactions could target the same ledger concurrently.

```sh
export DSH_FISHBALL_CONTINUITY_LEDGER_MODE=append
export DSH_FISHBALL_CONTINUITY_APPEND_LEDGER="$TMPDIR/continuity-rehearsal/compaction-ledger.jsonl"
```

Or supply `ledgerMode: 'append'` and `appendLedgerPath` to a programmatic host
runtime. Mode `append` without an explicit path raises `INVALID_CONFIG`; it
never guesses a live project ledger for writes. Each append attempt uses
`kind: 'compaction_checkpoint'`, `op_id` derived from `sessionId` and evidence
digest, and is written once before the surface replacement is authorized. A
failed replacement can leave that intent record behind; the default read mode
never writes.
The record schema is draft `dsh-fishball-continuity/draft-1`. Treat it as
experimental until a ledger owner has reviewed that schema; never select a
production decision ledger for this test.
