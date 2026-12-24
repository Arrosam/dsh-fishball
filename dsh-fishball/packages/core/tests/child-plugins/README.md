# fishball-core tests: child-plugins

DESIGN.md §28, the part core's own patch decides: `fishball-recommend-plugins` runs in an instance-run child
(one of the launch's `--patch` files is the instance's own launch file) and in a standalone Fishball, and no
row hides DSH's own plugin installs. Also F05-1 (§41): the scheduler rows a hosted child keeps. Entry
[../child-plugins.test.mjs](<../child-plugins.test.mjs>); rows and their decision table in
[cases.mjs](<cases.mjs>).

How it is observed: the current DSH's dsh-app-boot composes its shipped bundles, core's
`cordis.patch.yml` and scratch launch overlay files; each row's `disabled` is resolved by DSH's own
loader against a real cordis Context with `profileContext.overlayPaths`
([../support/core-static.mjs](<../support/core-static.mjs>)). Nothing of fishball-ui is loaded.

## Elsewhere

- DSH's Preview Notice still follows the mode: `notice.test.mjs` in
  [fishball-integration-core-ui](<../../../integration-core-ui/README.md>).
- Installs, updates and uninstalls on a real hosted child's own Plugins page, and the protection of Fishball's own
  bundles there: `child-installs.test.mjs` in the instance's hosted-child integration package.
- The CP-R2-* to CP-R5-* rows (the style rule and the notice) were removed with `fishball-child-plugins`
  (2026-12-25).
