# fishball-core tests: exposure (the hosted Fishball's Exposed URL)

Entry file: [exposure.test.mjs](<../exposure.test.mjs>), registered once on the current DSH. Requirements: the
approved design (docs/design/settings-redesign/README.md §6 on branch design/fb-exposed-url),
docs/design/settings-redesign/IMPLEMENTATION.md "Fishball side", and the lead's requirements A–C.

| file | requirement | ids | cases |
|---|---|---|---|
| [rules.mjs](<rules.mjs>) | A: checkExposedUrl / exposedUrlOf (src/exposure/url.js, pure), exposure.url in core's Config (no exposure.port; a stored one is ignored) | EXPOSE-URL-EP-01…03, EXPOSE-CFG-01/02 | 33 |
| [probe.mjs](<probe.mjs>) | C: POST api/fishball/exposure/test against a local fake site; B's no-parent row | EXPOSE-TEST-DT-01, ST-01, EP-01, EXPOSE-DLV-DT-01 no parent | 30 |
| [delivery.mjs](<delivery.mjs>) | B: set_page_url to the parent only, set_access_url to every target, GET api/fishball/exposure states | EXPOSE-DLV-ST-01, DT-01 | 3 |
| [cleanup.mjs](<cleanup.mjs>) | a stored exposure.port removed once from core's own profile entry through DSH's configEditor, after the row's fiber is active; a failure only logged; DT stored port (present / absent) × editor (ok / rejects / missing / no entry) | EXPOSE-PORT-CLEANUP-DT-01 | 8 |

[world.mjs](<world.mjs>): the booted Fishball DSH (the wire area's multiWorld, a hosted stand-in child whose parent
is a fake target DSH connected through the handoff token, or standalone; one standalone world is shared by the
probe rows) and the fake site: its page answer is scripted per row; every other request (the client script a
Fishball page loads) is forwarded to the booted DSH, as a tunnel in front of this Fishball would forward it, or
answered by the site itself (another site). The fakes answer set_page_url / set_access_url with the connector's
own success (an empty result) and refuse set_page_url with forbidden while asked to.

[cleanup-ext.mjs](<cleanup-ext.mjs>): the cleanup rows' world extension (core's own plus a spy on DSH's ConfigEditor,
installed before DSH starts, playing the editor partition picked by FBTEST_EXPOSURE_EDITOR). A missing service is core's
row isolating configEditor by overlay (the loader's entry-local realm), so DSH's settings and every other row keep it.

Requirement D (the manager never sees set_page_url) is the shared oracle
[../support/targets-oracle.mjs](<../support/targets-oracle.mjs>) CORE_TOOL_VISIBILITY.linkOwned, which the bridge
and wire rows use.
