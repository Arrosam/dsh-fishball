# oauth-mcp-proxy

A small local MCP proxy for **one** remote MCP server that needs OAuth sign-in. It:

- signs you in with **your own** OAuth client (authorization code + PKCE, on a 127.0.0.1 loopback redirect);
- keeps the sign-in (client secret and refresh token) in the **macOS Keychain**, never in a file;
- forwards only an **allowlist** of tools: other tools are removed from `tools/list`, and a `tools/call`
  for them is refused locally and never reaches the server;
- speaks **stdio** MCP to your local MCP client (for example a DSH `mcp-manager` server entry, which runs DSH's `dsh-mcp-client`).

It uses Node built-ins only (Node 22.14+) and `/usr/bin/security`. macOS only.

The first and only profile is `gmail-self`: Google's official Gmail MCP server in self mode,
`https://gmailmcp.googleapis.com/mcp/v1self`. That endpoint has no `send_message`, `reply` or
`forward` tool. The proxy adds two more locks:

| Lock | What it stops |
| --- | --- |
| Permitted scopes: `gmail.readonly`, `gmail.drafts.create`, `gmail.messages.modify` only | A grant with any other scope (`gmail.send`, `gmail.compose`, `gmail.drafts`, `gmail.modify`, `mail.google.com`, …) is revoked at Google and refused, at login and again at every token refresh. With these scopes Google itself cannot send mail for this token. |
| Tool allowlist per scope | Only the tools below are listed or callable. Any tool Google adds later stays blocked until it is reviewed and added to `src/constants.js`. |

| Scope (login flag) | Tools |
| --- | --- |
| `gmail.readonly` (always) | `search_threads`, `get_thread`, `get_message`, `list_labels`, `list_drafts`, `get_draft`, `list_filters` |
| `gmail.drafts.create` (`--drafts`) | `create_draft` |
| `gmail.messages.modify` (`--organize`) | `label_thread`, `unlabel_thread`, `label_message`, `unlabel_message`, `update_message_labels` (archive = remove the `INBOX` label) |

Never allowed: `send_message`, `reply`, `forward`, `update_draft`, `create_label`, `update_label`,
`create_filter`, every trash/untrash and spam tool, and `apply_sensitive_*`.

## Commands

```sh
node bin/oauth-mcp-proxy.mjs login --client-file <client.json> [--drafts] [--organize]
node bin/oauth-mcp-proxy.mjs status
node bin/oauth-mcp-proxy.mjs logout
node bin/oauth-mcp-proxy.mjs serve      # what the MCP client runs
```

`login` prints the Google sign-in URL and opens it (`--no-browser` only prints it). It waits up to 5
minutes for Google to redirect back. Every command accepts `--keychain <path>` (default: your login
keychain), `--service <name>` (default `oauth-mcp-proxy`), and endpoint overrides for tests
(`--upstream`, `--auth-endpoint`, `--token-endpoint`, `--revoke-endpoint`; https only, plain http only
for 127.0.0.1/::1/localhost).

Step-by-step Google setup and the DSH/Fishball configuration: [SETUP.md](SETUP.md).

## The Keychain item and its prompt

The item (service `oauth-mcp-proxy`, account `gmail-self`) is created with an **empty list of trusted
applications**. So macOS asks *"security wants to use your confidential information stored in
'oauth-mcp-proxy'"* every time the secret is read:

- once per `serve` process, when it first needs a token: the first tool call, or a client notification
  such as `notifications/cancelled` (each start of the MCP client, e.g. each Fishball start);
- once at `logout` (to revoke the token). If you click **Deny** there, the item is still deleted but the
  token is not revoked; remove the app at <https://myaccount.google.com/connections> to revoke it.

Click **Allow**, never **Always Allow**. Why: if `/usr/bin/security` were trusted, every process
running as you (including an AI agent's shell or `run_code`, which DSH's read-only sandbox does not stop
from running programs) could read the refresh token silently. With the prompt, a read you did not expect
shows up as a dialog you can deny. `status`, and the client's startup (`initialize`, `tools/list`,
which Google answers without a token), do not read the secret and do not prompt.

## Security notes

- Secrets are never printed, logged, put in a command line or written to a file. `security` gets the
  data on stdin, hex-encoded.
- Errors from Google carry only the OAuth error code or the HTTP status; upstream bodies are not echoed.
- The scopes are re-checked at every token refresh. If they are narrower than at login, the tool list
  narrows with them. If any unexpected scope appears, the grant is revoked and no tool call is
  forwarded any more (the token-free `initialize`/`tools/list` still pass, with an empty tool list).
- A new `login` replaces the stored sign-in without revoking the old refresh token: revoking it at
  Google would also revoke the new one (one grant per client). A refused login revokes the grant,
  which also ends the previous sign-in of the same client.
- An upstream `404` for the session clears it; the client then has to reconnect (DSH's MCP client
  reconnects on its own).
- `serve` forwards only `initialize`, `ping`, `tools/list`, `tools/call` and notifications. Every other
  request (`resources/*`, `prompts/*`, `server/discover`, …) is answered `-32601` locally. Server-to-client
  requests (sampling, elicitation) are dropped.
- This does not stop what the allowed tools can do. Fishball can still read all mail, create drafts and
  (with `--organize`) change labels. Every send is yours, in Gmail.

## Why a new package

No maintained proxy did all four jobs safely (checked 2026-12-01):

- `mcp-remote` keeps tokens in plain files under `~/.mcp-auth`, and filters tools by deny-list.
- Docker MCP Gateway supports OAuth only through dynamic client registration, which Google does not offer.
- IBM ContextForge stores tokens in its own database, and needs a whole server.

The package is generic (a profile is data in `src/constants.js`), so it is not part of Fishball. It lives
at the monorepo root as its own workspace and imports no Fishball, connector or DSH code.