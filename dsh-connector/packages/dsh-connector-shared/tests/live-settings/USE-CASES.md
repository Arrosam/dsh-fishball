# Live settings: `dsh-connector-shared/live-settings`

Black-box cases for requirement R1 (relayed by the lead, 2026-11-22). `packages/dsh-connector-shared/live-settings.js` was not read; the
cases import it as a module. Each test name is `<case id> <row> [SDK x] <title>`; it runs on the configured SDK row(s), currently DSH 0.2.2-rc.3.

## World

A fixture row with Config `{count: natural 1..10 volatile, label: string volatile, mode: string
default 'fbtest-default'}` whose `apply` returns `runWithSettings(ctx, config, body)`, mounted as a
loader row on the SDK's real cordis + cordis-plugin-loader ([world.mjs](<world.mjs>)). A config change
is `loader.update(id, {config})`, so a volatile-only change is the Loader's own commit and
`loader/volatile-update`. Each body run is recorded with its settings and scope and registers one
effect whose disposer writes to a log; `applies` counts the row's own apply calls (a remount or a
restart runs it again, a live re-run does not).

## Use cases

- **LS-UC-01 first run:** body runs once with a frozen snapshot, as a child plugin of the row;
  `runWithSettings` settles with the first run and rejects with its error.
- **LS-ST-01 live change (state transitions):** running(v1) → volatile change → v1's child disposed
  → running(v2), the row fiber the same and active; repeated changes; unset → undefined; row
  disposed → child disposed, no run.

## Cases

| Id | Technique | Row(s) | What it proves |
| --- | --- | --- | --- |
| LS-EP-01 | EP | 1, 3–5 | settingsSnapshot: volatile references → values, plain values pass through without freezing the input, undefined/null → empty frozen object |
| LS-UC-01 | UC | 1–4 | first run: values, frozen, child scope; resolves after an async first run; rejects with a sync or async first-run error |
| LS-ST-01 | ST | lifecycle | successive volatile changes: dispose before run, all effects disposed, no remount, earlier snapshots stay fixed, latest values (including an unset field), row disposal |
| LS-BVA-01 | BVA | accepted / refused | both inclusive boundaries re-run; below minimum, above maximum, and fractional counts are refused without disposing the current child or changing its value |
| LS-DT-01 | DT | 1–3 | re-run throws (sync/async) → row restarted; ordinary change → remount |
| LS-EP-02 | EP | 1 | equal values do not re-run; a changed value re-runs only its own row |
