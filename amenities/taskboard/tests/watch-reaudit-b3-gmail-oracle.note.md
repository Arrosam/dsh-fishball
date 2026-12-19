# B3 Gmail manifest oracle note — offline-pinned, no network

The Gmail manifest tests in `watch-reaudit-b3-gmail-oracle.test.mjs` check the contract
offline without credentials or network. The schema digests are an offline-pinned oracle
from the cached mcp-email-server 1.17.0 wheel/source inspection; no new digests were invented
here and no live connector was contacted.

Actual mcp-email-server 1.17.0 schema digest verification against a real isolated live profile
still requires later isolated live-profile verification with no real credentials or network in
this test suite. Until that is done, the manifest digest values remain an offline-pinned oracle
rather than a live-measured proof.
