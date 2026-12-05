# fishball-core tests: message-user

Retired folder. The MSG-USER rows that lived here (MSG-TOOL-*, MSG-PERSONA-*) were replaced on 2026-12-03
(commit 2c2f5eab, direct chat replies): core's `message_user` tool, its manager-only scope and its persisted
Markdown are now covered by [../direct-reply.test.mjs](<../direct-reply.test.mjs>) ("message_user: coordinator calls
persist separately …") and the PTC row MGR-PTC message_user ([../manager/ptc.mjs](<../manager/ptc.mjs>)); the
persona's send guidance by the PTC rows' prose checks. The page rows (MSG-PAGE-*, MSG-PAGING-*, MSG-STREAM-*)
run in the integration packages.
