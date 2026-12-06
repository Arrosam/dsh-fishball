# fishball-core tests: exposure (the Quick access URL offer and its Test)

Entry file: [exposure.test.mjs](<../exposure.test.mjs>), registered once on the current DSH. Requirements: the
single-sidebar-url design (docs/design/single-sidebar-url/PLAN.md F1, F2, F4; ARCHITECTURE.md "Core").

| file | requirement | ids | cases |
|---|---|---|---|
| [probe.mjs](<probe.mjs>) | F2: POST api/fishball/exposure/test against a local fake site (query and fragment never sent); GET api/fishball/exposure gone | EXPOSE-TEST-DT-01, EP-01, EP-02, ST-01, EXPOSE-READ-01 | 35 |
| [offers.mjs](<offers.mjs>) | F1, F4: set_access_url to the parent and every target, set_page_url never; a stored exposure.url inert | EXPOSE-OFFER-ST-01, EP-02 | 2 |

[world.mjs](<world.mjs>): the booted Fishball DSH (the wire area's multiWorld, a hosted stand-in child whose parent
is a fake target DSH connected through the handoff token, or standalone; one standalone world is shared by the
probe rows) and the fake site: its page answer (at a scripted path) is scripted per row; every other request (the
client script a Fishball page loads) is forwarded to the booted DSH, as a tunnel in front of this Fishball would
forward it, or answered by the site itself (another site).
