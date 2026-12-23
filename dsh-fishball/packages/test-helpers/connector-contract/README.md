# connector-contract: the dsh-connector's published K1 and K2 modules, vendored

`dsh-connector` (npm `dsh-agent-connector`) was split out in 6b7c53bf and now lives in this monorepo
at `dsh-connector/packages/dsh-connector`. That folder's `mcp-schema/` and `tools/` are the source of
truth. Fishball's tests may not import another workspace's source, so its two modules are copied here:

| export | folder | what |
|---|---|---|
| `fishball-test-helpers/connector-contract/mcp-schema` | [mcp-schema/](<mcp-schema/README.md>) | K1: the MCP surface, OAuth documents and challenges, pairing rules, events |
| `fishball-test-helpers/connector-contract/tools` | [tools/](<tools/README.md>) | K2: the contribution service's names, limits and validators |

Version mirrored: neither module's README names a dsh-connector release. Both folders were copied
again, unchanged, from `dsh-connector/packages/dsh-connector/{mcp-schema,tools}` at staging 9ef195d7
(2026-11-30), and their code files again on branch `session-presets` (presets_list and
`session_start`'s `preset`; the mcp-schema README got that amendment section). `mcp-schema/` was
copied again, whole and unchanged, on branch `feat/settings-redesign` (`set_page_url`, and the
`set_access_url` README section it had missed), and again on branch `feat/single-sidebar-url`
(`set_page_url` removed), and again on branch `design/connector-mcp-qr` (the PHONE-QR amendment:
`PATHS.ticket`, its gate route and `TokenEntry.phone`), and again on branch
`feat/connector-dsh-workspace-create` (the DSH-WORKSPACE-CREATE amendment: `workspace_create`), and its code files again
on branch `feat/phone-pairing-token-first` (`PATHS.pairExchange` and its gate route removed);
`mcp-schema/` was copied again on branch `split/PKJWT` (the private_key_jwt amendment:
`CLIENT_AUTH.privateKeyJwt`, `token_endpoint_auth_methods_supported` and the OAuth notes in its
README), and again on branch `feat/approval-card` (the APPROVAL-CARD amendment: `ASSESSMENT` and `assessment`). Before that the copy was the one of `test/fixtures/dsh-connector-contract/` at 165b734c
and had fallen behind the source.

Rules: never edit a file here by hand. When the connector changes its contract, copy its modules
again (both folders, unchanged) and update the paragraph above. One exemption (2026-12-08, review
fishball-test-helpers finding 13): a copied README's relative links that leave the folder are
re-pointed so they resolve from here, because a byte copy's links would break one level of folders
away. Today these are `tools/README.md`'s two links and `mcp-schema/README.md`'s four links into
`dsh-fishball/` (docs/planning and DESIGN.md): in the source they start `../../../../dsh-fishball/`, here
`../../../../`. Code files are
always byte copies, so a drift check can compare them exactly and the READMEs with only those links
masked. The modules import no DSH package and
load in plain Node.
